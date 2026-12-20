import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { AuditService } from '../audit/audit.service';
import { AuthedUser } from '../auth/auth.types';
import { normalizeEmail, normalizePkPhone } from '../common/validate';

/**
 * Support tickets (SaaS Admin options plan, option 3, Phase B): the SaaS
 * Admin logs a company's issue (phone/WhatsApp/email intake), assigns an
 * admin, replies / keeps internal notes, and works it to resolved/closed
 * with reopen. Company-side submit/view is a later phase; this surface is
 * platform-only, mirroring trial-requests (requirePlatform + audit +
 * soft-delete/restore with reason).
 *
 * Attachments are NOT wired: the attachments module is tenant-scoped with
 * a hardcoded allowlist whose only platform reach is subscription
 * payments/invoices, so tickets need an integrator change there (flagged
 * in the Phase B report) rather than new upload infra here.
 */

export const TICKET_CATEGORIES = [
  'general', 'billing', 'technical', 'login_access', 'training', 'feature_request', 'other',
] as const;
export const TICKET_PRIORITIES = ['low', 'normal', 'high', 'urgent'] as const;
export const TICKET_STATUSES = ['open', 'in_progress', 'waiting', 'resolved', 'closed'] as const;
export type TicketStatus = (typeof TICKET_STATUSES)[number];

/** Allowed status moves. resolved/closed return to open only via reopen
 *  (which stamps reopened_count); closed is otherwise terminal. */
export const TICKET_TRANSITIONS: Record<TicketStatus, TicketStatus[]> = {
  open: ['in_progress', 'waiting', 'resolved', 'closed'],
  in_progress: ['open', 'waiting', 'resolved', 'closed'],
  waiting: ['open', 'in_progress', 'resolved', 'closed'],
  resolved: ['closed'],
  closed: [],
};

/** Response/resolution target hours by priority, for the SLA age flag.
 *  No owner-set SLA exists yet — these are the plan defaults, exported
 *  so the page and tests read the same numbers. */
export const TICKET_SLA_HOURS: Record<string, number> = {
  urgent: 4, high: 8, normal: 24, low: 72,
};

export function ticketAge(createdAt: string | Date, priority: string, status: string, now = new Date()) {
  const created = new Date(createdAt).getTime();
  const ageHours = Math.max(0, Math.floor(((now.getTime() - created) / 3_600_000) * 10) / 10);
  const slaTargetHours = TICKET_SLA_HOURS[priority] ?? TICKET_SLA_HOURS.normal;
  const settled = status === 'resolved' || status === 'closed';
  return { ageHours, slaTargetHours, slaBreached: !settled && ageHours > slaTargetHours };
}

export interface TicketInput {
  companyId: string;
  branchId?: string | null;
  reportedByName: string;
  reportedByPhone?: string | null;
  reportedByEmail?: string | null;
  category?: string;
  priority?: string;
  subject: string;
  description: string;
  assignedAdminId?: string | null;
}

const TICKET_SELECT = `
  SELECT t.id, t.company_id, c.name AS company_name, t.branch_id, b.name AS branch_name,
         t.reported_by_name, t.reported_by_phone, t.reported_by_email,
         t.category, t.priority, t.status, t.subject, t.description,
         t.assigned_admin_id, a.full_name AS assigned_admin_name,
         t.first_response_at, t.resolved_at, t.closed_at, t.reopened_count,
         t.created_by, t.created_at, t.updated_at, t.deleted_at, t.delete_reason,
         (SELECT COUNT(*)::int FROM admin_support_ticket_replies r
           WHERE r.ticket_id = t.id AND r.deleted_at IS NULL) AS reply_count
    FROM admin_support_tickets t
    JOIN companies c ON c.id = t.company_id
    LEFT JOIN branches b ON b.id = t.branch_id
    LEFT JOIN employees a ON a.id = t.assigned_admin_id`;

@Injectable()
export class SupportTicketsService {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
  ) {}

  private requirePlatform(user: AuthedUser) {
    if (!user.isPlatform) throw new ForbiddenException('SaaS admin only');
  }

  private withAge<T extends Record<string, any>>(row: T): T {
    return { ...row, ...ticketAge(row.created_at, row.priority, row.status) };
  }

  /** Validate + normalise the editable fields; every error is named. */
  private cleanInput(dto: Partial<TicketInput>, partial: boolean) {
    const out: Record<string, any> = {};
    const need = (key: string) => !partial || dto[key as keyof TicketInput] !== undefined;
    if (need('companyId')) {
      if (!dto.companyId?.trim()) throw new BadRequestException('companyId: choose the company');
      out.companyId = dto.companyId.trim();
    }
    if (dto.branchId !== undefined) out.branchId = dto.branchId?.trim() || null;
    if (need('reportedByName')) {
      const v = (dto.reportedByName ?? '').trim();
      if (v.length < 2) throw new BadRequestException('reportedByName: enter who reported it');
      out.reportedByName = v;
    }
    if (dto.reportedByPhone !== undefined) {
      const raw = (dto.reportedByPhone ?? '').trim();
      const v = raw ? normalizePkPhone(raw) : null;
      if (raw && !v) throw new BadRequestException('Phone must be a mobile like 0300-1234567 or a landline like 042-3578123');
      out.reportedByPhone = v;
    }
    if (dto.reportedByEmail !== undefined) {
      const raw = (dto.reportedByEmail ?? '').trim();
      const v = raw ? normalizeEmail(raw) : null;
      if (raw && !v) throw new BadRequestException('Email must be a valid email address, e.g. name@example.com');
      out.reportedByEmail = v;
    }
    if (dto.category !== undefined) {
      if (!(TICKET_CATEGORIES as readonly string[]).includes(dto.category)) {
        throw new BadRequestException(`category: must be one of ${TICKET_CATEGORIES.join(', ')}`);
      }
      out.category = dto.category;
    }
    if (dto.priority !== undefined) {
      if (!(TICKET_PRIORITIES as readonly string[]).includes(dto.priority)) {
        throw new BadRequestException(`priority: must be one of ${TICKET_PRIORITIES.join(', ')}`);
      }
      out.priority = dto.priority;
    }
    if (need('subject')) {
      const v = (dto.subject ?? '').trim();
      if (v.length < 3) throw new BadRequestException('subject: enter a short subject');
      out.subject = v;
    }
    if (need('description')) {
      const v = (dto.description ?? '').trim();
      if (v.length < 3) throw new BadRequestException('description: describe the issue');
      out.description = v;
    }
    if (dto.assignedAdminId !== undefined) out.assignedAdminId = dto.assignedAdminId?.trim() || null;
    return out;
  }

  /** Company/branch/admin references must be live and belong together. */
  private async assertRefs(client: any, v: Record<string, any>, current?: any) {
    const companyId = v.companyId ?? current?.company_id;
    if (v.companyId) {
      const co = await client.query(
        'SELECT id FROM companies WHERE id = $1 AND deleted_at IS NULL AND NOT is_platform', [companyId]);
      if (!co.rows[0]) throw new BadRequestException('companyId: company not found');
    }
    const branchId = v.branchId !== undefined ? v.branchId : current?.branch_id;
    if (branchId) {
      const br = await client.query(
        'SELECT id FROM branches WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL',
        [branchId, companyId]);
      if (!br.rows[0]) throw new BadRequestException('branchId: branch does not belong to the company');
    }
    if (v.assignedAdminId) await this.assertAdmin(client, v.assignedAdminId);
  }

  private async assertAdmin(client: any, employeeId: string) {
    const res = await client.query(
      `SELECT e.id FROM employees e
         JOIN employee_roles er ON er.employee_id = e.id
         JOIN roles r ON r.id = er.role_id AND r.company_id IS NULL AND r.name = 'SaaS Admin'
        WHERE e.id = $1 AND e.deleted_at IS NULL`, [employeeId]);
    if (!res.rows[0]) throw new BadRequestException('assignedAdminId: choose a SaaS Admin account');
  }

  async list(user: AuthedUser, filters: {
    status?: string; priority?: string; companyId?: string;
    assignedAdminId?: string; includeDeleted?: boolean;
  } = {}) {
    this.requirePlatform(user);
    if (filters.status && !(TICKET_STATUSES as readonly string[]).includes(filters.status)) {
      throw new BadRequestException(`status: must be one of ${TICKET_STATUSES.join(', ')}`);
    }
    if (filters.priority && !(TICKET_PRIORITIES as readonly string[]).includes(filters.priority)) {
      throw new BadRequestException(`priority: must be one of ${TICKET_PRIORITIES.join(', ')}`);
    }
    const rows = await this.db.platformQuery(
      `${TICKET_SELECT}
        WHERE ($1::text IS NULL OR t.status = $1)
          AND ($2::text IS NULL OR t.priority = $2)
          AND ($3::uuid IS NULL OR t.company_id = $3)
          AND ($4::uuid IS NULL OR t.assigned_admin_id = $4)
          AND ($5::boolean OR t.deleted_at IS NULL)
        ORDER BY CASE t.status WHEN 'resolved' THEN 1 WHEN 'closed' THEN 2 ELSE 0 END,
                 CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
                 t.created_at DESC`,
      [filters.status ?? null, filters.priority ?? null, filters.companyId ?? null,
       filters.assignedAdminId ?? null, !!filters.includeDeleted],
    );
    return rows.map((r: any) => this.withAge(r));
  }

  /** Picker options for the page: live tenant companies, their live
   *  branches, and SaaS Admin accounts for assignment. (The shared
   *  /admin/companies list includes the platform company, which a
   *  ticket must never target.) */
  async options(user: AuthedUser) {
    this.requirePlatform(user);
    const [companies, branches, admins] = await Promise.all([
      this.db.platformQuery(
        `SELECT id, name FROM companies
          WHERE deleted_at IS NULL AND NOT is_platform ORDER BY name`),
      this.db.platformQuery(
        `SELECT id, company_id, name, code FROM branches
          WHERE deleted_at IS NULL ORDER BY name`),
      this.db.platformQuery(
        `SELECT e.id, e.full_name, e.login_email FROM employees e
           JOIN employee_roles er ON er.employee_id = e.id
           JOIN roles r ON r.id = er.role_id AND r.company_id IS NULL AND r.name = 'SaaS Admin'
          WHERE e.deleted_at IS NULL ORDER BY e.full_name`),
    ]);
    return { companies, branches, admins };
  }

  async summary(user: AuthedUser) {
    this.requirePlatform(user);
    const rows = await this.db.platformQuery(
      `SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE status = 'open')::int AS open,
              COUNT(*) FILTER (WHERE status = 'in_progress')::int AS in_progress,
              COUNT(*) FILTER (WHERE status = 'waiting')::int AS waiting,
              COUNT(*) FILTER (WHERE status = 'resolved')::int AS resolved,
              COUNT(*) FILTER (WHERE status = 'closed')::int AS closed,
              COUNT(*) FILTER (WHERE status IN ('open','in_progress','waiting')
                                 AND priority IN ('high','urgent'))::int AS urgent_open,
              (SELECT COUNT(*)::int FROM admin_support_tickets WHERE deleted_at IS NOT NULL) AS deleted
         FROM admin_support_tickets WHERE deleted_at IS NULL`,
    );
    return rows[0] ?? { total: 0, open: 0, in_progress: 0, waiting: 0, resolved: 0, closed: 0, urgent_open: 0, deleted: 0 };
  }

  async detail(user: AuthedUser, id: string) {
    this.requirePlatform(user);
    const rows = await this.db.platformQuery(
      `${TICKET_SELECT} WHERE t.id = $1`, [id]);
    if (!rows[0]) throw new NotFoundException('Support ticket not found');
    const replies = await this.db.platformQuery(
      `SELECT r.id, r.ticket_id, r.author_admin_id, e.full_name AS author_name,
              r.body, r.is_internal_note, r.created_at, r.updated_at,
              r.deleted_at, r.delete_reason
         FROM admin_support_ticket_replies r
         JOIN employees e ON e.id = r.author_admin_id
        WHERE r.ticket_id = $1
        ORDER BY r.created_at ASC`, [id]);
    return { ...this.withAge(rows[0]), replies };
  }

  async create(user: AuthedUser, dto: TicketInput) {
    this.requirePlatform(user);
    const v = this.cleanInput(dto, false);
    return this.db.withTransaction(async (client) => {
      await this.assertRefs(client, v);
      const res = await client.query(
        `INSERT INTO admin_support_tickets
           (company_id, branch_id, reported_by_name, reported_by_phone, reported_by_email,
            category, priority, subject, description, assigned_admin_id, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id, status, created_at`,
        [v.companyId, v.branchId ?? null, v.reportedByName, v.reportedByPhone ?? null,
         v.reportedByEmail ?? null, v.category ?? 'general', v.priority ?? 'normal',
         v.subject, v.description, v.assignedAdminId ?? null, user.employeeId],
      );
      await this.audit.log(client, {
        companyId: v.companyId, employeeId: user.employeeId, sessionId: user.sessionId,
        deviceId: user.deviceId, entityTable: 'admin_support_tickets', entityId: res.rows[0].id,
        action: 'create', newValue: `${v.subject} (${v.priority ?? 'normal'})`,
      });
      return res.rows[0];
    });
  }

  async update(user: AuthedUser, id: string, dto: Partial<TicketInput>) {
    this.requirePlatform(user);
    const v = this.cleanInput(dto, true);
    const cols: Record<string, string> = {
      companyId: 'company_id', branchId: 'branch_id', reportedByName: 'reported_by_name',
      reportedByPhone: 'reported_by_phone', reportedByEmail: 'reported_by_email',
      category: 'category', priority: 'priority', subject: 'subject',
      description: 'description', assignedAdminId: 'assigned_admin_id',
    };
    const keys = Object.keys(v).filter((k) => cols[k]);
    if (keys.length === 0) throw new BadRequestException('Nothing to update');
    return this.db.withTransaction(async (client) => {
      const before = await client.query(
        'SELECT * FROM admin_support_tickets WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [id]);
      if (!before.rows[0]) throw new NotFoundException('Support ticket not found');
      await this.assertRefs(client, v, before.rows[0]);
      const sets = keys.map((k, i) => `${cols[k]} = $${i + 2}`).join(', ');
      const res = await client.query(
        `UPDATE admin_support_tickets SET ${sets}, updated_at = now()
          WHERE id = $1 AND deleted_at IS NULL RETURNING *`,
        [id, ...keys.map((k) => v[k])],
      );
      await this.audit.logDiff(client, {
        companyId: res.rows[0].company_id, employeeId: user.employeeId, sessionId: user.sessionId,
        deviceId: user.deviceId, entityTable: 'admin_support_tickets', entityId: id,
      }, before.rows[0], res.rows[0], keys.map((k) => cols[k]));
      return { id, updated: true };
    });
  }

  async assign(user: AuthedUser, id: string, assignedAdminId: string | null) {
    this.requirePlatform(user);
    return this.db.withTransaction(async (client) => {
      const before = await client.query(
        'SELECT assigned_admin_id, company_id FROM admin_support_tickets WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [id]);
      if (!before.rows[0]) throw new NotFoundException('Support ticket not found');
      if (assignedAdminId) await this.assertAdmin(client, assignedAdminId);
      await client.query(
        'UPDATE admin_support_tickets SET assigned_admin_id = $2, updated_at = now() WHERE id = $1',
        [id, assignedAdminId]);
      await this.audit.log(client, {
        companyId: before.rows[0].company_id, employeeId: user.employeeId, sessionId: user.sessionId,
        deviceId: user.deviceId, entityTable: 'admin_support_tickets', entityId: id,
        action: 'assign', fieldName: 'assigned_admin_id',
        oldValue: before.rows[0].assigned_admin_id, newValue: assignedAdminId,
      });
      return { id, assignedAdminId };
    });
  }

  async setStatus(user: AuthedUser, id: string, status: string) {
    this.requirePlatform(user);
    if (!(TICKET_STATUSES as readonly string[]).includes(status)) {
      throw new BadRequestException(`status: must be one of ${TICKET_STATUSES.join(', ')}`);
    }
    return this.db.withTransaction(async (client) => {
      const before = await client.query(
        'SELECT status, company_id FROM admin_support_tickets WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [id]);
      if (!before.rows[0]) throw new NotFoundException('Support ticket not found');
      const from = before.rows[0].status as TicketStatus;
      if (from === status) return { id, status };
      if (!TICKET_TRANSITIONS[from].includes(status as TicketStatus)) {
        throw new BadRequestException(
          from === 'resolved' || from === 'closed'
            ? `A ${from} ticket is reopened, not moved to ${status}`
            : `A ticket cannot move from ${from} to ${status}`);
      }
      const res = await client.query(
        `UPDATE admin_support_tickets
            SET status = $2,
                resolved_at = CASE WHEN $2 = 'resolved' THEN now()
                                   WHEN $2 IN ('open','in_progress','waiting') THEN NULL
                                   ELSE resolved_at END,
                closed_at = CASE WHEN $2 = 'closed' THEN now() ELSE closed_at END,
                updated_at = now()
          WHERE id = $1 RETURNING id, status, resolved_at, closed_at`,
        [id, status],
      );
      await this.audit.log(client, {
        companyId: before.rows[0].company_id, employeeId: user.employeeId, sessionId: user.sessionId,
        deviceId: user.deviceId, entityTable: 'admin_support_tickets', entityId: id,
        action: 'edit', fieldName: 'status', oldValue: from, newValue: status,
      });
      return res.rows[0];
    });
  }

  async reopen(user: AuthedUser, id: string) {
    this.requirePlatform(user);
    return this.db.withTransaction(async (client) => {
      const before = await client.query(
        'SELECT status, company_id FROM admin_support_tickets WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [id]);
      if (!before.rows[0]) throw new NotFoundException('Support ticket not found');
      const from = before.rows[0].status as TicketStatus;
      if (from !== 'resolved' && from !== 'closed') {
        throw new BadRequestException(`Only a resolved or closed ticket can be reopened (this one is ${from})`);
      }
      const res = await client.query(
        `UPDATE admin_support_tickets
            SET status = 'open', resolved_at = NULL, closed_at = NULL,
                reopened_count = reopened_count + 1, updated_at = now()
          WHERE id = $1 RETURNING id, status, reopened_count`,
        [id],
      );
      await this.audit.log(client, {
        companyId: before.rows[0].company_id, employeeId: user.employeeId, sessionId: user.sessionId,
        deviceId: user.deviceId, entityTable: 'admin_support_tickets', entityId: id,
        action: 'reopen', fieldName: 'status', oldValue: from, newValue: 'open',
      });
      return res.rows[0];
    });
  }

  async reply(user: AuthedUser, id: string, dto: { body: string; isInternalNote?: boolean }) {
    this.requirePlatform(user);
    const body = (dto.body ?? '').trim();
    if (body.length < 1) throw new BadRequestException('body: write the reply');
    const internal = !!dto.isInternalNote;
    return this.db.withTransaction(async (client) => {
      const ticket = await client.query(
        'SELECT status, company_id, first_response_at FROM admin_support_tickets WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [id]);
      if (!ticket.rows[0]) throw new NotFoundException('Support ticket not found');
      if (ticket.rows[0].status === 'closed') {
        throw new BadRequestException('This ticket is closed — reopen it before replying');
      }
      const res = await client.query(
        `INSERT INTO admin_support_ticket_replies (ticket_id, author_admin_id, body, is_internal_note)
         VALUES ($1,$2,$3,$4) RETURNING id, created_at`,
        [id, user.employeeId, body, internal],
      );
      if (!internal && !ticket.rows[0].first_response_at) {
        await client.query(
          'UPDATE admin_support_tickets SET first_response_at = now(), updated_at = now() WHERE id = $1', [id]);
      } else {
        await client.query(
          'UPDATE admin_support_tickets SET updated_at = now() WHERE id = $1', [id]);
      }
      await this.audit.log(client, {
        companyId: ticket.rows[0].company_id, employeeId: user.employeeId, sessionId: user.sessionId,
        deviceId: user.deviceId, entityTable: 'admin_support_ticket_replies', entityId: res.rows[0].id,
        action: 'create', newValue: internal ? 'internal note' : 'reply',
      });
      return res.rows[0];
    });
  }

  async updateReply(user: AuthedUser, ticketId: string, replyId: string, body: string) {
    this.requirePlatform(user);
    const text = (body ?? '').trim();
    if (text.length < 1) throw new BadRequestException('body: write the reply');
    return this.db.withTransaction(async (client) => {
      const before = await client.query(
        `SELECT r.body, t.company_id FROM admin_support_ticket_replies r
           JOIN admin_support_tickets t ON t.id = r.ticket_id
          WHERE r.id = $1 AND r.ticket_id = $2 AND r.deleted_at IS NULL FOR UPDATE OF r`,
        [replyId, ticketId]);
      if (!before.rows[0]) throw new NotFoundException('Reply not found');
      await client.query(
        'UPDATE admin_support_ticket_replies SET body = $2, updated_at = now() WHERE id = $1',
        [replyId, text]);
      await this.audit.log(client, {
        companyId: before.rows[0].company_id, employeeId: user.employeeId, sessionId: user.sessionId,
        deviceId: user.deviceId, entityTable: 'admin_support_ticket_replies', entityId: replyId,
        action: 'edit', fieldName: 'body', oldValue: before.rows[0].body, newValue: text,
      });
      return { id: replyId, updated: true };
    });
  }

  async removeReply(user: AuthedUser, ticketId: string, replyId: string, reason: string) {
    this.requirePlatform(user);
    if (!reason || reason.trim().length < 3) throw new BadRequestException('reason: give a reason (min 3 characters)');
    return this.db.withTransaction(async (client) => {
      const res = await client.query(
        `UPDATE admin_support_ticket_replies
            SET deleted_at = now(), deleted_by = $3, delete_reason = $4, updated_at = now()
          WHERE id = $1 AND ticket_id = $2 AND deleted_at IS NULL RETURNING id`,
        [replyId, ticketId, user.employeeId, reason.trim()],
      );
      if (!res.rows[0]) throw new NotFoundException('Reply not found');
      await this.audit.log(client, {
        companyId: null, employeeId: user.employeeId, sessionId: user.sessionId,
        deviceId: user.deviceId, entityTable: 'admin_support_ticket_replies', entityId: replyId,
        action: 'delete', reason: reason.trim(),
      });
      return { id: replyId, deleted: true };
    });
  }

  async restoreReply(user: AuthedUser, ticketId: string, replyId: string) {
    this.requirePlatform(user);
    return this.db.withTransaction(async (client) => {
      const res = await client.query(
        `UPDATE admin_support_ticket_replies
            SET deleted_at = NULL, deleted_by = NULL, delete_reason = NULL, updated_at = now()
          WHERE id = $1 AND ticket_id = $2 AND deleted_at IS NOT NULL RETURNING id`,
        [replyId, ticketId],
      );
      if (!res.rows[0]) throw new NotFoundException('Deleted reply not found');
      await this.audit.log(client, {
        companyId: null, employeeId: user.employeeId, sessionId: user.sessionId,
        deviceId: user.deviceId, entityTable: 'admin_support_ticket_replies', entityId: replyId,
        action: 'restore',
      });
      return { id: replyId, restored: true };
    });
  }

  async remove(user: AuthedUser, id: string, reason: string) {
    this.requirePlatform(user);
    if (!reason || reason.trim().length < 3) throw new BadRequestException('reason: give a reason (min 3 characters)');
    return this.db.withTransaction(async (client) => {
      const res = await client.query(
        `UPDATE admin_support_tickets
            SET deleted_at = now(), deleted_by = $2, delete_reason = $3, updated_at = now()
          WHERE id = $1 AND deleted_at IS NULL RETURNING id, company_id`,
        [id, user.employeeId, reason.trim()],
      );
      if (!res.rows[0]) throw new NotFoundException('Support ticket not found');
      await this.audit.log(client, {
        companyId: res.rows[0].company_id, employeeId: user.employeeId, sessionId: user.sessionId,
        deviceId: user.deviceId, entityTable: 'admin_support_tickets', entityId: id,
        action: 'delete', reason: reason.trim(),
      });
      return { id, deleted: true };
    });
  }

  async restore(user: AuthedUser, id: string) {
    this.requirePlatform(user);
    return this.db.withTransaction(async (client) => {
      const res = await client.query(
        `UPDATE admin_support_tickets
            SET deleted_at = NULL, deleted_by = NULL, delete_reason = NULL, updated_at = now()
          WHERE id = $1 AND deleted_at IS NOT NULL RETURNING id, company_id`,
        [id],
      );
      if (!res.rows[0]) throw new NotFoundException('Deleted support ticket not found');
      await this.audit.log(client, {
        companyId: res.rows[0].company_id, employeeId: user.employeeId, sessionId: user.sessionId,
        deviceId: user.deviceId, entityTable: 'admin_support_tickets', entityId: id,
        action: 'restore',
      });
      return { id, restored: true };
    });
  }
}
