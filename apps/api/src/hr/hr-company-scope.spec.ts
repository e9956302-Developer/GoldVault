import { HrService } from './hr.service';

/**
 * Tenant isolation (Lane C2): RLS is ENABLEd, not FORCEd, and the API
 * connects as table owner, so only explicit company_id predicates isolate.
 * These tests pin the company filter on HR lists/summaries, the by-id
 * gates, FK ownership on create/edit, biometric code matching inside the
 * caller's company only, and the attendance upsert conflict guard.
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
    platformQuery: jest.fn(async () => []), // no snapshot: biometric flag grandfathered on
    withTenant: jest.fn(async (_companyId: string, fn: any) => fn({ query: run })),
  };
}

function service(db: any) {
  return new HrService(
    db as any,
    { log: jest.fn() } as any,
    { allocate: jest.fn(async () => ({ companyDocNo: 'ADV-1', branchSerialNo: 'ADV-01-1' })) } as any,
    { applyCounterMovement: jest.fn() } as any,
  );
}

const branchOk = (sql: string) => (sql.includes('FROM branches') ? [{ id: 'br-1' }] : []);

describe('HR tenant isolation', () => {
  it('biometric import matches employee codes only within the caller company', async () => {
    const db = fakeDb(branchOk); // employee_code lookup finds nobody in co-1
    const res = await service(db).importAttendance(user, {
      branchId: 'br-1',
      rows: [{ employeeCode: 'BIO-7', date: '2026-12-01', status: 'present' }],
    });
    expect(res).toEqual({ written: 0, unmatched: ['BIO-7'] });
    const match = db.calls.find((c) => c.sql.includes('employee_code'))!;
    expect(match.sql).toContain('company_id = $2');
    expect(match.params).toEqual(['BIO-7', 'co-1']);
    expect(db.calls.some((c) => c.sql.includes('INSERT INTO attendance_records'))).toBe(false);
  });

  it('attendance upsert refuses a foreign employee and never inserts', async () => {
    const db = fakeDb(branchOk);
    await expect(service(db).upsertAttendance(user, {
      branchId: 'br-1',
      entries: [{ employeeId: 'foreign-emp', date: '2026-12-01', status: 'present' }],
    })).rejects.toThrow('Employee not found');
    expect(db.calls.some((c) => c.sql.includes('INSERT INTO attendance_records'))).toBe(false);
  });

  it('attendance upsert conflict update cannot overwrite a foreign row', async () => {
    const db = fakeDb((sql) => {
      if (sql.includes('FROM branches') || sql.includes('FROM employees')) return [{ id: 'x', branch_id: 'br-1' }];
      if (sql.includes('INSERT INTO attendance_records')) return []; // WHERE guard matched nothing
      return [];
    });
    await expect(service(db).upsertAttendance(user, {
      branchId: 'br-1',
      entries: [{ employeeId: 'emp-2', date: '2026-12-01', status: 'present' }],
    })).rejects.toThrow('Employee not found');
    const insert = db.calls.find((c) => c.sql.includes('INSERT INTO attendance_records'))!;
    expect(insert.sql).toContain('WHERE attendance_records.company_id = EXCLUDED.company_id');
    expect(insert.params[0]).toBe('co-1');
  });

  it('lists and summaries are company-scoped (incl. previously unbound params)', async () => {
    const db = fakeDb();
    const svc = service(db);
    await svc.listAdvances(user, {});
    await svc.listBonuses(user, {});
    await svc.dailyRecords(user, 'br-1', '2026-12');
    await svc.monthlySummary(user, 'br-1', '2026-12');
    await svc.monthLockState(user, 'br-1', '2026-12');
    await svc.outstandingAdvances(user);
    for (const call of db.calls) {
      expect(call.sql).toContain('company_id =');
      expect(call.params).toContain('co-1');
    }
    const daily = db.calls.find((c) => c.sql.includes('attendance_records a'))!;
    expect(daily.sql).toContain('a.company_id = $3');
    expect(daily.sql).toContain('e.company_id = $3');
    const lock = db.calls.find((c) => c.sql.includes('hr_month_locks'))!;
    expect(lock.sql).toContain('company_id = $3');
    const outstanding = db.calls.find((c) => c.sql.includes('advance_documents a'))!;
    expect(outstanding.sql).toContain('a.company_id = $2');
    expect(outstanding.sql).toContain('d.company_id = $2');
  });

  it('by-id gates refuse foreign advances/bonuses/salary records', async () => {
    const db = fakeDb(); // nothing found inside co-1
    const svc = service(db);
    await expect(svc.getAdvance(user, 'foreign')).rejects.toThrow('Document not found');
    await expect(svc.postAdvance(user, 'foreign')).rejects.toThrow('Document not found');
    await expect(svc.deleteAdvance(user, 'foreign', 'reason')).rejects.toThrow('Document not found');
    await expect(svc.restoreAdvance(user, 'foreign')).rejects.toThrow('Deleted document not found');
    await expect(svc.getBonus(user, 'foreign')).rejects.toThrow('Bonus not found');
    await expect(svc.deleteBonus(user, 'foreign', 'reason')).rejects.toThrow('Bonus not found');
    await expect(svc.restoreBonus(user, 'foreign')).rejects.toThrow('Deleted bonus not found');
    await expect(svc.salaryHistory(user, 'foreign')).rejects.toThrow('Employee not found');
    await expect(svc.setSalary(user, 'foreign', { monthlySalary: '1000', effectiveFrom: '2026-12-01' }))
      .rejects.toThrow('Employee not found');
    for (const call of db.calls) {
      expect(call.sql).toContain('company_id =');
      expect(call.params).toContain('co-1');
    }
  });

  it('create advance/bonus verify branch, employee and counter ownership', async () => {
    const db = fakeDb(branchOk); // branch own, employee foreign
    const svc = service(db);
    await expect(svc.createAdvance(user, {
      branchId: 'br-1', employeeId: 'foreign', docDate: '2026-12-01', amount: '500',
    })).rejects.toThrow('Employee not found');
    await expect(svc.createBonus(user, {
      branchId: 'br-1', employeeId: 'foreign', bonusDate: '2026-12-01', amount: '500', payMode: 'with_salary',
    })).rejects.toThrow('Employee not found');
    expect(db.calls.some((c) => c.sql.startsWith('INSERT INTO advance_documents'))).toBe(false);
    expect(db.calls.some((c) => c.sql.startsWith('INSERT INTO bonus_entries'))).toBe(false);

    const foreignBranch = fakeDb();
    await expect(service(foreignBranch).createAdvance(user, {
      branchId: 'foreign-br', employeeId: 'emp-2', docDate: '2026-12-01', amount: '500',
    })).rejects.toThrow('Branch not found');
  });

  it('month unlock deletes only the caller company lock', async () => {
    const db = fakeDb(branchOk);
    await service(db).setMonthLock(user, { branchId: 'br-1', month: '2026-12', locked: false });
    const del = db.calls.find((c) => c.sql.startsWith('DELETE FROM hr_month_locks'))!;
    expect(del.sql).toContain('company_id = $3');
    expect(del.params).toEqual(['br-1', '2026-12-01', 'co-1']);
  });
});
