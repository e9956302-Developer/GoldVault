import { DashboardService } from './dashboard.service';
import { computeBoxes, growth, resolvePeriod } from './business-summary';

const user: any = {
  employeeId: 'emp-1', companyId: 'co-1', branchId: 'br-1', sessionId: 's1', deviceId: null,
  isPlatform: false, roles: ['Manager'], rights: ['dashboard.view'], modules: [], pages: [], totpPending: false,
};
const owner: any = { ...user, roles: ['Owner'], rights: ['*'] };

function fakeDb(opts: {
  branches?: any[]; assigned?: string[]; stock?: any[]; rates?: any[]; counter?: any[];
  parties?: any[] | ((asOf: string) => any[]);
} = {}) {
  const calls: { sql: string; params: any[] }[] = [];
  const db: any = {
    withTenant: jest.fn(async (_c: string, fn: any) => fn({
      query: async (sql: string, params: any[] = []) => {
        const flat = sql.replace(/\s+/g, ' ');
        calls.push({ sql: flat, params });
        if (flat.includes('FROM branches')) return { rows: opts.branches ?? [] };
        if (flat.includes('employee_branches')) return { rows: (opts.assigned ?? []).map((branch_id) => ({ branch_id })) };
        if (flat.includes('branch_stock')) return { rows: opts.stock ?? [] };
        if (flat.includes('branch_gold_rates')) return { rows: opts.rates ?? [] };
        if (flat.includes('counter_sessions')) return { rows: opts.counter ?? [] };
        if (flat.includes('FROM parties')) {
          const rows = typeof opts.parties === 'function' ? opts.parties(params[0]) : opts.parties ?? [];
          return { rows };
        }
        return { rows: [] };
      },
    })),
  };
  return { db, calls };
}

describe('dashboard business boxes', () => {
  it('empty company: all boxes zero, growth pct null', async () => {
    const { db } = fakeDb({ branches: [{ id: 'br-1', name: 'Main' }] });
    const out = await new DashboardService(db).businessSummary(owner, { period: 'today' });
    expect(out.boxes.net).toMatchObject({ gold: 0, amount: 0 });
    expect(out.boxes.net.growth.gold).toMatchObject({ delta: 0, pct: null });
    expect(out.boxes.assets.split.stock).toEqual({ gold: 0, amount: 0 });
    expect(out.boxes.receivables.partiesWithBalance).toBe(0);
  });

  it('sign ruling: positive = receivable, negative = payable, split per half', async () => {
    const { db } = fakeDb({
      branches: [{ id: 'br-1', name: 'Main' }],
      parties: [
        { id: 'p1', name: 'Owes us', gold: '10', amount: '5000', last_movement: '2026-01-01' },
        { id: 'p2', name: 'We owe', gold: '-4', amount: '-2000', last_movement: '2026-12-14' },
        { id: 'p3', name: 'Mixed', gold: '2', amount: '-1000', last_movement: '2026-12-14' },
      ],
    });
    const out = await new DashboardService(db).businessSummary(owner, { period: 'custom', from: '2026-12-15', to: '2026-12-15' });
    expect(out.boxes.receivables).toMatchObject({ gold: 12, amount: 5000, partiesWithBalance: 3 });
    expect(out.boxes.liabilities).toMatchObject({ gold: 4, amount: 3000 });
    expect(out.boxes.liabilities.largestPayable?.name).toBe('We owe');
    // p1 unchanged >30 days = overdue receivable.
    expect(out.boxes.receivables.overdue).toEqual({ gold: 10, amount: 5000 });
    expect(out.boxes.net).toMatchObject({ gold: 8, amount: 2000 });
  });

  it('multi-branch sum: stock valued at each branch rate + counter, per-branch net lines', async () => {
    const { db } = fakeDb({
      branches: [{ id: 'br-1', name: 'Main' }, { id: 'br-2', name: 'Second' }],
      stock: [{ branch_id: 'br-1', weight: '100' }, { branch_id: 'br-2', weight: '50' }],
      rates: [{ branch_id: 'br-1', rate: '10000' }, { branch_id: 'br-2', rate: '12000' }],
      counter: [
        { branch_id: 'br-1', gold: '5', cash: '7000' },
        { branch_id: 'br-2', gold: '3', cash: '3000' },
      ],
    });
    const out = await new DashboardService(db).businessSummary(owner, { branchIds: 'br-1,br-2', period: 'today' });
    expect(out.boxes.assets.split.stock).toEqual({ gold: 150, amount: 1600000 });
    expect(out.boxes.assets.split.counter).toEqual({ gold: 8, amount: 10000 });
    expect(out.perBranch.map((b: any) => b.netGold)).toEqual([105, 53]);
    expect(out.boxes.net.gold).toBe(158);
    // One branch only.
    const one = await new DashboardService(db).businessSummary(owner, { branchIds: 'br-2', period: 'today' });
    expect(one.boxes.net).toMatchObject({ gold: 53, amount: 603000 });
  });

  it('employee scope: unassigned/foreign branches excluded, never figured', async () => {
    const { db } = fakeDb({
      branches: [{ id: 'br-1', name: 'Main' }, { id: 'br-2', name: 'Second' }],
      assigned: ['br-1'],
      stock: [{ branch_id: 'br-1', weight: '10' }],
      rates: [{ branch_id: 'br-1', rate: '10000' }],
    });
    const out = await new DashboardService(db).businessSummary(user, { branchIds: 'br-1,br-2,foreign', period: 'today' });
    expect(out.branchIds).toEqual(['br-1']);
    expect(out.excludedBranchIds).toEqual(['br-2', 'foreign']);
    expect(out.allowedBranches.map((b: any) => b.id)).toEqual(['br-1']);
  });

  it('dashboard.view gate: no right refused', async () => {
    const { db } = fakeDb();
    await expect(new DashboardService(db).businessSummary({ ...user, rights: [] }, {}))
      .rejects.toThrow(/not assigned/);
  });

  it('growth vs previous equal period (party position reconstructed as-of)', async () => {
    const { db } = fakeDb({
      branches: [{ id: 'br-1', name: 'Main' }],
      parties: (asOf: string) => asOf >= '2026-12-15'
        ? [{ id: 'p1', name: 'A', gold: '20', amount: '20000', last_movement: '2026-12-15' }]
        : [{ id: 'p1', name: 'A', gold: '10', amount: '10000', last_movement: '2026-12-01' }],
    });
    const out = await new DashboardService(db).businessSummary(owner,
      { period: 'custom', from: '2026-12-09', to: '2026-12-15' });
    expect(out.previousPeriod).toEqual({ from: '2026-12-02', to: '2026-12-08', asOf: '2026-12-08' });
    expect(out.boxes.net.growth.gold).toMatchObject({ delta: 10, pct: 100, previous: 10 });
    expect(out.boxes.net.growth.amount).toMatchObject({ delta: 10000, pct: 100 });
  });

  it('period resolution: week/month/custom previous ranges', () => {
    const now = new Date('2026-12-15T10:00:00Z'); // Tuesday
    expect(resolvePeriod('week', undefined, undefined, now)).toMatchObject(
      { from: '2026-12-14', to: '2026-12-20', asOf: '2026-12-15', prevAsOf: '2026-12-08' });
    expect(resolvePeriod('month', undefined, undefined, now)).toMatchObject(
      { from: '2026-12-01', to: '2026-12-31', prevFrom: '2026-11-01', prevAsOf: '2026-11-15' });
    expect(() => resolvePeriod('custom', '2026-12-15', '2026-12-01', now)).toThrow(/valid custom/);
    expect(growth({ gold: 5, amount: -100 }, { gold: 0, amount: -200 }).amount.pct).toBe(50);
    const boxes = computeBoxes([], {
      receivableGold: 0, receivableAmount: 0, payableGold: 0, payableAmount: 0,
      overdueReceivableGold: 0, overdueReceivableAmount: 0,
      partiesWithBalance: 0, receivableParties: 0, payableParties: 0, largestPayable: null,
    });
    expect(boxes.net).toEqual({ gold: 0, amount: 0 });
  });

  it('every query company-scoped', async () => {
    const { db, calls } = fakeDb({ branches: [{ id: 'br-1', name: 'Main' }] });
    await new DashboardService(db).businessSummary(owner, { period: 'today' });
    for (const c of calls) {
      expect(c.sql).toContain('company_id');
      expect(c.params).toContain('co-1');
    }
  });
});
