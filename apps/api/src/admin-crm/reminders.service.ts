import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { AuditService } from '../audit/audit.service';
import { AuthedUser } from '../auth/auth.types';
import { vEmail, vMobile, vPhone, vText } from '../common/validate';
import { dayBounds, nextOccurrence, ReminderRepeat } from './reminder-schedule';

export interface ReminderDto {
  type?: string;
  title?: string;
  details?: string | null;
  person?: string | null;
  companyName?: string | null;
  phone?: string | null;
  whatsapp?: string | null;
  email?: string | null;
  remindAt?: string;
  repeat?: string;
  priority?: string;
  leadId?: string | null;
}

export const REMINDER_TYPES = ['event', 'call', 'potential_customer', 'other'] as const;
export const REMINDER_REPEATS = ['none', 'daily', 'weekly', 'monthly'] as const;
export const REMINDER_PRIORITIES = ['low', 'normal', 'high'] as const;
export const REMINDER_STATUSES = ['pending', 'done', 'snoozed'] as const;
export const DUE_FILTERS = ['overdue', 'today', 'upcoming'] as const;

/** PKT (UTC+5) when the caller sends no offset — the admin's timezone. */
const DEFAULT_OFFSET_MINUTES = 300;

const COLUMNS = `id, type, title, details, person, company_name, phone, whatsapp, email,
  remind_at, repeat, priority, status, snoozed_until, lead_id, created_by,
  created_at, updated_at, deleted_at, delete_reason`;

const AUDIT_FIELDS = [
  'type', 'title', 'details', 'person', 'company_name', 'phone', 'whatsapp',
  'email', 'remind_at', 'repeat', 'priority', 'status', 'snoozed_until', 'lead_id',
];

/**
 * SaaS Admin Reminders (Phase A option 1): the platform admin's own
 * event/call/potential-customer reminders. Platform table (no tenant
 * RLS, migration 0074); SaaS admin only; soft delete + restore;
 * field-by-field audit in the same transaction as every change.
 */
@Injectable()
export class RemindersService {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
  ) {}

  private requirePlatform(user: AuthedUser) {
    if (!user.isPlatform) throw new ForbiddenException('SaaS Admin only');
  }

  private auditCtx(user: AuthedUser, id: string) {
    return {
      companyId: null, employeeId: user.employeeId, sessionId: user.sessionId,
      deviceId: user.deviceId, entityTable: 'admin_reminders', entityId: id,
    };
  }

  /** Validate + canonicalise a create/update payload. `partial` keeps
   *  absent fields absent (PATCH); present-but-blank clears to null. */
  private clean(dto: ReminderDto, partial: boolean) {
    const out: Record<string, unknown> = {};
    const has = (k: keyof ReminderDto) => dto[k] !== undefined;
    if (!partial || has('type')) {
      const type = dto.type ?? 'other';
      if (!(REMINDER_TYPES as readonly string[]).includes(type)) {
        throw new BadRequestException(`Type must be one of ${REMINDER_TYPES.join(', ')}`);
      }
      out.type = type;
    }
    if (!partial || has('title')) out.title = vText(dto.title, 'Title', { required: true, max: 200 });
    if (!partial || has('details')) out.details = vText(dto.details, 'Details', { max: 2000 }) || null;
    if (!partial || has('person')) out.person = vText(dto.person, 'Person', { max: 200 }) || null;
    if (!partial || has('companyName')) out.company_name = vText(dto.companyName, 'Company', { max: 200 }) || null;
    if (!partial || has('phone')) out.phone = vPhone(dto.phone, 'Phone');
    if (!partial || has('whatsapp')) out.whatsapp = vMobile(dto.whatsapp, 'WhatsApp');
    if (!partial || has('email')) out.email = vEmail(dto.email, 'Email');
    if (!partial || has('remindAt')) {
      const at = new Date(dto.remindAt ?? '');
      if (!dto.remindAt || Number.isNaN(at.getTime())) {
        throw new BadRequestException('Remind at must be a valid date and time');
      }
      out.remind_at = at.toISOString();
    }
    if (!partial || has('repeat')) {
      const repeat = dto.repeat ?? 'none';
      if (!(REMINDER_REPEATS as readonly string[]).includes(repeat)) {
        throw new BadRequestException(`Repeat must be one of ${REMINDER_REPEATS.join(', ')}`);
      }
      out.repeat = repeat;
    }
    if (!partial || has('priority')) {
      const priority = dto.priority ?? 'normal';
      if (!(REMINDER_PRIORITIES as readonly string[]).includes(priority)) {
        throw new BadRequestException(`Priority must be one of ${REMINDER_PRIORITIES.join(', ')}`);
      }
      out.priority = priority;
    }
    if (!partial || has('leadId')) out.lead_id = dto.leadId?.trim() || null;
    return out;
  }

  private async assertLeadLive(client: any, leadId: unknown) {
    if (!leadId) return;
    const res = await client.query(
      'SELECT id FROM admin_leads WHERE id = $1 AND deleted_at IS NULL', [leadId]);
    if (!res.rows[0]) throw new BadRequestException('Lead not found (it may have been deleted)');
  }

  async list(
    user: AuthedUser,
    opts: { status?: string; type?: string; due?: string; tzOffset?: string; includeDeleted?: boolean } = {},
  ) {
    this.requirePlatform(user);
    if (opts.status && !(REMINDER_STATUSES as readonly string[]).includes(opts.status)) {
      throw new BadRequestException(`status: must be one of ${REMINDER_STATUSES.join(', ')}`);
    }
    if (opts.type && !(REMINDER_TYPES as readonly string[]).includes(opts.type)) {
      throw new BadRequestException(`type: must be one of ${REMINDER_TYPES.join(', ')}`);
    }
    if (opts.due && !(DUE_FILTERS as readonly string[]).includes(opts.due)) {
      throw new BadRequestException(`due: must be one of ${DUE_FILTERS.join(', ')}`);
    }
    const { dayStart, dayEnd } = dayBounds(new Date(), this.offset(opts.tzOffset));
    // Effective due instant: snoozed_until while snoozed, else remind_at.
    // Done rows never match a due filter.
    const dueClause = opts.due
      ? `AND status <> 'done' AND deleted_at IS NULL AND CASE
           WHEN $4 = 'overdue' THEN eff < $5::timestamptz
           WHEN $4 = 'today' THEN eff >= $5::timestamptz AND eff < $6::timestamptz
           ELSE eff >= $6::timestamptz
         END`
      : '';
    return this.db.platformQuery(
      `SELECT ${COLUMNS}, lead_person, lead_shop FROM (
         SELECT r.*, l.person AS lead_person, l.shop AS lead_shop,
                CASE WHEN r.status = 'snoozed' AND r.snoozed_until IS NOT NULL
                     THEN r.snoozed_until ELSE r.remind_at END AS eff
           FROM admin_reminders r
           LEFT JOIN admin_leads l ON l.id = r.lead_id
          WHERE ($1::text IS NULL OR r.status = $1)
            AND ($2::text IS NULL OR r.type = $2)
            AND ($3::boolean OR r.deleted_at IS NULL)
       ) s
       WHERE true ${dueClause}
       ORDER BY (status = 'done'), eff ASC, created_at DESC`,
      [
        opts.status ?? null, opts.type ?? null, !!opts.includeDeleted,
        opts.due ?? null, dayStart.toISOString(), dayEnd.toISOString(),
      ],
    );
  }

  /** Badge counts: overdue + due today (open reminders only). */
  async dueCount(user: AuthedUser, tzOffset?: string) {
    this.requirePlatform(user);
    const { dayStart, dayEnd } = dayBounds(new Date(), this.offset(tzOffset));
    const rows = await this.db.platformQuery(
      `SELECT
         COUNT(*) FILTER (WHERE status <> 'done' AND eff < $1::timestamptz)::int AS overdue,
         COUNT(*) FILTER (WHERE status <> 'done' AND eff >= $1::timestamptz AND eff < $2::timestamptz)::int AS today,
         COUNT(*) FILTER (WHERE status <> 'done' AND eff < $2::timestamptz)::int AS due,
         COUNT(*) FILTER (WHERE status <> 'done' AND eff >= $2::timestamptz)::int AS upcoming,
         COUNT(*) FILTER (WHERE status <> 'done')::int AS open,
         COUNT(*) FILTER (WHERE status = 'done')::int AS done,
         COUNT(*)::int AS total
       FROM (
         SELECT status,
                CASE WHEN status = 'snoozed' AND snoozed_until IS NOT NULL
                     THEN snoozed_until ELSE remind_at END AS eff
           FROM admin_reminders
          WHERE deleted_at IS NULL
       ) s`,
      [dayStart.toISOString(), dayEnd.toISOString()],
    );
    return rows[0] ?? { overdue: 0, today: 0, due: 0, upcoming: 0, open: 0, done: 0, total: 0 };
  }

  private offset(tzOffset?: string): number {
    const n = Number(tzOffset);
    return Number.isFinite(n) && Math.abs(n) <= 14 * 60 ? n : DEFAULT_OFFSET_MINUTES;
  }

  async create(user: AuthedUser, dto: ReminderDto) {
    this.requirePlatform(user);
    const values = this.clean(dto, false);
    return this.db.withTransaction(async (client) => {
      await this.assertLeadLive(client, values.lead_id);
      const keys = Object.keys(values);
      const res = await client.query(
        `INSERT INTO admin_reminders (${keys.join(', ')}, created_by)
         VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')}, $${keys.length + 1})
         RETURNING ${COLUMNS}`,
        [...keys.map((k) => values[k]), user.employeeId],
      );
      const row = res.rows[0];
      await this.audit.log(client, {
        ...this.auditCtx(user, row.id), action: 'create',
        newValue: `${row.title} @ ${new Date(row.remind_at).toISOString()}`,
      });
      return row;
    });
  }

  async update(user: AuthedUser, id: string, dto: ReminderDto) {
    this.requirePlatform(user);
    const values = this.clean(dto, true);
    if (Object.keys(values).length === 0) throw new BadRequestException('Nothing to update');
    return this.db.withTransaction(async (client) => {
      const before = await this.load(client, id);
      if ('lead_id' in values) await this.assertLeadLive(client, values.lead_id);
      const keys = Object.keys(values);
      const res = await client.query(
        `UPDATE admin_reminders
            SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}, updated_at = now()
          WHERE id = $1 AND deleted_at IS NULL
          RETURNING ${COLUMNS}`,
        [id, ...keys.map((k) => values[k])],
      );
      await this.audit.logDiff(client, this.auditCtx(user, id), before, res.rows[0], AUDIT_FIELDS);
      return res.rows[0];
    });
  }

  /**
   * Mark done. A repeating reminder rolls to its next future
   * occurrence and stays pending (the completion is audited); a
   * one-off becomes done. `forceDone` ends a repeating reminder.
   */
  async complete(user: AuthedUser, id: string, forceDone = false) {
    this.requirePlatform(user);
    return this.db.withTransaction(async (client) => {
      const before = await this.load(client, id);
      if (before.status === 'done') throw new BadRequestException('This reminder is already done');
      const next = forceDone
        ? null
        : nextOccurrence(new Date(before.remind_at), before.repeat as ReminderRepeat, new Date());
      const res = next
        ? await client.query(
            `UPDATE admin_reminders
                SET remind_at = $2, status = 'pending', snoozed_until = NULL, updated_at = now()
              WHERE id = $1 AND deleted_at IS NULL RETURNING ${COLUMNS}`,
            [id, next.toISOString()],
          )
        : await client.query(
            `UPDATE admin_reminders
                SET status = 'done', snoozed_until = NULL, updated_at = now()
              WHERE id = $1 AND deleted_at IS NULL RETURNING ${COLUMNS}`,
            [id],
          );
      await this.audit.log(client, {
        ...this.auditCtx(user, id), action: 'complete',
        oldValue: new Date(before.remind_at).toISOString(),
        newValue: next ? `next occurrence ${next.toISOString()}` : 'done',
      });
      return res.rows[0];
    });
  }

  /** Snooze until an explicit instant, or by whole hours from now. */
  async snooze(user: AuthedUser, id: string, dto: { until?: string; hours?: number | string }) {
    this.requirePlatform(user);
    let until: Date;
    if (dto.until) {
      until = new Date(dto.until);
      if (Number.isNaN(until.getTime())) throw new BadRequestException('Snooze until must be a valid date and time');
    } else {
      const hours = Number(dto.hours);
      if (!Number.isFinite(hours) || hours <= 0 || hours > 24 * 366) {
        throw new BadRequestException('Snooze hours must be a positive number');
      }
      until = new Date(Date.now() + hours * 3600000);
    }
    if (until.getTime() <= Date.now()) {
      throw new BadRequestException('Snooze until must be in the future');
    }
    return this.db.withTransaction(async (client) => {
      const before = await this.load(client, id);
      if (before.status === 'done') throw new BadRequestException('A done reminder cannot be snoozed');
      const res = await client.query(
        `UPDATE admin_reminders
            SET status = 'snoozed', snoozed_until = $2, updated_at = now()
          WHERE id = $1 AND deleted_at IS NULL RETURNING ${COLUMNS}`,
        [id, until.toISOString()],
      );
      await this.audit.logDiff(client, this.auditCtx(user, id), before, res.rows[0], ['status', 'snoozed_until']);
      return res.rows[0];
    });
  }

  /** Reopen a done/snoozed reminder back to pending. */
  async reopen(user: AuthedUser, id: string) {
    this.requirePlatform(user);
    return this.db.withTransaction(async (client) => {
      const before = await this.load(client, id);
      const res = await client.query(
        `UPDATE admin_reminders
            SET status = 'pending', snoozed_until = NULL, updated_at = now()
          WHERE id = $1 AND deleted_at IS NULL RETURNING ${COLUMNS}`,
        [id],
      );
      await this.audit.logDiff(client, this.auditCtx(user, id), before, res.rows[0], ['status', 'snoozed_until']);
      return res.rows[0];
    });
  }

  async remove(user: AuthedUser, id: string, reason: string) {
    this.requirePlatform(user);
    if (!reason || reason.trim().length < 3) throw new BadRequestException('reason: give a reason (min 3 characters)');
    return this.db.withTransaction(async (client) => {
      const res = await client.query(
        `UPDATE admin_reminders SET deleted_at = now(), deleted_by = $2, delete_reason = $3, updated_at = now()
          WHERE id = $1 AND deleted_at IS NULL RETURNING id, title`,
        [id, user.employeeId, reason.trim()],
      );
      if (!res.rows[0]) throw new NotFoundException('Reminder not found');
      await this.audit.log(client, {
        ...this.auditCtx(user, id), action: 'delete',
        oldValue: res.rows[0].title, reason: reason.trim(),
      });
      return { id, deleted: true };
    });
  }

  async restore(user: AuthedUser, id: string) {
    this.requirePlatform(user);
    return this.db.withTransaction(async (client) => {
      const res = await client.query(
        `UPDATE admin_reminders SET deleted_at = NULL, deleted_by = NULL, delete_reason = NULL, updated_at = now()
          WHERE id = $1 AND deleted_at IS NOT NULL RETURNING id, title`,
        [id],
      );
      if (!res.rows[0]) throw new NotFoundException('Deleted reminder not found');
      await this.audit.log(client, {
        ...this.auditCtx(user, id), action: 'restore', newValue: res.rows[0].title,
      });
      return { id, restored: true };
    });
  }

  private async load(client: any, id: string) {
    const res = await client.query(
      `SELECT ${COLUMNS} FROM admin_reminders WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, [id]);
    if (!res.rows[0]) throw new NotFoundException('Reminder not found');
    return res.rows[0];
  }
}
