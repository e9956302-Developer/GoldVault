import { deriveBranchStatus, graceEndFor, BranchSubRow } from './subscription-status';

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
});
