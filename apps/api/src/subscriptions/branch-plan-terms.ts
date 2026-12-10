/**
 * Per-branch packages (Batch 1): pure plan-term maths shared by the
 * assign/change/renew service, the price/credit preview endpoint and the
 * tests. Dates are ISO yyyy-mm-dd strings; money is rounded to 2dp at
 * every step (NUMERIC(18,2) in the database, never float drift in totals).
 */

export interface PlanTermsInput {
  /** 'assign' = first assign or mid-period change (new period starts
   *  today, pro-rata credit for unused old-plan time).
   *  'renew' = extension from the current period end, no credit. */
  mode: 'assign' | 'renew';
  today: string;
  plan: { price: number; durationMonths: number; trialDays: number };
  /** The branch's live subscription, when one exists. */
  current: {
    status: string;
    periodStart: string;
    periodEnd: string;
    /** Snapshot price of the running plan (pro-rata basis). */
    price: number;
  } | null;
  /** True when the branch has EVER had a subscription row (trial days
   *  apply only to a branch's first-ever subscription). */
  everHadSubscription: boolean;
}

export interface PlanTerms {
  price: number;
  /** Pro-rata credit for unused old-plan time (0 on renew/first assign). */
  credit: number;
  unusedDays: number;
  /** max(0, price - credit) — what the invoice actually asks for. */
  total: number;
  periodStart: string;
  periodEnd: string;
  trialEndsOn: string | null;
  status: 'trialing' | 'active';
}

export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/** Whole days from a to b (b - a); negative when b is before a. */
export function daysBetweenIso(a: string, b: string): number {
  const ms = new Date(`${b}T00:00:00Z`).getTime() - new Date(`${a}T00:00:00Z`).getTime();
  return Math.round(ms / 86400000);
}

export function addDaysIso(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Calendar months added, day clamped to the target month's last day
 *  (31 Jan + 1 month = 28/29 Feb), matching Postgres interval maths. */
export function addMonthsIso(iso: string, months: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, lastDay));
  return target.toISOString().slice(0, 10);
}

/**
 * Pro-rata credit: unused days of the current period x old price /
 * period days. A cancelled subscription earns no credit (it was ended
 * deliberately); an already-ended period has no unused days.
 */
export function proRataCredit(
  current: PlanTermsInput['current'],
  today: string,
): { credit: number; unusedDays: number } {
  if (!current || current.status === 'cancelled') return { credit: 0, unusedDays: 0 };
  const periodDays = daysBetweenIso(current.periodStart, current.periodEnd);
  if (periodDays <= 0 || !(current.price > 0)) return { credit: 0, unusedDays: 0 };
  const unusedDays = Math.min(Math.max(daysBetweenIso(today, current.periodEnd), 0), periodDays);
  if (unusedDays === 0) return { credit: 0, unusedDays: 0 };
  return { credit: round2((current.price * unusedDays) / periodDays), unusedDays };
}

export function computeBranchPlanTerms(input: PlanTermsInput): PlanTerms {
  const price = round2(input.plan.price);
  if (input.mode === 'renew') {
    // Renewal extends from the current period end (existing ruling); a
    // long-expired branch renews from today instead of buying back time
    // that has already passed.
    const periodStart =
      input.current && input.current.periodEnd >= input.today ? input.current.periodEnd : input.today;
    return {
      price,
      credit: 0,
      unusedDays: 0,
      total: price,
      periodStart,
      periodEnd: addMonthsIso(periodStart, input.plan.durationMonths),
      trialEndsOn: null,
      status: 'active',
    };
  }
  const { credit, unusedDays } = proRataCredit(input.current, input.today);
  const trial = !input.everHadSubscription && input.plan.trialDays > 0;
  return {
    price,
    credit,
    unusedDays,
    total: round2(Math.max(0, price - credit)),
    periodStart: input.today,
    periodEnd: addMonthsIso(input.today, input.plan.durationMonths),
    trialEndsOn: trial ? addDaysIso(input.today, input.plan.trialDays) : null,
    status: trial ? 'trialing' : 'active',
  };
}

/** Module keys from a branch snapshot; null when the snapshot carries no
 *  module list at all (legacy rows — caller falls back to company grants). */
export function snapshotModules(snapshot: unknown): string[] | null {
  const modules = (snapshot as { modules?: unknown } | null)?.modules;
  return Array.isArray(modules) ? modules.filter((m): m is string => typeof m === 'string') : null;
}

/** Page keys from a branch snapshot; null when absent/empty (pre-0038
 *  snapshots — caller falls back to company_pages / legacy behaviour). */
export function snapshotPages(snapshot: unknown): string[] | null {
  const pages = (snapshot as { pages?: unknown } | null)?.pages;
  if (!Array.isArray(pages)) return null;
  const keys = pages.filter((p): p is string => typeof p === 'string');
  return keys.length > 0 ? keys : null;
}
