import { SubscriptionGuard } from './subscription.guard';

/**
 * Per-branch packages (Batch 3) — Owner-union collision: the Owner
 * account's home branch is the first branch, so Owner-role accounts
 * resolve the union of all branch packages and one branch expiring
 * never blocks them. Branch staff stay home-branch gated.
 */
function ctx(user: any, path: string) {
  const req = { user, path, method: 'GET' };
  const res = { setHeader: jest.fn() };
  return {
    switchToHttp: () => ({ getRequest: () => req, getResponse: () => res }),
  } as any;
}

function guardWith(opts: { sub: any; union: string[] }) {
  const db = {
    platformQuery: jest.fn(async (sql: string) => {
      if (sql.includes('FROM companies')) return [{ status: 'active' }];
      if (sql.includes('FROM employees')) return [{ branch_id: 'b1' }];
      if (sql.includes('FROM branch_subscriptions WHERE branch_id')) return opts.sub ? [opts.sub] : [];
      if (sql.includes('FROM company_modules')) return opts.union.map((module_key) => ({ module_key }));
      if (sql.includes('FROM branch_subscriptions WHERE company_id')) return [{ '?column?': 1 }];
      return [];
    }),
  };
  return new SubscriptionGuard(db as any);
}

const owner = { employeeId: 'e1', companyId: 'c1', branchId: 'b1', isPlatform: false, totpPending: false, roles: ['Owner'] };
const staff = { ...owner, employeeId: 'e2', roles: ['Cashier'] };
// Home branch on Basic Option 1 (no gold_cast_jewellery), expired past grace.
const expiredBasicSub = {
  id: 's1', status: 'active', trial_ends_on: null,
  current_period_end: '2020-01-31', grace_ends_on: '2020-02-07',
  snapshot: { modules: ['gold_cast', 'gold_cash'], pages: [], grace_days: 7 },
};
const union = ['gold_cast', 'gold_cash', 'gold_cast_jewellery'];

describe('SubscriptionGuard — Owner union (Batch 3)', () => {
  it('owner reaches a module only another branch holds (union, not home snapshot)', async () => {
    const g = guardWith({ sub: expiredBasicSub, union });
    await expect(g.canActivate(ctx(owner, '/api/gold-cast-jewellery'))).resolves.toBe(true);
  });

  it('branch staff on the same branch are refused that module', async () => {
    const g = guardWith({ sub: expiredBasicSub, union });
    await expect(g.canActivate(ctx(staff, '/api/gold-cast-jewellery'))).rejects.toMatchObject({
      response: { code: 'MODULE_NOT_IN_PLAN' },
    });
  });

  it('one branch expiring never blocks the owner', async () => {
    const g = guardWith({ sub: expiredBasicSub, union });
    await expect(g.canActivate(ctx(owner, '/api/gold-cast'))).resolves.toBe(true);
  });

  it('branch staff on the expired branch stay blocked', async () => {
    const g = guardWith({ sub: expiredBasicSub, union });
    await expect(g.canActivate(ctx(staff, '/api/gold-cast'))).rejects.toMatchObject({
      response: { code: 'SUBSCRIPTION_EXPIRED' },
    });
  });

  it('owner falls back to the home snapshot when the union is unsynced (empty)', async () => {
    const g = guardWith({ sub: expiredBasicSub, union: [] });
    await expect(g.canActivate(ctx(owner, '/api/gold-cast'))).resolves.toBe(true);
    await expect(g.canActivate(ctx(owner, '/api/gold-cast-jewellery'))).rejects.toMatchObject({
      response: { code: 'MODULE_NOT_IN_PLAN' },
    });
  });
});
