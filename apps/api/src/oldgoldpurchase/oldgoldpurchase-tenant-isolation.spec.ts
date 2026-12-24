import { OldGoldPurchaseService } from './oldgoldpurchase.service';

/**
 * Tenant isolation (RLS is ENABLEd, not FORCEd, and the app connects as
 * table owner, so RLS scopes nothing): every list, by-id read/write and
 * client-supplied FK (branch/party/counter session) must carry an explicit
 * company_id = user.companyId scope — including the "Old Gold / Scrap"
 * product lookup, which must find exactly one scrap product WITHIN the
 * caller's company and never use another company's. The fake emulates the
 * database: rows come back only when the query parameters include the
 * row's own company, so an unscoped query would leak and fail here.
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
};

function docRow(id: string, companyId: string, over: any = {}) {
  return {
    id, company_id: companyId, branch_id: companyId === 'co-1' ? 'br-1' : 'br-2',
    party_id: companyId === 'co-1' ? 'party-1' : 'party-2',
    seller_name: 'Seller', seller_cnic: null, seller_phone: null,
    doc_date: '2026-12-01', status: 'draft', gold_rate: '20000',
    total_amount: '200000', paid_amount: '200000', counter_session_id: null,
    narration: null, is_return: false, deleted_at: null,
    company_doc_no: 'OP-2026-000001', posted_amount_delta: '0',
    ...over,
  };
}

function fakeDb(docs: Record<string, any> = {}, scrap: { id: string; company_id: string }[] = []) {
  const calls: { sql: string; params: any[] }[] = [];
  const run = async (sqlRaw: string, params: any[] = []) => {
    const sql = sqlRaw.replace(/\s+/g, ' ');
    calls.push({ sql, params });
    const own = sql.match(/FROM (branches|parties|counter_sessions) WHERE id = \$1/);
    if (own) {
      if (OWNERS[own[1]][params[0]] !== params[1]) return { rows: [] };
      return { rows: [own[1] === 'branches' ? { id: params[0], code: 'BR1' } : { id: params[0] }] };
    }
    if (sql.includes('FROM products WHERE') && sql.includes('is_scrap')) {
      // Scoped lookup filters by the company parameter; an unscoped one
      // would return every company's scrap product.
      const rows = params.length ? scrap.filter((p) => p.company_id === params[0]) : scrap;
      return { rows: rows.map((p) => ({ id: p.id })) };
    }
    if (sql.includes('FROM companies WHERE id')) return { rows: [{ cnic_threshold: '100000' }] };
    if (sql.includes('INSERT INTO doc_counters')) return { rows: [{ last_no: 1 }] };
    if (sql.includes('INSERT INTO parties')) return { rows: [{ id: 'party-new' }] };
    if (sql.includes('INSERT INTO old_gold_purchase_documents')) return { rows: [{ id: 'op-new' }] };
    if (sql.includes('original_document_id = $1')) return { rows: [] };
    if (sql.includes('line_count')) return { rows: [] }; // list
    if (/FROM old_gold_purchase_documents( d)? WHERE (d\.)?id = \$1/.test(sql)) {
      const doc = docs[params[0]];
      if (!doc) return { rows: [] };
      if (params.length > 1 && !params.includes(doc.company_id)) return { rows: [] };
      return { rows: [doc] };
    }
    if (sql.includes('FROM old_gold_purchase_lines')) {
      if (sql.includes('SUM(')) return { rows: [{ gross_weight: '10', net_weight: '10', pure_weight: '10', amount: '200000' }] };
      return { rows: [{ description: null, gross_weight: '10', purity: '96', deduction_mode: 'weight',
        deduction_value: '0', net_weight: '10', pure_weight: '10', amount: '200000' }] };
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
  const numbering = { allocate: jest.fn(async () => ({ companyDocNo: 'OP-2026-000002', branchSerialNo: 'OP-BR1-2026-000002' })) };
  const svc = new OldGoldPurchaseService(
    db as any, { log: jest.fn(async () => undefined) } as any, numbering as any, posting as any);
  return { svc, posting, numbering };
}

const createDto = (over: any = {}) => ({
  partyId: 'party-1', docDate: '2026-12-01', goldRate: '20000', paidAmount: '200000',
  lines: [{ grossWeight: '10', purity: '96', deductionMode: 'weight', deductionValue: '0' }],
  ...over,
});

describe('old gold purchase tenant isolation', () => {
  it('list is company-scoped (documents and party join)', async () => {
    const db = fakeDb();
    await service(db).svc.list(user, {});
    expect(db.calls[0].sql).toContain('d.company_id = $4');
    expect(db.calls[0].sql).toContain('p.company_id = d.company_id');
    expect(db.calls[0].params).toContain('co-1');
  });

  it('foreign document is invisible/unactionable by id (get/post/return/update/delete/restore)', async () => {
    const db = fakeDb({ 'op-2': docRow('op-2', 'co-2', { status: 'posted' }) },
      [{ id: 'scrap-1', company_id: 'co-1' }]);
    const { svc, posting, numbering } = service(db);
    await expect(svc.get(user, 'op-2')).rejects.toThrow('Document not found');
    await expect(svc.post(user, 'op-2')).rejects.toThrow('Document not found');
    await expect(svc.returnDocument(user, 'op-2', { docDate: '2026-12-02' })).rejects.toThrow('Original document not found');
    await expect(svc.update(user, 'op-2', createDto())).rejects.toThrow('Document not found');
    await expect(svc.delete(user, 'op-2', 'reason')).rejects.toThrow('Document not found');
    await expect(svc.restore(user, 'op-2')).rejects.toThrow('Deleted document not found');
    expect(posting.applyPartyDelta).not.toHaveBeenCalled();
    expect(posting.applyStockDelta).not.toHaveBeenCalled();
    expect(numbering.allocate).not.toHaveBeenCalled();
    for (const call of db.calls) {
      expect(call.sql).toContain('company_id');
      expect(call.params).toContain('co-1');
    }
  });

  it('create rejects foreign party, counter session and branch; walk-in stays own-company', async () => {
    let db = fakeDb();
    await expect(service(db).svc.create(user, createDto({ partyId: 'party-2' })))
      .rejects.toThrow('Party does not belong to this company');
    expect(db.calls.some((c) => c.sql.includes('INSERT INTO old_gold_purchase_documents'))).toBe(false);

    db = fakeDb();
    await expect(service(db).svc.create(user, createDto({ counterSessionId: 'sess-2' })))
      .rejects.toThrow('Counter session does not belong to this company');

    db = fakeDb();
    await expect(service(db).svc.create({ ...user, branchId: 'br-2' }, createDto()))
      .rejects.toThrow('Branch does not belong to this company');

    db = fakeDb();
    const res = await service(db).svc.create(user, createDto({
      partyId: undefined, walkIn: { name: 'Walk In', cnic: '35202-1234567-1', phone: '03001234567' },
    }));
    expect(res.status).toBe('draft');
    const partyInsert = db.calls.find((c) => c.sql.includes('INSERT INTO parties'))!;
    expect(partyInsert.params[0]).toBe('co-1');
  });

  it('scrap lookup is scoped to the caller company: foreign scrap product is never used', async () => {
    // Both companies have a scrap product: posting must use co-1's only
    // (an unscoped lookup would see two and refuse, or pick the foreign one).
    let db = fakeDb({ 'op-1': docRow('op-1', 'co-1') },
      [{ id: 'scrap-1', company_id: 'co-1' }, { id: 'scrap-2', company_id: 'co-2' }]);
    const { svc, posting } = service(db);
    await svc.post(user, 'op-1');
    const scrapCall = db.calls.find((c) => c.sql.includes('is_scrap'))!;
    expect(scrapCall.sql).toContain('company_id = $1');
    expect(scrapCall.params).toEqual(['co-1']);
    expect(posting.applyStockDelta).toHaveBeenCalledWith(
      expect.anything(), 'co-1', 'br-1', 'scrap-1', '1', '10.000',
      // Counter-wise stock (0079): purchase lands on the document
      // session's / poster's own counter.
      expect.objectContaining({ employeeId: 'emp-1' }));
    for (const call of db.calls.filter((c) => c.sql.startsWith('UPDATE'))) {
      expect(call.sql).toContain('company_id');
      expect(call.params).toContain('co-1');
    }

    // Only the foreign company has a scrap product: posting refuses rather
    // than posting stock onto the other company's product.
    db = fakeDb({ 'op-1': docRow('op-1', 'co-1') }, [{ id: 'scrap-2', company_id: 'co-2' }]);
    const second = service(db);
    await expect(second.svc.post(user, 'op-1'))
      .rejects.toThrow('Exactly one product must be flagged as "Old Gold / Scrap"');
    expect(second.posting.applyStockDelta).not.toHaveBeenCalled();
  });

  it('draft update rejects foreign FKs; own update writes are company-scoped', async () => {
    let db = fakeDb({ 'op-1': docRow('op-1', 'co-1') });
    await expect(service(db).svc.update(user, 'op-1', createDto({ partyId: 'party-2' })))
      .rejects.toThrow('Party does not belong to this company');
    db = fakeDb({ 'op-1': docRow('op-1', 'co-1') });
    await expect(service(db).svc.update(user, 'op-1', createDto({ counterSessionId: 'sess-2' })))
      .rejects.toThrow('Counter session does not belong to this company');

    // Keep-seller edit (no party supplied) still validates the stored party.
    db = fakeDb({ 'op-1': docRow('op-1', 'co-1') });
    await service(db).svc.update(user, 'op-1', createDto({ partyId: undefined }));
    const upd = db.calls.find((c) => c.sql.startsWith('UPDATE old_gold_purchase_documents'))!;
    expect(upd.sql).toContain('company_id = $12');
    expect(upd.params).toContain('co-1');
    const del = db.calls.find((c) => c.sql.startsWith('DELETE FROM old_gold_purchase_lines'))!;
    expect(del.sql).toContain('d.company_id = $2');
    expect(del.params).toEqual(['op-1', 'co-1']);
  });

  it('return of own document scopes the existing-return check and scrap lookup; foreign session rejected', async () => {
    const scrap = [{ id: 'scrap-1', company_id: 'co-1' }, { id: 'scrap-2', company_id: 'co-2' }];
    let db = fakeDb({ 'op-1': docRow('op-1', 'co-1', { status: 'posted' }) }, scrap);
    await expect(service(db).svc.returnDocument(user, 'op-1',
      { docDate: '2026-12-02', counterSessionId: 'sess-2' }))
      .rejects.toThrow('Counter session does not belong to this company');

    db = fakeDb({ 'op-1': docRow('op-1', 'co-1', { status: 'posted' }) }, scrap);
    const { svc, posting } = service(db);
    await svc.returnDocument(user, 'op-1', { docDate: '2026-12-02' });
    const existing = db.calls.find((c) => c.sql.includes('original_document_id = $1'))!;
    expect(existing.sql).toContain('company_id = $2');
    expect(existing.params).toEqual(['op-1', 'co-1']);
    expect(posting.applyStockDelta).toHaveBeenCalledWith(
      expect.anything(), 'co-1', 'br-1', 'scrap-1', '-1', expect.anything(),
      // Return hits the original counter (0079).
      expect.objectContaining({ originalCounter: true, preferEmployeeCounter: false }));
  });
});
