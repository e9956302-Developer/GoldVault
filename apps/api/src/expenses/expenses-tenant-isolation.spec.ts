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
  sessionId: 's1', deviceId: null, isPlatform: false, roles: ['Owner'],
  rights: ['*'], modules: [], pages: [], totpPending: false,
};

function fakeDb(handler?: (sql: string) => any[] | undefined) {
  const calls: { sql: string; params: any[] }[] = [];
  const run = async (sql: string, params: any[] = []) => {
    const flat = sql.replace(/\s+/g, ' ');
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
