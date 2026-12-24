import { COMPANY_SEQUENCE_BRANCH } from '../numbering/numbering.service';

/**
 * Party ID (owner, 24 Dec 2026): P-0001, P-0002, ... company-unique,
 * shown with the name in searchable dropdowns. Allocation is one
 * atomic doc_counters upsert (doc_type 'PARTY', year 0, company-wide
 * nil-UUID sequence) inside the caller's transaction, so concurrent
 * creates cannot duplicate and a rolled-back save consumes no number.
 * The GREATEST guard keeps the sequence ahead of any party that
 * exists without a counter row (restored/imported data). IDs are
 * never reused: soft-deleted parties keep theirs and the counter
 * only moves forward.
 */
export function formatPartyCode(n: number): string {
  return `P-${String(n).padStart(4, '0')}`;
}

export async function allocatePartyCode(
  client: any,
  companyId: string,
): Promise<{ partyCodeNo: number; partyCode: string }> {
  const res = await client.query(
    `INSERT INTO doc_counters (company_id, branch_id, doc_type, year, last_no)
     SELECT $1, $2, 'PARTY', 0,
            COALESCE((SELECT MAX(party_code_no) FROM parties WHERE company_id = $1), 0) + 1
     ON CONFLICT (company_id, branch_id, doc_type, year)
     DO UPDATE SET last_no = GREATEST(doc_counters.last_no + 1, EXCLUDED.last_no)
     RETURNING last_no`,
    [companyId, COMPANY_SEQUENCE_BRANCH],
  );
  const partyCodeNo = Number(res.rows[0].last_no);
  return { partyCodeNo, partyCode: formatPartyCode(partyCodeNo) };
}
