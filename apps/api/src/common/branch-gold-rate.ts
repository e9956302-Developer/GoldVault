import { BadRequestException } from '@nestjs/common';
import { dIsZero, dSub } from '../posting/dec';

/**
 * Branch gold rate defaulting + override detection (owner, 16 Dec 2026).
 *
 * Every branch transaction's gold rate auto-fills from the branch's latest
 * gold rate (branch_gold_rates register, REQ-136) and stays editable: a
 * rate the user actually entered is used as-is, and when it differs from
 * the branch's current rate it is an OVERRIDE that the caller records in
 * the audit log (goldRateAuditNote). The server applies the same default
 * when the client omits the rate (or sends it blank), so a form that
 * never prefilled still posts at the branch rate.
 *
 * Resolution order:
 *   1. provided (non-blank) — the user's rate; override iff a branch
 *      rate exists and the numbers differ.
 *   2. fallback (draft edit: the document's stored rate) — an edit that
 *      omits the rate keeps the document's rate, it does NOT silently
 *      re-price at today's branch rate. A non-positive fallback on a
 *      required-positive service falls through to the branch rate.
 *   3. latest branch rate (effective_at <= now, ties: later-created).
 *   4. '0' — or, when requiredPositive, a clear BadRequest telling the
 *      user to set the branch rate or enter one.
 *
 * Tenant isolation: the lookup carries explicit company_id AND branch_id
 * predicates (RLS is enabled, not FORCEd — see gold-rates.service).
 */

export const BRANCH_GOLD_RATE_NOT_SET_MESSAGE =
  'Branch gold rate is not set — set it in Branches or enter a gold rate';

export interface BranchGoldRateResolution {
  /** The rate the document must use. */
  rate: string;
  /** The branch's current rate, or null when the branch has none. */
  branchRate: string | null;
  /** True only when the user provided a rate that differs from the
   *  branch's current rate (never for a defaulted/fallback rate). */
  overridden: boolean;
}

export interface ResolveBranchGoldRateOpts {
  companyId: string;
  branchId: string;
  /** Rate from the request DTO; undefined/null/blank means "not entered". */
  provided?: string | number | null;
  /** Existing document rate on a draft edit; omitted on create. */
  fallback?: string | number | null;
  /** Services that price by the rate (JO, old gold, sales, conversions,
   *  melting/workshop cash charge) refuse a resolved rate of 0. */
  requiredPositive?: boolean;
}

function nonBlank(value: string | number | null | undefined): string | null {
  if (value === undefined || value === null) return null;
  const s = String(value).trim();
  return s === '' ? null : s;
}

/** Numeric equality on decimal strings ('8500' == '8500.00'). Inputs are
 *  already validated by the caller's vNonNeg/vPositive (or stored), so a
 *  plain decimal subtraction is safe; anything unparseable counts as
 *  different rather than silently equal. */
function numericallyEqual(a: string, b: string): boolean {
  try {
    return dIsZero(dSub(a, b, 10), 10);
  } catch {
    return false;
  }
}

function isPositive(s: string): boolean {
  try {
    const diff = dSub(s, '0', 10);
    return !dIsZero(diff, 10) && !diff.startsWith('-');
  } catch {
    return false;
  }
}

export async function resolveBranchGoldRate(
  client: { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }> },
  opts: ResolveBranchGoldRateOpts,
): Promise<BranchGoldRateResolution> {
  const res = await client.query(
    `SELECT rate FROM branch_gold_rates
      WHERE company_id = $1 AND branch_id = $2 AND effective_at <= now()
      ORDER BY effective_at DESC, created_at DESC LIMIT 1`,
    [opts.companyId, opts.branchId],
  );
  const branchRate: string | null =
    res.rows[0]?.rate === undefined || res.rows[0]?.rate === null
      ? null
      : String(res.rows[0].rate);

  const provided = nonBlank(opts.provided);
  if (provided !== null) {
    return {
      rate: provided,
      branchRate,
      overridden: branchRate !== null && !numericallyEqual(provided, branchRate),
    };
  }

  const fallback = nonBlank(opts.fallback);
  let rate: string;
  if (fallback !== null && !(opts.requiredPositive && !isPositive(fallback) && branchRate !== null)) {
    rate = fallback;
  } else if (branchRate !== null) {
    rate = branchRate;
  } else if (fallback !== null) {
    rate = fallback;
  } else {
    rate = '0';
  }

  if (opts.requiredPositive && !isPositive(rate)) {
    throw new BadRequestException(BRANCH_GOLD_RATE_NOT_SET_MESSAGE);
  }
  return { rate, branchRate, overridden: false };
}

/** Audit-log note for an override, e.g.
 *  'gold rate override Rs 8400 (branch rate Rs 8500)'; undefined when the
 *  rate was not overridden, so callers add nothing to the log. */
export function goldRateAuditNote(res: BranchGoldRateResolution | null | undefined): string | undefined {
  if (!res?.overridden) return undefined;
  // Display only: the register stores numeric(18,2) ('8500.00'); the log
  // reads in whole rupees when the rate is whole.
  const show = (v: string) => (v.includes('.') ? v.replace(/\.?0+$/, '') : v);
  return `gold rate override Rs ${show(res.rate)} (branch rate Rs ${show(String(res.branchRate))})`;
}

/** Append the override note to an audit entry's existing newValue,
 *  preserving its text; returns the existing value untouched when there
 *  was no override (and undefined when there is nothing to record). */
export function appendGoldRateAuditNote(
  existing: string | null | undefined,
  res: BranchGoldRateResolution | null | undefined,
): string | undefined {
  const note = goldRateAuditNote(res);
  if (!note) return existing ?? undefined;
  return existing ? `${existing}; ${note}` : note;
}
