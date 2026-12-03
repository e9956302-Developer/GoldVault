import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { deriveBranchStatus, BranchSubRow } from './subscription-status';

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
