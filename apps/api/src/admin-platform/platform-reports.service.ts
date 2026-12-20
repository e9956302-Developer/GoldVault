import { ForbiddenException, Injectable } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { AuthedUser } from '../auth/auth.types';
import { deriveBranchStatus, BranchSubRow } from '../subscriptions/subscription-status';
import { bucketGrowth, computeMrr, monthlyEquivalent, MrrRow } from './platform-math';

/**
 * Platform Reports (SaaS Admin options item 6, Phase C). Read-only
 * aggregates over companies/branches/employees, branch_subscriptions,
 * subscription_invoices and subscription_payments (payments module is
 * not touched; its tables are read only). Platform-only.
 *
 * Definitions (locked; the screen states the MRR one):
 * - Customer companies/branches/users exclude the platform company
 *   (companies.is_platform); SaaS admin accounts are counted apart.
 * - Subscription states are DERIVED at read time per branch
 *   (deriveBranchStatus), never the stored status alone.
 * - MRR: see platform-math.ts — derived-active branch subscriptions,
 *   snapshot price / snapshot duration_months, nearest rupee.
 * - Revenue collected: NET verified payments — SUM(amount) over
 *   status='verified' rows, reversal rows included (they carry the
 *   negated amount, so the sum is what was actually kept). Discounts
 *   given: SUM(discount) over the same set (reversals negate it).
 * - Pending dues: outstanding on unpaid/part_paid/overdue invoices,
 *   amount + adjustment - paid_amount. Payments awaiting review are
 *   reported separately, not netted against dues.
 */

interface SubReportRow extends BranchSubRow {
  company_id: string;
  plan_id: string | null;
  plan_name: string | null;
  snapshot_price: string | null;
  snapshot_duration: string | null;
  plan_price: string | null;
  plan_duration: number | null;
}

@Injectable()
export class PlatformReportsService {
  constructor(private readonly db: DbService) {}

  private requirePlatform(user: AuthedUser) {
    if (!user.isPlatform) throw new ForbiddenException('SaaS admin only');
  }

  async platformReports(user: AuthedUser) {
    this.requirePlatform(user);
    const today = new Date().toISOString().slice(0, 10);

    const [counts] = await this.db.platformQuery(
      `SELECT
         (SELECT COUNT(*)::int FROM companies
           WHERE deleted_at IS NULL AND is_platform = false) AS companies,
         (SELECT COUNT(*)::int FROM companies
           WHERE deleted_at IS NULL AND is_platform = false AND status = 'blocked') AS companies_blocked,
         (SELECT COUNT(*)::int FROM companies
           WHERE deleted_at IS NULL AND is_platform = false AND status = 'closed') AS companies_closed,
         (SELECT COUNT(*)::int FROM branches b
            JOIN companies c ON c.id = b.company_id
           WHERE b.deleted_at IS NULL AND c.deleted_at IS NULL AND c.is_platform = false) AS branches,
         (SELECT COUNT(*)::int FROM employees e
            JOIN companies c ON c.id = e.company_id
           WHERE e.deleted_at IS NULL AND c.deleted_at IS NULL AND c.is_platform = false) AS users,
         (SELECT COUNT(*)::int FROM employees e
            JOIN companies c ON c.id = e.company_id
           WHERE e.deleted_at IS NULL AND e.is_active = true
             AND c.deleted_at IS NULL AND c.is_platform = false) AS users_active,
         (SELECT COUNT(*)::int FROM employees e
            JOIN companies c ON c.id = e.company_id
           WHERE e.deleted_at IS NULL AND c.is_platform = true) AS platform_admins`,
    );

    const subRows = await this.db.platformQuery<SubReportRow>(
      `SELECT bs.company_id, bs.plan_id, bs.status,
              bs.trial_ends_on::text AS trial_ends_on,
              bs.current_period_end::text AS current_period_end,
              bs.grace_ends_on::text AS grace_ends_on, bs.snapshot,
              COALESCE(bs.snapshot->>'plan_name', p.name) AS plan_name,
              bs.snapshot->>'price' AS snapshot_price,
              bs.snapshot->>'duration_months' AS snapshot_duration,
              p.price::text AS plan_price, p.duration_months AS plan_duration
         FROM branch_subscriptions bs
         JOIN companies c ON c.id = bs.company_id AND c.is_platform = false
         LEFT JOIN subscription_plans p ON p.id = bs.plan_id
        WHERE bs.deleted_at IS NULL`,
    );

    const subscriptions = { trialing: 0, active: 0, grace: 0, expired: 0, suspended: 0, cancelled: 0 };
    const mrrRows: MrrRow[] = [];
    const planMap = new Map<string, {
      planId: string | null; planName: string; branches: number;
      companies: Set<string>; trialing: number; active: number; grace: number;
      expired: number; suspended: number; cancelled: number; mrrSum: number;
    }>();
    for (const row of subRows) {
      const derived = deriveBranchStatus(row, today);
      subscriptions[derived] += 1;
      const mrrRow: MrrRow = {
        derivedStatus: derived,
        snapshotPrice: row.snapshot_price,
        snapshotDurationMonths: row.snapshot_duration,
        planPrice: row.plan_price,
        planDurationMonths: row.plan_duration,
      };
      mrrRows.push(mrrRow);
      const key = row.plan_id ?? `name:${row.plan_name ?? 'Unknown plan'}`;
      let plan = planMap.get(key);
      if (!plan) {
        plan = {
          planId: row.plan_id, planName: row.plan_name ?? 'Unknown plan',
          branches: 0, companies: new Set(), trialing: 0, active: 0, grace: 0,
          expired: 0, suspended: 0, cancelled: 0, mrrSum: 0,
        };
        planMap.set(key, plan);
      }
      plan.branches += 1;
      plan.companies.add(row.company_id);
      plan[derived] += 1;
      if (derived === 'active') plan.mrrSum += monthlyEquivalent(mrrRow) ?? 0;
    }
    const mrr = computeMrr(mrrRows);
    const plans = [...planMap.values()]
      .map((p) => ({
        planId: p.planId, planName: p.planName, branches: p.branches,
        companies: p.companies.size, trialing: p.trialing, active: p.active,
        grace: p.grace, expired: p.expired, suspended: p.suspended,
        cancelled: p.cancelled, mrr: Math.round(p.mrrSum),
      }))
      .sort((a, b) => b.mrr - a.mrr || b.branches - a.branches || a.planName.localeCompare(b.planName));

    const [money] = await this.db.platformQuery(
      `SELECT
         (SELECT COALESCE(SUM(amount), 0) FROM subscription_payments
           WHERE status = 'verified' AND deleted_at IS NULL) AS revenue_collected,
         (SELECT COALESCE(SUM(amount), 0) FROM subscription_payments
           WHERE status = 'verified' AND deleted_at IS NULL
             AND paid_on >= date_trunc('month', CURRENT_DATE)::date
             AND paid_on < (date_trunc('month', CURRENT_DATE) + interval '1 month')::date)
           AS revenue_this_month,
         (SELECT COALESCE(SUM(discount), 0) FROM subscription_payments
           WHERE status = 'verified' AND deleted_at IS NULL) AS discounts_given,
         (SELECT COUNT(*)::int FROM subscription_payments
           WHERE status = 'pending' AND deleted_at IS NULL) AS pending_payments_count,
         (SELECT COALESCE(SUM(amount), 0) FROM subscription_payments
           WHERE status = 'pending' AND deleted_at IS NULL) AS pending_payments_amount,
         (SELECT COUNT(*)::int FROM subscription_invoices
           WHERE status IN ('unpaid', 'part_paid', 'overdue') AND deleted_at IS NULL)
           AS pending_dues_count,
         (SELECT COALESCE(SUM(amount + adjustment - paid_amount), 0) FROM subscription_invoices
           WHERE status IN ('unpaid', 'part_paid', 'overdue') AND deleted_at IS NULL)
           AS pending_dues_amount,
         (SELECT COUNT(*)::int FROM subscription_invoices
           WHERE status IN ('unpaid', 'part_paid', 'overdue')
             AND due_date < CURRENT_DATE AND deleted_at IS NULL) AS overdue_dues_count,
         (SELECT COALESCE(SUM(amount + adjustment - paid_amount), 0) FROM subscription_invoices
           WHERE status IN ('unpaid', 'part_paid', 'overdue')
             AND due_date < CURRENT_DATE AND deleted_at IS NULL) AS overdue_dues_amount`,
    );

    // Growth inputs: one grouped row per month from each source; the
    // pure bucketer zero-fills the last 12 months.
    const companyGrowth = await this.db.platformQuery<{ month: string; companies: number }>(
      `SELECT to_char(date_trunc('month', created_at), 'YYYY-MM') AS month,
              COUNT(*)::int AS companies
         FROM companies
        WHERE deleted_at IS NULL AND is_platform = false
          AND created_at >= date_trunc('month', CURRENT_DATE) - interval '11 months'
        GROUP BY 1`,
    );
    const revenueGrowth = await this.db.platformQuery<{ month: string; revenue: string }>(
      `SELECT to_char(date_trunc('month', paid_on), 'YYYY-MM') AS month,
              COALESCE(SUM(amount), 0) AS revenue
         FROM subscription_payments
        WHERE status = 'verified' AND deleted_at IS NULL
          AND paid_on >= (date_trunc('month', CURRENT_DATE) - interval '11 months')::date
        GROUP BY 1`,
    );
    const growth = bucketGrowth(today, [
      ...companyGrowth.map((r) => ({ month: r.month, companies: r.companies })),
      ...revenueGrowth.map((r) => ({ month: r.month, revenue: r.revenue })),
    ]);

    const num = (v: unknown) => Math.round(Number(v ?? 0) || 0);
    return {
      generatedAt: new Date().toISOString(),
      counts: {
        companies: counts?.companies ?? 0,
        companiesBlocked: counts?.companies_blocked ?? 0,
        companiesClosed: counts?.companies_closed ?? 0,
        branches: counts?.branches ?? 0,
        users: counts?.users ?? 0,
        usersActive: counts?.users_active ?? 0,
        platformAdmins: counts?.platform_admins ?? 0,
      },
      subscriptions,
      mrr: {
        amount: mrr.mrr,
        graceMonthlyEquivalent: mrr.graceMonthlyEquivalent,
        activeBranches: mrr.activeBranches,
        graceBranches: mrr.graceBranches,
        unpricedBranches: mrr.unpriced,
        formula:
          'MRR = sum over branch subscriptions active today of (snapshot price / snapshot duration in months), nearest rupee. Trial, grace, suspended, cancelled and expired branches are excluded; grace is shown separately.',
      },
      money: {
        revenueCollected: num(money?.revenue_collected),
        revenueThisMonth: num(money?.revenue_this_month),
        discountsGiven: num(money?.discounts_given),
        pendingPaymentsCount: money?.pending_payments_count ?? 0,
        pendingPaymentsAmount: num(money?.pending_payments_amount),
        pendingDuesCount: money?.pending_dues_count ?? 0,
        pendingDuesAmount: num(money?.pending_dues_amount),
        overdueDuesCount: money?.overdue_dues_count ?? 0,
        overdueDuesAmount: num(money?.overdue_dues_amount),
      },
      plans,
      growth,
    };
  }
}
