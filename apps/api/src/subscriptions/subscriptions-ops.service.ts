import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { AuditService } from '../audit/audit.service';
import { AuthedUser } from '../auth/auth.types';
import { deriveBranchStatus, daysRemaining, BranchSubRow } from './subscription-status';

/**
 * SB2 operations: SaaS-side branch-subscription lifecycle (extend / suspend /
 * reactivate / cancel), the company-facing subscription view (the renewal
 * path — reachable while blocked), and the notifications read surface.
 */
@Injectable()
export class SubscriptionsOpsService {
  constructor(private readonly db: DbService, private readonly audit: AuditService) {}

  private requirePlatform(user: AuthedUser) {
    if (!user.isPlatform) throw new ForbiddenException('SaaS Admin only');
  }

  private today(): string {
    return new Date().toISOString().slice(0, 10);
  }

  private present(row: any) {
    if (!row.id) return { ...row, derived_status: null, days_remaining: null };
    const derived = deriveBranchStatus(row as BranchSubRow, this.today());
    return { ...row, derived_status: derived, days_remaining: daysRemaining(row as BranchSubRow, this.today()) };
  }

  async companySubscriptions(user: AuthedUser, companyId: string) {
    this.requirePlatform(user);
    const rows = await this.db.platformQuery(
      `SELECT bs.*, bs.starts_on::text AS starts_on, bs.trial_ends_on::text AS trial_ends_on,
              bs.current_period_start::text AS current_period_start,
              bs.current_period_end::text AS current_period_end, bs.grace_ends_on::text AS grace_ends_on,
              b.name AS branch_name, b.code AS branch_code
         FROM branch_subscriptions bs JOIN branches b ON b.id = bs.branch_id
        WHERE bs.company_id = $1 AND bs.deleted_at IS NULL ORDER BY b.name`,
      [companyId],
    );
    return rows.map((r) => this.present(r));
  }

  private async loadSub(client: any, id: string) {
    const res = await client.query('SELECT * FROM branch_subscriptions WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [id]);
    if (!res.rows[0]) throw new NotFoundException('Branch subscription not found');
    return res.rows[0];
  }

  async extend(user: AuthedUser, id: string, dto: { months?: number; newPeriodEnd?: string; reason: string }) {
    this.requirePlatform(user);
    if (!dto.reason?.trim()) throw new BadRequestException('A reason is required to extend a subscription');
    if (!dto.months && !dto.newPeriodEnd) throw new BadRequestException('Provide months or newPeriodEnd');
    return this.db.withTransaction(async (client) => {
      const sub = await this.loadSub(client, id);
      const upd = await client.query(
        `UPDATE branch_subscriptions
            SET current_period_end = CASE WHEN $2::date IS NOT NULL THEN $2::date
                                          ELSE GREATEST(current_period_end, CURRENT_DATE) + ($3 || ' months')::interval END,
                grace_ends_on = NULL,
                status = CASE WHEN status IN ('suspended','cancelled') THEN status ELSE 'active' END,
                updated_at = now()
          WHERE id = $1
        RETURNING current_period_end::text AS new_end`,
        [id, dto.newPeriodEnd ?? null, dto.months ? String(dto.months) : null],
      );
      await client.query(
        'UPDATE company_subscriptions SET expires_on = GREATEST(expires_on, $2::date) WHERE id = $1',
        [sub.company_subscription_id, upd.rows[0].new_end],
      );
      await this.audit.log(client, {
        companyId: sub.company_id, employeeId: user.employeeId, entityTable: 'branch_subscriptions', entityId: id,
        action: 'extend', newValue: `period end ${sub.current_period_end} -> ${upd.rows[0].new_end}; reason: ${dto.reason}`,
      });
      return { id, newPeriodEnd: upd.rows[0].new_end };
    });
  }

  async suspend(user: AuthedUser, id: string, dto: { reason: string }) {
    this.requirePlatform(user);
    if (!dto.reason?.trim()) throw new BadRequestException('A reason is required to suspend a subscription');
    return this.setStatus(user, id, 'suspended', dto.reason);
  }

  async cancel(user: AuthedUser, id: string, dto: { reason: string }) {
    this.requirePlatform(user);
    if (!dto.reason?.trim()) throw new BadRequestException('A reason is required to cancel a subscription');
    return this.setStatus(user, id, 'cancelled', dto.reason);
  }

  async reactivate(user: AuthedUser, id: string) {
    this.requirePlatform(user);
    return this.db.withTransaction(async (client) => {
      const sub = await this.loadSub(client, id);
      const today = this.today();
      const restored =
        sub.trial_ends_on && today <= String(sub.trial_ends_on).slice(0, 10) ? 'trialing' : 'active';
      await client.query('UPDATE branch_subscriptions SET status = $2, updated_at = now() WHERE id = $1', [id, restored]);
      await this.audit.log(client, {
        companyId: sub.company_id, employeeId: user.employeeId, entityTable: 'branch_subscriptions', entityId: id,
        action: 'reactivate', newValue: `status ${sub.status} -> ${restored}`,
      });
      return { id, status: restored };
    });
  }

  private async setStatus(user: AuthedUser, id: string, status: string, reason: string) {
    return this.db.withTransaction(async (client) => {
      const sub = await this.loadSub(client, id);
      await client.query('UPDATE branch_subscriptions SET status = $2, updated_at = now() WHERE id = $1', [id, status]);
      await this.audit.log(client, {
        companyId: sub.company_id, employeeId: user.employeeId, entityTable: 'branch_subscriptions', entityId: id,
        action: status === 'suspended' ? 'suspend' : 'cancel', newValue: `status ${sub.status} -> ${status}; reason: ${reason}`,
      });
      return { id, status };
    });
  }

  /** The renewal path: the company's own subscription state. Any signed-in
   *  company user may view it; the guard's allowlist keeps it reachable
   *  while the branch is blocked. */
  async mySubscription(user: AuthedUser) {
    const cs = await this.db.platformQuery(
      `SELECT * FROM company_subscriptions WHERE company_id = $1 ORDER BY created_at DESC LIMIT 1`,
      [user.companyId],
    );
    // Per-branch packages (Batch 3): EVERY branch, with its own plan —
    // a branch with no subscription yet still lists (plan/status null).
    const branches = await this.db.platformQuery(
      `SELECT bs.*, bs.starts_on::text AS starts_on, bs.trial_ends_on::text AS trial_ends_on,
              bs.current_period_start::text AS current_period_start,
              bs.current_period_end::text AS current_period_end, bs.grace_ends_on::text AS grace_ends_on,
              b.id AS branch_id, b.name AS branch_name, b.code AS branch_code,
              COALESCE(bs.snapshot->>'plan_name', p.name) AS plan_name
         FROM branches b
         LEFT JOIN branch_subscriptions bs ON bs.branch_id = b.id AND bs.deleted_at IS NULL
         LEFT JOIN subscription_plans p ON p.id = bs.plan_id
        WHERE b.company_id = $1 AND b.deleted_at IS NULL ORDER BY b.name`,
      [user.companyId],
    );
    const def = await this.db.platformQuery(
      `SELECT p.id, p.name, p.duration_months, p.price
         FROM companies c JOIN subscription_plans p ON p.id = c.default_plan_id
        WHERE c.id = $1`,
      [user.companyId],
    );
    const invoices = await this.db.platformQuery(
      `SELECT id, invoice_no, plan_name, duration_months, amount, adjustment, paid_amount, period_from::text, period_to::text, due_date::text, status
         FROM subscription_invoices WHERE company_id = $1 AND deleted_at IS NULL ORDER BY created_at DESC`,
      [user.companyId],
    );
    return {
      subscription: cs[0] ?? null,
      defaultPlan: def[0] ?? null,
      branches: branches.map((r) => this.present(r)),
      invoices,
    };
  }

  /** Own notification rows only (new per-recipient schema). Field names
   *  match the legacy response, with type_key aliased as type. */
  async myNotifications(user: AuthedUser, unreadOnly: boolean) {
    return this.db.platformQuery(
      `SELECT id, type_key AS type, title, body, entity_table, entity_id, read_at, created_at
         FROM notifications
        WHERE recipient_employee_id = $1 AND deleted_at IS NULL
          ${unreadOnly ? 'AND read_at IS NULL' : ''}
        ORDER BY created_at DESC LIMIT 10000`,
      [user.employeeId],
    );
  }

  async markNotificationRead(user: AuthedUser, id: string) {
    await this.db.platformQuery(
      `UPDATE notifications SET read_at = now()
        WHERE id = $1 AND recipient_employee_id = $2 AND deleted_at IS NULL`,
      [id, user.employeeId],
    );
    return { id, read: true };
  }
}
