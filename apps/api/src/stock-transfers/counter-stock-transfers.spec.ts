import { CounterStockTransfersService } from './counter-stock-transfers.service';

/**
 * Explicit counter stock transfers (migration 0079): pending
 * until the receiving counter approves — stock stays at the
 * sending counter — reject needs a reason, sender creates and
 * receiver decides (Manager either side). In-memory fake client,
 * as in the posting counter specs (no Postgres in the sandbox).
 */
const CO = 'co-1';
const BR = 'br-1';
const A = 'ctr-a';
const B = 'ctr-b';
const PRODUCT = 'prod-1';

const user = (employeeId: string, rights: string[] = ['stock_items.view', 'stock_items.edit']): any => ({
  companyId: CO, employeeId, sessionId: 'ses', deviceId: 'dev', branchId: BR,
  rights, revokedRights: [], modules: [], pages: [], isPlatform: false, totpPending: false,
});
const empA = user('emp-a');
const empB = user('emp-b');
const manager = user('emp-m', ['stock_items.view', 'stock_items.edit', 'counters.manage']);

function harness() {
  const transfers = new Map<string, any>();
  const stock = new Map<string, { qty: number; weight: number }>([
    [A, { qty: 5, weight: 50 }],
    [B, { qty: 5, weight: 50 }],
  ]);
  const assigned: Record<string, string> = { 'emp-a': A, 'emp-b': B };
  let seq = 0;

  const client = {
    query: jest.fn(async (sql: string, params: any[] = []) => {
      const s = sql.replace(/\s+/g, ' ');
      if (/FROM cash_counters WHERE id = \$1 AND company_id = \$2 AND branch_id = \$3/.test(s)) {
        return [A, B].includes(params[0])
          ? { rows: [{ id: params[0], name: params[0] === A ? 'Counter A' : 'Counter B' }], rowCount: 1 }
          : { rows: [], rowCount: 0 };
      }
      if (/SELECT 1 FROM employee_counters/.test(s)) {
        const ok = assigned[params[0]] === params[1];
        return { rows: ok ? [{}] : [], rowCount: ok ? 1 : 0 };
      }
      if (/FROM products WHERE id = \$1/.test(s)) {
        return { rows: params[0] === PRODUCT ? [{ id: PRODUCT }] : [], rowCount: 1 };
      }
      if (/FROM counter_stock\s/.test(s)) {
        const held = stock.get(params[2]) ?? { qty: 0, weight: 0 };
        return { rows: [{ qty: String(held.qty), weight: String(held.weight) }], rowCount: 1 };
      }
      if (/INSERT INTO counter_stock_transfers/.test(s)) {
        const id = `tr-${++seq}`;
        transfers.set(id, {
          id, company_id: params[0], branch_id: params[1],
          from_counter_id: params[2], to_counter_id: params[3],
          product_id: params[4], stock_item_id: params[5],
          qty: params[6], weight: params[7], status: 'pending',
          requested_by: params[9],
        });
        return { rows: [{ id }], rowCount: 1 };
      }
      if (/FROM counter_stock_transfers WHERE id = \$1/.test(s)) {
        const t = transfers.get(params[0]);
        return { rows: t ? [{ ...t }] : [], rowCount: t ? 1 : 0 };
      }
      if (/UPDATE counter_stock_transfers SET status = 'approved'/.test(s)) {
        const t = transfers.get(params[0]);
        t.status = 'approved'; t.decided_by = params[1];
        return { rows: [], rowCount: 1 };
      }
      if (/UPDATE counter_stock_transfers SET status = 'rejected'/.test(s)) {
        const t = transfers.get(params[0]);
        t.status = 'rejected'; t.decided_by = params[1]; t.reject_reason = params[2];
        return { rows: [], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    }),
  };
  const db: any = { withTenant: (_co: string, fn: any) => fn(client) };
  const audit: any = { log: jest.fn(async () => undefined) };
  const posting: any = {
    applyCounterStockDelta: jest.fn(async (
      _client: any, _co: string, _br: string, _product: string,
      counterId: string, dQty: string, dWeight: string,
    ) => {
      const held = stock.get(counterId) ?? { qty: 0, weight: 0 };
      held.qty += Number(dQty); held.weight += Number(dWeight);
      stock.set(counterId, held);
    }),
  };
  return {
    svc: new CounterStockTransfersService(db, audit, posting),
    transfers, stock, audit, posting,
  };
}

const dto = (over: any = {}) => ({
  branchId: BR, fromCounterId: A, toCounterId: B,
  productId: PRODUCT, qty: '2', weight: '20', ...over,
});

describe('counter stock transfers (0079)', () => {
  it('pending keeps stock at sender; receiving counter approval moves it', async () => {
    const h = harness();
    const created = await h.svc.create(empA, dto());
    expect(created.status).toBe('pending');
    // Nothing has moved yet.
    expect(h.stock.get(A)).toEqual({ qty: 5, weight: 50 });
    expect(h.stock.get(B)).toEqual({ qty: 5, weight: 50 });
    expect(h.posting.applyCounterStockDelta).not.toHaveBeenCalled();

    // Sender cannot approve their own request; receiver can.
    await expect(h.svc.approve(empA, created.id)).rejects.toThrow(/receiving counter/);
    const approved = await h.svc.approve(empB, created.id);
    expect(approved.status).toBe('approved');
    expect(h.stock.get(A)).toEqual({ qty: 3, weight: 30 });
    expect(h.stock.get(B)).toEqual({ qty: 7, weight: 70 });
    // Branch total unchanged; decided history recorded + audited.
    expect(h.stock.get(A)!.qty + h.stock.get(B)!.qty).toBe(10);
    expect(h.transfers.get(created.id).decided_by).toBe('emp-b');
    expect(h.audit.log).toHaveBeenCalledTimes(2);
    // A decided transfer cannot be decided again.
    await expect(h.svc.approve(empB, created.id)).rejects.toThrow(/pending/);
  });

  it('reject needs a reason and never moves stock; Manager may act either side', async () => {
    const h = harness();
    const created = await h.svc.create(manager, dto());
    await expect(h.svc.reject(empB, created.id, '  ')).rejects.toThrow(/reason/);
    const rejected = await h.svc.reject(empB, created.id, 'Counter B is full');
    expect(rejected.status).toBe('rejected');
    expect(h.transfers.get(created.id).reject_reason).toBe('Counter B is full');
    expect(h.stock.get(A)).toEqual({ qty: 5, weight: 50 });
    expect(h.stock.get(B)).toEqual({ qty: 5, weight: 50 });
    expect(h.posting.applyCounterStockDelta).not.toHaveBeenCalled();
  });

  it('only the sending counter creates; over-transfer and same-counter refused', async () => {
    const h = harness();
    await expect(h.svc.create(empB, dto())).rejects.toThrow(/sending counter/);
    await expect(h.svc.create(empA, dto({ qty: '6' }))).rejects.toThrow(/less than the requested/);
    await expect(h.svc.create(empA, dto({ toCounterId: A }))).rejects.toThrow(/must differ/);
    await expect(h.svc.create(empA, dto({ qty: '0', weight: '0' }))).rejects.toThrow(/quantity and\/or a weight/);
    expect(h.transfers.size).toBe(0);
  });
});
