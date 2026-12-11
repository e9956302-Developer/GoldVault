import { CompanyAdminService } from './company-admin.service';

/**
 * Owner bug 11 Dec 2026: "SaaS Admin is showing as employee in a company
 * admin account". Root cause: listStaff (and sibling staff/branch/audit
 * queries) relied on RLS alone, but RLS is ENABLEd, not FORCEd, and the
 * app connects as table owner — so RLS never scoped anything and the
 * staff list returned every employee in the database, platform admin
 * included. These tests pin the explicit company_id filter (and the
 * platform-role exclusion) on every staff read/write.
 */

const owner: any = {
  employeeId: 'owner-1', companyId: 'co-1', branchId: 'br-1',
  sessionId: 's1', deviceId: null, isPlatform: false, roles: ['Owner'],
  rights: ['*'], modules: [], pages: [], totpPending: false,
};

function fakeDb() {
  const calls: { sql: string; params: any[] }[] = [];
  const run = async (sql: string, params: any[] = []) => {
    calls.push({ sql: sql.replace(/\s+/g, ' '), params });
    return { rows: sql.includes('COUNT(*)') ? [{ n: 0 }] : [], rowCount: 0 };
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

describe('company staff never includes platform/other-company accounts', () => {
  it('listStaff filters by company and excludes platform-role holders', async () => {
    const db = fakeDb();
    await service(db).listStaff(owner);
    const call = db.calls[0];
    expect(call.sql).toContain('e.company_id = $2');
    expect(call.params).toEqual([false, 'co-1']);
    expect(call.sql).toContain('r.company_id IS NULL'); // platform-role exclusion
  });

  it('listBranches filters by company', async () => {
    const db = fakeDb();
    await service(db).listBranches(owner);
    expect(db.calls[0].sql).toContain('branches.company_id = $2');
    expect(db.calls[0].params).toEqual([false, 'co-1']);
  });

  it('staff mutations by id are company-scoped (cannot touch SaaS Admin)', async () => {
    const db = fakeDb();
    const svc = service(db);
    await expect(svc.resetStaffPassword(owner, 'saas-admin-id', 'new-password-1'))
      .rejects.toThrow('Staff member not found');
    await expect(svc.deleteStaff(owner, 'saas-admin-id', 'reason'))
      .rejects.toThrow('Staff member not found');
    await expect(svc.restoreStaff(owner, 'saas-admin-id'))
      .rejects.toThrow('Deleted staff member not found');
    for (const call of db.calls) {
      expect(call.sql).toContain('company_id =');
      expect(call.params).toContain('co-1');
    }
  });

  it('audit log list is company-scoped', async () => {
    const db = fakeDb();
    await service(db).listAuditLog(owner, {});
    expect(db.calls[0].sql).toContain('a.company_id = $10');
    expect(db.calls[1].sql).toContain('a.company_id = $8');
    expect(db.calls[0].params).toContain('co-1');
    expect(db.calls[1].params).toContain('co-1');
  });
});
