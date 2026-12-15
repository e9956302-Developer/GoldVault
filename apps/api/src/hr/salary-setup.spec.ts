import { HrService } from './hr.service';
import { assertPanelAccess, isManagementRight } from '../auth/rights';

/** Salary Setup upgrade (owner plan 15 Dec 2026, flat salary): overview
 * totals, entry edit/delete/restore, bulk increment preview/apply,
 * paid-month protection, joining-date guard, action rights. */

const owner: any = {
  employeeId: 'own-1', companyId: 'co-1', branchId: 'br-1', sessionId: 's1',
  deviceId: null, isPlatform: false, roles: ['Owner'], rights: ['*'],
  revokedRights: [], modules: ['hr_payroll'], pages: [], totpPending: false,
};
const clerk = (rights: string[], revokedRights: string[] = []): any => ({
  ...owner, employeeId: 'emp-9', roles: ['Clerk'], rights, revokedRights,
});

function fakeDb(respond: (sql: string, params: any[]) => any[] = () => []) {
  const calls: { sql: string; params: any[] }[] = [];
  const run = async (sql: string, params: any[] = []) => {
    const flat = sql.replace(/\s+/g, ' ');
    calls.push({ sql: flat, params });
    const rows = respond(flat, params);
    return { rows, rowCount: rows.length };
  };
  return {
    calls,
    platformQuery: jest.fn(async () => []),
    withTenant: jest.fn(async (_c: string, fn: any) => fn({ query: run })),
  };
}
function service(db: any) {
  const audit = { log: jest.fn(async () => undefined), logDiff: jest.fn(async () => undefined) };
  const svc = new HrService(db as any, audit as any,
    { allocate: jest.fn() } as any, { applyCounterMovement: jest.fn() } as any);
  return { svc, audit };
}
const empRow = (sql: string) =>
  sql.includes('FROM employees') && sql.includes('branch_id') ? [{ id: 'emp-1', branch_id: 'br-1' }] : null;

describe('salary overview', () => {
  it('computes totals, average, unset count and last increment', async () => {
    const db = fakeDb((sql) => {
      if (sql.includes('LEFT JOIN LATERAL')) return [
        { employee_id: 'e1', full_name: 'Ali', branch_id: 'br-1', branch_name: 'Main', designation: null,
          is_active: true, joining_date: '2025-01-01', roles: 'Manager', entry_id: 's2',
          current_salary: '66000.00', effective_since: '2026-01-01', previous_salary: '60000.00' },
        { employee_id: 'e2', full_name: 'Bibi', branch_id: 'br-1', branch_name: 'Main', designation: null,
          is_active: true, joining_date: null, roles: null, entry_id: null,
          current_salary: null, effective_since: null, previous_salary: null },
        { employee_id: 'e3', full_name: 'Chen', branch_id: 'br-1', branch_name: 'Main', designation: null,
          is_active: true, joining_date: null, roles: 'Cashier', entry_id: 's3',
          current_salary: '44000.00', effective_since: '2026-06-01', previous_salary: null },
      ];
      return [];
    });
    const { svc } = service(db);
    const res: any = await svc.salaryOverview(owner, {});
    expect(res.summary).toEqual({
      employees_total: 3, employees_with_salary: 2, employees_without_salary: 1,
      total_monthly_burden: '110000.00', average_salary: '55000.00',
    });
    expect(res.rows[0].last_increment_rs).toBe('6000.00');
    expect(res.rows[0].last_increment_pct).toBe('10.00');
    expect(res.rows[1].salary_set).toBe(false);
    const q = db.calls.find((c) => c.sql.includes('LEFT JOIN LATERAL'))!;
    expect(q.sql).toContain('deleted_at IS NULL');
    expect(q.params).toContain('co-1');
  });
});

describe('paid-month + joining guards', () => {
  const base = (extra: (sql: string) => any[] | null) => fakeDb((sql) => {
    const e = extra(sql); if (e) return e;
    return empRow(sql) ?? [];
  });

  it('refuses effective date before joining date', async () => {
    const db = base((sql) => sql.includes('joining_date FROM employees')
      ? [{ joining_date: '2026-03-01' }] : null);
    const { svc } = service(db);
    await expect(svc.setSalary(owner, 'emp-1',
      { monthlySalary: '50000', effectiveFrom: '2026-02-01' }))
      .rejects.toThrow(/before the joining date/);
    expect(db.calls.some((c) => c.sql.includes('INSERT INTO salary_history'))).toBe(false);
  });

  it('paid month conflicts with figures until confirmed, then saves', async () => {
    const db = base((sql) => {
      if (sql.includes('joining_date FROM employees')) return [{ joining_date: null }];
      if (sql.includes('FROM payroll_documents')) return [{
        id: 'pay-1', status: 'finalised', month: '2026-11-01',
        company_doc_no: 'PAY-2026-1', monthly_salary: '60000.00', net_pay: '58000.00' }];
      if (sql.includes('INSERT INTO salary_history')) return [{ id: 'sal-1' }];
      return null;
    });
    const { svc } = service(db);
    const err: any = await svc.setSalary(owner, 'emp-1',
      { monthlySalary: '66000', effectiveFrom: '2026-11-15' }).catch((e) => e);
    expect(err.getStatus()).toBe(409);
    expect(err.getResponse()).toMatchObject({
      code: 'PAID_MONTH', month: '2026-11', payrollStatus: 'finalised',
      payrollMonthlySalary: '60000.00',
    });
    const ok: any = await svc.setSalary(owner, 'emp-1',
      { monthlySalary: '66000', effectiveFrom: '2026-11-15', confirmPaidMonth: true });
    expect(ok.id).toBe('sal-1');
    expect(ok.paidMonth.payrollStatus).toBe('finalised');
  });
});

describe('entry edit / delete / restore', () => {
  const entryDb = (deletedAt: any = null) => fakeDb((sql) => {
    if (sql.includes('FROM salary_history s')) return [{
      id: 'sal-1', employee_id: 'emp-1', branch_id: 'br-1', employee_name: 'Ali',
      monthly_salary: '60000.00', effective_from: '2026-01-01', note: null, deleted_at: deletedAt }];
    if (sql.includes('joining_date FROM employees')) return [{ joining_date: null }];
    if (sql.includes('effective_from <= CURRENT_DATE')) return [
      { monthly_salary: '55000.00', effective_from: '2025-01-01' }];
    return [];
  });

  it('edit audit-logs field diffs', async () => {
    const db = entryDb(); const { svc, audit } = service(db);
    await svc.updateSalaryEntry(owner, 'sal-1',
      { monthlySalary: '61000', effectiveFrom: '2026-01-01', note: 'correction' });
    expect(audit.logDiff).toHaveBeenCalledWith(expect.anything(), expect.anything(),
      expect.objectContaining({ monthly_salary: '60000.00' }),
      expect.objectContaining({ monthly_salary: '61000.00' }),
      ['monthly_salary', 'effective_from', 'note']);
  });

  it('delete needs reason, soft-deletes, current falls back', async () => {
    const db = entryDb(); const { svc } = service(db);
    await expect(svc.deleteSalaryEntry(owner, 'sal-1', '  ')).rejects.toThrow(/reason is required/);
    const res: any = await svc.deleteSalaryEntry(owner, 'sal-1', 'typing mistake');
    expect(res).toMatchObject({ deleted: true, currentSalary: '55000.00' });
    const upd = db.calls.find((c) => c.sql.includes('SET deleted_at = now()'))!;
    expect(upd.params).toContain('typing mistake');
    expect(upd.sql).toContain('company_id');
  });

  it('restore clears soft delete; live entry cannot restore', async () => {
    const db = entryDb('2026-12-01'); const { svc } = service(db);
    const res: any = await svc.restoreSalaryEntry(owner, 'sal-1');
    expect(res.restored).toBe(true);
    const db2 = entryDb(null); const { svc: svc2 } = service(db2);
    await expect(svc2.restoreSalaryEntry(owner, 'sal-1')).rejects.toThrow(/not found/);
  });
});

describe('bulk increment', () => {
  const bulkDb = () => fakeDb((sql) => {
    if (sql.includes('AS base_salary')) return [
      { id: 'e1', full_name: 'Ali', branch_id: 'br-1', joining_date: null, base_salary: '60000.00' },
      { id: 'e2', full_name: 'Bibi', branch_id: 'br-1', joining_date: null, base_salary: null },
      { id: 'e3', full_name: 'Chen', branch_id: 'br-1', joining_date: null, base_salary: '33333.33' },
    ];
    if (sql.includes('INSERT INTO salary_history')) return [{ id: 'new-1' }];
    return [];
  });

  it('preview computes percent old->new and skips unset, writes nothing', async () => {
    const db = bulkDb(); const { svc } = service(db);
    const res: any = await svc.bulkIncrement(owner, {
      mode: 'percent', value: '10', effectiveFrom: '2027-01-01', preview: true });
    expect(res.rows).toHaveLength(2);
    expect(res.rows[0]).toMatchObject({ old_salary: '60000.00', increase_rs: '6000.00', new_salary: '66000.00' });
    expect(res.rows[1].new_salary).toBe('36666.66');
    expect(res.skipped[0]).toMatchObject({ full_name: 'Bibi', reason: 'No salary set yet' });
    expect(db.calls.some((c) => c.sql.includes('INSERT INTO salary_history'))).toBe(false);
  });

  it('apply inserts one entry per employee with audit', async () => {
    const db = bulkDb(); const { svc, audit } = service(db);
    const res: any = await svc.bulkIncrement(owner, {
      mode: 'amount', value: '5000', effectiveFrom: '2027-01-01' });
    expect(res.applied).toHaveLength(2);
    expect(res.applied[0].new_salary).toBe('65000.00');
    expect(db.calls.filter((c) => c.sql.includes('INSERT INTO salary_history'))).toHaveLength(2);
    expect(audit.log).toHaveBeenCalledTimes(2);
  });
});

describe('action rights', () => {
  it('salary action rights are management rights; panel gate admits granted employee only', () => {
    expect(isManagementRight('hr_payroll.salary_setup.delete')).toBe(true);
    expect(() => assertPanelAccess(clerk(['hr_payroll.salary_setup.view']), 'GET', '/api/hr/salary/overview')).not.toThrow();
    expect(() => assertPanelAccess(clerk(['gold_cast.create']), 'GET', '/api/hr/salary/overview')).toThrow();
    expect(() => assertPanelAccess(owner, 'POST', '/api/hr/salary/bulk-increment')).not.toThrow();
  });

  it('Add-only clerk cannot delete; legacy hr_payroll.salary can; revoke wins', async () => {
    const db = fakeDb(() => []);
    const { svc } = service(db);
    await expect(svc.deleteSalaryEntry(
      clerk(['hr_payroll.salary_setup.add']), 'sal-1', 'x')).rejects.toThrow(/Missing right/);
    await expect(svc.deleteSalaryEntry(
      clerk(['hr_payroll.salary'], ['hr_payroll.salary_setup.delete']), 'sal-1', 'x'))
      .rejects.toThrow(/Missing right/);
    // legacy right passes the gate (fails later on missing entry, not rights)
    await expect(svc.deleteSalaryEntry(clerk(['hr_payroll.salary']), 'sal-1', 'x'))
      .rejects.toThrow(/not found/);
  });
});
