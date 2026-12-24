import * as fs from 'fs';
import * as path from 'path';
import { PostingService } from './posting.service';

/**
 * Counter-wise product inventory (owner plan, 24 Dec 2026;
 * migration 0079). Worked example: product stock 5 pc / 50 g at
 * counter A and 5 pc / 50 g at counter B (branch 10 pc / 100 g);
 * a sale at B leaves A 5/50, B 4/40, branch 9/90 — only B
 * changes. The fake client implements the posting SQL semantics
 * in memory (no Postgres in the sandbox — SQL shape is asserted
 * separately, as in party-counter-balances.spec).
 */
const CO = 'co-1';
const BR = 'br-1';
const A = 'ctr-a';
const B = 'ctr-b';
const PRODUCT = 'prod-1';

function fakeClient() {
  const branch = new Map<string, { qty: number; weight: number }>();
  const counters = new Map<string, { qty: number; weight: number }>();
  const sessions: Record<string, any> = {
    'ses-a': { counter_id: A, branch_id: BR, closed_at: null },
    'ses-b': { counter_id: B, branch_id: BR, closed_at: null },
  };
  const counterRows: Record<string, any> = {
    [A]: { id: A, branch_id: BR, name: 'Counter A' },
    [B]: { id: B, branch_id: BR, name: 'Counter B' },
  };
  const assigned: Record<string, string> = { 'emp-a': A, 'emp-b': B };
  const key = (counter: any, product: string) => `${counter ?? ''}|${product}`;
  const bal = (m: Map<string, any>, k: string) => {
    if (!m.has(k)) m.set(k, { qty: 0, weight: 0 });
    return m.get(k);
  };

  const query = jest.fn(async (sql: string, params: any[] = []) => {
    const s = sql.replace(/\s+/g, ' ');
    if (/AS name FROM .*deleted_at IS NOT NULL/.test(s)) return { rows: [], rowCount: 0 };
    if (/AS branch_ok/.test(s)) {
      return {
        rows: [{
          branch_ok: params[0] === BR ? 1 : null,
          product_ok: params[1] === PRODUCT ? 1 : null,
        }],
        rowCount: 1,
      };
    }
    if (/FROM counter_sessions WHERE id = \$1 AND company_id = \$2/.test(s)) {
      const row = sessions[params[0]];
      return { rows: row ? [{ ...row }] : [], rowCount: row ? 1 : 0 };
    }
    if (/SELECT 1 FROM employee_counters WHERE employee_id/.test(s)) {
      const ok = assigned[params[0]] === params[1];
      return { rows: ok ? [{}] : [], rowCount: ok ? 1 : 0 };
    }
    if (/FROM employee_counters ec JOIN cash_counters/.test(s)) {
      const counterId = assigned[params[1]];
      if (!counterId) return { rows: [], rowCount: 0 };
      if (params[2] && counterRows[counterId].branch_id !== params[2]) return { rows: [], rowCount: 0 };
      return { rows: [{ counter_id: counterId, branch_id: BR, name: counterRows[counterId].name }], rowCount: 1 };
    }
    if (/FROM cash_counters WHERE id = \$1 AND company_id = \$2/.test(s)) {
      const row = counterRows[params[0]];
      return { rows: row ? [{ branch_id: row.branch_id }] : [], rowCount: row ? 1 : 0 };
    }
    if (/SELECT 1 FROM branches WHERE id/.test(s)) return { rows: [{}], rowCount: 1 };
    if (/FROM cash_counters WHERE company_id = \$1 AND branch_id = \$2/.test(s)) {
      return { rows: [{ id: A }], rowCount: 1 }; // branch default = first live counter
    }
    if (/FROM counter_stock cs JOIN products/.test(s)) {
      const b = bal(counters, key(params[2], params[3]));
      return { rows: [{ qty: String(b.qty), weight: String(b.weight), product_name: 'Ring', counter_name: counterRows[params[2]]?.name ?? null }], rowCount: 1 };
    }
    if (/INSERT INTO counter_stock/.test(s)) {
      const b = bal(counters, key(params[2], params[3]));
      if (!/DO NOTHING/.test(s)) { b.qty += Number(params[4]); b.weight += Number(params[5]); }
      return { rows: [], rowCount: 1 };
    }
    if (/INSERT INTO branch_stock/.test(s)) {
      const b = bal(branch, params[1]);
      b.qty += Number(params[3]); b.weight += Number(params[4]);
      return { rows: [], rowCount: 1 };
    }
    return { rows: [], rowCount: 1 };
  });

  return {
    query,
    counterQty: (counter: string | null) => counters.get(key(counter, PRODUCT))?.qty ?? 0,
    counterWeight: (counter: string | null) => counters.get(key(counter, PRODUCT))?.weight ?? 0,
    branchQty: () => branch.get(PRODUCT)?.qty ?? 0,
    branchWeight: () => branch.get(PRODUCT)?.weight ?? 0,
    sumCounterQty: () => [...counters.values()].reduce((n, b) => n + b.qty, 0),
    sumCounterWeight: () => [...counters.values()].reduce((n, b) => n + b.weight, 0),
  };
}

describe('counter-wise product inventory (0079)', () => {
  const svc = new PostingService();

  it('worked example: stock A 5 / B 5, sale at B -> A 5, B 4, branch 9 (only B changes)', async () => {
    const c = fakeClient();
    // Opening stock counter-wise: 5 pc / 50 g on each counter.
    await svc.applyStockDelta(c as any, CO, BR, PRODUCT, '5', '50',
      { counterId: A, preferEmployeeCounter: false });
    await svc.applyStockDelta(c as any, CO, BR, PRODUCT, '5', '50',
      { counterId: B, preferEmployeeCounter: false });
    expect(c.counterQty(A)).toBe(5);
    expect(c.counterQty(B)).toBe(5);
    expect(c.branchQty()).toBe(10);
    expect(c.branchWeight()).toBe(100);

    // Sale of 1 pc / 10 g at counter B (its session, its employee).
    await svc.applyStockDelta(c as any, CO, BR, PRODUCT, '-1', '-10',
      { counterSessionId: 'ses-b', employeeId: 'emp-b' });
    expect(c.counterQty(A)).toBe(5);
    expect(c.counterWeight(A)).toBe(50);
    expect(c.counterQty(B)).toBe(4);
    expect(c.counterWeight(B)).toBe(40);
    expect(c.branchQty()).toBe(9);
    expect(c.branchWeight()).toBe(90);
    // Branch total = sum of counters, always.
    expect(c.sumCounterQty()).toBe(c.branchQty());
    expect(c.sumCounterWeight()).toBe(c.branchWeight());
  });

  it('sale cannot exceed own counter stock even when another counter has enough', async () => {
    const c = fakeClient();
    await svc.applyStockDelta(c as any, CO, BR, PRODUCT, '5', '50', { counterId: A, preferEmployeeCounter: false });
    await svc.applyStockDelta(c as any, CO, BR, PRODUCT, '1', '10', { counterId: B, preferEmployeeCounter: false });
    // B has 1 pc / 10 g; selling 2 pc / 20 g at B is refused
    // although A (and the branch total) could cover it.
    await expect(svc.applyStockDelta(c as any, CO, BR, PRODUCT, '-2', '-20',
      { counterSessionId: 'ses-b', employeeId: 'emp-b', requireCounterStock: true }))
      .rejects.toThrow(/Cannot sell Ring from Counter B: counter stock is 1 pc \/ 10 g, sale needs 2 pc \/ 20 g/);
    expect(c.counterQty(A)).toBe(5);
    expect(c.counterQty(B)).toBe(1);
    expect(c.branchQty()).toBe(6);
    // Weight alone also blocks: qty enough, weight not.
    await expect(svc.applyStockDelta(c as any, CO, BR, PRODUCT, '-1', '-11',
      { counterSessionId: 'ses-b', employeeId: 'emp-b', requireCounterStock: true }))
      .rejects.toThrow(/counter stock is 1 pc \/ 10 g, sale needs 1 pc \/ 11 g/);
    // Exactly the counter stock sells fine, leaving B at zero.
    await svc.applyStockDelta(c as any, CO, BR, PRODUCT, '-1', '-10',
      { counterSessionId: 'ses-b', employeeId: 'emp-b', requireCounterStock: true });
    expect(c.counterQty(B)).toBe(0);
    expect(c.counterWeight(B)).toBe(0);
    expect(c.branchQty()).toBe(5);
  });

  it('purchase at own counter and return to the ORIGINAL counter', async () => {
    const c = fakeClient();
    await svc.applyStockDelta(c as any, CO, BR, PRODUCT, '5', '50', { counterId: A, preferEmployeeCounter: false });
    await svc.applyStockDelta(c as any, CO, BR, PRODUCT, '5', '50', { counterId: B, preferEmployeeCounter: false });

    // Purchase (old gold / jewellery receive) at B adds to B only.
    await svc.applyStockDelta(c as any, CO, BR, PRODUCT, '2', '20',
      { counterSessionId: 'ses-b', employeeId: 'emp-b' });
    expect(c.counterQty(A)).toBe(5);
    expect(c.counterQty(B)).toBe(7);
    expect(c.branchQty()).toBe(12);

    // Sale at A, then its Return processed by B's employee: the
    // stock goes back to A (original counter), never to B.
    await svc.applyStockDelta(c as any, CO, BR, PRODUCT, '-1', '-10',
      { counterSessionId: 'ses-a', employeeId: 'emp-a' });
    expect(c.counterQty(A)).toBe(4);
    await svc.applyStockDelta(c as any, CO, BR, PRODUCT, '1', '10',
      { counterSessionId: 'ses-a', employeeId: 'emp-b', originalCounter: true, preferEmployeeCounter: false });
    expect(c.counterQty(A)).toBe(5);
    expect(c.counterQty(B)).toBe(7);
    expect(c.branchQty()).toBe(12);
    expect(c.sumCounterQty()).toBe(c.branchQty());
  });

  it('plain employee selling from another counter is refused, nothing moves', async () => {
    const c = fakeClient();
    await svc.applyStockDelta(c as any, CO, BR, PRODUCT, '5', '50', { counterId: B, preferEmployeeCounter: false });
    await expect(svc.applyStockDelta(c as any, CO, BR, PRODUCT, '-1', '-10',
      { counterSessionId: 'ses-b', employeeId: 'emp-a' })).rejects.toThrow(/assigned counter/);
    await expect(svc.applyStockDelta(c as any, CO, BR, PRODUCT, '-1', '-10',
      { counterId: B, employeeId: 'emp-a' })).rejects.toThrow(/assigned counter/);
    expect(c.counterQty(B)).toBe(5);
    expect(c.branchQty()).toBe(5);
    // Manager authorised for every counter in the branch.
    await svc.applyStockDelta(c as any, CO, BR, PRODUCT, '-1', '-10',
      { counterId: B, employeeId: 'emp-a', mayUseAnyCounter: true });
    expect(c.counterQty(B)).toBe(4);
    expect(c.branchQty()).toBe(4);
  });

  it('allocation fallbacks: employee counter, branch default, unassigned bucket', async () => {
    const c = fakeClient();
    // Session-less adjustment by counter B's employee -> counter B.
    await svc.applyStockDelta(c as any, CO, BR, PRODUCT, '2', '20', { employeeId: 'emp-b' });
    expect(c.counterQty(B)).toBe(2);
    // Opening with no counter named (Manager) -> branch default A,
    // branch total preserved.
    await svc.applyStockDelta(c as any, CO, BR, PRODUCT, '3', '30',
      { employeeId: 'emp-b', mayUseAnyCounter: true, preferEmployeeCounter: false });
    expect(c.counterQty(A)).toBe(3);
    // No context at all (inter-branch leg) -> branch default.
    await svc.applyStockDelta(c as any, CO, BR, PRODUCT, '1', '10');
    expect(c.counterQty(A)).toBe(4);
    expect(c.branchQty()).toBe(6);
    expect(c.sumCounterQty()).toBe(c.branchQty());
  });

  it('approved transfer legs move counter stock only, branch total unchanged', async () => {
    const c = fakeClient();
    await svc.applyStockDelta(c as any, CO, BR, PRODUCT, '5', '50', { counterId: A, preferEmployeeCounter: false });
    await svc.applyStockDelta(c as any, CO, BR, PRODUCT, '5', '50', { counterId: B, preferEmployeeCounter: false });
    // The two legs CounterStockTransfersService.approve posts.
    await svc.applyCounterStockDelta(c as any, CO, BR, PRODUCT, A, '-2', '-20');
    await svc.applyCounterStockDelta(c as any, CO, BR, PRODUCT, B, '2', '20');
    expect(c.counterQty(A)).toBe(3);
    expect(c.counterQty(B)).toBe(7);
    expect(c.branchQty()).toBe(10);
    expect(c.branchWeight()).toBe(100);
    expect(c.sumCounterQty()).toBe(c.branchQty());
  });

  it('migration 0079 shape: counter stock, tag counter, opening counter, transfers, RLS, backfill', () => {
    const sql = fs.readFileSync(
      path.join(__dirname, '../../../../db/migrations/0079_counter_product_inventory.sql'),
      'utf8',
    );
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS counter_stock/);
    expect(sql).toMatch(/COALESCE\(counter_id, '00000000-0000-0000-0000-000000000000'::uuid\)/);
    expect(sql).toMatch(/ALTER TABLE counter_stock ENABLE ROW LEVEL SECURITY/);
    expect(sql).toMatch(/CREATE POLICY tenant_isolation ON counter_stock/);
    expect(sql).toMatch(/INSERT INTO counter_stock[\s\S]*FROM branch_stock[\s\S]*NOT EXISTS/);
    expect(sql).toMatch(/ALTER TABLE stock_items\s+ADD COLUMN IF NOT EXISTS counter_id/);
    expect(sql).toMatch(/UPDATE stock_items i\s+SET counter_id/);
    expect(sql).toMatch(/ALTER TABLE opening_stock_lines\s+ADD COLUMN IF NOT EXISTS counter_id/);
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS counter_stock_transfers/);
    expect(sql).toMatch(/status IN \('pending', 'approved', 'rejected'\)/);
    expect(sql).toMatch(/ALTER TABLE counter_stock_transfers ENABLE ROW LEVEL SECURITY/);
  });

  it('stock APIs expose the counter + branch breakdown', () => {
    const products = fs.readFileSync(path.join(__dirname, '../products/products.service.ts'), 'utf8');
    expect(products).toMatch(/counter_breakdown/);
    expect(products).toMatch(/branch_breakdown/);
    expect(products).toMatch(/FROM counter_stock cs/);
    const reports = fs.readFileSync(path.join(__dirname, '../reports/reports.service.ts'), 'utf8');
    expect(reports).toMatch(/counter_breakdown/);
    const sales = fs.readFileSync(path.join(__dirname, '../readymadesales/readymadesales.service.ts'), 'utf8');
    expect(sales).toMatch(/counter_name/);
    expect(sales).toMatch(/belongs to another counter/);
  });
});
