import { PayrollService } from './payroll.service';

/**
 * Tenant isolation (Lane C2): RLS is ENABLEd, not FORCEd, and the API
 * connects as table owner, so only explicit company_id predicates isolate.
 * Pins the prepare employee selection (the $3 company_id predicate was
 * referenced but never bound), list/by-id gates on runs and payslip data,
 * and counter-session ownership at finalise.
 */

const user: any = {
  employeeId: 'emp-1', companyId: 'co-1', branchId: 'br-1',
  sessionId: 's1', deviceId: null, isPlatform: false, roles: ['Manager'],
  rights: ['gold_cast.create','gold_cast.post','gold_cast.return','gold_cast_jewellery.create','gold_cast_jewellery.post','gold_cast_jewellery.return','jewellery_order.create','jewellery_order.post','jewellery_order.return','jewellery_receive.create','jewellery_receive.post','jewellery_receive.return','old_gold_purchase.create','old_gold_purchase.post','old_gold_purchase.return','gold_cash.create','gold_cash.post','gold_cash.return','sales.create','sales.post','sales.return','sales.view','sales.print','stock_items.view','stock_items.add','stock_items.edit','stock_items.delete','stock_items.restore','sales.edit','sales.delete','sales.restore','sales.export','stock_items.print','stock_items.export','expenses.create','gold_conversion.create','gold_conversion.post','gold_conversion.return','stock_conversion.create','stock_conversion.post','stock_conversion.return','inter_branch_transfer.create','inter_branch_transfer.dispatch','inter_branch_transfer.receive','inter_branch_transfer.return','counter_transfer.create','counter_transfer.post','melting_refining.create','melting_refining.post','melting_refining.receive','melting_refining.return','melting_refining.close','repair_jobs.create','repair_jobs.status','repair_jobs.deliver','repair_jobs.return','workshop.create','workshop.post','workshop.return','workshop.close','workshop.charge_loss','parties.manage','products.manage','counters.manage','counters.verify','opening_balances.view','opening_balances.add','opening_balances.edit','opening_balances.delete','opening_balances.restore','opening_balances.print','opening_balances.export','opening_balances.post','opening_stock.view','opening_stock.add','opening_stock.edit','opening_stock.delete','opening_stock.restore','opening_stock.print','opening_stock.export','opening_stock.post','crm.manage','crm.send','sharing.manage','sharing.share','attachments.upload','hr_payroll.salary','hr_payroll.attendance','hr_payroll.advance','hr_payroll.bonus','hr_payroll.prepare','hr_payroll.finalise','hr_payroll.override','reports.templates','gold_rate.view','gold_rate.set','company_admin.manage','audit.view','dashboard.view'], modules: [], pages: [], totpPending: false,
};

function fakeDb(respond: (sql: string, params: any[]) => any[] = () => []) {
  const calls: { sql: string; params: any[] }[] = [];
  const run = async (sql: string, params: any[] = []) => {
    const flat = sql.replace(/\s+/g, ' ');
    // Deleted-reference guard queries: masters in these fakes are live.
    if (flat.includes('AS name FROM') && flat.includes('deleted_at IS NOT NULL')) return { rows: [], rowCount: 0 };
    if (flat.includes('AS ref_id FROM')) return { rows: [], rowCount: 0 };
    if (flat.startsWith('SELECT c.id FROM counter_sessions s JOIN cash_counters')) return { rows: [], rowCount: 0 };
    calls.push({ sql: flat, params });
    const rows = respond(flat, params);
    return { rows, rowCount: rows.length };
  };
  return {
    calls,
    platformQuery: jest.fn(async () => []),
    withTenant: jest.fn(async (_companyId: string, fn: any) => fn({ query: run })),
  };
}

function service(db: any) {
  return new PayrollService(
    db as any,
    { log: jest.fn() } as any,
    { allocate: jest.fn(async () => ({ companyDocNo: 'PAY-1', branchSerialNo: 'PAY-01-1' })) } as any,
    { applyCounterMovement: jest.fn() } as any,
    { notify: jest.fn(async () => []), emit: jest.fn() } as any,
  );
}

describe('payroll tenant isolation', () => {
  it('prepare binds the company into existing-run and employee selection', async () => {
    const db = fakeDb((sql) => {
      if (sql.includes('FROM branches')) return [{ id: 'br-1' }];
      if (sql.startsWith('INSERT INTO payroll_documents')) return [{ id: 'pay-1' }];
      return []; // no existing run, no employees
    });
    const res = await service(db).prepare(user, { branchId: 'br-1', month: '2026-12' });
    expect(res).toEqual({ id: 'pay-1', status: 'draft' });
    const existing = db.calls.find((c) => c.sql.includes('SELECT id, status FROM payroll_documents'))!;
    expect(existing.sql).toContain('company_id = $3');
    expect(existing.params).toEqual(['br-1', '2026-12-01', 'co-1']);
    const employees = db.calls.find((c) => c.sql.includes('FROM employees e'))!;
    // Regression: e.company_id = $3 was in the SQL with only two params bound.
    expect(employees.sql).toContain('e.company_id = $3');
    expect(employees.sql).toContain('salary_history');
    expect(employees.params).toEqual(['br-1', '2026-12-01', 'co-1']);
    const totals = db.calls.find((c) => c.sql.startsWith('UPDATE payroll_documents SET total_gross'))!;
    expect(totals.sql).toContain('company_id = $2');
    expect(totals.params).toEqual(['pay-1', 'co-1']);
  });

  it('prepare refuses a foreign branch', async () => {
    const db = fakeDb();
    await expect(service(db).prepare(user, { branchId: 'foreign-br', month: '2026-12' }))
      .rejects.toThrow('Branch not found');
    expect(db.calls.some((c) => c.sql.startsWith('INSERT INTO payroll_documents'))).toBe(false);
  });

  it('list is company-scoped and by-id gates refuse foreign runs', async () => {
    const db = fakeDb();
    const svc = service(db);
    await svc.list(user, {});
    await expect(svc.get(user, 'foreign')).rejects.toThrow('Payroll not found');
    await expect(svc.updateLines(user, 'foreign', { lines: [] })).rejects.toThrow('Payroll not found');
    await expect(svc.finalise(user, 'foreign', { counterSessionId: 'cs-1' })).rejects.toThrow('Payroll not found');
    await expect(svc.unfinalise(user, 'foreign')).rejects.toThrow('Payroll not found');
    await expect(svc.deleteDraft(user, 'foreign', 'reason')).rejects.toThrow('Payroll not found');
    await expect(svc.restore(user, 'foreign')).rejects.toThrow('Deleted payroll not found');
    for (const call of db.calls) {
      expect(call.sql).toContain('company_id =');
      expect(call.params).toContain('co-1');
    }
    const list = db.calls[0];
    expect(list.sql).toContain('d.company_id = $3');
    expect(list.sql).toContain('b.company_id = $3');
  });

  it('payslip lines join only caller-company employees', async () => {
    const db = fakeDb((sql) => {
      if (sql.includes('FROM payroll_documents')) return [{ id: 'pay-1', status: 'draft' }];
      if (sql.includes('FROM payroll_lines')) return [{ id: 'line-1', full_name: 'Own Employee' }];
      return [];
    });
    const res = await service(db).get(user, 'pay-1');
    expect(res.lines).toHaveLength(1);
    const lines = db.calls.find((c) => c.sql.includes('FROM payroll_lines'))!;
    expect(lines.sql).toContain('e.company_id = $2');
    expect(lines.params).toEqual(['pay-1', 'co-1']);
  });

  it('finalise refuses a foreign counter session before paying out', async () => {
    const db = fakeDb((sql) => {
      if (sql.includes('FROM payroll_documents')) {
        return [{ id: 'pay-1', status: 'draft', branch_id: 'br-1', month: '2026-12-01', total_net: '1000' }];
      }
      return []; // counter session not in co-1
    });
    const svc = service(db);
    await expect(svc.finalise(user, 'pay-1', { counterSessionId: 'foreign-cs' }))
      .rejects.toThrow('Counter session not found');
    const session = db.calls.find((c) => c.sql.includes('counter_sessions'))!;
    expect(session.sql).toContain('company_id = $2');
    expect(session.params).toEqual(['foreign-cs', 'co-1', 'emp-1']); // + employee for own-counter gate (0077)
  });
});
