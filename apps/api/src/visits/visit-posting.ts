import { PoolClient } from 'pg';
import { NumberingService } from '../numbering/numbering.service';
import { VISIT_FAMILIES, isVisitFamily } from './visits';

/**
 * Visit grouping inside the central posting path (owner plan
 * 16 Dec 2026): when a party document posts, it joins the party's
 * open visit for that branch/shift — the explicit visit the operator
 * started, or a silently auto-created one (single-transaction case:
 * zero extra clicks). Runs in the SAME transaction as the posting,
 * before the balance moves, so a new visit's opening balances are
 * the party balances at the start of the sitting. Grouping only:
 * figures, numbering and returns of the document are untouched.
 */
const numbering = new NumberingService();

export interface NewVisitArgs {
  companyId: string;
  branchId: string;
  partyId: string;
  counterId?: string | null;
  counterSessionId?: string | null;
  shiftLabel?: string | null;
  note?: string | null;
  openedBy?: string | null;
}

/** Insert a visit row with dual VIS numbering and the party's current
 *  balances as its opening snapshot. Caller owns the transaction. */
export async function insertVisit(client: PoolClient, args: NewVisitArgs): Promise<any> {
  const branch = await client.query(
    'SELECT code FROM branches WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL',
    [args.branchId, args.companyId],
  );
  if (!branch.rows[0]) throw new Error('Branch does not belong to this company');
  const party = await client.query(
    'SELECT id FROM parties WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL',
    [args.partyId, args.companyId],
  );
  if (!party.rows[0]) throw new Error('Party does not belong to this company');
  const year = new Date().getFullYear();
  const numbers = await numbering.allocate(client, {
    companyId: args.companyId, branchId: args.branchId,
    branchCode: branch.rows[0].code, docType: 'VIS', year,
  });
  const bal = await client.query(
    `SELECT COALESCE(gold_balance,0)::text AS gold, COALESCE(amount_balance,0)::text AS amount
       FROM party_balances WHERE party_id = $1 AND company_id = $2`,
    [args.partyId, args.companyId],
  );
  const res = await client.query(
    `INSERT INTO customer_visits
       (company_id, branch_id, party_id, counter_id, counter_session_id,
        visit_no, branch_serial_no, visit_date, shift_label,
        opening_gold, opening_cash, note, opened_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,CURRENT_DATE,$8,$9,$10,$11,$12)
     RETURNING *`,
    [
      args.companyId, args.branchId, args.partyId,
      args.counterId ?? null, args.counterSessionId ?? null,
      numbers.companyDocNo, numbers.branchSerialNo, args.shiftLabel ?? null,
      bal.rows[0]?.gold ?? '0', bal.rows[0]?.amount ?? '0',
      args.note ?? null, args.openedBy ?? null,
    ],
  );
  return res.rows[0];
}

/** Day-end sweep for one party/branch (or a whole company when party
 *  is null): open visits from before today auto-close, marked auto. */
export async function autoCloseStaleVisits(
  client: PoolClient, companyId: string, partyId?: string | null, branchId?: string | null,
): Promise<number> {
  const res = await client.query(
    `UPDATE customer_visits
        SET status = 'closed', closed_at = now(), auto_closed = true
      WHERE company_id = $1 AND status = 'open' AND deleted_at IS NULL
        AND visit_date < CURRENT_DATE
        AND ($2::uuid IS NULL OR party_id = $2)
        AND ($3::uuid IS NULL OR branch_id = $3)`,
    [companyId, partyId ?? null, branchId ?? null],
  );
  return res.rowCount ?? 0;
}

/**
 * Link a posting document to its visit, creating the visit silently
 * when none is open. Returns the visit id, or null when the family
 * is not visit-grouped. Never throws for a missing document head —
 * grouping must not break a posting that is otherwise valid; the
 * document can still be linked manually afterwards.
 */
export async function ensureVisitForPosting(
  client: PoolClient,
  args: { companyId: string; partyId: string; entityTable: string; entityId: string },
): Promise<string | null> {
  if (!isVisitFamily(args.entityTable)) return null;
  const fam = VISIT_FAMILIES[args.entityTable];

  const existing = await client.query(
    `SELECT visit_id FROM customer_visit_documents
      WHERE company_id = $1 AND entity_table = $2 AND entity_id = $3 AND deleted_at IS NULL`,
    [args.companyId, args.entityTable, args.entityId],
  );
  if (existing.rows[0]) return existing.rows[0].visit_id;

  const doc = await client.query(
    `SELECT branch_id, party_id${fam.counterSession ? ', counter_session_id' : ', NULL AS counter_session_id'}
       FROM ${args.entityTable}
      WHERE id = $1 AND company_id = $2`,
    [args.entityId, args.companyId],
  );
  const head = doc.rows[0];
  if (!head?.branch_id || head.party_id !== args.partyId) return null;
  const sessionId: string | null = head.counter_session_id ?? null;

  // Serialise auto-creation for this party/branch so two postings in
  // the same sitting cannot both create a visit.
  await client.query(
    'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
    [`visit:${args.companyId}:${args.partyId}:${head.branch_id}`],
  );
  // Re-check under the lock (a concurrent posting may have linked).
  const relinked = await client.query(
    `SELECT visit_id FROM customer_visit_documents
      WHERE company_id = $1 AND entity_table = $2 AND entity_id = $3 AND deleted_at IS NULL`,
    [args.companyId, args.entityTable, args.entityId],
  );
  if (relinked.rows[0]) return relinked.rows[0].visit_id;

  await autoCloseStaleVisits(client, args.companyId, args.partyId, head.branch_id);

  // The open visit for this sitting: same party + branch + today.
  // Counter-session match wins; a visit at a DIFFERENT counter is a
  // separate sitting (plan: same party, two counters = two visits),
  // so it only matches when either side has no session.
  const open = await client.query(
    `SELECT id, visit_no FROM customer_visits
      WHERE company_id = $1 AND party_id = $2 AND branch_id = $3
        AND status = 'open' AND deleted_at IS NULL AND visit_date = CURRENT_DATE
        AND (counter_session_id IS NULL OR $4::uuid IS NULL OR counter_session_id = $4)
      ORDER BY (counter_session_id IS NOT NULL AND counter_session_id = $4) DESC,
               opened_at DESC
      LIMIT 1`,
    [args.companyId, args.partyId, head.branch_id, sessionId],
  );

  let visitId: string;
  let visitNo: string;
  if (open.rows[0]) {
    visitId = open.rows[0].id;
    visitNo = open.rows[0].visit_no;
  } else {
    let counterId: string | null = null;
    if (sessionId) {
      const ses = await client.query(
        'SELECT counter_id FROM counter_sessions WHERE id = $1 AND company_id = $2',
        [sessionId, args.companyId],
      );
      counterId = ses.rows[0]?.counter_id ?? null;
    }
    const visit = await insertVisit(client, {
      companyId: args.companyId, branchId: head.branch_id, partyId: args.partyId,
      counterId, counterSessionId: sessionId,
    });
    visitId = visit.id;
    visitNo = visit.visit_no;
  }

  await client.query(
    `INSERT INTO customer_visit_documents
       (company_id, visit_id, entity_table, entity_id, link_source)
     VALUES ($1,$2,$3,$4,'auto')
     ON CONFLICT (company_id, entity_table, entity_id) WHERE deleted_at IS NULL DO NOTHING`,
    [args.companyId, visitId, args.entityTable, args.entityId],
  );
  await client.query(
    `INSERT INTO audit_log (company_id, branch_id, entity_table, entity_id, document_no, action, new_value)
     VALUES ($1,$2,'customer_visit_documents',$3,$4,'visit_link',$5)`,
    [args.companyId, head.branch_id, args.entityId, visitNo,
     `${args.entityTable} linked to visit ${visitNo} (auto)`],
  );
  return visitId;
}
