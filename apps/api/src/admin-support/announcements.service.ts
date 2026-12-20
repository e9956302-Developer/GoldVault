import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { AuditService } from '../audit/audit.service';
import { AuthedUser } from '../auth/auth.types';

/**
 * Announcements (SaaS Admin options plan, option 5, Phase B): the SaaS
 * Admin publishes a notice to all companies, selected companies, or
 * companies on selected plans, inside a start/end window. Company users
 * read it through the banner API (GET /announcements/active +
 * mark-read); the admin sees read/unread counts per announcement.
 *
 * Audience resolution is one pure function (resolveAudience) used by the
 * admin read-counts and the company-facing list alike, so the two can
 * never disagree. selected_plans resolves through live
 * branch_subscriptions.plan_id (the branch is the subscription unit; any
 * live branch on a selected plan puts the company in the audience,
 * cancelled branch subscriptions excluded). The platform company and
 * soft-deleted companies are never in any audience.
 */

export const ANNOUNCEMENT_AUDIENCES = ['all', 'selected_companies', 'selected_plans'] as const;
export const ANNOUNCEMENT_PRIORITIES = ['normal', 'important'] as const;

export interface AudienceCompany { id: string; planIds: string[] }

export function companyInAudience(
  audience: string, companyIds: string[], planIds: string[], company: AudienceCompany,
): boolean {
  if (audience === 'all') return true;
  if (audience === 'selected_companies') return companyIds.includes(company.id);
  if (audience === 'selected_plans') return company.planIds.some((p) => planIds.includes(p));
  return false;
}

export function resolveAudience(
  audience: string, companyIds: string[], planIds: string[], companies: AudienceCompany[],
): string[] {
  return companies
    .filter((c) => companyInAudience(audience, companyIds, planIds, c))
    .map((c) => c.id);
}

/** Read/unread maths for one announcement, from resolved audience +
 *  read rows. Counts are company-level (a company counts read when any
 *  of its users read it); readUsers is the distinct-reader count. */
export function readCounts(audienceCompanyIds: string[], reads: { company_id: string; employee_id: string }[]) {
  const audience = new Set(audienceCompanyIds);
  const readCompanies = new Set<string>();
  const readUsers = new Set<string>();
  for (const r of reads) {
    if (!audience.has(r.company_id)) continue;
    readCompanies.add(r.company_id);
    readUsers.add(r.employee_id);
  }
  return {
    audienceCompanies: audience.size,
    readCompanies: readCompanies.size,
    unreadCompanies: audience.size - readCompanies.size,
    readUsers: readUsers.size,
  };
}

export interface AnnouncementInput {
  title: string;
  body: string;
  audience?: string;
  companyIds?: string[];
  planIds?: string[];
  startsAt?: string | null;
  endsAt?: string | null;
  priority?: string;
  isActive?: boolean;
}

const ANNOUNCEMENT_SELECT = `
  SELECT a.id, a.title, a.body, a.audience, a.starts_at, a.ends_at, a.priority,
         a.is_active, a.created_by, a.created_at, a.updated_at, a.deleted_at, a.delete_reason,
         COALESCE((SELECT array_agg(ac.company_id) FROM admin_announcement_companies ac
                    WHERE ac.announcement_id = a.id), '{}') AS company_ids,
         COALESCE((SELECT array_agg(ap.plan_id) FROM admin_announcement_plans ap
                    WHERE ap.announcement_id = a.id), '{}') AS plan_ids,
         (SELECT COUNT(DISTINCT r.employee_id)::int FROM admin_announcement_reads r
           WHERE r.announcement_id = a.id) AS read_users,
         (SELECT COUNT(DISTINCT r.company_id)::int FROM admin_announcement_reads r
           WHERE r.announcement_id = a.id) AS read_companies
    FROM admin_announcements a`;

@Injectable()
export class AnnouncementsService {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
  ) {}

  private requirePlatform(user: AuthedUser) {
    if (!user.isPlatform) throw new ForbiddenException('SaaS admin only');
  }

  /** Every live non-platform company with the plan ids its live branch
   *  subscriptions run on — the input resolveAudience works on. */
  private async audienceCompanies(client?: any): Promise<(AudienceCompany & { name: string })[]> {
    const sql = `
      SELECT c.id, c.name,
             COALESCE(array_agg(DISTINCT bs.plan_id) FILTER (WHERE bs.plan_id IS NOT NULL), '{}') AS plan_ids
        FROM companies c
        LEFT JOIN branch_subscriptions bs
          ON bs.company_id = c.id AND bs.deleted_at IS NULL AND bs.status <> 'cancelled'
       WHERE c.deleted_at IS NULL AND NOT c.is_platform
       GROUP BY c.id, c.name
       ORDER BY c.name`;
    const rows = client ? (await client.query(sql)).rows : await this.db.platformQuery(sql);
    return rows.map((r: any) => ({ id: r.id, name: r.name, planIds: r.plan_ids ?? [] }));
  }

  private cleanInput(dto: Partial<AnnouncementInput>, partial: boolean, current?: any) {
    const out: Record<string, any> = {};
    const need = (key: string) => !partial || dto[key as keyof AnnouncementInput] !== undefined;
    if (need('title')) {
      const v = (dto.title ?? '').trim();
      if (v.length < 3) throw new BadRequestException('title: enter a title');
      out.title = v;
    }
    if (need('body')) {
      const v = (dto.body ?? '').trim();
      if (v.length < 3) throw new BadRequestException('body: enter the announcement text');
      out.body = v;
    }
    const audience = dto.audience ?? current?.audience ?? 'all';
    if (dto.audience !== undefined || !partial) {
      if (!(ANNOUNCEMENT_AUDIENCES as readonly string[]).includes(audience)) {
        throw new BadRequestException(`audience: must be one of ${ANNOUNCEMENT_AUDIENCES.join(', ')}`);
      }
      out.audience = audience;
    }
    if (dto.companyIds !== undefined || !partial) {
      out.companyIds = [...new Set((dto.companyIds ?? []).map((s) => String(s).trim()).filter(Boolean))];
    }
    if (dto.planIds !== undefined || !partial) {
      out.planIds = [...new Set((dto.planIds ?? []).map((s) => String(s).trim()).filter(Boolean))];
    }
    // Audience/target coherence is judged on the merged result.
    const companyIds = out.companyIds ?? current?.company_ids ?? [];
    const planIds = out.planIds ?? current?.plan_ids ?? [];
    if (audience === 'selected_companies' && companyIds.length === 0) {
      throw new BadRequestException('companyIds: choose at least one company');
    }
    if (audience === 'selected_plans' && planIds.length === 0) {
      throw new BadRequestException('planIds: choose at least one plan');
    }
    const parseWhen = (value: string | null | undefined, field: string) => {
      if (value === undefined) return undefined;
      if (value === null || value === '') return null;
      const d = new Date(value);
      if (Number.isNaN(d.getTime())) throw new BadRequestException(`${field}: enter a valid date and time`);
      return d.toISOString();
    };
    const startsAt = parseWhen(dto.startsAt, 'startsAt');
    const endsAt = parseWhen(dto.endsAt, 'endsAt');
    if (startsAt !== undefined) out.startsAt = startsAt;
    if (endsAt !== undefined) out.endsAt = endsAt;
    const mergedStart = out.startsAt ?? current?.starts_at ?? null;
    const mergedEnd = out.endsAt !== undefined ? out.endsAt : current?.ends_at ?? null;
    if (mergedStart && mergedEnd && new Date(mergedEnd) <= new Date(mergedStart)) {
      throw new BadRequestException('endsAt: the end must be after the start');
    }
    if (dto.priority !== undefined) {
      if (!(ANNOUNCEMENT_PRIORITIES as readonly string[]).includes(dto.priority)) {
        throw new BadRequestException(`priority: must be one of ${ANNOUNCEMENT_PRIORITIES.join(', ')}`);
      }
      out.priority = dto.priority;
    }
    if (dto.isActive !== undefined) out.isActive = !!dto.isActive;
    return out;
  }

  private async assertTargets(client: any, audience: string, companyIds: string[], planIds: string[]) {
    if (audience === 'selected_companies' && companyIds.length) {
      const res = await client.query(
        `SELECT id FROM companies
          WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL AND NOT is_platform`, [companyIds]);
      if (res.rows.length !== companyIds.length) {
        throw new BadRequestException('companyIds: one of the chosen companies was not found');
      }
    }
    if (audience === 'selected_plans' && planIds.length) {
      const res = await client.query(
        `SELECT id FROM subscription_plans
          WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL`, [planIds]);
      if (res.rows.length !== planIds.length) {
        throw new BadRequestException('planIds: one of the chosen plans was not found');
      }
    }
  }

  private async writeTargets(client: any, id: string, audience: string, companyIds: string[], planIds: string[]) {
    await client.query('DELETE FROM admin_announcement_companies WHERE announcement_id = $1', [id]);
    await client.query('DELETE FROM admin_announcement_plans WHERE announcement_id = $1', [id]);
    if (audience === 'selected_companies') {
      for (const companyId of companyIds) {
        await client.query(
          'INSERT INTO admin_announcement_companies (announcement_id, company_id) VALUES ($1,$2)',
          [id, companyId]);
      }
    }
    if (audience === 'selected_plans') {
      for (const planId of planIds) {
        await client.query(
          'INSERT INTO admin_announcement_plans (announcement_id, plan_id) VALUES ($1,$2)',
          [id, planId]);
      }
    }
  }

  /** Attach audience size + unread count, resolved the same way the
   *  company-facing list resolves (resolveAudience over live companies). */
  private async withCounts(rows: any[]) {
    if (rows.length === 0) return rows;
    const companies = await this.audienceCompanies();
    return rows.map((r) => {
      const audienceIds = resolveAudience(r.audience, r.company_ids ?? [], r.plan_ids ?? [], companies);
      return {
        ...r,
        audience_companies: audienceIds.length,
        unread_companies: Math.max(0, audienceIds.length - (r.read_companies ?? 0)),
      };
    });
  }

  async list(user: AuthedUser, filters: { audience?: string; includeDeleted?: boolean } = {}) {
    this.requirePlatform(user);
    if (filters.audience && !(ANNOUNCEMENT_AUDIENCES as readonly string[]).includes(filters.audience)) {
      throw new BadRequestException(`audience: must be one of ${ANNOUNCEMENT_AUDIENCES.join(', ')}`);
    }
    const rows = await this.db.platformQuery(
      `${ANNOUNCEMENT_SELECT}
        WHERE ($1::text IS NULL OR a.audience = $1)
          AND ($2::boolean OR a.deleted_at IS NULL)
        ORDER BY a.created_at DESC`,
      [filters.audience ?? null, !!filters.includeDeleted],
    );
    return this.withCounts(rows);
  }

  /** Picker options for the page: live tenant companies + live plans. */
  async options(user: AuthedUser) {
    this.requirePlatform(user);
    const [companies, plans] = await Promise.all([
      this.db.platformQuery(
        `SELECT id, name FROM companies
          WHERE deleted_at IS NULL AND NOT is_platform ORDER BY name`),
      this.db.platformQuery(
        `SELECT id, name, duration_months, is_active FROM subscription_plans
          WHERE deleted_at IS NULL ORDER BY name, duration_months`),
    ]);
    return { companies, plans };
  }

  async summary(user: AuthedUser) {
    this.requirePlatform(user);
    const rows = await this.db.platformQuery(
      `SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE is_active AND starts_at <= now()
                                 AND (ends_at IS NULL OR ends_at > now()))::int AS live_now,
              COUNT(*) FILTER (WHERE starts_at > now())::int AS scheduled,
              COUNT(*) FILTER (WHERE ends_at IS NOT NULL AND ends_at <= now())::int AS ended,
              COUNT(*) FILTER (WHERE NOT is_active)::int AS inactive,
              (SELECT COUNT(*)::int FROM admin_announcements WHERE deleted_at IS NOT NULL) AS deleted
         FROM admin_announcements WHERE deleted_at IS NULL`,
    );
    return rows[0] ?? { total: 0, live_now: 0, scheduled: 0, ended: 0, inactive: 0, deleted: 0 };
  }

  async detail(user: AuthedUser, id: string) {
    this.requirePlatform(user);
    const rows = await this.db.platformQuery(`${ANNOUNCEMENT_SELECT} WHERE a.id = $1`, [id]);
    if (!rows[0]) throw new NotFoundException('Announcement not found');
    const [withCount] = await this.withCounts(rows);
    return withCount;
  }

  /** Per-company read state for the Details pop-up: every audience
   *  company, how many of its users read it, and when the first did. */
  async reads(user: AuthedUser, id: string) {
    this.requirePlatform(user);
    const rows = await this.db.platformQuery(`${ANNOUNCEMENT_SELECT} WHERE a.id = $1`, [id]);
    if (!rows[0]) throw new NotFoundException('Announcement not found');
    const ann = rows[0];
    const companies = await this.audienceCompanies();
    const audienceIds = new Set(resolveAudience(ann.audience, ann.company_ids ?? [], ann.plan_ids ?? [], companies));
    const readRows = await this.db.platformQuery(
      `SELECT company_id, employee_id, read_at FROM admin_announcement_reads
        WHERE announcement_id = $1 ORDER BY read_at ASC`, [id]);
    const counts = readCounts([...audienceIds], readRows);
    const perCompany = companies
      .filter((c) => audienceIds.has(c.id))
      .map((c) => {
        const mine = readRows.filter((r: any) => r.company_id === c.id);
        return {
          company_id: c.id, company_name: c.name,
          read_users: new Set(mine.map((r: any) => r.employee_id)).size,
          first_read_at: mine[0]?.read_at ?? null,
        };
      })
      .sort((a, b) => Number(b.read_users > 0) - Number(a.read_users > 0)
        || a.company_name.localeCompare(b.company_name));
    return { announcementId: id, ...counts, companies: perCompany };
  }

  async create(user: AuthedUser, dto: AnnouncementInput) {
    this.requirePlatform(user);
    const v = this.cleanInput(dto, false);
    return this.db.withTransaction(async (client) => {
      await this.assertTargets(client, v.audience, v.companyIds ?? [], v.planIds ?? []);
      const res = await client.query(
        `INSERT INTO admin_announcements
           (title, body, audience, starts_at, ends_at, priority, is_active, created_by)
         VALUES ($1,$2,$3,COALESCE($4::timestamptz, now()),$5,$6,$7,$8)
         RETURNING id, created_at`,
        [v.title, v.body, v.audience, v.startsAt ?? null, v.endsAt ?? null,
         v.priority ?? 'normal', v.isActive ?? true, user.employeeId],
      );
      await this.writeTargets(client, res.rows[0].id, v.audience, v.companyIds ?? [], v.planIds ?? []);
      await this.audit.log(client, {
        companyId: null, employeeId: user.employeeId, sessionId: user.sessionId,
        deviceId: user.deviceId, entityTable: 'admin_announcements', entityId: res.rows[0].id,
        action: 'create', newValue: `${v.title} (${v.audience})`,
      });
      return res.rows[0];
    });
  }

  async update(user: AuthedUser, id: string, dto: Partial<AnnouncementInput>) {
    this.requirePlatform(user);
    return this.db.withTransaction(async (client) => {
      const before = await client.query(
        `${ANNOUNCEMENT_SELECT} WHERE a.id = $1 AND a.deleted_at IS NULL FOR UPDATE OF a`, [id]);
      if (!before.rows[0]) throw new NotFoundException('Announcement not found');
      const current = before.rows[0];
      const v = this.cleanInput(dto, true, current);
      const audience = v.audience ?? current.audience;
      const companyIds = v.companyIds ?? current.company_ids ?? [];
      const planIds = v.planIds ?? current.plan_ids ?? [];
      await this.assertTargets(client, audience, companyIds, planIds);
      const res = await client.query(
        `UPDATE admin_announcements
            SET title = COALESCE($2, title), body = COALESCE($3, body),
                audience = $4,
                starts_at = COALESCE($5::timestamptz, starts_at),
                ends_at = CASE WHEN $6::boolean THEN $7::timestamptz ELSE ends_at END,
                priority = COALESCE($8, priority),
                is_active = COALESCE($9, is_active),
                updated_at = now()
          WHERE id = $1 AND deleted_at IS NULL RETURNING *`,
        [id, v.title ?? null, v.body ?? null, audience, v.startsAt ?? null,
         v.endsAt !== undefined, v.endsAt ?? null, v.priority ?? null,
         v.isActive === undefined ? null : v.isActive],
      );
      if (v.audience !== undefined || v.companyIds !== undefined || v.planIds !== undefined) {
        await this.writeTargets(client, id, audience, companyIds, planIds);
      }
      await this.audit.logDiff(client, {
        companyId: null, employeeId: user.employeeId, sessionId: user.sessionId,
        deviceId: user.deviceId, entityTable: 'admin_announcements', entityId: id,
      }, current, res.rows[0], ['title', 'body', 'audience', 'priority', 'is_active']);
      if (v.companyIds !== undefined || v.planIds !== undefined) {
        await this.audit.log(client, {
          companyId: null, employeeId: user.employeeId, sessionId: user.sessionId,
          deviceId: user.deviceId, entityTable: 'admin_announcements', entityId: id,
          action: 'edit', fieldName: 'audience_targets',
          oldValue: [...(current.company_ids ?? []), ...(current.plan_ids ?? [])].join(','),
          newValue: [...companyIds, ...planIds].join(','),
        });
      }
      return { id, updated: true };
    });
  }

  async remove(user: AuthedUser, id: string, reason: string) {
    this.requirePlatform(user);
    if (!reason || reason.trim().length < 3) throw new BadRequestException('reason: give a reason (min 3 characters)');
    return this.db.withTransaction(async (client) => {
      const res = await client.query(
        `UPDATE admin_announcements
            SET deleted_at = now(), deleted_by = $2, delete_reason = $3, updated_at = now()
          WHERE id = $1 AND deleted_at IS NULL RETURNING id`,
        [id, user.employeeId, reason.trim()],
      );
      if (!res.rows[0]) throw new NotFoundException('Announcement not found');
      await this.audit.log(client, {
        companyId: null, employeeId: user.employeeId, sessionId: user.sessionId,
        deviceId: user.deviceId, entityTable: 'admin_announcements', entityId: id,
        action: 'delete', reason: reason.trim(),
      });
      return { id, deleted: true };
    });
  }

  async restore(user: AuthedUser, id: string) {
    this.requirePlatform(user);
    return this.db.withTransaction(async (client) => {
      const res = await client.query(
        `UPDATE admin_announcements
            SET deleted_at = NULL, deleted_by = NULL, delete_reason = NULL, updated_at = now()
          WHERE id = $1 AND deleted_at IS NOT NULL RETURNING id`,
        [id],
      );
      if (!res.rows[0]) throw new NotFoundException('Deleted announcement not found');
      await this.audit.log(client, {
        companyId: null, employeeId: user.employeeId, sessionId: user.sessionId,
        deviceId: user.deviceId, entityTable: 'admin_announcements', entityId: id,
        action: 'restore',
      });
      return { id, restored: true };
    });
  }

  // ---------- company-facing (banner) ----------

  /** Live announcements for the signed-in company user, important first,
   *  each with this user's read_at (null = unread). Platform accounts
   *  get an empty list — the banner is a company surface. */
  async activeForCompany(user: AuthedUser) {
    if (user.isPlatform) return [];
    const companies = await this.audienceCompanies();
    const mine = companies.find((c) => c.id === user.companyId);
    if (!mine) return [];
    const rows = await this.db.platformQuery(
      `SELECT a.id, a.title, a.body, a.audience, a.starts_at, a.ends_at, a.priority,
              COALESCE((SELECT array_agg(ac.company_id) FROM admin_announcement_companies ac
                         WHERE ac.announcement_id = a.id), '{}') AS company_ids,
              COALESCE((SELECT array_agg(ap.plan_id) FROM admin_announcement_plans ap
                         WHERE ap.announcement_id = a.id), '{}') AS plan_ids,
              (SELECT r.read_at FROM admin_announcement_reads r
                WHERE r.announcement_id = a.id AND r.employee_id = $1) AS read_at
         FROM admin_announcements a
        WHERE a.deleted_at IS NULL AND a.is_active
          AND a.starts_at <= now() AND (a.ends_at IS NULL OR a.ends_at > now())
        ORDER BY CASE a.priority WHEN 'important' THEN 0 ELSE 1 END, a.starts_at DESC`,
      [user.employeeId],
    );
    return rows
      .filter((r: any) => companyInAudience(r.audience, r.company_ids ?? [], r.plan_ids ?? [], mine))
      .map(({ company_ids, plan_ids, ...rest }: any) => rest);
  }

  /** Idempotent: the first read_at stands. An announcement outside the
   *  caller's audience (or not live) is a 404, never a leak. */
  async markRead(user: AuthedUser, id: string) {
    if (user.isPlatform) throw new ForbiddenException('Company accounts only');
    const active = await this.activeForCompany(user);
    if (!active.some((a: any) => a.id === id)) {
      throw new NotFoundException('Announcement not found');
    }
    return this.db.withTransaction(async (client) => {
      const res = await client.query(
        `INSERT INTO admin_announcement_reads (announcement_id, company_id, employee_id)
         VALUES ($1,$2,$3)
         ON CONFLICT (announcement_id, employee_id) DO NOTHING
         RETURNING read_at`,
        [id, user.companyId, user.employeeId],
      );
      let readAt = res.rows[0]?.read_at;
      if (!readAt) {
        const existing = await client.query(
          `SELECT read_at FROM admin_announcement_reads
            WHERE announcement_id = $1 AND employee_id = $2`,
          [id, user.employeeId]);
        readAt = existing.rows[0]?.read_at;
      }
      if (res.rows[0]) {
        await this.audit.log(client, {
          companyId: user.companyId, employeeId: user.employeeId, sessionId: user.sessionId,
          deviceId: user.deviceId, entityTable: 'admin_announcement_reads', entityId: id,
          action: 'read',
        });
      }
      return { id, readAt };
    });
  }
}
