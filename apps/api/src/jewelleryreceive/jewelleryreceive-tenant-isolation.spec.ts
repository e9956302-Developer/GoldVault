import { JewelleryReceiveService } from './jewelleryreceive.service';

/**
 * Tenant isolation (RLS is ENABLEd, not FORCEd, and the app connects as
 * table owner, so RLS scopes nothing): every list, by-id read/write and
 * client-supplied FK (branch/party/product/counter session) must carry an
 * explicit company_id = user.companyId scope. The fake below emulates the
 * database: a document row comes back only when the query's parameters
 * include the document's own company — an unscoped by-id query would leak
 * company 2's document to company 1 and fail these tests.
 */

const user: any = {
  employeeId: 'emp-1', companyId: 'co-1', branchId: 'br-1',
  sessionId: 's1', deviceId: null, isPlatform: false, roles: ['Manager'],
  rights: ['gold_cast.create','gold_cast.post','gold_cast.return','gold_cast_jewellery.create','gold_cast_jewellery.post','gold_cast_jewellery.return','jewellery_order.create','jewellery_order.post','jewellery_order.return','jewellery_receive.create','jewellery_receive.post','jewellery_receive.return','old_gold_purchase.create','old_gold_purchase.post','old_gold_purchase.return','gold_cash.create','gold_cash.post','gold_cash.return','sales.create','sales.post','sales.return','sales.view','sales.print','stock_items.view','stock_items.add','stock_items.edit','stock_items.delete','stock_items.restore','sales.edit','sales.delete','sales.restore','sales.export','stock_items.print','stock_items.export','expenses.create','gold_conversion.create','gold_conversion.post','gold_conversion.return','stock_conversion.create','stock_conversion.post','stock_conversion.return','inter_branch_transfer.create','inter_branch_transfer.dispatch','inter_branch_transfer.receive','inter_branch_transfer.return','counter_transfer.create','counter_transfer.post','melting_refining.create','melting_refining.post','melting_refining.receive','melting_refining.return','melting_refining.close','repair_jobs.create','repair_jobs.status','repair_jobs.deliver','repair_jobs.return','workshop.create','workshop.post','workshop.return','workshop.close','workshop.charge_loss','parties.manage','products.manage','counters.manage','counters.verify','opening_balances.view','opening_balances.add','opening_balances.edit','opening_balances.delete','opening_balances.restore','opening_balances.print','opening_balances.export','opening_balances.post','opening_stock.view','opening_stock.add','opening_stock.edit','opening_stock.delete','opening_stock.restore','opening_stock.print','opening_stock.export','opening_stock.post','crm.manage','crm.send','sharing.manage','sharing.share','attachments.upload','hr_payroll.salary','hr_payroll.attendance','hr_payroll.advance','hr_payroll.bonus','hr_payroll.prepare','hr_payroll.finalise','hr_payroll.override','reports.templates','gold_rate.view','gold_rate.set','company_admin.manage','audit.view','dashboard.view'], modules: [], pages: [], totpPending: false,
};

const OWNERS: Record<string, Record<string, string>> = {
  branches: { 'br-1': 'co-1', 'br-2': 'co-2' },
  parties: { 'party-1': 'co-1', 'party-2': 'co-2' },
  counter_sessions: { 'sess-1': 'co-1', 'sess-2': 'co-2' },
  products: { 'prod-1': 'co-1', 'prod-2': 'co-2' },
};

function docRow(id: string, companyId: string, over: any = {}) {
  return {
    id, company_id: companyId, branch_id: companyId === 'co-1' ? 'br-1' : 'br-2',
    party_id: companyId === 'co-1' ? 'party-1' : 'party-2',
    doc_date: '2026-12-01', status: 'draft', gold_rate: '20000', sale_return: false,
    order_ref: null, paid_gold: '0', paid_amount: '0', paid_labour: '0',
    counter_session_id: null, narration: null, is_return: false, deleted_at: null,
    company_doc_no: 'JR-2026-000001', posted_gold_delta: '-10', posted_amount_delta: '0',
    ...over,
  };
}

function fakeDb(docs: Record<string, any> = {}) {
  const calls: { sql: string; params: any[] }[] = [];
  const run = async (sqlRaw: string, params: any[] = []) => {
    const sql = sqlRaw.replace(/\s+/g, ' ');
    calls.push({ sql, params });
    const own = sql.match(/FROM (branches|parties|counter_sessions|products) WHERE id = \$1/);
    if (own) {
      const table = own[1];
      if (OWNERS[table][params[0]] !== params[1]) return { rows: [] };
      return { rows: [table === 'branches' ? { id: params[0], code: 'BR1' }
        : table === 'products' ? { mul_factor: '0', div_factor: '96' } : { id: params[0] }] };
    }
    if (sql.includes('INSERT INTO jewellery_receive_documents')) return { rows: [{ id: 'jr-new' }] };
    if (sql.includes('original_document_id = $1')) return { rows: [] };
    if (sql.includes('line_count')) return { rows: [] }; // list
    if (/FROM jewellery_receive_documents( d)? WHERE (d\.)?id = \$1/.test(sql)) {
      const doc = docs[params[0]];
      // Emulate the DB: scoped query (company in params) only matches its
      // own company; an unscoped query would return the foreign row.
      if (!doc) return { rows: [] };
      if (params.length > 1 && !params.includes(doc.company_id)) return { rows: [] };
      return { rows: [doc] };
    }
    if (sql.includes('FROM jewellery_receive_lines')) {
      if (sql.includes('SUM(')) return { rows: [{ cast_weight: '10', net_weight: '10' }] };
      return { rows: [{ product_id: 'prod-1', cast_weight: '10', no_of_pieces: '1', mul_factor: '0',
        div_factor: '96', labour_amount: '0', net_weight: '10', description: null,
        posted_stock_qty_delta: '1', posted_stock_weight_delta: '10' }] };
    }
    return { rows: [] };
  };
  return {
    calls,
    withTenant: jest.fn(async (_c: string, fn: any) => fn({ query: run })),
  };
}

function service(db: any) {
  const posting = {
    applyPartyDelta: jest.fn(async () => undefined),
    applyStockDelta: jest.fn(async () => undefined),
    applyCounterMovement: jest.fn(async () => undefined),
  };
  const numbering = { allocate: jest.fn(async () => ({ companyDocNo: 'JR-2026-000002', branchSerialNo: 'JR-BR1-2026-000002' })) };
  const svc = new JewelleryReceiveService(
    db as any, { log: jest.fn(async () => undefined) } as any, numbering as any, posting as any);
  return { svc, posting, numbering };
}

const createDto = (over: any = {}) => ({
  partyId: 'party-1', docDate: '2026-12-01', goldRate: '20000',
  paidGold: '0', paidAmount: '0', paidLabour: '0',
  lines: [{ productId: 'prod-1', castWeight: '10', noOfPieces: '1', labourAmount: '0' }],
  ...over,
});

describe('jewellery receive tenant isolation', () => {
  it('list is company-scoped (documents and party join)', async () => {
    const db = fakeDb();
    await service(db).svc.list(user, {});
    expect(db.calls[0].sql).toContain('d.company_id = $4');
    expect(db.calls[0].sql).toContain('p.company_id = d.company_id');
    expect(db.calls[0].params).toContain('co-1');
  });

  it('foreign document is invisible/unactionable by id (get/post/return/update/delete/restore)', async () => {
    const db = fakeDb({ 'jr-2': docRow('jr-2', 'co-2', { status: 'posted' }) });
    const { svc, posting, numbering } = service(db);
    await expect(svc.getOne(user, 'jr-2')).rejects.toThrow('Document not found');
    await expect(svc.post(user, 'jr-2')).rejects.toThrow('Document not found');
    await expect(svc.returnDocument(user, 'jr-2', { docDate: '2026-12-02' })).rejects.toThrow('Original document not found');
    await expect(svc.update(user, 'jr-2', createDto())).rejects.toThrow('Document not found');
    await expect(svc.delete(user, 'jr-2', 'reason')).rejects.toThrow('Document not found');
    await expect(svc.restore(user, 'jr-2')).rejects.toThrow('Deleted document not found');
    expect(posting.applyPartyDelta).not.toHaveBeenCalled();
    expect(posting.applyStockDelta).not.toHaveBeenCalled();
    expect(numbering.allocate).not.toHaveBeenCalled();
    for (const call of db.calls) {
      expect(call.sql).toContain('company_id');
      expect(call.params).toContain('co-1');
    }
  });

  it('create rejects foreign party, product, counter session and branch', async () => {
    let db = fakeDb();
    await expect(service(db).svc.create(user, createDto({ partyId: 'party-2' })))
      .rejects.toThrow('Party does not belong to this company');
    expect(db.calls.some((c) => c.sql.includes('INSERT INTO jewellery_receive_documents'))).toBe(false);

    db = fakeDb();
    await expect(service(db).svc.create(user, createDto({
      lines: [{ productId: 'prod-2', castWeight: '10', noOfPieces: '1', labourAmount: '0' }],
    }))).rejects.toThrow('Product not found: prod-2');
    const prodCall = db.calls.find((c) => c.sql.includes('FROM products'))!;
    expect(prodCall.sql).toContain('company_id = $2');
    expect(prodCall.params).toEqual(['prod-2', 'co-1']);

    db = fakeDb();
    await expect(service(db).svc.create(user, createDto({ counterSessionId: 'sess-2' })))
      .rejects.toThrow('Counter session does not belong to this company');

    db = fakeDb();
    await expect(service(db).svc.create({ ...user, branchId: 'br-2' }, createDto()))
      .rejects.toThrow('Branch does not belong to this company');
  });

  it('create with own FKs succeeds and stores the caller company', async () => {
    const db = fakeDb();
    const res = await service(db).svc.create(user, createDto({ counterSessionId: 'sess-1' }));
    expect(res).toEqual({ id: 'jr-new', status: 'draft' });
    const insert = db.calls.find((c) => c.sql.includes('INSERT INTO jewellery_receive_documents'))!;
    expect(insert.params[0]).toBe('co-1');
    const line = db.calls.find((c) => c.sql.includes('INSERT INTO jewellery_receive_lines'))!;
    expect(line.params).toContain('10.0000'); // net weight calc unchanged: 10*(96-0)/96
  });

  it('draft update rejects foreign FKs; own update writes are company-scoped', async () => {
    let db = fakeDb({ 'jr-1': docRow('jr-1', 'co-1') });
    await expect(service(db).svc.update(user, 'jr-1', createDto({ partyId: 'party-2' })))
      .rejects.toThrow('Party does not belong to this company');
    db = fakeDb({ 'jr-1': docRow('jr-1', 'co-1') });
    await expect(service(db).svc.update(user, 'jr-1', createDto({ counterSessionId: 'sess-2' })))
      .rejects.toThrow('Counter session does not belong to this company');

    db = fakeDb({ 'jr-1': docRow('jr-1', 'co-1') });
    await service(db).svc.update(user, 'jr-1', createDto());
    const upd = db.calls.find((c) => c.sql.startsWith('UPDATE jewellery_receive_documents'))!;
    expect(upd.sql).toContain('company_id = $12');
    expect(upd.params).toContain('co-1');
    const del = db.calls.find((c) => c.sql.startsWith('DELETE FROM jewellery_receive_lines'))!;
    expect(del.sql).toContain('d.company_id = $2');
    expect(del.params).toEqual(['jr-1', 'co-1']);
  });

  it('post and return of own document scope every write; foreign return session rejected', async () => {
    let db = fakeDb({ 'jr-1': docRow('jr-1', 'co-1') });
    const { svc, posting } = service(db);
    await svc.post(user, 'jr-1');
    expect(posting.applyPartyDelta).toHaveBeenCalledWith(
      expect.anything(), 'co-1', 'party-1', expect.anything(), expect.anything(), expect.anything());
    for (const call of db.calls.filter((c) => c.sql.startsWith('UPDATE'))) {
      expect(call.sql).toContain('company_id');
      expect(call.params).toContain('co-1');
    }

    db = fakeDb({ 'jr-1': docRow('jr-1', 'co-1', { status: 'posted' }) });
    await expect(service(db).svc.returnDocument(user, 'jr-1',
      { docDate: '2026-12-02', counterSessionId: 'sess-2' }))
      .rejects.toThrow('Counter session does not belong to this company');

    db = fakeDb({ 'jr-1': docRow('jr-1', 'co-1', { status: 'posted' }) });
    await service(db).svc.returnDocument(user, 'jr-1', { docDate: '2026-12-02' });
    const existing = db.calls.find((c) => c.sql.includes('original_document_id = $1'))!;
    expect(existing.sql).toContain('company_id = $2');
    expect(existing.params).toEqual(['jr-1', 'co-1']);
  });
});
