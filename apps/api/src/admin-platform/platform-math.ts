/**
 * Pure maths for SaaS Admin Phase C (options 6–8): MRR, monthly growth
 * bucketing and backup-alert thresholds. Kept free of DB/Nest so the
 * formulas are unit-tested from worked numbers (AGENTS.md).
 *
 * MRR FORMULA (locked here, stated on the Platform Reports screen):
 *   MRR = SUM over branch subscriptions whose DERIVED status today is
 *         'active' of (snapshot price / snapshot duration_months),
 *   rounded to the nearest rupee once, after summing.
 * - Per-branch because packages are per branch (owner, 5 Dec 2026):
 *   each live branch subscription is one paying unit.
 * - Snapshot price/duration (the terms sold), never the plan's current
 *   price — editing a plan must not rewrite running revenue. The live
 *   plan row is only a fallback for a snapshot missing those keys.
 * - Trialing branches pay nothing yet and are excluded. Grace branches
 *   are past their paid period, so they are excluded from MRR and
 *   reported separately as graceMonthlyEquivalent. Suspended/cancelled/
 *   expired contribute 0.
 * - A subscription with no usable price or duration contributes 0 and
 *   is counted in `unpriced` so the gap is visible, never guessed.
 */

export interface MrrRow {
  derivedStatus: string;
  snapshotPrice: unknown;
  snapshotDurationMonths: unknown;
  planPrice?: unknown;
  planDurationMonths?: unknown;
}

export interface MrrResult {
  /** Nearest-rupee MRR from derived-active branch subscriptions. */
  mrr: number;
  /** Same monthly-equivalent over derived-grace branches (not in MRR). */
  graceMonthlyEquivalent: number;
  activeBranches: number;
  graceBranches: number;
  /** Active/grace branches skipped for missing price/duration. */
  unpriced: number;
}

/** Monthly equivalent of one subscription, or null when unusable. */
export function monthlyEquivalent(row: MrrRow): number | null {
  const price = Number(row.snapshotPrice ?? row.planPrice);
  const months = Number(row.snapshotDurationMonths ?? row.planDurationMonths);
  if (!Number.isFinite(price) || price < 0) return null;
  if (!Number.isFinite(months) || months <= 0) return null;
  return price / months;
}

export function computeMrr(rows: MrrRow[]): MrrResult {
  let activeSum = 0;
  let graceSum = 0;
  let activeBranches = 0;
  let graceBranches = 0;
  let unpriced = 0;
  for (const row of rows) {
    if (row.derivedStatus !== 'active' && row.derivedStatus !== 'grace') continue;
    const monthly = monthlyEquivalent(row);
    if (row.derivedStatus === 'active') {
      activeBranches += 1;
      if (monthly === null) unpriced += 1;
      else activeSum += monthly;
    } else {
      graceBranches += 1;
      if (monthly === null) unpriced += 1;
      else graceSum += monthly;
    }
  }
  return {
    mrr: Math.round(activeSum),
    graceMonthlyEquivalent: Math.round(graceSum),
    activeBranches,
    graceBranches,
    unpriced,
  };
}

/* ---------------- monthly growth (last 12 months) ---------------- */

export interface GrowthBucket {
  /** yyyy-mm */
  month: string;
  companiesCreated: number;
  /** Net verified revenue collected in the month (whole rupees). */
  revenueCollected: number;
}

/** The 12 month keys ending with `today`'s month, oldest first. */
export function last12MonthKeys(todayIso: string): string[] {
  const [y, m] = todayIso.slice(0, 7).split('-').map(Number);
  const keys: string[] = [];
  for (let i = 11; i >= 0; i--) {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    keys.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
  }
  return keys;
}

/**
 * Zero-fill grouped rows ({month:'yyyy-mm', companies, revenue}) into
 * exactly the last 12 buckets. Rows outside the window are ignored;
 * revenue is rounded to whole rupees per bucket (money rule).
 */
export function bucketGrowth(
  todayIso: string,
  rows: { month: string; companies?: unknown; revenue?: unknown }[],
): GrowthBucket[] {
  const buckets = new Map<string, GrowthBucket>(
    last12MonthKeys(todayIso).map((month) => [month, { month, companiesCreated: 0, revenueCollected: 0 }]),
  );
  for (const row of rows) {
    const bucket = buckets.get(String(row.month).slice(0, 7));
    if (!bucket) continue;
    bucket.companiesCreated += Number(row.companies ?? 0) || 0;
    bucket.revenueCollected += Number(row.revenue ?? 0) || 0;
  }
  for (const bucket of buckets.values()) {
    bucket.revenueCollected = Math.round(bucket.revenueCollected);
  }
  return [...buckets.values()];
}

/* ---------------- backup alert thresholds ---------------- */

export type BackupKind = 'backup' | 'wal' | 'restore_test';
export type BackupCheckStatus = 'ok' | 'failed' | 'unknown';

export interface LatestBackupCheck {
  kind: BackupKind;
  status: BackupCheckStatus;
  checkedAt: string;
  sizeBytes: number | null;
  note: string | null;
  recordedByName: string | null;
}

/** Nightly backup / continuous WAL: stale after 26 hours (one missed
 *  night plus slack). Restore test: stale after 30 days (spec §15:
 *  monthly verified test restore). */
export const BACKUP_STALE_HOURS = 26;
export const WAL_STALE_HOURS = 26;
export const RESTORE_TEST_STALE_DAYS = 30;

const KIND_LABEL: Record<BackupKind, string> = {
  backup: 'Backup',
  wal: 'WAL archiving',
  restore_test: 'Restore test',
};
/** Lower-case form for alert sentences (WAL keeps its capitals). */
const KIND_ALERT_NAME: Record<BackupKind, string> = {
  backup: 'backup',
  wal: 'WAL archiving',
  restore_test: 'restore test',
};

function staleLimitMs(kind: BackupKind): number {
  if (kind === 'restore_test') return RESTORE_TEST_STALE_DAYS * 24 * 3600_000;
  return (kind === 'wal' ? WAL_STALE_HOURS : BACKUP_STALE_HOURS) * 3600_000;
}

export interface BackupKindState {
  kind: BackupKind;
  label: string;
  /** Latest live record for this kind, or null when none recorded. */
  latest: LatestBackupCheck | null;
  /** Age of the latest record in hours (1dp), null when none. */
  ageHours: number | null;
  alert: string | null;
}

export interface BackupStatusResult {
  /** 'ok' only when every kind has a fresh ok record; 'unknown' when
   *  nothing at all is recorded; otherwise 'alert'. Never faked. */
  state: 'ok' | 'alert' | 'unknown';
  kinds: BackupKindState[];
  alerts: string[];
}

/**
 * Alert rules (options plan item 8): no record for a kind, a latest
 * status other than 'ok', a backup/WAL record older than 26h, or a
 * restore test older than 30d each raise an alert naming the kind.
 */
export function evaluateBackupStatus(
  latestByKind: Partial<Record<BackupKind, LatestBackupCheck | null>>,
  now: Date,
): BackupStatusResult {
  const kinds: BackupKindState[] = (Object.keys(KIND_LABEL) as BackupKind[]).map((kind) => {
    const latest = latestByKind[kind] ?? null;
    const label = KIND_LABEL[kind];
    if (!latest) {
      return { kind, label, latest: null, ageHours: null, alert: `No ${KIND_ALERT_NAME[kind]} check recorded` };
    }
    const ageMs = now.getTime() - new Date(latest.checkedAt).getTime();
    const ageHours = Math.round((ageMs / 3600_000) * 10) / 10;
    let alert: string | null = null;
    if (latest.status === 'failed') alert = `Last ${KIND_ALERT_NAME[kind]} check FAILED`;
    else if (latest.status === 'unknown') alert = `Last ${KIND_ALERT_NAME[kind]} check result is unknown`;
    else if (ageMs > staleLimitMs(kind)) {
      alert = kind === 'restore_test'
        ? `Last restore test is over ${RESTORE_TEST_STALE_DAYS} days old`
        : `Last ${KIND_ALERT_NAME[kind]} check is over ${BACKUP_STALE_HOURS} hours old`;
    }
    return { kind, label, latest, ageHours, alert };
  });
  const alerts = kinds.map((k) => k.alert).filter((a): a is string => !!a);
  const anyRecord = kinds.some((k) => k.latest !== null);
  return {
    state: alerts.length === 0 ? 'ok' : anyRecord ? 'alert' : 'unknown',
    kinds,
    alerts,
  };
}
