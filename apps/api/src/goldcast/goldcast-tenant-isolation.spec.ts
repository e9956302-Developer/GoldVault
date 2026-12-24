import { GoldCastService } from './goldcast.service';

/**
 * Tenant isolation, Lane A1 (goldcast). RLS is ENABLEd, not FORCEd, and the
 * app connects as table owner, so only explicit company_id predicates scope
 * these queries. The fake below has DB semantics for the predicates that
 * matter: a company filter is applied ONLY when the SQL text carries it
 * (with the parameter it names), so dropping a predicate from the service
 * makes the foreign-company rows visible again and fails these tests.
 * Company B's document deliberately sits on company A's branch id: the
 * branch-scoped list alone must not be what keeps it out.
 */

const userA: any = {
  employeeId: 'emp-a', companyId: 'co-a', branchId: 'br-a',
  sessionId: 's1', deviceId: null, isPlatform: false, roles: ['Manager'],
  rights: ['gold_cast.create','gold_cast.post','gold_cast.return','gold_cast_jewellery.create','gold_cast_jewellery.post','gold_cast_jewellery.return','jewellery_order.create','jewellery_order.post','jewellery_order.return','jewellery_receive.create','jewellery_receive.post','jewellery_receive.return','old_gold_purchase.create','old_gold_purchase.post','old_gold_purchase.return','gold_cash.create','gold_cash.post','gold_cash.return','sales.create','sales.post','sales.return','sales.view','sales.print','stock_items.view','stock_items.add','stock_items.edit','stock_items.delete','stock_items.restore','sales.edit','sales.delete','sales.restore','sales.export','stock_items.print','stock_items.export','expenses.create','gold_conversion.create','gold_conversion.post','gold_conversion.return','stock_conversion.create','stock_conversion.post','stock_conversion.return','inter_branch_transfer.create','inter_branch_transfer.dispatch','inter_branch_transfer.receive','inter_branch_transfer.return','counter_transfer.create','counter_transfer.post','melting_refining.create','melting_refining.post','melting_refining.receive','melting_refining.return','melting_refining.close','repair_jobs.create','repair_jobs.status','repair_jobs.deliver','repair_jobs.return','workshop.create','workshop.post','workshop.return','workshop.close','workshop.charge_loss','parties.manage','products.manage','counters.manage','counters.verify','opening_balances.view','opening_balances.add','opening_balances.edit','opening_balances.delete','opening_balances.restore','opening_balances.print','opening_balances.export','opening_balances.post','opening_stock.view','opening_stock.add','opening_stock.edit','opening_stock.delete','opening_stock.restore','opening_stock.print','opening_stock.export','opening_stock.post','crm.manage','crm.send','sharing.manage','sharing.share','attachments.upload','hr_payroll.salary','hr_payroll.attendance','hr_payroll.advance','hr_payroll.bonus','hr_payroll.prepare','hr_payroll.finalise','hr_payroll.override','reports.templates','gold_rate.view','gold_rate.set','company_admin.manage','audit.view','dashboard.view'], modules: [], pages: [], totpPending: false,
};

function makeWorld() {
  const store: any = {
    branches: [
      { id: 'br-a', company_id: 'co-a', code: '01' },
      { id: 'br-b', company_id: 'co-b', code: '01' },
    ],
    parties: [
      { id: 'party-a', company_id: 'co-a', name: 'Party A' },
      { id: 'party-b', company_id: 'co-b', name: 'Party B' },
    ],
    products: [
      { id: 'prod-a', company_id: 'co-a', name: 'Product A', sku: 'A1', waste: '0', impurity: '0' },
      { id: 'prod-b', company_id: 'co-b', name: 'Product B', sku: 'B1', waste: '0', impurity: '0' },
    ],
    counter_sessions: [
      { id: 'sess-a', company_id: 'co-a' },
      { id: 'sess-b', company_id: 'co-b' },
    ],
    docs: [] as any[],
    lines: [] as any[],
    archive: [] as any[],
    // Branch gold rate register (16 Dec 2026 defaulting/override).
    branchRates: [] as any[],
    audit: [] as any[],
  };
  let seq = 0;
  const doc = (over: any) => ({
    id: `doc-${++seq}`, company_id: 'co-a', branch_id: 'br-a', party_id: 'party-a',
    doc_date: '2026-12-01', status: 'draft', gold_rate: '10000', receive_gold: '0',
    receive_amount: '0', converted_gold: '0', counter_session_id: null, narration: null,
    posted_gold_delta: null, posted_amount_delta: null, is_return: false,
    original_document_id: null, company_doc_no: null, branch_serial_no: null,
    deleted_at: null, deleted_by: null, delete_reason: null, created_at: seq, ...over,
  });
  const line = (over: any) => ({
    id: `line-${++seq}`, document_id: null, product_id: 'prod-a', cast_weight: '10.000',
    waste_per_ten: '0', waste: '0', tot_weight: '10.0000', purity_factor: '0',
    impurity_weight: '0', net_weight: '10.0000', posted_stock_delta: null, ...over,
  });

  // The company value a query scopes by, read off its own SQL predicate
  // (last `company_id = $n`); null when the SQL carries no such predicate.
  const companyScope = (sql: string, params: any[]) => {
    const hits = [...sql.matchAll(/company_id = \$(\d+)/g)];
    return hits.length ? params[Number(hits[hits.length - 1][1]) - 1] : null;
  };
  const scopedDoc = (sql: string, params: any[], id: string) => {
    const scope = companyScope(sql, params);
    return store.docs.find((d: any) => d.id === id && (scope === null || d.company_id === scope));
  };

  const query = async (sqlRaw: string, params: any[] = []) => {
    const sql = sqlRaw.replace(/\s+/g, ' ');
    // Deleted-reference guard queries: masters in these fakes are live.
    if (sql.includes('AS name FROM') && sql.includes('deleted_at IS NOT NULL')) return { rows: [], rowCount: 0 };
    if (sql.includes('AS ref_id FROM')) return { rows: [], rowCount: 0 };
    if (sql.startsWith('SELECT c.id FROM counter_sessions s JOIN cash_counters')) return { rows: [], rowCount: 0 };
    // Own-counter gate (0077): session row scoped by company.
    if (sql.startsWith('SELECT s.id, s.counter_id, s.branch_id')) {
      const scope = companyScope(sql, params);
      const rows = store.counter_sessions
        .filter((r: any) => r.id === params[0] && (scope === null || r.company_id === scope))
        .map((r: any) => ({ id: r.id, counter_id: 'ctr-a', branch_id: 'br-a', is_mine: true }));
      return { rows, rowCount: rows.length };
    }
    let m: RegExpMatchArray | null;

    if (sql.startsWith('SELECT rate FROM branch_gold_rates')) {
      // Scoped only when the SQL carries the predicates (params $1/$2).
      const rows = store.branchRates
        .filter((r: any) => !sql.includes('company_id = $1') || r.company_id === params[0])
        .filter((r: any) => !sql.includes('branch_id = $2') || r.branch_id === params[1])
        .map((r: any) => ({ rate: r.rate }));
      return { rows: rows.slice(0, 1), rowCount: Math.min(rows.length, 1) };
    }
    if ((m = sql.match(/^SELECT id FROM (branches|parties|counter_sessions) WHERE id = \$1/))) {
      const scope = companyScope(sql, params);
      const rows = store[m[1]].filter((r: any) => r.id === params[0] && (scope === null || r.company_id === scope));
      return { rows, rowCount: rows.length };
    }
    if (sql.startsWith('INSERT INTO gold_cast_documents')) {
      const isReturn = sql.includes('original_document_id');
      const d = isReturn
        ? doc({
            company_id: params[0], branch_id: params[1], party_id: params[2], doc_date: params[3],
            status: 'posted', gold_rate: params[4], receive_gold: params[5], receive_amount: params[6],
            converted_gold: params[7], counter_session_id: params[8], narration: params[9],
            posted_gold_delta: params[10], posted_amount_delta: params[11], is_return: true,
            original_document_id: params[12], company_doc_no: params[13], branch_serial_no: params[14],
          })
        : doc({
            company_id: params[0], branch_id: params[1], party_id: params[2], doc_date: params[3],
            gold_rate: params[4], receive_gold: params[5], receive_amount: params[6],
            converted_gold: params[7], counter_session_id: params[8], narration: params[9],
          });
      store.docs.push(d);
      return { rows: [{ id: d.id }], rowCount: 1 };
    }
    if (sql.startsWith('INSERT INTO gold_cast_lines')) {
      const l = line({
        document_id: params[0], product_id: params[1], cast_weight: params[2], waste_per_ten: params[3],
        waste: params[4], tot_weight: params[5], purity_factor: params[6], impurity_weight: params[7],
        net_weight: params[8], posted_stock_delta: params[9] ?? null,
      });
      store.lines.push(l);
      return { rows: [], rowCount: 1 };
    }
    if (sql.startsWith('SELECT waste, impurity FROM products')) {
      const scope = companyScope(sql, params);
      const rows = store.products.filter((p: any) => p.id === params[0] && (scope === null || p.company_id === scope));
      return { rows, rowCount: rows.length };
    }
    if (sql.startsWith('SELECT code FROM branches')) {
      const scope = companyScope(sql, params);
      const rows = store.branches.filter((b: any) => b.id === params[0] && (scope === null || b.company_id === scope));
      return { rows, rowCount: rows.length };
    }
    if (sql.includes('AS line_count')) { // list
      const rows = store.docs
        .filter((d: any) => (params[1] ? d.deleted_at : !d.deleted_at))
        .filter((d: any) => params[0] === null || d.status === params[0])
        .filter((d: any) => !sql.includes('d.branch_id = $3') || d.branch_id === params[2])
        .filter((d: any) => !sql.includes('d.company_id = $4') || d.company_id === params[3])
        .map((d: any) => {
          const party = store.parties.find((p: any) => p.id === d.party_id
            && (!sql.includes('p.company_id = d.company_id') || p.company_id === d.company_id));
          if (!party) return null;
          const ls = store.lines.filter((l: any) => l.document_id === d.id);
          return { ...d, party_name: party.name, line_count: ls.length };
        })
        .filter(Boolean);
      return { rows, rowCount: rows.length };
    }
    if (sql.includes('party_name') && sql.includes('d.id = $1')) { // getOne header
      const d = scopedDoc(sql, params, params[0]);
      if (!d || d.deleted_at) return { rows: [], rowCount: 0 };
      const party = store.parties.find((p: any) => p.id === d.party_id
        && (!sql.includes('p.company_id = d.company_id') || p.company_id === d.company_id));
      return { rows: party ? [{ ...d, party_name: party.name }] : [], rowCount: party ? 1 : 0 };
    }
    if (sql.includes('AS product_name')) { // getOne lines
      const rows = store.lines
        .filter((l: any) => l.document_id === params[0])
        .filter((l: any) => {
          if (!sql.includes('d.company_id = $2')) return true;
          const d = store.docs.find((x: any) => x.id === l.document_id);
          return d && d.company_id === params[1];
        })
        .map((l: any) => {
          const p = store.products.find((x: any) => x.id === l.product_id
            && (!sql.includes('p.company_id = $2') || x.company_id === params[1]));
          return p ? { ...l, product_name: p.name, product_sku: p.sku } : null;
        })
        .filter(Boolean);
      return { rows, rowCount: rows.length };
    }
    if (sql.includes('AS cast_weight') || sql.startsWith('SELECT * FROM gold_cast_lines')) {
      const scope = companyScope(sql, params);
      const ls = store.lines.filter((l: any) => l.document_id === params[0] && (scope === null
        || store.docs.find((d: any) => d.id === l.document_id)?.company_id === scope));
      if (sql.includes('AS cast_weight')) {
        const sum = (k: string) => ls.reduce((a: number, l: any) => a + Number(l[k]), 0).toFixed(4);
        return { rows: [{ cast_weight: sum('cast_weight'), net_weight: sum('net_weight') }], rowCount: 1 };
      }
      return { rows: ls, rowCount: ls.length };
    }
    if (sql.startsWith('SELECT id FROM gold_cast_documents WHERE original_document_id')) {
      const scope = companyScope(sql, params);
      const rows = store.docs.filter((d: any) => d.original_document_id === params[0] && d.is_return
        && d.status === 'posted' && (scope === null || d.company_id === scope));
      return { rows, rowCount: rows.length };
    }
    if (sql.includes('gold_cast_removed_fields_archive')) {
      const scope = companyScope(sql, params);
      const rows = store.archive.filter((a: any) => a.document_id === params[0] && a.receive_labour !== null
        && (scope === null || store.docs.find((d: any) => d.id === a.document_id)?.company_id === scope));
      return { rows: rows.slice(0, 1), rowCount: Math.min(rows.length, 1) };
    }
    if (sql.startsWith('SELECT * FROM gold_cast_documents WHERE id = $1')) {
      const d = scopedDoc(sql, params, params[0]);
      const rows = d && (!sql.includes('deleted_at IS NULL') || !d.deleted_at) ? [d] : [];
      return { rows, rowCount: rows.length };
    }
    if (sql.startsWith('UPDATE gold_cast_lines SET posted_stock_delta')) {
      const scope = companyScope(sql, params);
      let n = 0;
      for (const l of store.lines) {
        if (l.document_id === params[1] && l.product_id === params[2]
          && (scope === null || store.docs.find((d: any) => d.id === l.document_id)?.company_id === scope)) {
          l.posted_stock_delta = params[0]; n++;
        }
      }
      return { rows: [], rowCount: n };
    }
    if (sql.startsWith('UPDATE gold_cast_documents')) {
      const idParam = Number(sql.match(/WHERE id = \$(\d+)/)![1]);
      const d = scopedDoc(sql, params, params[idParam - 1]);
      if (!d) return { rows: [], rowCount: 0 };
      if (sql.includes("status = 'posted'")) {
        d.status = 'posted'; d.company_doc_no = params[0]; d.branch_serial_no = params[1];
        d.posted_gold_delta = params[2]; d.posted_amount_delta = params[3];
      } else if (sql.includes('SET party_id')) {
        d.party_id = params[1]; d.doc_date = params[2]; d.gold_rate = params[3];
        d.receive_gold = params[4]; d.receive_amount = params[5]; d.converted_gold = params[6];
        d.counter_session_id = params[7]; d.narration = params[8];
      } else if (sql.includes('deleted_at = now()')) {
        d.deleted_at = 'now'; d.deleted_by = params[1]; d.delete_reason = params[2];
      } else if (sql.includes('deleted_at = NULL')) {
        d.deleted_at = null; d.deleted_by = null; d.delete_reason = null;
      }
      return { rows: [], rowCount: 1 };
    }
    if (sql.startsWith('DELETE FROM gold_cast_lines')) {
      const scope = companyScope(sql, params);
      const before = store.lines.length;
      store.lines = store.lines.filter((l: any) => !(l.document_id === params[0]
        && (scope === null || store.docs.find((d: any) => d.id === l.document_id)?.company_id === scope)));
      return { rows: [], rowCount: before - store.lines.length };
    }
    throw new Error(`fake DB: unhandled SQL: ${sql}`);
  };

  const posting = {
    applyPartyDelta: jest.fn(async () => undefined),
    applyStockDelta: jest.fn(async () => undefined),
    applyCounterMovement: jest.fn(async () => undefined),
  };
  const audit = { log: jest.fn(async (_c: any, e: any) => { store.audit.push(e); }) };
  const svc = new GoldCastService(
    { withTenant: jest.fn(async (_c: string, fn: any) => fn({ query })) } as any,
    audit as any,
    { allocate: jest.fn(async () => ({ companyDocNo: 'GC-2026-000001', branchSerialNo: 'GC-01-2026-000001' })) } as any,
    posting as any,
  );
  return { store, svc, posting, doc, line, audit };
}

const createDto = (over: any = {}) => ({
  partyId: 'party-a', docDate: '2026-12-01', goldRate: '10000',
  receiveGold: '0', receiveAmount: '0',
  lines: [{ productId: 'prod-a', castWeight: '10' }], ...over,
});

describe('goldcast tenant isolation (Lane A1)', () => {
  it('list returns only own-company rows, even on the same branch id', async () => {
    const { store, svc, doc } = makeWorld();
    const own = doc({}); const foreign = doc({ company_id: 'co-b', party_id: 'party-b' });
    store.docs.push(own, foreign);
    const rows = await svc.list(userA, {});
    expect(rows.map((r: any) => r.id)).toEqual([own.id]);
    expect(rows[0].party_name).toBe('Party A');
  });

  it('getOne: foreign id is not found, own id loads with lines', async () => {
    const { store, svc, doc, line } = makeWorld();
    const own = doc({}); const foreign = doc({ company_id: 'co-b', party_id: 'party-b' });
    store.docs.push(own, foreign);
    store.lines.push(line({ document_id: own.id }), line({ document_id: foreign.id, product_id: 'prod-b' }));
    await expect(svc.getOne(userA, foreign.id)).rejects.toThrow('Document not found');
    const got = await svc.getOne(userA, own.id);
    expect(got.party_name).toBe('Party A');
    expect(got.lines).toHaveLength(1);
    expect(got.lines[0].product_name).toBe('Product A');
  });

  it('post / return / update / delete / restore refuse a foreign id and change nothing', async () => {
    const { store, svc, posting, doc, line } = makeWorld();
    const foreignDraft = doc({ company_id: 'co-b', party_id: 'party-b', branch_id: 'br-b' });
    const foreignPosted = doc({
      company_id: 'co-b', party_id: 'party-b', branch_id: 'br-b', status: 'posted',
      company_doc_no: 'GC-2026-000009', posted_gold_delta: '5.000', posted_amount_delta: '0',
    });
    const foreignDeleted = doc({ company_id: 'co-b', party_id: 'party-b', deleted_at: 'x', delete_reason: 'r' });
    store.docs.push(foreignDraft, foreignPosted, foreignDeleted);
    store.lines.push(line({ document_id: foreignDraft.id, product_id: 'prod-b' }));

    await expect(svc.post(userA, foreignDraft.id)).rejects.toThrow('Document not found');
    await expect(svc.returnDocument(userA, foreignPosted.id, { docDate: '2026-12-02' }))
      .rejects.toThrow('Original document not found');
    await expect(svc.update(userA, foreignDraft.id, createDto())).rejects.toThrow('Document not found');
    await expect(svc.delete(userA, foreignDraft.id, 'reason')).rejects.toThrow('Document not found');
    await expect(svc.restore(userA, foreignDeleted.id)).rejects.toThrow('Deleted document not found');

    expect(foreignDraft.status).toBe('draft');
    expect(foreignDraft.deleted_at).toBeNull();
    expect(foreignDeleted.deleted_at).toBe('x');
    expect(store.docs).toHaveLength(3); // no return document was created
    expect(posting.applyPartyDelta).not.toHaveBeenCalled();
    expect(posting.applyStockDelta).not.toHaveBeenCalled();
    expect(posting.applyCounterMovement).not.toHaveBeenCalled();
  });

  it('create refuses foreign party, counter session and product; own create succeeds', async () => {
    const { store, svc } = makeWorld();
    await expect(svc.create(userA, createDto({ partyId: 'party-b' }))).rejects.toThrow('Party not found: party-b');
    await expect(svc.create(userA, createDto({ counterSessionId: 'sess-b' })))
      .rejects.toThrow('Counter session not found: sess-b');
    await expect(svc.create(userA, createDto({ lines: [{ productId: 'prod-b', castWeight: '10' }] })))
      .rejects.toThrow('Product not found: prod-b');
    const made = await svc.create(userA, createDto({ counterSessionId: 'sess-a' }));
    expect(made.status).toBe('draft');
    const stored = store.docs.find((d: any) => d.id === made.id);
    expect(stored.company_id).toBe('co-a');
    expect(store.lines.filter((l: any) => l.document_id === made.id)).toHaveLength(1);
  });

  it('draft update refuses foreign party / session / product', async () => {
    const { store, svc, doc, line } = makeWorld();
    const own = doc({});
    store.docs.push(own);
    store.lines.push(line({ document_id: own.id }));
    await expect(svc.update(userA, own.id, createDto({ partyId: 'party-b' }))).rejects.toThrow('Party not found: party-b');
    await expect(svc.update(userA, own.id, createDto({ counterSessionId: 'sess-b' })))
      .rejects.toThrow('Counter session not found: sess-b');
    await expect(svc.update(userA, own.id, createDto({ lines: [{ productId: 'prod-b', castWeight: '10' }] })))
      .rejects.toThrow('Product not found: prod-b');
    expect(own.party_id).toBe('party-a');
  });

  it('return of an own posted document refuses a foreign counter session, own session posts the inverse', async () => {
    const { store, svc, posting, doc, line } = makeWorld();
    const own = doc({
      status: 'posted', company_doc_no: 'GC-2026-000001',
      posted_gold_delta: '10.000', posted_amount_delta: '0',
    });
    store.docs.push(own);
    store.lines.push(line({ document_id: own.id, posted_stock_delta: '-10.000' }));
    await expect(svc.returnDocument(userA, own.id, { docDate: '2026-12-02', counterSessionId: 'sess-b' }))
      .rejects.toThrow('Counter session not found: sess-b');
    expect(store.docs).toHaveLength(1);
    const ret = await svc.returnDocument(userA, own.id, { docDate: '2026-12-02', counterSessionId: 'sess-a' });
    expect(ret.deltas).toEqual({ dGold: '-10.000', dAmount: '0' });
    expect(posting.applyPartyDelta).toHaveBeenCalledWith(
      expect.anything(), 'co-a', 'party-a', '-10.000', '0', expect.anything(),
    );
  });

  it('own draft still posts with unchanged deltas', async () => {
    const { store, svc, doc, line } = makeWorld();
    const own = doc({ receive_gold: '4.000' });
    store.docs.push(own);
    store.lines.push(line({ document_id: own.id }));
    const posted = await svc.post(userA, own.id);
    expect(posted.deltas).toEqual({ dGold: '6.000', dAmount: '0' }); // net 10 - received 4
    expect(own.status).toBe('posted');
    expect(store.lines[0].posted_stock_delta).toBe('-10.000');
  });
});

describe('goldcast branch gold rate defaulting + override (16 Dec 2026)', () => {
  it('create with omitted rate defaults to the branch rate (foreign rate never leaks)', async () => {
    const { store, svc } = makeWorld();
    store.branchRates.push(
      { company_id: 'co-b', branch_id: 'br-a', rate: '9999' },
      { company_id: 'co-a', branch_id: 'br-a', rate: '8500' },
    );
    const dto = createDto(); delete dto.goldRate;
    const made = await svc.create(userA, dto);
    expect(store.docs.find((d: any) => d.id === made.id).gold_rate).toBe('8500');
    expect(store.audit.at(-1).newValue).toBeUndefined();
  });

  it('create with a differing entered rate stores it and audits the override', async () => {
    const { store, svc } = makeWorld();
    store.branchRates.push({ company_id: 'co-a', branch_id: 'br-a', rate: '8500' });
    const made = await svc.create(userA, createDto({ goldRate: '8400' }));
    expect(store.docs.find((d: any) => d.id === made.id).gold_rate).toBe('8400');
    expect(store.audit.at(-1).newValue).toBe('gold rate override Rs 8400 (branch rate Rs 8500)');
  });

  it('draft edit with omitted rate keeps the document rate; a differing rate audits appended', async () => {
    const { store, svc, doc, line } = makeWorld();
    store.branchRates.push({ company_id: 'co-a', branch_id: 'br-a', rate: '8500' });
    const own = doc({ gold_rate: '10000' });
    store.docs.push(own);
    store.lines.push(line({ document_id: own.id }));
    const dto = createDto(); delete dto.goldRate;
    await svc.update(userA, own.id, dto);
    expect(own.gold_rate).toBe('10000');
    expect(store.audit.at(-1).newValue).toBe('1 lines');
    await svc.update(userA, own.id, createDto({ goldRate: '8400' }));
    expect(own.gold_rate).toBe('8400');
    expect(store.audit.at(-1).newValue)
      .toBe('1 lines; gold rate override Rs 8400 (branch rate Rs 8500)');
  });
});
