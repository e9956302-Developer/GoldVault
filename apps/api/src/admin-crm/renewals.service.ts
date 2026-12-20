import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { AuthedUser } from '../auth/auth.types';
import { deriveBranchStatus, graceEndFor, isoDay } from '../subscriptions/subscription-status';
import {
  daysToEffectiveEnd, effectiveEndOn, RENEWAL_BUCKETS, RenewalBucket, renewalBucket,
} from './renewal-buckets';

/**
 * Trial Expiry / Renewals call list (Phase A option 4). NO new table:
 * one row per live branch subscription, bucketed by the pure rules in
 * renewal-buckets.ts over the subscriptions module's own status
 * derivation. Amount due is the branch's unpaid invoice balance
 * (amount + adjustment - paid_amount, the payments module's
 * outstanding definition; a granted discount already sits inside
 * paid_amount per migration 0073). Contacts: branch phone/email,
 * then company phone/email, then the Owner login — WhatsApp is the
 * Owner's mobile when it is one, since companies/branches carry no
 * WhatsApp column. Read-only; recording a payment stays in
 * /admin/payments and reminders reuse the reminders API.
 */
@Injectable()
export class RenewalsService {
  constructor(private readonly db: DbService) {}

  private requirePlatform(user: AuthedUser) {
    if (!user.isPlatform) throw new ForbiddenException('SaaS Admin only');
  }

  /** PKT calendar day — the admin's "today" for expiry buckets. */
  private today(): string {
    return new Date(Date.now() + 300 * 60000).toISOString().slice(0, 10);
  }

  async list(user: AuthedUser, bucket?: string) {
    this.requirePlatform(user);
    if (bucket && !(RENEWAL_BUCKETS as string[]).includes(bucket)) {
      throw new BadRequestException(`bucket: must be one of ${RENEWAL_BUCKETS.join(', ')}`);
    }
    const today = this.today();
    const rows = await this.db.platformQuery(
      `SELECT bs.id AS branch_subscription_id, bs.company_id, bs.branch_id,
              bs.plan_id, bs.snapshot, bs.status,
              bs.trial_ends_on::text AS trial_ends_on,
              bs.current_period_start::text AS current_period_start,
              bs.current_period_end::text AS current_period_end,
              bs.grace_ends_on::text AS grace_ends_on,
              c.name AS company_name, c.status AS company_status,
              c.phone AS company_phone, c.email AS company_email,
              b.name AS branch_name, b.code AS branch_code,
              b.phone AS branch_phone, b.email AS branch_email,
              COALESCE(bs.snapshot->>'plan_name', p.name) AS plan_name,
              COALESCE((bs.snapshot->>'price')::numeric, p.price) AS plan_price,
              COALESCE(inv.amount_due, 0) AS amount_due,
              COALESCE(inv.unpaid_count, 0) AS unpaid_count,
              inv.oldest_unpaid_due_on::text AS oldest_unpaid_due_on,
              owner.full_name AS owner_name, owner.phone AS owner_phone,
              owner.login_email AS owner_email
         FROM branch_subscriptions bs
         JOIN companies c ON c.id = bs.company_id AND c.deleted_at IS NULL
         JOIN branches b ON b.id = bs.branch_id AND b.deleted_at IS NULL
         LEFT JOIN subscription_plans p ON p.id = bs.plan_id
         LEFT JOIN LATERAL (
           SELECT SUM(amount + adjustment - paid_amount) AS amount_due,
                  COUNT(*)::int AS unpaid_count,
                  MIN(due_date) AS oldest_unpaid_due_on
             FROM subscription_invoices
            WHERE branch_subscription_id = bs.id AND deleted_at IS NULL
              AND status IN ('unpaid', 'part_paid', 'overdue')
              AND amount + adjustment - paid_amount > 0
         ) inv ON true
         LEFT JOIN LATERAL (
           SELECT e.full_name, e.phone, e.login_email
             FROM employees e
             JOIN employee_roles er ON er.employee_id = e.id
             JOIN roles r ON r.id = er.role_id AND r.company_id = e.company_id AND r.name = 'Owner'
            WHERE e.company_id = bs.company_id AND e.deleted_at IS NULL
            ORDER BY e.created_at ASC LIMIT 1
         ) owner ON true
        WHERE bs.deleted_at IS NULL
          AND COALESCE(c.is_platform, false) = false
        ORDER BY bs.current_period_end ASC, c.name, b.name`,
    );
    const presented = rows
      .map((row: any) => this.present(row, today))
      .filter((row: any) => row.bucket !== null);
    const counts = Object.fromEntries(RENEWAL_BUCKETS.map((b) => [b, 0])) as Record<RenewalBucket, number>;
    for (const row of presented) counts[row.bucket as RenewalBucket] += 1;
    const filtered = bucket ? presented.filter((row: any) => row.bucket === bucket) : presented;
    // Most urgent first: expired/grace/overdue, then soonest end.
    const rank = (b: RenewalBucket) => RENEWAL_BUCKETS.indexOf(b);
    filtered.sort((a: any, b: any) =>
      rank(a.bucket) - rank(b.bucket)
      || String(a.effective_end_on).localeCompare(String(b.effective_end_on))
      || String(a.company_name).localeCompare(String(b.company_name)));
    return { today, counts, total: presented.length, rows: filtered };
  }

  private present(row: any, today: string) {
    const bucket = renewalBucket(row, today);
    const phone = row.branch_phone || row.company_phone || row.owner_phone || null;
    const email = row.branch_email || row.company_email || row.owner_email || null;
    // WhatsApp only when the Owner's number is a PK mobile (03XX-…).
    const whatsapp = row.owner_phone && /^03\d{2}-\d{7}$/.test(row.owner_phone)
      ? row.owner_phone
      : null;
    return {
      branch_subscription_id: row.branch_subscription_id,
      company_id: row.company_id,
      company_name: row.company_name,
      company_status: row.company_status,
      branch_id: row.branch_id,
      branch_name: row.branch_name,
      branch_code: row.branch_code,
      plan_id: row.plan_id,
      plan_name: row.plan_name,
      // Whole rupees (owner money rule): snapshot/invoice numerics
      // are already whole; round defensively, never show paisa.
      plan_price: Math.round(Number(row.plan_price ?? 0)),
      status: deriveBranchStatus(row, today),
      stored_status: row.status,
      trial_ends_on: row.trial_ends_on ? isoDay(row.trial_ends_on) : null,
      current_period_end: isoDay(row.current_period_end),
      grace_ends_on: graceEndFor(row),
      effective_end_on: effectiveEndOn(row, today),
      days_left: daysToEffectiveEnd(row, today),
      bucket,
      amount_due: Math.round(Number(row.amount_due ?? 0)),
      unpaid_count: Number(row.unpaid_count ?? 0),
      oldest_unpaid_due_on: row.oldest_unpaid_due_on ? isoDay(row.oldest_unpaid_due_on) : null,
      owner_name: row.owner_name ?? null,
      phone,
      whatsapp,
      email,
    };
  }
}
