import { CountersService } from './counters.service';

/**
 * Tenant isolation (Lane C1): RLS is ENABLEd, not FORCEd, and the app
 * connects as table owner, so only explicit company_id predicates isolate
 * tenants (see company-admin/staff-company-scope.spec.ts). These tests pin
 * the company predicate on counter/session reads and writes, branch and
 * employee/counter FK ownership on insert (no cross-tenant counter-access
 * planting via employee_counters, which has no company_id of its own).
 */

const owner: any = {
  employeeId: 'owner-1', companyId: 'co-1', branchId: 'br-1',
  sessionId: 's1', deviceId: null, isPlatform: false, roles: ['Manager'],
  rights: ['gold_cast.create','gold_cast.post','gold_cast.return','gold_cast_jewellery.create','gold_cast_jewellery.post','gold_cast_jewellery.return','jewellery_order.create','jewellery_order.post','jewellery_order.return','jewellery_receive.create','jewellery_receive.post','jewellery_receive.return','old_gold_purchase.create','old_gold_purchase.post','old_gold_purchase.return','gold_cash.create','gold_cash.post','gold_cash.return','sales.create','sales.post','sales.return','sales.view','sales.print','stock_items.view','stock_items.add','stock_items.edit','stock_items.delete','stock_items.restore','sales.edit','sales.delete','sales.restore','sales.export','stock_items.print','stock_items.export','expenses.create','gold_conversion.create','gold_conversion.post','gold_conversion.return','stock_conversion.create','stock_conversion.post','stock_conversion.return','inter_branch_transfer.create','inter_branch_transfer.dispatch','inter_branch_transfer.receive','inter_branch_transfer.return','counter_transfer.create','counter_transfer.post','melting_refining.create','melting_refining.post','melting_refining.receive','melting_refining.return','melting_refining.close','repair_jobs.create','repair_jobs.status','repair_jobs.deliver','repair_jobs.return','workshop.create','workshop.post','workshop.return','workshop.close','workshop.charge_loss','parties.manage','products.manage','counters.manage','counters.verify','opening_balances.view','opening_balances.add','opening_balances.edit','opening_balances.delete','opening_balances.restore','opening_balances.print','opening_balances.export','opening_balances.post','opening_stock.view','opening_stock.add','opening_stock.edit','opening_stock.delete','opening_stock.restore','opening_stock.print','opening_stock.export','opening_stock.post','crm.manage','crm.send','sharing.manage','sharing.share','attachments.upload','hr_payroll.salary','hr_payroll.attendance','hr_payroll.advance','hr_payroll.bonus','hr_payroll.prepare','hr_payroll.finalise','hr_payroll.override','reports.templates','gold_rate.view','gold_rate.set','company_admin.manage','audit.view','dashboard.view'], modules: [], pages: [], totpPending: false,
};

function fakeDb(handler: (sql: string, params: any[]) => any[] = () => []) {
  const calls: { sql: string; params: any[] }[] = [];
  const run = async (sql: string, params: any[] = []) => {
    const flat = sql.replace(/\s+/g, ' ');
    // Deleted-reference guard queries: masters in these fakes are live.
    if (flat.includes('AS name FROM') && flat.includes('deleted_at IS NOT NULL')) return { rows: [], rowCount: 0 };
    if (flat.includes('AS ref_id FROM')) return { rows: [], rowCount: 0 };
    if (flat.startsWith('SELECT c.id FROM counter_sessions s JOIN cash_counters')) return { rows: [], rowCount: 0 };
    calls.push({ sql: flat, params });
    const rows = handler(flat, params);
    return { rows, rowCount: rows.length };
  };
  return {
    calls,
    withTenant: jest.fn(async (_companyId: string, fn: any) => fn({ query: run })),
    platformQuery: jest.fn(async (sql: string, params: any[] = []) => (await run(sql, params)).rows),
  };
}

function service(db: any) {
  return new CountersService(
    db as any,
    { log: jest.fn(), logDiff: jest.fn() } as any,
    { notify: jest.fn(async () => []), emit: jest.fn() } as any,
  );
}

describe('counters tenant isolation', () => {
  it('list is company-scoped, sessions/movements joined within the same company', async () => {
    const db = fakeDb();
    await service(db).list(owner);
    const sql = db.calls[0].sql;
    expect(sql).toContain('c.company_id = $4');
    expect(sql).toContain('os.company_id = c.company_id');
    expect(sql).toContain('m.company_id = c.company_id');
    expect(sql).toContain('ob.company_id = c.company_id');
    expect(db.calls[0].params).toContain('co-1');
  });

  it('session history is company-scoped', async () => {
    const db = fakeDb();
    await service(db).sessions(owner);
    expect(db.calls[0].sql).toContain('WHERE s.company_id = $1');
    expect(db.calls[0].sql).toContain('c.company_id = s.company_id');
    expect(db.calls[0].params).toEqual(['co-1', null, 'owner-1', true]); // management: all branches + own-counter flags (0077)
  });

  it('create refuses a branch from another company', async () => {
    const db = fakeDb(); // branch lookup finds nothing in co-1
    await expect(service(db).create({ ...owner, isPlatform: true, roles: ['SaaS Admin'] }, { companyId: 'co-1', branchId: 'foreign-branch', name: 'Counter 1' }))
      .rejects.toThrow('Branch not found');
    expect(db.calls[0].sql).toContain('FROM branches WHERE id = $1 AND company_id = $2');
    expect(db.calls[0].params).toEqual(['foreign-branch', 'co-1']);
    expect(db.calls.some((c) => c.sql.includes('INSERT INTO cash_counters'))).toBe(false);
  });

  it('assign refuses a foreign counter (no access planting)', async () => {
    const db = fakeDb();
    await expect(service(db).assign(owner, 'foreign-counter', 'emp-1'))
      .rejects.toThrow('Counter not found');
    expect(db.calls[0].sql).toContain('FROM cash_counters WHERE id = $1 AND company_id = $2');
    expect(db.calls.some((c) => c.sql.includes('INSERT INTO employee_counters'))).toBe(false);
  });

  it('assign refuses a foreign employee onto an own counter', async () => {
    const db = fakeDb((sql) => (sql.includes('FROM cash_counters') ? [{ id: 'ctr-1' }] : []));
    await expect(service(db).assign(owner, 'ctr-1', 'foreign-employee'))
      .rejects.toThrow('Employee not found');
    const emp = db.calls.find((c) => c.sql.includes('FROM employees'))!;
    expect(emp.sql).toContain('WHERE e.id = $1 AND e.company_id = $2');
    expect(emp.params).toEqual(['foreign-employee', 'co-1']);
    expect(db.calls.some((c) => c.sql.includes('INSERT INTO employee_counters'))).toBe(false);
  });

  it('by-id counter mutations are company-gated (foreign counter = not found)', async () => {
    const db = fakeDb();
    const svc = service(db);
    const admin = { ...owner, isPlatform: true, roles: ['SaaS Admin'] };
    await expect(svc.rename(admin, 'foreign-counter', 'New')).rejects.toThrow('Counter not found');
    await expect(svc.softDelete(admin, 'foreign-counter', 'reason')).rejects.toThrow('Counter not found');
    await expect(svc.restore(admin, 'foreign-counter')).rejects.toThrow('Deleted counter not found');
    for (const call of db.calls) {
      expect(call.sql).toContain('company_id');
      if (call.sql.includes('company_id = $')) expect(call.params).toContain('co-1');
    }
  });

  it('open refuses a foreign counter even for an Owner', async () => {
    const db = fakeDb();
    await expect(service(db).open(owner, 'foreign-counter', { openingGold: '0', openingCash: '0' }))
      .rejects.toThrow('Counter not found or not assigned to you');
    expect(db.calls[0].sql).toContain('c.company_id = $4');
    expect(db.calls[0].sql).toContain('b.company_id = c.company_id');
    expect(db.calls[0].params).toContain('co-1');
    expect(db.calls.some((c) => c.sql.includes('INSERT INTO counter_sessions'))).toBe(false);
  });

  it('close/verify/reject refuse a foreign session', async () => {
    const db = fakeDb();
    const svc = service(db);
    await expect(svc.close(owner, 'foreign-session', { countedGold: '0', countedCash: '0' }))
      .rejects.toThrow('Session not found');
    await expect(svc.verify(owner, 'foreign-session')).rejects.toThrow('Session not found');
    await expect(svc.rejectVerification(owner, 'foreign-session', 'recount'))
      .rejects.toThrow('Session not found');
    for (const call of db.calls) {
      expect(call.sql).toContain('company_id = $2');
      expect(call.params).toEqual(['foreign-session', 'co-1']);
    }
  });
});
