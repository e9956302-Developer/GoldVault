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
    await this.runCompanyAdminChecks();
    await this.runEmployeeChecks();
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
   * Company Admin catalogue periodic warnings (notification centre
   * Batch 2): trial ending, stale branch gold rate, counter session left
   * open, CRM follow-ups due. Guarded like runSaasAdminChecks — failures
   * are logged, never crash the hourly run. Every warning carries a
   * dedupe key so the hourly run notifies once per period per recipient.
   * Audience (company Owner-role admins) resolves in NotificationsService.
   *
   * Chosen thresholds: trial ending = trial_ends_on within the next
   * 3 days (today included); gold rate stale = latest register entry
   * effective more than 24h ago, once per branch per day (branches with
   * NO rate entry ever are skipped — no rate was ever set to go stale);
   * counter session left open = still open and opened before today
   * (server date), once per session ever; CRM due = the CRM page's
   * default balance follow-up worklist (balance unchanged 30+ days),
   * counted per company, once per company per day.
   */
  async runCompanyAdminChecks(): Promise<void> {
    try {
      const today = new Date().toISOString().slice(0, 10);
      const noteRows: NotificationRow[] = [];

      const trials = await this.db.platformQuery<any>(
        `SELECT bs.id, bs.company_id, bs.branch_id,
                bs.trial_ends_on::text AS trial_ends_on, b.name AS branch_name
           FROM branch_subscriptions bs
           JOIN branches b ON b.id = bs.branch_id AND b.deleted_at IS NULL
           JOIN companies c ON c.id = bs.company_id AND c.deleted_at IS NULL
          WHERE bs.deleted_at IS NULL AND bs.status = 'trialing'
            AND bs.trial_ends_on IS NOT NULL
            AND bs.trial_ends_on >= CURRENT_DATE
            AND bs.trial_ends_on <= CURRENT_DATE + 3`,
      );
      for (const row of trials) {
        const ends = String(row.trial_ends_on).slice(0, 10);
        noteRows.push(...await this.notifications.notify(null, 'trial_ending', {
          title: 'Trial ending',
          body: `${row.branch_name} · trial ends ${ends}`,
          companyId: row.company_id,
          branchId: row.branch_id,
          entityTable: 'branch_subscriptions',
          entityId: row.id,
          dedupeKey: `trial_ending:${row.id}:${ends}`,
        }));
      }

      const staleRates = await this.db.platformQuery<any>(
        `SELECT b.id AS branch_id, b.company_id, b.name AS branch_name,
                latest.effective_at::text AS effective_at
           FROM branches b
           JOIN companies c ON c.id = b.company_id AND c.deleted_at IS NULL
           JOIN LATERAL (
             SELECT r.effective_at FROM branch_gold_rates r
              WHERE r.branch_id = b.id AND r.effective_at <= now()
              ORDER BY r.effective_at DESC, r.created_at DESC LIMIT 1
           ) latest ON true
          WHERE b.deleted_at IS NULL
            AND latest.effective_at < now() - interval '24 hours'`,
      );
      for (const row of staleRates) {
        noteRows.push(...await this.notifications.notify(null, 'branch_gold_rate_stale', {
          title: 'Branch gold rate stale',
          body: `${row.branch_name} · rate unchanged since ${String(row.effective_at).slice(0, 16)}`,
          companyId: row.company_id,
          branchId: row.branch_id,
          entityTable: 'branches',
          entityId: row.branch_id,
          dedupeKey: `branch_gold_rate_stale:${row.branch_id}:${today}`,
        }));
      }

      const openSessions = await this.db.platformQuery<any>(
        `SELECT s.id, s.company_id, s.branch_id, s.opened_at::text AS opened_at,
                cc.name AS counter_name, b.name AS branch_name
           FROM counter_sessions s
           JOIN cash_counters cc ON cc.id = s.counter_id AND cc.deleted_at IS NULL
           JOIN branches b ON b.id = s.branch_id AND b.deleted_at IS NULL
           JOIN companies c ON c.id = s.company_id AND c.deleted_at IS NULL
          WHERE s.closed_at IS NULL AND s.opened_at < CURRENT_DATE`,
      );
      for (const row of openSessions) {
        noteRows.push(...await this.notifications.notify(null, 'counter_session_left_open', {
          title: 'Counter session left open',
          body: `${row.counter_name} · ${row.branch_name} · open since ${String(row.opened_at).slice(0, 16)}`,
          companyId: row.company_id,
          branchId: row.branch_id,
          entityTable: 'counter_sessions',
          entityId: row.id,
          dedupeKey: `counter_session_left_open:${row.id}`,
        }));
      }

      // Same shape as CrmService.followups (30-day default), counted per
      // company across all branches.
      const crmDue = await this.db.platformQuery<any>(
        `SELECT p.company_id, COUNT(*)::int AS due_count
           FROM parties p
           JOIN party_balances bal ON bal.party_id = p.id
           JOIN companies c ON c.id = p.company_id AND c.deleted_at IS NULL
          WHERE p.deleted_at IS NULL
            AND (bal.gold_balance <> 0 OR bal.amount_balance <> 0)
            AND COALESCE((SELECT MAX(doc_date) FROM party_ledger_entries e WHERE e.party_id = p.id),
                         CURRENT_DATE) <= CURRENT_DATE - 30
          GROUP BY p.company_id`,
      );
      for (const row of crmDue) {
        if (!row.due_count) continue;
        noteRows.push(...await this.notifications.notify(null, 'crm_reminders_due', {
          title: 'CRM reminders due',
          body: `${row.due_count} follow-up(s) due today`,
          companyId: row.company_id,
          entityTable: 'companies',
          entityId: row.company_id,
          dedupeKey: `crm_reminders_due:${row.company_id}:${today}`,
        }));
      }

      await this.notifications.emit(noteRows);
    } catch (err) {
      this.log.warn(`company admin notification checks failed: ${(err as Error).message}`);
    }
  }

  /**
   * Employee catalogue periodic check (notification centre Batch 3): CRM
   * follow-ups due, per branch. Parties are a company-wide master with no
   * branch (and the follow-up worklist has no branch scoping), so the due
   * count is the company total from the Batch 2 query shape, delivered to
   * each branch's crm.* staff once per branch per day.
   */
  async runEmployeeChecks(): Promise<void> {
    try {
      const today = new Date().toISOString().slice(0, 10);
      const noteRows: NotificationRow[] = [];
      const due = await this.db.platformQuery<any>(
        `SELECT b.id AS branch_id, b.company_id, due.due_count
           FROM branches b
           JOIN companies c ON c.id = b.company_id AND c.deleted_at IS NULL
           JOIN LATERAL (
             SELECT COUNT(*)::int AS due_count
               FROM parties p
               JOIN party_balances bal ON bal.party_id = p.id
              WHERE p.company_id = b.company_id AND p.deleted_at IS NULL
                AND (bal.gold_balance <> 0 OR bal.amount_balance <> 0)
                AND COALESCE((SELECT MAX(doc_date) FROM party_ledger_entries e WHERE e.party_id = p.id),
                             CURRENT_DATE) <= CURRENT_DATE - 30
           ) due ON due.due_count > 0
          WHERE b.deleted_at IS NULL`,
      );
      for (const row of due) {
        noteRows.push(...await this.notifications.notify(null, 'crm_reminder_due', {
          title: 'CRM reminder due',
          body: `${row.due_count} follow-up(s) due today`,
          companyId: row.company_id,
          branchId: row.branch_id,
          entityTable: 'branches',
          entityId: row.branch_id,
          dedupeKey: `crm_reminder_due:${row.branch_id}:${today}`,
        }));
      }
      await this.notifications.emit(noteRows);
    } catch (err) {
      this.log.warn(`employee notification checks failed: ${(err as Error).message}`);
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
