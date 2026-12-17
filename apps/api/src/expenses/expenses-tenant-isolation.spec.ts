import { ExpensesService } from './expenses.service';

/**
 * Tenant isolation (Lane B1): RLS is ENABLEd, not FORCEd, and the app
 * connects as table owner, so only explicit company_id predicates isolate
 * tenants. These tests pin the company scope on expense-type lists and
 * duplicate-name checks, document lists, every by-id gate, and the
 * foreign-key ownership asserts. The fake db returns no rows (as a
 * foreign tenant's rows must appear), so by-id operations must fail as
 * not-found and FK asserts must refuse.
 */

const user: any = {
  employeeId: 'emp-1', companyId: 'co-1', branchId: 'br-1',
  sessionId: 's1', deviceId: null, isPlatform: false, roles: ['Manager'],
  rights: ['gold_cast.create','gold_cast.post','gold_cast.return','gold_cast_jewellery.create','gold_cast_jewellery.post','gold_cast_jewellery.return','jewellery_order.create','jewellery_order.post','jewellery_order.return','jewellery_receive.create','jewellery_receive.post','jewellery_receive.return','old_gold_purchase.create','old_gold_purchase.post','old_gold_purchase.return','gold_cash.create','gold_cash.post','gold_cash.return','sales.create','sales.post','sales.return','sales.view','sales.print','stock_items.view','stock_items.add','stock_items.edit','stock_items.delete','stock_items.restore','sales.edit','sales.delete','sales.restore','sales.export','stock_items.print','stock_items.export','expenses.create','expenses.post','expenses.return','gold_expense.create','gold_expense.post','gold_expense.return','gold_conversion.create','gold_conversion.post','gold_conversion.return','stock_conversion.create','stock_conversion.post','stock_conversion.return','inter_branch_transfer.create','inter_branch_transfer.dispatch','inter_branch_transfer.receive','inter_branch_transfer.return','counter_transfer.create','counter_transfer.post','melting_refining.create','melting_refining.post','melting_refining.receive','melting_refining.return','melting_refining.close','repair_jobs.create','repair_jobs.status','repair_jobs.deliver','repair_jobs.return','workshop.create','workshop.post','workshop.return','workshop.close','workshop.charge_loss','parties.manage','products.manage','counters.manage','counters.verify','opening_balances.view','opening_balances.add','opening_balances.edit','opening_balances.delete','opening_balances.restore','opening_balances.print','opening_balances.export','opening_balances.post','opening_stock.view','opening_stock.add','opening_stock.edit','opening_stock.delete','opening_stock.restore','opening_stock.print','opening_stock.export','opening_stock.post','crm.manage','crm.send','sharing.manage','sharing.share','attachments.upload','hr_payroll.salary','hr_payroll.attendance','hr_payroll.advance','hr_payroll.bonus','hr_payroll.prepare','hr_payroll.finalise','hr_payroll.override','reports.templates','gold_rate.view','gold_rate.set','company_admin.manage','audit.view','dashboard.view'], modules: [], pages: [], totpPending: false,
};

function fakeDb(handler?: (sql: string) => any[] | undefined) {
  const calls: { sql: string; params: any[] }[] = [];
  const run = async (sql: string, params: any[] = []) => {
    const flat = sql.replace(/\s+/g, ' ');
    // Deleted-reference guard queries: masters in these fakes are live.
    if (flat.includes('AS name FROM') && flat.includes('deleted_at IS NOT NULL')) return { rows: [], rowCount: 0 };
    if (flat.includes('AS ref_id FROM')) return { rows: [], rowCount: 0 };
    if (flat.startsWith('SELECT c.id FROM counter_sessions s JOIN cash_counters')) return { rows: [], rowCount: 0 };
    calls.push({ sql: flat, params });
    const rows = handler?.(flat)
      ?? (flat.includes('COUNT(*)') ? [{ n: 0 }] : flat.includes('INSERT INTO') ? [{ id: 'new-1' }] : []);
    return { rows, rowCount: rows.length };
  };
  return {
    calls,
    withTenant: jest.fn(async (_companyId: string, fn: any) => fn({ query: run })),
  };
}

function service(db: any) {
  return new ExpensesService(
    db as any,
    { log: jest.fn(), logDiff: jest.fn() } as any,
    { allocate: jest.fn(async () => ({ companyDocNo: 'EXP-1', branchSerialNo: 'EXP-B1-1' })) } as any,
    { applyCounterMovement: jest.fn() } as any,
  );
}

function expectAllScoped(db: any) {
  expect(db.calls.length).toBeGreaterThan(0);
  for (const call of db.calls) {
    expect(call.sql).toContain('company_id');
    expect(call.params).toContain('co-1');
  }
}

describe('expenses tenant isolation', () => {
  it('listTypes and document lists default to the caller company, never all tenants', async () => {
    const db = fakeDb();
    const svc = service(db);
    await svc.listTypes(user);
    await svc.list(user, 'expense_documents', {});
    await svc.list(user, 'gold_expense_documents', {});
    expect(db.calls[0].sql).toContain('company_id = $2');
    expect(db.calls[0].params).toEqual([false, 'co-1']);
    expect(db.calls[1].sql).toContain('d.company_id = $3');
    expect(db.calls[1].params).toEqual([null, false, 'co-1']);
    expect(db.calls[2].sql).toContain('d.company_id = $3');
    expect(db.calls[2].params).toEqual([null, false, 'co-1']);
  });

  it('expense-type duplicate-name check is company-scoped', async () => {
    const db = fakeDb();
    await service(db).createType(user, { name: 'Rent' });
    expect(db.calls[0].sql).toContain('company_id = $2 AND name = $1');
    expect(db.calls[0].params).toEqual(['Rent', 'co-1']);
  });

  it('expense-type by-id gates refuse foreign rows (rename/delete/restore)', async () => {
    const db = fakeDb();
    const svc = service(db);
    await expect(svc.renameType(user, 'foreign-id', 'Rent')).rejects.toThrow('Expense type not found');
    await expect(svc.deleteType(user, 'foreign-id', 'reason')).rejects.toThrow('Expense type not found');
    await expect(svc.restoreType(user, 'foreign-id')).rejects.toThrow('Deleted expense type not found');
    expectAllScoped(db);
  });

  it('document by-id gates refuse foreign rows (get/post/return/update/delete/restore, both tables)', async () => {
    const db = fakeDb();
    const svc = service(db);
    await expect(svc.getExpense(user, 'foreign-id')).rejects.toThrow('Document not found');
    await expect(svc.postExpense(user, 'foreign-id')).rejects.toThrow('Document not found');
    await expect(svc.returnExpense(user, 'foreign-id', { docDate: '2026-12-14' }))
      .rejects.toThrow('Original document not found');
    await expect(svc.updateExpense(user, 'foreign-id', { docDate: '2026-12-14', amount: '10' }))
      .rejects.toThrow('Document not found');
    await expect(svc.deleteExpense(user, 'foreign-id', 'reason')).rejects.toThrow('Document not found');
    await expect(svc.restoreExpense(user, 'foreign-id')).rejects.toThrow('Deleted document not found');
    await expect(svc.getGoldExpense(user, 'foreign-id')).rejects.toThrow('Document not found');
    await expect(svc.postGoldExpense(user, 'foreign-id')).rejects.toThrow('Document not found');
    await expect(svc.returnGoldExpense(user, 'foreign-id', { docDate: '2026-12-14' }))
      .rejects.toThrow('Original document not found');
    await expect(svc.updateGoldExpense(user, 'foreign-id', { docDate: '2026-12-14', goldWeight: '1' }))
      .rejects.toThrow('Document not found');
    await expect(svc.deleteGoldExpense(user, 'foreign-id', 'reason')).rejects.toThrow('Document not found');
    await expect(svc.restoreGoldExpense(user, 'foreign-id')).rejects.toThrow('Deleted document not found');
    expectAllScoped(db);
  });

  it('create refuses foreign branch / expense type / counter session', async () => {
    const dto = {
      branchId: 'br-1', expenseTypeId: 'type-foreign', counterSessionId: 'sess-foreign',
      docDate: '2026-12-14', amount: '10',
    };
    const dbBranch = fakeDb();
    await expect(service(dbBranch).createExpense(user, dto)).rejects.toThrow('Branch not found');
    expectAllScoped(dbBranch);

    const dbType = fakeDb((sql) => (sql.includes('FROM branches') ? [{ code: 'B1' }] : undefined));
    await expect(service(dbType).createExpense(user, dto)).rejects.toThrow('Expense type not found');
    expectAllScoped(dbType);

    const dbSession = fakeDb((sql) => {
      if (sql.includes('FROM branches')) return [{ code: 'B1' }];
      if (sql.includes('FROM expense_types')) return [{ id: 'type-foreign' }];
      return undefined;
    });
    await expect(service(dbSession).createGoldExpense(user, { ...dto, goldWeight: '1' }))
      .rejects.toThrow('Counter session not found');
    expectAllScoped(dbSession);
  });
});
