import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { AuditService } from '../audit/audit.service';
import { AuthedUser } from '../auth/auth.types';
import { vEmail, vInt, vMobile, vPhone, vText } from '../common/validate';

export interface LeadDto {
  person?: string;
  shop?: string | null;
  city?: string | null;
  phone?: string | null;
  whatsapp?: string | null;
  email?: string | null;
  source?: string | null;
  interestedPlanId?: string | null;
  branchesCount?: number | string | null;
  status?: string;
  notes?: string | null;
  followUpAt?: string | null;
  /** Set true to save despite the duplicate-phone warning. */
  allowDuplicate?: boolean;
}

export const LEAD_STATUSES = ['new', 'contacted', 'demo', 'trial', 'won', 'lost'] as const;

const COLUMNS = `id, person, shop, city, phone, whatsapp, email, source,
  interested_plan_id, branches_count, status, notes, follow_up_at,
  converted_company_id, created_by, created_at, updated_at, deleted_at, delete_reason`;

const AUDIT_FIELDS = [
  'person', 'shop', 'city', 'phone', 'whatsapp', 'email', 'source',
  'interested_plan_id', 'branches_count', 'status', 'notes', 'follow_up_at',
  'converted_company_id',
];

export interface DuplicateMatch {
  id: string;
  person: string;
  shop: string | null;
  status: string;
  matchedOn: 'phone' | 'whatsapp';
}

/**
 * Which existing live leads collide with a candidate's canonical
 * phone/whatsapp. A number matches in either field on either side —
 * the same mobile saved as Phone on one lead and WhatsApp on another
 * is still the same person. Pure so the rule is unit tested.
 */
export function findDuplicateLeads(
  existing: { id: string; person: string; shop: string | null; status: string; phone: string | null; whatsapp: string | null }[],
  candidate: { phone: string | null; whatsapp: string | null },
  excludeId?: string,
): DuplicateMatch[] {
  const numbers = [candidate.phone, candidate.whatsapp].filter(Boolean) as string[];
  if (numbers.length === 0) return [];
  const matches: DuplicateMatch[] = [];
  for (const row of existing) {
    if (excludeId && row.id === excludeId) continue;
    if (row.phone && numbers.includes(row.phone)) {
      matches.push({ id: row.id, person: row.person, shop: row.shop, status: row.status, matchedOn: 'phone' });
    } else if (row.whatsapp && numbers.includes(row.whatsapp)) {
      matches.push({ id: row.id, person: row.person, shop: row.shop, status: row.status, matchedOn: 'whatsapp' });
    }
  }
  return matches;
}

export function duplicateMessage(matches: DuplicateMatch[], number: string): string {
  const first = matches[0];
  const who = first.shop ? `${first.person} (${first.shop})` : first.person;
  return `A lead with this number already exists: ${who}, status ${first.status}, matching ${number}. Save anyway only if this is a different person.`;
}

/**
 * SaaS Admin Leads / Potential Customers (Phase A option 2). Platform
 * table (migration 0074); SaaS admin only; duplicate phone/whatsapp is
 * blocked with a clear message unless the admin confirms
 * allowDuplicate; a follow-up date auto-creates (or moves) a linked
 * potential_customer reminder; convert marks the lead won and links
 * the company created through the existing Companies flow.
 */
@Injectable()
export class LeadsService {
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
      deviceId: user.deviceId, entityTable: 'admin_leads', entityId: id,
    };
  }

  private clean(dto: LeadDto, partial: boolean) {
    const out: Record<string, unknown> = {};
    const has = (k: keyof LeadDto) => dto[k] !== undefined;
    if (!partial || has('person')) out.person = vText(dto.person, 'Person', { required: true, max: 200 });
    if (!partial || has('shop')) out.shop = vText(dto.shop, 'Shop', { max: 200 }) || null;
    if (!partial || has('city')) out.city = vText(dto.city, 'City', { max: 100 }) || null;
    if (!partial || has('phone')) out.phone = vPhone(dto.phone, 'Phone');
    if (!partial || has('whatsapp')) out.whatsapp = vMobile(dto.whatsapp, 'WhatsApp');
    if (!partial || has('email')) out.email = vEmail(dto.email, 'Email');
    if (!partial || has('source')) out.source = vText(dto.source, 'Source', { max: 100 }) || null;
    if (!partial || has('interestedPlanId')) out.interested_plan_id = dto.interestedPlanId?.trim() || null;
    if (!partial || has('branchesCount')) {
      out.branches_count = dto.branchesCount === null || dto.branchesCount === undefined || dto.branchesCount === ''
        ? null
        : vInt(dto.branchesCount, 'Branches', { min: 1, max: 1000 });
    }
    if (!partial || has('status')) {
      const status = dto.status ?? 'new';
      if (!(LEAD_STATUSES as readonly string[]).includes(status)) {
        throw new BadRequestException(`Status must be one of ${LEAD_STATUSES.join(', ')}`);
      }
      out.status = status;
    }
    if (!partial || has('notes')) out.notes = vText(dto.notes, 'Notes', { max: 4000 }) || null;
    if (!partial || has('followUpAt')) {
      if (!dto.followUpAt) {
        out.follow_up_at = null;
      } else {
        const at = new Date(dto.followUpAt);
        if (Number.isNaN(at.getTime())) throw new BadRequestException('Follow-up must be a valid date and time');
        out.follow_up_at = at.toISOString();
      }
    }
    return out;
  }

  async list(user: AuthedUser, opts: { status?: string; includeDeleted?: boolean } = {}) {
    this.requirePlatform(user);
    if (opts.status && !(LEAD_STATUSES as readonly string[]).includes(opts.status)) {
      throw new BadRequestException(`status: must be one of ${LEAD_STATUSES.join(', ')}`);
    }
    return this.db.platformQuery(
      `SELECT l.id, l.person, l.shop, l.city, l.phone, l.whatsapp, l.email, l.source,
              l.interested_plan_id, p.name AS interested_plan_name, l.branches_count,
              l.status, l.notes, l.follow_up_at, l.converted_company_id,
              c.name AS converted_company_name, l.created_by, l.created_at, l.updated_at,
              l.deleted_at, l.delete_reason
         FROM admin_leads l
         LEFT JOIN subscription_plans p ON p.id = l.interested_plan_id
         LEFT JOIN companies c ON c.id = l.converted_company_id
        WHERE ($1::text IS NULL OR l.status = $1)
          AND ($2::boolean OR l.deleted_at IS NULL)
        ORDER BY l.created_at DESC`,
      [opts.status ?? null, !!opts.includeDeleted],
    );
  }

  async summary(user: AuthedUser) {
    this.requirePlatform(user);
    const rows = await this.db.platformQuery(
      `SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE status = 'new')::int AS new,
              COUNT(*) FILTER (WHERE status = 'contacted')::int AS contacted,
              COUNT(*) FILTER (WHERE status = 'demo')::int AS demo,
              COUNT(*) FILTER (WHERE status = 'trial')::int AS trial,
              COUNT(*) FILTER (WHERE status = 'won')::int AS won,
              COUNT(*) FILTER (WHERE status = 'lost')::int AS lost,
              (SELECT COUNT(*)::int FROM admin_leads WHERE deleted_at IS NOT NULL) AS deleted
         FROM admin_leads
        WHERE deleted_at IS NULL`,
    );
    return rows[0] ?? { total: 0, new: 0, contacted: 0, demo: 0, trial: 0, won: 0, lost: 0, deleted: 0 };
  }

  private async assertNoDuplicate(
    client: any,
    candidate: { phone: string | null; whatsapp: string | null },
    allowDuplicate: boolean,
    excludeId?: string,
  ) {
    if (allowDuplicate) return;
    const numbers = [candidate.phone, candidate.whatsapp].filter(Boolean) as string[];
    if (numbers.length === 0) return;
    const res = await client.query(
      `SELECT id, person, shop, status, phone, whatsapp FROM admin_leads
        WHERE deleted_at IS NULL AND (phone = ANY($1::text[]) OR whatsapp = ANY($1::text[]))`,
      [numbers],
    );
    const matches = findDuplicateLeads(res.rows, candidate, excludeId);
    if (matches.length > 0) {
      throw new BadRequestException(duplicateMessage(matches, numbers[0]));
    }
  }

  private async assertPlanLive(client: any, planId: unknown) {
    if (!planId) return;
    const res = await client.query(
      'SELECT id FROM subscription_plans WHERE id = $1 AND deleted_at IS NULL', [planId]);
    if (!res.rows[0]) throw new BadRequestException('Interested plan not found (it may have been deleted)');
  }

  /**
   * Keep the auto follow-up reminder in step with the lead: setting
   * follow_up_at creates a linked potential_customer reminder (or
   * moves the existing open one); clearing it completes the open
   * auto reminder. Runs inside the lead's transaction, audited as a
   * reminder create/edit.
   */
  private async syncFollowUpReminder(user: AuthedUser, client: any, lead: any) {
    const open = await client.query(
      `SELECT id, remind_at FROM admin_reminders
        WHERE lead_id = $1 AND type = 'potential_customer'
          AND status <> 'done' AND deleted_at IS NULL
        ORDER BY created_at DESC LIMIT 1`,
      [lead.id],
    );
    const existing = open.rows[0];
    if (!lead.follow_up_at) {
      if (existing) {
        await client.query(
          `UPDATE admin_reminders SET status = 'done', snoozed_until = NULL, updated_at = now() WHERE id = $1`,
          [existing.id],
        );
        await this.audit.log(client, {
          companyId: null, employeeId: user.employeeId, sessionId: user.sessionId,
          deviceId: user.deviceId, entityTable: 'admin_reminders', entityId: existing.id,
          action: 'complete', newValue: 'follow-up cleared on lead',
        });
      }
      return;
    }
    const title = `Follow up ${lead.shop || lead.person}`;
    if (existing) {
      await client.query(
        `UPDATE admin_reminders
            SET title = $2, person = $3, company_name = $4, phone = $5, whatsapp = $6,
                email = $7, remind_at = $8, status = 'pending', snoozed_until = NULL,
                updated_at = now()
          WHERE id = $1`,
        [existing.id, title, lead.person, lead.shop, lead.phone, lead.whatsapp, lead.email,
         new Date(lead.follow_up_at).toISOString()],
      );
      await this.audit.log(client, {
        companyId: null, employeeId: user.employeeId, sessionId: user.sessionId,
        deviceId: user.deviceId, entityTable: 'admin_reminders', entityId: existing.id,
        action: 'edit', fieldName: 'remind_at',
        oldValue: new Date(existing.remind_at).toISOString(),
        newValue: new Date(lead.follow_up_at).toISOString(),
      });
      return;
    }
    const res = await client.query(
      `INSERT INTO admin_reminders
         (type, title, person, company_name, phone, whatsapp, email, remind_at, lead_id, created_by)
       VALUES ('potential_customer', $1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING id`,
      [title, lead.person, lead.shop, lead.phone, lead.whatsapp, lead.email,
       new Date(lead.follow_up_at).toISOString(), lead.id, user.employeeId],
    );
    await this.audit.log(client, {
      companyId: null, employeeId: user.employeeId, sessionId: user.sessionId,
      deviceId: user.deviceId, entityTable: 'admin_reminders', entityId: res.rows[0].id,
      action: 'create', newValue: `${title} @ ${new Date(lead.follow_up_at).toISOString()}`,
    });
  }

  async create(user: AuthedUser, dto: LeadDto) {
    this.requirePlatform(user);
    const values = this.clean(dto, false);
    if (!values.phone && !values.whatsapp && !values.email) {
      throw new BadRequestException('Give at least one contact: Phone, WhatsApp or Email');
    }
    return this.db.withTransaction(async (client) => {
      await this.assertPlanLive(client, values.interested_plan_id);
      await this.assertNoDuplicate(
        client,
        { phone: values.phone as string | null, whatsapp: values.whatsapp as string | null },
        !!dto.allowDuplicate,
      );
      const keys = Object.keys(values);
      const res = await client.query(
        `INSERT INTO admin_leads (${keys.join(', ')}, created_by)
         VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')}, $${keys.length + 1})
         RETURNING ${COLUMNS}`,
        [...keys.map((k) => values[k]), user.employeeId],
      );
      const row = res.rows[0];
      await this.audit.log(client, {
        ...this.auditCtx(user, row.id), action: 'create',
        newValue: row.shop ? `${row.person} (${row.shop})` : row.person,
      });
      await this.syncFollowUpReminder(user, client, row);
      return row;
    });
  }

  async update(user: AuthedUser, id: string, dto: LeadDto) {
    this.requirePlatform(user);
    const values = this.clean(dto, true);
    if (Object.keys(values).length === 0) throw new BadRequestException('Nothing to update');
    return this.db.withTransaction(async (client) => {
      const before = await this.load(client, id);
      if ('interested_plan_id' in values) await this.assertPlanLive(client, values.interested_plan_id);
      const phone = ('phone' in values ? values.phone : before.phone) as string | null;
      const whatsapp = ('whatsapp' in values ? values.whatsapp : before.whatsapp) as string | null;
      const email = ('email' in values ? values.email : before.email) as string | null;
      if (!phone && !whatsapp && !email) {
        throw new BadRequestException('Give at least one contact: Phone, WhatsApp or Email');
      }
      if ('phone' in values || 'whatsapp' in values) {
        await this.assertNoDuplicate(client, { phone, whatsapp }, !!dto.allowDuplicate, id);
      }
      const keys = Object.keys(values);
      const res = await client.query(
        `UPDATE admin_leads
            SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}, updated_at = now()
          WHERE id = $1 AND deleted_at IS NULL
          RETURNING ${COLUMNS}`,
        [id, ...keys.map((k) => values[k])],
      );
      await this.audit.logDiff(client, this.auditCtx(user, id), before, res.rows[0], AUDIT_FIELDS);
      await this.syncFollowUpReminder(user, client, res.rows[0]);
      return res.rows[0];
    });
  }

  /**
   * Convert: mark won and, when the company already exists (created
   * through the Companies flow), link it. Company creation itself
   * stays in /admin/companies — this never creates a company.
   */
  async convert(user: AuthedUser, id: string, dto: { companyId?: string | null }) {
    this.requirePlatform(user);
    return this.db.withTransaction(async (client) => {
      const before = await this.load(client, id);
      if (before.status === 'won' && before.converted_company_id) {
        throw new BadRequestException('This lead is already converted and linked to a company');
      }
      const companyId = dto.companyId?.trim() || null;
      if (companyId) {
        const company = await client.query(
          'SELECT id, name FROM companies WHERE id = $1 AND deleted_at IS NULL', [companyId]);
        if (!company.rows[0]) throw new BadRequestException('Company not found (it may have been deleted)');
      }
      const res = await client.query(
        `UPDATE admin_leads
            SET status = 'won', converted_company_id = COALESCE($2, converted_company_id),
                follow_up_at = NULL, updated_at = now()
          WHERE id = $1 AND deleted_at IS NULL
          RETURNING ${COLUMNS}`,
        [id, companyId],
      );
      await this.audit.log(client, {
        ...this.auditCtx(user, id), action: 'convert',
        oldValue: before.status,
        newValue: companyId ? `won, company ${companyId}` : 'won',
      });
      await this.syncFollowUpReminder(user, client, res.rows[0]);
      return res.rows[0];
    });
  }

  async remove(user: AuthedUser, id: string, reason: string) {
    this.requirePlatform(user);
    if (!reason || reason.trim().length < 3) throw new BadRequestException('reason: give a reason (min 3 characters)');
    return this.db.withTransaction(async (client) => {
      const res = await client.query(
        `UPDATE admin_leads SET deleted_at = now(), deleted_by = $2, delete_reason = $3, updated_at = now()
          WHERE id = $1 AND deleted_at IS NULL RETURNING id, person, shop`,
        [id, user.employeeId, reason.trim()],
      );
      if (!res.rows[0]) throw new NotFoundException('Lead not found');
      await this.audit.log(client, {
        ...this.auditCtx(user, id), action: 'delete',
        oldValue: res.rows[0].shop ? `${res.rows[0].person} (${res.rows[0].shop})` : res.rows[0].person,
        reason: reason.trim(),
      });
      return { id, deleted: true };
    });
  }

  async restore(user: AuthedUser, id: string) {
    this.requirePlatform(user);
    return this.db.withTransaction(async (client) => {
      const res = await client.query(
        `UPDATE admin_leads SET deleted_at = NULL, deleted_by = NULL, delete_reason = NULL, updated_at = now()
          WHERE id = $1 AND deleted_at IS NOT NULL RETURNING id, person`,
        [id],
      );
      if (!res.rows[0]) throw new NotFoundException('Deleted lead not found');
      await this.audit.log(client, {
        ...this.auditCtx(user, id), action: 'restore', newValue: res.rows[0].person,
      });
      return { id, restored: true };
    });
  }

  private async load(client: any, id: string) {
    const res = await client.query(
      `SELECT ${COLUMNS} FROM admin_leads WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, [id]);
    if (!res.rows[0]) throw new NotFoundException('Lead not found');
    return res.rows[0];
  }
}
