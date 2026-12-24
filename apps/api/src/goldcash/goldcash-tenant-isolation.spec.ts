import { GoldCashService } from './goldcash.service';

/**
 * Tenant isolation, Lane A1 (goldcash). RLS is ENABLEd, not FORCEd, and the
 * app connects as table owner, so only explicit company_id predicates scope
 * these queries (the list was previously unscoped entirely). The fake below
 * has DB semantics for the predicates that matter: a company filter is
 * applied ONLY when the SQL text carries it (with the parameter it names),
 * so dropping a predicate from the service makes the foreign-company rows
 * visible again and fails these tests.
 */

const userA: any = {
  employeeId: 'emp-a', companyId: 'co-a', branchId: 'br-a',
  sessionId: 's1', deviceId: null, isPlatform: false, roles: ['Manager'],
  rights: ['gold_cast.create','gold_cast.post','gold_cast.return','gold_cast_jewellery.create','gold_cast_jewellery.post','gold_cast_jewellery.return','jewellery_order.create','jewellery_order.post','jewellery_order.return','jewellery_receive.create','jewellery_receive.post','jewellery_receive.return','old_gold_purchase.create','old_gold_purchase.post','old_gold_purchase.return','gold_cash.receive.create','gold_cash.receive.post','gold_cash.receive.return','gold_cash.payment.create','gold_cash.payment.post','gold_cash.payment.return','sales.create','sales.post','sales.return','sales.view','sales.print','stock_items.view','stock_items.add','stock_items.edit','stock_items.delete','stock_items.restore','sales.edit','sales.delete','sales.restore','sales.export','stock_items.print','stock_items.export','expenses.create','gold_conversion.create','gold_conversion.post','gold_conversion.return','stock_conversion.create','stock_conversion.post','stock_conversion.return','inter_branch_transfer.create','inter_branch_transfer.dispatch','inter_branch_transfer.receive','inter_branch_transfer.return','counter_transfer.create','counter_transfer.post','melting_refining.create','melting_refining.post','melting_refining.receive','melting_refining.return','melting_refining.close','repair_jobs.create','repair_jobs.status','repair_jobs.deliver','repair_jobs.return','workshop.create','workshop.post','workshop.return','workshop.close','workshop.charge_loss','parties.manage','products.manage','counters.manage','counters.verify','opening_balances.view','opening_balances.add','opening_balances.edit','opening_balances.delete','opening_balances.restore','opening_balances.print','opening_balances.export','opening_balances.post','opening_stock.view','opening_stock.add','opening_stock.edit','opening_stock.delete','opening_stock.restore','opening_stock.print','opening_stock.export','opening_stock.post','crm.manage','crm.send','sharing.manage','sharing.share','attachments.upload','hr_payroll.salary','hr_payroll.attendance','hr_payroll.advance','hr_payroll.bonus','hr_payroll.prepare','hr_payroll.finalise','hr_payroll.override','reports.templates','gold_rate.view','gold_rate.set','company_admin.manage','audit.view','dashboard.view'], modules: [], pages: [], totpPending: false,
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
    counter_sessions: [
      { id: 'sess-a', company_id: 'co-a' },
      { id: 'sess-b', company_id: 'co-b' },
    ],
    docs: [] as any[],
  };
  let seq = 0;
  const doc = (over: any) => ({
    id: `doc-${++seq}`, company_id: 'co-a', branch_id: 'br-a', kind: 'receive', party_id: 'party-a',
    doc_date: '2026-12-01', status: 'draft', gold_1: '5.000', amount_1: '0', gold_2: '0', amount_2: '0',
    conv_type: 1, gold_convert: '0', amount_convert: '0', counter_session_id: null, narration: null,
    posted_gold_delta: null, posted_amount_delta: null, is_return: false,
    original_document_id: null, company_doc_no: null, branch_serial_no: null,
    deleted_at: null, deleted_by: null, delete_reason: null, created_at: seq, ...over,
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
  const withParty = (sql: string, d: any) => {
    const party = store.parties.find((p: any) => p.id === d.party_id
      && (!sql.includes('p.company_id = d.company_id') || p.company_id === d.company_id));
    return party ? { ...d, party_name: party.name } : null;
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

    if ((m = sql.match(/^SELECT id FROM (branches|parties|counter_sessions) WHERE id = \$1/))) {
      const scope = companyScope(sql, params);
      const rows = store[m[1]].filter((r: any) => r.id === params[0] && (scope === null || r.company_id === scope));
      return { rows, rowCount: rows.length };
    }
    if (sql.startsWith('INSERT INTO gold_cash_documents')) {
      const isReturn = sql.includes('original_document_id');
      const d = isReturn
        ? doc({
            company_id: params[0], branch_id: params[1], kind: params[2], party_id: params[3],
            doc_date: params[4], status: 'posted', gold_1: params[5], amount_1: params[6],
            gold_2: params[7], amount_2: params[8], conv_type: params[9], gold_convert: params[10],
            amount_convert: params[11], counter_session_id: params[12], narration: params[13],
            posted_gold_delta: params[14], posted_amount_delta: params[15], is_return: true,
            original_document_id: params[16], company_doc_no: params[17], branch_serial_no: params[18],
          })
        : doc({
            company_id: params[0], branch_id: params[1], kind: params[2], party_id: params[3],
            doc_date: params[4], gold_1: params[5], amount_1: params[6], gold_2: params[7],
            amount_2: params[8], conv_type: params[9], gold_convert: params[10],
            amount_convert: params[11], counter_session_id: params[12], narration: params[13],
          });
      store.docs.push(d);
      return { rows: [{ id: d.id }], rowCount: 1 };
    }
    if (sql.startsWith('SELECT code FROM branches')) {
      const scope = companyScope(sql, params);
      const rows = store.branches.filter((b: any) => b.id === params[0] && (scope === null || b.company_id === scope));
      return { rows, rowCount: rows.length };
    }
    if (sql.includes('FROM gold_cash_documents d') && !sql.includes('d.id = $1')) { // list
      const rows = store.docs
        .filter((d: any) => (params[2] ? d.deleted_at : !d.deleted_at))
        .filter((d: any) => params[0] === null || (Array.isArray(params[0]) ? params[0].includes(d.kind) : d.kind === params[0]))
        .filter((d: any) => params[1] === null || d.status === params[1])
        .filter((d: any) => !sql.includes('d.company_id = $4') || d.company_id === params[3])
        .map((d: any) => withParty(sql, d))
        .filter(Boolean);
      return { rows, rowCount: rows.length };
    }
    if (sql.includes('party_name') && sql.includes('d.id = $1')) { // getOne
      const d = scopedDoc(sql, params, params[0]);
      const row = d && !d.deleted_at ? withParty(sql, d) : null;
      return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
    }
    if (sql.startsWith('SELECT id FROM gold_cash_documents WHERE original_document_id')) {
      const scope = companyScope(sql, params);
      const rows = store.docs.filter((d: any) => d.original_document_id === params[0] && d.is_return
        && d.status === 'posted' && (scope === null || d.company_id === scope));
      return { rows, rowCount: rows.length };
    }
    if (sql.startsWith('SELECT * FROM gold_cash_documents WHERE id = $1')) {
      const d = scopedDoc(sql, params, params[0]);
      const rows = d && (!sql.includes('deleted_at IS NULL') || !d.deleted_at) ? [d] : [];
      return { rows, rowCount: rows.length };
    }
    if (sql.startsWith('UPDATE gold_cash_documents')) {
      const idParam = Number(sql.match(/WHERE id = \$(\d+)/)![1]);
      const d = scopedDoc(sql, params, params[idParam - 1]);
      if (!d) return { rows: [], rowCount: 0 };
      if (sql.includes("status = 'posted'")) {
        d.status = 'posted'; d.company_doc_no = params[0]; d.branch_serial_no = params[1];
        d.posted_gold_delta = params[2]; d.posted_amount_delta = params[3];
      } else if (sql.includes('SET party_id')) {
        d.party_id = params[1]; d.doc_date = params[2]; d.gold_1 = params[3]; d.amount_1 = params[4];
        d.gold_2 = params[5]; d.amount_2 = params[6]; d.conv_type = params[7];
        d.gold_convert = params[8]; d.amount_convert = params[9];
        d.counter_session_id = params[10]; d.narration = params[11];
      } else if (sql.includes('deleted_at = now()')) {
        d.deleted_at = 'now'; d.deleted_by = params[1]; d.delete_reason = params[2];
      } else if (sql.includes('deleted_at = NULL')) {
        d.deleted_at = null; d.deleted_by = null; d.delete_reason = null;
      }
      return { rows: [], rowCount: 1 };
    }
    throw new Error(`fake DB: unhandled SQL: ${sql}`);
  };

  const posting = {
    partyBalanceForUpdate: jest.fn(async () => ({ gold: '0', amount: '0' })),
    applyPartyDelta: jest.fn(async () => undefined),
    applyCounterMovement: jest.fn(async () => undefined),
  };
  const svc = new GoldCashService(
    { withTenant: jest.fn(async (_c: string, fn: any) => fn({ query })) } as any,
    { log: jest.fn(async () => undefined) } as any,
    { allocate: jest.fn(async () => ({ companyDocNo: 'GR-2026-000001', branchSerialNo: 'GR-01-2026-000001' })) } as any,
    posting as any,
  );
  return { store, svc, posting, doc };
}

const createDto = (over: any = {}) => ({
  branchId: 'br-a', kind: 'receive', partyId: 'party-a', docDate: '2026-12-01',
  gold1: '5', ...over,
});
const updateDto = (over: any = {}) => ({
  partyId: 'party-a', docDate: '2026-12-01', gold1: '5', ...over,
});

describe('goldcash tenant isolation (Lane A1)', () => {
  it('list returns only own-company rows', async () => {
    const { store, svc, doc } = makeWorld();
    const own = doc({}); const foreign = doc({ company_id: 'co-b', branch_id: 'br-b', party_id: 'party-b' });
    store.docs.push(own, foreign);
    const rows = await svc.list(userA, {});
    expect(rows.map((r: any) => r.id)).toEqual([own.id]);
    expect(rows[0].party_name).toBe('Party A');
  });

  it('getOne: foreign id is not found, own id loads', async () => {
    const { store, svc, doc } = makeWorld();
    const own = doc({}); const foreign = doc({ company_id: 'co-b', branch_id: 'br-b', party_id: 'party-b' });
    store.docs.push(own, foreign);
    await expect(svc.getOne(userA, foreign.id)).rejects.toThrow('Document not found');
    expect((await svc.getOne(userA, own.id)).party_name).toBe('Party A');
  });

  it('post / return / update / delete / restore refuse a foreign id and change nothing', async () => {
    const { store, svc, posting, doc } = makeWorld();
    const foreignDraft = doc({ company_id: 'co-b', branch_id: 'br-b', party_id: 'party-b' });
    const foreignPosted = doc({
      company_id: 'co-b', branch_id: 'br-b', party_id: 'party-b', status: 'posted',
      company_doc_no: 'GR-2026-000009', posted_gold_delta: '-5.000', posted_amount_delta: '0',
    });
    const foreignDeleted = doc({ company_id: 'co-b', branch_id: 'br-b', party_id: 'party-b', deleted_at: 'x', delete_reason: 'r' });
    store.docs.push(foreignDraft, foreignPosted, foreignDeleted);

    await expect(svc.post(userA, foreignDraft.id)).rejects.toThrow('Document not found');
    await expect(svc.returnDocument(userA, foreignPosted.id, { docDate: '2026-12-02' }))
      .rejects.toThrow('Original document not found');
    await expect(svc.update(userA, foreignDraft.id, updateDto())).rejects.toThrow('Document not found');
    await expect(svc.delete(userA, foreignDraft.id, 'reason')).rejects.toThrow('Document not found');
    await expect(svc.restore(userA, foreignDeleted.id)).rejects.toThrow('Deleted document not found');

    expect(foreignDraft.status).toBe('draft');
    expect(foreignDraft.deleted_at).toBeNull();
    expect(foreignDeleted.deleted_at).toBe('x');
    expect(store.docs).toHaveLength(3); // no return document was created
    expect(posting.applyPartyDelta).not.toHaveBeenCalled();
    expect(posting.applyCounterMovement).not.toHaveBeenCalled();
  });

  it('create refuses foreign branch, party and counter session; own create succeeds', async () => {
    const { store, svc } = makeWorld();
    await expect(svc.create(userA, createDto({ branchId: 'br-b' }))).rejects.toThrow('Branch not found: br-b');
    await expect(svc.create(userA, createDto({ partyId: 'party-b' }))).rejects.toThrow('Party not found: party-b');
    await expect(svc.create(userA, createDto({ counterSessionId: 'sess-b' })))
      .rejects.toThrow('Counter session not found: sess-b');
    const made = await svc.create(userA, createDto({ counterSessionId: 'sess-a' }));
    expect(made.status).toBe('draft');
    expect(store.docs.find((d: any) => d.id === made.id).company_id).toBe('co-a');
  });

  it('draft update refuses foreign party / counter session', async () => {
    const { store, svc, doc } = makeWorld();
    const own = doc({});
    store.docs.push(own);
    await expect(svc.update(userA, own.id, updateDto({ partyId: 'party-b' }))).rejects.toThrow('Party not found: party-b');
    await expect(svc.update(userA, own.id, updateDto({ counterSessionId: 'sess-b' })))
      .rejects.toThrow('Counter session not found: sess-b');
    expect(own.party_id).toBe('party-a');
    expect(own.counter_session_id).toBeNull();
  });

  it('return of an own posted document refuses a foreign counter session, own session posts the inverse', async () => {
    const { store, svc, posting, doc } = makeWorld();
    const own = doc({
      status: 'posted', company_doc_no: 'GR-2026-000001',
      posted_gold_delta: '-5.000', posted_amount_delta: '0',
    });
    store.docs.push(own);
    await expect(svc.returnDocument(userA, own.id, { docDate: '2026-12-02', counterSessionId: 'sess-b' }))
      .rejects.toThrow('Counter session not found: sess-b');
    expect(store.docs).toHaveLength(1);
    const ret = await svc.returnDocument(userA, own.id, { docDate: '2026-12-02', counterSessionId: 'sess-a' });
    expect(ret.deltas).toEqual({ dGold: '5.000', dAmount: '0' });
    expect(posting.applyPartyDelta).toHaveBeenCalledWith(
      expect.anything(), 'co-a', 'party-a', '5.000', '0', expect.anything(),
    );
  });

  it('own draft still posts with unchanged deltas', async () => {
    const { store, svc, doc } = makeWorld();
    const own = doc({});
    store.docs.push(own);
    const posted = await svc.post(userA, own.id);
    expect(posted.deltas).toEqual({ dGold: '-5.000', dAmount: '0' }); // receive reduces the balance
    expect(own.status).toBe('posted');
  });
});
