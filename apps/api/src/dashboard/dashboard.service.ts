import { ForbiddenException, Injectable } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { AuthedUser } from '../auth/auth.types';
import { hasRight, isOwner } from '../auth/rights';
import { resolveAccountBranch } from '../auth/branch-resolution';
import { BranchPosition, PartyPosition, computeBoxes, growth, resolvePeriod } from './business-summary';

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

  async branch(user: AuthedUser, requestedBranchId: string) {
    assertDashboardAccess(user);
    // Single branch (owner, 16 Dec 2026): an employee dashboard shows
    // their own branch figures only — naming another branch is
    // refused 403. Owner / management keep naming any same-company
    // branch (queries below stay company-scoped).
    const branchId = resolveAccountBranch(user, requestedBranchId);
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

  /** Total-business boxes: one/many/all branches, today/week/month/
   *  custom, growth vs previous equal period. Branch scope: Owner /
   *  company_admin.manage see all company branches; employees only
   *  assigned branches (employee_branches + home branch). Requested
   *  branches outside scope are excluded, never figured in. */
  async businessSummary(user: AuthedUser, q: { branchIds?: string | string[]; period?: string; from?: string; to?: string }) {
    assertDashboardAccess(user);
    const range = resolvePeriod(q.period ?? 'today', q.from, q.to);
    const requested = (Array.isArray(q.branchIds) ? q.branchIds.join(',') : q.branchIds ?? '')
      .split(',').map((s) => s.trim()).filter(Boolean);
    return this.db.withTenant(user.companyId, async (client) => {
      const allBranches = (await client.query(
        `SELECT id, name FROM branches WHERE company_id = $1 AND deleted_at IS NULL ORDER BY name`,
        [user.companyId])).rows;
      const seesAll = user.isPlatform || isOwner(user) || hasRight(user, 'company_admin.manage');
      let allowed = allBranches;
      if (!seesAll) {
        const assigned = new Set<string>((await client.query(
          `SELECT branch_id FROM employee_branches WHERE employee_id = $1`, [user.employeeId]))
          .rows.map((r: any) => r.branch_id));
        if (user.branchId) assigned.add(user.branchId);
        allowed = allBranches.filter((b: any) => assigned.has(b.id));
      }
      const wantAll = requested.length === 0 || requested.includes('all');
      const selected = wantAll ? allowed : allowed.filter((b: any) => requested.includes(b.id));
      const excludedBranchIds = wantAll ? [] : requested.filter((id) => !selected.some((b: any) => b.id === id));
      const ids = selected.map((b: any) => b.id);

      const position = async (asOf: string) => {
        // Stock: branch_stock weight (Stock Report definition; no stock
        // journal exists, so stock is current weight valued at the
        // branch rate effective at asOf).
        const stock = ids.length ? (await client.query(
          `SELECT s.branch_id, COALESCE(SUM(s.weight),0) AS weight
             FROM branch_stock s JOIN products p ON p.id = s.product_id AND p.company_id = $2
            WHERE s.company_id = $2 AND s.branch_id = ANY($1::uuid[]) GROUP BY s.branch_id`,
          [ids, user.companyId])).rows : [];
        const rates = ids.length ? (await client.query(
          `SELECT DISTINCT ON (branch_id) branch_id, rate FROM branch_gold_rates
            WHERE company_id = $2 AND branch_id = ANY($1::uuid[])
              AND effective_at < ($3::date + INTERVAL '1 day')
            ORDER BY branch_id, effective_at DESC, created_at DESC`,
          [ids, user.companyId, asOf])).rows : [];
        // Counter: sessions open at end of asOf (Cash in Hand definition
        // for today), opening + movements up to asOf.
        const counter = ids.length ? (await client.query(
          `SELECT s.branch_id,
                  COALESCE(SUM(s.opening_gold + COALESCE(m.gold_sum,0)),0) AS gold,
                  COALESCE(SUM(s.opening_cash + COALESCE(m.cash_sum,0)),0) AS cash
             FROM counter_sessions s
             LEFT JOIN (SELECT session_id, SUM(gold_delta) AS gold_sum, SUM(amount_delta) AS cash_sum
                          FROM counter_movements
                         WHERE company_id = $2 AND created_at < ($3::date + INTERVAL '1 day')
                         GROUP BY session_id) m ON m.session_id = s.id
            WHERE s.company_id = $2 AND s.branch_id = ANY($1::uuid[])
              AND s.opened_at < ($3::date + INTERVAL '1 day')
              AND (s.closed_at IS NULL OR s.closed_at >= ($3::date + INTERVAL '1 day'))
            GROUP BY s.branch_id`,
          [ids, user.companyId, asOf])).rows : [];
        const byId = (rows: any[]) => new Map(rows.map((r) => [r.branch_id, r]));
        const stockBy = byId(stock); const rateBy = byId(rates); const counterBy = byId(counter);
        const branches: BranchPosition[] = selected.map((b: any) => {
          const stockGold = Number(stockBy.get(b.id)?.weight ?? 0);
          const rate = rateBy.has(b.id) ? Number(rateBy.get(b.id).rate) : null;
          return {
            branchId: b.id, branchName: b.name, goldRate: rate,
            stockGold, stockAmount: rate === null ? 0 : stockGold * rate,
            counterGold: Number(counterBy.get(b.id)?.gold ?? 0),
            counterCash: Number(counterBy.get(b.id)?.cash ?? 0),
          };
        });
        // Parties as of asOf: current balance minus ledger movements
        // after asOf (Party Ledger definition). Positive = receivable.
        const partyRows = (await client.query(
          `SELECT p.id, p.name,
                  COALESCE(b.gold_balance,0) - COALESCE(a.g,0) AS gold,
                  COALESCE(b.amount_balance,0) - COALESCE(a.a,0) AS amount,
                  (SELECT MAX(e.doc_date)::text FROM party_ledger_entries e
                    WHERE e.party_id = p.id AND e.company_id = $2 AND e.doc_date <= $1::date) AS last_movement
             FROM parties p
             LEFT JOIN party_balances b ON b.party_id = p.id AND b.company_id = $2
             LEFT JOIN (SELECT party_id, SUM(d_gold) AS g, SUM(d_amount) AS a
                          FROM party_ledger_entries
                         WHERE company_id = $2 AND doc_date > $1::date GROUP BY party_id) a
               ON a.party_id = p.id
            WHERE p.company_id = $2 AND p.deleted_at IS NULL`,
          [asOf, user.companyId])).rows;
        const party: PartyPosition = {
          receivableGold: 0, receivableAmount: 0, payableGold: 0, payableAmount: 0,
          overdueReceivableGold: 0, overdueReceivableAmount: 0,
          partiesWithBalance: 0, receivableParties: 0, payableParties: 0, largestPayable: null,
        };
        const overdueCutoff = new Date(new Date(`${asOf}T00:00:00Z`).getTime() - 30 * 86400000)
          .toISOString().slice(0, 10);
        for (const r of partyRows) {
          const gold = Number(r.gold); const amount = Number(r.amount);
          if (gold === 0 && amount === 0) continue;
          party.partiesWithBalance += 1;
          if (gold > 0) party.receivableGold += gold; else party.payableGold += -gold;
          if (amount > 0) party.receivableAmount += amount; else party.payableAmount += -amount;
          if (gold > 0 || amount > 0) {
            party.receivableParties += 1;
            if (r.last_movement && String(r.last_movement).slice(0, 10) <= overdueCutoff) {
              if (gold > 0) party.overdueReceivableGold += gold;
              if (amount > 0) party.overdueReceivableAmount += amount;
            }
          }
          if (gold < 0 || amount < 0) {
            party.payableParties += 1;
            const cand = { partyId: r.id, name: r.name, gold: Math.max(-gold, 0), amount: Math.max(-amount, 0) };
            if (!party.largestPayable
              || cand.amount + cand.gold > party.largestPayable.amount + party.largestPayable.gold) {
              party.largestPayable = cand;
            }
          }
        }
        return computeBoxes(branches, party);
      };

      const current = await position(range.asOf);
      const previous = await position(range.prevAsOf);
      return {
        period: range.period, from: range.from, to: range.to, asOf: range.asOf,
        previousPeriod: { from: range.prevFrom, to: range.prevTo, asOf: range.prevAsOf },
        branchIds: ids,
        branches: selected.map((b: any) => ({ id: b.id, name: b.name })),
        allowedBranches: allowed.map((b: any) => ({ id: b.id, name: b.name })),
        excludedBranchIds,
        boxes: {
          net: { ...current.net, growth: growth(current.net, previous.net) },
          assets: current.assets,
          liabilities: current.liabilities,
          receivables: current.receivables,
        },
        perBranch: current.perBranch,
        unallocatedPartyNet: current.unallocatedPartyNet,
        missingRateBranchIds: current.missingRateBranchIds,
        previousNet: previous.net,
      };
    });
  }
}
