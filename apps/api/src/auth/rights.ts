import { ForbiddenException } from '@nestjs/common';
import { AuthedUser } from './auth.types';

/** Right-prefix → module key. A right whose prefix maps to a module is
 *  refused when the company's package does not grant that module — build
 *  rule 7 (access = company grant INTERSECT role right), enforced at the
 *  one place every service already calls. Prefixes not in this map are
 *  foundation rights (counters, openings, company_admin, dashboard,
 *  gold_rate) and are never module-gated. A company with NO module rows is
 *  a legacy/grandfathered company and is not gated (SB2 posture). */
export const RIGHT_MODULE: Record<string, string> = {
  gold_cash: 'gold_cash',
  gold_cast: 'gold_cast',
  gold_cast_jewellery: 'gold_cast_jewellery',
  jewellery_order: 'jewellery_order',
  jewellery_receive: 'jewellery_receive',
  expenses: 'expenses',
  gold_conversion: 'gold_conversion',
  stock_conversion: 'stock_conversion',
  hr_payroll: 'hr_payroll',
  workshop: 'workshop',
  old_gold_purchase: 'old_gold_purchase',
  ready_made_sales: 'ready_made_sales',
  inter_branch_transfer: 'inter_branch_transfer',
  counter_transfer: 'counter_transfer',
  melting_refining: 'melting_refining',
  repair_jobs: 'repair_jobs',
  parties: 'party_accounts',
  products: 'products',
  crm: 'crm_reminders',
  attachments: 'photos_attachments',
  reports: 'reports',
  sharing: 'sharing',
};

/** Per-branch packages (Batch 3): the company Owner account's home
 *  branch is just the first branch, so package resolution for Owner-role
 *  accounts uses the UNION of all branch packages (company_modules /
 *  company_pages, kept in sync on every assign/change) and one branch
 *  expiring never blocks the owner. Branch staff stay home-branch gated. */
export function isOwner(user: AuthedUser): boolean {
  return (user.roles ?? []).includes('Owner');
}

export function moduleForRight(right: string): string | null {
  const prefix = right.split('.')[0];
  return RIGHT_MODULE[prefix] ?? null;
}

/** Access = company grant INTERSECT role right (build rule 7). '*' = all
 *  rights within the user's own company scope (RLS still applies). The
 *  MODULE gate applies even to '*' holders: a company Owner is above the
 *  rights cut but never above their own package. It disengages only when
 *  the company has no module rows at all — the platform company and
 *  legacy/grandfathered companies (SB2 posture). */
export function hasRight(user: AuthedUser, right: string): boolean {
  if (!user.rights.includes('*') && !user.rights.includes(right)) return false;
  const mod = moduleForRight(right);
  if (mod && user.modules && user.modules.length > 0 && !user.modules.includes(mod)) return false;
  return true;
}
export function requireRight(user: AuthedUser, right: string): void {
  if (!user.rights.includes('*') && !user.rights.includes(right)) {
    throw new ForbiddenException(`Missing right: ${right}`);
  }
  const mod = moduleForRight(right);
  if (mod && user.modules && user.modules.length > 0 && !user.modules.includes(mod)) {
    throw new ForbiddenException(`The ${mod} module is not in your company's package`);
  }
}
