import { PoolClient } from 'pg';
import { VISIT_FAMILIES, computeVisitTotals, visitEntryLabel, VisitTotals } from './visits';

/**
 * Loads a visit's entry lines: linked documents (numbers read live
 * from each document head — they are written after posting) with
 * their party-ledger effect and running gold/cash balances. Shared
 * by the Visits service and the Visit Summary print data so both
 * always show the same figures. Tenant isolation is explicit on
 * every query (company_id), like the rest of the API.
 */
export interface VisitEntry {
  id: string;                 // link id
  document_id: string;
  entity_table: string;
  doc_type: string;
  type_label: string;
  document_no: string | null;
  branch_serial_no: string | null;
  doc_date: string;
  created_at: string | null;
  linked_at: string;
  link_source: string;
  gold_delta: string;
  cash_delta: string;
  running_gold: string;
  running_cash: string;
  status: string | null;
  is_return: boolean;
  original_document_id: string | null;
  original_document_no: string | null;
  original_visit_no: string | null;
  deleted_at: string | null;
}

export async function loadVisitEntries(
  client: PoolClient,
  companyId: string,
  visit: { id: string; opening_gold: string; opening_cash: string },
): Promise<{ entries: VisitEntry[]; totals: VisitTotals }> {
  const links = await client.query(
    `SELECT id, entity_table, entity_id, link_source, linked_at
       FROM customer_visit_documents
      WHERE visit_id = $1 AND company_id = $2 AND deleted_at IS NULL
      ORDER BY linked_at, id`,
    [visit.id, companyId],
  );
  if (links.rows.length === 0) {
    const { totals } = computeVisitTotals(visit.opening_gold, visit.opening_cash, []);
    return { entries: [], totals };
  }

  // Document heads, one query per family present.
  const docs = new Map<string, any>();
  const byTable = new Map<string, string[]>();
  for (const l of links.rows) {
    if (!VISIT_FAMILIES[l.entity_table]) continue;
    byTable.set(l.entity_table, [...(byTable.get(l.entity_table) ?? []), l.entity_id]);
  }
  for (const [table, ids] of byTable) {
    const kindCol = table === 'gold_cash_documents' ? 'kind,' : 'NULL AS kind,';
    const res = await client.query(
      `SELECT id, company_doc_no, branch_serial_no, doc_date, status, is_return,
              original_document_id, created_at, deleted_at, ${kindCol} party_id, branch_id
         FROM ${table}
        WHERE id = ANY($1::uuid[]) AND company_id = $2`,
      [ids, companyId],
    );
    for (const r of res.rows) docs.set(`${table}:${r.id}`, r);
  }

  // Ledger effect per document (a document can journal more than one
  // row — e.g. melting loss — so sum per entity).
  const ledger = await client.query(
    `SELECT entity_table, entity_id,
            COALESCE(SUM(d_gold),0)::text AS g, COALESCE(SUM(d_amount),0)::text AS a
       FROM party_ledger_entries
      WHERE company_id = $1
        AND (entity_table, entity_id) IN (
              SELECT entity_table, entity_id FROM customer_visit_documents
               WHERE visit_id = $2 AND company_id = $1 AND deleted_at IS NULL)
      GROUP BY entity_table, entity_id`,
    [companyId, visit.id],
  );
  const effects = new Map<string, { g: string; a: string }>();
  for (const r of ledger.rows) effects.set(`${r.entity_table}:${r.entity_id}`, { g: r.g, a: r.a });

  // Original document number + its visit (return-after-close shows
  // where the original sits).
  const originals = new Map<string, { document_no: string | null; visit_no: string | null }>();
  const origIds = links.rows
    .map((l: any) => docs.get(`${l.entity_table}:${l.entity_id}`)?.original_document_id)
    .filter(Boolean);
  if (origIds.length > 0) {
    for (const [table] of byTable) {
      const res = await client.query(
        `SELECT d.id, d.company_doc_no, v.visit_no
           FROM ${table} d
           LEFT JOIN customer_visit_documents l
             ON l.entity_table = $3 AND l.entity_id = d.id
            AND l.company_id = $2 AND l.deleted_at IS NULL
           LEFT JOIN customer_visits v
             ON v.id = l.visit_id AND v.company_id = $2 AND v.deleted_at IS NULL
          WHERE d.id = ANY($1::uuid[]) AND d.company_id = $2`,
        [origIds, companyId, table],
      );
      for (const r of res.rows) {
        originals.set(`${table}:${r.id}`, { document_no: r.company_doc_no, visit_no: r.visit_no });
      }
    }
  }

  const raw = links.rows.map((l: any) => {
    const doc = docs.get(`${l.entity_table}:${l.entity_id}`) ?? {};
    const eff = effects.get(`${l.entity_table}:${l.entity_id}`) ?? { g: '0', a: '0' };
    const orig = doc.original_document_id
      ? originals.get(`${l.entity_table}:${doc.original_document_id}`)
      : undefined;
    return {
      id: l.id,
      document_id: l.entity_id,
      entity_table: l.entity_table,
      doc_type: VISIT_FAMILIES[l.entity_table]?.docType ?? l.entity_table,
      type_label: visitEntryLabel(l.entity_table, doc),
      document_no: doc.company_doc_no ?? null,
      branch_serial_no: doc.branch_serial_no ?? null,
      doc_date: doc.doc_date,
      created_at: doc.created_at ?? null,
      linked_at: l.linked_at,
      link_source: l.link_source,
      gold_delta: eff.g,
      cash_delta: eff.a,
      status: doc.status ?? null,
      is_return: !!doc.is_return,
      original_document_id: doc.original_document_id ?? null,
      original_document_no: orig?.document_no ?? null,
      original_visit_no: orig?.visit_no ?? null,
      deleted_at: doc.deleted_at ?? null,
    };
  });
  const { totals, running } = computeVisitTotals(visit.opening_gold, visit.opening_cash, raw);
  const entries = raw.map((e, i) => ({ ...e, ...running[i] }));
  return { entries, totals };
}

/** Totals-only aggregate for list rows (no per-entry document reads):
 *  entry count + ledger sums for many visits in one query. */
export async function loadVisitTotalsMap(
  client: PoolClient,
  companyId: string,
  visits: { id: string; opening_gold: string; opening_cash: string }[],
): Promise<Map<string, VisitTotals>> {
  const out = new Map<string, VisitTotals>();
  if (visits.length === 0) return out;
  const res = await client.query(
    `SELECT l.visit_id,
            COUNT(DISTINCT l.id) AS entry_count,
            COALESCE(SUM(CASE WHEN e.d_gold > 0 THEN e.d_gold ELSE 0 END),0)::text AS gold_in,
            COALESCE(SUM(CASE WHEN e.d_gold < 0 THEN -e.d_gold ELSE 0 END),0)::text AS gold_out,
            COALESCE(SUM(CASE WHEN e.d_amount > 0 THEN e.d_amount ELSE 0 END),0)::text AS cash_in,
            COALESCE(SUM(CASE WHEN e.d_amount < 0 THEN -e.d_amount ELSE 0 END),0)::text AS cash_out,
            COALESCE(SUM(e.d_gold),0)::text AS gold_net,
            COALESCE(SUM(e.d_amount),0)::text AS cash_net
       FROM customer_visit_documents l
       LEFT JOIN (
         SELECT company_id, entity_table, entity_id,
                SUM(d_gold) AS d_gold, SUM(d_amount) AS d_amount
           FROM party_ledger_entries GROUP BY company_id, entity_table, entity_id
       ) e
         ON e.company_id = l.company_id AND e.entity_table = l.entity_table
        AND e.entity_id = l.entity_id
      WHERE l.company_id = $1 AND l.deleted_at IS NULL
        AND l.visit_id = ANY($2::uuid[])
      GROUP BY l.visit_id`,
    [companyId, visits.map((v) => v.id)],
  );
  const byId = new Map(res.rows.map((r: any) => [r.visit_id, r]));
  for (const v of visits) {
    const r = byId.get(v.id);
    const openingGold = String(v.opening_gold ?? '0');
    const openingCash = String(v.opening_cash ?? '0');
    const goldNet = r?.gold_net ?? '0';
    const cashNet = r?.cash_net ?? '0';
    const { totals } = computeVisitTotals(openingGold, openingCash, []);
    out.set(v.id, {
      ...totals,
      entry_count: Number(r?.entry_count ?? 0),
      gold_in: r?.gold_in ?? '0', gold_out: r?.gold_out ?? '0', gold_net: goldNet,
      cash_in: r?.cash_in ?? '0', cash_out: r?.cash_out ?? '0', cash_net: cashNet,
      closing_gold: computeVisitTotals(openingGold, openingCash, [{ gold_delta: goldNet, cash_delta: cashNet }]).totals.closing_gold,
      closing_cash: computeVisitTotals(openingGold, openingCash, [{ gold_delta: goldNet, cash_delta: cashNet }]).totals.closing_cash,
    });
  }
  return out;
}
