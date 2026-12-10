import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { deriveBranchStatus, BranchSubRow } from './subscription-status';
import { NotificationsService, NotificationRow } from '../notifications/notifications.service';

/**
 * Hourly subscription reminder job (adoption A4; spec 16.3 reminder points
 * at 15/7/1 days before expiry, plus grace and expired notices). Deliberately
 * a plain interval — no queue infrastructure — and every run is idempotent
 * per recipient/type/entity/day, so a restart can never spam duplicates. The
 * SubscriptionGuard remains the enforcement; this job only notifies.
 */
@Injectable()
export class RemindersService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(RemindersService.name);
  private timer?: NodeJS.Timeout;

  constructor(
    private readonly db: DbService,
    private readonly notifications: NotificationsService,
  ) {}

  onModuleInit() {
    const first = setTimeout(() => { void this.run(); }, 60000);
    first.unref?.();
    this.timer = setInterval(() => { void this.run(); }, 3600000);
    this.timer.unref?.();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async run(): Promise<void> {
    try {
      const today = new Date().toISOString().slice(0, 10);
      const rows = await this.db.platformQuery<any>(
        `SELECT bs.*, b.name AS branch_name FROM branch_subscriptions bs
           JOIN branches b ON b.id = bs.branch_id
          WHERE bs.deleted_at IS NULL AND bs.status NOT IN ('suspended','cancelled')`,
      );
      for (const row of rows) {
        const derived = deriveBranchStatus(row as BranchSubRow, today);
        const periodEnd = String(row.current_period_end).slice(0, 10);
        const daysLeft = Math.round(
          (new Date(`${periodEnd}T00:00:00Z`).getTime() - new Date(`${today}T00:00:00Z`).getTime()) / 86400000,
        );
        if (derived === 'expired') {
          await this.notifyOnce(row, 'subscription_expired',
            `Subscription expired — ${row.branch_name}`,
            `The subscription for ${row.branch_name} has expired and its grace period has ended. Renew to restore full access; your data is safe.`);
        } else if (derived === 'grace') {
          await this.notifyOnce(row, 'subscription_grace',
            `Subscription in grace — ${row.branch_name}`,
            `The subscription for ${row.branch_name} ended on ${periodEnd} and is in its grace period. Renew now to avoid a block.`);
        } else if ([15, 7, 1].includes(daysLeft)) {
          await this.notifyOnce(row, 'subscription_expiring_soon',
            `Subscription expiring in ${daysLeft} day${daysLeft === 1 ? '' : 's'} — ${row.branch_name}`,
            `The subscription for ${row.branch_name} ends on ${periodEnd}. Renew in time to avoid interruption.`);
        }
      }
    } catch (err) {
      this.log.warn(`reminder run failed: ${(err as Error).message}`);
    }
    await this.runSaasAdminChecks();
  }

  /**
   * SaaS Admin catalogue periodic warnings (notification centre Batch 1):
   * subscription expiring soon (within 7 days of period end — the chosen
   * threshold), in grace, expired, and overdue invoices. Each carries a
   * dedupe key of type + entity + period, so the hourly run notifies once
   * per period per recipient, never hourly spam. Audience resolution
   * (SaaS Admins) lives in NotificationsService via the registry.
   */
  async runSaasAdminChecks(): Promise<void> {
    try {
      const today = new Date().toISOString().slice(0, 10);
      const noteRows: NotificationRow[] = [];
      const subs = await this.db.platformQuery<any>(
        `SELECT bs.*, b.name AS branch_name, c.name AS company_name
           FROM branch_subscriptions bs
           JOIN branches b ON b.id = bs.branch_id AND b.deleted_at IS NULL
           JOIN companies c ON c.id = bs.company_id AND c.deleted_at IS NULL
          WHERE bs.deleted_at IS NULL AND bs.status NOT IN ('suspended','cancelled')`,
      );
      for (const row of subs) {
        const derived = deriveBranchStatus(row as BranchSubRow, today);
        const periodEnd = String(row.current_period_end).slice(0, 10);
        const daysLeft = Math.round(
          (new Date(`${periodEnd}T00:00:00Z`).getTime() - new Date(`${today}T00:00:00Z`).getTime()) / 86400000,
        );
        const body = `${row.company_name} · ${row.branch_name} · ends ${periodEnd}`;
        const base = {
          body,
          linkPath: '/admin/companies',
          companyId: row.company_id,
          branchId: row.branch_id,
          entityTable: 'branch_subscriptions',
          entityId: row.id,
        };
        if (derived === 'expired') {
          noteRows.push(...await this.notifications.notify(null, 'saas_subscription_expired', {
            ...base, title: 'Subscription expired',
            dedupeKey: `saas_subscription_expired:${row.id}:${periodEnd}`,
          }));
        } else if (derived === 'grace') {
          noteRows.push(...await this.notifications.notify(null, 'saas_subscription_grace', {
            ...base, title: 'Subscription in grace',
            dedupeKey: `saas_subscription_grace:${row.id}:${periodEnd}`,
          }));
        } else if ((derived === 'trialing' || derived === 'active') && daysLeft >= 0 && daysLeft <= 7) {
          noteRows.push(...await this.notifications.notify(null, 'saas_subscription_expiring', {
            ...base, title: 'Subscription expiring soon',
            dedupeKey: `saas_subscription_expiring:${row.id}:${periodEnd}`,
          }));
        }
      }
      const invoices = await this.db.platformQuery<any>(
        `SELECT i.id, i.invoice_no, i.company_id, i.due_date::text AS due_date,
                (i.amount + i.adjustment - i.paid_amount)::text AS outstanding,
                c.name AS company_name
           FROM subscription_invoices i
           JOIN companies c ON c.id = i.company_id AND c.deleted_at IS NULL
          WHERE i.deleted_at IS NULL
            AND i.status IN ('unpaid', 'part_paid', 'overdue')
            AND i.due_date < CURRENT_DATE
            AND i.amount + i.adjustment - i.paid_amount > 0`,
      );
      for (const inv of invoices) {
        const outstanding = Number(inv.outstanding).toLocaleString('en-PK', {
          minimumFractionDigits: 2, maximumFractionDigits: 2,
        });
        noteRows.push(...await this.notifications.notify(null, 'invoice_overdue', {
          title: 'Invoice overdue',
          body: `${inv.company_name} · Rs ${outstanding} · invoice ${inv.invoice_no}`,
          linkPath: '/admin/payments',
          companyId: inv.company_id,
          entityTable: 'subscription_invoices',
          entityId: inv.id,
          dedupeKey: `invoice_overdue:${inv.id}:${String(inv.due_date).slice(0, 10)}`,
        }));
      }
      await this.notifications.emit(noteRows);
    } catch (err) {
      this.log.warn(`saas admin notification checks failed: ${(err as Error).message}`);
    }
  }

  /**
   * Company-facing reminder via the central notification service
   * (company_admins audience from the registry). Dedupe is per recipient /
   * type / branch subscription / day — equivalent to the legacy per
   * company / type / entity / day, since every owner gets their own row.
   */
  private async notifyOnce(row: any, type: string, title: string, body: string) {
    const typeKey = type === 'subscription_grace' ? 'subscription_grace_started' : type;
    const today = new Date().toISOString().slice(0, 10);
    const noteRows = await this.notifications.notify(null, typeKey, {
      title,
      body,
      companyId: row.company_id,
      branchId: row.branch_id,
      entityTable: 'branch_subscriptions',
      entityId: row.id,
      linkPath: '/company/subscription',
      dedupeKey: `${typeKey}:${row.id}:${today}`,
    });
    await this.notifications.emit(noteRows);
  }
}
