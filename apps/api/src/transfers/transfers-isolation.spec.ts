import { TransfersService } from './transfers.service';

/**
 * Tenant isolation: RLS is enabled but not FORCEd and the app connects as
 * table owner, so transfers must scope every list/by-id query with an
 * explicit company_id and verify branch/product/counter-session FK
 * ownership (sessions must belong to the caller company and branch).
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

function service(db: any, posting: any = {}) {
  return new TransfersService(
    db as any,
    { log: jest.fn(async () => undefined) } as any,
    { allocate: jest.fn(async () => ({ companyDocNo: 'TR-2026-000001', branchSerialNo: 'TR-01-2026-000001' })) } as any,
    {
      applyStockDelta: jest.fn(async () => undefined),
      applyCounterMovement: jest.fn(async () => undefined),
      ...posting,
    } as any,
  );
}

const transferDto = {
  fromBranchId: 'br-1', toBranchId: 'br-2', docDate: '2026-12-01',
  lines: [{ productId: 'prod-1', qty: '1', weight: '1' }],
};
const counterDto = {
  fromSessionId: 'sess-1', toSessionId: 'sess-2', docDate: '2026-12-01',
  goldWeight: '1', cashAmount: '0',
};
const openSessions = [
  { id: 'sess-1', branch_id: 'br-1', closed_at: null },
  { id: 'sess-2', branch_id: 'br-1', closed_at: null },
];

describe('transfers tenant isolation', () => {
  it('lists are scoped to the caller company (no branch filter needed)', async () => {
    const db = fakeDb();
    const svc = service(db);
    await svc.listTransfers(user, {});
    await svc.listCounterTransfers(user, {});
    for (const call of db.calls) {
      expect(call.sql).toContain('d.company_id = $3');
      expect(call.params).toContain('co-1');
    }
    // Joined branches/sessions/counters are company-matched too.
    expect(db.calls[0].sql).toContain('fb.company_id = d.company_id');
    expect(db.calls[1].sql).toContain('fs.company_id = d.company_id');
    expect(db.calls[1].sql).toContain('fs.branch_id = d.branch_id');
  });

  it('by-id fetch/mutations of a foreign transfer are refused', async () => {
    const db = fakeDb(); // every scoped lookup misses, as for another company
    const svc = service(db);
    await expect(svc.getTransfer(user, 'foreign-1')).rejects.toThrow('Document not found');
    await expect(svc.dispatch(user, 'foreign-1')).rejects.toThrow('Document not found');
    await expect(svc.receive(user, 'foreign-1', { lines: [] })).rejects.toThrow('Document not found');
    await expect(svc.returnDocument(user, 'foreign-1', { docDate: '2026-12-02' })).rejects.toThrow('Original document not found');
    await expect(svc.updateTransfer(user, 'foreign-1', transferDto)).rejects.toThrow('Document not found');
    await expect(svc.deleteTransfer(user, 'foreign-1', 'reason')).rejects.toThrow('Document not found');
    await expect(svc.restoreTransfer(user, 'foreign-1')).rejects.toThrow('Deleted document not found');
    await expect(svc.getCounterTransfer(user, 'foreign-1')).rejects.toThrow('Document not found');
    await expect(svc.postCounterTransfer(user, 'foreign-1')).rejects.toThrow('Document not found');
    await expect(svc.updateCounterTransfer(user, 'foreign-1', counterDto)).rejects.toThrow('Document not found');
    await expect(svc.deleteCounterTransfer(user, 'foreign-1', 'reason')).rejects.toThrow('Document not found');
    await expect(svc.restoreCounterTransfer(user, 'foreign-1')).rejects.toThrow('Deleted document not found');
    for (const call of db.calls) {
      expect(call.sql).toContain('company_id');
      expect(call.params).toContain('co-1');
      expect(call.sql).not.toMatch(/^(INSERT|UPDATE|DELETE)/);
    }
  });

  it('create rejects foreign branches or products before inserting', async () => {
    const foreignBranch = fakeDb((sql) => (sql.includes('FROM branches') ? [] : undefined));
    await expect(service(foreignBranch).create(user, transferDto))
      .rejects.toThrow('Branch not found in your company');
    expect(foreignBranch.calls.some((c) => c.sql.startsWith('INSERT'))).toBe(false);

    const foreignProduct = fakeDb((sql) => (sql.includes('FROM products') ? [] : undefined));
    await expect(service(foreignProduct).create(user, transferDto))
      .rejects.toThrow('Product not found in your company');
    expect(foreignProduct.calls.some((c) => c.sql.startsWith('INSERT'))).toBe(false);
  });

  it('draft edit rejects foreign branches/products', async () => {
    const db = fakeDb((sql) => {
      if (sql.includes('FROM transfer_documents') && sql.includes('FOR UPDATE')) {
        return [{ id: 'doc-1', company_id: 'co-1', from_branch_id: 'br-1', status: 'draft', is_return: false, deleted_at: null }];
      }
      if (sql.includes('FROM branches')) return [];
      return undefined;
    });
    await expect(service(db).updateTransfer(user, 'doc-1', transferDto))
      .rejects.toThrow('Branch not found in your company');
    expect(db.calls.some((c) => c.sql.startsWith('UPDATE'))).toBe(false);
  });

  it('counter transfer create rejects foreign counter sessions', async () => {
    const db = fakeDb(); // session lookup is company-scoped, so foreign ids miss
    await expect(service(db).createCounterTransfer(user, counterDto))
      .rejects.toThrow('Both counter sessions must exist in your company');
    const lookup = db.calls[0];
    expect(lookup.sql).toContain('cs.company_id = $2');
    expect(lookup.sql).toContain('b.company_id = cs.company_id');
    expect(lookup.sql).toContain('cc.company_id = cs.company_id');
    expect(lookup.sql).toContain('cc.branch_id = cs.branch_id');
    expect(lookup.params).toContain('co-1');
    expect(db.calls.some((c) => c.sql.startsWith('INSERT'))).toBe(false);
  });

  it('counter transfer create rejects a foreign corrected document', async () => {
    const db = fakeDb((sql) => (sql.includes('FROM counter_sessions') ? openSessions : undefined));
    await expect(service(db).createCounterTransfer(user, { ...counterDto, correctsDocumentId: 'foreign-1' }))
      .rejects.toThrow('Corrected document not found in your company');
    expect(db.calls.some((c) => c.sql.startsWith('INSERT'))).toBe(false);
  });

  it('counter transfer post re-verifies stored sessions belong to the caller company/branch', async () => {
    const posting = { applyCounterMovement: jest.fn(async () => undefined) };
    const db = fakeDb((sql) => {
      if (sql.includes('FROM counter_transfer_documents') && sql.includes('FOR UPDATE')) {
        return [{
          id: 'doc-1', company_id: 'co-1', branch_id: 'br-1', status: 'draft',
          from_session_id: 'sess-1', to_session_id: 'sess-2',
          doc_date: '2026-12-01', gold_weight: '1', cash_amount: '0', deleted_at: null,
        }];
      }
      return undefined; // sessions are foreign: scoped lookup misses
    });
    await expect(service(db, posting).postCounterTransfer(user, 'doc-1'))
      .rejects.toThrow('Both counter sessions must exist in your company');
    expect(posting.applyCounterMovement).not.toHaveBeenCalled();
    expect(db.calls.some((c) => c.sql.startsWith('UPDATE'))).toBe(false);
  });

  it('own-company counter transfer create still works and stamps the caller company', async () => {
    const db = fakeDb((sql) => (sql.includes('FROM counter_sessions') ? openSessions : undefined));
    const res = await service(db).createCounterTransfer(user, counterDto);
    expect(res.id).toBe('new-1');
    const insert = db.calls.find((c) => c.sql.startsWith('INSERT INTO counter_transfer_documents'))!;
    expect(insert.params[0]).toBe('co-1');
    expect(insert.params[1]).toBe('br-1'); // branch derived from the verified sessions
  });
});
