import { GoldCastJewelleryService } from './goldcastjewellery.service';

/**
 * Tenant isolation: RLS is ENABLEd, not FORCEd, and the app connects as
 * table owner, so explicit company_id predicates are the only guard.
 * The fake DB applies a company filter ONLY when the SQL actually carries
 * the predicate — an unscoped query returns the other company's rows,
 * exactly as Postgres would, so these tests fail if a predicate is dropped.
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

function doc(over: any) {
  return {
    id: 'doc-1', company_id: 'co-1', branch_id: 'br-1', party_id: 'party-1',
    doc_date: '2026-12-01', status: 'draft', is_return: false, gold_rate: '10000',
    receive_gold: '1', receive_amount: '0', receive_labour: '100',
    counter_session_id: null, narration: null, company_doc_no: 'GCJ-2026-1',
    posted_gold_delta: '2', posted_amount_delta: '300', deleted_at: null, ...over,
  };
}

// Foreign docs deliberately share branch_id 'br-1' so branch scoping alone
// cannot save the list — only the company predicate can.
const DOCS = [
  doc({}),
  doc({ id: 'doc-2', company_id: 'co-2', party_id: 'party-2' }),
  doc({ id: 'doc-posted-1', status: 'posted' }),
  doc({ id: 'doc-posted-2', company_id: 'co-2', party_id: 'party-2', status: 'posted' }),
  doc({ id: 'doc-del-1', deleted_at: '2026-12-02' }),
  doc({ id: 'doc-del-2', company_id: 'co-2', party_id: 'party-2', deleted_at: '2026-12-02' }),
];
const LINES: Record<string, any[]> = {
  'doc-1': [{ product_id: 'prod-1', cast_weight: '10', no_of_pieces: '1', mul_factor: '4', div_factor: '92', labour_per_gram: '10', net_weight: '10', labour_total: '100', description: null, posted_stock_qty_delta: '-1', posted_stock_weight_delta: '-10' }],
  'doc-posted-1': [{ product_id: 'prod-1', cast_weight: '10', no_of_pieces: '1', mul_factor: '4', div_factor: '92', labour_per_gram: '10', net_weight: '10', labour_total: '100', description: null, posted_stock_qty_delta: '-1', posted_stock_weight_delta: '-10' }],
  'doc-2': [{ product_id: 'prod-2', cast_weight: '10', no_of_pieces: '1', mul_factor: '4', div_factor: '92', labour_per_gram: '10', net_weight: '10', labour_total: '100', description: null, posted_stock_qty_delta: '-1', posted_stock_weight_delta: '-10' }],
};

function fakeDb() {
  const calls: { sql: string; params: any[] }[] = [];
  const byId = (id: string) => DOCS.find((d) => d.id === id);
  const run = async (sql: string, params: any[] = []) => {
    const flat = sql.replace(/\s+/g, ' ');
    // Deleted-reference guard queries: masters in these fakes are live.
    if (flat.includes('AS name FROM') && flat.includes('deleted_at IS NOT NULL')) return { rows: [], rowCount: 0 };
    if (flat.includes('AS ref_id FROM')) return { rows: [], rowCount: 0 };
    if (flat.startsWith('SELECT c.id FROM counter_sessions s JOIN cash_counters')) return { rows: [], rowCount: 0 };
    calls.push({ sql: flat, params });
    if (flat.startsWith('INSERT INTO gold_cast_jewellery_documents')) return { rows: [{ id: 'new-doc' }], rowCount: 1 };
    if (flat.startsWith('INSERT INTO gold_cast_jewellery_lines')) return { rows: [], rowCount: 1 };
    if (flat.startsWith('UPDATE') || flat.startsWith('DELETE')) {
      const target = byId(flat.includes('_lines') && flat.includes('posted_stock') ? params[2] : params[0]);
      const scoped = flat.includes('company_id');
      const ok = !scoped || (target && params.includes(target.company_id));
      return { rows: [], rowCount: ok ? 1 : 0 };
    }
    for (const table of ['branches', 'parties', 'counter_sessions']) {
      if (flat.includes(`FROM ${table} WHERE id = $1`)) {
        const owner = OWNERS[table][params[0]];
        if (!owner) return { rows: [], rowCount: 0 };
        if (flat.includes('company_id') && owner !== params[1]) return { rows: [], rowCount: 0 };
        return { rows: [{ id: params[0], code: '01' }], rowCount: 1 };
      }
    }
    if (flat.includes('FROM products WHERE company_id')) {
      const ids = (params[1] as string[]).filter((id) => OWNERS.products[id] === params[0]);
      return { rows: ids.map((id) => ({ id })), rowCount: ids.length };
    }
    if (flat.includes('FROM products WHERE id = $1')) {
      const owner = OWNERS.products[params[0]];
      if (!owner || (flat.includes('company_id') && owner !== params[1])) return { rows: [], rowCount: 0 };
      return { rows: [{ mul_factor: '4', div_factor: '92', per_gram_lab: '10' }], rowCount: 1 };
    }
    if (flat.includes('original_document_id = $1')) return { rows: [], rowCount: 0 };
    if (flat.includes('line_count')) { // list
      let rows = DOCS.filter((d) => d.branch_id === params[2]);
      if (flat.includes('d.company_id')) rows = rows.filter((d) => d.company_id === params[3]);
      rows = rows.filter((d) => (params[1] ? d.deleted_at : !d.deleted_at));
      if (params[0]) rows = rows.filter((d) => d.status === params[0]);
      return { rows: rows.map((d) => ({ ...d, party_name: 'P' })), rowCount: rows.length };
    }
    if (flat.includes('party_name')) { // getOne header
      const d = byId(params[0]);
      if (!d || d.deleted_at) return { rows: [], rowCount: 0 };
      if (flat.includes('d.company_id') && d.company_id !== params[1]) return { rows: [], rowCount: 0 };
      return { rows: [{ ...d, party_name: 'P' }], rowCount: 1 };
    }
    if (flat.includes('gold_cast_jewellery_lines')) { // lines / totals
      const d = byId(params[0]);
      const visible = d && (!flat.includes('company_id') || d.company_id === params[1]);
      if (flat.includes('SUM(')) return { rows: [{ cast_weight: visible ? '10' : '0', net_weight: '10', labour_total: '100' }], rowCount: 1 };
      const rows = visible ? (LINES[params[0]] ?? []) : [];
      return { rows: rows.map((l) => ({ ...l, product_name: 'Prod', product_sku: 'SKU' })), rowCount: rows.length };
    }
    if (flat.includes('FROM gold_cast_jewellery_documents WHERE id = $1')) {
      const d = byId(params[0]);
      if (!d) return { rows: [], rowCount: 0 };
      if (flat.includes('company_id') && d.company_id !== params[1]) return { rows: [], rowCount: 0 };
      if (flat.includes('deleted_at IS NULL') && d.deleted_at) return { rows: [], rowCount: 0 };
      return { rows: [{ ...d }], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  };
  return {
    calls,
    withTenant: jest.fn(async (_c: string, fn: any) => fn({ query: run })),
  };
}

function make(db: any) {
  const numbering = { allocate: jest.fn(async () => ({ companyDocNo: 'GCJ-2026-9', branchSerialNo: 'GCJ-01-2026-9' })) };
  const posting = {
    applyPartyDelta: jest.fn(async () => undefined),
    applyStockDelta: jest.fn(async () => undefined),
    applyCounterMovement: jest.fn(async () => undefined),
  };
  const svc = new GoldCastJewelleryService(db as any, { log: jest.fn(async () => undefined) } as any, numbering as any, posting as any);
  return { svc, numbering, posting };
}

const createDto = (over: any = {}) => ({
  partyId: 'party-1', docDate: '2026-12-01', goldRate: '10000',
  lines: [{ productId: 'prod-1', castWeight: '10', noOfPieces: '1' }], ...over,
});

describe('Gold Cast Jewellery tenant isolation', () => {
  it('list returns only own-company rows', async () => {
    const { svc } = make(fakeDb());
    const rows = await svc.list(user);
    expect(rows.map((r: any) => r.id).sort()).toEqual(['doc-1', 'doc-posted-1']);
  });

  it('getOne: foreign document is not found, own works', async () => {
    const { svc } = make(fakeDb());
    await expect(svc.getOne(user, 'doc-2')).rejects.toThrow('Document not found');
    const own = await svc.getOne(user, 'doc-1');
    expect(own.lines).toHaveLength(1);
  });

  it('create rejects foreign party / counter session / product / branch, own passes', async () => {
    const { svc } = make(fakeDb());
    await expect(svc.create(user, createDto({ partyId: 'party-2' }))).rejects.toThrow('Party does not belong to this company');
    await expect(svc.create(user, createDto({ counterSessionId: 'sess-2' }))).rejects.toThrow('Counter session does not belong to this company');
    await expect(svc.create(user, createDto({ lines: [{ productId: 'prod-2', castWeight: '10', noOfPieces: '1' }] })))
      .rejects.toThrow('Product not found');
    await expect(svc.create({ ...user, branchId: 'br-2' }, createDto())).rejects.toThrow('Branch does not belong to this company');
    await expect(svc.create(user, createDto({ counterSessionId: 'sess-1' }))).resolves.toEqual({ id: 'new-doc', status: 'draft' });
  });

  it('post: foreign draft is not found and nothing posts; own draft posts', async () => {
    const db = fakeDb(); const { svc, numbering, posting } = make(db);
    await expect(svc.post(user, 'doc-2')).rejects.toThrow('Document not found');
    expect(numbering.allocate).not.toHaveBeenCalled();
    expect(posting.applyPartyDelta).not.toHaveBeenCalled();
    const res = await svc.post(user, 'doc-1');
    expect(res.companyDocNo).toBe('GCJ-2026-9');
    expect(posting.applyStockDelta).toHaveBeenCalled();
  });

  it('return: foreign original is not found; foreign session rejected; own return works', async () => {
    const { svc, posting } = make(fakeDb());
    await expect(svc.returnDocument(user, 'doc-posted-2', { docDate: '2026-12-03' }))
      .rejects.toThrow('Original document not found');
    await expect(svc.returnDocument(user, 'doc-posted-1', { docDate: '2026-12-03', counterSessionId: 'sess-2' }))
      .rejects.toThrow('Counter session does not belong to this company');
    expect(posting.applyPartyDelta).not.toHaveBeenCalled();
    await expect(svc.returnDocument(user, 'doc-posted-1', { docDate: '2026-12-03' })).resolves.toMatchObject({ id: 'new-doc' });
  });

  it('update/delete/restore: foreign draft untouched; own works; foreign FKs on update rejected', async () => {
    const { svc } = make(fakeDb());
    await expect(svc.update(user, 'doc-2', createDto())).rejects.toThrow('Document not found');
    await expect(svc.delete(user, 'doc-2', 'x')).rejects.toThrow('Document not found');
    await expect(svc.restore(user, 'doc-del-2')).rejects.toThrow('Deleted document not found');
    await expect(svc.update(user, 'doc-1', createDto({ partyId: 'party-2' }))).rejects.toThrow('Party does not belong');
    await expect(svc.update(user, 'doc-1', createDto({ counterSessionId: 'sess-2' }))).rejects.toThrow('Counter session does not belong');
    await expect(svc.update(user, 'doc-1', createDto({ lines: [{ productId: 'prod-2', castWeight: '10', noOfPieces: '1' }] })))
      .rejects.toThrow('Product not found');
    await expect(svc.update(user, 'doc-1', createDto())).resolves.toEqual({ id: 'doc-1', status: 'draft' });
    await expect(svc.delete(user, 'doc-1', 'mistake')).resolves.toEqual({ id: 'doc-1', deleted: true });
    await expect(svc.restore(user, 'doc-del-1')).resolves.toEqual({ id: 'doc-del-1', restored: true });
  });

  it('every UPDATE/DELETE carries a company predicate bound to the caller company', async () => {
    const db = fakeDb(); const { svc } = make(db);
    await svc.post(user, 'doc-1');
    await svc.update(user, 'doc-1', createDto());
    await svc.delete(user, 'doc-1', 'mistake');
    await svc.restore(user, 'doc-del-1');
    const mutations = db.calls.filter((c) => c.sql.startsWith('UPDATE') || c.sql.startsWith('DELETE'));
    expect(mutations.length).toBeGreaterThanOrEqual(6);
    for (const m of mutations) {
      expect(m.sql).toContain('company_id');
      expect(m.params).toContain('co-1');
    }
  });
});
