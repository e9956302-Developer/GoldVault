import { MeltingService } from './melting.service';

/**
 * Tenant isolation (Lane B3): RLS is ENABLEd but not FORCEd and the app
 * connects as table owner, so explicit company_id predicates are the only
 * guard. These tests pin them on the list/summary, every by-id fetch and
 * mutation (post / receive / close / return / edit / delete / restore),
 * and caller-supplied FK ownership (branch / party / product). A foreign
 * id must behave exactly like a missing one: no read, no write, no
 * numbering, no posting.
 */

const user: any = {
  employeeId: 'emp-1', companyId: 'co-1', branchId: 'br-1',
  sessionId: 's1', deviceId: null, isPlatform: false, roles: ['Manager'],
  rights: ['gold_cast.create','gold_cast.post','gold_cast.return','gold_cast_jewellery.create','gold_cast_jewellery.post','gold_cast_jewellery.return','jewellery_order.create','jewellery_order.post','jewellery_order.return','jewellery_receive.create','jewellery_receive.post','jewellery_receive.return','old_gold_purchase.create','old_gold_purchase.post','old_gold_purchase.return','gold_cash.create','gold_cash.post','gold_cash.return','sales.create','sales.post','sales.return','sales.view','sales.print','stock_items.view','stock_items.add','stock_items.edit','stock_items.delete','stock_items.restore','sales.edit','sales.delete','sales.restore','sales.export','stock_items.print','stock_items.export','expenses.create','gold_conversion.create','gold_conversion.post','gold_conversion.return','stock_conversion.create','stock_conversion.post','stock_conversion.return','inter_branch_transfer.create','inter_branch_transfer.dispatch','inter_branch_transfer.receive','inter_branch_transfer.return','counter_transfer.create','counter_transfer.post','melting_refining.create','melting_refining.post','melting_refining.receive','melting_refining.return','melting_refining.close','repair_jobs.create','repair_jobs.status','repair_jobs.deliver','repair_jobs.return','workshop.create','workshop.post','workshop.return','workshop.close','workshop.charge_loss','parties.manage','products.manage','counters.manage','counters.verify','opening_balances.view','opening_balances.add','opening_balances.edit','opening_balances.delete','opening_balances.restore','opening_balances.print','opening_balances.export','opening_balances.post','opening_stock.view','opening_stock.add','opening_stock.edit','opening_stock.delete','opening_stock.restore','opening_stock.print','opening_stock.export','opening_stock.post','crm.manage','crm.send','sharing.manage','sharing.share','attachments.upload','hr_payroll.salary','hr_payroll.attendance','hr_payroll.advance','hr_payroll.bonus','hr_payroll.prepare','hr_payroll.finalise','hr_payroll.override','reports.templates','gold_rate.view','gold_rate.set','company_admin.manage','audit.view','dashboard.view'], modules: [], pages: [], totpPending: false,
};

/** Fake tenant client. `route(sql, params)` returns rows; default: none
 *  (i.e. every id is foreign/missing). All calls are captured. */
function fakeDb(route: (sql: string, params: any[]) => any[] = () => []) {
  const calls: { sql: string; params: any[] }[] = [];
  const run = async (sql: string, params: any[] = []) => {
    const flat = sql.replace(/\s+/g, ' ');
    // Deleted-reference guard queries: masters in these fakes are live.
    if (flat.includes('AS name FROM') && flat.includes('deleted_at IS NOT NULL')) return { rows: [], rowCount: 0 };
    if (flat.includes('AS ref_id FROM')) return { rows: [], rowCount: 0 };
    if (flat.startsWith('SELECT c.id FROM counter_sessions s JOIN cash_counters')) return { rows: [], rowCount: 0 };
    calls.push({ sql: flat, params });
    return { rows: route(flat, params), rowCount: 0 };
  };
  return {
    calls,
    withTenant: jest.fn(async (_companyId: string, fn: any) => fn({ query: run })),
  };
}

function service(db: any) {
  const numbering = { allocate: jest.fn(async () => ({ companyDocNo: 'ML-2026-000001', branchSerialNo: 'ML-01-2026-000001' })) };
  const posting = { applyStockDelta: jest.fn(), applyPartyDelta: jest.fn() };
  const svc = new MeltingService(db as any, { log: jest.fn() } as any, numbering as any, posting as any);
  return { svc, numbering, posting };
}

const line = { productId: 'prod-1', qty: '1', grossWeight: '10', purity: '88' };
const createDto = { branchId: 'br-1', partyId: 'party-1', returnProductId: 'prod-2', docDate: '2026-12-01', lines: [line] };

/** Rows for a fully-owned create: branch, party, both products, insert. */
function ownedCreate(sql: string, params: any[]) {
  if (sql.includes('FROM branches')) return [{ code: '01' }];
  if (sql.includes('FROM parties')) return [{ id: params[0] }];
  if (sql.includes('FROM products')) return (params[1] as string[]).map((id) => ({ id }));
  if (sql.includes('INSERT INTO melting_documents')) return [{ id: 'doc-1' }];
  return [];
}

describe('melting tenant isolation', () => {
  it('list (with receipt summary subqueries) is company-scoped, branch filter or not', async () => {
    const db = fakeDb();
    const { svc } = service(db);
    await svc.list(user);
    await svc.list(user, { branchId: 'br-foreign', status: 'open' });
    for (const call of db.calls) {
      expect(call.sql).toContain('d.company_id = $4');
      expect(call.sql).toContain('r.company_id = d.company_id');
      expect(call.sql).toContain('p.company_id = d.company_id');
      expect(call.params).toContain('co-1');
    }
  });

  it('get by id is company-scoped and a foreign job is not found', async () => {
    const db = fakeDb();
    await expect(service(db).svc.get(user, 'foreign-id')).rejects.toThrow('Document not found');
    expect(db.calls[0].sql).toContain('d.company_id = $2');
    expect(db.calls[0].params).toEqual(['foreign-id', 'co-1']);
  });

  it('by-id mutations (post/receive/close/return/edit/delete/restore) refuse a foreign job before any write', async () => {
    const db = fakeDb();
    const { svc, numbering, posting } = service(db);
    await expect(svc.post(user, 'foreign-id')).rejects.toThrow('Document not found');
    await expect(svc.addReceipt(user, 'foreign-id', { receiptDate: '2026-12-02', pureWeight: '5' }))
      .rejects.toThrow('Job not found');
    await expect(svc.close(user, 'foreign-id', {})).rejects.toThrow('Job not found');
    await expect(svc.returnDocument(user, 'foreign-id', { docDate: '2026-12-02' }))
      .rejects.toThrow('Original document not found');
    await expect(svc.update(user, 'foreign-id', { partyId: 'party-1', docDate: '2026-12-01', lines: [line] }))
      .rejects.toThrow('Document not found');
    await expect(svc.delete(user, 'foreign-id', 'reason')).rejects.toThrow('Document not found');
    await expect(svc.restore(user, 'foreign-id')).rejects.toThrow('Deleted document not found');
    for (const call of db.calls) {
      expect(call.sql).toContain('company_id =');
      expect(call.params).toContain('co-1');
      expect(call.sql).not.toMatch(/^(INSERT|UPDATE|DELETE)/);
    }
    expect(numbering.allocate).not.toHaveBeenCalled();
    expect(posting.applyStockDelta).not.toHaveBeenCalled();
    expect(posting.applyPartyDelta).not.toHaveBeenCalled();
  });

  it('create refuses a foreign branch, party or product before inserting', async () => {
    for (const foreign of ['branches', 'parties', 'products']) {
      const db = fakeDb((sql, params) =>
        sql.includes(`FROM ${foreign}`) ? [] : ownedCreate(sql, params));
      const { svc } = service(db);
      await expect(svc.create(user, createDto)).rejects.toThrow(/not found/i);
      expect(db.calls.some((c) => c.sql.startsWith('INSERT'))).toBe(false);
      for (const call of db.calls) expect(call.params).toContain('co-1');
    }
  });

  it('create defaults an omitted branch to the caller branch and stamps the caller company', async () => {
    const db = fakeDb(ownedCreate);
    const { svc } = service(db);
    const { branchId: _omitted, ...dto } = createDto;
    await expect(svc.create(user, dto)).resolves.toMatchObject({ id: 'doc-1', status: 'draft' });
    const branchCheck = db.calls.find((c) => c.sql.includes('FROM branches'))!;
    expect(branchCheck.params).toEqual(['br-1', 'co-1']);
    const insert = db.calls.find((c) => c.sql.includes('INSERT INTO melting_documents'))!;
    expect(insert.params.slice(0, 3)).toEqual(['co-1', 'br-1', 'party-1']);
  });

  it('receipt refuses a foreign product before numbering or posting', async () => {
    const db = fakeDb((sql) => {
      if (sql.includes('FROM melting_documents') && sql.includes('FOR UPDATE')) {
        return [{ id: 'job-1', company_id: 'co-1', branch_id: 'br-1', party_id: 'party-1', status: 'open', return_product_id: null, total_issued_pure: '9.0000' }];
      }
      return []; // product ownership check finds nothing
    });
    const { svc, numbering, posting } = service(db);
    await expect(svc.addReceipt(user, 'job-1', { receiptDate: '2026-12-02', productId: 'foreign-prod', pureWeight: '5' }))
      .rejects.toThrow('Product not found');
    expect(numbering.allocate).not.toHaveBeenCalled();
    expect(posting.applyStockDelta).not.toHaveBeenCalled();
    expect(db.calls.some((c) => c.sql.startsWith('INSERT'))).toBe(false);
  });

  it('draft edit refuses a foreign party/product before updating', async () => {
    const db = fakeDb((sql) => {
      if (sql.includes('FROM melting_documents') && sql.includes('FOR UPDATE')) {
        return [{ id: 'doc-1', company_id: 'co-1', branch_id: 'br-1', status: 'draft', is_return: false, deleted_at: null }];
      }
      return [];
    });
    const { svc } = service(db);
    await expect(svc.update(user, 'doc-1', { partyId: 'foreign-party', docDate: '2026-12-01', lines: [line] }))
      .rejects.toThrow('Party not found');
    expect(db.calls.some((c) => c.sql.startsWith('UPDATE') || c.sql.startsWith('DELETE'))).toBe(false);
  });
});
