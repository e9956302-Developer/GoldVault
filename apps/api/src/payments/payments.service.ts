import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PoolClient } from 'pg';
import { DbService } from '../db/db.service';
import { AuditService } from '../audit/audit.service';
import { AuthedUser } from '../auth/auth.types';
import { requireRight } from '../auth/rights';
import { NotificationsService, NotificationRow } from '../notifications/notifications.service';
import { vAmount } from '../common/validate';
import { dAdd, dIsNegative, dIsZero, dSub } from '../posting/dec';

export interface PaymentInput {
  invoiceId: string;
  // The numeric guard normalises money fields to strings before the
  // ValidationPipe, so amounts arrive as number OR numeric string.
  amount: number | string;
  method: string;
  reference?: string;
  paidOn?: string; // ISO date; defaults to today when omitted
}

/**
 * SaaS Admin record-verified payment (owner, 20 Dec 2026): Amount is
 * LOCKED to the invoice outstanding (package/invoice amount +
 * adjustment − already paid) and is derived on the server from the
 * locked invoice row — the client never sets it. `amount` may still
 * be sent by older clients, but only as an assertion: anything other
 * than the locked Amount is refused. `discount` is whole rupees,
 * 0..Amount; payable = Amount − Discount is what is actually paid
 * (stored as the payment amount), and the discount is stored on the
 * payment row so the invoice settles in full and the audit shows
 * Amount / Discount / Payable.
 */
export interface RecordPaymentInput {
  invoiceId: string;
  amount?: number | string;
  discount?: number | string;
  method: string;
  reference?: string;
  paidOn?: string;
}

export const PAYMENT_METHODS = ['cash', 'bank_transfer', 'jazzcash', 'easypaisa', 'card', 'other'] as const;

const MANAGE = 'company_admin.manage';

/**
 * Subscription payments & invoices (admin batch SB2; spec section 16.4,
 * adoption A6). Invoices are first-class: part-payments settle an invoice,
 * and the branch subscription period extends ONLY when an invoice reaches
 * 'paid' through a positive payment (standing default for open decision
 * REQ-065). A verified payment is corrected by a reversal row, never by
 * editing (append-only discipline).
 *
 * All money arithmetic happens in SQL on numeric columns — JS never adds
 * money. Every mutation runs in ONE transaction with its audit entries and
 * notification (spec section 11.2), with the payment, its invoice and the
 * invoice's branch subscription(s) locked FOR UPDATE so a double approval
 * can never extend twice.
 */
@Injectable()
export class PaymentsService {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  private requirePlatform(user: AuthedUser) {
    if (!user.isPlatform) throw new ForbiddenException('SaaS admin only');
  }

  private ctx(user: AuthedUser, companyId: string | null, entityTable: string) {
    return {
      companyId,
      employeeId: user.employeeId,
      sessionId: user.sessionId,
      deviceId: user.deviceId,
      entityTable,
    };
  }

  private assertPayableAmount(amount: unknown): string {
    return vAmount(amount, 'Amount', { positive: true, required: true });
  }

  /** Discount: whole rupees, >= 0 (upper bound is the locked Amount,
   *  checked against the locked invoice row in recordPayment). */
  private assertDiscount(discount: unknown): string {
    if (discount === undefined || discount === null || discount === '') return '0';
    return vAmount(discount, 'Discount', { required: true });
  }

  private assertReason(reason: unknown, action: string) {
    const clean = typeof reason === 'string' ? reason.trim() : '';
    if (!clean) throw new BadRequestException(`A reason is required to ${action} a payment`);
    return clean;
  }

  private fmt(amount: unknown): string {
    const n = Number(amount);
    return Number.isFinite(n) ? `Rs ${n.toLocaleString('en-PK', { maximumFractionDigits: 2 })}` : String(amount);
  }

  // ---------- locked row loads (platform transactions) ----------

  private async lockPayment(client: PoolClient, id: string) {
    const res = await client.query(
      'SELECT * FROM subscription_payments WHERE id = $1 AND deleted_at IS NULL FOR UPDATE',
      [id],
    );
    if (!res.rows[0]) throw new NotFoundException('Payment not found');
    return res.rows[0];
  }

  private async lockInvoice(client: PoolClient, id: string) {
    const res = await client.query(
      'SELECT * FROM subscription_invoices WHERE id = $1 AND deleted_at IS NULL FOR UPDATE',
      [id],
    );
    if (!res.rows[0]) throw new NotFoundException('Invoice not found');
    return res.rows[0];
  }

  /**
   * The branch subscription(s) an invoice extends: the invoice's own branch
   * subscription when it is branch-specific; otherwise every live branch
   * subscription under the invoice's company subscription (they share the
   * commercial period). Locked FOR UPDATE in id order.
   */
  private async lockBranchSubs(client: PoolClient, invoice: any) {
    if (invoice.branch_subscription_id) {
      const res = await client.query(
        'SELECT * FROM branch_subscriptions WHERE id = $1 AND deleted_at IS NULL FOR UPDATE',
        [invoice.branch_subscription_id],
      );
      return res.rows;
    }
    const res = await client.query(
      `SELECT * FROM branch_subscriptions
        WHERE company_subscription_id = $1 AND deleted_at IS NULL
        ORDER BY id FOR UPDATE`,
      [invoice.company_subscription_id],
    );
    return res.rows;
  }

  /**
   * Company-facing payment outcome via the central notification service
   * (company_admins audience from the registry). Legacy type keys map to
   * registry keys. Runs inside the caller's transaction; the caller emits
   * the returned rows after commit.
   */
  private async notify(
    client: PoolClient,
    companyId: string,
    branchId: string | null,
    type: string,
    title: string,
    body: string,
    paymentId: string,
  ): Promise<NotificationRow[]> {
    const typeKey =
      ({
        payment_verified: 'subscription_payment_verified',
        payment_rejected: 'subscription_payment_rejected',
        payment_reversed: 'subscription_payment_reversed',
      } as Record<string, string>)[type] ?? type;
    return this.notifications.notify(client, typeKey, {
      title,
      body,
      companyId,
      branchId,
      entityTable: 'subscription_payments',
      entityId: paymentId,
      linkPath: '/company/subscription',
    });
  }

  /**
   * The ONE settlement routine, shared by approve and record-verified:
   * applies the (already verified) payment to its invoice and, only when
   * the invoice transitions into 'paid' via this positive payment, extends
   * the branch subscription period from max(period_end, today) by the
   * invoice's duration — remaining paid days are preserved (A6) and grace
   * is cleared. Rows must already be locked by the caller.
   */
  private async settle(
    client: PoolClient,
    user: AuthedUser,
    payment: any,
    invoice: any,
    branchSubs: any[],
  ): Promise<{ invoice: any; extended: boolean; newPeriodEnd: string | null }> {
    const wasPaid = invoice.status === 'paid';
    // Settlement credit is cash paid PLUS any SaaS discount granted on
    // the payment (owner, 20 Dec 2026): payable + discount = the
    // locked invoice Amount, so a discounted payment settles the
    // invoice in full. Company-submitted payments carry discount 0.
    const credit = dAdd(String(payment.amount ?? '0'), String(payment.discount ?? '0'), 2);
    const upd = await client.query(
      `UPDATE subscription_invoices
          SET paid_amount = paid_amount + $2::numeric,
              status = CASE
                         WHEN status = 'void' THEN 'void'
                         WHEN paid_amount + $2::numeric >= amount + adjustment THEN 'paid'
                         WHEN paid_amount + $2::numeric > 0 THEN 'part_paid'
                         ELSE 'unpaid'
                       END,
              updated_at = now()
        WHERE id = $1
        RETURNING *`,
      [invoice.id, credit],
    );
    const settled = upd.rows[0];
    await this.audit.logDiff(
      client,
      { ...this.ctx(user, invoice.company_id, 'subscription_invoices'), entityId: invoice.id, documentNo: invoice.invoice_no },
      invoice,
      settled,
      ['paid_amount', 'status'],
    );

    // A full discount (payable 0) still settles and extends: the
    // credit, not the cash, decides the transition.
    const transitioned = !wasPaid && settled.status === 'paid' && !dIsNegative(credit, 2) && !dIsZero(credit, 2);
    if (!transitioned) return { invoice: settled, extended: false, newPeriodEnd: null };

    let newPeriodEnd: string | null = null;
    for (const sub of branchSubs) {
      const ext = await client.query(
        `UPDATE branch_subscriptions
            SET current_period_end = GREATEST(current_period_end, CURRENT_DATE) + make_interval(months => $2),
                status = 'active', grace_ends_on = NULL, updated_at = now()
          WHERE id = $1
          RETURNING current_period_end::text AS new_end`,
        [sub.id, invoice.duration_months],
      );
      const end: string = ext.rows[0].new_end;
      if (!newPeriodEnd || end > newPeriodEnd) newPeriodEnd = end;
      await this.audit.log(client, {
        ...this.ctx(user, invoice.company_id, 'branch_subscriptions'),
        entityId: sub.id,
        action: 'extend',
        newValue:
          `period end ${String(sub.current_period_end).slice(0, 10)} -> ${end} ` +
          `(invoice ${invoice.invoice_no} paid in full; remaining days preserved)`,
      });
    }
    if (newPeriodEnd) {
      await client.query(
        'UPDATE company_subscriptions SET expires_on = GREATEST(expires_on, $2::date) WHERE id = $1',
        [invoice.company_subscription_id, newPeriodEnd],
      );
    }
    return { invoice: settled, extended: branchSubs.length > 0, newPeriodEnd };
  }

  // ---------- platform reads ----------

  async listInvoices(user: AuthedUser, filters: { companyId?: string; status?: string }) {
    this.requirePlatform(user);
    return this.db.platformQuery(
      `SELECT i.id, i.company_id, i.company_subscription_id, i.branch_subscription_id,
              i.invoice_no, i.plan_name, i.duration_months, i.amount, i.adjustment,
              i.adjustment_reason, i.period_from::text AS period_from, i.period_to::text AS period_to,
              i.due_date::text AS due_date, i.status, i.paid_amount, i.created_at, i.updated_at,
              c.name AS company_name, br.name AS branch_name, br.code AS branch_code,
              (i.amount + i.adjustment - i.paid_amount) AS outstanding
         FROM subscription_invoices i
         JOIN companies c ON c.id = i.company_id
         LEFT JOIN branch_subscriptions bs ON bs.id = i.branch_subscription_id
         LEFT JOIN branches br ON br.id = bs.branch_id
        WHERE i.deleted_at IS NULL
          AND ($1::uuid IS NULL OR i.company_id = $1)
          AND ($2::text IS NULL OR i.status = $2)
        ORDER BY i.created_at DESC`,
      [filters.companyId ?? null, filters.status ?? null],
    );
  }

  async paymentQueue(user: AuthedUser) {
    this.requirePlatform(user);
    return this.db.platformQuery(
      `SELECT p.id, p.invoice_id, p.company_id, p.amount, p.discount, p.method, p.reference,
              p.paid_on::text AS paid_on, p.status, p.reverses_payment_id, p.is_reversal,
              p.submitted_by, p.reviewed_by, p.reviewed_at, p.review_note, p.created_at, p.updated_at,
              sb.full_name AS submitted_by_name, rb.full_name AS reviewed_by_name,
              c.name AS company_name, i.invoice_no, br.name AS branch_name, br.code AS branch_code,
              EXISTS (SELECT 1 FROM attachments a
                       WHERE a.entity_table = 'subscription_payments'
                         AND a.entity_id = p.id AND a.deleted_at IS NULL) AS has_evidence
         FROM subscription_payments p
         JOIN companies c ON c.id = p.company_id
         JOIN subscription_invoices i ON i.id = p.invoice_id
         LEFT JOIN branch_subscriptions bs ON bs.id = i.branch_subscription_id
         LEFT JOIN branches br ON br.id = bs.branch_id
         LEFT JOIN employees sb ON sb.id = p.submitted_by
         LEFT JOIN employees rb ON rb.id = p.reviewed_by
        WHERE p.status = 'pending' AND p.deleted_at IS NULL
        ORDER BY p.created_at ASC`,
    );
  }

  /**
   * Whole-ledger summary for the strip (11 Dec 2026), replacing the
   * page's unfiltered full-ledger + invoices loads. Definitions match
   * the strip exactly: verified-this-month sums verified rows (reversal
   * rows are negative and net in) by reviewed_at falling in the current
   * calendar month, falling back to paid_on when reviewed_at is null;
   * overdue invoices are payable statuses (unpaid/part_paid/overdue)
   * whose due date has passed, outstanding = amount + adjustment -
   * paid_amount. Month/day boundaries are the database CURRENT_DATE,
   * consistent with the rest of the API.
   */
  async paymentsSummary(user: AuthedUser) {
    this.requirePlatform(user);
    const payRows = await this.db.platformQuery(
      `SELECT COUNT(*) FILTER (WHERE status = 'pending')::int AS pending,
              COALESCE(SUM(amount) FILTER (WHERE status = 'pending'), 0) AS pending_amount,
              COUNT(*) FILTER (WHERE status = 'rejected')::int AS rejected,
              COALESCE(SUM(amount) FILTER (
                WHERE status = 'verified'
                  AND COALESCE(reviewed_at::date, paid_on) >= date_trunc('month', CURRENT_DATE)::date
                  AND COALESCE(reviewed_at::date, paid_on) < (date_trunc('month', CURRENT_DATE) + interval '1 month')::date
              ), 0) AS verified_month_amount
         FROM subscription_payments
        WHERE deleted_at IS NULL`,
    );
    const invRows = await this.db.platformQuery(
      `SELECT COUNT(*)::int AS overdue_count,
              COALESCE(SUM(amount + adjustment - paid_amount), 0) AS overdue_amount
         FROM subscription_invoices
        WHERE deleted_at IS NULL
          AND status IN ('unpaid', 'part_paid', 'overdue')
          AND due_date < CURRENT_DATE`,
    );
    return { ...payRows[0], ...invRows[0] };
  }

  async listPayments(
    user: AuthedUser,
    filters: { companyId?: string; status?: string; method?: string; from?: string; to?: string },
  ) {
    this.requirePlatform(user);
    return this.db.platformQuery(
      `SELECT p.id, p.invoice_id, p.company_id, p.amount, p.discount, p.method, p.reference,
              p.paid_on::text AS paid_on, p.status, p.reverses_payment_id, p.is_reversal,
              p.submitted_by, p.reviewed_by, p.reviewed_at, p.review_note, p.created_at, p.updated_at,
              sb.full_name AS submitted_by_name, rb.full_name AS reviewed_by_name,
              c.name AS company_name, i.invoice_no, br.name AS branch_name, br.code AS branch_code,
              EXISTS (SELECT 1 FROM attachments a
                       WHERE a.entity_table = 'subscription_payments'
                         AND a.entity_id = p.id AND a.deleted_at IS NULL) AS has_evidence
         FROM subscription_payments p
         JOIN companies c ON c.id = p.company_id
         JOIN subscription_invoices i ON i.id = p.invoice_id
         LEFT JOIN branch_subscriptions bs ON bs.id = i.branch_subscription_id
         LEFT JOIN branches br ON br.id = bs.branch_id
         LEFT JOIN employees sb ON sb.id = p.submitted_by
         LEFT JOIN employees rb ON rb.id = p.reviewed_by
        WHERE p.deleted_at IS NULL
          AND ($1::uuid IS NULL OR p.company_id = $1)
          AND ($2::text IS NULL OR p.status = $2)
          AND ($3::text IS NULL OR p.method = $3)
          AND ($4::date IS NULL OR p.paid_on >= $4::date)
          AND ($5::date IS NULL OR p.paid_on <= $5::date)
        ORDER BY p.created_at DESC`,
      [filters.companyId ?? null, filters.status ?? null, filters.method ?? null, filters.from ?? null, filters.to ?? null],
    );
  }

  // ---------- platform mutations ----------

  /**
   * SaaS-recorded payment: created directly as verified and settled at
   * once. Amount is locked to the invoice outstanding and derived
   * here from the locked invoice row (owner, 20 Dec 2026) — a client
   * amount that differs is refused, never honoured. Discount is
   * whole rupees 0..Amount; payable = Amount − Discount is stored as
   * the payment amount and the discount alongside it, so settlement
   * credits payable + discount and the invoice closes in full.
   */
  async recordPayment(user: AuthedUser, dto: RecordPaymentInput) {
    this.requirePlatform(user);
    const discount = this.assertDiscount(dto.discount);
    const assertedAmount =
      dto.amount === undefined || dto.amount === null || dto.amount === ''
        ? null
        : vAmount(dto.amount, 'Amount', { required: true });
    let noteRows: NotificationRow[] = [];
    const result = await this.db.withTransaction(async (client) => {
      const invoice = await this.lockInvoice(client, dto.invoiceId);
      if (invoice.status === 'void') throw new ConflictException('This invoice is void and cannot accept payments');
      // Locked Amount: package/invoice amount + adjustment − paid,
      // exact decimal arithmetic on the locked row.
      const amount = dSub(
        dAdd(String(invoice.amount), String(invoice.adjustment ?? '0'), 2),
        String(invoice.paid_amount ?? '0'),
        2,
      );
      if (dIsNegative(amount, 2) || dIsZero(amount, 2)) {
        throw new ConflictException('This invoice is already fully paid and cannot accept another payment');
      }
      // Money is whole rupees (owner rule); a legacy paisa balance
      // must be corrected on the invoice, not silently rounded here.
      const wholeAmount = vAmount(amount, 'Amount', { positive: true, required: true });
      const lockedAmount = dSub(wholeAmount, '0', 0);
      if (assertedAmount !== null && !dIsZero(dSub(assertedAmount, lockedAmount, 2), 2)) {
        throw new BadRequestException(
          `Amount is locked to the invoice amount (${this.fmt(lockedAmount)}) and cannot be changed`,
        );
      }
      if (dIsNegative(dSub(lockedAmount, discount, 0), 0)) {
        throw new BadRequestException(
          `Discount cannot be more than the Amount (${this.fmt(lockedAmount)})`,
        );
      }
      const payable = dSub(lockedAmount, discount, 0);
      const branchSubs = await this.lockBranchSubs(client, invoice);
      const ins = await client.query(
        `INSERT INTO subscription_payments
           (invoice_id, company_id, amount, discount, method, reference, paid_on, status, submitted_by, reviewed_by, reviewed_at)
         VALUES ($1,$2,$3,$4,$5,$6,COALESCE($7::date, CURRENT_DATE),'verified',$8,$8,now())
         RETURNING *`,
        [invoice.id, invoice.company_id, payable, discount, dto.method, dto.reference ?? null, dto.paidOn ?? null, user.employeeId],
      );
      const payment = ins.rows[0];
      await this.audit.log(client, {
        ...this.ctx(user, invoice.company_id, 'subscription_payments'),
        entityId: payment.id,
        action: 'create',
        newValue:
          `Amount ${this.fmt(lockedAmount)} − Discount ${this.fmt(discount)} = Payable ${this.fmt(payable)} ` +
          `via ${dto.method} against invoice ${invoice.invoice_no} (recorded verified by SaaS admin)`,
      });
      const { invoice: settled, extended, newPeriodEnd } = await this.settle(client, user, payment, invoice, branchSubs);
      noteRows = await this.notify(
        client,
        invoice.company_id,
        branchSubs[0]?.branch_id ?? null,
        'payment_verified',
        `Payment verified — ${invoice.invoice_no}`,
        `${this.fmt(payable)} was recorded against invoice ${invoice.invoice_no}` +
          (dIsZero(discount, 0) ? '.' : ` (Amount ${this.fmt(lockedAmount)} − Discount ${this.fmt(discount)}).`) +
          (extended && newPeriodEnd ? ` Your subscription now runs until ${newPeriodEnd}.` : ''),
        payment.id,
      );
      return { payment, invoice: settled, extended, newPeriodEnd, amount: lockedAmount, discount, payable };
    });
    await this.notifications.emit(noteRows);
    return result;
  }

  /** Approve a company's pending payment. Never extends twice: only a
   *  'pending' payment can be approved, and settlement runs under row locks. */
  async approvePayment(user: AuthedUser, paymentId: string) {
    this.requirePlatform(user);
    let noteRows: NotificationRow[] = [];
    const result = await this.db.withTransaction(async (client) => {
      const payment = await this.lockPayment(client, paymentId);
      if (payment.status === 'verified') {
        throw new ConflictException('This payment is already verified — approving again would extend the subscription twice');
      }
      if (payment.status === 'rejected') {
        throw new ConflictException('This payment was rejected and cannot be approved');
      }
      const invoice = await this.lockInvoice(client, payment.invoice_id);
      if (invoice.status === 'void') throw new ConflictException('This invoice is void and cannot accept payments');
      const branchSubs = await this.lockBranchSubs(client, invoice);

      const upd = await client.query(
        `UPDATE subscription_payments
            SET status = 'verified', reviewed_by = $2, reviewed_at = now(), updated_at = now()
          WHERE id = $1
          RETURNING *`,
        [paymentId, user.employeeId],
      );
      const verified = upd.rows[0];
      await this.audit.log(client, {
        ...this.ctx(user, invoice.company_id, 'subscription_payments'),
        entityId: paymentId,
        action: 'approve',
        fieldName: 'status',
        oldValue: 'pending',
        newValue: 'verified',
      });

      const { invoice: settled, extended, newPeriodEnd } = await this.settle(client, user, verified, invoice, branchSubs);
      noteRows = await this.notify(
        client,
        invoice.company_id,
        branchSubs[0]?.branch_id ?? null,
        'payment_verified',
        `Payment verified — ${invoice.invoice_no}`,
        `Your payment of ${this.fmt(verified.amount)} against invoice ${invoice.invoice_no} has been verified.` +
          (extended && newPeriodEnd ? ` Your subscription now runs until ${newPeriodEnd}.` : ''),
        paymentId,
      );
      return { payment: verified, invoice: settled, extended, newPeriodEnd };
    });
    await this.notifications.emit(noteRows);
    return result;
  }

  /** Reject a pending payment: invoice and subscription stay untouched. */
  async rejectPayment(user: AuthedUser, paymentId: string, reason: string) {
    this.requirePlatform(user);
    const clean = this.assertReason(reason, 'reject');
    let noteRows: NotificationRow[] = [];
    const result = await this.db.withTransaction(async (client) => {
      const payment = await this.lockPayment(client, paymentId);
      if (payment.status !== 'pending') {
        throw new ConflictException(`Only a pending payment can be rejected (this one is ${payment.status})`);
      }
      const inv = await client.query('SELECT invoice_no, company_id FROM subscription_invoices WHERE id = $1', [payment.invoice_id]);
      const invoiceNo = inv.rows[0]?.invoice_no ?? '';
      const upd = await client.query(
        `UPDATE subscription_payments
            SET status = 'rejected', review_note = $2, reviewed_by = $3, reviewed_at = now(), updated_at = now()
          WHERE id = $1
          RETURNING *`,
        [paymentId, clean, user.employeeId],
      );
      await this.audit.log(client, {
        ...this.ctx(user, payment.company_id, 'subscription_payments'),
        entityId: paymentId,
        action: 'reject',
        fieldName: 'status',
        oldValue: 'pending',
        newValue: 'rejected',
        reason: clean,
      });
      noteRows = await this.notify(
        client,
        payment.company_id,
        null,
        'payment_rejected',
        `Payment rejected — ${invoiceNo}`,
        `Your payment of ${this.fmt(payment.amount)} against invoice ${invoiceNo} was rejected. Note from the operator: ${clean}`,
        paymentId,
      );
      return { payment: upd.rows[0] };
    });
    await this.notifications.emit(noteRows);
    return result;
  }

  /**
   * Reverse a verified payment by inserting a negative reversal row
   * (section 16.4: corrections are new rows, never edits). The invoice is
   * re-settled downward; if it drops out of 'paid' because of this positive
   * payment, the invoice's duration is subtracted from the branch period —
   * but only when that subtraction does not cut access retroactively into
   * the past; the audit entry records which outcome happened.
   */
  async reversePayment(user: AuthedUser, paymentId: string, reason: string) {
    this.requirePlatform(user);
    const clean = this.assertReason(reason, 'reverse');
    let noteRows: NotificationRow[] = [];
    const result = await this.db.withTransaction(async (client) => {
      const payment = await this.lockPayment(client, paymentId);
      if (payment.is_reversal) throw new ConflictException('A reversal row cannot itself be reversed');
      if (payment.status !== 'verified') {
        throw new ConflictException(`Only a verified payment can be reversed (this one is ${payment.status})`);
      }
      const existing = await client.query(
        'SELECT id FROM subscription_payments WHERE reverses_payment_id = $1 AND deleted_at IS NULL',
        [paymentId],
      );
      if (existing.rows[0]) throw new ConflictException('This payment has already been reversed');

      const invoice = await this.lockInvoice(client, payment.invoice_id);
      const branchSubs = await this.lockBranchSubs(client, invoice);
      const wasPaid = invoice.status === 'paid';

      // Exact decimal negation in SQL; the reversal is a new financial
      // event, so its paid_on is the day it is recorded.
      const ins = await client.query(
        `INSERT INTO subscription_payments
           (invoice_id, company_id, amount, discount, method, reference, paid_on, status,
            reverses_payment_id, is_reversal, submitted_by, reviewed_by, reviewed_at, review_note)
         SELECT invoice_id, company_id, -amount, -discount, method, reference, CURRENT_DATE, 'verified',
                id, true, $2, $2, now(), $3
           FROM subscription_payments WHERE id = $1
          RETURNING *`,
        [paymentId, user.employeeId, clean],
      );
      const reversal = ins.rows[0];
      await this.audit.log(client, {
        ...this.ctx(user, invoice.company_id, 'subscription_payments'),
        entityId: paymentId,
        action: 'reverse',
        newValue: `reversed by row ${reversal.id} (Payable ${this.fmt(reversal.amount)}, Discount ${this.fmt(reversal.discount ?? '0')})`,
        reason: clean,
      });
      await this.audit.log(client, {
        ...this.ctx(user, invoice.company_id, 'subscription_payments'),
        entityId: reversal.id,
        action: 'create',
        newValue: `Reversal of payment ${paymentId} against invoice ${invoice.invoice_no}`,
        reason: clean,
      });

      const upd = await client.query(
        `UPDATE subscription_invoices
            SET paid_amount = paid_amount + $2::numeric,
                status = CASE
                           WHEN status = 'void' THEN 'void'
                           WHEN paid_amount + $2::numeric >= amount + adjustment THEN 'paid'
                           WHEN paid_amount + $2::numeric > 0 THEN 'part_paid'
                           ELSE 'unpaid'
                         END,
                updated_at = now()
          WHERE id = $1
          RETURNING *`,
        [invoice.id, dAdd(String(reversal.amount ?? '0'), String(reversal.discount ?? '0'), 2)],
      );
      const settled = upd.rows[0];
      await this.audit.logDiff(
        client,
        { ...this.ctx(user, invoice.company_id, 'subscription_invoices'), entityId: invoice.id, documentNo: invoice.invoice_no },
        invoice,
        settled,
        ['paid_amount', 'status'],
      );

      const originalCredit = dAdd(String(payment.amount ?? '0'), String(payment.discount ?? '0'), 2);
      const droppedOutOfPaid =
        wasPaid && settled.status !== 'paid' && !dIsNegative(originalCredit, 2) && !dIsZero(originalCredit, 2);
      let periodRolledBack = false;
      let newPeriodEnd: string | null = null;
      if (droppedOutOfPaid) {
        for (const sub of branchSubs) {
          const rb = await client.query(
            `UPDATE branch_subscriptions
                SET current_period_end = current_period_end - make_interval(months => $2), updated_at = now()
              WHERE id = $1
                AND current_period_end - make_interval(months => $2) >= CURRENT_DATE
              RETURNING current_period_end::text AS new_end`,
            [sub.id, invoice.duration_months],
          );
          if (rb.rows[0]) {
            periodRolledBack = true;
            newPeriodEnd = rb.rows[0].new_end;
            await this.audit.log(client, {
              ...this.ctx(user, invoice.company_id, 'branch_subscriptions'),
              entityId: sub.id,
              action: 'reverse',
              newValue:
                `period end ${String(sub.current_period_end).slice(0, 10)} -> ${rb.rows[0].new_end} ` +
                `(payment on invoice ${invoice.invoice_no} reversed)`,
              reason: clean,
            });
          } else {
            await this.audit.log(client, {
              ...this.ctx(user, invoice.company_id, 'branch_subscriptions'),
              entityId: sub.id,
              action: 'reverse',
              newValue:
                `period NOT rolled back for invoice ${invoice.invoice_no}: subtracting ${invoice.duration_months} month(s) ` +
                `from ${String(sub.current_period_end).slice(0, 10)} would cut access retroactively into the past`,
              reason: clean,
            });
          }
        }
        if (periodRolledBack) {
          await client.query(
            `UPDATE company_subscriptions
                SET expires_on = (SELECT MAX(current_period_end) FROM branch_subscriptions
                                   WHERE company_subscription_id = $1 AND deleted_at IS NULL)
              WHERE id = $1
                AND EXISTS (SELECT 1 FROM branch_subscriptions
                             WHERE company_subscription_id = $1 AND deleted_at IS NULL)`,
            [invoice.company_subscription_id],
          );
        }
      }

      noteRows = await this.notify(
        client,
        invoice.company_id,
        branchSubs[0]?.branch_id ?? null,
        'payment_reversed',
        `Payment reversed — ${invoice.invoice_no}`,
        `A verified payment of ${this.fmt(payment.amount)} against invoice ${invoice.invoice_no} was reversed. Reason: ${clean}` +
          (droppedOutOfPaid
            ? periodRolledBack
              ? ' The subscription period was adjusted accordingly.'
              : ' The subscription period was left unchanged because rolling it back would cut into time already used.'
            : ''),
        reversal.id,
      );
      return { reversal, invoice: settled, periodRolledBack, newPeriodEnd };
    });
    await this.notifications.emit(noteRows);
    return result;
  }

  // ---------- company (tenant) ----------

  /** Own company's invoices with paid/outstanding and their payments. */
  async listCompanyInvoices(user: AuthedUser) {
    requireRight(user, MANAGE);
    return this.db.withTenant(user.companyId, async (client) => {
      const inv = await client.query(
        `SELECT i.id, i.company_id, i.company_subscription_id, i.branch_subscription_id,
                i.invoice_no, i.plan_name, i.duration_months, i.amount, i.adjustment,
                i.adjustment_reason, i.period_from::text AS period_from, i.period_to::text AS period_to,
                i.due_date::text AS due_date, i.status, i.paid_amount, i.created_at, i.updated_at,
                (i.amount + i.adjustment - i.paid_amount) AS outstanding,
                bs.branch_id, br.name AS branch_name, br.code AS branch_code
           FROM subscription_invoices i
           LEFT JOIN branch_subscriptions bs ON bs.id = i.branch_subscription_id
           LEFT JOIN branches br ON br.id = bs.branch_id
          WHERE i.company_id = $1 AND i.deleted_at IS NULL
          ORDER BY i.created_at DESC`,
        [user.companyId],
      );
      const pays = await client.query(
        `SELECT id, invoice_id, amount, discount, method, reference, paid_on::text AS paid_on, status,
                is_reversal, review_note, created_at
           FROM subscription_payments
          WHERE company_id = $1 AND deleted_at IS NULL
          ORDER BY created_at DESC`,
        [user.companyId],
      );
      const byInvoice = new Map<string, any[]>();
      for (const p of pays.rows) {
        const list = byInvoice.get(p.invoice_id) ?? [];
        list.push(p);
        byInvoice.set(p.invoice_id, list);
      }
      return inv.rows.map((row: any) => ({ ...row, payments: byInvoice.get(row.id) ?? [] }));
    });
  }

  /**
   * Company submits a payment against its own invoice -> 'pending' until
   * the SaaS admin verifies it. Evidence is uploaded separately through the
   * Attachments API against the returned payment id. This route is on the
   * SubscriptionGuard allowlist — it is the renewal path and stays open
   * while the company is blocked.
   */
  async submitCompanyPayment(user: AuthedUser, dto: PaymentInput) {
    requireRight(user, MANAGE);
    const amount = this.assertPayableAmount(dto.amount);
    let noteRows: NotificationRow[] = [];
    const payment = await this.db.withTenant(user.companyId, async (client) => {
      const inv = await client.query(
        'SELECT * FROM subscription_invoices WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL',
        [dto.invoiceId, user.companyId],
      );
      if (!inv.rows[0]) throw new NotFoundException('Invoice not found');
      const invoice = inv.rows[0];
      if (invoice.status === 'void') throw new BadRequestException('This invoice is void and cannot be paid');
      if (invoice.status === 'paid') throw new BadRequestException('This invoice is already fully paid');
      const ins = await client.query(
        `INSERT INTO subscription_payments
           (invoice_id, company_id, amount, method, reference, paid_on, status, submitted_by)
         VALUES ($1,$2,$3,$4,$5,COALESCE($6::date, CURRENT_DATE),'pending',$7)
         RETURNING *`,
        [invoice.id, user.companyId, amount, dto.method, dto.reference ?? null, dto.paidOn ?? null, user.employeeId],
      );
      const payment = ins.rows[0];
      await this.audit.log(client, {
        ...this.ctx(user, user.companyId, 'subscription_payments'),
        entityId: payment.id,
        action: 'create',
        newValue: `${this.fmt(amount)} via ${dto.method} against invoice ${invoice.invoice_no} (pending verification)`,
      });
      const company = await client.query('SELECT name FROM companies WHERE id = $1', [user.companyId]);
      noteRows = await this.notifications.notify(client, 'payment_submitted', {
        title: 'Payment submitted',
        body: `${this.fmt(amount)} · ${company.rows[0]?.name ?? ''} · invoice ${invoice.invoice_no}`,
        linkPath: '/admin/payments',
        companyId: user.companyId,
        entityTable: 'subscription_payments',
        entityId: payment.id,
      });
      return payment;
    });
    await this.notifications.emit(noteRows);
    return payment;
  }
}
