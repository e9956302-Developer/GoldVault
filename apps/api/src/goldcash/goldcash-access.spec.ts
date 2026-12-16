import { GoldCashService } from './goldcash.service';
import { actionForRoute, hasRight } from '../auth/rights';
import { canOpenFavourite, favouritePage } from '../auth/favourites';

/**
 * Gold/Cash Receive and Payment as separate pages/grants (owner,
 * 16 Dec 2026). Direction rights gold_cash.<kind>.<action> are enforced
 * in the service per document: a Receive grant can never create, view,
 * post, return, edit, delete or restore a Payment document (and vice
 * versa). Legacy combined holders are copied to both directions by
 * migration 0050, so no runtime legacy fallback exists here.
 */

const user = (rights: string[], over: any = {}): any => ({
  employeeId: 'emp-1', companyId: 'co-1', branchId: 'br-1',
  sessionId: 's1', deviceId: null, isPlatform: false, roles: ['Cashier'],
  rights, revokedRights: [], modules: ['gold_cash'], pages: [], totpPending: false,
  ...over,
});
const receiveOnly = user([
  'gold_cash.receive.create', 'gold_cash.receive.post', 'gold_cash.receive.return',
  'gold_cash.receive.delete', 'gold_cash.receive.restore',
]);
const paymentOnly = user([
  'gold_cash.payment.create', 'gold_cash.payment.post', 'gold_cash.payment.return',
  'gold_cash.payment.delete', 'gold_cash.payment.restore',
]);

function makeWorld() {
  const docs: any[] = [];
  let seq = 0;
  const doc = (over: any = {}) => ({
    id: `doc-${++seq}`, company_id: 'co-1', branch_id: 'br-1', kind: 'receive',
    party_id: 'party-1', doc_date: '2026-12-16', status: 'draft',
    gold_1: '5.000', amount_1: '0', gold_2: '0', amount_2: '0', conv_type: 1,
    gold_convert: '0', amount_convert: '0', counter_session_id: null, narration: null,
    posted_gold_delta: null, posted_amount_delta: null, is_return: false,
    original_document_id: null, company_doc_no: null, branch_serial_no: null,
    deleted_at: null, delete_reason: null, created_at: seq, ...over,
  });
  const query = async (sqlRaw: string, params: any[] = []) => {
    const sql = sqlRaw.replace(/\s+/g, ' ');
    // Deleted-reference guard queries: masters in these fakes are live.
    if (sql.includes('AS name FROM') && sql.includes('deleted_at IS NOT NULL')) return { rows: [], rowCount: 0 };
    if (sql.includes('AS ref_id FROM')) return { rows: [], rowCount: 0 };
    if (sql.startsWith('SELECT c.id FROM counter_sessions s JOIN cash_counters')) return { rows: [], rowCount: 0 };
    if (/^SELECT id FROM (branches|parties|counter_sessions)/.test(sql)) {
      return { rows: [{ id: params[0] }], rowCount: 1 };
    }
    if (sql.startsWith('INSERT INTO gold_cash_documents')) {
      const d = doc({ kind: params[2], party_id: params[3] });
      docs.push(d);
      return { rows: [{ id: d.id }], rowCount: 1 };
    }
    if (sql.includes('FROM gold_cash_documents d') && !sql.includes('d.id = $1')) {
      const kinds: string[] = params[0];
      const rows = docs
        .filter((d) => (params[2] ? d.deleted_at : !d.deleted_at))
        .filter((d) => kinds.includes(d.kind))
        .filter((d) => params[1] === null || d.status === params[1])
        .map((d) => ({ ...d, party_name: 'Party' }));
      return { rows, rowCount: rows.length };
    }
    if (sql.includes('party_name') && sql.includes('d.id = $1')) {
      const d = docs.find((x) => x.id === params[0] && !x.deleted_at);
      return { rows: d ? [{ ...d, party_name: 'Party' }] : [], rowCount: d ? 1 : 0 };
    }
    if (sql.startsWith('SELECT * FROM gold_cash_documents WHERE id = $1')) {
      const d = docs.find((x) => x.id === params[0]
        && (!sql.includes('deleted_at IS NULL') || !x.deleted_at));
      return { rows: d ? [d] : [], rowCount: d ? 1 : 0 };
    }
    if (sql.startsWith('UPDATE gold_cash_documents')) return { rows: [], rowCount: 1 };
    throw new Error(`fake DB: unhandled SQL: ${sql}`);
  };
  const svc = new GoldCashService(
    { withTenant: jest.fn(async (_c: string, fn: any) => fn({ query })) } as any,
    { log: jest.fn(async () => undefined) } as any,
    { allocate: jest.fn(async () => ({ companyDocNo: 'GR-2026-000001', branchSerialNo: 'GR-01-2026-000001' })) } as any,
    {
      partyBalanceForUpdate: jest.fn(async () => ({ gold: '0', amount: '0' })),
      applyPartyDelta: jest.fn(async () => undefined),
      applyCounterMovement: jest.fn(async () => undefined),
    } as any,
  );
  return { docs, svc, doc };
}

const createDto = (kind: string) => ({
  branchId: 'br-1', kind, partyId: 'party-1', docDate: '2026-12-16', gold1: '5',
});
const updateDto = { partyId: 'party-1', docDate: '2026-12-16', gold1: '5' };

describe('gold/cash direction grants', () => {
  it('hasRight: direction rights never imply the other direction; revoke wins', () => {
    expect(hasRight(receiveOnly, 'gold_cash.receive.add')).toBe(true); // create implies add
    expect(hasRight(receiveOnly, 'gold_cash.receive.view')).toBe(true);
    expect(hasRight(receiveOnly, 'gold_cash.payment.add')).toBe(false);
    expect(hasRight(receiveOnly, 'gold_cash.payment.view')).toBe(false);
    expect(hasRight(paymentOnly, 'gold_cash.receive.post')).toBe(false);
    const revoked = user(['gold_cash.receive.manage'], { revokedRights: ['gold_cash.receive.post'] });
    expect(hasRight(revoked, 'gold_cash.receive.post')).toBe(false);
    expect(hasRight(revoked, 'gold_cash.receive.add')).toBe(true);
    // Legacy combined right alone grants neither direction (migration
    // 0050 copies existing holders to both; new grants are per direction).
    expect(hasRight(user(['gold_cash.create']), 'gold_cash.receive.add')).toBe(false);
    // Package cut still applies through the gold_cash module.
    expect(hasRight(user(['gold_cash.receive.create'], { modules: ['gold_cast'] }),
      'gold_cash.receive.add')).toBe(false);
  });

  it('route guard leaves gold-cash + its print to service direction checks', () => {
    expect(actionForRoute('POST', '/api/gold-cash')).toBeNull();
    expect(actionForRoute('GET', '/api/gold-cash')).toBeNull();
    expect(actionForRoute('GET', '/api/print/data/gold_cash/abc')).toBeNull();
    expect(actionForRoute('GET', '/api/print/data/gold_cast/abc')).toBe('gold_cast.print');
  });

  it('create: own direction passes, other direction refused', async () => {
    const { svc, docs } = makeWorld();
    await expect(svc.create(receiveOnly, createDto('receive'))).resolves.toMatchObject({ status: 'draft' });
    await expect(svc.create(receiveOnly, createDto('payment')))
      .rejects.toThrow('Missing right: gold_cash.payment.add');
    await expect(svc.create(paymentOnly, createDto('payment'))).resolves.toMatchObject({ status: 'draft' });
    await expect(svc.create(paymentOnly, createDto('receive')))
      .rejects.toThrow('Missing right: gold_cash.receive.add');
    expect(docs.map((d) => d.kind)).toEqual(['receive', 'payment']);
  });

  it('list/getOne: only granted direction rows are visible', async () => {
    const { svc, docs, doc } = makeWorld();
    const rec = doc({ kind: 'receive' });
    const pay = doc({ kind: 'payment' });
    docs.push(rec, pay);
    expect((await svc.list(receiveOnly, {})).map((r: any) => r.id)).toEqual([rec.id]);
    expect((await svc.list(paymentOnly, {})).map((r: any) => r.id)).toEqual([pay.id]);
    await expect(svc.list(receiveOnly, { kind: 'payment' }))
      .rejects.toThrow('Missing right: gold_cash.payment.view');
    await expect(svc.getOne(receiveOnly, pay.id))
      .rejects.toThrow('Missing right: gold_cash.payment.view');
    expect((await svc.getOne(receiveOnly, rec.id)).kind).toBe('receive');
    await expect(svc.list(user([]), {})).rejects.toThrow(/Missing right: gold_cash\.receive\.view/);
  });

  it('post/return/edit/delete/restore refuse the other direction', async () => {
    const { svc, docs, doc } = makeWorld();
    const payDraft = doc({ kind: 'payment' });
    const payPosted = doc({
      kind: 'payment', status: 'posted', company_doc_no: 'GP-2026-000001',
      posted_gold_delta: '5.000', posted_amount_delta: '0.00',
    });
    const payDeleted = doc({ kind: 'payment', deleted_at: 'x', delete_reason: 'r' });
    docs.push(payDraft, payPosted, payDeleted);
    await expect(svc.post(receiveOnly, payDraft.id))
      .rejects.toThrow('Missing right: gold_cash.payment.post');
    await expect(svc.returnDocument(receiveOnly, payPosted.id, { docDate: '2026-12-16' }))
      .rejects.toThrow('Missing right: gold_cash.payment.return');
    await expect(svc.update(receiveOnly, payDraft.id, updateDto))
      .rejects.toThrow('Missing right: gold_cash.payment.edit');
    await expect(svc.delete(receiveOnly, payDraft.id, 'reason'))
      .rejects.toThrow('Missing right: gold_cash.payment.delete');
    await expect(svc.restore(receiveOnly, payDeleted.id))
      .rejects.toThrow('Missing right: gold_cash.payment.restore');
    expect(payDraft.status).toBe('draft');
    expect(payDeleted.deleted_at).toBe('x');
  });

  it('favourites pin each direction separately; legacy pin resolves to Receive', () => {
    expect(favouritePage('/gold-cash/receive')?.page_key).toBe('gold_cash.receive');
    expect(favouritePage('/gold-cash/payment')?.page_key).toBe('gold_cash.payment');
    expect(favouritePage('/gold-cash')?.href).toBe('/gold-cash/receive');
    expect(favouritePage('gold_cash.payment')?.href).toBe('/gold-cash/payment');
    expect(canOpenFavourite(receiveOnly, '/gold-cash/receive')).toBe(true);
    expect(canOpenFavourite(receiveOnly, '/gold-cash/payment')).toBe(false);
    expect(canOpenFavourite(paymentOnly, '/gold-cash/payment')).toBe(true);
    expect(canOpenFavourite(paymentOnly, '/gold-cash/receive')).toBe(false);
    expect(canOpenFavourite(receiveOnly, '/gold-cash')).toBe(true); // legacy pin
  });
});
