import { ReportsService } from '../reports/reports.service';
import { ProductsService } from '../products/products.service';
import { OpeningsService } from '../openings/openings.service';
import { AuthService } from '../auth/auth.service';
import { mayChooseAnyCounter, mayUseAnyCounter } from './counter-binding';

/**
 * Hide counter options (owner plan): a plain bound employee works
 * on their assigned counter automatically — counter choice remains
 * only for transfer destination/approval and for Manager/Owner/
 * SaaS reports + admin assignment. API side: reports
 * partyBalances/stock/counters and products inventory refuse
 * another counter for a plain employee and force their own when
 * none is named; opening lines naming another counter are refused
 * plain; /auth/me carries assignedCounter + the choice verdicts.
 */
const OWN = 'ctr-a';
const OTHER = 'ctr-b';

function user(over: any = {}): any {
  return {
    employeeId: 'emp-a', companyId: 'co-1', branchId: 'br-1',
    sessionId: 's1', deviceId: null, isPlatform: false, roles: ['Cashier'],
    rights: ['products.view', 'opening_balances.add', 'opening_balances.post',
      'opening_stock.add', 'reports.view'],
    revokedRights: [], modules: [], pages: [], totpPending: false, ...over,
  };
}
const plain = () => user();
const manager = () => user({
  employeeId: 'mgr-1', roles: ['Manager'],
  rights: ['counters.manage', 'products.view', 'opening_balances.add',
    'opening_balances.post', 'opening_stock.add'],
});
const owner = () => user({ employeeId: 'owner-1', roles: ['Owner'], rights: ['*'] });
const saas = () => user({ employeeId: 'saas-1', roles: ['SaaS Admin'], rights: ['*'], isPlatform: true });

/** Assigned-counter lookup shared by every service fake below. */
function assignedRow(flat: string, bound: boolean) {
  if (flat.includes('FROM employee_counters ec') && flat.includes('AS counter_id')) {
    return bound
      ? { rows: [{ counter_id: OWN, branch_id: 'br-1', name: 'Counter A' }], rowCount: 1 }
      : { rows: [], rowCount: 0 };
  }
  return null;
}

function reportsDb(bound = true) {
  const calls: { sql: string; params: any[] }[] = [];
  const db = {
    calls,
    withTenant: jest.fn(async (_c: string, fn: any) => fn({
      query: async (sql: string, params: any[] = []) => {
        const flat = sql.replace(/\s+/g, ' ');
        calls.push({ sql: flat, params });
        const assigned = assignedRow(flat, bound);
        if (assigned) return assigned;
        if (flat.includes('AS counters')) return { rows: [{ id: 'p1' }], rowCount: 1 };
        if (flat.includes('FROM cash_counters c') && flat.includes('branch_name')) {
          return {
            rows: [
              { id: OWN, branch_id: 'br-1', name: 'Counter A', branch_name: 'Main' },
              { id: OTHER, branch_id: 'br-1', name: 'Counter B', branch_name: 'Main' },
            ], rowCount: 2,
          };
        }
        if (flat.includes('FROM branch_stock s')) return { rows: [{ product_id: 'pr1' }], rowCount: 1 };
        return { rows: [], rowCount: 0 };
      },
    })),
  };
  return db;
}

describe('counter choice verdicts', () => {
  it('plain no, Manager/Owner/SaaS yes; Owner still may not operate', () => {
    expect(mayChooseAnyCounter(plain())).toBe(false);
    expect(mayChooseAnyCounter(manager())).toBe(true);
    expect(mayChooseAnyCounter(owner())).toBe(true);
    expect(mayChooseAnyCounter(saas())).toBe(true);
    expect(mayUseAnyCounter(owner())).toBe(false);
    expect(mayChooseAnyCounter(user({
      roles: ['Manager'], rights: ['counters.manage'], revokedRights: ['counters.manage'],
    }))).toBe(false);
  });
});

describe('reports counter choice', () => {
  it('partyBalances: plain forced own, other refused; Manager/Owner keep choice', async () => {
    const db = reportsDb();
    await new ReportsService(db as any).partyBalances(plain());
    const main = db.calls.find((c) => c.sql.includes('AS counters'))!;
    expect(main.params).toEqual([null, 'co-1', OWN]);

    const db2 = reportsDb();
    await expect(new ReportsService(db2 as any).partyBalances(plain(), undefined, OTHER))
      .rejects.toThrow(/assigned counter/);
    expect(db2.calls.some((c) => c.sql.includes('AS counters'))).toBe(false);

    for (const chooser of [manager(), owner(), saas()]) {
      const d = reportsDb();
      await new ReportsService(d as any).partyBalances(chooser, undefined, OTHER);
      expect(d.calls.find((c) => c.sql.includes('AS counters'))!.params)
        .toEqual([null, 'co-1', OTHER]);
    }
    const dNone = reportsDb();
    await new ReportsService(dNone as any).partyBalances(owner());
    expect(dNone.calls.find((c) => c.sql.includes('AS counters'))!.params)
      .toEqual([null, 'co-1', null]);
  });

  it('counters list: plain sees only their own, unbound plain none, choosers all', async () => {
    await expect(new ReportsService(reportsDb() as any).counters(plain(), 'br-1'))
      .resolves.toEqual([{ id: OWN, branch_id: 'br-1', name: 'Counter A', branch_name: 'Main' }]);
    await expect(new ReportsService(reportsDb(false) as any).counters(plain(), 'br-1'))
      .resolves.toEqual([]);
    for (const chooser of [manager(), owner()]) {
      const rows = await new ReportsService(reportsDb() as any).counters(chooser, 'br-1');
      expect(rows.map((r: any) => r.id)).toEqual([OWN, OTHER]);
    }
  });

  it('stock: plain forced to own counter and its branch, other refused; Manager keeps', async () => {
    const db = reportsDb();
    const res = await new ReportsService(db as any).stock(plain(), 'br-9');
    expect(res.branchId).toBe('br-1');
    expect(res.counterId).toBe(OWN);
    expect(db.calls.find((c) => c.sql.includes('FROM branch_stock s'))!.params)
      .toEqual(['br-1', 'co-1', OWN]);

    await expect(new ReportsService(reportsDb() as any).stock(plain(), 'br-1', OTHER))
      .rejects.toThrow(/assigned counter/);

    const dbMgr = reportsDb();
    const mgrRes = await new ReportsService(dbMgr as any).stock(manager(), 'br-9', OTHER);
    expect(mgrRes).toMatchObject({ branchId: 'br-9', counterId: OTHER });
  });
});

describe('products inventory counter filter', () => {
  function productsDb() {
    const calls: { sql: string; params: any[] }[] = [];
    return {
      calls,
      withTenant: jest.fn(async (_c: string, fn: any) => fn({
        query: async (sql: string, params: any[] = []) => {
          const flat = sql.replace(/\s+/g, ' ');
          calls.push({ sql: flat, params });
          const assigned = assignedRow(flat, true);
          if (assigned) return assigned;
          if (flat.includes('FROM counter_stock cs')) {
            return { rows: [{ product_id: 'pr1', counter_id: params[2] }], rowCount: 1 };
          }
          if (flat.includes('SUM(bs.qty)')) return { rows: [{ qty: '0', weight: '0' }], rowCount: 1 };
          return { rows: [], rowCount: 0 };
        },
      })),
    };
  }

  it('plain forced own and other refused; Owner keeps choice', async () => {
    const db = productsDb();
    const svc = new ProductsService(db as any, { log: jest.fn() } as any);
    const res = await svc.inventory(plain(), {});
    expect(res.counterId).toBe(OWN);
    expect(db.calls.find((c) => c.sql.includes('FROM counter_stock cs'))!.params[2]).toBe(OWN);

    await expect(svc.inventory(plain(), { counterId: OTHER }))
      .rejects.toThrow(/assigned counter/);

    const dbOwner = productsDb();
    const ownerSvc = new ProductsService(dbOwner as any, { log: jest.fn() } as any);
    const ownerRes = await ownerSvc.inventory(owner(), { branchId: 'br-1', counterId: OTHER });
    expect(ownerRes.counterId).toBe(OTHER);
  });
});

describe('openings line counter', () => {
  function openingsDb() {
    const calls: { sql: string; params: any[] }[] = [];
    const client = {
      query: async (sql: string, params: any[] = []) => {
        const flat = sql.replace(/\s+/g, ' ');
        calls.push({ sql: flat, params });
        const assigned = assignedRow(flat, true);
        if (assigned) return assigned;
        if (flat.includes('AS name FROM') && flat.includes('deleted_at IS NOT NULL')) {
          return { rows: [], rowCount: 0 };
        }
        if (flat.includes('FROM branches WHERE id')) {
          return { rows: [{ id: 'br-1', code: '01', is_opened: false }], rowCount: 1 };
        }
        if (/FROM (parties|products) WHERE company_id/.test(flat)) {
          return { rows: (params[1] as string[]).map((id) => ({ id })), rowCount: 1 };
        }
        if (flat.includes('SELECT id FROM cash_counters')) {
          return { rows: (params[2] as string[]).map((id) => ({ id })), rowCount: 1 };
        }
        if (flat.startsWith('INSERT INTO opening_')) return { rows: [{ id: 'doc1' }], rowCount: 1 };
        if (flat.includes('FROM opening_balance_documents WHERE id') && flat.includes('FOR UPDATE')) {
          return {
            rows: [{ id: 'doc1', branch_id: 'br-1', status: 'draft', as_of_date: '2026-12-17' }],
            rowCount: 1,
          };
        }
        if (flat.includes('COUNT(*)::int AS n FROM opening_balance_lines')) {
          return { rows: [{ n: 1 }], rowCount: 1 };
        }
        if (flat.includes('SELECT l.party_id, l.gold')) {
          return { rows: [{ party_id: 'p1', gold: '1', amount: '0', counter_id: null }], rowCount: 1 };
        }
        if (flat.includes('AS has_ob')) return { rows: [{ has_ob: false, has_os: false }], rowCount: 1 };
        return { rows: [], rowCount: 1 };
      },
    };
    const db = { calls, withTenant: jest.fn(async (_c: string, fn: any) => fn(client)) };
    const posting = {
      applyPartyDelta: jest.fn(async () => undefined),
      applyStockDelta: jest.fn(async () => undefined),
    };
    const svc = new OpeningsService(
      db as any, { log: jest.fn(async () => undefined) } as any,
      { allocate: jest.fn(async () => ({ companyDocNo: 'OB-1', branchSerialNo: '1' })) } as any,
      posting as any,
    );
    return { svc, db, posting };
  }
  const bal = (counterId?: string) => ({
    branchId: 'br-1', asOfDate: '2026-12-17',
    lines: [{ partyId: 'p1', gold: '1', amount: '0', counterId }],
  });
  const stk = (counterId?: string) => ({
    branchId: 'br-1', asOfDate: '2026-12-17',
    lines: [{ productId: 'pr1', qty: '1', weight: '1', counterId }],
  });

  it('plain naming another counter refused on balance + stock create, nothing inserted', async () => {
    const { svc, db } = openingsDb();
    await expect(svc.createBalanceDoc(plain(), bal(OTHER))).rejects.toThrow(/assigned counter/);
    await expect(svc.createStockDoc(plain(), stk(OTHER))).rejects.toThrow(/assigned counter/);
    expect(db.calls.some((c) => c.sql.startsWith('INSERT INTO opening_'))).toBe(false);
  });

  it('plain naming own passes; Manager naming another passes', async () => {
    const { svc } = openingsDb();
    await expect(svc.createBalanceDoc(plain(), bal(OWN))).resolves.toMatchObject({ id: 'doc1' });
    await expect(svc.createBalanceDoc(manager(), bal(OTHER))).resolves.toMatchObject({ id: 'doc1' });
    await expect(svc.createStockDoc(manager(), stk(OTHER))).resolves.toMatchObject({ id: 'doc1' });
  });

  it('unnamed balance opening posts to plain own counter, Manager branch default', async () => {
    const a = openingsDb();
    await a.svc.postBalanceDoc(plain(), 'doc1');
    expect(a.posting.applyPartyDelta).toHaveBeenCalledWith(
      expect.anything(), 'co-1', 'p1', '1', '0',
      expect.objectContaining({ counterId: null, preferEmployeeCounter: true }),
    );
    const b = openingsDb();
    await b.svc.postBalanceDoc(manager(), 'doc1');
    expect(b.posting.applyPartyDelta).toHaveBeenCalledWith(
      expect.anything(), 'co-1', 'p1', '1', '0',
      expect.objectContaining({ counterId: null, preferEmployeeCounter: false }),
    );
  });
});

describe('auth/me assigned counter', () => {
  function authSvc(profileRow: any) {
    const calls: string[] = [];
    const db = {
      platformQuery: jest.fn(async (sql: string) => {
        calls.push(sql.replace(/\s+/g, ' '));
        return [profileRow];
      }),
    };
    return { svc: new AuthService(db as any, {} as any, { log: jest.fn() } as any), calls };
  }
  const row = (over: any = {}) => ({
    id: 'emp-a', full_name: 'Ali', login_email: 'ali@example.com', phone: null,
    designation: null, ui_mode: 'light', totp_enrolled: false,
    company_id: 'co-1', company_name: 'Co', company_code: 'CO',
    branch_id: 'br-1', branch_name: 'Main', branch_code: 'MB-001',
    assigned_counter_id: OWN, assigned_counter_name: 'Counter A',
    assigned_counter_branch_id: 'br-1', ...over,
  });

  it('plain carries assignedCounter {id,name,branchId} and no choice', async () => {
    const { svc, calls } = authSvc(row());
    const me: any = await svc.me(plain());
    expect(me.assignedCounter).toEqual({ id: OWN, name: 'Counter A', branchId: 'br-1' });
    expect(me.mayUseAnyCounter).toBe(false);
    expect(me.mayChooseAnyCounter).toBe(false);
    expect(calls[0]).toContain('employee_counters');
    expect(calls[0]).toContain('ac.company_id = e.company_id');
  });

  it('Owner assignedCounter null but may choose; Manager may use any', async () => {
    const { svc } = authSvc(row({
      assigned_counter_id: null, assigned_counter_name: null, assigned_counter_branch_id: null,
    }));
    const meOwner: any = await svc.me(owner());
    expect(meOwner.assignedCounter).toBeNull();
    expect(meOwner.mayUseAnyCounter).toBe(false);
    expect(meOwner.mayChooseAnyCounter).toBe(true);
    const meMgr: any = await svc.me(manager());
    expect(meMgr.mayUseAnyCounter).toBe(true);
    expect(meMgr.mayChooseAnyCounter).toBe(true);
  });
});
