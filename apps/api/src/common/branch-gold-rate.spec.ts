import {
  appendGoldRateAuditNote,
  BRANCH_GOLD_RATE_NOT_SET_MESSAGE,
  goldRateAuditNote,
  resolveBranchGoldRate,
} from './branch-gold-rate';

/**
 * Branch gold rate defaulting (owner, 16 Dec 2026): a transaction's gold
 * rate auto-fills from the branch's latest rate, stays editable, and an
 * entered rate that differs from the branch rate is an audited override.
 * The fake client answers the branch_gold_rates lookup with a fixed row
 * (or none) and records the SQL/params so tenant+branch scoping is
 * asserted, not assumed.
 */
function fakeClient(branchRate: string | null) {
  const calls: { sql: string; params: unknown[] }[] = [];
  return {
    calls,
    query: async (sql: string, params: unknown[] = []) => {
      calls.push({ sql, params });
      if (sql.includes('branch_gold_rates')) {
        return { rows: branchRate === null ? [] : [{ rate: branchRate }] };
      }
      return { rows: [] };
    },
  };
}

const base = { companyId: 'co-1', branchId: 'br-1' };

describe('resolveBranchGoldRate', () => {
  it('defaults an omitted rate to the latest branch rate (create)', async () => {
    const res = await resolveBranchGoldRate(fakeClient('8500.00'), { ...base });
    expect(res).toEqual({ rate: '8500.00', branchRate: '8500.00', overridden: false });
  });

  it('defaults a blank rate to the branch rate', async () => {
    for (const provided of ['', '   ', null, undefined]) {
      const res = await resolveBranchGoldRate(fakeClient('8500'), { ...base, provided });
      expect(res.rate).toBe('8500');
      expect(res.overridden).toBe(false);
    }
  });

  it('uses a provided rate and flags it as an override when it differs', async () => {
    const res = await resolveBranchGoldRate(fakeClient('8500'), { ...base, provided: '8400' });
    expect(res).toEqual({ rate: '8400', branchRate: '8500', overridden: true });
  });

  it('a provided rate equal to the branch rate is not an override (numeric equality)', async () => {
    const res = await resolveBranchGoldRate(fakeClient('8500.00'), { ...base, provided: '8500' });
    expect(res.overridden).toBe(false);
    expect(res.rate).toBe('8500');
  });

  it('a provided rate with no branch rate set is used, not an override', async () => {
    const res = await resolveBranchGoldRate(fakeClient(null), { ...base, provided: '8400' });
    expect(res).toEqual({ rate: '8400', branchRate: null, overridden: false });
  });

  it('edit: an omitted rate keeps the document rate (fallback), not today\'s branch rate', async () => {
    const res = await resolveBranchGoldRate(fakeClient('8500'), { ...base, fallback: '8000' });
    expect(res).toEqual({ rate: '8000', branchRate: '8500', overridden: false });
  });

  it('edit: a blank rate also keeps the document rate', async () => {
    const res = await resolveBranchGoldRate(fakeClient('8500'), { ...base, provided: '', fallback: '8000' });
    expect(res.rate).toBe('8000');
    expect(res.overridden).toBe(false);
  });

  it('edit: a provided rate differing from the current branch rate is an override', async () => {
    const res = await resolveBranchGoldRate(fakeClient('8500'), { ...base, provided: '8000', fallback: '8000' });
    expect(res.overridden).toBe(true);
  });

  it('no branch rate and nothing provided defaults to 0 (non-required services)', async () => {
    const res = await resolveBranchGoldRate(fakeClient(null), { ...base });
    expect(res).toEqual({ rate: '0', branchRate: null, overridden: false });
  });

  it('required-positive: no branch rate and nothing provided throws the clear message', async () => {
    await expect(
      resolveBranchGoldRate(fakeClient(null), { ...base, requiredPositive: true }),
    ).rejects.toThrow(BRANCH_GOLD_RATE_NOT_SET_MESSAGE);
    await expect(
      resolveBranchGoldRate(fakeClient(null), { ...base, provided: ' ', requiredPositive: true }),
    ).rejects.toThrow('Branch gold rate is not set — set it in Branches or enter a gold rate');
  });

  it('required-positive: the branch rate satisfies an omitted rate', async () => {
    const res = await resolveBranchGoldRate(fakeClient('8500'), { ...base, requiredPositive: true });
    expect(res.rate).toBe('8500');
  });

  it('required-positive: a positive document fallback satisfies an omitted rate with no branch rate', async () => {
    const res = await resolveBranchGoldRate(fakeClient(null), { ...base, fallback: '8000', requiredPositive: true });
    expect(res.rate).toBe('8000');
  });

  it('required-positive: a zero document fallback falls through to the branch rate', async () => {
    const res = await resolveBranchGoldRate(fakeClient('8500'), { ...base, fallback: '0', requiredPositive: true });
    expect(res.rate).toBe('8500');
    expect(res.overridden).toBe(false);
  });

  it('scopes the lookup to company AND branch, latest effective first', async () => {
    const client = fakeClient('8500');
    await resolveBranchGoldRate(client, { companyId: 'co-9', branchId: 'br-9', provided: '8400' });
    expect(client.calls).toHaveLength(1);
    const { sql, params } = client.calls[0];
    expect(sql).toContain('FROM branch_gold_rates');
    expect(sql).toContain('company_id = $1');
    expect(sql).toContain('branch_id = $2');
    expect(sql).toContain('effective_at <= now()');
    expect(sql).toContain('ORDER BY effective_at DESC, created_at DESC');
    expect(params).toEqual(['co-9', 'br-9']);
  });
});

describe('goldRateAuditNote / appendGoldRateAuditNote', () => {
  it('names the override and the branch rate', () => {
    expect(goldRateAuditNote({ rate: '8400', branchRate: '8500', overridden: true }))
      .toBe('gold rate override Rs 8400 (branch rate Rs 8500)');
  });

  it('is undefined when not overridden', () => {
    expect(goldRateAuditNote({ rate: '8500', branchRate: '8500', overridden: false })).toBeUndefined();
    expect(goldRateAuditNote(null)).toBeUndefined();
    expect(goldRateAuditNote(undefined)).toBeUndefined();
  });

  it('appends to an existing newValue, preserving it', () => {
    const res = { rate: '8400', branchRate: '8500', overridden: true };
    expect(appendGoldRateAuditNote('3 lines', res))
      .toBe('3 lines; gold rate override Rs 8400 (branch rate Rs 8500)');
    expect(appendGoldRateAuditNote(undefined, res))
      .toBe('gold rate override Rs 8400 (branch rate Rs 8500)');
  });

  it('leaves newValue untouched when there is no override', () => {
    const res = { rate: '8500', branchRate: '8500', overridden: false };
    expect(appendGoldRateAuditNote('3 lines', res)).toBe('3 lines');
    expect(appendGoldRateAuditNote(undefined, res)).toBeUndefined();
    expect(appendGoldRateAuditNote(undefined, null)).toBeUndefined();
  });
});
