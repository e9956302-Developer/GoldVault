import { summarizeAttendance } from './hr.formula';

// Hand-computed from spec section 6.2.
describe('HR attendance summary (spec 6.2)', () => {
  it('counts statuses and payable days (half day = 0.5, unpaid leave and absent = 0)', () => {
    const s = summarizeAttendance([
      'present', 'present', 'present', 'half_day', 'leave_paid', 'leave_unpaid', 'absent',
    ]);
    expect(s.present).toBe(3);
    expect(s.halfDays).toBe(1);
    expect(s.leavePaid).toBe(1);
    expect(s.leaveUnpaid).toBe(1);
    expect(s.absent).toBe(1);
    expect(s.payableDays).toBe('4.5'); // 3 + 0.5 + 1
  });
  it('empty month has zero payable days', () => {
    expect(summarizeAttendance([]).payableDays).toBe('0');
  });
});
