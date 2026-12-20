import { BranchSubRow, deriveBranchStatus, graceEndFor, isoDay } from '../subscriptions/subscription-status';

/**
 * Trial Expiry / Renewals buckets (Phase A option 4). Pure date math
 * over a branch subscription row, reusing the subscriptions module's
 * own status derivation (read-only import — that module is another
 * lane's). Dates are ISO yyyy-mm-dd; "today" is supplied by the
 * caller so the boundary rules are unit tested exactly.
 *
 * Bucket definitions (days = period end - today):
 *   expired  derived status expired (past grace end)
 *   grace    derived status grace (past period end, inside grace)
 *   overdue  an unpaid invoice is past its due date while the branch
 *            is not yet grace/expired (money overdue, access running)
 *   due_1    0..1 days left   (expires today or tomorrow)
 *   due_7    2..7 days left
 *   due_30   8..30 days left
 *   later    more than 30 days left, nothing overdue
 * Suspended/cancelled branches get no bucket (null) — they are
 * deliberate states, not renewal work.
 */
export type RenewalBucket = 'expired' | 'grace' | 'overdue' | 'due_1' | 'due_7' | 'due_30' | 'later';

export const RENEWAL_BUCKETS: RenewalBucket[] = [
  'expired', 'grace', 'overdue', 'due_1', 'due_7', 'due_30', 'later',
];

export interface RenewalRow extends BranchSubRow {
  /** Oldest unpaid invoice due date (yyyy-mm-dd), null when nothing owed. */
  oldest_unpaid_due_on?: string | Date | null;
}

export function renewalBucket(row: RenewalRow, today: string): RenewalBucket | null {
  const derived = deriveBranchStatus(row, today);
  if (derived === 'suspended' || derived === 'cancelled') return null;
  if (derived === 'expired') return 'expired';
  if (derived === 'grace') return 'grace';
  if (row.oldest_unpaid_due_on && isoDay(row.oldest_unpaid_due_on) < today) return 'overdue';
  const days = daysBetween(today, effectiveEndOn(row, today));
  if (days <= 1) return 'due_1';
  if (days <= 7) return 'due_7';
  if (days <= 30) return 'due_30';
  return 'later';
}

function daysBetween(fromIso: string, toIso: string): number {
  const ms = new Date(`${toIso}T00:00:00Z`).getTime() - new Date(`${fromIso}T00:00:00Z`).getTime();
  return Math.round(ms / 86400000);
}

/**
 * The date that bites first: while a trial is still running, its
 * trial end (the conversion call); once the trial has passed, the
 * paid period end (the renewal call).
 */
export function effectiveEndOn(row: RenewalRow, today: string): string {
  const periodEnd = isoDay(row.current_period_end);
  if (row.status === 'trialing' && row.trial_ends_on) {
    const trialEnd = isoDay(row.trial_ends_on);
    if (trialEnd >= today && trialEnd < periodEnd) return trialEnd;
  }
  return periodEnd;
}

export function daysToEffectiveEnd(row: RenewalRow, today: string): number {
  return daysBetween(today, effectiveEndOn(row, today));
}

export { graceEndFor };
