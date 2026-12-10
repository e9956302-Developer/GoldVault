import {
  addMonthsIso,
  computeBranchPlanTerms,
  daysBetweenIso,
  proRataCredit,
  snapshotModules,
  snapshotPages,
} from './branch-plan-terms';

describe('addMonthsIso', () => {
  it('adds calendar months and clamps the day', () => {
    expect(addMonthsIso('2026-12-11', 1)).toBe('2027-01-11');
    expect(addMonthsIso('2027-01-31', 1)).toBe('2027-02-28');
    expect(addMonthsIso('2026-12-11', 12)).toBe('2027-12-11');
  });
});

describe('proRataCredit', () => {
  const current = { status: 'active', periodStart: '2026-12-01', periodEnd: '2026-12-31', price: 3000 };
  it('credits unused days at the old daily rate', () => {
    // 30-day period, change on the 16th: 15 unused days x Rs 100.
    expect(daysBetweenIso(current.periodStart, current.periodEnd)).toBe(30);
    expect(proRataCredit(current, '2026-12-16')).toEqual({ credit: 1500, unusedDays: 15 });
  });
  it('no credit once the period has ended, or after cancellation', () => {
    expect(proRataCredit(current, '2026-12-31').credit).toBe(0);
    expect(proRataCredit(current, '2027-01-05').credit).toBe(0);
    expect(proRataCredit({ ...current, status: 'cancelled' }, '2026-12-16').credit).toBe(0);
    expect(proRataCredit(null, '2026-12-16').credit).toBe(0);
  });
  it('never credits more than the old price', () => {
    expect(proRataCredit(current, '2026-11-01').credit).toBe(3000);
  });
});

describe('computeBranchPlanTerms', () => {
  const plan = { price: 4000, durationMonths: 1, trialDays: 14 };

  it('first-ever assign starts today with trial days', () => {
    const t = computeBranchPlanTerms({
      mode: 'assign', today: '2026-12-11', plan, current: null, everHadSubscription: false,
    });
    expect(t).toMatchObject({
      price: 4000, credit: 0, total: 4000,
      periodStart: '2026-12-11', periodEnd: '2027-01-11',
      trialEndsOn: '2026-12-25', status: 'trialing',
    });
  });

  it('mid-period change: new period today, credit deducted, no trial', () => {
    const t = computeBranchPlanTerms({
      mode: 'assign', today: '2026-12-16', plan,
      current: { status: 'active', periodStart: '2026-12-01', periodEnd: '2026-12-31', price: 3000 },
      everHadSubscription: true,
    });
    expect(t).toMatchObject({ credit: 1500, total: 2500, periodStart: '2026-12-16', trialEndsOn: null, status: 'active' });
  });

  it('total never goes below zero when credit exceeds the new price', () => {
    const t = computeBranchPlanTerms({
      mode: 'assign', today: '2026-12-02', plan: { price: 2500, durationMonths: 1, trialDays: 14 },
      current: { status: 'active', periodStart: '2026-12-01', periodEnd: '2026-12-31', price: 6000 },
      everHadSubscription: true,
    });
    expect(t.credit).toBeGreaterThan(2500);
    expect(t.total).toBe(0);
  });

  it('renew extends from the current period end at full price', () => {
    const t = computeBranchPlanTerms({
      mode: 'renew', today: '2026-12-20', plan,
      current: { status: 'active', periodStart: '2026-12-01', periodEnd: '2026-12-31', price: 4000 },
      everHadSubscription: true,
    });
    expect(t).toMatchObject({ credit: 0, total: 4000, periodStart: '2026-12-31', periodEnd: '2027-01-31' });
  });

  it('renew after long expiry starts today, not in the past', () => {
    const t = computeBranchPlanTerms({
      mode: 'renew', today: '2027-03-01', plan,
      current: { status: 'expired', periodStart: '2026-12-01', periodEnd: '2026-12-31', price: 4000 },
      everHadSubscription: true,
    });
    expect(t.periodStart).toBe('2027-03-01');
    expect(t.periodEnd).toBe('2027-04-01');
  });
});

describe('snapshot selection (gate / modules)', () => {
  it('reads module and page lists from a branch snapshot', () => {
    const snap = { modules: ['gold_cast', 'gold_cash'], pages: ['gold_cast'] };
    expect(snapshotModules(snap)).toEqual(['gold_cast', 'gold_cash']);
    expect(snapshotPages(snap)).toEqual(['gold_cast']);
    // A Basic branch is refused a module only the Medium branch holds.
    expect(snapshotModules(snap)).not.toContain('workshop');
  });
  it('legacy snapshots without lists fall back (null)', () => {
    expect(snapshotModules({})).toBeNull();
    expect(snapshotModules(null)).toBeNull();
    expect(snapshotPages({ pages: [] })).toBeNull();
    expect(snapshotPages(null)).toBeNull();
  });
});
