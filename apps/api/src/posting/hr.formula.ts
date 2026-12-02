import { dAdd } from './dec';

export type AttendanceStatus = 'present' | 'absent' | 'leave_paid' | 'leave_unpaid' | 'half_day';

const PAYABLE: Record<AttendanceStatus, string> = {
  present: '1',
  half_day: '0.5',
  leave_paid: '1',
  leave_unpaid: '0',
  absent: '0',
};

export interface AttendanceSummary {
  present: number;
  absent: number;
  leavePaid: number;
  leaveUnpaid: number;
  halfDays: number;
  payableDays: string;
}

/** Monthly attendance summary (spec 6.2) — feeds payroll (spec 6.5 step 1). */
export function summarizeAttendance(statuses: AttendanceStatus[]): AttendanceSummary {
  const summary: AttendanceSummary = {
    present: 0, absent: 0, leavePaid: 0, leaveUnpaid: 0, halfDays: 0, payableDays: '0',
  };
  for (const status of statuses) {
    if (status === 'present') summary.present += 1;
    else if (status === 'absent') summary.absent += 1;
    else if (status === 'leave_paid') summary.leavePaid += 1;
    else if (status === 'leave_unpaid') summary.leaveUnpaid += 1;
    else if (status === 'half_day') summary.halfDays += 1;
    summary.payableDays = dAdd(summary.payableDays, PAYABLE[status], 1);
  }
  return summary;
}
