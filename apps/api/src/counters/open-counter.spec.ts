import { CountersService } from './counters.service';

/** Open Counter link bug (owner, 16 Dec 2026): Waqar/Manager held
 *  counters.view+manage but was assigned to no counter, so i_may_open
 *  was false everywhere and the link never showed — although manage
 *  already let him assign himself and then open. counters.manage
 *  (revoke-aware) now counts as may-open, matching the open API. */

function user(over: any = {}): any {
  return {
    employeeId: 'emp-1', companyId: 'co-1', branchId: 'br-1',
    sessionId: 's1', deviceId: null, isPlatform: false, roles: ['Manager'],
    rights: ['counters.view', 'counters.manage'], revokedRights: [],
    modules: [], pages: [], totpPending: false, ...over,
  };
}

function fakeDb(assigned: boolean) {
  const calls: { sql: string; params: any[] }[] = [];
  const run = async (sql: string, params: any[] = []) => {
    const flat = sql.replace(/\s+/g, ' ');
    if (flat.includes('AS name FROM') && flat.includes('deleted_at IS NOT NULL')) return { rows: [], rowCount: 0 };
    if (flat.includes('AS ref_id FROM')) return { rows: [], rowCount: 0 };
    calls.push({ sql: flat, params });
    if (flat.includes('AS i_may_open')) return { rows: [], rowCount: 0 };
    if (flat.includes('counter_name')) {
      // Access row exists only when assigned OR may-open-any flag set.
      const ok = assigned || params[2] === true;
      return { rows: ok ? [{ branch_id: 'br-1', counter_name: 'Main', branch_name: 'Main Branch' }] : [], rowCount: ok ? 1 : 0 };
    }
    if (flat.startsWith('INSERT INTO counter_sessions')) return { rows: [{ id: 'ses-1' }], rowCount: 1 };
    return { rows: [], rowCount: 0 };
  };
  return { calls, withTenant: jest.fn(async (_c: string, fn: any) => fn({ query: run })) };
}

function service(db: any) {
  return new CountersService(db as any,
    { log: jest.fn(), logDiff: jest.fn() } as any,
    { notify: jest.fn(async () => []), emit: jest.fn() } as any);
}

describe('open counter access', () => {
  it('Manager with counters.manage, assigned to no counter, may open (link shows)', async () => {
    const db = fakeDb(false);
    await service(db).list(user(), false, true);
    expect(db.calls[0].params[3]).toBe(true); // i_may_open flag
    const res = await service(fakeDb(false)).open(user(), 'ctr-1', { openingGold: '0', openingCash: '0' });
    expect(res.sessionId).toBe('ses-1');
  });

  it('assigned employee with counters.view may open', async () => {
    const res = await service(fakeDb(true)).open(
      user({ roles: ['Cashier'], rights: ['counters.view'] }), 'ctr-1', { openingGold: '0', openingCash: '0' });
    expect(res.sessionId).toBe('ses-1');
  });

  it('unassigned employee without counters.manage may not open', async () => {
    await expect(service(fakeDb(false)).open(
      user({ roles: ['Cashier'], rights: ['counters.view'] }), 'ctr-1', { openingGold: '0', openingCash: '0' }))
      .rejects.toThrow('not assigned');
  });

  it('revoked counters.manage does not count', async () => {
    const db = fakeDb(false);
    await service(db).list(user({ revokedRights: ['counters.manage'] }), false, true);
    expect(db.calls[0].params[3]).toBe(false);
    await expect(service(fakeDb(false)).open(
      user({ revokedRights: ['counters.manage'] }), 'ctr-1', { openingGold: '0', openingCash: '0' }))
      .rejects.toThrow('not assigned');
  });

  it('Owner (Company Admin) account may not open counters', async () => {
    await expect(service(fakeDb(true)).open(
      user({ roles: ['Owner'], rights: ['*'] }), 'ctr-1', { openingGold: '0', openingCash: '0' }))
      .rejects.toThrow('do not run operations');
  });
});
