import { readFileSync } from 'fs';
import { join } from 'path';
import { AuthGuard } from './auth.guard';
import { AuthService } from './auth.service';
import { WRONG_BRANCH_MESSAGE } from './branch-resolution';
import { CompanyAdminService } from '../company-admin/company-admin.service';
import { CountersService } from '../counters/counters.service';
import { DashboardService } from '../dashboard/dashboard.service';
import { GoldCashService } from '../goldcash/goldcash.service';
import { MeltingService } from '../melting/melting.service';
import { RepairsService } from '../repairs/repairs.service';
import { TransfersService } from '../transfers/transfers.service';
import { VisitsService } from '../visits/visits.service';

/**
 * Owner ruling, 16 Dec 2026: each employee belongs to a single branch
 * only. Staff create/edit require exactly one branch for branch staff
 * (Owner / Company Admin management accounts may have no branch or
 * one); the API always resolves the branch from the employee's single
 * branch and refuses a different client-sent branchId with 403;
 * package/subscription and counters key to that branch; migration
 * 0067 collapses employee_branches and enforces one row per employee.
 */

const MAIN = { id: 'br-main', name: 'Main Branch', code: 'MB-001', isPrimary: true };

const manager: any = {
  employeeId: 'emp-mgr', companyId: 'co-1', branchId: 'br-main',
  homeBranchId: 'br-main', assignedBranches: [MAIN],
  sessionId: 's1', deviceId: null, isPlatform: false, roles: ['Manager'],
  rights: [
    'melting_refining.create', 'repair_jobs.create', 'visits.view', 'visits.add',
    'dashboard.view', 'counters.view', 'counters.manage',
    'gold_cash.receive.create', 'inter_branch_transfer.create',
  ],
  modules: [], pages: [], totpPending: false,
};
const owner: any = {
  ...manager, employeeId: 'owner-1', roles: ['Owner'], rights: ['*'],
};
const audit = () => ({ log: jest.fn(async () => undefined), logDiff: jest.fn(async () => undefined) });

// ------------------------------------------------------------ staff API

const ROLE_ROWS: Record<string, { name: string; rights: string[] }> = {
  'role-mgr': { name: 'Manager', rights: [] },
  'role-cashier': { name: 'Cashier', rights: [] },
  'role-ca': { name: 'Company Admin', rights: ['company_admin.manage'] },
  'role-owner': { name: 'Owner', rights: ['*'] },
};

function staffDb(state: {
  empRoleIds?: string[]; overrides?: any[]; empBranchId?: string | null;
} = {}) {
  const calls: { sql: string; params: any[] }[] = [];
  const run = async (sql: string, params: any[] = []) => {
    const flat = sql.replace(/\s+/g, ' ');
    calls.push({ sql: flat, params });
    if (flat.includes('AS name FROM') && flat.includes('deleted_at IS NOT NULL')) return { rows: [], rowCount: 0 };
    if (flat.includes('FROM branches WHERE company_id')) {
      const ids = params[1] as string[];
      return { rows: ids.map((id) => ({ id })), rowCount: ids.length };
    }
    if (flat.includes('FROM employee_roles er JOIN roles r')) {
      return {
        rows: (state.empRoleIds ?? []).map((id) => ROLE_ROWS[id]).filter(Boolean),
        rowCount: 0,
      };
    }
    if (flat.includes('FROM roles r') && flat.includes('ANY')) {
      const ids = params[1] as string[];
      return { rows: ids.map((id) => ROLE_ROWS[id]).filter(Boolean), rowCount: 0 };
    }
    if (flat.includes('SELECT id FROM roles WHERE company_id')) {
      const ids = params[1] as string[];
      return { rows: ids.map((id) => ({ id })), rowCount: ids.length };
    }
    if (flat.includes('FROM employee_rights')) {
      const all = state.overrides ?? [];
      const rows = flat.includes("right_key = 'company_admin.manage'")
        ? all.filter((o: any) => o.right_key === 'company_admin.manage')
        : all;
      return { rows, rowCount: rows.length };
    }
    if (flat.includes('FROM employees e WHERE e.id')) {
      return { rows: [{ branch_id: state.empBranchId ?? null }], rowCount: 1 };
    }
    if (flat.includes('INSERT INTO employees')) return { rows: [{ id: 'emp-new' }], rowCount: 1 };
    if (flat.includes('FROM employees WHERE id')) {
      return {
        rows: [{ id: params[0], branch_id: state.empBranchId ?? null, full_name: 'Staff' }],
        rowCount: 1,
      };
    }
    return { rows: [], rowCount: 0 };
  };
  return {
    calls,
    platformQuery: jest.fn(async () => []),
    withTenant: jest.fn(async (_c: string, fn: any) => fn({ query: run })),
  };
}

const staffSvc = (db: any) => new CompanyAdminService(
  db, audit() as any,
  { hashPassword: jest.fn(async () => 'hash') } as any,
  { notify: jest.fn(async () => []), emit: jest.fn() } as any,
);

describe('staff create: exactly one branch for branch staff', () => {
  it('Manager/Cashier/custom branch role without a branch is refused, nothing saved', async () => {
    for (const roleIds of [['role-mgr'], ['role-cashier'], []]) {
      const db = staffDb();
      await expect(staffSvc(db).createStaff(owner, {
        name: 'Staff', loginEmail: 's@example.com', password: 'password-1', roleIds,
      })).rejects.toThrow('Choose a branch — every employee belongs to a single branch');
      expect(db.calls.some((c) => c.sql.includes('INSERT INTO employees'))).toBe(false);
    }
  });

  it('Manager with one branch: home and the one assignment row sync', async () => {
    const db = staffDb();
    const res = await staffSvc(db).createStaff(owner, {
      name: 'Manager', loginEmail: 'm@example.com', password: 'password-1',
      roleIds: ['role-mgr'], branchId: 'br-main',
    });
    expect(res).toEqual({ id: 'emp-new' });
    const emp = db.calls.find((c) => c.sql.includes('INSERT INTO employees'))!;
    expect(emp.params[1]).toBe('br-main');
    const assigns = db.calls.filter((c) => c.sql.includes('INSERT INTO employee_branches'));
    expect(assigns).toHaveLength(1);
    expect(assigns[0].params).toEqual(['emp-new', 'br-main']);
    expect(assigns[0].sql).toContain('true'); // is_primary
  });

  it('multi-branch payloads are refused in every spelling', async () => {
    const payloads: any[] = [
      { branchIds: ['br-main', 'br-second'] },
      { branchId: 'br-main', homeBranchId: 'br-second' },
      { branchIds: ['br-main'], homeBranchId: 'br-second' },
    ];
    for (const extra of payloads) {
      const db = staffDb();
      await expect(staffSvc(db).createStaff(owner, {
        name: 'Manager', loginEmail: 'm@example.com', password: 'password-1',
        roleIds: ['role-mgr'], ...extra,
      })).rejects.toThrow('single branch');
      expect(db.calls.some((c) => c.sql.includes('INSERT INTO employees'))).toBe(false);
    }
  });

  it('management exception: Company Admin / Owner may have no branch or one', async () => {
    for (const roleIds of [['role-ca'], ['role-owner']]) {
      const db = staffDb();
      await expect(staffSvc(db).createStaff(owner, {
        name: 'Admin', loginEmail: 'a@example.com', password: 'password-1', roleIds,
      })).resolves.toEqual({ id: 'emp-new' });
      const emp = db.calls.find((c) => c.sql.includes('INSERT INTO employees'))!;
      expect(emp.params[1]).toBeNull();
      expect(db.calls.some((c) => c.sql.includes('INSERT INTO employee_branches'))).toBe(false);
    }
    const db = staffDb();
    await staffSvc(db).createStaff(owner, {
      name: 'Admin', loginEmail: 'a@example.com', password: 'password-1',
      roleIds: ['role-ca'], branchId: 'br-main',
    });
    expect(db.calls.filter((c) => c.sql.includes('INSERT INTO employee_branches')))
      .toHaveLength(1);
  });
});

describe('staff edit: branch moves as one, never clears for branch staff', () => {
  it('updateStaff changing branch replaces the one assignment row + home', async () => {
    const db = staffDb({ empRoleIds: ['role-mgr'], empBranchId: 'br-main' });
    await staffSvc(db).updateStaff(owner, 'emp-1', { branchId: 'br-second' });
    expect(db.calls.some((c) => c.sql.includes('DELETE FROM employee_branches'))).toBe(true);
    const assign = db.calls.find((c) => c.sql.includes('INSERT INTO employee_branches'))!;
    expect(assign.params).toEqual(['emp-1', 'br-second']);
    const upd = db.calls.find((c) => c.sql.includes('UPDATE employees SET branch_id'))!;
    expect(upd.params).toEqual(['emp-1', 'br-second']);
  });

  it('updateStaff clearing branch staff is refused; management may clear', async () => {
    const db = staffDb({ empRoleIds: ['role-mgr'], empBranchId: 'br-main' });
    await expect(staffSvc(db).updateStaff(owner, 'emp-1', { homeBranchId: null }))
      .rejects.toThrow('single branch');
    expect(db.calls.some((c) => c.sql.includes('DELETE FROM employee_branches'))).toBe(false);

    const db2 = staffDb({ empRoleIds: ['role-ca'], empBranchId: 'br-main' });
    await staffSvc(db2).updateStaff(owner, 'emp-1', { homeBranchId: null });
    expect(db2.calls.some((c) => c.sql.includes('DELETE FROM employee_branches'))).toBe(true);
    expect(db2.calls.some((c) => c.sql.includes('INSERT INTO employee_branches'))).toBe(false);
    const upd = db2.calls.find((c) => c.sql.includes('UPDATE employees SET branch_id'))!;
    expect(upd.params).toEqual(['emp-1', null]);
  });

  it('updateStaff multi-branch payload refused; name-only edit untouched', async () => {
    const db = staffDb({ empRoleIds: ['role-mgr'], empBranchId: 'br-main' });
    await expect(staffSvc(db).updateStaff(owner, 'emp-1', {
      branchIds: ['br-main', 'br-second'],
    })).rejects.toThrow('single branch');
    await staffSvc(db).updateStaff(owner, 'emp-1', { name: 'Renamed' });
    expect(db.calls.some((c) => c.sql.includes('employee_branches'))).toBe(false);
  });

  it('setStaffBranches: one syncs, multi refused, empty is management-only', async () => {
    const db = staffDb({ empRoleIds: ['role-mgr'], empBranchId: 'br-main' });
    await expect(staffSvc(db).setStaffBranches(owner, 'emp-1', ['br-second']))
      .resolves.toEqual({ ok: true, branchIds: ['br-second'], primaryBranchId: 'br-second' });
    await expect(staffSvc(staffDb({ empRoleIds: ['role-mgr'] }))
      .setStaffBranches(owner, 'emp-1', ['br-main', 'br-second']))
      .rejects.toThrow('single branch');
    await expect(staffSvc(staffDb({ empRoleIds: ['role-mgr'], empBranchId: 'br-main' }))
      .setStaffBranches(owner, 'emp-1', []))
      .rejects.toThrow('single branch');
    await expect(staffSvc(staffDb({ empRoleIds: ['role-ca'], empBranchId: 'br-main' }))
      .setStaffBranches(owner, 'emp-1', []))
      .resolves.toEqual({ ok: true, branchIds: [], primaryBranchId: null });
  });

  it('role/rights edits cannot strand branch staff without a branch', async () => {
    // Branchless management account -> Manager roles: assign branch first.
    const db = staffDb({ empRoleIds: ['role-ca'], empBranchId: null });
    await expect(staffSvc(db).setStaffRoles(owner, 'emp-1', ['role-mgr']))
      .rejects.toThrow('Assign a branch first');
    expect(db.calls.some((c) => c.sql.includes('DELETE FROM employee_roles'))).toBe(false);
    // Same change with a branch in place is fine.
    const db2 = staffDb({ empRoleIds: ['role-ca'], empBranchId: 'br-main' });
    await expect(staffSvc(db2).setStaffRoles(owner, 'emp-1', ['role-mgr']))
      .resolves.toMatchObject({ ok: true });
    // Revoking company_admin.manage from a branchless account likewise.
    const db3 = staffDb({
      empRoleIds: ['role-mgr'], empBranchId: null,
      overrides: [{ right_key: 'company_admin.manage', effect: 'grant' }],
    });
    await expect(staffSvc(db3).setStaffRights(owner, 'emp-1', [
      { right_key: 'company_admin.manage', effect: 'revoke' },
    ])).rejects.toThrow('Assign a branch first');
  });
});

// ------------------------------------------------------- wrong-branch 403

function fakeDb() {
  const calls: { sql: string; params: any[] }[] = [];
  const run = async (sql: string, params: any[] = []) => {
    const flat = sql.replace(/\s+/g, ' ');
    calls.push({ sql: flat, params });
    if (flat.includes('AS name FROM') && flat.includes('deleted_at IS NOT NULL')) return { rows: [], rowCount: 0 };
    if (flat.includes('AS ref_id FROM')) return { rows: [], rowCount: 0 };
    if (/^INSERT INTO \w+/.test(flat)) return { rows: [{ id: 'doc-1' }], rowCount: 1 };
    if (flat.includes('FROM cash_counters c') && flat.includes('employee_counters')) {
      return { rows: [{ branch_id: 'br-second', counter_name: 'C2', branch_name: 'Second' }], rowCount: 1 };
    }
    if (flat.startsWith('SELECT')) {
      return {
        rows: [{
          id: params[0], name: 'Main Branch', code: 'MB-001', branch_id: 'br-main',
          n: 0, amount: 0, cash: 0, gold: 0, is_opened: true,
        }],
        rowCount: 1,
      };
    }
    return { rows: [], rowCount: 1 };
  };
  return {
    calls,
    withTenant: jest.fn(async (_c: string, fn: any) => fn({ query: run })),
  };
}

describe('wrong-branch refused matrix (branch staff, own branch accepted)', () => {
  it('melting create + list', async () => {
    const db = fakeDb();
    const svc = new MeltingService(db as any, audit() as any, {} as any, {} as any);
    const dto = {
      partyId: 'party-1', docDate: '2026-12-16',
      lines: [{ productId: 'prod-1', grossWeight: '10', purity: '96' }],
    };
    await expect(svc.create(manager, { ...dto, branchId: 'br-second' }))
      .rejects.toThrow(WRONG_BRANCH_MESSAGE);
    await expect(svc.list(manager, { branchId: 'br-second' }))
      .rejects.toThrow(WRONG_BRANCH_MESSAGE);
    await svc.list(manager, {});
    const list = db.calls.find((c) => c.sql.includes('melting_documents d'))!;
    expect(list.params[0]).toBe('br-main'); // scoped to own branch
  });

  it('repairs create', async () => {
    const db = fakeDb();
    const svc = new RepairsService(
      db as any, audit() as any,
      { allocate: jest.fn(async () => ({ companyDocNo: 'RP-1', branchSerialNo: '1' })) } as any,
      {} as any, { notify: jest.fn(async () => []), emit: jest.fn() } as any,
    );
    const dto = {
      partyId: 'party-1', docDate: '2026-12-16', itemDescription: 'Ring',
      grossWeightIntake: '5', estimatedCharges: '100',
    };
    await expect(svc.create(manager, { ...dto, branchId: 'br-second' }))
      .rejects.toThrow(WRONG_BRANCH_MESSAGE);
    expect(db.calls.some((c) => c.sql.includes('INSERT INTO repair_documents'))).toBe(false);
  });

  it('visits list + create single-branch; Owner has no Visits page', async () => {
    const db = fakeDb();
    const svc = new VisitsService(db as any, audit() as any);
    await expect(svc.list(manager, { branchId: 'br-second' }))
      .rejects.toThrow(WRONG_BRANCH_MESSAGE);
    await expect(svc.create(manager, { partyId: 'party-1', branchId: 'br-second' }))
      .rejects.toThrow(WRONG_BRANCH_MESSAGE);
    const db2 = fakeDb();
    await expect(new VisitsService(db2 as any, audit() as any).list(owner, {}))
      .rejects.toThrow(/do not run operations/);
  });

  it('dashboard branch figures: own only for employees, any for Owner', async () => {
    const db = fakeDb();
    const svc = new DashboardService(db as any);
    await expect(svc.branch(manager, 'br-second')).rejects.toThrow(WRONG_BRANCH_MESSAGE);
    await expect(svc.branch(manager, 'br-main')).resolves.toMatchObject({ branchId: 'br-main' });
    await expect(svc.branch(owner, 'br-second')).resolves.toMatchObject({ branchId: 'br-second' });
  });

  it('counters: list/picker/sessions scoped, create SaaS-only + open own-branch only', async () => {
    const db = fakeDb();
    const svc = new CountersService(
      db as any, audit() as any,
      { notify: jest.fn(async () => []), emit: jest.fn() } as any,
    );
    await svc.list(manager);
    expect(db.calls[0].params).toContain('br-main');
    db.calls.length = 0;
    await svc.list(manager, false, true);
    expect(db.calls[0].params.slice(0, 2)).toEqual(['co-1', 'br-main']);
    db.calls.length = 0;
    await svc.sessions(manager);
    expect(db.calls[0].params).toEqual(['co-1', 'br-main', 'emp-mgr', true]); // + own-counter flags (0077)
    await expect(svc.create(manager, { companyId: 'co-1', branchId: 'br-second', name: 'Counter 2' }))
      .rejects.toThrow(/SaaS Admin only/);
    await expect(svc.open(manager, 'ctr-second', { openingGold: '0', openingCash: '0' }))
      .rejects.toThrow(WRONG_BRANCH_MESSAGE);
    // Owner portal has no Counters at all (owner, 16 Dec 2026).
    const db2 = fakeDb();
    const ownerSvc = new CountersService(db2 as any, audit() as any,
      { notify: jest.fn(async () => []), emit: jest.fn() } as any);
    await expect(ownerSvc.sessions(owner)).rejects.toThrow(/do not run operations/);
    await expect(ownerSvc.list(owner)).rejects.toThrow(/do not run operations/);
    await expect(ownerSvc.list(owner, false, true)).rejects.toThrow(/do not run operations/);
  });

  it('gold/cash create and inter-branch transfer from-branch', async () => {
    const db = fakeDb();
    const gc = new GoldCashService(db as any, audit() as any, {} as any, {} as any);
    await expect(gc.create(manager, {
      kind: 'receive', branchId: 'br-second', partyId: 'party-1',
      docDate: '2026-12-16', gold1: '5',
    })).rejects.toThrow(WRONG_BRANCH_MESSAGE);
    const tr = new TransfersService(db as any, audit() as any, {} as any, {} as any);
    await expect(tr.create(manager, {
      fromBranchId: 'br-second', toBranchId: 'br-main', docDate: '2026-12-16',
      lines: [{ productId: 'prod-1', qty: '1', weight: '10' }],
    })).rejects.toThrow(WRONG_BRANCH_MESSAGE);
  });

  it('every branchId-accepting operation service routes through the helper', () => {
    for (const f of [
      'goldcast/goldcast.service.ts', 'goldcastjewellery/goldcastjewellery.service.ts',
      'jewelleryorder/jewelleryorder.service.ts', 'jewelleryreceive/jewelleryreceive.service.ts',
      'oldgoldpurchase/oldgoldpurchase.service.ts', 'gold-rates/gold-rates.service.ts',
      'melting/melting.service.ts', 'repairs/repairs.service.ts', 'visits/visits.service.ts',
      'goldcash/goldcash.service.ts', 'expenses/expenses.service.ts',
      'conversions/conversions.service.ts', 'readymadesales/readymadesales.service.ts',
      'workshop/workshop.service.ts', 'openings/openings.service.ts',
      'transfers/transfers.service.ts', 'counters/counters.service.ts',
      'dashboard/dashboard.service.ts', 'hr/hr.service.ts',
      'payroll/payroll.service.ts', 'printing/printing.service.ts',
    ]) {
      const src = readFileSync(join(__dirname, '..', f), 'utf8');
      expect(src).toContain("from '../auth/branch-resolution'");
      expect(src).toMatch(/resolveAccountBranch\(user,|branchScopeForList\(user/);
    }
  });
});

// ------------------------------------------- package keyed to one branch

describe('guard package snapshot keys to the single branch', () => {
  function guardHarness(roleName: string, rights: string[]) {
    const db = {
      platformQuery: jest.fn(async (sql: string, params: any[] = []) => {
        const flat = sql.replace(/\s+/g, ' ');
        if (flat.includes('FROM sessions s')) {
          return [{
            revoked_at: null, last_seen_at: new Date().toISOString(),
            employee_id: 'emp-1', company_id: 'co-1', branch_id: 'br-main',
            is_active: true, deleted_at: null, company_is_platform: false,
          }];
        }
        if (flat.includes('FROM employee_branches eb')) {
          return [{ id: 'br-main', name: 'Main Branch', code: 'MB-001', is_primary: true }];
        }
        if (flat.includes('SELECT r.name, r.company_id')) return [{ name: roleName, company_id: 'co-1' }];
        if (flat.includes('SELECT DISTINCT rr.right_key')) return rights.map((r) => ({ right_key: r }));
        if (flat.includes('FROM company_modules')) return [{ module_key: 'gold_cast' }, { module_key: 'expenses' }];
        if (flat.includes('FROM company_pages')) return [{ page_key: 'gold_cast' }, { page_key: 'expenses' }];
        if (flat.includes('FROM branch_subscriptions')) {
          expect(params[0]).toBe('br-main');
          return [{ snapshot: { modules: ['gold_cast'], pages: ['gold_cast'] } }];
        }
        return [];
      }),
    };
    const guard = new AuthGuard(
      { verifyAsync: jest.fn(async () => ({ sub: 'emp-1', companyId: 'co-1', sid: 'ses-1', deviceId: null, totpPending: false })) } as any,
      db as any,
      { getAllAndOverride: jest.fn(() => false) } as any,
    );
    const req: any = {
      headers: { authorization: 'Bearer x' }, path: '/api/auth/me',
      method: 'GET', originalUrl: '/api/auth/me',
    };
    const ctx: any = {
      getHandler: () => ({}), getClass: () => ({}),
      switchToHttp: () => ({ getRequest: () => req }),
    };
    return { guard, ctx, req };
  }

  it('branch staff get their one branch package; management the union', async () => {
    const staff = guardHarness('Manager', ['gold_cast.create']);
    await staff.guard.canActivate(staff.ctx);
    expect(staff.req.user.branchId).toBe('br-main');
    expect(staff.req.user.assignedBranches).toHaveLength(1);
    expect(staff.req.user.modules).toEqual(['gold_cast']);

    const admin = guardHarness('Company Admin', ['company_admin.manage']);
    await admin.guard.canActivate(admin.ctx);
    expect(admin.req.user.modules).toEqual(['gold_cast', 'expenses']);
  });
});

// ------------------------------------------------------------- /auth/me

describe('/auth/me contract unchanged (assignedBranches 0/1 entries)', () => {
  it('branchId resolved, homeBranchId raw, assignedBranches single entry', async () => {
    const db = {
      platformQuery: jest.fn(async () => [{
        id: 'emp-mgr', full_name: 'Manager', login_email: 'm@example.com',
        phone: null, designation: null, ui_mode: 'light', totp_enrolled: false,
        company_id: 'co-1', company_name: 'Co', company_code: 'CO',
        branch_id: 'br-main', branch_name: 'Main Branch', branch_code: 'MB-001',
      }]),
    };
    const svc = new AuthService(db as any, {} as any, audit() as any);
    const me: any = await svc.me(manager);
    expect(me.branchId).toBe('br-main');
    expect(me.homeBranchId).toBe('br-main');
    expect(me.assignedBranches).toEqual([MAIN]);
    expect(me.branch).toEqual({ id: 'br-main', name: 'Main Branch', code: 'MB-001' });
  });
});

// ------------------------------------------------------------- migration

describe('migration 0067 single-branch employee', () => {
  const sql = readFileSync(
    join(__dirname, '../../../../db/migrations/0067_single_branch_employee.sql'),
    'utf8',
  );

  it('reports multi-branch employees before collapsing', () => {
    expect(sql).toContain('RAISE NOTICE');
    expect(sql).toContain('HAVING COUNT(*) > 1');
    expect(sql.indexOf('RAISE NOTICE')).toBeLessThan(sql.indexOf('DELETE FROM employee_branches'));
  });

  it('keeper: primary, else home row, else first live same-company branch', () => {
    expect(sql).toContain('(b.id IS NOT NULL AND eb.is_primary) DESC');
    expect(sql).toContain('(b.id IS NOT NULL AND eb.branch_id = e.branch_id) DESC');
    expect(sql).toContain('b.company_id = e.company_id AND b.deleted_at IS NULL');
    expect(sql).toContain('ROW_NUMBER() OVER');
  });

  it('collapses, syncs home branch, and enforces one row per employee', () => {
    expect(sql).toContain('DELETE FROM employee_branches eb');
    expect(sql).toContain('INSERT INTO employee_branches (employee_id, branch_id, is_primary)');
    expect(sql).toContain('ON CONFLICT (employee_id, branch_id) DO UPDATE SET is_primary = true');
    expect(sql).toContain('SET branch_id = k.branch_id');
    expect(sql).toContain('CREATE UNIQUE INDEX IF NOT EXISTS employee_branches_one_branch_per_employee');
    expect(sql).toContain('ON employee_branches (employee_id)');
  });
});
