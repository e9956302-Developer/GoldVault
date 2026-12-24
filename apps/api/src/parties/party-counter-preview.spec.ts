import { PartiesService } from './parties.service';

/**
 * Balance preview counter contract (24 Dec 2026): gold_balance stays
 * the overall; counter_* is the selected/assigned counter's balance
 * (settlement basis), branch_* the branch overall, counters[] the
 * breakdown. A plain employee may preview only their assigned
 * counter; a Manager any counter in the branch.
 */
function user(over: any = {}): any {
  return {
    employeeId: 'emp-b', companyId: 'co-1', branchId: 'br-1',
    sessionId: 's1', deviceId: null, isPlatform: false, roles: ['Cashier'],
    rights: ['gold_cash.receive.create'], revokedRights: [],
    modules: [], pages: [], totpPending: false, ...over,
  };
}

function fakeDb() {
  const run = async (sql: string, params: any[] = []) => {
    const s = sql.replace(/\s+/g, ' ');
    if (/FROM parties p LEFT JOIN party_balances/.test(s)) {
      return { rows: [{ id: 'p1', name: 'Party', gold_balance: '1.000', amount_balance: '0.00' }], rowCount: 1 };
    }
    if (/FROM cash_counters c LEFT JOIN employee_counters/.test(s)) {
      const mine = params[0] === 'ctr-b';
      return {
        rows: [{ id: params[0], branch_id: 'br-1', name: mine ? 'Counter B' : 'Counter A', is_mine: mine }],
        rowCount: 1,
      };
    }
    if (/FROM employee_counters ec JOIN cash_counters/.test(s)) {
      return { rows: [{ counter_id: 'ctr-b', branch_id: 'br-1', name: 'Counter B' }], rowCount: 1 };
    }
    if (/FROM party_counter_balances pcb/.test(s)) {
      return {
        rows: [
          { counter_id: 'ctr-a', counter_name: 'Counter A', branch_id: 'br-1', branch_name: 'Main', gold_balance: '4.000', amount_balance: '0.00', is_my_counter: false },
          { counter_id: 'ctr-b', counter_name: 'Counter B', branch_id: 'br-1', branch_name: 'Main', gold_balance: '-3.000', amount_balance: '0.00', is_my_counter: true },
        ],
        rowCount: 2,
      };
    }
    if (/SUM\(gold_balance\)/.test(s)) return { rows: [{ gold: '1.000', amount: '0.00' }], rowCount: 1 };
    return { rows: [], rowCount: 0 };
  };
  return { withTenant: jest.fn(async (_c: string, fn: any) => fn({ query: run })) };
}

const svc = () => new PartiesService(fakeDb() as any,
  { log: jest.fn(), logDiff: jest.fn() } as any, {} as any);

describe('party balance preview: counter + overall', () => {
  it('assigned counter is the default: counter -3, overall 1, branch 1, breakdown', async () => {
    const res: any = await svc().balancePreview(user(), 'p1');
    expect(res.gold_balance).toBe('1.000'); // overall, compat
    expect(res.overall_gold_balance).toBe('1.000');
    expect(res.counter_id).toBe('ctr-b');
    expect(res.counter_gold_balance).toBe('-3.000');
    expect(res.branch_gold_balance).toBe('1.000');
    expect(res.is_my_counter).toBe(true);
    expect(res.counters).toHaveLength(2);
    expect(res.counters[0].gold_balance).toBe('4.000');
  });

  it('plain employee previewing another counter is refused; Manager may', async () => {
    await expect(svc().balancePreview(user(), 'p1', { counterId: 'ctr-a' }))
      .rejects.toThrow(/assigned counter/);
    const mgr = user({ roles: ['Manager'], rights: ['counters.view', 'counters.manage', 'parties.view'] });
    const res: any = await svc().balancePreview(mgr, 'p1', { counterId: 'ctr-a' });
    expect(res.counter_id).toBe('ctr-a');
    expect(res.counter_gold_balance).toBe('4.000');
    expect(res.overall_gold_balance).toBe('1.000');
  });
});
