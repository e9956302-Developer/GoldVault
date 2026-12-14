import { deriveBranchStatus, graceEndFor, daysRemaining, BranchSubRow } from './subscription-status';
import { SubscriptionsOpsService } from './subscriptions-ops.service';

const row = (over: Partial<BranchSubRow>): BranchSubRow => ({
  status: 'active',
  trial_ends_on: null,
  current_period_end: '2026-12-31',
  grace_ends_on: null,
  snapshot: { grace_days: 7 },
  ...over,
});

describe('deriveBranchStatus', () => {
  it('keeps deliberate states', () => {
    expect(deriveBranchStatus(row({ status: 'suspended' }), '2027-06-01')).toBe('suspended');
    expect(deriveBranchStatus(row({ status: 'cancelled' }), '2026-06-01')).toBe('cancelled');
  });
  it('trialing becomes active after the trial end while the period runs', () => {
    const r = row({ status: 'trialing', trial_ends_on: '2026-12-14' });
    expect(deriveBranchStatus(r, '2026-12-14')).toBe('trialing');
    expect(deriveBranchStatus(r, '2026-12-15')).toBe('active');
  });
  it('grace runs from period end through period end + grace days', () => {
    expect(deriveBranchStatus(row({}), '2026-12-31')).toBe('active');
    expect(deriveBranchStatus(row({}), '2027-01-01')).toBe('grace');
    expect(deriveBranchStatus(row({}), '2027-01-07')).toBe('grace');
    expect(deriveBranchStatus(row({}), '2027-01-08')).toBe('expired');
  });
  it('a stored grace_ends_on wins over the snapshot computation', () => {
    const r = row({ grace_ends_on: '2027-01-03' });
    expect(graceEndFor(r)).toBe('2027-01-03');
    expect(deriveBranchStatus(r, '2027-01-04')).toBe('expired');
  });
  it('defaults grace to 7 days when the snapshot lacks it', () => {
    expect(graceEndFor(row({ snapshot: null }))).toBe('2027-01-07');
  });
  // Regression (14 Dec 2026): node-pg returns DATE columns as JS Date
  // objects; String(date).slice(0, 10) is "Sun Dec 28", addDays then
  // threw RangeError and /company/subscription 500'd for a trialing
  // branch with grace_ends_on NULL.
  it('accepts pg Date objects for every date field', () => {
    const r = row({
      status: 'trialing',
      trial_ends_on: new Date('2026-12-28T00:00:00Z'),
      current_period_end: new Date('2026-12-28T00:00:00Z'),
      grace_ends_on: null,
    });
    expect(deriveBranchStatus(r, '2026-12-14')).toBe('trialing');
    expect(graceEndFor(r)).toBe('2027-01-04');
    expect(daysRemaining(r, '2026-12-14')).toBe(14);
    const g = row({ grace_ends_on: new Date('2027-01-03T00:00:00Z') });
    expect(graceEndFor(g)).toBe('2027-01-03');
  });
});

describe('mySubscription query', () => {
  it('casts branch-subscription dates ::text so present() gets ISO strings', async () => {
    const calls: string[] = [];
    const db = {
      platformQuery: async (sql: string) => {
        calls.push(sql);
        if (sql.includes('FROM branches b')) {
          return [{
            id: 'bs1', branch_id: 'b1', branch_name: 'Main Branch', branch_code: 'MAIN',
            status: 'trialing', trial_ends_on: '2099-12-28', current_period_end: '2099-12-28',
            grace_ends_on: null, snapshot: { grace_days: 7 }, plan_name: 'Enterprise',
          }];
        }
        return [];
      },
    };
    const svc = new SubscriptionsOpsService(db as any, {} as any);
    const view = await svc.mySubscription({ companyId: 'c1' } as any);
    const branchSql = calls.find((s) => s.includes('FROM branches b'))!;
    expect(branchSql).toContain('bs.current_period_end::text AS current_period_end');
    expect(branchSql).toContain('bs.trial_ends_on::text AS trial_ends_on');
    expect(branchSql).toContain('bs.grace_ends_on::text AS grace_ends_on');
    expect(view.branches[0].derived_status).toBe('trialing');
    expect(typeof view.branches[0].days_remaining).toBe('number');
  });
});
