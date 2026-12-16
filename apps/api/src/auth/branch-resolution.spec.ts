import { readFileSync } from 'fs';
import { join } from 'path';
import { AuthGuard } from './auth.guard';
import { NO_BRANCH_MESSAGE, WRONG_BRANCH_MESSAGE, resolveAccountBranch } from './branch-resolution';
import { GoldCastService } from '../goldcast/goldcast.service';
import { GoldCastJewelleryService } from '../goldcastjewellery/goldcastjewellery.service';
import { JewelleryOrderService } from '../jewelleryorder/jewelleryorder.service';
import { JewelleryReceiveService } from '../jewelleryreceive/jewelleryreceive.service';
import { OldGoldPurchaseService } from '../oldgoldpurchase/oldgoldpurchase.service';
import { GoldRatesService } from '../gold-rates/gold-rates.service';
import { CompanyAdminService } from '../company-admin/company-admin.service';

/**
 * Owner bug, 16 Dec 2026: Gold Cast (and siblings) refused a Manager
 * assigned Main Branch in Staff with "Your account is not linked to a
 * branch" because the services read only employees.branch_id (NULL) and
 * ignored employee_branches. Central resolution now: AuthGuard loads
 * assignedBranches + resolves branchId (live home, else primary
 * assigned, else first assigned); the five transaction services and
 * gold-rates resolve an optional requested branch through
 * resolveAccountBranch; migration 0066 backfills stored home branches.
 */

const MAIN = { id: 'br-main', name: 'Main Branch', code: 'MB-001', isPrimary: true };
const SECOND = { id: 'br-second', name: 'Second Branch', code: 'SB-002', isPrimary: false };

const RIGHTS = [
  'gold_cast.create', 'gold_cast_jewellery.create', 'jewellery_order.create',
  'jewellery_receive.create', 'old_gold_purchase.create',
  'gold_rate.view', 'gold_rate.set',
];

/** The Manager from the bug report, exactly as AuthGuard now builds him:
 *  home branch NULL, Main Branch assigned + primary, resolved to Main. */
const manager: any = {
  employeeId: 'emp-mgr', companyId: 'co-1', branchId: 'br-main',
  homeBranchId: null, assignedBranches: [MAIN, SECOND],
  sessionId: 's1', deviceId: null, isPlatform: false, roles: ['Manager'],
  rights: RIGHTS, modules: [], pages: [], totpPending: false,
};
const noBranch: any = { ...manager, branchId: null, homeBranchId: null, assignedBranches: [] };

// ---------------------------------------------------------------- helper

describe('resolveAccountBranch', () => {
  it('no requested branch -> guard-resolved branch (home null, primary assigned)', () => {
    expect(resolveAccountBranch(manager)).toBe('br-main');
    expect(resolveAccountBranch(manager, null)).toBe('br-main');
    expect(resolveAccountBranch(manager, '')).toBe('br-main');
  });

  it('falls back to primary/first assigned when branchId was not resolved', () => {
    expect(resolveAccountBranch({ ...manager, branchId: null })).toBe('br-main');
    expect(resolveAccountBranch({
      ...manager, branchId: null,
      assignedBranches: [{ ...SECOND, isPrimary: false }, { ...MAIN, isPrimary: false }],
    })).toBe('br-second');
  });

  it('single branch: own branch accepted, any other refused 403', () => {
    // Owner ruling 16 Dec 2026: an employee belongs to a single
    // branch. Even a legacy second assignment row (pre-0067 data)
    // does not make another branch workable.
    expect(resolveAccountBranch(manager, 'br-main')).toBe('br-main');
    expect(() => resolveAccountBranch(manager, 'br-second'))
      .toThrow(WRONG_BRANCH_MESSAGE);
    const homeOnly: any = {
      ...manager, branchId: 'br-home', homeBranchId: 'br-home', assignedBranches: [MAIN],
    };
    expect(resolveAccountBranch(homeOnly, 'br-home')).toBe('br-home');
    expect(() => resolveAccountBranch(manager, 'br-other'))
      .toThrow(WRONG_BRANCH_MESSAGE);
  });

  it('management exception may still name another branch', () => {
    const admin: any = { ...manager, rights: [...RIGHTS, 'company_admin.manage'] };
    expect(resolveAccountBranch(admin, 'br-second')).toBe('br-second');
    const owner: any = { ...manager, roles: ['Owner'], rights: ['*'] };
    expect(resolveAccountBranch(owner, 'br-second')).toBe('br-second');
    const platform: any = { ...manager, isPlatform: true, roles: ['SaaS Admin'] };
    expect(resolveAccountBranch(platform, 'br-second')).toBe('br-second');
    // A revoked company_admin.manage is no exception.
    const revoked: any = {
      ...admin, revokedRights: ['company_admin.manage'],
    };
    expect(() => resolveAccountBranch(revoked, 'br-second'))
      .toThrow(WRONG_BRANCH_MESSAGE);
  });

  it('legacy caller carrying only branchId still resolves, others refused', () => {
    const legacy: any = { ...manager, branchId: 'br-home', homeBranchId: undefined, assignedBranches: undefined };
    expect(resolveAccountBranch(legacy)).toBe('br-home');
    expect(resolveAccountBranch(legacy, 'br-home')).toBe('br-home');
    expect(() => resolveAccountBranch(legacy, 'br-other')).toThrow(WRONG_BRANCH_MESSAGE);
  });

  it('no branch at all -> guidance to ask Company Admin to assign in Staff', () => {
    expect(() => resolveAccountBranch(noBranch)).toThrow(NO_BRANCH_MESSAGE);
    expect(NO_BRANCH_MESSAGE).toContain('ask Company Admin to assign a branch in Staff');
  });
});

// ------------------------------------------------------------------ guard

function guardHarness(opts: {
  homeBranchId: string | null;
  assigned?: any[];
  homeLive?: boolean;
}) {
  const calls: { sql: string; params: any[] }[] = [];
  const db = {
    platformQuery: jest.fn(async (sql: string, params: any[] = []) => {
      const flat = sql.replace(/\s+/g, ' ');
      calls.push({ sql: flat, params });
      if (flat.includes('FROM sessions s')) {
        return [{
          revoked_at: null, last_seen_at: new Date().toISOString(),
          employee_id: 'emp-mgr', company_id: 'co-1', branch_id: opts.homeBranchId,
          is_active: true, deleted_at: null, company_is_platform: false,
        }];
      }
      if (flat.includes('FROM employee_branches eb')) return opts.assigned ?? [];
      if (flat.includes('SELECT id FROM branches WHERE id = $1')) {
        return opts.homeLive ? [{ id: opts.homeBranchId }] : [];
      }
      if (flat.includes('SELECT r.name, r.company_id')) return [{ name: 'Manager', company_id: 'co-1' }];
      return [];
    }),
  };
  const guard = new AuthGuard(
    { verifyAsync: jest.fn(async () => ({ sub: 'emp-mgr', companyId: 'co-1', sid: 'ses-1', deviceId: null, totpPending: false })) } as any,
    db as any,
    { getAllAndOverride: jest.fn(() => false) } as any,
  );
  const req: any = { headers: { authorization: 'Bearer x' }, path: '/api/auth/me', method: 'GET', originalUrl: '/api/auth/me' };
  const ctx: any = { getHandler: () => ({}), getClass: () => ({}), switchToHttp: () => ({ getRequest: () => req }) };
  return { guard, ctx, req, calls };
}

const assignedRows = [
  { id: 'br-main', name: 'Main Branch', code: 'MB-001', is_primary: true },
  { id: 'br-second', name: 'Second Branch', code: 'SB-002', is_primary: false },
];

describe('AuthGuard central branch resolution', () => {
  it('home null + primary assigned -> resolved to the assigned branch', async () => {
    const { guard, ctx, req, calls } = guardHarness({ homeBranchId: null, assigned: assignedRows });
    await expect(guard.canActivate(ctx)).resolves.toBe(true);
    expect(req.user.branchId).toBe('br-main');
    expect(req.user.homeBranchId).toBeNull();
    expect(req.user.assignedBranches).toEqual([MAIN, SECOND]);
    const load = calls.find((c) => c.sql.includes('FROM employee_branches eb'))!;
    expect(load.sql).toContain('b.company_id = $2');
    expect(load.sql).toContain('b.deleted_at IS NULL');
    expect(load.params).toEqual(['emp-mgr', 'co-1']);
  });

  it('live home branch wins over primary assigned', async () => {
    const { guard, ctx, req } = guardHarness({
      homeBranchId: 'br-second', assigned: assignedRows, homeLive: true,
    });
    await guard.canActivate(ctx);
    expect(req.user.branchId).toBe('br-second');
    expect(req.user.homeBranchId).toBe('br-second');
  });

  it('deleted/foreign home branch falls back to primary assigned', async () => {
    const { guard, ctx, req } = guardHarness({
      homeBranchId: 'br-gone', assigned: assignedRows, homeLive: false,
    });
    await guard.canActivate(ctx);
    expect(req.user.branchId).toBe('br-main');
    expect(req.user.homeBranchId).toBe('br-gone');
  });

  it('no primary flag -> first assigned; nothing assigned -> null', async () => {
    const first = guardHarness({
      homeBranchId: null,
      assigned: assignedRows.map((r) => ({ ...r, is_primary: false })),
    });
    await first.guard.canActivate(first.ctx);
    expect(first.req.user.branchId).toBe('br-main');

    const none = guardHarness({ homeBranchId: null, assigned: [] });
    await none.guard.canActivate(none.ctx);
    expect(none.req.user.branchId).toBeNull();
    expect(none.req.user.assignedBranches).toEqual([]);
  });
});

// ------------------------------------------------------- transaction pages

function fakeDb() {
  const calls: { sql: string; params: any[] }[] = [];
  const run = async (sql: string, params: any[] = []) => {
    const flat = sql.replace(/\s+/g, ' ');
    calls.push({ sql: flat, params });
    if (flat.includes('AS name FROM') && flat.includes('deleted_at IS NOT NULL')) return { rows: [], rowCount: 0 };
    if (flat.includes('AS ref_id FROM')) return { rows: [], rowCount: 0 };
    if (flat.startsWith('SELECT c.id FROM counter_sessions')) return { rows: [], rowCount: 0 };
    if (flat.includes('FROM products WHERE')) {
      return { rows: [{ waste: '0', impurity: '96', mul_factor: '0', div_factor: '96', per_gram_lab: '0' }], rowCount: 1 };
    }
    if (/^INSERT INTO \w+_documents/.test(flat)) return { rows: [{ id: 'doc-1' }], rowCount: 1 };
    if (flat.includes('AS line_count')) return { rows: [], rowCount: 0 };
    if (flat.startsWith('SELECT')) {
      return { rows: [{ id: params[0], name: 'Main Branch', code: 'MB-001' }], rowCount: 1 };
    }
    return { rows: [], rowCount: 1 };
  };
  return {
    calls,
    withTenant: jest.fn(async (_c: string, fn: any) => fn({ query: run })),
  };
}

const audit = () => ({ log: jest.fn(async () => undefined), logDiff: jest.fn(async () => undefined) });

const PAGES: { name: string; make: (db: any) => any; dto: any }[] = [
  {
    name: 'Gold Cast',
    make: (db) => new GoldCastService(db, audit() as any, {} as any, {} as any),
    dto: { partyId: 'party-1', docDate: '2026-12-16', goldRate: '10000', lines: [{ productId: 'prod-1', castWeight: '10' }] },
  },
  {
    name: 'Gold Cast Jewellery',
    make: (db) => new GoldCastJewelleryService(db, audit() as any, {} as any, {} as any),
    dto: { partyId: 'party-1', docDate: '2026-12-16', goldRate: '10000', lines: [{ productId: 'prod-1', castWeight: '10', noOfPieces: '1' }] },
  },
  {
    name: 'Jewellery Order',
    make: (db) => new JewelleryOrderService(db, audit() as any, {} as any, {} as any),
    dto: { partyId: 'party-1', docDate: '2026-12-16', goldRate: '10000', lines: [{ productId: 'prod-1', itemWeight: '10' }] },
  },
  {
    name: 'Jewellery Receive',
    make: (db) => new JewelleryReceiveService(db, audit() as any, {} as any, {} as any),
    dto: { partyId: 'party-1', docDate: '2026-12-16', goldRate: '10000', lines: [{ productId: 'prod-1', castWeight: '10', noOfPieces: '1' }] },
  },
  {
    name: 'Old Gold Purchase',
    make: (db) => new OldGoldPurchaseService(db, audit() as any, {} as any, {} as any),
    dto: { partyId: 'party-1', docDate: '2026-12-16', goldRate: '10000', lines: [{ grossWeight: '10', purity: '96' }] },
  },
];

describe.each(PAGES)('$name branch resolution', ({ make, dto }) => {
  it('Manager home-null + primary assigned: create and list land on Main Branch', async () => {
    const db = fakeDb();
    const svc = make(db);
    await expect(svc.create(manager, { ...dto })).resolves.toMatchObject({ id: 'doc-1' });
    const insert = db.calls.find((c) => /^INSERT INTO \w+_documents/.test(c.sql))!;
    expect(insert.params[0]).toBe('co-1');
    expect(insert.params[1]).toBe('br-main');

    db.calls.length = 0;
    await svc.list(manager, {});
    const list = db.calls.find((c) => c.sql.includes('AS line_count'))!;
    expect(list.sql).toContain('branch_id');
    expect(list.params).toContain('br-main');
    expect(list.params).toContain('co-1');
  });

  it('single branch: naming own branch is accepted on create and list', async () => {
    const db = fakeDb();
    const svc = make(db);
    await svc.create(manager, { ...dto, branchId: 'br-main' });
    const insert = db.calls.find((c) => /^INSERT INTO \w+_documents/.test(c.sql))!;
    expect(insert.params[1]).toBe('br-main');

    db.calls.length = 0;
    await svc.list(manager, { branchId: 'br-main' });
    const list = db.calls.find((c) => c.sql.includes('AS line_count'))!;
    expect(list.params).toContain('br-main');
    expect(list.params).not.toContain('br-second');
  });

  it('wrong branch is refused 403 on create and list, nothing inserted', async () => {
    const db = fakeDb();
    const svc = make(db);
    // br-second is a legacy second assignment row; br-other was never
    // assigned. Both are "not your branch" under the single-branch
    // ruling.
    for (const wrong of ['br-second', 'br-other']) {
      await expect(svc.create(manager, { ...dto, branchId: wrong }))
        .rejects.toThrow(WRONG_BRANCH_MESSAGE);
      await expect(svc.list(manager, { branchId: wrong }))
        .rejects.toThrow(WRONG_BRANCH_MESSAGE);
    }
    expect(db.calls.some((c) => /^INSERT INTO/.test(c.sql))).toBe(false);
  });

  it('no branch at all: create and list refuse with Staff guidance', async () => {
    const db = fakeDb();
    const svc = make(db);
    await expect(svc.create(noBranch, { ...dto })).rejects.toThrow(NO_BRANCH_MESSAGE);
    await expect(svc.list(noBranch, {})).rejects.toThrow(NO_BRANCH_MESSAGE);
    expect(db.calls.some((c) => /^INSERT INTO/.test(c.sql))).toBe(false);
  });
});

it('the five services share the central helper (no duplicated accountBranch)', () => {
  for (const f of [
    'goldcast/goldcast.service.ts', 'goldcastjewellery/goldcastjewellery.service.ts',
    'jewelleryorder/jewelleryorder.service.ts', 'jewelleryreceive/jewelleryreceive.service.ts',
    'oldgoldpurchase/oldgoldpurchase.service.ts', 'gold-rates/gold-rates.service.ts',
  ]) {
    const src = readFileSync(join(__dirname, '..', f), 'utf8');
    expect(src).toContain("from '../auth/branch-resolution'");
    expect(src).toContain('resolveAccountBranch(user,');
    expect(src).not.toContain('accountBranch');
    expect(src).not.toContain("throw new BadRequestException('Your account is not linked to a branch')");
  }
});

// --------------------------------------------------------------- gold rates

describe('gold-rates branch resolution', () => {
  const make = (db: any) => new GoldRatesService(
    db, audit() as any, { notify: jest.fn(async () => []), emit: jest.fn() } as any,
  );

  it('Manager home-null + assigned: current/history/setRate use Main Branch', async () => {
    const db = fakeDb();
    const svc = make(db);
    await svc.current(manager);
    expect(db.calls[0].params[0]).toBe('br-main');
    db.calls.length = 0;
    await svc.history(manager, {});
    expect(db.calls[0].params[0]).toBe('br-main');
    db.calls.length = 0;
    await svc.current(manager, 'br-main');
    expect(db.calls[0].params[0]).toBe('br-main');
  });

  it('wrong branch refused; no branch gives Staff guidance', async () => {
    const svc = make(fakeDb());
    await expect(svc.current(manager, 'br-second')).rejects.toThrow(WRONG_BRANCH_MESSAGE);
    await expect(svc.current(manager, 'br-other')).rejects.toThrow(WRONG_BRANCH_MESSAGE);
    await expect(svc.current(noBranch)).rejects.toThrow(NO_BRANCH_MESSAGE);
    await expect(svc.setRate(noBranch, { rate: '25000' })).rejects.toThrow(NO_BRANCH_MESSAGE);
  });

  it('company_admin.manage may still name another company branch (Branches page)', async () => {
    const db = fakeDb();
    const admin: any = { ...manager, rights: [...RIGHTS, 'company_admin.manage'] };
    await make(db).current(admin, 'br-other');
    expect(db.calls[0].params[0]).toBe('br-other');
    expect(db.calls[0].params).toContain('co-1'); // still company-scoped
  });
});

// ------------------------------------------------------------ staff sync

describe('createStaff/setStaffBranches home sync', () => {
  const owner: any = {
    employeeId: 'owner-1', companyId: 'co-1', branchId: 'br-main',
    homeBranchId: 'br-main', assignedBranches: [MAIN],
    sessionId: 's1', deviceId: null, isPlatform: false, roles: ['Owner'],
    rights: ['*'], modules: [], pages: [], totpPending: false,
  };

  function staffDb() {
    const calls: { sql: string; params: any[] }[] = [];
    const run = async (sql: string, params: any[] = []) => {
      const flat = sql.replace(/\s+/g, ' ');
      calls.push({ sql: flat, params });
      if (flat.includes('AS name FROM') && flat.includes('deleted_at IS NOT NULL')) return { rows: [], rowCount: 0 };
      if (flat.includes('FROM branches WHERE company_id')) {
        const ids = params[1] as string[];
        return { rows: ids.map((id) => ({ id })), rowCount: ids.length };
      }
      if (flat.includes('INSERT INTO employees')) return { rows: [{ id: 'emp-1' }], rowCount: 1 };
      if (flat.includes('FROM employees WHERE id')) return { rows: [{ id: params[0] }], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    };
    return {
      calls,
      platformQuery: jest.fn(async () => []),
      withTenant: jest.fn(async (_c: string, fn: any) => fn({ query: run })),
    };
  }
  const make = (db: any) => new CompanyAdminService(
    db, audit() as any,
    { hashPassword: jest.fn(async () => 'hash') } as any,
    { notify: jest.fn(async () => []), emit: jest.fn() } as any,
  );

  it('createStaff with only a home branch also assigns it as primary', async () => {
    const db = staffDb();
    await make(db).createStaff(owner, {
      name: 'Manager', loginEmail: 'mgr@example.com', password: 'password-1',
      branchIds: [], homeBranchId: 'br-main',
    });
    const emp = db.calls.find((c) => c.sql.includes('INSERT INTO employees'))!;
    expect(emp.params[1]).toBe('br-main');
    const assign = db.calls.find((c) => c.sql.includes('INSERT INTO employee_branches'))!;
    expect(assign.params).toEqual(['emp-1', 'br-main']);
    expect(assign.sql).toContain('true');
  });

  it('createStaff with one assignment homes that branch; two branches refused', async () => {
    const db = staffDb();
    await make(db).createStaff(owner, {
      name: 'Manager', loginEmail: 'mgr@example.com', password: 'password-1',
      branchIds: ['br-main'],
    });
    const emp = db.calls.find((c) => c.sql.includes('INSERT INTO employees'))!;
    expect(emp.params[1]).toBe('br-main');
    await expect(make(staffDb()).createStaff(owner, {
      name: 'Manager', loginEmail: 'mgr2@example.com', password: 'password-1',
      branchIds: ['br-main', 'br-second'],
    })).rejects.toThrow('single branch');
  });

  it('setStaffBranches clearing branch staff is refused (exactly one branch)', async () => {
    const db = staffDb();
    await expect(make(db).setStaffBranches(owner, 'emp-1', []))
      .rejects.toThrow('single branch');
    expect(db.calls.some((c) => c.sql.includes('DELETE FROM employee_branches'))).toBe(false);
  });

  it('setStaffBranches sets the one branch as home + primary assignment', async () => {
    const db = staffDb();
    await expect(make(db).setStaffBranches(owner, 'emp-1', ['br-second'], 'br-second'))
      .resolves.toEqual({ ok: true, branchIds: ['br-second'], primaryBranchId: 'br-second' });
    const upd = db.calls.find((c) => c.sql.includes('UPDATE employees SET branch_id'))!;
    expect(upd.params).toEqual(['emp-1', 'br-second']);
    await expect(make(staffDb()).setStaffBranches(owner, 'emp-1', ['br-main', 'br-second']))
      .rejects.toThrow('single branch');
  });
});

// --------------------------------------------------------------- migration

describe('migration 0066 branch-resolution backfill', () => {
  const sql = readFileSync(
    join(__dirname, '../../../../db/migrations/0066_branch_resolution_backfill.sql'),
    'utf8',
  );

  it('step 1: home null -> primary/first assigned live same-company branch', () => {
    expect(sql).toContain('eb.is_primary DESC');
    expect(sql).toContain('b.company_id = e2.company_id AND b.deleted_at IS NULL');
    expect(sql).toContain('e2.branch_id IS NULL');
  });

  it('step 2: single-live-branch company, non-owner/non-platform only', () => {
    expect(sql).toContain('HAVING COUNT(*) = 1');
    expect(sql).toContain('c.is_platform = false');
    expect(sql).toContain("r.name = 'Owner'");
    expect(sql).toContain("r.name = 'SaaS Admin'");
    expect(sql).toContain('INSERT INTO employee_branches (employee_id, branch_id, is_primary)');
    expect(sql).toContain('ON CONFLICT (employee_id, branch_id) DO UPDATE SET is_primary = true');
  });
});
