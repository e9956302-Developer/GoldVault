import { ConversionsService } from './conversions.service';

/**
 * Tenant isolation: RLS is enabled but not FORCEd and the app connects as
 * table owner, so conversions must scope every list/by-id query with an
 * explicit company_id and verify branch/party/product FK ownership.
 */

const user: any = {
  employeeId: 'emp-1', companyId: 'co-1', branchId: 'br-1',
  sessionId: 's1', deviceId: null, isPlatform: false, roles: ['Manager'],
  rights: ['gold_cast.create','gold_cast.post','gold_cast.return','gold_cast_jewellery.create','gold_cast_jewellery.post','gold_cast_jewellery.return','jewellery_order.create','jewellery_order.post','jewellery_order.return','jewellery_receive.create','jewellery_receive.post','jewellery_receive.return','old_gold_purchase.create','old_gold_purchase.post','old_gold_purchase.return','gold_cash.create','gold_cash.post','gold_cash.return','sales.create','sales.post','sales.return','sales.view','sales.print','stock_items.view','stock_items.add','stock_items.edit','stock_items.delete','stock_items.restore','sales.edit','sales.delete','sales.restore','sales.export','stock_items.print','stock_items.export','expenses.create','gold_conversion.create','gold_conversion.post','gold_conversion.return','stock_conversion.create','stock_conversion.post','stock_conversion.return','inter_branch_transfer.create','inter_branch_transfer.dispatch','inter_branch_transfer.receive','inter_branch_transfer.return','counter_transfer.create','counter_transfer.post','melting_refining.create','melting_refining.post','melting_refining.receive','melting_refining.return','melting_refining.close','repair_jobs.create','repair_jobs.status','repair_jobs.deliver','repair_jobs.return','workshop.create','workshop.post','workshop.return','workshop.close','workshop.charge_loss','parties.manage','products.manage','counters.manage','counters.verify','opening_balances.view','opening_balances.add','opening_balances.edit','opening_balances.delete','opening_balances.restore','opening_balances.print','opening_balances.export','opening_balances.post','opening_stock.view','opening_stock.add','opening_stock.edit','opening_stock.delete','opening_stock.restore','opening_stock.print','opening_stock.export','opening_stock.post','crm.manage','crm.send','sharing.manage','sharing.share','attachments.upload','hr_payroll.salary','hr_payroll.attendance','hr_payroll.advance','hr_payroll.bonus','hr_payroll.prepare','hr_payroll.finalise','hr_payroll.override','reports.templates','gold_rate.view','gold_rate.set','company_admin.manage','audit.view','dashboard.view'], modules: [], pages: [], totpPending: false,
};

type Handler = (sql: string, params: any[]) => any[] | undefined;

function fakeDb(handler: Handler = () => undefined) {
  const calls: { sql: string; params: any[] }[] = [];
  const run = async (sql: string, params: any[] = []) => {
    const flat = sql.replace(/\s+/g, ' ');
    // Deleted-reference guard queries: masters in these fakes are live.
    if (flat.includes('AS name FROM') && flat.includes('deleted_at IS NOT NULL')) return { rows: [], rowCount: 0 };
    if (flat.includes('AS ref_id FROM')) return { rows: [], rowCount: 0 };
    if (flat.startsWith('SELECT c.id FROM counter_sessions s JOIN cash_counters')) return { rows: [], rowCount: 0 };
    calls.push({ sql: flat, params });
    const rows = handler(flat, params);
    if (rows) return { rows, rowCount: rows.length };
    // FK ownership checks succeed by echoing the requested ids.
    if (flat.includes('ANY($2::uuid[])')) return { rows: params[1].map((id: string) => ({ id })), rowCount: params[1].length };
    if (flat.startsWith('INSERT')) return { rows: [{ id: 'new-1' }], rowCount: 1 };
    return { rows: [], rowCount: 0 };
  };
  return {
    calls,
    withTenant: jest.fn(async (_companyId: string, fn: any) => fn({ query: run })),
  };
}

function service(db: any) {
  return new ConversionsService(
    db as any,
    { log: jest.fn(async () => undefined) } as any,
    { allocate: jest.fn(async () => ({ companyDocNo: 'CV-2026-000001', branchSerialNo: 'CV-01-2026-000001' })) } as any,
    { applyPartyDelta: jest.fn(async () => undefined), applyStockDelta: jest.fn(async () => undefined) } as any,
  );
}

const conversionDto = {
  branchId: 'br-1', partyId: 'party-1', docDate: '2026-12-01',
  direction: 'G', convGold: '1', goldRate: '100',
};
const scDto = {
  branchId: 'br-1', docDate: '2026-12-01',
  outLines: [{ productId: 'prod-1', qty: '1', weight: '1' }],
  inLines: [{ productId: 'prod-2', qty: '1', weight: '1' }],
};

describe('conversions tenant isolation', () => {
  it('lists are scoped to the caller company (no branch filter needed)', async () => {
    for (const table of ['conversion_documents', 'stock_conversion_documents'] as const) {
      const db = fakeDb();
      await service(db).list(user, table, {});
      expect(db.calls[0].sql).toContain('company_id = $3');
      expect(db.calls[0].params).toContain('co-1');
    }
  });

  it('by-id fetch/post/return/delete/restore of a foreign document are refused', async () => {
    const db = fakeDb(); // every scoped lookup misses, as for another company
    const svc = service(db);
    await expect(svc.getConversion(user, 'foreign-1')).rejects.toThrow('Document not found');
    await expect(svc.getStockConversion(user, 'foreign-1')).rejects.toThrow('Document not found');
    await expect(svc.postConversion(user, 'foreign-1')).rejects.toThrow('Document not found');
    await expect(svc.postStockConversion(user, 'foreign-1')).rejects.toThrow('Document not found');
    await expect(svc.returnConversion(user, 'foreign-1', { docDate: '2026-12-02' })).rejects.toThrow('Original document not found');
    await expect(svc.returnStockConversion(user, 'foreign-1', { docDate: '2026-12-02' })).rejects.toThrow('Original document not found');
    await expect(svc.deleteConversion(user, 'foreign-1', 'reason')).rejects.toThrow('Document not found');
    await expect(svc.deleteStockConversion(user, 'foreign-1', 'reason')).rejects.toThrow('Document not found');
    await expect(svc.restoreConversion(user, 'foreign-1')).rejects.toThrow('Deleted document not found');
    await expect(svc.restoreStockConversion(user, 'foreign-1')).rejects.toThrow('Deleted document not found');
    await expect(svc.updateConversion(user, 'foreign-1', conversionDto)).rejects.toThrow('Document not found');
    await expect(svc.updateStockConversion(user, 'foreign-1', scDto)).rejects.toThrow('Document not found');
    for (const call of db.calls) {
      expect(call.sql).toContain('company_id');
      expect(call.params).toContain('co-1');
      expect(call.sql).not.toMatch(/^(INSERT|UPDATE|DELETE)/);
    }
  });

  it('create rejects a foreign branch or party before inserting', async () => {
    const foreignBranch = fakeDb((sql) => (sql.includes('FROM branches') ? [] : undefined));
    await expect(service(foreignBranch).createConversion(user, conversionDto))
      .rejects.toThrow('Branch not found in your company');
    expect(foreignBranch.calls.some((c) => c.sql.startsWith('INSERT'))).toBe(false);

    const foreignParty = fakeDb((sql) => (sql.includes('FROM parties') ? [] : undefined));
    await expect(service(foreignParty).createConversion(user, conversionDto))
      .rejects.toThrow('Party not found in your company');
    expect(foreignParty.calls.some((c) => c.sql.startsWith('INSERT'))).toBe(false);
    for (const call of foreignParty.calls) expect(call.params).toContain('co-1');
  });

  it('stock conversion create/update reject foreign products', async () => {
    const foreignProduct = fakeDb((sql) => (sql.includes('FROM products') ? [] : undefined));
    await expect(service(foreignProduct).createStockConversion(user, scDto))
      .rejects.toThrow('Product not found in your company');
    expect(foreignProduct.calls.some((c) => c.sql.startsWith('INSERT'))).toBe(false);

    const draft = fakeDb((sql) => {
      if (sql.includes('FROM stock_conversion_documents') && sql.includes('FOR UPDATE')) {
        return [{ id: 'doc-1', company_id: 'co-1', branch_id: 'br-1', status: 'draft', deleted_at: null }];
      }
      if (sql.includes('FROM products')) return [];
      return undefined;
    });
    await expect(service(draft).updateStockConversion(user, 'doc-1', scDto))
      .rejects.toThrow('Product not found in your company');
    expect(draft.calls.some((c) => c.sql.startsWith('UPDATE'))).toBe(false);
  });

  it('draft edit rejects a foreign party', async () => {
    const db = fakeDb((sql) => {
      if (sql.includes('FROM conversion_documents') && sql.includes('FOR UPDATE')) {
        return [{ id: 'doc-1', company_id: 'co-1', branch_id: 'br-1', status: 'draft', deleted_at: null }];
      }
      if (sql.includes('FROM parties')) return [];
      return undefined;
    });
    await expect(service(db).updateConversion(user, 'doc-1', conversionDto))
      .rejects.toThrow('Party not found in your company');
    expect(db.calls.some((c) => c.sql.startsWith('UPDATE'))).toBe(false);
  });

  it('own-company create still works and stamps the caller company', async () => {
    const db = fakeDb();
    const res = await service(db).createConversion(user, conversionDto);
    expect(res.id).toBe('new-1');
    const insert = db.calls.find((c) => c.sql.startsWith('INSERT INTO conversion_documents'))!;
    expect(insert.params[0]).toBe('co-1');
  });
});
