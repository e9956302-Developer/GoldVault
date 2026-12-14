import { PostingService } from './posting.service';
import { NumberingService } from '../numbering/numbering.service';

/** Lane D conflict behaviour: a foreign id must never mutate the victim
 *  company's balance/stock row, and numbering refuses foreign branches.
 *  Fake client implements the ownership lookups; upsert SQL is asserted to
 *  carry company_id in the conflict key + WHERE guard (migration 0041
 *  provides the matching unique indexes). */
function fakeClient(owned: Record<string, boolean>) {
  const queries: { sql: string; params: any[] }[] = [];
  return {
    queries,
    query: jest.fn(async (sql: string, params: any[] = []) => {
      queries.push({ sql, params });
      if (/FROM parties WHERE/.test(sql)) return { rows: owned.party ? [{}] : [], rowCount: owned.party ? 1 : 0 };
      if (/FROM employees WHERE/.test(sql)) return { rows: owned.employee ? [{}] : [], rowCount: owned.employee ? 1 : 0 };
      if (/branch_ok/.test(sql)) return { rows: [{ branch_ok: owned.branch ? 1 : null, product_ok: owned.product ? 1 : null }], rowCount: 1 };
      if (/FROM branches WHERE/.test(sql)) return { rows: owned.branch ? [{ code: '01' }] : [], rowCount: owned.branch ? 1 : 0 };
      if (/INSERT INTO doc_counters/.test(sql)) return { rows: [{ last_no: 7 }], rowCount: 1 };
      if (/SELECT gold_balance/.test(sql)) return { rows: [{ gold: '1.000', amount: '2.00' }], rowCount: 1 };
      return { rows: [], rowCount: 1 };
    }),
  };
}

describe('posting tenant isolation (Lane D)', () => {
  const svc = new PostingService();

  it('applyPartyDelta refuses a foreign party before any upsert', async () => {
    const c = fakeClient({ party: false });
    await expect(svc.applyPartyDelta(c as any, 'coA', 'partyB', '1', '0')).rejects.toThrow(/does not belong/);
    expect(c.queries.some((q) => /INSERT INTO party_balances/.test(q.sql))).toBe(false);
  });

  it('applyPartyDelta upsert conflict key + guard include company_id', async () => {
    const c = fakeClient({ party: true });
    await svc.applyPartyDelta(c as any, 'coA', 'partyA', '1', '0');
    const up = c.queries.find((q) => /INSERT INTO party_balances/.test(q.sql))!;
    expect(up.sql).toMatch(/ON CONFLICT \(company_id, party_id\)/);
    expect(up.sql).toMatch(/WHERE party_balances\.company_id = EXCLUDED\.company_id/);
  });

  it('partyBalanceForUpdate refuses foreign party; own read is company-scoped', async () => {
    await expect(svc.partyBalanceForUpdate(fakeClient({ party: false }) as any, 'coA', 'partyB')).rejects.toThrow(/does not belong/);
    const c = fakeClient({ party: true });
    await svc.partyBalanceForUpdate(c as any, 'coA', 'partyA');
    expect(c.queries.find((q) => /SELECT gold_balance/.test(q.sql))!.sql).toMatch(/company_id = \$2/);
  });

  it('applyStockDelta refuses foreign branch/product; conflict key includes company_id', async () => {
    await expect(svc.applyStockDelta(fakeClient({ branch: false, product: true }) as any, 'coA', 'brB', 'prA', '1', '1')).rejects.toThrow(/Branch does not belong/);
    await expect(svc.applyStockDelta(fakeClient({ branch: true, product: false }) as any, 'coA', 'brA', 'prB', '1', '1')).rejects.toThrow(/Product does not belong/);
    const c = fakeClient({ branch: true, product: true });
    await svc.applyStockDelta(c as any, 'coA', 'brA', 'prA', '1', '1');
    const up = c.queries.find((q) => /INSERT INTO branch_stock/.test(q.sql))!;
    expect(up.sql).toMatch(/ON CONFLICT \(company_id, branch_id, product_id\)/);
    expect(up.sql).toMatch(/WHERE branch_stock\.company_id = EXCLUDED\.company_id/);
  });

  it('karigar delta refuses foreign employee/party', async () => {
    await expect(svc.applyKarigarDelta(fakeClient({ employee: false }) as any, { companyId: 'coA', employeeId: 'eB', dGold: '1' })).rejects.toThrow(/Employee does not belong/);
    await expect(svc.applyKarigarDelta(fakeClient({ party: false }) as any, { companyId: 'coA', partyId: 'pB', dGold: '1' })).rejects.toThrow(/Party does not belong/);
  });

  it('numbering refuses a foreign branch and uses the stored branch code', async () => {
    const numbering = new NumberingService();
    await expect(
      numbering.allocate(fakeClient({ branch: false }) as any, { companyId: 'coA', branchId: 'brB', branchCode: '99', docType: 'GC', year: 2026 }),
    ).rejects.toThrow(/Branch does not belong/);
    const out = await numbering.allocate(fakeClient({ branch: true }) as any, { companyId: 'coA', branchId: 'brA', branchCode: '99', docType: 'GC', year: 2026 });
    expect(out.branchSerialNo).toBe('GC-01-2026-000007');
  });
});
