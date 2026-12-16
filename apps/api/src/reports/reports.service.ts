import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { AuthedUser } from '../auth/auth.types';

/**
 * Report data definitions (spec section 10) — data and design stay separate:
 * these endpoints return the fixed data behind each report; per-company
 * HTML/CSS templates (batch 4.2) render them into vouchers and printouts.
 * Tenant isolation is explicit in every query (RLS is ENABLEd, not FORCEd,
 * and the app connects as table owner): every report is filtered on the
 * caller's company_id, including joined masters and subqueries, so a
 * foreign branch/party id simply yields no rows.
 */
@Injectable()
export class ReportsService {
  constructor(private readonly db: DbService) {}

  /** Party Balance Report — current gold + cash balances, filterable by role. */
  async partyBalances(user: AuthedUser, role?: string) {
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT p.id, p.name, p.mobile, p.is_customer, p.is_vendor, p.is_refiner, p.is_bullion_dealer,
                COALESCE(b.gold_balance, 0) AS gold_balance, COALESCE(b.amount_balance, 0) AS amount_balance
           FROM parties p LEFT JOIN party_balances b ON b.party_id = p.id AND b.company_id = $2
          WHERE p.company_id = $2 AND p.deleted_at IS NULL
            AND ($1::text IS NULL
                 OR ($1 = 'customer' AND p.is_customer) OR ($1 = 'vendor' AND p.is_vendor)
                 OR ($1 = 'refiner' AND p.is_refiner) OR ($1 = 'bullion_dealer' AND p.is_bullion_dealer))
          ORDER BY p.name`, [role ?? null, user.companyId]);
      return res.rows;
    });
  }

  /** Party Ledger — opening, movements and closing for any period, from the
   *  journal written by the posting service. */
  async partyLedger(user: AuthedUser, partyId: string, from: string, to: string) {
    return this.db.withTenant(user.companyId, async (client) => {
      const party = await client.query(
        'SELECT id, name FROM parties WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL',
        [partyId, user.companyId]);
      if (!party.rows[0]) throw new NotFoundException('Party not found');
      const balance = await client.query(
        'SELECT COALESCE(gold_balance,0) AS g, COALESCE(amount_balance,0) AS a FROM party_balances WHERE party_id = $1 AND company_id = $2',
        [partyId, user.companyId]);
      const after = await client.query(
        `SELECT COALESCE(SUM(d_gold),0) AS g, COALESCE(SUM(d_amount),0) AS a FROM party_ledger_entries
          WHERE party_id = $1 AND company_id = $3 AND doc_date >= $2::date`, [partyId, from, user.companyId]);
      const inPeriodAfter = await client.query(
        `SELECT COALESCE(SUM(d_gold),0) AS g, COALESCE(SUM(d_amount),0) AS a FROM party_ledger_entries
          WHERE party_id = $1 AND company_id = $3 AND doc_date > $2::date`, [partyId, to, user.companyId]);
      const entries = await client.query(
        `SELECT e.*, v.id AS visit_id, v.visit_no
           FROM party_ledger_entries e
           LEFT JOIN customer_visit_documents l
             ON l.company_id = e.company_id AND l.entity_table = e.entity_table
            AND l.entity_id = e.entity_id AND l.deleted_at IS NULL
           LEFT JOIN customer_visits v
             ON v.id = l.visit_id AND v.company_id = e.company_id AND v.deleted_at IS NULL
          WHERE e.party_id = $1 AND e.company_id = $4 AND e.doc_date >= $2::date AND e.doc_date <= $3::date
          ORDER BY e.doc_date, e.created_at`, [partyId, from, to, user.companyId]);
      const current = balance.rows[0] ?? { g: '0', a: '0' };
      const opening = {
        gold: (Number(current.g) - Number(after.rows[0].g)).toFixed(3),
        amount: (Number(current.a) - Number(after.rows[0].a)).toFixed(2),
      };
      const closing = {
        gold: (Number(current.g) - Number(inPeriodAfter.rows[0].g)).toFixed(3),
        amount: (Number(current.a) - Number(inPeriodAfter.rows[0].a)).toFixed(2),
      };
      let runG = Number(opening.gold);
      let runA = Number(opening.amount);
      const rows = entries.rows.map((e: any) => {
        runG += Number(e.d_gold); runA += Number(e.d_amount);
        return { ...e, running_gold: runG.toFixed(3), running_amount: runA.toFixed(2) };
      });
      return { party: party.rows[0], from, to, opening, closing, entries: rows };
    });
  }

  /** Product Balance / Stock Report per branch, with in-transit shown apart. */
  async stock(user: AuthedUser, branchId: string) {
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT s.product_id, p.name AS product_name, s.qty, s.weight
           FROM branch_stock s JOIN products p ON p.id = s.product_id AND p.company_id = $2
          WHERE s.branch_id = $1 AND s.company_id = $2 ORDER BY p.name`, [branchId, user.companyId]);
      const inTransit = await client.query(
        `SELECT l.product_id, p.name AS product_name, SUM(l.qty) AS qty, SUM(l.weight) AS weight
           FROM transfer_documents d JOIN transfer_lines l ON l.document_id = d.id
           JOIN products p ON p.id = l.product_id AND p.company_id = $1
          WHERE d.company_id = $1 AND d.status = 'in_transit' AND d.deleted_at IS NULL
          GROUP BY l.product_id, p.name ORDER BY p.name`, [user.companyId]);
      return { branchId, stock: res.rows, inTransit: inTransit.rows };
    });
  }

  /** Cash/Gold In Hand — per open counter session and consolidated per branch. */
  async cashInHand(user: AuthedUser, branchId: string) {
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT s.id AS session_id, c.name AS counter_name, s.opened_at,
                s.opening_gold, s.opening_cash,
                COALESCE(SUM(m.gold_delta),0) AS movements_gold,
                COALESCE(SUM(m.amount_delta),0) AS movements_cash,
                s.opening_gold + COALESCE(SUM(m.gold_delta),0) AS expected_gold,
                s.opening_cash + COALESCE(SUM(m.amount_delta),0) AS expected_cash
           FROM counter_sessions s
           JOIN cash_counters c ON c.id = s.counter_id AND c.company_id = $2
           LEFT JOIN counter_movements m ON m.session_id = s.id AND m.company_id = $2
          WHERE s.branch_id = $1 AND s.company_id = $2 AND s.closed_at IS NULL
          GROUP BY s.id, c.name, s.opened_at, s.opening_gold, s.opening_cash
          ORDER BY c.name`, [branchId, user.companyId]);
      const totals = res.rows.reduce((acc: any, r: any) => ({
        expectedGold: (Number(acc.expectedGold) + Number(r.expected_gold)).toFixed(3),
        expectedCash: (Number(acc.expectedCash) + Number(r.expected_cash)).toFixed(2),
      }), { expectedGold: '0.000', expectedCash: '0.00' });
      return { branchId, counters: res.rows, totals };
    });
  }

  /** Daily Report — documents posted on a date, per family, with totals. */
  async daily(user: AuthedUser, branchId: string, date: string) {
    if (!branchId) throw new BadRequestException('Choose a branch first.');
    const parsed = /^\d{4}-\d{2}-\d{2}$/.test(date ?? '') ? new Date(`${date}T00:00:00Z`) : null;
    if (!parsed || parsed.toISOString().slice(0, 10) !== date) {
      throw new BadRequestException('Choose a valid date.');
    }
    return this.db.withTenant(user.companyId, async (client) => {
      // Third flag: table carries posted_gold_delta. Jewellery Order, Old
      // Gold Purchase and Ready-made Sales post cash only — their tables
      // have posted_amount_delta but NO posted_gold_delta column, so
      // summing it raised "column does not exist" (500 on every load).
      const families: [string, string, boolean][] = [
        ['Gold/Cash', 'gold_cash_documents', true],
        ['Gold Cast', 'gold_cast_documents', true],
        ['Gold Cast Jewellery', 'gold_cast_jewellery_documents', true],
        ['Jewellery Order', 'jewellery_order_documents', false],
        ['Jewellery Receive', 'jewellery_receive_documents', true],
        ['Old Gold Purchase', 'old_gold_purchase_documents', false],
        ['Ready-made Sales', 'sales_documents', false],
        ['Expenses', 'expense_documents', false],
        ['Repairs delivered', 'repair_documents', false],
      ];
      const out: any[] = [];
      for (const [label, table, hasGoldDelta] of families) {
        const hasDelta = !['expense_documents', 'repair_documents'].includes(table);
        const statusClause = table === 'repair_documents' ? "status = 'delivered'" : "status IN ('posted','open','closed','finalised')";
        const dateColumn = table === 'repair_documents' ? 'DATE(delivered_at)' : 'doc_date';
        const deltaCols = hasDelta
          ? `, COALESCE(SUM(posted_amount_delta),0) AS amount_delta, ${hasGoldDelta ? 'COALESCE(SUM(posted_gold_delta),0)' : '0'} AS gold_delta`
          : '';
        const res = await client.query(
          `SELECT COUNT(*) AS n ${deltaCols}
             FROM ${table} WHERE branch_id = $1 AND company_id = $3 AND ${dateColumn} = $2::date AND deleted_at IS NULL AND ${statusClause}`,
          [branchId, date, user.companyId]);
        const row = res.rows[0] ?? { n: 0 };
        if (Number(row.n) > 0) {
          out.push({
            family: label, ...row,
            ...(hasDelta ? { amount_delta: row.amount_delta ?? 0, gold_delta: row.gold_delta ?? 0 } : {}),
          });
        }
      }
      return { branchId, date, families: out };
    });
  }

  async oldGoldRegister(user: AuthedUser, from: string, to: string) {
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT d.*, p.name AS seller_name,
                (SELECT COALESCE(SUM(pure_weight),0) FROM old_gold_purchase_lines l WHERE l.document_id = d.id) AS total_pure
           FROM old_gold_purchase_documents d JOIN parties p ON p.id = d.party_id AND p.company_id = $3
          WHERE d.company_id = $3 AND d.deleted_at IS NULL AND d.doc_date >= $1::date AND d.doc_date <= $2::date
          ORDER BY d.doc_date, d.created_at`, [from, to, user.companyId]);
      return res.rows;
    });
  }

  async salesRegister(user: AuthedUser, from: string, to: string) {
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT d.*, p.name AS customer_name FROM sales_documents d
           LEFT JOIN parties p ON p.id = d.party_id AND p.company_id = $3
          WHERE d.company_id = $3 AND d.deleted_at IS NULL AND d.doc_date >= $1::date AND d.doc_date <= $2::date
          ORDER BY d.doc_date, d.created_at`, [from, to, user.companyId]);
      return res.rows;
    });
  }

  /** Inter-Branch Transfer report — sent / in-transit / received, with shortages. */
  async transferReport(user: AuthedUser) {
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT d.*, fb.name AS from_branch_name, tb.name AS to_branch_name,
                (SELECT COALESCE(SUM(qty),0) FROM transfer_lines l WHERE l.document_id = d.id) AS sent_qty,
                (SELECT COALESCE(SUM(weight),0) FROM transfer_lines l WHERE l.document_id = d.id) AS sent_weight,
                (SELECT COALESCE(SUM(received_qty),0) FROM transfer_lines l WHERE l.document_id = d.id) AS received_qty,
                (SELECT COALESCE(SUM(received_weight),0) FROM transfer_lines l WHERE l.document_id = d.id) AS received_weight
           FROM transfer_documents d
           JOIN branches fb ON fb.id = d.from_branch_id AND fb.company_id = $1
           JOIN branches tb ON tb.id = d.to_branch_id AND tb.company_id = $1
          WHERE d.company_id = $1 AND d.deleted_at IS NULL ORDER BY d.created_at DESC LIMIT 10000`, [user.companyId]);
      return res.rows.map((r: any) => ({
        ...r,
        shortage_qty: r.status === 'received' ? (Number(r.sent_qty) - Number(r.received_qty)).toFixed(2) : null,
        shortage_weight: r.status === 'received' ? (Number(r.sent_weight) - Number(r.received_weight)).toFixed(3) : null,
      }));
    });
  }

  /** Melting & Refining report — per refiner: issued pure, returned, charges, loss. */
  async meltingReport(user: AuthedUser) {
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT p.id AS refiner_id, p.name AS refiner_name,
                COUNT(DISTINCT d.id) AS jobs,
                COALESCE(SUM(d.total_issued_pure),0) AS issued_pure,
                (SELECT COALESCE(SUM(r.pure_weight),0) FROM melting_receipts r
                   JOIN melting_documents d2 ON d2.id = r.job_id AND d2.company_id = $1
                  WHERE d2.party_id = p.id AND r.company_id = $1 AND r.deleted_at IS NULL AND d2.deleted_at IS NULL) AS returned_pure,
                (SELECT COALESCE(SUM(r.charges_gold),0) FROM melting_receipts r
                   JOIN melting_documents d2 ON d2.id = r.job_id AND d2.company_id = $1
                  WHERE d2.party_id = p.id AND r.company_id = $1 AND r.deleted_at IS NULL AND d2.deleted_at IS NULL) AS charges_gold,
                (SELECT COALESCE(SUM(r.charges_cash),0) FROM melting_receipts r
                   JOIN melting_documents d2 ON d2.id = r.job_id AND d2.company_id = $1
                  WHERE d2.party_id = p.id AND r.company_id = $1 AND r.deleted_at IS NULL AND d2.deleted_at IS NULL) AS charges_cash
           FROM melting_documents d JOIN parties p ON p.id = d.party_id AND p.company_id = $1
          WHERE d.company_id = $1 AND d.deleted_at IS NULL AND d.is_return = false
          GROUP BY p.id, p.name ORDER BY p.name`, [user.companyId]);
      return res.rows.map((r: any) => ({
        ...r,
        loss: (Number(r.issued_pure) - Number(r.returned_pure) - Number(r.charges_gold)).toFixed(4),
      }));
    });
  }

  async repairStatus(user: AuthedUser, branchId?: string) {
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT d.*, p.name AS customer_name,
                (d.promised_date IS NOT NULL AND d.promised_date < CURRENT_DATE
                 AND d.status IN ('received','in_workshop')) AS is_overdue
           FROM repair_documents d JOIN parties p ON p.id = d.party_id AND p.company_id = $2
          WHERE d.company_id = $2 AND d.deleted_at IS NULL AND d.is_return = false
            AND ($1::uuid IS NULL OR d.branch_id = $1)
          ORDER BY d.created_at DESC LIMIT 10000`, [branchId ?? null, user.companyId]);
      return res.rows;
    });
  }

  async expenseReport(user: AuthedUser, from: string, to: string) {
    return this.db.withTenant(user.companyId, async (client) => {
      const detail = await client.query(
        `SELECT d.*, t.name AS expense_type_name FROM expense_documents d
           LEFT JOIN expense_types t ON t.id = d.expense_type_id AND t.company_id = $3
          WHERE d.company_id = $3 AND d.deleted_at IS NULL AND d.status = 'posted' AND d.is_return = false
            AND d.doc_date >= $1::date AND d.doc_date <= $2::date
          ORDER BY d.doc_date, d.created_at`, [from, to, user.companyId]);
      const summary = await client.query(
        `SELECT t.name AS expense_type_name, COUNT(*) AS n, COALESCE(SUM(d.amount),0) AS total_amount,
                COALESCE(SUM(d.gold_weight),0) AS total_gold
           FROM expense_documents d LEFT JOIN expense_types t ON t.id = d.expense_type_id AND t.company_id = $3
          WHERE d.company_id = $3 AND d.deleted_at IS NULL AND d.status = 'posted' AND d.is_return = false
            AND d.doc_date >= $1::date AND d.doc_date <= $2::date
          GROUP BY t.name ORDER BY t.name`, [from, to, user.companyId]);
      return { detail: detail.rows, summary: summary.rows };
    });
  }
}
