import { ReportsService } from './reports.service';

/**
 * Tenant-isolation sweep (Lane C3): RLS is ENABLEd, not FORCEd, and the app
 * connects as table owner, so every report query filters explicitly on the
 * caller's company_id — heads, joined masters and subqueries alike. These
 * tests run every report and pin the gate on every single query issued.
 */

const user: any = {
  employeeId: 'emp-1', companyId: 'co-1', branchId: 'br-1',
  sessionId: 's1', deviceId: null, isPlatform: false, roles: ['Owner'],
  rights: ['*'], modules: ['reports'], pages: [], totpPending: false,
};

function fakeDb() {
  const calls: { sql: string; params: any[] }[] = [];
  return {
    calls,
    withTenant: jest.fn(async (_companyId: string, fn: any) => fn({
      query: async (sql: string, params: any[] = []) => {
        const flat = sql.replace(/\s+/g, ' ');
        calls.push({ sql: flat, params });
        // partyLedger needs its party row; aggregates need one numeric row.
        if (flat.includes('FROM parties WHERE')) return { rows: [{ id: 'party-1', name: 'Party' }], rowCount: 1 };
        if (flat.includes('SUM(') || flat.includes('COUNT(*)')) return { rows: [{ n: 0, g: '0', a: '0' }], rowCount: 1 };
        return { rows: [], rowCount: 0 };
      },
    })),
  };
}

function expectAllScoped(db: any, minCalls: number) {
  expect(db.calls.length).toBeGreaterThanOrEqual(minCalls);
  for (const call of db.calls) {
    expect(call.sql).toContain('company_id');
    expect(call.params).toContain('co-1');
  }
}

describe('reports tenant isolation — every query company-scoped', () => {
  it('partyBalances', async () => {
    const db = fakeDb();
    await new ReportsService(db as any).partyBalances(user, 'customer');
    expectAllScoped(db, 1);
    expect(db.calls[0].sql).toContain('p.company_id = $2');
    expect(db.calls[0].sql).toContain('b.company_id = $2');
  });

  it('partyLedger (party gate, balance, opening/closing sums, entries)', async () => {
    const db = fakeDb();
    await new ReportsService(db as any).partyLedger(user, 'party-1', '2026-12-01', '2026-12-14');
    expectAllScoped(db, 5);
  });

  it('partyLedger for another company\'s party is not found', async () => {
    const db = fakeDb();
    db.withTenant = jest.fn(async (_c: string, fn: any) => fn({
      query: async (sql: string, params: any[] = []) => {
        db.calls.push({ sql: sql.replace(/\s+/g, ' '), params });
        return { rows: [], rowCount: 0 }; // company gate: foreign party = no row
      },
    }));
    await expect(new ReportsService(db as any).partyLedger(user, 'foreign-party', '2026-12-01', '2026-12-14'))
      .rejects.toThrow('Party not found');
    expect(db.calls).toHaveLength(1);
    expect(db.calls[0].params).toEqual(['foreign-party', 'co-1']);
  });

  it('partyBalances counter breakdown + counter filter (Lane D)', async () => {
    const db = fakeDb();
    await new ReportsService(db as any).partyBalances(user, undefined, 'ctr-1');
    expectAllScoped(db, 1);
    expect(db.calls[0].sql).toContain('party_counter_balances');
    expect(db.calls[0].sql).toContain('AS counters');
    expect(db.calls[0].sql).toContain('counter_gold_balance');
    expect(db.calls[0].params).toEqual([null, 'co-1', 'ctr-1']);
  });

  it('report counters list is company-scoped (Lane D)', async () => {
    const db = fakeDb();
    await new ReportsService(db as any).counters(user, 'br-1');
    expectAllScoped(db, 1);
    expect(db.calls[0].sql).toContain('c.company_id = $1');
    expect(db.calls[0].params).toEqual(['co-1', 'br-1']);
  });

  it('stock counter filter keeps branch totals + breakdown (Lane D)', async () => {
    const db = fakeDb();
    const res = await new ReportsService(db as any).stock(user, 'br-1', 'ctr-1');
    expectAllScoped(db, 2);
    expect(db.calls[0].sql).toContain('counter_stock');
    expect(db.calls[0].sql).toContain('branch_qty');
    expect(db.calls[0].params).toEqual(['br-1', 'co-1', 'ctr-1']);
    expect(res.counterId).toBe('ctr-1');
  });

  it('stock + in-transit', async () => {
    const db = fakeDb();
    await new ReportsService(db as any).stock(user, 'br-1');
    expectAllScoped(db, 2);
  });

  it('cashInHand', async () => {
    const db = fakeDb();
    await new ReportsService(db as any).cashInHand(user, 'br-1');
    expectAllScoped(db, 1);
    expect(db.calls[0].sql).toContain('m.company_id = $2');
    expect(db.calls[0].sql).toContain('c.company_id = $2');
  });

  it('daily (all nine document families)', async () => {
    const db = fakeDb();
    await new ReportsService(db as any).daily(user, 'br-1', '2026-12-14');
    expectAllScoped(db, 9);
    expect(db.calls).toHaveLength(9);
  });

  it('oldGoldRegister + salesRegister', async () => {
    const db = fakeDb();
    const svc = new ReportsService(db as any);
    await svc.oldGoldRegister(user, '2026-12-01', '2026-12-14');
    await svc.salesRegister(user, '2026-12-01', '2026-12-14');
    expectAllScoped(db, 2);
  });

  it('transferReport (both branch joins gated)', async () => {
    const db = fakeDb();
    await new ReportsService(db as any).transferReport(user);
    expectAllScoped(db, 1);
    expect(db.calls[0].sql).toContain('fb.company_id = $1');
    expect(db.calls[0].sql).toContain('tb.company_id = $1');
  });

  it('meltingReport (head, refiner and receipt subqueries gated)', async () => {
    const db = fakeDb();
    await new ReportsService(db as any).meltingReport(user);
    expectAllScoped(db, 1);
    expect(db.calls[0].sql).toContain('r.company_id = $1');
    expect(db.calls[0].sql).toContain('d2.company_id = $1');
    expect(db.calls[0].sql).toContain('p.company_id = $1');
  });

  it('repairStatus + expenseReport (detail and summary)', async () => {
    const db = fakeDb();
    const svc = new ReportsService(db as any);
    await svc.repairStatus(user, 'br-1');
    await svc.expenseReport(user, '2026-12-01', '2026-12-14');
    expectAllScoped(db, 3);
    for (const call of db.calls.slice(1)) expect(call.sql).toContain('t.company_id = $3');
  });
});
