import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { deriveBranchStatus, BranchSubRow } from './subscription-status';

/**
 * Hourly subscription reminder job (adoption A4; spec 16.3 reminder points
 * at 15/7/1 days before expiry, plus grace and expired notices). Deliberately
 * a plain interval — no queue infrastructure — and every run is idempotent
 * per company/type/entity/day, so a restart can never spam duplicates. The
 * SubscriptionGuard remains the enforcement; this job only notifies.
 */
@Injectable()
export class RemindersService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger(RemindersService.name);
  private timer?: NodeJS.Timeout;

  constructor(private readonly db: DbService) {}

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
  }

  private async notifyOnce(row: any, type: string, title: string, body: string) {
    await this.db.platformQuery(
      `INSERT INTO notifications (company_id, branch_id, type, title, body, entity_table, entity_id)
       SELECT $1, $2, $3, $4, $5, 'branch_subscriptions', $6
        WHERE NOT EXISTS (
          SELECT 1 FROM notifications
           WHERE company_id = $1 AND type = $3 AND entity_id = $6 AND created_at::date = CURRENT_DATE
        )`,
      [row.company_id, row.branch_id, type, title, body, row.id],
    );
  }
}
