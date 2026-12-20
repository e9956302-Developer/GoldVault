import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { AuthedUser } from '../auth/auth.types';

/**
 * Audit/Login Activity (SaaS Admin options item 7, Phase C). One
 * read-only, platform-only feed unifying:
 * - login_logs (every sign-in attempt; reason='locked' is a lockout
 *   refusal — AuthService writes it when the 10-failure/30-minute
 *   lock is in force), and
 * - audit_log rows whose actor is a SaaS Admin (platform-company
 *   employee holding the NULL-company 'SaaS Admin' role — the same
 *   test the auth guard uses for isPlatform).
 * The auth and audit modules are not edited. Device/browser comes
 * from the stored user agent (login) or the named device label
 * (audit); a browser cannot provide a MAC address and none is claimed.
 */

export const ACTIVITY_TYPES = ['login_success', 'login_failed', 'lockout', 'admin_action'] as const;
export type ActivityType = (typeof ACTIVITY_TYPES)[number];

export interface ActivityQuery {
  type?: string;
  companyId?: string;
  /** Actor name/email contains (admin or user). */
  actor?: string;
  /** Free search across actor, email, company, action, entity, reason. */
  q?: string;
  from?: string;
  to?: string;
  limit?: number;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function summaryFor(row: any): string {
  if (row.type === 'login_success') return 'Signed in';
  if (row.type === 'lockout') return 'Sign-in refused — account locked';
  if (row.type === 'login_failed') {
    return row.reason ? `Sign-in failed (${row.reason})` : 'Sign-in failed';
  }
  const parts = [row.action, row.entity_table].filter(Boolean).join(' · ');
  const detail = row.field_name
    ? `${row.field_name}: ${row.old_value ?? '—'} → ${row.new_value ?? '—'}`
    : row.document_no
      ? `Doc ${row.document_no}`
      : row.reason
        ? row.reason
        : '';
  return detail ? `${parts} — ${detail}` : parts;
}

@Injectable()
export class ActivityService {
  constructor(private readonly db: DbService) {}

  private requirePlatform(user: AuthedUser) {
    if (!user.isPlatform) throw new ForbiddenException('SaaS admin only');
  }

  async listActivity(user: AuthedUser, query: ActivityQuery) {
    this.requirePlatform(user);
    const type = (query.type ?? '').trim() || null;
    if (type && !(ACTIVITY_TYPES as readonly string[]).includes(type)) {
      throw new BadRequestException(`type: must be one of ${ACTIVITY_TYPES.join(', ')}`);
    }
    for (const [field, value] of [['from', query.from], ['to', query.to]] as const) {
      if (value && !DATE_RE.test(value)) {
        throw new BadRequestException(`${field}: use a date like 2026-12-20`);
      }
    }
    if (query.from && query.to && query.from > query.to) {
      throw new BadRequestException('from: must be on or before to');
    }
    const limit = Math.min(Math.max(Math.trunc(query.limit ?? 500) || 500, 1), 10000);
    const actor = query.actor?.trim() ? `%${query.actor.trim()}%` : null;
    const q = query.q?.trim() ? `%${query.q.trim()}%` : null;

    // One UNION ALL; filters apply inside each branch so the LIMIT
    // caps the unified, newest-first result. $1 type, $2 companyId,
    // $3 actor, $4 q, $5 from, $6 to, $7 limit.
    const rows = await this.db.platformQuery(
      `SELECT * FROM (
         SELECT 'login:' || l.id AS id, l.created_at AS occurred_at,
                CASE WHEN l.success THEN 'login_success'
                     WHEN l.reason = 'locked' THEN 'lockout'
                     ELSE 'login_failed' END AS type,
                e.full_name AS actor_name, l.email_attempted AS actor_email,
                l.company_id, c.name AS company_name,
                l.ip_address::text AS ip_address, l.user_agent AS device,
                l.reason, NULL::text AS action, NULL::text AS entity_table,
                NULL::text AS document_no, NULL::text AS field_name,
                NULL::text AS old_value, NULL::text AS new_value
           FROM login_logs l
           LEFT JOIN companies c ON c.id = l.company_id
           LEFT JOIN employees e ON e.id = l.employee_id
          WHERE ($1::text IS NULL OR $1 IN ('login_success', 'login_failed', 'lockout'))
            AND ($1::text IS NULL
                 OR ($1 = 'login_success' AND l.success)
                 OR ($1 = 'lockout' AND NOT l.success AND l.reason = 'locked')
                 OR ($1 = 'login_failed' AND NOT l.success AND COALESCE(l.reason, '') <> 'locked'))
            AND ($2::uuid IS NULL OR l.company_id = $2)
            AND ($3::text IS NULL OR e.full_name ILIKE $3 OR l.email_attempted ILIKE $3)
            AND ($4::text IS NULL OR l.email_attempted ILIKE $4
                 OR COALESCE(e.full_name, '') ILIKE $4
                 OR COALESCE(c.name, '') ILIKE $4
                 OR COALESCE(l.reason, '') ILIKE $4
                 OR COALESCE(l.ip_address::text, '') ILIKE $4)
            AND ($5::date IS NULL OR l.created_at::date >= $5)
            AND ($6::date IS NULL OR l.created_at::date <= $6)
         UNION ALL
         SELECT 'audit:' || a.id AS id, a.created_at AS occurred_at,
                'admin_action' AS type,
                e.full_name AS actor_name, e.login_email AS actor_email,
                a.company_id, c.name AS company_name,
                a.ip_address::text AS ip_address, d.label AS device,
                a.reason, a.action, a.entity_table,
                a.document_no, a.field_name, a.old_value, a.new_value
           FROM audit_log a
           JOIN employees e ON e.id = a.employee_id
           JOIN companies pc ON pc.id = e.company_id AND pc.is_platform = true
           LEFT JOIN companies c ON c.id = a.company_id
           LEFT JOIN devices d ON d.id = a.device_id
          WHERE EXISTS (SELECT 1 FROM employee_roles er
                          JOIN roles r ON r.id = er.role_id
                         WHERE er.employee_id = e.id
                           AND r.company_id IS NULL AND r.name = 'SaaS Admin')
            AND ($1::text IS NULL OR $1 = 'admin_action')
            AND ($2::uuid IS NULL OR a.company_id = $2)
            AND ($3::text IS NULL OR e.full_name ILIKE $3 OR COALESCE(e.login_email, '') ILIKE $3)
            AND ($4::text IS NULL OR COALESCE(e.full_name, '') ILIKE $4
                 OR COALESCE(e.login_email, '') ILIKE $4
                 OR COALESCE(c.name, '') ILIKE $4
                 OR a.action ILIKE $4 OR a.entity_table ILIKE $4
                 OR COALESCE(a.document_no, '') ILIKE $4
                 OR COALESCE(a.reason, '') ILIKE $4
                 OR COALESCE(a.ip_address::text, '') ILIKE $4)
            AND ($5::date IS NULL OR a.created_at::date >= $5)
            AND ($6::date IS NULL OR a.created_at::date <= $6)
       ) feed
       ORDER BY occurred_at DESC, id DESC
       LIMIT $7`,
      [type, query.companyId?.trim() || null, actor, q, query.from ?? null, query.to ?? null, limit],
    );

    const items = rows.map((row: any) => ({
      id: row.id,
      occurredAt: row.occurred_at,
      type: row.type as ActivityType,
      actorName: row.actor_name ?? null,
      actorEmail: row.actor_email ?? null,
      companyId: row.company_id ?? null,
      companyName: row.company_name ?? null,
      ipAddress: row.ip_address ?? null,
      device: row.device ?? null,
      summary: summaryFor(row),
    }));
    const counts = { login_success: 0, login_failed: 0, lockout: 0, admin_action: 0 };
    for (const item of items) counts[item.type] += 1;
    return { items, counts, limit, capped: items.length >= limit };
  }

  /** Company options for the filter dropdown (customer companies). */
  async listCompanies(user: AuthedUser) {
    this.requirePlatform(user);
    return this.db.platformQuery(
      `SELECT id, name FROM companies
        WHERE deleted_at IS NULL AND is_platform = false
        ORDER BY name`,
    );
  }
}
