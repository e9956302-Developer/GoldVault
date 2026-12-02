/**
 * Branch-subscription status derivation (SB2). Stored statuses record
 * DELIBERATE states (suspended, cancelled) and the last evaluated state;
 * time-based states (trialing -> active -> grace -> expired) are DERIVED
 * from dates at read time so they can never go stale (admin plan ruling 6).
 * Dates are ISO yyyy-mm-dd strings and compare lexicographically.
 */
export type BranchSubStatus = 'trialing' | 'active' | 'grace' | 'expired' | 'suspended' | 'cancelled';

export interface BranchSubRow {
  status: string;
  trial_ends_on: string | null;
  current_period_end: string;
  grace_ends_on: string | null;
  snapshot: { grace_days?: number } | null;
}

export function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function graceEndFor(row: BranchSubRow): string {
  if (row.grace_ends_on) return String(row.grace_ends_on).slice(0, 10);
  const graceDays = row.snapshot?.grace_days ?? 7;
  return addDays(String(row.current_period_end).slice(0, 10), graceDays);
}

export function deriveBranchStatus(row: BranchSubRow, today: string): BranchSubStatus {
  if (row.status === 'suspended' || row.status === 'cancelled') return row.status;
  const periodEnd = String(row.current_period_end).slice(0, 10);
  if (today > graceEndFor(row)) return 'expired';
  if (today > periodEnd) return 'grace';
  if (row.status === 'trialing' && row.trial_ends_on && today > String(row.trial_ends_on).slice(0, 10)) return 'active';
  return (row.status as BranchSubStatus) ?? 'active';
}

/** Days from today until the period ends (negative once past the end). */
export function daysRemaining(row: BranchSubRow, today: string): number {
  const end = new Date(`${String(row.current_period_end).slice(0, 10)}T00:00:00Z`).getTime();
  const now = new Date(`${today}T00:00:00Z`).getTime();
  return Math.round((end - now) / 86400000);
}
