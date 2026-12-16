import { Injectable } from '@nestjs/common';
import { PoolClient } from 'pg';
import { ensureVisitForPosting } from '../visits/visit-posting';
import { assertReferencesLive, ref } from './deleted-reference.guard';

/**
 * THE central posting service (build rule 1, spec section 15 rule 1).
 * Every balance, stock and counter effect in every module goes through here,
 * inside the same transaction as the document save. No module writes
 * party_balances, branch_stock or counter_movements directly. Returns post
 * through here too, with inverted signs (spec section 5A).
 * All arithmetic is SQL on NUMERIC columns or exact decimal strings — never floats.
 */
@Injectable()
export class PostingService {
  /** Tenant gate: the party must belong to the posting company. Without it a
   *  foreign party id would upsert against the victim company's balance row
   *  (RLS is enabled, not forced — explicit company predicates are the guard). */
  private async assertPartyOwned(client: PoolClient, companyId: string, partyId: string) {
    const res = await client.query('SELECT 1 FROM parties WHERE id = $1 AND company_id = $2', [partyId, companyId]);
    if (!res.rows[0]) throw new Error('Party does not belong to this company');
    // Deleted-reference guard (owner, 16 Dec 2026): central backstop —
    // no balance effect may land on a soft-deleted party, whichever
    // module forgot its pre-post check. Named refusal, tx rolls back.
    await assertReferencesLive(client, companyId, [ref('party', partyId)]);
  }

  private async assertBranchProductOwned(client: PoolClient, companyId: string, branchId: string, productId: string) {
    const res = await client.query(
      `SELECT (SELECT 1 FROM branches WHERE id = $1 AND company_id = $3) AS branch_ok,
              (SELECT 1 FROM products WHERE id = $2 AND company_id = $3) AS product_ok`,
      [branchId, productId, companyId],
    );
    if (!res.rows[0]?.branch_ok) throw new Error('Branch does not belong to this company');
    if (!res.rows[0]?.product_ok) throw new Error('Product does not belong to this company');
    await assertReferencesLive(client, companyId, [ref('branch', branchId), ref('product', productId)]);
  }

  /** Lock and read a party's balance (creates the zero row on first use). */
  async partyBalanceForUpdate(client: PoolClient, companyId: string, partyId: string) {
    await this.assertPartyOwned(client, companyId, partyId);
    await client.query(
      'INSERT INTO party_balances (party_id, company_id) VALUES ($1,$2) ON CONFLICT (company_id, party_id) DO NOTHING',
      [partyId, companyId],
    );
    const res = await client.query(
      'SELECT gold_balance::text AS gold, amount_balance::text AS amount FROM party_balances WHERE party_id = $1 AND company_id = $2 FOR UPDATE',
      [partyId, companyId],
    );
    if (!res.rows[0]) throw new Error('Party balance not found for this company');
    return res.rows[0] as { gold: string; amount: string };
  }

  async applyPartyDelta(
    client: PoolClient, companyId: string, partyId: string, dGold: string, dAmount: string,
    ref?: { entityTable: string; entityId: string; documentNo: string | null; docDate: string },
  ) {
    await this.assertPartyOwned(client, companyId, partyId);
    // Customer Visit grouping (owner, 16 Dec 2026): a party document
    // joins the party's open visit for this branch/shift, auto-created
    // silently when none is open. Before the balance moves so a new
    // visit snapshots the opening balances. Grouping only — the
    // document's posting below is exactly as before.
    if (ref) {
      await ensureVisitForPosting(client, {
        companyId, partyId, entityTable: ref.entityTable, entityId: ref.entityId,
      });
    }
    const upsert = await client.query(
      `INSERT INTO party_balances (party_id, company_id, gold_balance, amount_balance) VALUES ($1,$2,$3,$4)
       ON CONFLICT (company_id, party_id) DO UPDATE SET gold_balance = party_balances.gold_balance + EXCLUDED.gold_balance,
                                            amount_balance = party_balances.amount_balance + EXCLUDED.amount_balance
       WHERE party_balances.company_id = EXCLUDED.company_id`,
      [partyId, companyId, dGold, dAmount],
    );
    if (!upsert.rowCount) throw new Error('Party balance update refused — company mismatch');
    // Party Ledger journal (spec section 10): every movement with a document
    // reference is recorded so the ledger can show opening/closing per period.
    if (ref && (Number(dGold) !== 0 || Number(dAmount) !== 0)) {
      await client.query(
        `INSERT INTO party_ledger_entries (company_id, party_id, entity_table, entity_id, document_no, doc_date, d_gold, d_amount)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [companyId, partyId, ref.entityTable, ref.entityId, ref.documentNo, ref.docDate, dGold, dAmount],
      );
    }
  }

  async applyStockDelta(client: PoolClient, companyId: string, branchId: string, productId: string, dQty: string, dWeight: string) {
    await this.assertBranchProductOwned(client, companyId, branchId, productId);
    const upsert = await client.query(
      `INSERT INTO branch_stock (branch_id, product_id, company_id, qty, weight) VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (company_id, branch_id, product_id) DO UPDATE SET qty = branch_stock.qty + EXCLUDED.qty,
                                                         weight = branch_stock.weight + EXCLUDED.weight
       WHERE branch_stock.company_id = EXCLUDED.company_id`,
      [branchId, productId, companyId, dQty, dWeight],
    );
    if (!upsert.rowCount) throw new Error('Branch stock update refused — company mismatch');
  }

  /** Settlement movement against an open counter session (spec section 8). */
  async applyCounterMovement(
    client: PoolClient,
    args: { companyId: string; sessionId: string; entityTable: string; entityId: string; documentNo: string | null; dGold: string; dAmount: string },
  ) {
    // Central guard (DC follow-up): a movement can only land on an OPEN
    // session. Callers pick sessions from open-session lists, but the posting
    // service is the one path every module shares, so the rule lives here —
    // a closed (pending verification) or verified session refuses centrally.
    const session = await client.query(
      'SELECT closed_at, counter_id, branch_id FROM counter_sessions WHERE id = $1 AND company_id = $2',
      [args.sessionId, args.companyId],
    );
    if (!session.rows[0]) throw new Error('Counter session not found for movement');
    await assertReferencesLive(client, args.companyId, [
      ref('counter', session.rows[0].counter_id), ref('branch', session.rows[0].branch_id),
    ]);
    if (session.rows[0].closed_at) {
      throw new Error('Counter session is closed — movements can only be posted to an open session');
    }
    await client.query(
      `INSERT INTO counter_movements (company_id, session_id, entity_table, entity_id, document_no, gold_delta, amount_delta)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [args.companyId, args.sessionId, args.entityTable, args.entityId, args.documentNo, args.dGold, args.dAmount],
    );
  }

  async applyKarigarDelta(
    client: PoolClient,
    args: { companyId: string; employeeId?: string | null; partyId?: string | null; dGold: string },
  ) {
    await applyKarigarDeltaImpl(client, args);
  }
}

/** Karigar material balances (spec 7.1) live outside party balances; all
 *  writes still go through this one posting service (build rule 1). */
export async function applyKarigarDeltaImpl(
  client: PoolClient,
  args: { companyId: string; employeeId?: string | null; partyId?: string | null; dGold: string },
): Promise<void> {
  if (args.employeeId) {
    const res = await client.query('SELECT 1 FROM employees WHERE id = $1 AND company_id = $2', [args.employeeId, args.companyId]);
    if (!res.rows[0]) throw new Error('Employee does not belong to this company');
  }
  if (args.partyId) {
    const res = await client.query('SELECT 1 FROM parties WHERE id = $1 AND company_id = $2', [args.partyId, args.companyId]);
    if (!res.rows[0]) throw new Error('Party does not belong to this company');
  }
  await assertReferencesLive(client, args.companyId, [
    ref('employee', args.employeeId), ref('party', args.partyId),
  ]);
  await client.query(
    `INSERT INTO karigar_balances (company_id, employee_id, party_id, gold_balance)
     VALUES ($1,$2,$3,$4)
     ON CONFLICT (company_id, COALESCE(employee_id, party_id))
     DO UPDATE SET gold_balance = karigar_balances.gold_balance + EXCLUDED.gold_balance`,
    [args.companyId, args.employeeId ?? null, args.partyId ?? null, args.dGold],
  );
}
