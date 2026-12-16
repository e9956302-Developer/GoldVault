import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { AuditService } from '../audit/audit.service';
import { AuthedUser } from '../auth/auth.types';
import { addDays, deriveBranchStatus, BranchSubRow } from '../subscriptions/subscription-status';

/**
 * SaaS overview + deleted-records console (admin batch SB4; adoption A7
 * dashboard composition and A18 console, scoped by the Team Lead ruling).
 * Platform-only: every method rejects non-platform users, reads run via
 * platformQuery, and the one mutation (restore) runs in a transaction with
 * its audit entry (spec section 11.2).
 *
 * The console covers PLATFORM + MASTER records only. Transaction documents
 * are deliberately absent: their correction path is the paired Return
 * design (spec section 5A), and inventing a restore that re-posts effects
 * here would bypass the central posting service.
 */

interface DeletedEntityDef {
  /** Real table name — the ONLY source of table names in SQL below. */
  table: string;
  /** SQL expression producing the human-readable label for a row. */
  labelSql: string;
  /** True when the table carries company_id and joins to companies. */
  companyScoped: boolean;
}

export const DELETED_ENTITIES: Record<string, DeletedEntityDef> = {
  companies: { table: 'companies', labelSql: 't.name', companyScoped: false },
  plans: { table: 'subscription_plans', labelSql: 't.name', companyScoped: false },
  branches: { table: 'branches', labelSql: "t.name || ' (' || t.code || ')'", companyScoped: true },
  parties: { table: 'parties', labelSql: 't.name', companyScoped: true },
  products: {
    table: 'products',
    labelSql: "CASE WHEN t.sku IS NOT NULL AND t.sku <> '' THEN t.name || ' [' || t.sku || ']' ELSE t.name END",
    companyScoped: true,
  },
  categories: { table: 'product_categories', labelSql: 't.name', companyScoped: true },
  // The entity key is 'counters'; the table (and audit entity_table used by
  // the counters module) is cash_counters.
  counters: { table: 'cash_counters', labelSql: 't.name', companyScoped: true },
  // Login accounts are master records too: a deleted owner/staff account
  // must be restorable from the SaaS side (its owner may be locked out).
  employees: {
    table: 'employees',
    labelSql: "CASE WHEN t.login_email IS NOT NULL THEN t.full_name || ' <' || t.login_email || '>' ELSE t.full_name END",
    companyScoped: true,
  },
  // Full-audit Lane C: the remaining soft-deletable MASTER records were
  // missing, so "Total deleted" understated the true total and these
  // records had no SaaS-side restore path. Transaction documents stay
  // out (paired Return is their correction path).
  party_types: { table: 'party_types', labelSql: "t.name || ' (' || t.code || ')'", companyScoped: true },
  expense_types: { table: 'expense_types', labelSql: 't.name', companyScoped: true },
  roles: { table: 'roles', labelSql: 't.name', companyScoped: true },
  stock_items: { table: 'stock_items', labelSql: "t.tag_no || ' (' || t.status || ')'", companyScoped: true },
  print_templates: { table: 'print_templates', labelSql: "t.name || ' (' || t.doc_type || ')'", companyScoped: true },
  trial_requests: { table: 'trial_requests', labelSql: "t.shop_name || ' <' || t.email || '>'", companyScoped: false },
};

@Injectable()
export class AdminOverviewService {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
  ) {}

  private requirePlatform(user: AuthedUser) {
    if (!user.isPlatform) throw new ForbiddenException('SaaS admin only');
  }

  private entityDef(entity: string): DeletedEntityDef {
    const def = DELETED_ENTITIES[entity];
    if (!def) {
      throw new BadRequestException(
        `Unknown entity '${entity}'. Allowed entities: ${Object.keys(DELETED_ENTITIES).join(', ')}`,
      );
    }
    return def;
  }

  /** One payload for the /admin dashboard (adoption A7 composition). */
  async overview(user: AuthedUser) {
    this.requirePlatform(user);
    const today = new Date().toISOString().slice(0, 10);

    const companyRows = await this.db.platformQuery<{ total: number; active: number; blocked: number; closed: number; new_this_month: number }>(
      `SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE status = 'active')::int AS active,
              COUNT(*) FILTER (WHERE status = 'blocked')::int AS blocked,
              COUNT(*) FILTER (WHERE status = 'closed')::int AS closed,
              COUNT(*) FILTER (WHERE created_at >= date_trunc('month', CURRENT_DATE))::int AS new_this_month
         FROM companies WHERE deleted_at IS NULL`,
    );
    const companies = companyRows[0] ?? { total: 0, active: 0, blocked: 0, closed: 0, new_this_month: 0 };

    // Subscription health: time-based states are DERIVED at read time from
    // the live branch rows (never trusted from the stored status alone).
    const subRows = await this.db.platformQuery<BranchSubRow>(
      `SELECT status, trial_ends_on::text AS trial_ends_on,
              current_period_end::text AS current_period_end,
              grace_ends_on::text AS grace_ends_on, snapshot
         FROM branch_subscriptions WHERE deleted_at IS NULL`,
    );
    const subscriptions = { trialing: 0, active: 0, grace: 0, suspended: 0, cancelled: 0, expired: 0, overdue: 0, expiringWithin30Days: 0 };
    const in30Days = addDays(today, 30);
    for (const row of subRows) {
      const derived = deriveBranchStatus(row, today);
      if (derived === 'trialing' || derived === 'active' || derived === 'grace' || derived === 'expired' || derived === 'suspended' || derived === 'cancelled') {
        subscriptions[derived] += 1;
      }
      const periodEnd = String(row.current_period_end).slice(0, 10);
      if ((derived === 'trialing' || derived === 'active') && periodEnd >= today && periodEnd <= in30Days) {
        subscriptions.expiringWithin30Days += 1;
      }
    }

    const pendingRows = await this.db.platformQuery<{ count: number; amount: string }>(
      `SELECT COUNT(*)::int AS count, COALESCE(SUM(amount), 0) AS amount
         FROM subscription_payments WHERE status = 'pending' AND deleted_at IS NULL`,
    );
    const verifiedRows = await this.db.platformQuery<{ total: string }>(
      `SELECT COALESCE(SUM(amount), 0) AS total
         FROM subscription_payments
        WHERE status = 'verified' AND is_reversal = false AND amount > 0
          AND paid_on >= date_trunc('month', CURRENT_DATE)::date
          AND paid_on < (date_trunc('month', CURRENT_DATE) + interval '1 month')::date
          AND deleted_at IS NULL`,
    );
    const overdueSubs = await this.db.platformQuery<{ n: number }>(
      `SELECT COUNT(DISTINCT bs.id)::int AS n
         FROM branch_subscriptions bs
         JOIN branches b ON b.id = bs.branch_id
        WHERE bs.deleted_at IS NULL
          AND EXISTS (SELECT 1 FROM subscription_invoices i
                       WHERE i.status = 'overdue' AND i.deleted_at IS NULL
                         AND (i.branch_subscription_id = bs.id
                              OR (i.branch_subscription_id IS NULL AND i.company_id = b.company_id)))`,
    );
    subscriptions.overdue = overdueSubs[0]?.n ?? 0;
    const overdueRows = await this.db.platformQuery<{ count: number; outstanding: string }>(
      `SELECT COUNT(*)::int AS count,
              COALESCE(SUM(amount + adjustment - paid_amount), 0) AS outstanding
         FROM subscription_invoices
        WHERE status IN ('unpaid', 'part_paid', 'overdue')
          AND due_date < CURRENT_DATE AND deleted_at IS NULL`,
    );
    const payments = {
      pendingCount: pendingRows[0]?.count ?? 0,
      pendingAmount: pendingRows[0]?.amount ?? '0',
      verifiedThisMonth: verifiedRows[0]?.total ?? '0',
      overdueInvoices: {
        count: overdueRows[0]?.count ?? 0,
        outstanding: overdueRows[0]?.outstanding ?? '0',
      },
    };

    const recentActivity = await this.db.platformQuery(
      `SELECT a.id, a.created_at, a.action, a.entity_table, a.entity_id,
              a.company_id, c.name AS company_name
         FROM audit_log a
         LEFT JOIN companies c ON c.id = a.company_id
        ORDER BY a.created_at DESC, a.id DESC
        LIMIT 10`,
    );

    return { companies, subscriptions, payments, recentActivity };
  }

  /** Soft-deleted rows for one allowlisted entity, across companies. */
  /** Login forensics (Part 1 borrowing, REQ-141): the append-only
   *  login_logs written by AuthService, readable by SaaS Admin only. */
  async listLoginLogs(user: AuthedUser, q: { email?: string; success?: string; from?: string; to?: string; limit?: number }) {
    if (!user.isPlatform) throw new ForbiddenException('SaaS admin only');
    const limit = Math.min(Math.max(q.limit ?? 200, 1), 10000);
    return this.db.platformQuery(
      `SELECT l.id, l.created_at, l.email_attempted, l.success, l.reason, l.ip_address, l.user_agent,
              c.name AS company_name, e.full_name AS employee_name
         FROM login_logs l
         LEFT JOIN companies c ON c.id = l.company_id
         LEFT JOIN employees e ON e.id = l.employee_id
        WHERE ($1::text IS NULL OR l.email_attempted ILIKE $1)
          AND ($2::boolean IS NULL OR l.success = $2)
          AND ($3::date IS NULL OR l.created_at::date >= $3)
          AND ($4::date IS NULL OR l.created_at::date <= $4)
        ORDER BY l.created_at DESC
        LIMIT $5`,
      [q.email ? `%${q.email}%` : null, q.success === undefined ? null : q.success === 'true', q.from ?? null, q.to ?? null, limit],
    );
  }

  /**
   * Whole-table login summary for the strip (11 Dec 2026): the list is
   * capped at the latest 500, so totals aggregate server-side. "Today"
   * is the database CURRENT_DATE — the same day boundary the list's
   * from/to filters use (created_at::date) and the rest of the API's
   * date maths; there is no per-company timezone in the schema.
   */
  async loginLogsSummary(user: AuthedUser) {
    this.requirePlatform(user);
    const rows = await this.db.platformQuery(
      `SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE NOT success AND created_at::date = CURRENT_DATE)::int AS failed_today,
              COUNT(*) FILTER (WHERE success AND created_at::date = CURRENT_DATE)::int AS signed_in_today,
              COUNT(DISTINCT lower(email_attempted)) FILTER (WHERE created_at::date = CURRENT_DATE)::int AS accounts_today
         FROM login_logs`,
    );
    return rows[0] ?? { total: 0, failed_today: 0, signed_in_today: 0, accounts_today: 0 };
  }

  /**
   * Deleted-records summary across every allowlisted entity (11 Dec
   * 2026): by-type counts plus today/this-week/with-reason totals,
   * aggregated server-side so the strip escapes the list's 200-row cap.
   * Table names come only from DELETED_ENTITIES. Optional companyId
   * scopes company-owned entities the same way listDeleted does
   * (companies/plans have no owning company and stay platform-wide).
   */
  async deletedSummary(user: AuthedUser, companyId?: string) {
    this.requirePlatform(user);
    const byType: Record<string, number> = {};
    let total = 0;
    let deletedToday = 0;
    let deletedThisWeek = 0;
    let withReason = 0;
    for (const [entity, def] of Object.entries(DELETED_ENTITIES)) {
      const params: any[] = [];
      let companyFilter = '';
      if (companyId && def.companyScoped) {
        params.push(companyId);
        companyFilter = ` AND t.company_id = $${params.length}`;
      }
      const rows = await this.db.platformQuery<{ total: number; today: number; week: number; reason: number }>(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE t.deleted_at::date = CURRENT_DATE)::int AS today,
                COUNT(*) FILTER (WHERE t.deleted_at >= now() - interval '7 days')::int AS week,
                COUNT(*) FILTER (WHERE t.delete_reason IS NOT NULL AND t.delete_reason <> '')::int AS reason
           FROM ${def.table} t
          WHERE t.deleted_at IS NOT NULL${companyFilter}`,
        params,
      );
      const row = rows[0] ?? { total: 0, today: 0, week: 0, reason: 0 };
      byType[entity] = row.total;
      total += row.total;
      deletedToday += row.today;
      deletedThisWeek += row.week;
      withReason += row.reason;
    }
    return {
      by_type: byType,
      total,
      deleted_today: deletedToday,
      deleted_this_week: deletedThisWeek,
      with_reason: withReason,
    };
  }

  async listDeleted(user: AuthedUser, entity: string, companyId?: string) {
    this.requirePlatform(user);
    const def = this.entityDef(entity);
    const params: any[] = [];
    let companyFilter = '';
    if (companyId && def.companyScoped) {
      params.push(companyId);
      companyFilter = ` AND t.company_id = $${params.length}`;
    }
    // For 'companies' the row IS the company; for 'plans' there is no
    // owning company. Both still expose a company_name for a uniform UI.
    const companyNameSql = def.companyScoped
      ? 'c.name'
      : def.table === 'companies'
        ? 't.name'
        : 'NULL';
    const joinSql = def.companyScoped ? 'LEFT JOIN companies c ON c.id = t.company_id' : '';
    const rows = await this.db.platformQuery(
      `SELECT t.id, ${def.labelSql} AS display_name, ${companyNameSql} AS company_name,
              t.deleted_at, t.delete_reason, d.full_name AS deleted_by_name
         FROM ${def.table} t ${joinSql}
         LEFT JOIN employees d ON d.id = t.deleted_by
        WHERE t.deleted_at IS NOT NULL${companyFilter}
        ORDER BY t.deleted_at DESC
        LIMIT 10000`,
      params,
    );
    return { entity, records: rows };
  }

  /**
   * Restore one soft-deleted record: clear the deletion trio and write the
   * audit entry in the same transaction. The table name comes only from
   * the allowlist map above — the entity key is validated, never
   * interpolated.
   */
  async restore(user: AuthedUser, entity: string, id: string) {
    this.requirePlatform(user);
    const def = this.entityDef(entity);
    return this.db.withTransaction(async (client) => {
      const found = await client.query(
        `SELECT id${def.companyScoped ? ', company_id' : ''} FROM ${def.table}
          WHERE id = $1 AND deleted_at IS NOT NULL`,
        [id],
      );
      if (!found.rows[0]) throw new NotFoundException('Deleted record not found');
      await client.query(
        `UPDATE ${def.table} SET deleted_at = NULL, deleted_by = NULL, delete_reason = NULL WHERE id = $1`,
        [id],
      );
      const auditCompanyId = def.companyScoped
        ? found.rows[0].company_id
        : def.table === 'companies'
          ? id
          : null;
      await this.audit.log(client, {
        companyId: auditCompanyId,
        employeeId: user.employeeId,
        entityTable: def.table,
        entityId: id,
        action: 'restore',
      });
      return { ok: true, entity, id };
    });
  }
}
