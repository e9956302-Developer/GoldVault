import { ForbiddenException, Injectable } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { AuthedUser } from '../auth/auth.types';
import { hasRight } from '../auth/rights';

/** Dashboard is a separate grantable page (owner, 15 Dec 2026): the
 *  dashboard.view right alone decides, granted by role or individually
 *  and revoked individually (revoke wins over role, grant and '*').
 *  Owner '*' holds it as a management right; SaaS Admin is platform.
 *  company_admin.manage no longer substitutes — migration 0044 seeds
 *  dashboard.view to existing holders so nobody loses it at deploy. */
export function assertDashboardAccess(user: AuthedUser): void {
  if (!hasRight(user, 'dashboard.view')) {
    throw new ForbiddenException('The company dashboard is not assigned to your account.');
  }
}

/**
 * Branch dashboard (spec 9.9 internal reminders + section 10 feeds): one
 * composed view — today's trading, cash/gold in hand, and every overdue
 * worklist (repairs, workshop, melting) plus CRM counts. Tenant isolation
 * is explicit in every query (RLS is ENABLEd, not FORCEd, and the app
 * connects as table owner): each count/total is filtered on the caller's
 * company_id, so a foreign branch id yields zeros, never another
 * company's figures.
 */
@Injectable()
export class DashboardService {
  constructor(private readonly db: DbService) {}

  async branch(user: AuthedUser, branchId: string) {
    assertDashboardAccess(user);
    return this.db.withTenant(user.companyId, async (client) => {
      const today = new Date().toISOString().slice(0, 10);
      const one = async (sql: string, params: any[]) => (await client.query(sql, params)).rows[0];
      const many = async (sql: string, params: any[]) => (await client.query(sql, params)).rows;

      const sales = await one(
        `SELECT COUNT(*) AS n, COALESCE(SUM(total_amount),0) AS amount FROM sales_documents
          WHERE branch_id = $1 AND company_id = $3 AND doc_date = $2::date AND status = 'posted' AND deleted_at IS NULL`,
        [branchId, today, user.companyId]);
      const purchases = await one(
        `SELECT COUNT(*) AS n, COALESCE(SUM(total_amount),0) AS amount FROM old_gold_purchase_documents
          WHERE branch_id = $1 AND company_id = $3 AND doc_date = $2::date AND status = 'posted' AND deleted_at IS NULL`,
        [branchId, today, user.companyId]);
      const inHand = await one(
        `SELECT COALESCE(SUM(s.opening_cash + COALESCE(m.cash_sum,0)),0) AS cash,
                COALESCE(SUM(s.opening_gold + COALESCE(m.gold_sum,0)),0) AS gold
           FROM counter_sessions s
           LEFT JOIN (SELECT session_id, SUM(amount_delta) AS cash_sum, SUM(gold_delta) AS gold_sum
                        FROM counter_movements WHERE company_id = $2 GROUP BY session_id) m ON m.session_id = s.id
          WHERE s.branch_id = $1 AND s.company_id = $2 AND s.closed_at IS NULL`, [branchId, user.companyId]);
      // Counts, matching the company dashboard page's shape (REQ-149).
      // Melting dates live in doc_date — there is no issue_date column.
      const overdueRepairs = (await one(
        `SELECT COUNT(*)::int AS n FROM repair_documents
          WHERE branch_id = $1 AND company_id = $2 AND deleted_at IS NULL AND is_return = false
            AND status IN ('received','in_workshop') AND promised_date < CURRENT_DATE`, [branchId, user.companyId])).n;
      const overdueWorkshop = (await one(
        `SELECT COUNT(*)::int AS n FROM workshop_documents
          WHERE branch_id = $1 AND company_id = $2 AND deleted_at IS NULL AND status = 'open'
            AND expected_return_date IS NOT NULL AND expected_return_date < CURRENT_DATE`, [branchId, user.companyId])).n;
      const overdueMelting = (await one(
        `SELECT COUNT(*)::int AS n FROM melting_documents
          WHERE branch_id = $1 AND company_id = $2 AND deleted_at IS NULL AND is_return = false AND status = 'open'
            AND doc_date < CURRENT_DATE - INTERVAL '7 days'`, [branchId, user.companyId])).n;
      const followups = await one(
        `SELECT COUNT(*) AS n FROM parties p JOIN party_balances b ON b.party_id = p.id AND b.company_id = $1
          WHERE p.company_id = $1 AND p.deleted_at IS NULL AND (b.gold_balance <> 0 OR b.amount_balance <> 0)`,
        [user.companyId]);
      const occasions = await one(
        `SELECT COUNT(*) AS n FROM parties WHERE company_id = $1 AND deleted_at IS NULL AND (
           (birthday IS NOT NULL AND TO_CHAR(birthday, 'MM-DD') = TO_CHAR(CURRENT_DATE, 'MM-DD'))
           OR (anniversary IS NOT NULL AND TO_CHAR(anniversary, 'MM-DD') = TO_CHAR(CURRENT_DATE, 'MM-DD')))`,
        [user.companyId]);
      return {
        branchId, date: today, sales, purchases, cashInHand: inHand,
        overdueRepairs, overdueWorkshop, overdueMelting,
        partiesWithBalances: followups.n, occasionsToday: occasions.n,
      };
    });
  }
}
