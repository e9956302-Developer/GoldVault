import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PoolClient } from 'pg';
import { DbService } from '../db/db.service';
import { AuditService } from '../audit/audit.service';
import { AuthedUser } from '../auth/auth.types';
import { NotificationsService, NotificationRow } from '../notifications/notifications.service';
import { computeBranchPlanTerms, round2 } from './branch-plan-terms';
import { deriveBranchStatus, isoDay, BranchSubRow } from './subscription-status';
import { seedBranchSampleTemplates } from '../printing/sample-templates';
import { contactUpdates } from '../common/contact-fields';

export interface BranchPlanResult {
  branchId: string;
  branchSubscription: Record<string, unknown>;
  invoice: { id: string; invoiceNo: string; amount: number; adjustment: number; total: number } | null;
  price: number;
  credit: number;
  total: number;
  periodStart: string;
  periodEnd: string;
}

/**
 * Per-branch packages, Batch 1 (owner plan 10 Dec 2026; alignments
 * 11 Dec 2026): the ONE assign/change/renew path for a branch's package.
 * Every branch is billed at its plan's FULL price (no additional-branch
 * price field); there is no branch cap anywhere. Used by the SaaS Admin
 * endpoints, assign-to-all-branches, and new-branch auto-subscribe
 * (company default plan). Snapshot + invoice + union sync + audit +
 * notifications happen in the caller's transaction.
 *
 * company_subscriptions stays the legacy commercial header: the latest
 * row is reused as the invoice/branch FK parent (created when the
 * company has none, e.g. first assign to a grandfathered company) and
 * its expires_on only ever moves forward. Per-branch truth lives in
 * branch_subscriptions + its snapshot.
 */
@Injectable()
export class BranchPlanService {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  private requirePlatform(user: AuthedUser) {
    if (!user.isPlatform) throw new ForbiddenException('SaaS Admin only');
  }

  private today(): string {
    return new Date().toISOString().slice(0, 10);
  }

  private async loadBranch(client: PoolClient, branchId: string) {
    const res = await client.query(
      `SELECT b.id, b.company_id, b.name, b.code, c.name AS company_name
         FROM branches b JOIN companies c ON c.id = b.company_id
        WHERE b.id = $1 AND b.deleted_at IS NULL AND c.deleted_at IS NULL
        FOR UPDATE OF b`,
      [branchId],
    );
    if (!res.rows[0]) throw new NotFoundException('Branch not found');
    return res.rows[0];
  }

  private async loadPlan(client: PoolClient, planId: string) {
    const res = await client.query(
      `SELECT id, name, duration_months, price, branch_limit, employee_limit, counter_limit,
              trial_days, grace_days, feature_flags, is_active
         FROM subscription_plans WHERE id = $1 AND deleted_at IS NULL`,
      [planId],
    );
    const plan = res.rows[0];
    if (!plan) throw new NotFoundException('Plan not found');
    if (!plan.is_active) throw new BadRequestException('Plan is not active');
    const pm = await client.query('SELECT module_key FROM plan_modules WHERE plan_id = $1 ORDER BY module_key', [plan.id]);
    const pp = await client.query('SELECT page_key FROM plan_pages WHERE plan_id = $1 ORDER BY page_key', [plan.id]);
    return {
      ...plan,
      moduleKeys: pm.rows.map((r: any) => r.module_key as string),
      pageKeys: pp.rows.map((r: any) => r.page_key as string),
    };
  }

  private async loadCurrent(client: PoolClient, branchId: string) {
    const res = await client.query(
      `SELECT * FROM branch_subscriptions WHERE branch_id = $1 AND deleted_at IS NULL FOR UPDATE`,
      [branchId],
    );
    const ever = await client.query('SELECT 1 FROM branch_subscriptions WHERE branch_id = $1 LIMIT 1', [branchId]);
    return { current: res.rows[0] ?? null, everHad: ever.rows.length > 0 };
  }

  /** Canonical snapshot shape — identical keys to createCompany's. */
  private snapshotFor(plan: any) {
    return {
      plan_id: plan.id, plan_name: plan.name, duration_months: plan.duration_months,
      price: String(plan.price), branch_limit: plan.branch_limit,
      employee_limit: plan.employee_limit, counter_limit: plan.counter_limit ?? null,
      trial_days: plan.trial_days, grace_days: plan.grace_days,
      modules: plan.moduleKeys, pages: plan.pageKeys, feature_flags: plan.feature_flags ?? {},
    };
  }

  private termsFor(mode: 'assign' | 'renew', plan: any, current: any, everHad: boolean) {
    return computeBranchPlanTerms({
      mode,
      today: this.today(),
      plan: { price: Number(plan.price), durationMonths: plan.duration_months, trialDays: plan.trial_days },
      current: current
        ? {
            status: current.status,
            periodStart: isoDay(current.current_period_start),
            periodEnd: isoDay(current.current_period_end),
            price: Number(current.snapshot?.price ?? 0),
          }
        : null,
      everHadSubscription: everHad,
    });
  }

  /** company_modules/company_pages := union of live branch snapshots
   *  (owner/company-admin view; branch staff resolve from their own
   *  branch snapshot). Pages resync only when every live snapshot
   *  carries a pages list — a pre-0038 snapshot must not shrink the
   *  union (same rule as migration 0040). */
  async syncCompanyUnion(client: PoolClient, companyId: string) {
    // A legacy snapshot without a module/page list must not shrink the
    // union: that half of the sync is skipped until every live snapshot
    // carries the list (migration 0040 applies the same rule).
    const moduleLess = await client.query(
      `SELECT 1 FROM branch_subscriptions
        WHERE company_id = $1 AND deleted_at IS NULL
          AND jsonb_typeof(snapshot->'modules') IS DISTINCT FROM 'array' LIMIT 1`,
      [companyId],
    );
    if (moduleLess.rows.length === 0) {
      await client.query('DELETE FROM company_modules WHERE company_id = $1', [companyId]);
      await client.query(
        `INSERT INTO company_modules (company_id, module_key)
         SELECT DISTINCT bs.company_id, m.module_key
           FROM branch_subscriptions bs
           CROSS JOIN LATERAL jsonb_array_elements_text(bs.snapshot->'modules') AS m(module_key)
           JOIN module_registry r ON r.module_key = m.module_key
          WHERE bs.company_id = $1 AND bs.deleted_at IS NULL
         ON CONFLICT DO NOTHING`,
        [companyId],
      );
    }
    const pageLess = await client.query(
      `SELECT 1 FROM branch_subscriptions
        WHERE company_id = $1 AND deleted_at IS NULL
          AND jsonb_typeof(snapshot->'pages') IS DISTINCT FROM 'array' LIMIT 1`,
      [companyId],
    );
    if (pageLess.rows.length === 0) {
      await client.query('DELETE FROM company_pages WHERE company_id = $1', [companyId]);
      await client.query(
        `INSERT INTO company_pages (company_id, page_key)
         SELECT DISTINCT bs.company_id, pg.page_key
           FROM branch_subscriptions bs
           CROSS JOIN LATERAL jsonb_array_elements_text(bs.snapshot->'pages') AS pg(page_key)
          WHERE bs.company_id = $1 AND bs.deleted_at IS NULL
         ON CONFLICT DO NOTHING`,
        [companyId],
      );
    }
  }

  /**
   * Core assign/change/renew inside the caller's transaction. Returns the
   * result plus notification rows to emit AFTER commit.
   */
  async assignBranchPlanTx(
    client: PoolClient,
    actor: AuthedUser,
    branchId: string,
    planId: string,
    mode: 'assign' | 'renew' = 'assign',
  ): Promise<{ result: BranchPlanResult; noteRows: NotificationRow[] }> {
    const branch = await this.loadBranch(client, branchId);
    const { current, everHad } = await this.loadCurrent(client, branchId);
    if (mode === 'renew') {
      if (!current) {
        throw new BadRequestException('This branch has no subscription to renew — assign a plan first.');
      }
      if (current.status === 'cancelled') {
        throw new BadRequestException('This branch subscription is cancelled — assign a plan to restart it.');
      }
    }
    const plan = await this.loadPlan(client, planId);
    const terms = this.termsFor(mode, plan, current, everHad);
    const snapshot = this.snapshotFor(plan);
    const oldPlanName: string | null = current?.snapshot?.plan_name ?? null;

    // Legacy commercial header: reuse latest, create for grandfathered.
    const csRes = await client.query(
      'SELECT id FROM company_subscriptions WHERE company_id = $1 ORDER BY created_at DESC LIMIT 1',
      [branch.company_id],
    );
    let companySubscriptionId: string;
    if (csRes.rows[0]) {
      companySubscriptionId = csRes.rows[0].id;
      await client.query(
        'UPDATE company_subscriptions SET expires_on = GREATEST(expires_on, $2::date) WHERE id = $1',
        [companySubscriptionId, terms.periodEnd],
      );
    } else {
      const cs = await client.query(
        `INSERT INTO company_subscriptions (company_id, plan_id, snapshot, starts_on, expires_on, status, trial_days, grace_days)
         VALUES ($1,$2,$3,$4,$5,'active',$6,$7) RETURNING id`,
        [branch.company_id, plan.id, JSON.stringify(snapshot), terms.periodStart, terms.periodEnd, plan.trial_days, plan.grace_days],
      );
      companySubscriptionId = cs.rows[0].id;
    }

    const startsOn = current ? String(current.starts_on).slice(0, 10) : terms.periodStart;
    let branchSubscription: Record<string, unknown>;
    if (current) {
      const upd = await client.query(
        `UPDATE branch_subscriptions
            SET company_subscription_id = $2, plan_id = $3, snapshot = $4, status = $5,
                starts_on = $6, trial_ends_on = $7, current_period_start = $8,
                current_period_end = $9, grace_ends_on = NULL, updated_at = now()
          WHERE id = $1 RETURNING *`,
        [current.id, companySubscriptionId, plan.id, JSON.stringify(snapshot), terms.status,
         startsOn, terms.trialEndsOn, terms.periodStart, terms.periodEnd],
      );
      branchSubscription = upd.rows[0];
    } else {
      const ins = await client.query(
        `INSERT INTO branch_subscriptions
           (company_id, branch_id, company_subscription_id, plan_id, snapshot, status,
            starts_on, trial_ends_on, current_period_start, current_period_end)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
        [branch.company_id, branchId, companySubscriptionId, plan.id, JSON.stringify(snapshot),
         terms.status, startsOn, terms.trialEndsOn, terms.periodStart, terms.periodEnd],
      );
      branchSubscription = ins.rows[0];
    }

    // Invoice per branch at the plan's full price; pro-rata credit rides
    // the adjustment column (outstanding = amount + adjustment - paid),
    // capped so the total never goes below Rs 0 (excess credit lapses).
    let invoice: BranchPlanResult['invoice'] = null;
    const noteRows: NotificationRow[] = [];
    if (terms.price > 0) {
      const year = Number(terms.periodStart.slice(0, 4));
      const counter = await client.query(
        `INSERT INTO platform_counters (counter_key, next_value) VALUES ($1, 1)
         ON CONFLICT (counter_key) DO UPDATE SET next_value = platform_counters.next_value + 1
         RETURNING next_value`,
        [`invoice:${year}`],
      );
      const invoiceNo = `INV-${year}-${String(counter.rows[0].next_value).padStart(6, '0')}`;
      const adjustment = terms.credit > 0 ? -Math.min(terms.credit, terms.price) : 0;
      const inv = await client.query(
        `INSERT INTO subscription_invoices
           (company_id, company_subscription_id, branch_subscription_id, invoice_no, plan_name,
            duration_months, amount, adjustment, adjustment_reason, period_from, period_to, due_date, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
        [branch.company_id, companySubscriptionId, branchSubscription.id, invoiceNo, plan.name,
         plan.duration_months, terms.price, adjustment,
         terms.credit > 0
           ? `Pro-rata credit for ${terms.unusedDays} unused day(s) on ${oldPlanName ?? 'previous plan'}`
           : null,
         terms.periodStart, terms.periodEnd, terms.trialEndsOn ?? terms.periodStart,
         terms.total === 0 ? 'paid' : 'unpaid'],
      );
      invoice = {
        id: inv.rows[0].id, invoiceNo, amount: terms.price,
        adjustment: round2(adjustment), total: terms.total,
      };
      noteRows.push(...await this.notifications.notify(client, 'subscription_invoice_issued', {
        title: 'Invoice issued',
        body: `${branch.name} · Rs ${terms.total.toLocaleString('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} · invoice ${invoiceNo} · due ${terms.trialEndsOn ?? terms.periodStart}`,
        companyId: branch.company_id,
        branchId,
        entityTable: 'subscription_invoices',
        entityId: inv.rows[0].id,
        excludeEmployeeId: actor.employeeId,
      }));
    }

    await this.syncCompanyUnion(client, branch.company_id);

    const action = mode === 'renew' ? 'renew_plan' : current ? 'change_plan' : 'assign_plan';
    await this.audit.log(client, {
      companyId: branch.company_id, branchId, employeeId: actor.employeeId,
      sessionId: actor.sessionId, deviceId: actor.deviceId,
      entityTable: 'branch_subscriptions', entityId: branchSubscription.id as string,
      action,
      oldValue: oldPlanName,
      newValue:
        `${plan.name} · Rs ${terms.price}` +
        (terms.credit > 0 ? ` · pro-rata credit Rs ${terms.credit} (${terms.unusedDays} unused day(s))` : '') +
        ` · total Rs ${terms.total} · period ${terms.periodStart} to ${terms.periodEnd}` +
        (invoice ? ` · invoice ${invoice.invoiceNo}` : ' · no invoice (free plan)'),
    });

    noteRows.push(...await this.notifications.notify(client, 'company_plan_changed', {
      title: mode === 'renew' ? 'Branch plan renewed' : current ? 'Branch plan changed' : 'Branch plan assigned',
      body: `${branch.company_name} · ${branch.name}: ${oldPlanName ? `${oldPlanName} → ` : ''}${plan.name} · Rs ${terms.total}${invoice ? ` · invoice ${invoice.invoiceNo}` : ''}`,
      companyId: branch.company_id,
      branchId,
      entityTable: 'branch_subscriptions',
      entityId: branchSubscription.id as string,
      excludeEmployeeId: actor.employeeId,
    }));

    return {
      result: {
        branchId, branchSubscription, invoice,
        price: terms.price, credit: terms.credit, total: terms.total,
        periodStart: terms.periodStart, periodEnd: terms.periodEnd,
      },
      noteRows,
    };
  }

  /** SaaS Admin: assign or change one branch's plan (immediate effect). */
  async assignBranchPlan(user: AuthedUser, branchId: string, planId: string) {
    this.requirePlatform(user);
    if (!planId) throw new BadRequestException('planId is required');
    const { result, noteRows } = await this.db.withTransaction((client) =>
      this.assignBranchPlanTx(client, user, branchId, planId, 'assign'));
    await this.notifications.emit(noteRows);
    return result;
  }

  /** SaaS Admin: renew one branch (same plan when planId omitted). */
  async renewBranch(user: AuthedUser, branchId: string, planId?: string) {
    this.requirePlatform(user);
    const { result, noteRows } = await this.db.withTransaction(async (client) => {
      let effectivePlanId = planId;
      if (!effectivePlanId) {
        const { current } = await this.loadCurrent(client, branchId);
        if (!current) {
          throw new BadRequestException('This branch has no subscription to renew — assign a plan first.');
        }
        if (!current.plan_id) {
          throw new BadRequestException('This branch subscription has no plan recorded — choose a plan to renew onto.');
        }
        effectivePlanId = current.plan_id;
      }
      return this.assignBranchPlanTx(client, user, branchId, effectivePlanId as string, 'renew');
    });
    await this.notifications.emit(noteRows);
    return result;
  }

  /**
   * SaaS Admin bulk/default action: assign one plan to every live branch
   * of the company (per-branch invoices) and record it as the company
   * default for future branches. ONE transaction — all branches or none.
   */
  async assignPlanAll(user: AuthedUser, companyId: string, planId: string) {
    this.requirePlatform(user);
    if (!planId) throw new BadRequestException('planId is required');
    const { results, noteRows } = await this.db.withTransaction(async (client) => {
      const comp = await client.query(
        'SELECT id FROM companies WHERE id = $1 AND deleted_at IS NULL', [companyId]);
      if (!comp.rows[0]) throw new NotFoundException('Company not found');
      const branches = await client.query(
        'SELECT id FROM branches WHERE company_id = $1 AND deleted_at IS NULL ORDER BY code', [companyId]);
      if (branches.rows.length === 0) throw new BadRequestException('This company has no branches');
      const all: BranchPlanResult[] = [];
      const notes: NotificationRow[] = [];
      for (const b of branches.rows) {
        const { result, noteRows: rows } = await this.assignBranchPlanTx(client, user, b.id, planId, 'assign');
        all.push(result);
        notes.push(...rows);
      }
      await client.query('UPDATE companies SET default_plan_id = $2 WHERE id = $1', [companyId, planId]);
      await this.audit.log(client, {
        companyId, employeeId: user.employeeId, sessionId: user.sessionId, deviceId: user.deviceId,
        entityTable: 'companies', entityId: companyId, action: 'assign_plan_all',
        newValue: `plan ${planId} assigned to ${all.length} branch(es); set as company default`,
      });
      return { results: all, noteRows: notes };
    });
    await this.notifications.emit(noteRows);
    return {
      companyId, planId, branches: results,
      totalPrice: round2(results.reduce((s, r) => s + r.price, 0)),
      totalCredit: round2(results.reduce((s, r) => s + r.credit, 0)),
      totalDue: round2(results.reduce((s, r) => s + r.total, 0)),
    };
  }

  /** Price/credit preview for the Batch 2 UI — no writes. */
  async planPreview(user: AuthedUser, branchId: string, planId: string, mode: 'assign' | 'renew' = 'assign') {
    this.requirePlatform(user);
    if (!planId) throw new BadRequestException('planId is required');
    return this.db.withTransaction(async (client) => {
      const branch = await this.loadBranch(client, branchId);
      const { current, everHad } = await this.loadCurrent(client, branchId);
      const plan = await this.loadPlan(client, planId);
      const terms = this.termsFor(mode, plan, current, everHad);
      return {
        branchId, branchName: branch.name, planId: plan.id, planName: plan.name, mode,
        currentPlanName: current?.snapshot?.plan_name ?? null,
        price: terms.price, credit: terms.credit, total: terms.total,
        periodStart: terms.periodStart, periodEnd: terms.periodEnd,
        trialEndsOn: terms.trialEndsOn,
      };
    });
  }

  /**
   * The package a new branch starts on when none is chosen (owner
   * 11 Dec 2026): the FIRST branch's current package (earliest created
   * non-deleted branch's subscription plan), falling back to the
   * company default plan, else none (grandfathered).
   */
  private async defaultPlanForNewBranch(client: PoolClient, companyId: string): Promise<string | null> {
    const first = await client.query(
      `SELECT bs.plan_id
         FROM branches b
         LEFT JOIN branch_subscriptions bs ON bs.branch_id = b.id AND bs.deleted_at IS NULL
        WHERE b.company_id = $1 AND b.deleted_at IS NULL
        ORDER BY b.created_at, b.id
        LIMIT 1`,
      [companyId],
    );
    if (first.rows[0]?.plan_id) return first.rows[0].plan_id;
    const comp = await client.query('SELECT default_plan_id FROM companies WHERE id = $1', [companyId]);
    return comp.rows[0]?.default_plan_id ?? null;
  }

  /**
   * New-branch auto-subscribe (SaaS Admin add branch): the branch
   * starts on the first branch's package (else the company default
   * plan) with its invoice raised; operations are not blocked awaiting
   * payment. Grandfathered company (neither) -> null, branch created
   * without a subscription. Runs inside the caller's transaction.
   */
  async assignDefaultPlanForNewBranch(
    client: PoolClient,
    actor: AuthedUser,
    companyId: string,
    branchId: string,
  ): Promise<{ result: BranchPlanResult; noteRows: NotificationRow[] } | null> {
    const planId = await this.defaultPlanForNewBranch(client, companyId);
    if (!planId) return null;
    return this.assignBranchPlanTx(client, actor, branchId, planId, 'assign');
  }

  /**
   * SaaS Admin adds a branch to a company (owner ruling 11 Dec 2026:
   * Company Admins edit branch details only, they do not create
   * branches). Plan = explicit planId, else the first branch's current
   * package, else the company default plan; grandfathered company with
   * none of those -> branch without subscription.
   * Invoice raised at the plan's full price via assignBranchPlanTx.
   */
  async createBranchForCompany(
    user: AuthedUser,
    companyId: string,
    dto: { name: string; code: string; planId?: string; address?: string | null; phone?: string | null; email?: string | null },
  ) {
    this.requirePlatform(user);
    const name = dto.name?.trim();
    const code = dto.code?.trim();
    if (!name) throw new BadRequestException('Branch name is required');
    if (!code) throw new BadRequestException('Branch code is required');
    const contacts = contactUpdates(dto, ['address', 'phone', 'email']);
    let noteRows: NotificationRow[] = [];
    const result = await this.db.withTransaction(async (client) => {
      const comp = await client.query(
        'SELECT id, default_plan_id FROM companies WHERE id = $1 AND deleted_at IS NULL FOR UPDATE',
        [companyId],
      );
      if (!comp.rows[0]) throw new NotFoundException('Company not found');
      const planId = dto.planId ?? (await this.defaultPlanForNewBranch(client, companyId));
      let res: any;
      try {
        res = await client.query(
          'INSERT INTO branches (company_id, name, code, address, phone, email) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id',
          [companyId, name, code, contacts.address ?? null, contacts.phone ?? null, contacts.email ?? null],
        );
      } catch (err: any) {
        if (err?.code === '23505') throw new ConflictException(`A branch with code "${code}" already exists in this company`);
        throw err;
      }
      const branchId = res.rows[0].id;
      const seeded = await seedBranchSampleTemplates(client, companyId, branchId);
      const ctx = {
        companyId, employeeId: user.employeeId, sessionId: user.sessionId,
        deviceId: user.deviceId, branchId,
      };
      if (seeded > 0) {
        await this.audit.log(client, { ...ctx, entityTable: 'print_templates', entityId: branchId, action: 'create', newValue: 'Sample print templates seeded by system' });
      }
      await this.audit.log(client, { ...ctx, entityTable: 'branches', entityId: branchId, action: 'create', newValue: name });
      let subscription = null;
      if (planId) {
        const assigned = await this.assignBranchPlanTx(client, user, branchId, planId, 'assign');
        noteRows = assigned.noteRows;
        subscription = {
          planName: (assigned.result.branchSubscription.snapshot as any)?.plan_name ?? null,
          invoiceNo: assigned.result.invoice?.invoiceNo ?? null,
          total: assigned.result.total,
          periodEnd: assigned.result.periodEnd,
        };
      }
      return {
        id: branchId, name, code,
        address: contacts.address ?? null, phone: contacts.phone ?? null, email: contacts.email ?? null,
        subscription,
      };
    });
    await this.notifications.emit(noteRows);
    return result;
  }

  // ================= SaaS Admin Branches page (Batch 1, plan 11 Dec 2026) =================

  /** Platform-wide branch register for the Branches page. */
  async listAdminBranches(user: AuthedUser, opts: { companyId?: string; deleted?: boolean } = {}) {
    this.requirePlatform(user);
    const companyId = opts.companyId?.trim() || null;
    if (companyId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(companyId)) {
      throw new BadRequestException('companyId is not a valid company id');
    }
    const rows = await this.db.platformQuery(
      `SELECT b.id, b.name, b.code, b.address, b.phone, b.email, b.is_active, b.is_opened, b.created_at,
              b.deleted_at, b.deleted_by, b.delete_reason,
              c.id AS company_id, c.name AS company_name, c.default_plan_id AS company_default_plan_id,
              (b.id = (SELECT fb.id FROM branches fb
                        WHERE fb.company_id = b.company_id AND fb.deleted_at IS NULL
                        ORDER BY fb.created_at, fb.id LIMIT 1)) AS is_first_branch,
              (SELECT COUNT(*)::int FROM cash_counters cc
                WHERE cc.branch_id = b.id AND cc.deleted_at IS NULL) AS counter_count,
              (SELECT COUNT(*)::int FROM employee_branches eb
                 JOIN employees e ON e.id = eb.employee_id AND e.deleted_at IS NULL
                WHERE eb.branch_id = b.id) AS staff_count,
              bs.id AS subscription_id, bs.plan_id, bs.status AS subscription_status,
              bs.snapshot AS subscription_snapshot,
              bs.trial_ends_on::text AS trial_ends_on,
              bs.current_period_start::text AS current_period_start,
              bs.current_period_end::text AS current_period_end,
              bs.grace_ends_on::text AS grace_ends_on,
              COALESCE(bs.snapshot->>'plan_name', p.name) AS plan_name,
              gr.rate AS gold_rate, gr.effective_at AS gold_rate_set_at
         FROM branches b
         JOIN companies c ON c.id = b.company_id AND c.deleted_at IS NULL
         LEFT JOIN branch_subscriptions bs ON bs.branch_id = b.id AND bs.deleted_at IS NULL
         LEFT JOIN subscription_plans p ON p.id = bs.plan_id
         LEFT JOIN LATERAL (
           SELECT rate, effective_at FROM branch_gold_rates
            WHERE branch_id = b.id AND effective_at <= now()
            ORDER BY effective_at DESC, created_at DESC LIMIT 1
         ) gr ON true
        WHERE (CASE WHEN $2 THEN b.deleted_at IS NOT NULL ELSE b.deleted_at IS NULL END)
          AND ($1::uuid IS NULL OR b.company_id = $1)
        ORDER BY c.name, b.created_at, b.id`,
      [companyId, !!opts.deleted],
    );
    const today = this.today();
    return rows.map((r: any) => ({
      id: r.id, name: r.name, code: r.code,
      address: r.address ?? null, phone: r.phone ?? null, email: r.email ?? null,
      isActive: r.is_active, isOpened: r.is_opened, createdAt: r.created_at,
      deletedAt: r.deleted_at, deletedBy: r.deleted_by, deleteReason: r.delete_reason,
      companyId: r.company_id, companyName: r.company_name,
      companyDefaultPlanId: r.company_default_plan_id,
      isFirstBranch: !!r.is_first_branch,
      counterCount: r.counter_count, staffCount: r.staff_count,
      goldRate: r.gold_rate === null ? null : Number(r.gold_rate),
      goldRateSetAt: r.gold_rate_set_at,
      subscription: r.subscription_id
        ? {
            id: r.subscription_id,
            planId: r.plan_id,
            planName: r.plan_name,
            price: r.subscription_snapshot?.price != null ? Number(r.subscription_snapshot.price) : null,
            durationMonths: r.subscription_snapshot?.duration_months ?? null,
            status: deriveBranchStatus(
              {
                status: r.subscription_status, trial_ends_on: r.trial_ends_on,
                current_period_end: r.current_period_end, grace_ends_on: r.grace_ends_on,
                snapshot: r.subscription_snapshot,
              } as BranchSubRow,
              today,
            ),
            periodStart: r.current_period_start,
            periodEnd: r.current_period_end,
            trialEndsOn: r.trial_ends_on,
            graceEndsOn: r.grace_ends_on,
          }
        : null,
    }));
  }

  private async loadAdminBranch(client: PoolClient, branchId: string, deleted: boolean) {
    const res = await client.query(
      `SELECT b.*, c.name AS company_name
         FROM branches b JOIN companies c ON c.id = b.company_id AND c.deleted_at IS NULL
        WHERE b.id = $1 AND (CASE WHEN $2 THEN b.deleted_at IS NOT NULL ELSE b.deleted_at IS NULL END)
        FOR UPDATE OF b`,
      [branchId, deleted],
    );
    if (!res.rows[0]) throw new NotFoundException(deleted ? 'Deleted branch not found' : 'Branch not found');
    return res.rows[0];
  }

  /** SaaS Admin edits branch details (name/code/active). Plan changes
   *  stay their own money action (assign-plan), never part of edit. */
  async updateAdminBranch(
    user: AuthedUser,
    branchId: string,
    dto: { name?: string; code?: string; isActive?: boolean; address?: string | null; phone?: string | null; email?: string | null },
  ) {
    this.requirePlatform(user);
    const updates: Record<string, unknown> = { ...contactUpdates(dto, ['address', 'phone', 'email']) };
    if (dto.name !== undefined) {
      if (!dto.name.trim()) throw new BadRequestException('Branch name is required');
      updates.name = dto.name.trim();
    }
    if (dto.code !== undefined) {
      if (!dto.code.trim()) throw new BadRequestException('Branch code is required');
      updates.code = dto.code.trim();
    }
    if (dto.isActive !== undefined) updates.is_active = !!dto.isActive;
    return this.db.withTransaction(async (client) => {
      const before = await this.loadAdminBranch(client, branchId, false);
      const fields = Object.keys(updates);
      if (fields.length === 0) {
        return {
          id: before.id, companyId: before.company_id, name: before.name, code: before.code,
          address: before.address ?? null, phone: before.phone ?? null, email: before.email ?? null,
          isActive: before.is_active, isOpened: before.is_opened, changed: [] as string[],
        };
      }
      const sets = fields.map((f, i) => `${f} = $${i + 2}`).join(', ');
      try {
        await client.query(`UPDATE branches SET ${sets} WHERE id = $1`, [branchId, ...fields.map((f) => updates[f])]);
      } catch (err: any) {
        if (err?.code === '23505') {
          throw new ConflictException(`A branch with code "${updates.code}" already exists in this company`);
        }
        throw err;
      }
      const after = await this.loadAdminBranch(client, branchId, false);
      await this.audit.logDiff(
        client,
        {
          companyId: before.company_id, branchId, employeeId: user.employeeId,
          sessionId: user.sessionId, deviceId: user.deviceId,
          entityTable: 'branches', entityId: branchId,
        },
        before, after, fields,
      );
      return {
        id: after.id, companyId: after.company_id, name: after.name, code: after.code,
        address: after.address ?? null, phone: after.phone ?? null, email: after.email ?? null,
        isActive: after.is_active, isOpened: after.is_opened, changed: fields,
      };
    });
  }

  /**
   * SaaS Admin soft-deletes a branch (plan section 2.4): mandatory
   * reason, audit-logged, restorable; the branch subscription is
   * suspended (period and invoices kept; a cancelled subscription
   * stays cancelled). Guard rails: never the company's last remaining
   * branch, never with an open counter session.
   */
  async deleteAdminBranch(user: AuthedUser, branchId: string, reason: string) {
    this.requirePlatform(user);
    if (!reason?.trim()) throw new BadRequestException('A reason is required to delete a branch');
    let noteRows: NotificationRow[] = [];
    const result = await this.db.withTransaction(async (client) => {
      const branch = await this.loadAdminBranch(client, branchId, false);
      const others = await client.query(
        'SELECT COUNT(*)::int AS n FROM branches WHERE company_id = $1 AND deleted_at IS NULL AND id <> $2',
        [branch.company_id, branchId],
      );
      if (others.rows[0].n === 0) {
        throw new BadRequestException(
          `This is ${branch.company_name}'s only branch — a company must keep at least one branch. Suspend the company instead.`,
        );
      }
      const open = await client.query(
        'SELECT COUNT(*)::int AS n FROM counter_sessions WHERE branch_id = $1 AND closed_at IS NULL',
        [branchId],
      );
      if (open.rows[0].n > 0) {
        throw new BadRequestException(
          `This branch has ${open.rows[0].n} open counter session(s) — close or verify the counter session before deleting the branch.`,
        );
      }
      const sub = await client.query(
        'SELECT id, status FROM branch_subscriptions WHERE branch_id = $1 AND deleted_at IS NULL FOR UPDATE',
        [branchId],
      );
      let subscriptionStatus: string | null = sub.rows[0]?.status ?? null;
      if (sub.rows[0] && subscriptionStatus !== 'cancelled' && subscriptionStatus !== 'suspended') {
        await client.query(
          "UPDATE branch_subscriptions SET status = 'suspended', updated_at = now() WHERE id = $1",
          [sub.rows[0].id],
        );
        await this.audit.log(client, {
          companyId: branch.company_id, branchId, employeeId: user.employeeId,
          sessionId: user.sessionId, deviceId: user.deviceId,
          entityTable: 'branch_subscriptions', entityId: sub.rows[0].id,
          action: 'suspend',
          newValue: `status ${subscriptionStatus} -> suspended; branch deleted: ${reason.trim()}`,
          reason: reason.trim(),
        });
        subscriptionStatus = 'suspended';
      }
      await client.query(
        'UPDATE branches SET deleted_at = now(), deleted_by = $2, delete_reason = $3 WHERE id = $1',
        [branchId, user.employeeId, reason.trim()],
      );
      await this.audit.log(client, {
        companyId: branch.company_id, branchId, employeeId: user.employeeId,
        sessionId: user.sessionId, deviceId: user.deviceId,
        entityTable: 'branches', entityId: branchId, action: 'delete',
        oldValue: `${branch.name} (${branch.code})`,
        newValue: `branch deleted${subscriptionStatus ? `; subscription ${subscriptionStatus}` : ''}`,
        reason: reason.trim(),
      });
      noteRows = await this.notifications.notify(client, 'branch_deleted', {
        title: 'Branch deleted',
        body: `${branch.company_name} · ${branch.name} (${branch.code}) was deleted by the SaaS Admin. Reason: ${reason.trim()}`,
        companyId: branch.company_id,
        branchId,
        entityTable: 'branches',
        entityId: branchId,
        excludeEmployeeId: user.employeeId,
      });
      return { id: branchId, deleted: true, subscriptionStatus };
    });
    await this.notifications.emit(noteRows);
    return result;
  }

  /** Restore a deleted branch. The subscription stays suspended —
   *  billing never restarts silently; SaaS Admin reactivates. */
  async restoreAdminBranch(user: AuthedUser, branchId: string) {
    this.requirePlatform(user);
    return this.db.withTransaction(async (client) => {
      const branch = await this.loadAdminBranch(client, branchId, true);
      await client.query(
        'UPDATE branches SET deleted_at = NULL, deleted_by = NULL, delete_reason = NULL WHERE id = $1',
        [branchId],
      );
      const sub = await client.query(
        'SELECT status FROM branch_subscriptions WHERE branch_id = $1 AND deleted_at IS NULL',
        [branchId],
      );
      await this.audit.log(client, {
        companyId: branch.company_id, branchId, employeeId: user.employeeId,
        sessionId: user.sessionId, deviceId: user.deviceId,
        entityTable: 'branches', entityId: branchId, action: 'restore',
        oldValue: `deleted: ${branch.delete_reason ?? ''}`,
        newValue: `${branch.name} (${branch.code}) restored; subscription ${sub.rows[0]?.status ?? 'none'}`,
      });
      return { id: branchId, restored: true, subscriptionStatus: sub.rows[0]?.status ?? null };
    });
  }
}
