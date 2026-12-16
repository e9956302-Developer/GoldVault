import { CompanyAdminService } from './company-admin.service';

/**
 * Owner bug 11 Dec 2026: creating an employee in Company Admin and
 * assigning a branch -> "One or more branches do not belong to this
 * company". Root cause was the same RLS leak as the SaaS-Admin-as-staff
 * bug: listBranches was unscoped on the live build, so the staff form's
 * branch picker offered EVERY company's branches (several identically
 * named "Main Branch", no code shown); picking another company's branch
 * was then correctly rejected by assertBranchesOwned. The scope fix
 * (explicit branches.company_id filter, pinned in
 * staff-company-scope.spec.ts) makes the picker own-company only.
 * These tests pin the assignment validation both ways: own branch
 * passes, another company's branch stays blocked.
 */

const owner: any = {
  employeeId: 'owner-1', companyId: 'co-1', branchId: 'br-own',
  sessionId: 's1', deviceId: null, isPlatform: false, roles: ['Owner'],
  rights: ['*'], modules: [], pages: [], totpPending: false,
};

// Branch ownership as the DB would answer: br-own belongs to co-1,
// br-other belongs to a different company.
const OWNED: Record<string, string[]> = { 'co-1': ['br-own'], 'co-2': ['br-other'] };

function fakeDb() {
  const calls: { sql: string; params: any[] }[] = [];
  const run = async (sql: string, params: any[] = []) => {
    const flat = sql.replace(/\s+/g, ' ');
    calls.push({ sql: flat, params });
    // Deleted-reference guard queries: branches in this fake are live.
    if (flat.includes('AS name FROM') && flat.includes('deleted_at IS NOT NULL')) return { rows: [], rowCount: 0 };
    if (flat.includes('FROM branches WHERE company_id')) {
      const [companyId, ids] = params as [string, string[]];
      const owned = new Set(OWNED[companyId] ?? []);
      return { rows: ids.filter((id) => owned.has(id)).map((id) => ({ id })), rowCount: 0 };
    }
    if (flat.includes('INSERT INTO employees')) return { rows: [{ id: 'emp-1' }], rowCount: 1 };
    if (flat.includes('FROM employees WHERE id')) return { rows: [{ id: params[0] }], rowCount: 1 };
    return { rows: [], rowCount: 0 };
  };
  return {
    calls,
    platformQuery: jest.fn(async () => []),
    withTenant: jest.fn(async (_companyId: string, fn: any) => fn({ query: run })),
  };
}

function service(db: any) {
  return new CompanyAdminService(
    db as any,
    { log: jest.fn(), logDiff: jest.fn() } as any,
    { hashPassword: jest.fn(async () => 'hash') } as any,
    { notify: jest.fn(async () => []), emit: jest.fn() } as any,
  );
}

describe('employee branch assignment ownership', () => {
  it('createStaff with own-company branch passes', async () => {
    const db = fakeDb();
    const res = await service(db).createStaff(owner, {
      name: 'Cashier', loginEmail: 'cashier@example.com', password: 'password-1',
      branchIds: ['br-own'], homeBranchId: 'br-own',
    });
    expect(res).toEqual({ id: 'emp-1' });
    const assign = db.calls.find((c) => c.sql.includes('INSERT INTO employee_branches'));
    expect(assign?.params).toEqual(['emp-1', 'br-own']);
    expect(assign?.sql).toContain('true');
  });

  it('createStaff with another company branch is rejected', async () => {
    const db = fakeDb();
    await expect(service(db).createStaff(owner, {
      name: 'Cashier', loginEmail: 'cashier@example.com', password: 'password-1',
      branchIds: ['br-other'],
    })).rejects.toThrow('One or more branches do not belong to this company');
    expect(db.calls.some((c) => c.sql.includes('INSERT INTO employees'))).toBe(false);
  });

  it('setStaffBranches own branch passes, foreign branch rejected', async () => {
    const db = fakeDb();
    await expect(service(db).setStaffBranches(owner, 'emp-1', ['br-own']))
      .resolves.toMatchObject({ branchIds: ['br-own'], primaryBranchId: 'br-own' });
    // Single branch (16 Dec 2026): naming two branches is refused
    // outright, before ownership is even checked.
    await expect(service(db).setStaffBranches(owner, 'emp-1', ['br-own', 'br-other']))
      .rejects.toThrow('single branch');
    await expect(service(db).setStaffBranches(owner, 'emp-1', ['br-other']))
      .rejects.toThrow('One or more branches do not belong to this company');
  });
});
