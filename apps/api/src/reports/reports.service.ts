import { Injectable, NotFoundException } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { AuthedUser } from '../auth/auth.types';

/**
 * Report data definitions (spec section 10) — data and design stay separate:
 * these endpoints return the fixed data behind each report; per-company
 * HTML/CSS templates (batch 4.2) render them into vouchers and printouts.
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
           FROM parties p LEFT JOIN party_balances b ON b.party_id = p.id
          WHERE p.deleted_at IS NULL
            AND ($1::text IS NULL
                 OR ($1 = 'customer' AND p.is_customer) OR ($1 = 'vendor' AND p.is_vendor)
                 OR ($1 = 'refiner' AND p.is_refiner) OR ($1 = 'bullion_dealer' AND p.is_bullion_dealer))
          ORDER BY p.name`, [role ?? null]);
      return res.rows;
    });
  }

  /** Party Ledger — opening, movements and closing for any period, from the
   *  journal written by the posting service. */
  async partyLedger(user: AuthedUser, partyId: string, from: string, to: string) {
    return this.db.withTenant(user.companyId, async (client) => {
      const party = await client.query('SELECT id, name FROM parties WHERE id = $1 AND deleted_at IS NULL', [partyId]);
      if (!party.rows[0]) throw new NotFoundException('Party not found');
      const balance = await client.query(
        'SELECT COALESCE(gold_balance,0) AS g, COALESCE(amount_balance,0) AS a FROM party_balances WHERE party_id = $1', [partyId]);
      const after = await client.query(
        `SELECT COALESCE(SUM(d_gold),0) AS g, COALESCE(SUM(d_amount),0) AS a FROM party_ledger_entries
          WHERE party_id = $1 AND doc_date >= $2::date`, [partyId, from]);
      const inPeriodAfter = await client.query(
        `SELECT COALESCE(SUM(d_gold),0) AS g, COALESCE(SUM(d_amount),0) AS a FROM party_ledger_entries
          WHERE party_id = $1 AND doc_date > $2::date`, [partyId, to]);
      const entries = await client.query(
        `SELECT * FROM party_ledger_entries WHERE party_id = $1 AND doc_date >= $2::date AND doc_date <= $3::date
          ORDER BY doc_date, created_at`, [partyId, from, to]);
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
           FROM branch_stock s JOIN products p ON p.id = s.product_id
          WHERE s.branch_id = $1 ORDER BY p.name`, [branchId]);
      const inTransit = await client.query(
        `SELECT l.product_id, p.name AS product_name, SUM(l.qty) AS qty, SUM(l.weight) AS weight
           FROM transfer_documents d JOIN transfer_lines l ON l.document_id = d.id
           JOIN products p ON p.id = l.product_id
          WHERE d.status = 'in_transit' AND d.deleted_at IS NULL
          GROUP BY l.product_id, p.name ORDER BY p.name`);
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
           JOIN cash_counters c ON c.id = s.counter_id
           LEFT JOIN counter_movements m ON m.session_id = s.id
          WHERE s.branch_id = $1 AND s.closed_at IS NULL
          GROUP BY s.id, c.name, s.opened_at, s.opening_gold, s.opening_cash
          ORDER BY c.name`, [branchId]);
      const totals = res.rows.reduce((acc: any, r: any) => ({
        expectedGold: (Number(acc.expectedGold) + Number(r.expected_gold)).toFixed(3),
        expectedCash: (Number(acc.expectedCash) + Number(r.expected_cash)).toFixed(2),
      }), { expectedGold: '0.000', expectedCash: '0.00' });
      return { branchId, counters: res.rows, totals };
    });
  }

  /** Daily Report — documents posted on a date, per family, with totals. */
  async daily(user: AuthedUser, branchId: string, date: string) {
    return this.db.withTenant(user.companyId, async (client) => {
      const families: [string, string][] = [
        ['Gold/Cash', 'gold_cash_documents'],
        ['Gold Cast', 'gold_cast_documents'],
        ['Gold Cast Jewellery', 'gold_cast_jewellery_documents'],
        ['Jewellery Order', 'jewellery_order_documents'],
        ['Jewellery Receive', 'jewellery_receive_documents'],
        ['Old Gold Purchase', 'old_gold_purchase_documents'],
        ['Ready-made Sales', 'sales_documents'],
        ['Expenses', 'expense_documents'],
        ['Repairs delivered', 'repair_documents'],
      ];
      const out: any[] = [];
      for (const [label, table] of families) {
        const hasDelta = !['expense_documents', 'repair_documents'].includes(table);
        const statusClause = table === 'repair_documents' ? "status = 'delivered'" : "status IN ('posted','open','closed','finalised')";
        const dateColumn = table === 'repair_documents' ? 'DATE(delivered_at)' : 'doc_date';
        const res = await client.query(
          `SELECT COUNT(*) AS n ${hasDelta ? ', COALESCE(SUM(posted_amount_delta),0) AS amount_delta, COALESCE(SUM(posted_gold_delta),0) AS gold_delta' : ''}
             FROM ${table} WHERE branch_id = $1 AND ${dateColumn} = $2::date AND deleted_at IS NULL AND ${statusClause}`,
          [branchId, date]);
        if (Number(res.rows[0].n) > 0) out.push({ family: label, ...res.rows[0] });
      }
      return { branchId, date, families: out };
    });
  }

  async oldGoldRegister(user: AuthedUser, from: string, to: string) {
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT d.*, p.name AS seller_name,
                (SELECT COALESCE(SUM(pure_weight),0) FROM old_gold_purchase_lines l WHERE l.document_id = d.id) AS total_pure
           FROM old_gold_purchase_documents d JOIN parties p ON p.id = d.party_id
          WHERE d.deleted_at IS NULL AND d.doc_date >= $1::date AND d.doc_date <= $2::date
          ORDER BY d.doc_date, d.created_at`, [from, to]);
      return res.rows;
    });
  }

  async salesRegister(user: AuthedUser, from: string, to: string) {
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT d.*, p.name AS customer_name FROM sales_documents d
           LEFT JOIN parties p ON p.id = d.party_id
          WHERE d.deleted_at IS NULL AND d.doc_date >= $1::date AND d.doc_date <= $2::date
          ORDER BY d.doc_date, d.created_at`, [from, to]);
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
           JOIN branches fb ON fb.id = d.from_branch_id
           JOIN branches tb ON tb.id = d.to_branch_id
          WHERE d.deleted_at IS NULL ORDER BY d.created_at DESC LIMIT 200`);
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
                   JOIN melting_documents d2 ON d2.id = r.job_id
                  WHERE d2.party_id = p.id AND r.deleted_at IS NULL AND d2.deleted_at IS NULL) AS returned_pure,
                (SELECT COALESCE(SUM(r.charges_gold),0) FROM melting_receipts r
                   JOIN melting_documents d2 ON d2.id = r.job_id
                  WHERE d2.party_id = p.id AND r.deleted_at IS NULL AND d2.deleted_at IS NULL) AS charges_gold,
                (SELECT COALESCE(SUM(r.charges_cash),0) FROM melting_receipts r
                   JOIN melting_documents d2 ON d2.id = r.job_id
                  WHERE d2.party_id = p.id AND r.deleted_at IS NULL AND d2.deleted_at IS NULL) AS charges_cash
           FROM melting_documents d JOIN parties p ON p.id = d.party_id
          WHERE d.deleted_at IS NULL AND d.is_return = false
          GROUP BY p.id, p.name ORDER BY p.name`);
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
           FROM repair_documents d JOIN parties p ON p.id = d.party_id
          WHERE d.deleted_at IS NULL AND d.is_return = false
            AND ($1::uuid IS NULL OR d.branch_id = $1)
          ORDER BY d.created_at DESC LIMIT 200`, [branchId ?? null]);
      return res.rows;
    });
  }

  async expenseReport(user: AuthedUser, from: string, to: string) {
    return this.db.withTenant(user.companyId, async (client) => {
      const detail = await client.query(
        `SELECT d.*, t.name AS expense_type_name FROM expense_documents d
           LEFT JOIN expense_types t ON t.id = d.expense_type_id
          WHERE d.deleted_at IS NULL AND d.status = 'posted' AND d.is_return = false
            AND d.doc_date >= $1::date AND d.doc_date <= $2::date
          ORDER BY d.doc_date, d.created_at`, [from, to]);
      const summary = await client.query(
        `SELECT t.name AS expense_type_name, COUNT(*) AS n, COALESCE(SUM(d.amount),0) AS total_amount,
                COALESCE(SUM(d.gold_weight),0) AS total_gold
           FROM expense_documents d LEFT JOIN expense_types t ON t.id = d.expense_type_id
          WHERE d.deleted_at IS NULL AND d.status = 'posted' AND d.is_return = false
            AND d.doc_date >= $1::date AND d.doc_date <= $2::date
          GROUP BY t.name ORDER BY t.name`, [from, to]);
      return { detail: detail.rows, summary: summary.rows };
    });
  }
}
