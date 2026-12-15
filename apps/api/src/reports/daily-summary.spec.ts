import { ReportsService } from './reports.service';

/**
 * Regression (15 Dec 2026): live Daily Summary 500'd on every load.
 * Jewellery Order / Old Gold Purchase / Ready-made Sales tables have
 * posted_amount_delta but no posted_gold_delta column; daily() summed
 * posted_gold_delta for every delta family, so Postgres raised
 * "column posted_gold_delta does not exist" even for an empty company.
 */

const user: any = {
  employeeId: 'emp-1', companyId: 'co-1', branchId: 'br-1',
  sessionId: 's1', deviceId: null, isPlatform: false, roles: ['Owner'],
  rights: ['*'], modules: ['reports'], pages: [], totpPending: false,
};

function fakeDb(rowFor: (table: string) => any) {
  const calls: { sql: string; params: any[] }[] = [];
  return {
    calls,
    withTenant: jest.fn(async (_companyId: string, fn: any) => fn({
      query: async (sql: string, params: any[] = []) => {
        const flat = sql.replace(/\s+/g, ' ');
        calls.push({ sql: flat, params });
        const table = /FROM (\w+)/.exec(flat)?.[1] ?? '';
        return { rows: [rowFor(table)], rowCount: 1 };
      },
    })),
  };
}

describe('daily summary', () => {
  it('empty company / no documents: families empty, no missing-column SQL', async () => {
    const db = fakeDb(() => ({ n: '0', amount_delta: null, gold_delta: null }));
    const out = await new ReportsService(db as any).daily(user, 'br-1', '2026-12-15');
    expect(out).toEqual({ branchId: 'br-1', date: '2026-12-15', families: [] });
    expect(db.calls).toHaveLength(9);
    for (const call of db.calls) {
      expect(call.sql).toContain('company_id = $3');
      expect(call.params).toEqual(['br-1', '2026-12-15', 'co-1']);
    }
    // Cash-only families must not reference the absent column.
    for (const table of ['jewellery_order_documents', 'old_gold_purchase_documents', 'sales_documents']) {
      const call = db.calls.find((c) => c.sql.includes(`FROM ${table}`))!;
      expect(call.sql).not.toContain('SUM(posted_gold_delta)');
      expect(call.sql).toContain('0 AS gold_delta');
      expect(call.sql).toContain('SUM(posted_amount_delta)');
    }
    // Gold-posting families still sum their real column.
    for (const table of ['gold_cash_documents', 'gold_cast_documents', 'gold_cast_jewellery_documents', 'jewellery_receive_documents']) {
      const call = db.calls.find((c) => c.sql.includes(`FROM ${table}`))!;
      expect(call.sql).toContain('SUM(posted_gold_delta)');
    }
  });

  it('null deltas from aggregates normalise to 0, counts kept', async () => {
    const db = fakeDb((table) => table === 'sales_documents'
      ? { n: '2', amount_delta: null, gold_delta: null }
      : { n: '0', amount_delta: null, gold_delta: null });
    const out = await new ReportsService(db as any).daily(user, 'br-1', '2026-12-15');
    expect(out.families).toEqual([
      { family: 'Ready-made Sales', n: '2', amount_delta: 0, gold_delta: 0 },
    ]);
  });

  it('missing branch / invalid date are 400s, not 500s', async () => {
    const svc = new ReportsService(fakeDb(() => ({ n: 0 })) as any);
    await expect(svc.daily(user, '', '2026-12-15')).rejects.toThrow('Choose a branch first.');
    await expect(svc.daily(user, 'br-1', '')).rejects.toThrow('Choose a valid date.');
    await expect(svc.daily(user, 'br-1', '2026-02-30')).rejects.toThrow('Choose a valid date.');
    await expect(svc.daily(user, undefined as any, undefined as any)).rejects.toThrow('Choose a branch first.');
  });
});
