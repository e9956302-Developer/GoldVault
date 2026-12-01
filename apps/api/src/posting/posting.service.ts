import { Injectable } from '@nestjs/common';
import { PoolClient } from 'pg';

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
  /** Lock and read a party's balance (creates the zero row on first use). */
  async partyBalanceForUpdate(client: PoolClient, companyId: string, partyId: string) {
    await client.query(
      'INSERT INTO party_balances (party_id, company_id) VALUES ($1,$2) ON CONFLICT (party_id) DO NOTHING',
      [partyId, companyId],
    );
    const res = await client.query(
      'SELECT gold_balance::text AS gold, amount_balance::text AS amount FROM party_balances WHERE party_id = $1 FOR UPDATE',
      [partyId],
    );
    return res.rows[0] as { gold: string; amount: string };
  }

  async applyPartyDelta(client: PoolClient, companyId: string, partyId: string, dGold: string, dAmount: string) {
    await client.query(
      `INSERT INTO party_balances (party_id, company_id, gold_balance, amount_balance) VALUES ($1,$2,$3,$4)
       ON CONFLICT (party_id) DO UPDATE SET gold_balance = party_balances.gold_balance + EXCLUDED.gold_balance,
                                            amount_balance = party_balances.amount_balance + EXCLUDED.amount_balance`,
      [partyId, companyId, dGold, dAmount],
    );
  }

  async applyStockDelta(client: PoolClient, companyId: string, branchId: string, productId: string, dQty: string, dWeight: string) {
    await client.query(
      `INSERT INTO branch_stock (branch_id, product_id, company_id, qty, weight) VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (branch_id, product_id) DO UPDATE SET qty = branch_stock.qty + EXCLUDED.qty,
                                                         weight = branch_stock.weight + EXCLUDED.weight`,
      [branchId, productId, companyId, dQty, dWeight],
    );
  }

  /** Settlement movement against an open counter session (spec section 8). */
  async applyCounterMovement(
    client: PoolClient,
    args: { companyId: string; sessionId: string; entityTable: string; entityId: string; documentNo: string | null; dGold: string; dAmount: string },
  ) {
    await client.query(
      `INSERT INTO counter_movements (company_id, session_id, entity_table, entity_id, document_no, gold_delta, amount_delta)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [args.companyId, args.sessionId, args.entityTable, args.entityId, args.documentNo, args.dGold, args.dAmount],
    );
  }
}
