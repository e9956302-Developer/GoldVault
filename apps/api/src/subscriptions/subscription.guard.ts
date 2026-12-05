import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { deriveBranchStatus, BranchSubRow } from './subscription-status';

/**
 * REQ-143: operational route -> module key. When a subscribed company does
 * not hold the module in company_modules, the API refuses with
 * MODULE_NOT_IN_PLAN (the menu hiding alone is not enforcement). Ordered:
 * longer prefixes first. /api/attachments is deliberately absent — it is on
 * the renewal allowlist for payment evidence; record attachments stay
 * right-gated and rights are cut by module at assignment time.
 */
const ROUTE_MODULES: [string, string][] = [
  ['/api/gold-cast-jewellery', 'gold_cast_jewellery'],
  ['/api/gold-cast', 'gold_cast'],
  ['/api/gold-cash', 'gold_cash'],
  ['/api/jewellery-order', 'jewellery_order'],
  ['/api/jewellery-receive', 'jewellery_receive'],
  ['/api/melting', 'melting_refining'],
  ['/api/gold-conversions', 'gold_conversion'],
  ['/api/stock-conversions', 'stock_conversion'],
  ['/api/workshop', 'workshop'],
  ['/api/repairs', 'repair_jobs'],
  ['/api/payroll', 'hr_payroll'],
  ['/api/hr', 'hr_payroll'],
  ['/api/old-gold-purchase', 'old_gold_purchase'],
  ['/api/stock-items', 'ready_made_sales'],
  ['/api/sales', 'ready_made_sales'],
  ['/api/counter-transfers', 'counter_transfer'],
  ['/api/transfers', 'inter_branch_transfer'],
  ['/api/product-categories', 'products'],
  ['/api/products', 'products'],
  ['/api/parties', 'party_accounts'],
  ['/api/expense-types', 'expenses'],
  ['/api/expenses', 'expenses'],
  ['/api/crm', 'crm_reminders'],
  ['/api/sharing', 'sharing'],
];

/**
 * The subscription gate (SB2; spec 16.3, adoption A4). Registered AFTER
 * AuthGuard, so req.user exists. Platform users bypass. A suspended/closed
 * company is refused everywhere except the allowlist; a branch whose
 * subscription is past grace gets 403 SUBSCRIPTION_EXPIRED on operational
 * routes while the renewal path (profile, subscription, invoices, payment
 * submission, notifications, attachments for evidence, report reads as data
 * export) stays reachable. In grace, work continues and the response carries
 * X-Subscription-State: grace for the UI banner. Companies onboarded before
 * SB1 have no branch subscription row and are NOT blocked (grandfathered).
 * Status transitions are evaluated lazily here and written back
 * opportunistically; the hourly reminder job only raises notifications.
 */
const ALLOWLIST_PREFIXES = [
  '/api/auth',
  '/api/health',
  '/api/market',
  '/api/company/profile',
  '/api/company/subscription',
  '/api/company/invoices',
  '/api/company/payments',
  '/api/notifications',
  '/api/attachments',
];

@Injectable()
export class SubscriptionGuard implements CanActivate {
  constructor(private readonly db: DbService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    const res = context.switchToHttp().getResponse();
    const user = req.user;
    if (!user || user.isPlatform || user.totpPending) return true;
    const path: string = req.path ?? '';
    const allowlisted =
      ALLOWLIST_PREFIXES.some((p) => path === p || path.startsWith(`${p}/`)) ||
      (req.method === 'GET' && (path === '/api/reports' || path.startsWith('/api/reports/')));
    const today = new Date().toISOString().slice(0, 10);

    const companies = await this.db.platformQuery<{ status: string }>(
      'SELECT status FROM companies WHERE id = $1',
      [user.companyId],
    );
    const companyStatus = companies[0]?.status ?? 'active';
    if ((companyStatus === 'blocked' || companyStatus === 'closed') && !allowlisted) {
      throw new ForbiddenException({
        code: 'COMPANY_SUSPENDED',
        message:
          companyStatus === 'closed'
            ? 'This company account is closed. Please contact the GoldVault operator.'
            : 'This company account is suspended. Please contact the GoldVault operator to restore access.',
      });
    }

    const emps = await this.db.platformQuery<{ branch_id: string | null }>(
      'SELECT branch_id FROM employees WHERE id = $1',
      [user.employeeId],
    );
    const branchId = emps[0]?.branch_id;
    if (!branchId) return true;
    const subs = await this.db.platformQuery<BranchSubRow & { id: string }>(
      `SELECT id, status, trial_ends_on::text, current_period_end::text, grace_ends_on::text, snapshot
         FROM branch_subscriptions WHERE branch_id = $1 AND deleted_at IS NULL`,
      [branchId],
    );
    const sub = subs[0];
    if (!sub) return true; // grandfathered: no subscription record, no gate

    // REQ-143 module gate: a subscribed company's API access follows its
    // granted modules (company_modules), so a plan change (e.g. Basic
    // Option 1 <-> Option 2) changes reachability from the change, even
    // where role rights were assigned earlier.
    if (!allowlisted) {
      const hit = ROUTE_MODULES.find(([p]) => path === p || path.startsWith(`${p}/`));
      if (hit) {
        const grants = await this.db.platformQuery(
          'SELECT 1 FROM company_modules WHERE company_id = $1 AND module_key = $2',
          [user.companyId, hit[1]],
        );
        if (!grants.length) {
          throw new ForbiddenException({
            code: 'MODULE_NOT_IN_PLAN',
            message: 'This feature is not part of your current package.',
          });
        }
      }
      // Biometric attendance import is a plan flag inside HR (Enterprise).
      if (req.method === 'POST' && path === '/api/hr/attendance/import') {
        const flags = (sub.snapshot as { feature_flags?: Record<string, unknown> } | null)?.feature_flags ?? {};
        if (flags.biometric_import !== true) {
          throw new ForbiddenException({
            code: 'FEATURE_NOT_IN_PLAN',
            message: 'Biometric attendance import is available on the Enterprise package.',
          });
        }
      }
    }

    const derived = deriveBranchStatus(sub, today);
    if (derived !== sub.status && derived !== 'suspended' && derived !== 'cancelled') {
      // Opportunistic write-back of the evaluated state (never blocks the request).
      this.db
        .platformQuery('UPDATE branch_subscriptions SET status = $2, updated_at = now() WHERE id = $1', [sub.id, derived])
        .catch(() => undefined);
    }
    if (derived === 'expired' && !allowlisted) {
      throw new ForbiddenException({
        code: 'SUBSCRIPTION_EXPIRED',
        message:
          'This branch’s subscription has expired and its grace period has ended. ' +
          'Your data is safe. Your company admin can renew from the Subscription page.',
      });
    }
    if (derived === 'grace') {
      try { res.setHeader('x-subscription-state', 'grace'); } catch { /* response already shaped */ }
    }
    return true;
  }
}
