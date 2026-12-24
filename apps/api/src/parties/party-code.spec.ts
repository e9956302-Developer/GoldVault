import { allocatePartyCode, formatPartyCode } from './party-code';
import { COMPANY_SEQUENCE_BRANCH } from '../numbering/numbering.service';

// Party ID (owner, 24 Dec 2026): P-0001... company-unique, atomic
// doc_counters allocation, never reused.
describe('party code', () => {
  it('formats P-0001 style, growing past 9999', () => {
    expect(formatPartyCode(1)).toBe('P-0001');
    expect(formatPartyCode(42)).toBe('P-0042');
    expect(formatPartyCode(10000)).toBe('P-10000');
  });

  it('allocates via one atomic company-sequence upsert ahead of existing parties', async () => {
    const calls: { sql: string; params: any[] }[] = [];
    const client = {
      query: async (sql: string, params: any[] = []) => {
        calls.push({ sql: sql.replace(/\s+/g, ' '), params });
        return { rows: [{ last_no: 7 }] };
      },
    };
    const res = await allocatePartyCode(client, 'co-1');
    expect(res).toEqual({ partyCodeNo: 7, partyCode: 'P-0007' });
    expect(calls).toHaveLength(1);
    expect(calls[0].sql).toContain("INSERT INTO doc_counters");
    expect(calls[0].sql).toContain("'PARTY', 0");
    expect(calls[0].sql).toContain('MAX(party_code_no) FROM parties WHERE company_id = $1');
    expect(calls[0].sql).toContain('GREATEST(doc_counters.last_no + 1, EXCLUDED.last_no)');
    expect(calls[0].params).toEqual(['co-1', COMPANY_SEQUENCE_BRANCH]);
  });
});
