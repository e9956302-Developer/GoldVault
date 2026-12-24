import { PartiesService } from './parties.service';

/**
 * Tenant isolation (Lane C1): RLS is ENABLEd, not FORCEd, and the app
 * connects as table owner, so only explicit company_id predicates isolate
 * tenants (see company-admin/staff-company-scope.spec.ts). These tests pin
 * the company predicate on every parties read/write, including by-id gates
 * and the opening-balance branch FK.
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
    calls.push({ sql: flat, params });
    const rows = flat.includes('INSERT INTO doc_counters') ? [{ last_no: 1 }] : handler(flat, params);
    return { rows, rowCount: rows.length };
  };
  return {
    calls,
    withTenant: jest.fn(async (_companyId: string, fn: any) => fn({ query: run })),
  };
}

function service(db: any) {
  return new PartiesService(
    db as any,
    { log: jest.fn(), logDiff: jest.fn() } as any,
    { recordPartyOpening: jest.fn() } as any,
  );
}

describe('parties tenant isolation', () => {
  it('list is company-scoped, balances joined within the same company', async () => {
    const db = fakeDb();
    await service(db).list(owner);
    expect(db.calls[0].sql).toContain('p.company_id = $5');
    expect(db.calls[0].sql).toContain('b.company_id = p.company_id');
    expect(db.calls[0].params).toContain('co-1');
  });

  it('summary aggregates only the caller company', async () => {
    const db = fakeDb(() => [{ total: 0 }]);
    await service(db).summary(owner);
    expect(db.calls[0].sql).toContain('WHERE p.company_id = $1');
    expect(db.calls[0].sql).toContain('b.company_id = p.company_id');
    expect(db.calls[0].params).toEqual(['co-1']);
  });

  it('by-id mutations are company-gated (foreign party = not found)', async () => {
    const db = fakeDb();
    const svc = service(db);
    await expect(svc.update(owner, 'foreign-party', { name: 'X' })).rejects.toThrow('Party not found');
    await expect(svc.softDelete(owner, 'foreign-party', 'reason')).rejects.toThrow('Party not found');
    await expect(svc.restore(owner, 'foreign-party')).rejects.toThrow('Deleted party not found');
    for (const call of db.calls) {
      expect(call.sql).toContain('company_id =');
      expect(call.params).toContain('co-1');
    }
  });

  it('history is company-scoped', async () => {
    const db = fakeDb();
    await service(db).history(owner, 'foreign-party');
    expect(db.calls[0].sql).toContain('a.company_id = $2');
    expect(db.calls[0].params).toEqual(['foreign-party', 'co-1']);
  });

  it('create stamps the caller company on party and balance rows', async () => {
    const db = fakeDb((sql) => (sql.includes('INSERT INTO parties') ? [{ id: 'p1' }] : []));
    await service(db).create(owner, { name: 'Ali', is_customer: true });
    const insert = db.calls.find((c) => c.sql.includes('INSERT INTO parties'))!;
    expect(insert.params[0]).toBe('co-1');
    const balance = db.calls.find((c) => c.sql.includes('INSERT INTO party_balances'))!;
    expect(balance.params).toEqual(['p1', 'co-1']);
  });

  it('opening balance refuses a branch outside the caller company', async () => {
    const db = fakeDb(); // branch lookup finds nothing in co-1
    await expect(
      service(db).create(owner, { name: 'Ali', opening: { gold: '-5' } }),
    ).rejects.toThrow('Branch not found');
    expect(db.calls[0].sql).toContain('FROM branches WHERE id = $1 AND company_id = $2');
    expect(db.calls.some((c) => c.sql.includes('INSERT INTO parties'))).toBe(false);
  });
});
