import { GoldRatesService } from './gold-rates.service';

/**
 * Tenant isolation (Lane C1): RLS is ENABLEd, not FORCEd, and the app
 * connects as table owner, so only explicit company_id predicates isolate
 * tenants (see company-admin/staff-company-scope.spec.ts). A company admin
 * may name another branch, so reads/writes must prove that branch belongs
 * to the caller company — branch_id alone is not a tenant boundary.
 */

const owner: any = {
  employeeId: 'owner-1', companyId: 'co-1', branchId: 'br-1',
  sessionId: 's1', deviceId: null, isPlatform: false, roles: ['Owner'],
  rights: ['*'], modules: [], pages: [], totpPending: false,
};

function fakeDb(handler: (sql: string, params: any[]) => any[] = () => []) {
  const calls: { sql: string; params: any[] }[] = [];
  const run = async (sql: string, params: any[] = []) => {
    const flat = sql.replace(/\s+/g, ' ');
    calls.push({ sql: flat, params });
    const rows = handler(flat, params);
    return { rows, rowCount: rows.length };
  };
  return {
    calls,
    withTenant: jest.fn(async (_companyId: string, fn: any) => fn({ query: run })),
  };
}

function service(db: any) {
  return new GoldRatesService(
    db as any,
    { log: jest.fn(), logDiff: jest.fn() } as any,
    { notify: jest.fn(async () => []), emit: jest.fn() } as any,
  );
}

describe('gold-rates tenant isolation', () => {
  it('current rate is scoped to the caller company and its branches', async () => {
    const db = fakeDb();
    const res = await service(db).current(owner, 'foreign-branch');
    expect(res).toBeNull();
    expect(db.calls[0].sql).toContain('r.company_id = $3');
    expect(db.calls[0].sql).toContain('b.company_id = r.company_id');
    expect(db.calls[0].sql).toContain('e.company_id = r.company_id');
    expect(db.calls[0].params[0]).toBe('foreign-branch');
    expect(db.calls[0].params).toContain('co-1');
  });

  it('history is scoped to the caller company and its branches', async () => {
    const db = fakeDb();
    await service(db).history(owner, { branchId: 'foreign-branch' });
    expect(db.calls[0].sql).toContain('r.branch_id = $1 AND r.company_id = $2');
    expect(db.calls[0].sql).toContain('b.company_id = r.company_id');
    expect(db.calls[0].params).toEqual(['foreign-branch', 'co-1', null, null, 100]);
  });

  it('setRate refuses a branch from another company', async () => {
    const db = fakeDb(); // branch lookup finds nothing in co-1
    await expect(service(db).setRate(owner, { branchId: 'foreign-branch', rate: '25000' }))
      .rejects.toThrow('Branch not found');
    expect(db.calls[0].sql).toContain('FROM branches WHERE id = $1 AND company_id = $2');
    expect(db.calls[0].params).toEqual(['foreign-branch', 'co-1']);
    expect(db.calls.some((c) => c.sql.includes('INSERT INTO branch_gold_rates'))).toBe(false);
  });

  it('setRate stamps the caller company on the inserted entry', async () => {
    const db = fakeDb((sql) => {
      if (sql.includes('FROM branches')) return [{ id: 'br-1', name: 'Main' }];
      if (sql.includes('INSERT INTO branch_gold_rates')) {
        return [{ id: 'r1', rate: '25000', effective_at: 'now', source: 'manual', created_at: 'now' }];
      }
      return [];
    });
    await service(db).setRate(owner, { rate: '25000' });
    const insert = db.calls.find((c) => c.sql.includes('INSERT INTO branch_gold_rates'))!;
    expect(insert.params[0]).toBe('co-1');
    expect(insert.params[1]).toBe('br-1');
  });
});

describe('gold-rates current: own-branch operational prefill (16 Dec 2026)', () => {
  // Branch staff with a transaction right but NO gold_rate.view.
  const staff: any = {
    employeeId: 'emp-1', companyId: 'co-1', branchId: 'br-1', homeBranchId: 'br-1',
    assignedBranches: [{ id: 'br-1', code: '01', name: 'Main', isPrimary: true }],
    sessionId: 's1', deviceId: null, isPlatform: false, roles: ['Cashier'],
    rights: ['gold_cast.create'], modules: [], pages: [], totpPending: false,
  };
  const rateDb = () => fakeDb(() => [{ id: 'r1', rate: '8500' }]);

  it('branch staff read their own branch current rate without gold_rate.view', async () => {
    await expect(service(rateDb()).current(staff)).resolves.toMatchObject({ rate: '8500' });
    await expect(service(rateDb()).current(staff, 'br-1')).resolves.toMatchObject({ rate: '8500' });
  });

  it('another branch still requires gold_rate.view, and is refused for branch staff even with it', async () => {
    await expect(service(rateDb()).current(staff, 'br-2'))
      .rejects.toThrow('Missing right: gold_rate.view');
    const staffWithView = { ...staff, rights: ['gold_cast.create', 'gold_rate.view'] };
    await expect(service(rateDb()).current(staffWithView, 'br-2'))
      .rejects.toThrow('not your branch');
  });

  it('a point-in-time read and history still require gold_rate.view', async () => {
    await expect(service(rateDb()).current(staff, undefined, '2026-12-01'))
      .rejects.toThrow('Missing right: gold_rate.view');
    await expect(service(rateDb()).current(staff, 'br-1', '2026-12-01'))
      .rejects.toThrow('Missing right: gold_rate.view');
    await expect(service(rateDb()).history(staff, {}))
      .rejects.toThrow('Missing right: gold_rate.view');
  });

  it('management accounts keep requiring gold_rate.view (Owner * passes)', async () => {
    const manager: any = {
      ...staff, roles: ['Manager'], rights: ['company_admin.manage'],
    };
    await expect(service(rateDb()).current(manager)).rejects.toThrow('Missing right: gold_rate.view');
    await expect(service(rateDb()).current(manager, 'br-2')).rejects.toThrow('Missing right: gold_rate.view');
    // Owner naming another branch: '*' is a management right, passes.
    await expect(service(rateDb()).current(owner, 'br-2')).resolves.toMatchObject({ rate: '8500' });
  });
});
