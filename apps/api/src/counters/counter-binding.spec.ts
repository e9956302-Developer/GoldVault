import { CountersService } from './counters.service';
import { mayUseAnyCounter } from './counter-binding';

/**
 * Counter-bound employee (owner plan, 24 Dec 2026; migration 0077):
 * exactly one assigned counter; reassignment by a counters.manage
 * holder replaces it, is audited old -> new, and is refused while
 * an open session must close first. A plain employee closes only
 * their own counter's session; a Manager any counter in the branch.
 */
function user(over: any = {}): any {
  return {
    employeeId: 'mgr-1', companyId: 'co-1', branchId: 'br-1',
    sessionId: 's1', deviceId: null, isPlatform: false, roles: ['Manager'],
    rights: ['counters.view', 'counters.manage'], revokedRights: [],
    modules: [], pages: [], totpPending: false, ...over,
  };
}

function fakeDb(opts: { current?: string | null; openSession?: boolean; sessionCounter?: string } = {}) {
  const calls: { sql: string; params: any[] }[] = [];
  const run = async (sql: string, params: any[] = []) => {
    const s = sql.replace(/\s+/g, ' ');
    calls.push({ sql: s, params });
    if (/AS name FROM .*deleted_at IS NOT NULL/.test(s)) return { rows: [], rowCount: 0 };
    if (/SELECT id, branch_id FROM cash_counters WHERE id/.test(s)) {
      return { rows: [{ id: params[0], branch_id: 'br-1' }], rowCount: 1 };
    }
    if (/FROM employees e WHERE e\.id/.test(s)) {
      return { rows: [{ id: params[0], branch_id: 'br-1' }], rowCount: 1 };
    }
    if (/FROM employee_counters ec JOIN cash_counters c ON c\.id = ec\.counter_id AND c\.company_id = \$2/.test(s)) {
      return opts.current
        ? { rows: [{ counter_id: opts.current, counter_name: 'Counter A' }], rowCount: 1 }
        : { rows: [], rowCount: 0 };
    }
    if (/FROM counter_sessions s JOIN cash_counters/.test(s)) {
      return opts.openSession
        ? { rows: [{ id: 'ses-1', counter_name: 'Counter A' }], rowCount: 1 }
        : { rows: [], rowCount: 0 };
    }
    if (/SELECT \* FROM counter_sessions WHERE id/.test(s)) {
      return {
        rows: [{
          id: params[0], counter_id: opts.sessionCounter ?? 'ctr-b', branch_id: 'br-1',
          opened_by: 'emp-b', opening_gold: '0', opening_cash: '0',
          closed_at: null, verified_at: null,
        }],
        rowCount: 1,
      };
    }
    if (/SELECT 1 FROM employee_counters WHERE employee_id/.test(s)) {
      const mine = params[0] === 'emp-b' && params[1] === 'ctr-b';
      return { rows: mine ? [{}] : [], rowCount: mine ? 1 : 0 };
    }
    if (/SUM\(gold_delta\)/.test(s)) return { rows: [{ g: '0', a: '0' }], rowCount: 1 };
    if (/AS d_gold/.test(s)) return { rows: [{ d_gold: '0', d_cash: '0' }], rowCount: 1 };
    if (/counter_name.*FROM cash_counters cc/.test(s)) {
      return { rows: [{ counter_name: 'Counter B', branch_name: 'Main' }], rowCount: 1 };
    }
    if (/FROM employee_counters ec JOIN cash_counters c ON c\.id = ec\.counter_id AND c\.company_id = \$1/.test(s)) {
      return { rows: [{ counter_id: 'ctr-b', branch_id: 'br-1', name: 'Counter B' }], rowCount: 1 };
    }
    if (/SELECT id FROM counter_sessions WHERE counter_id/.test(s)) {
      return { rows: [{ id: 'ses-b' }], rowCount: 1 };
    }
    return { rows: [], rowCount: 1 };
  };
  return { calls, withTenant: jest.fn(async (_c: string, fn: any) => fn({ query: run })) };
}

function service(db: any, audit = { log: jest.fn(async () => undefined), logDiff: jest.fn() }) {
  return {
    svc: new CountersService(db as any, audit as any,
      { notify: jest.fn(async () => []), emit: jest.fn() } as any),
    audit,
  };
}

describe('counter-bound employee (0077)', () => {
  it('mayUseAnyCounter: Manager yes, plain employee no, revoked manage no, Owner no', () => {
    expect(mayUseAnyCounter(user())).toBe(true);
    expect(mayUseAnyCounter(user({ roles: ['Cashier'], rights: ['counters.view'] }))).toBe(false);
    expect(mayUseAnyCounter(user({ revokedRights: ['counters.manage'] }))).toBe(false);
    expect(mayUseAnyCounter(user({ roles: ['Owner'], rights: ['*'] }))).toBe(false);
    expect(mayUseAnyCounter(user({ roles: ['Cashier'], rights: ['*'] }))).toBe(true);
  });

  it('reassignment replaces the one counter and audits old -> new', async () => {
    const db = fakeDb({ current: 'ctr-a' });
    const { svc, audit } = service(db);
    const res = await svc.assign(user(), 'ctr-b', 'emp-1');
    expect(res).toEqual({ ok: true, changed: true, counterId: 'ctr-b', previousCounterId: 'ctr-a' });
    expect(db.calls.some((c) => c.sql.startsWith('DELETE FROM employee_counters'))).toBe(true);
    const ins = db.calls.find((c) => c.sql.startsWith('INSERT INTO employee_counters'))!;
    expect(ins.params).toEqual(['emp-1', 'ctr-b', 'mgr-1']);
    expect(audit.log).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      action: 'assign_counter', fieldName: 'counter_id',
      oldValue: 'ctr-a', newValue: 'ctr-b', entityId: 'emp-1',
    }));
  });

  it('reassignment refused while an open session must close first', async () => {
    const db = fakeDb({ current: 'ctr-a', openSession: true });
    const { svc } = service(db);
    await expect(svc.assign(user(), 'ctr-b', 'emp-1'))
      .rejects.toThrow(/open session on Counter A.*close the session before reassigning/);
    expect(db.calls.some((c) => c.sql.startsWith('DELETE FROM employee_counters'))).toBe(false);
  });

  it('assigning the same counter is a no-change; first assignment has no previous', async () => {
    const same = service(fakeDb({ current: 'ctr-b' })).svc;
    await expect(same.assign(user(), 'ctr-b', 'emp-1'))
      .resolves.toEqual({ ok: true, changed: false, counterId: 'ctr-b', previousCounterId: 'ctr-b' });
    const first = service(fakeDb({ current: null })).svc;
    await expect(first.assign(user(), 'ctr-b', 'emp-1'))
      .resolves.toEqual({ ok: true, changed: true, counterId: 'ctr-b', previousCounterId: null });
  });

  it('plain employee cannot close another counter session; Manager can', async () => {
    const cashier = user({ employeeId: 'emp-a', roles: ['Cashier'], rights: ['counters.view'] });
    await expect(service(fakeDb()).svc.close(cashier, 'ses-b', { countedGold: '0', countedCash: '0' }))
      .rejects.toThrow(/assigned counter/);
    const owner = user({ employeeId: 'emp-b', roles: ['Cashier'], rights: ['counters.view'] });
    await expect(service(fakeDb()).svc.close(owner, 'ses-b', { countedGold: '0', countedCash: '0' }))
      .resolves.toMatchObject({ ok: true });
    await expect(service(fakeDb()).svc.close(user(), 'ses-b', { countedGold: '0', countedCash: '0' }))
      .resolves.toMatchObject({ ok: true });
  });

  it('Company Admin assigns from Staff (management) but still cannot operate', async () => {
    const owner = user({ employeeId: 'owner-1', roles: ['Owner'], rights: ['*'] });
    const db = fakeDb({ current: 'ctr-a' });
    const { svc } = service(db);
    await expect(svc.assign(owner, 'ctr-b', 'emp-1'))
      .resolves.toEqual({ ok: true, changed: true, counterId: 'ctr-b', previousCounterId: 'ctr-a' });
    await expect(svc.open(owner, 'ctr-b', { openingGold: '0', openingCash: '0' }))
      .rejects.toThrow(/do not run operations/);
    const opts = await svc.assignmentOptions(owner);
    expect(opts).toHaveProperty('counters');
    expect(opts).toHaveProperty('assignments');
    // All branches for Company Admin (no branch scope param).
    const counterCall = db.calls.find((c) => c.sql.includes('FROM cash_counters c LEFT JOIN counter_sessions'))!;
    expect(counterCall.params).toEqual(['co-1', null]);
  });

  it('myCounter returns the assigned counter, its open session and the verdict', async () => {
    const res = await service(fakeDb()).svc.myCounter(
      user({ employeeId: 'emp-b', roles: ['Cashier'], rights: ['counters.view'] }));
    expect(res).toEqual({
      counterId: 'ctr-b', counterName: 'Counter B', branchId: 'br-1',
      openSessionId: 'ses-b', mayUseAnyCounter: false,
    });
  });
});
