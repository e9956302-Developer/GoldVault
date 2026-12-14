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
  // node-pg parses DATE columns into JS Date objects unless the query
  // casts ::text; accept both so a missing cast can never 500 a page
  // (String(new Date()).slice(0, 10) is "Sun Dec 28", not ISO).
  trial_ends_on: string | Date | null;
  current_period_end: string | Date;
  grace_ends_on: string | Date | null;
  snapshot: { grace_days?: number } | null;
}

/** Normalise a DATE value (ISO string or pg Date) to yyyy-mm-dd. */
export function isoDay(value: string | Date): string {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

export function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function graceEndFor(row: BranchSubRow): string {
  if (row.grace_ends_on) return isoDay(row.grace_ends_on);
  const graceDays = row.snapshot?.grace_days ?? 7;
  return addDays(isoDay(row.current_period_end), graceDays);
}

export function deriveBranchStatus(row: BranchSubRow, today: string): BranchSubStatus {
  if (row.status === 'suspended' || row.status === 'cancelled') return row.status;
  const periodEnd = isoDay(row.current_period_end);
  if (today > graceEndFor(row)) return 'expired';
  if (today > periodEnd) return 'grace';
  if (row.status === 'trialing' && row.trial_ends_on && today > isoDay(row.trial_ends_on)) return 'active';
  return (row.status as BranchSubStatus) ?? 'active';
}

/** Days from today until the period ends (negative once past the end). */
export function daysRemaining(row: BranchSubRow, today: string): number {
  const end = new Date(`${isoDay(row.current_period_end)}T00:00:00Z`).getTime();
  const now = new Date(`${today}T00:00:00Z`).getTime();
  return Math.round((end - now) / 86400000);
}
