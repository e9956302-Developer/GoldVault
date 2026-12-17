import { ReadyMadeSalesService } from './readymadesales.service';

/**
 * Tenant isolation (Lane B1): RLS is ENABLEd, not FORCEd, and the app
 * connects as table owner, so only explicit company_id predicates isolate
 * tenants. These tests pin the company scope on every list, by-id gate,
 * tag lookup and foreign-key ownership assert in ready-made sales. The
 * fake db returns no rows (as a foreign tenant's rows must appear), so
 * by-id operations must fail as not-found and FK asserts must refuse.
 */

const user: any = {
  employeeId: 'emp-1', companyId: 'co-1', branchId: 'br-1',
  sessionId: 's1', deviceId: null, isPlatform: false, roles: ['Manager'],
  rights: ['gold_cast.create','gold_cast.post','gold_cast.return','gold_cast_jewellery.create','gold_cast_jewellery.post','gold_cast_jewellery.return','jewellery_order.create','jewellery_order.post','jewellery_order.return','jewellery_receive.create','jewellery_receive.post','jewellery_receive.return','old_gold_purchase.create','old_gold_purchase.post','old_gold_purchase.return','gold_cash.create','gold_cash.post','gold_cash.return','sales.create','sales.post','sales.return','sales.view','sales.print','stock_items.view','stock_items.add','stock_items.edit','stock_items.delete','stock_items.restore','sales.edit','sales.delete','sales.restore','sales.export','stock_items.print','stock_items.export','expenses.create','gold_conversion.create','gold_conversion.post','gold_conversion.return','stock_conversion.create','stock_conversion.post','stock_conversion.return','inter_branch_transfer.create','inter_branch_transfer.dispatch','inter_branch_transfer.receive','inter_branch_transfer.return','counter_transfer.create','counter_transfer.post','melting_refining.create','melting_refining.post','melting_refining.receive','melting_refining.return','melting_refining.close','repair_jobs.create','repair_jobs.status','repair_jobs.deliver','repair_jobs.return','workshop.create','workshop.post','workshop.return','workshop.close','workshop.charge_loss','parties.manage','products.manage','counters.manage','counters.verify','opening_balances.view','opening_balances.add','opening_balances.edit','opening_balances.delete','opening_balances.restore','opening_balances.print','opening_balances.export','opening_balances.post','opening_stock.view','opening_stock.add','opening_stock.edit','opening_stock.delete','opening_stock.restore','opening_stock.print','opening_stock.export','opening_stock.post','crm.manage','crm.send','sharing.manage','sharing.share','attachments.upload','hr_payroll.salary','hr_payroll.attendance','hr_payroll.advance','hr_payroll.bonus','hr_payroll.prepare','hr_payroll.finalise','hr_payroll.override','reports.templates','gold_rate.view','gold_rate.set','company_admin.manage','audit.view','dashboard.view'], modules: [], pages: [], totpPending: false,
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
    const rows = handler?.(flat) ?? (flat.includes('INSERT INTO') ? [{ id: 'new-1' }] : []);
    return { rows, rowCount: rows.length };
  };
  return {
    calls,
    withTenant: jest.fn(async (_companyId: string, fn: any) => fn({ query: run })),
  };
}

function service(db: any) {
  return new ReadyMadeSalesService(
    db as any,
    { log: jest.fn(), logDiff: jest.fn() } as any,
    { allocate: jest.fn(async () => ({ companyDocNo: 'SL-1', branchSerialNo: 'SL-B1-1' })) } as any,
    {
      applyStockDelta: jest.fn(), applyPartyDelta: jest.fn(), applyCounterMovement: jest.fn(),
    } as any,
  );
}

function expectAllScoped(db: any) {
  expect(db.calls.length).toBeGreaterThan(0);
  for (const call of db.calls) {
    expect(call.sql).toContain('company_id');
    expect(call.params).toContain('co-1');
  }
}

describe('ready-made sales tenant isolation', () => {
  it('listItems without a branch defaults to the caller company, never all tenants', async () => {
    const db = fakeDb();
    await service(db).listItems(user);
    expect(db.calls[0].sql).toContain('i.company_id = $4');
    expect(db.calls[0].params).toEqual([null, null, false, 'co-1']);
  });

  it('list without a branch defaults to the caller company, never all tenants', async () => {
    const db = fakeDb();
    await service(db).list(user, {});
    expect(db.calls[0].sql).toContain('d.company_id = $4');
    expect(db.calls[0].params).toEqual([null, null, false, 'co-1']);
  });

  it('getByTag is company-scoped', async () => {
    const db = fakeDb();
    await expect(service(db).getByTag(user, 'TAG-1')).rejects.toThrow('Tag not found');
    expect(db.calls[0].sql).toContain('i.tag_no = $1 AND i.company_id = $2');
    expect(db.calls[0].params).toEqual(['TAG-1', 'co-1']);
  });

  it('by-id gates refuse foreign rows (get/post/return/update/delete/restore, item delete/restore)', async () => {
    const db = fakeDb();
    const svc = service(db);
    await expect(svc.get(user, 'foreign-id')).rejects.toThrow('Document not found');
    await expect(svc.post(user, 'foreign-id')).rejects.toThrow('Document not found');
    await expect(svc.returnDocument(user, 'foreign-id', { docDate: '2026-12-14' }))
      .rejects.toThrow('Original document not found');
    await expect(svc.update(user, 'foreign-id', {
      docDate: '2026-12-14', receivedAmount: '0', lines: [{ stockItemId: 'item-1' }],
    })).rejects.toThrow('Document not found');
    await expect(svc.delete(user, 'foreign-id', 'reason')).rejects.toThrow('Document not found');
    await expect(svc.restore(user, 'foreign-id')).rejects.toThrow('Deleted document not found');
    await expect(svc.deleteItem(user, 'foreign-id', 'reason')).rejects.toThrow('Stock item not found');
    await expect(svc.restoreItem(user, 'foreign-id')).rejects.toThrow('Deleted stock item not found');
    expectAllScoped(db);
  });

  it('createTag refuses a foreign branch, then a foreign product', async () => {
    const dto = {
      branchId: 'br-foreign', productId: 'prod-1', tagNo: 'T1',
      grossWeight: '10', netWeight: '9', purity: '88', labour: '0', stoneCharges: '0',
    };
    const dbBranch = fakeDb();
    await expect(service(dbBranch).createTag(user, dto)).rejects.toThrow('Branch not found');
    expectAllScoped(dbBranch);

    const dbProduct = fakeDb((sql) => (sql.includes('FROM branches') ? [{ code: 'B1' }] : undefined));
    await expect(service(dbProduct).createTag(user, dto)).rejects.toThrow('Product not found');
    expectAllScoped(dbProduct);
  });

  it('create refuses foreign branch / party / counter session', async () => {
    const dto = {
      branchId: 'br-1', partyId: 'party-foreign', counterSessionId: 'sess-foreign',
      docDate: '2026-12-14', goldRate: '1000', receivedAmount: '0',
      lines: [{ stockItemId: 'item-1' }],
    };
    const dbBranch = fakeDb();
    await expect(service(dbBranch).create(user, dto)).rejects.toThrow('Branch not found');
    expectAllScoped(dbBranch);

    const dbParty = fakeDb((sql) => (sql.includes('FROM branches') ? [{ code: 'B1' }] : undefined));
    await expect(service(dbParty).create(user, dto)).rejects.toThrow('Customer not found');
    expectAllScoped(dbParty);

    const dbSession = fakeDb((sql) => {
      if (sql.includes('FROM branches')) return [{ code: 'B1' }];
      if (sql.includes('FROM parties')) return [{ id: 'party-foreign' }];
      return undefined;
    });
    await expect(service(dbSession).create(user, dto)).rejects.toThrow('Counter session not found');
    expectAllScoped(dbSession);
  });

  it('create refuses a foreign tagged item on a sale line', async () => {
    const db = fakeDb((sql) => (sql.includes('FROM branches') ? [{ code: 'B1' }] : undefined));
    await expect(service(db).create(user, {
      branchId: 'br-1', docDate: '2026-12-14', goldRate: '1000', receivedAmount: '0',
      lines: [{ stockItemId: 'item-foreign' }],
    })).rejects.toThrow('Tag not found: item-foreign');
    const itemCall = db.calls.find((c) => c.sql.includes('FROM stock_items'));
    expect(itemCall?.sql).toContain('company_id = $2');
    expect(itemCall?.params).toEqual(['item-foreign', 'co-1']);
  });
});
