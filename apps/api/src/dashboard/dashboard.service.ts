import { ForbiddenException, Injectable } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { AuthedUser } from '../auth/auth.types';

/** Three-part structure (owner, 5 Dec 2026): the company dashboard is the
 *  Company Admin's home (Part 2) and reaches an Employee Account (Part 3)
 *  only when the admin assigns the dashboard.view right. */
export function assertDashboardAccess(user: AuthedUser): void {
  const r = user.rights ?? [];
  const ok = r.includes('*') || r.includes('dashboard.view') || r.some((k) => k.startsWith('company_admin.'));
  if (!ok) throw new ForbiddenException('The company dashboard is not assigned to your account.');
}

/**
 * Branch dashboard (spec 9.9 internal reminders + section 10 feeds): one
 * composed view — today's trading, cash/gold in hand, and every overdue
 * worklist (repairs, workshop, melting) plus CRM counts.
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
          WHERE branch_id = $1 AND doc_date = $2::date AND status = 'posted' AND deleted_at IS NULL`, [branchId, today]);
      const purchases = await one(
        `SELECT COUNT(*) AS n, COALESCE(SUM(total_amount),0) AS amount FROM old_gold_purchase_documents
          WHERE branch_id = $1 AND doc_date = $2::date AND status = 'posted' AND deleted_at IS NULL`, [branchId, today]);
      const inHand = await one(
        `SELECT COALESCE(SUM(s.opening_cash + COALESCE(m.cash_sum,0)),0) AS cash,
                COALESCE(SUM(s.opening_gold + COALESCE(m.gold_sum,0)),0) AS gold
           FROM counter_sessions s
           LEFT JOIN (SELECT session_id, SUM(amount_delta) AS cash_sum, SUM(gold_delta) AS gold_sum
                        FROM counter_movements GROUP BY session_id) m ON m.session_id = s.id
          WHERE s.branch_id = $1 AND s.closed_at IS NULL`, [branchId]);
      const overdueRepairs = await many(
        `SELECT id, company_doc_no, promised_date FROM repair_documents
          WHERE branch_id = $1 AND deleted_at IS NULL AND is_return = false
            AND status IN ('received','in_workshop') AND promised_date < CURRENT_DATE
          ORDER BY promised_date LIMIT 10`, [branchId]);
      const overdueWorkshop = await many(
        `SELECT id, company_doc_no, expected_return_date FROM workshop_documents
          WHERE branch_id = $1 AND deleted_at IS NULL AND is_return = false AND status = 'open'
            AND expected_return_date IS NOT NULL AND expected_return_date < CURRENT_DATE
          ORDER BY expected_return_date LIMIT 10`, [branchId]);
      const overdueMelting = await many(
        `SELECT id, company_doc_no, issue_date FROM melting_documents
          WHERE branch_id = $1 AND deleted_at IS NULL AND is_return = false AND status = 'open'
            AND issue_date < CURRENT_DATE - INTERVAL '7 days'
          ORDER BY issue_date LIMIT 10`, [branchId]);
      const followups = await one(
        `SELECT COUNT(*) AS n FROM parties p JOIN party_balances b ON b.party_id = p.id
          WHERE p.deleted_at IS NULL AND (b.gold_balance <> 0 OR b.amount_balance <> 0)`, []);
      const occasions = await one(
        `SELECT COUNT(*) AS n FROM parties WHERE deleted_at IS NULL AND (
           (birthday IS NOT NULL AND TO_CHAR(birthday, 'MM-DD') = TO_CHAR(CURRENT_DATE, 'MM-DD'))
           OR (anniversary IS NOT NULL AND TO_CHAR(anniversary, 'MM-DD') = TO_CHAR(CURRENT_DATE, 'MM-DD')))`, []);
      return {
        branchId, date: today, sales, purchases, cashInHand: inHand,
        overdueRepairs, overdueWorkshop, overdueMelting,
        partiesWithBalances: followups.n, occasionsToday: occasions.n,
      };
    });
  }
}
