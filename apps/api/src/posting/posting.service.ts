import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { PoolClient } from 'pg';
import { ensureVisitForPosting } from '../visits/visit-posting';
import { assertReferencesLive, ref } from './deleted-reference.guard';

/**
 * Counter context for a party posting (owner plan, 24 Dec 2026;
 * migration 0077). The party master is shared company-wide, but the
 * balance is kept per counter (party_counter_balances) alongside the
 * overall party_balances row; applyPartyDelta moves BOTH in the
 * document's transaction so overall = sum of counters, always.
 * Example: party owes 4 g at counter A and 3 g at counter B; a 6 g
 * receive at B leaves B at -3 g (advance), A still 4 g, overall 1 g.
 * Counters never net automatically — moving a balance between
 * counters is only an explicit authorised transfer document.
 *
 * Callers pass what they have, in this resolution order:
 *   counterSessionId -> that session's counter (normal transaction;
 *     for a RETURN the caller passes the ORIGINAL document's session
 *     with originalCounter: true, so the reversal hits the original
 *     counter even when the physical settlement session differs)
 *   counterId        -> that counter (opening allocation, transfers)
 *   employeeId       -> the acting employee's one assigned counter,
 *     when it sits in branchId (session-less transactions: gold
 *     conversion, melting, workshop). Suppressed with
 *     preferEmployeeCounter: false (returns/openings: an unknown
 *     original counter must not silently become the returner's own)
 *   branchId         -> the branch default (first live) counter
 *   none of the above-> the unassigned bucket (branch/counter NULL),
 *     so the counter rows still sum to the overall balance.
 * employeeId + mayUseAnyCounter also carry the own-counter verdict
 * (counters/counter-binding.ts): a plain branch employee posting on
 * another counter's session is refused here centrally; a Manager
 * (counters.manage) is authorised for every counter in the branch.
 */
export interface CounterPostingContext {
  branchId?: string | null;
  counterId?: string | null;
  counterSessionId?: string | null;
  employeeId?: string | null;
  mayUseAnyCounter?: boolean;
  originalCounter?: boolean;
  preferEmployeeCounter?: boolean;
  /** Sale posting: refuse a stock-out larger than this counter's
   *  own qty/weight, even when another counter/branch total has
   *  enough (owner, 24 Dec 2026). */
  requireCounterStock?: boolean;
}

export interface PartyPostingRef extends CounterPostingContext {
  entityTable: string;
  entityId: string;
  documentNo: string | null;
  docDate: string;
}

export interface ResolvedCounter {
  branchId: string | null;
  counterId: string | null;
  counterSessionId: string | null;
}

/**
 * THE central posting service (build rule 1, spec section 15 rule 1).
 * Every balance, stock and counter effect in every module goes through here,
 * inside the same transaction as the document save. No module writes
 * party_balances, party_counter_balances, branch_stock,
 * counter_stock or counter_movements directly. Returns post through here too, with
 * inverted signs (spec section 5A) on the original counter.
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

  /** Own-counter verdict, central backstop: a plain branch employee
   *  (employeeId named, mayUseAnyCounter not set) may only post on
   *  their one assigned counter. Returns naming the original counter
   *  (originalCounter) are exempt — the reversal must land where the
   *  original landed, whoever processes it; the physical settlement
   *  session of a return is still gated by applyCounterMovement. */
  private async assertOwnCounter(
    client: PoolClient, companyId: string, counterId: string | null, ctx?: CounterPostingContext,
  ) {
    if (!counterId || !ctx?.employeeId || ctx.mayUseAnyCounter || ctx.originalCounter) return;
    const res = await client.query(
      'SELECT 1 FROM employee_counters WHERE employee_id = $1 AND counter_id = $2',
      [ctx.employeeId, counterId],
    );
    if (!res.rows[0]) {
      throw new ForbiddenException(
        'This counter session belongs to another counter — you can only work on your assigned counter. Ask your Manager to reassign you if needed.',
      );
    }
  }

  /** Resolve the counter a party posting lands on (see the context
   *  contract above). A named session/counter must belong to the
   *  company; a soft-deleted counter still receives a return's
   *  reversal (the balance lives there), so deleted_at is not
   *  filtered on the named-counter paths — only the default-counter
   *  pick requires a live counter. */
  async resolveCounter(
    client: PoolClient, companyId: string, ctx?: CounterPostingContext,
  ): Promise<ResolvedCounter> {
    if (ctx?.counterSessionId) {
      const res = await client.query(
        'SELECT counter_id, branch_id FROM counter_sessions WHERE id = $1 AND company_id = $2',
        [ctx.counterSessionId, companyId],
      );
      if (!res.rows[0]) throw new Error('Counter session does not belong to this company');
      const { counter_id: counterId, branch_id: branchId } = res.rows[0];
      if (ctx.counterId && ctx.counterId !== counterId) {
        throw new Error('Counter does not match the counter session');
      }
      if (ctx.branchId && ctx.branchId !== branchId) {
        throw new Error('Counter session does not belong to this branch');
      }
      await this.assertOwnCounter(client, companyId, counterId, ctx);
      return { branchId, counterId, counterSessionId: ctx.counterSessionId };
    }
    if (ctx?.counterId) {
      const res = await client.query(
        'SELECT branch_id FROM cash_counters WHERE id = $1 AND company_id = $2',
        [ctx.counterId, companyId],
      );
      if (!res.rows[0]) throw new Error('Counter does not belong to this company');
      if (ctx.branchId && ctx.branchId !== res.rows[0].branch_id) {
        throw new Error('Counter does not belong to this branch');
      }
      await this.assertOwnCounter(client, companyId, ctx.counterId, ctx);
      return { branchId: res.rows[0].branch_id, counterId: ctx.counterId, counterSessionId: null };
    }
    if (ctx?.employeeId && ctx.preferEmployeeCounter !== false) {
      const res = await client.query(
        `SELECT c.id AS counter_id, c.branch_id
           FROM employee_counters ec
           JOIN cash_counters c ON c.id = ec.counter_id AND c.company_id = $1
           JOIN employees e ON e.id = ec.employee_id AND e.company_id = $1
          WHERE ec.employee_id = $2 AND c.deleted_at IS NULL
            AND ($3::uuid IS NULL OR c.branch_id = $3)
          LIMIT 1`,
        [companyId, ctx.employeeId, ctx.branchId ?? null],
      );
      if (res.rows[0]) {
        return { branchId: res.rows[0].branch_id, counterId: res.rows[0].counter_id, counterSessionId: null };
      }
    }
    if (ctx?.branchId) {
      const branch = await client.query(
        'SELECT 1 FROM branches WHERE id = $1 AND company_id = $2',
        [ctx.branchId, companyId],
      );
      if (!branch.rows[0]) throw new Error('Branch does not belong to this company');
      const res = await client.query(
        `SELECT id FROM cash_counters
          WHERE company_id = $1 AND branch_id = $2 AND deleted_at IS NULL
          ORDER BY created_at, name, id LIMIT 1`,
        [companyId, ctx.branchId],
      );
      // No live counter in the branch yet: the unassigned bucket for
      // that branch, allocated later by explicit transfer.
      return { branchId: ctx.branchId, counterId: res.rows[0]?.id ?? null, counterSessionId: null };
    }
    return { branchId: null, counterId: null, counterSessionId: null };
  }

  /** Move one counter bucket of a party's balance (same transaction
   *  as the overall move in applyPartyDelta). Public so the explicit
   *  counter-transfer lane can post its two legs through here —
   *  never write party_counter_balances directly. */
  async applyPartyCounterDelta(
    client: PoolClient, companyId: string, partyId: string,
    where: { branchId: string | null; counterId: string | null },
    dGold: string, dAmount: string,
  ) {
    await this.assertPartyOwned(client, companyId, partyId);
    const upsert = await client.query(
      `INSERT INTO party_counter_balances (company_id, branch_id, counter_id, party_id, gold_balance, amount_balance)
       VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (company_id,
                    COALESCE(branch_id, '00000000-0000-0000-0000-000000000000'::uuid),
                    COALESCE(counter_id, '00000000-0000-0000-0000-000000000000'::uuid),
                    party_id)
       DO UPDATE SET gold_balance = party_counter_balances.gold_balance + EXCLUDED.gold_balance,
                     amount_balance = party_counter_balances.amount_balance + EXCLUDED.amount_balance,
                     updated_at = now()
       WHERE party_counter_balances.company_id = EXCLUDED.company_id`,
      [companyId, where.branchId, where.counterId, partyId, dGold, dAmount],
    );
    if (!upsert.rowCount) throw new Error('Party counter balance update refused — company mismatch');
  }

  /**
   * Lock and read a party's balance (creates the zero row on first
   * use). With a counter context, `gold`/`amount` are the COUNTER
   * balance — the settlement/expected basis for the transaction —
   * and `overallGold`/`overallAmount` carry the branch/company
   * overall shown separately. Without a context both pairs are the
   * overall balance (legacy callers unchanged).
   */
  async partyBalanceForUpdate(
    client: PoolClient, companyId: string, partyId: string, ctx?: CounterPostingContext,
  ) {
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
    const overall = res.rows[0] as { gold: string; amount: string };
    if (!ctx || (!ctx.counterSessionId && !ctx.counterId && !ctx.branchId && !ctx.employeeId)) {
      return {
        ...overall, overallGold: overall.gold, overallAmount: overall.amount,
        counterGold: null as string | null, counterAmount: null as string | null,
        branchId: null as string | null, counterId: null as string | null,
      };
    }
    const where = await this.resolveCounter(client, companyId, ctx);
    const counter = await client.query(
      `SELECT gold_balance::text AS gold, amount_balance::text AS amount
         FROM party_counter_balances
        WHERE company_id = $1 AND party_id = $2
          AND branch_id IS NOT DISTINCT FROM $3::uuid
          AND counter_id IS NOT DISTINCT FROM $4::uuid
        FOR UPDATE`,
      [companyId, partyId, where.branchId, where.counterId],
    );
    const counterGold = (counter.rows[0]?.gold ?? '0') as string;
    const counterAmount = (counter.rows[0]?.amount ?? '0') as string;
    return {
      gold: counterGold, amount: counterAmount,
      overallGold: overall.gold, overallAmount: overall.amount,
      counterGold, counterAmount,
      branchId: where.branchId, counterId: where.counterId,
    };
  }

  async applyPartyDelta(
    client: PoolClient, companyId: string, partyId: string, dGold: string, dAmount: string,
    ref?: PartyPostingRef,
  ) {
    await this.assertPartyOwned(client, companyId, partyId);
    // Resolve (and own-counter-gate) the counter bucket first, so a
    // refused posting moves neither balance.
    const where = await this.resolveCounter(client, companyId, ref);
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
    // The counter bucket moves by the same delta, same transaction:
    // overall stays the sum of the counters (no automatic netting).
    await this.applyPartyCounterDelta(client, companyId, partyId, where, dGold, dAmount);
    // Party Ledger journal (spec section 10): every movement with a document
    // reference is recorded so the ledger can show opening/closing per period,
    // with its branch/counter/session/employee for counter-wise reports.
    if (ref && (Number(dGold) !== 0 || Number(dAmount) !== 0)) {
      await client.query(
        `INSERT INTO party_ledger_entries (company_id, party_id, entity_table, entity_id, document_no, doc_date, d_gold, d_amount,
                                           branch_id, counter_id, counter_session_id, employee_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [companyId, partyId, ref.entityTable, ref.entityId, ref.documentNo, ref.docDate, dGold, dAmount,
         where.branchId, where.counterId, where.counterSessionId, ref.employeeId ?? null],
      );
    }
    return where;
  }

  /** Move one counter bucket of a product's inventory (migration
   *  0079), same transaction as the branch-total move in
   *  applyStockDelta. Public so an approved counter stock transfer
   *  can post its two counter legs through here — branch total
   *  unchanged, never write counter_stock directly. A named counter
   *  must belong to the company/branch (a soft-deleted counter
   *  still receives a return's reversal, mirroring party buckets);
   *  counterId NULL is the unassigned bucket. */
  async applyCounterStockDelta(
    client: PoolClient, companyId: string, branchId: string, productId: string,
    counterId: string | null, dQty: string, dWeight: string,
  ) {
    await this.assertBranchProductOwned(client, companyId, branchId, productId);
    if (counterId) {
      const res = await client.query(
        'SELECT branch_id FROM cash_counters WHERE id = $1 AND company_id = $2',
        [counterId, companyId],
      );
      if (!res.rows[0]) throw new Error('Counter does not belong to this company');
      if (res.rows[0].branch_id !== branchId) {
        throw new Error('Counter does not belong to this branch');
      }
    }
    const upsert = await client.query(
      `INSERT INTO counter_stock (company_id, branch_id, counter_id, product_id, qty, weight)
       VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (company_id, branch_id,
                    COALESCE(counter_id, '00000000-0000-0000-0000-000000000000'::uuid),
                    product_id)
       DO UPDATE SET qty = counter_stock.qty + EXCLUDED.qty,
                     weight = counter_stock.weight + EXCLUDED.weight,
                     updated_at = now()
       WHERE counter_stock.company_id = EXCLUDED.company_id`,
      [companyId, branchId, counterId, productId, dQty, dWeight],
    );
    if (!upsert.rowCount) throw new Error('Counter stock update refused — company mismatch');
  }

  /**
   * Stock posting (migration 0079): the product master is shared,
   * inventory is per counter. Moves the branch_stock branch total
   * AND the resolved counter_stock bucket by the same delta in the
   * document's transaction, so branch = sum of counters and the
   * company total (sum of branches) is preserved. Counter
   * resolution is the party contract (resolveCounter): the
   * document session's counter, a named counter (opening line /
   * tagged item), else the acting employee's assigned counter,
   * else the branch default, else the unassigned bucket. Returns
   * pass the ORIGINAL document's session/counter with
   * originalCounter: true + preferEmployeeCounter: false, so the
   * reversal hits the original counter, never the returner's.
   * Example: stock 5 pc at A and 5 pc at B; a sale at B leaves
   * A 5, B 4, branch 9.
   */
  async applyStockDelta(
    client: PoolClient, companyId: string, branchId: string, productId: string,
    dQty: string, dWeight: string, ctx?: CounterPostingContext,
  ) {
    await this.assertBranchProductOwned(client, companyId, branchId, productId);
    // Resolve (and own-counter-gate) the counter bucket first, so a
    // refused posting moves neither total.
    const where = await this.resolveCounter(client, companyId, { ...ctx, branchId });
    if (ctx?.requireCounterStock && (Number(dQty) < 0 || Number(dWeight) < 0)) {
      // Lock this counter/product bucket inside the document
      // transaction: repeated lines and concurrent sales aggregate
      // against the same locked row, and a refusal rolls the whole
      // document back (no number/balance/stock consumed).
      await client.query(
        `INSERT INTO counter_stock (company_id, branch_id, counter_id, product_id, qty, weight)
         VALUES ($1,$2,$3,$4,0,0)
         ON CONFLICT (company_id, branch_id,
                      COALESCE(counter_id, '00000000-0000-0000-0000-000000000000'::uuid),
                      product_id) DO NOTHING`,
        [companyId, branchId, where.counterId, productId],
      );
      const stock = await client.query(
        `SELECT cs.qty::text AS qty, cs.weight::text AS weight,
                p.name AS product_name, c.name AS counter_name
           FROM counter_stock cs
           JOIN products p ON p.id = cs.product_id AND p.company_id = cs.company_id
           LEFT JOIN cash_counters c ON c.id = cs.counter_id AND c.company_id = cs.company_id
          WHERE cs.company_id = $1 AND cs.branch_id = $2
            AND cs.counter_id IS NOT DISTINCT FROM $3::uuid
            AND cs.product_id = $4
          FOR UPDATE OF cs`,
        [companyId, branchId, where.counterId, productId],
      );
      const availableQty = Number(stock.rows[0]?.qty ?? 0);
      const availableWeight = Number(stock.rows[0]?.weight ?? 0);
      const needQty = Math.max(0, -Number(dQty));
      const needWeight = Math.max(0, -Number(dWeight));
      if (needQty > availableQty || needWeight > availableWeight) {
        const product = stock.rows[0]?.product_name ?? 'Product';
        const counter = stock.rows[0]?.counter_name ?? 'this counter';
        throw new BadRequestException(
          `Cannot sell ${product} from ${counter}: counter stock is ${availableQty} pc / ${availableWeight} g, ` +
          `sale needs ${needQty} pc / ${needWeight} g. Stock on another counter cannot be sold here — ` +
          'transfer it to this counter first (approved counter stock transfer).',
        );
      }
    }
    const upsert = await client.query(
      `INSERT INTO branch_stock (branch_id, product_id, company_id, qty, weight) VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (company_id, branch_id, product_id) DO UPDATE SET qty = branch_stock.qty + EXCLUDED.qty,
                                                         weight = branch_stock.weight + EXCLUDED.weight
       WHERE branch_stock.company_id = EXCLUDED.company_id`,
      [branchId, productId, companyId, dQty, dWeight],
    );
    if (!upsert.rowCount) throw new Error('Branch stock update refused — company mismatch');
    await this.applyCounterStockDelta(
      client, companyId, branchId, productId, where.counterId, dQty, dWeight,
    );
    return where;
  }

  /** Settlement movement against an open counter session (spec section 8).
   *  When the caller names the acting employee, the own-counter gate
   *  applies centrally: a plain branch employee settles only on their
   *  assigned counter's session; a Manager (mayUseAnyCounter) settles
   *  on any counter in the branch. Callers that legitimately touch
   *  another counter by design (explicit counter-transfer documents)
   *  omit the employee context. */
  async applyCounterMovement(
    client: PoolClient,
    args: { companyId: string; sessionId: string; entityTable: string; entityId: string; documentNo: string | null; dGold: string; dAmount: string;
            employeeId?: string | null; mayUseAnyCounter?: boolean },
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
    await this.assertOwnCounter(client, args.companyId, session.rows[0].counter_id, args);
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
