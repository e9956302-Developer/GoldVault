import { DbService } from '../db/db.service';

/** The latest company subscription's snapshot (null = no subscription). */
export async function companyPlanSnapshot(
  db: DbService,
  companyId: string,
): Promise<Record<string, unknown> | null> {
  const rows = await db.platformQuery<{ snapshot: Record<string, unknown> | null }>(
    'SELECT snapshot FROM company_subscriptions WHERE company_id = $1 ORDER BY created_at DESC LIMIT 1',
    [companyId],
  );
  if (!rows.length) return null;
  return rows[0].snapshot ?? {};
}

/**
 * REQ-143: plan feature flags for the running company, read from the latest
 * company subscription's snapshot (terms are captured at purchase, so plan
 * edits never change a live subscriber). Returns null when the company has
 * no subscription snapshot at all — grandfathered companies (onboarded
 * before plans) are never flag-blocked.
 */
export async function companyPlanFlags(
  db: DbService,
  companyId: string,
): Promise<Record<string, unknown> | null> {
  const snapshot = await companyPlanSnapshot(db, companyId);
  if (snapshot === null) return null;
  return (snapshot.feature_flags as Record<string, unknown> | undefined) ?? {};
}

/** True when the company may use a boolean plan flag (grandfathered = yes). */
export async function planFlagEnabled(
  db: DbService,
  companyId: string,
  flag: string,
): Promise<boolean> {
  const flags = await companyPlanFlags(db, companyId);
  if (flags === null) return true;
  return flags[flag] === true;
}
