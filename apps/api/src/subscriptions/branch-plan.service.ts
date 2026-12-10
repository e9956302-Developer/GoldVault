import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PoolClient } from 'pg';
import { DbService } from '../db/db.service';
import { AuditService } from '../audit/audit.service';
import { AuthedUser } from '../auth/auth.types';
import { NotificationsService, NotificationRow } from '../notifications/notifications.service';
import { computeBranchPlanTerms, round2 } from './branch-plan-terms';
import { seedBranchSampleTemplates } from '../printing/sample-templates';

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
            periodStart: String(current.current_period_start).slice(0, 10),
            periodEnd: String(current.current_period_end).slice(0, 10),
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
   * New-branch auto-subscribe (SaaS Admin add branch): the branch
   * starts on the company default plan with its invoice raised;
   * operations are not blocked awaiting payment. Grandfathered company
   * (no default plan) -> null, branch created without a subscription,
   * exactly as before. Runs inside the caller's transaction.
   */
  async assignDefaultPlanForNewBranch(
    client: PoolClient,
    actor: AuthedUser,
    companyId: string,
    branchId: string,
  ): Promise<{ result: BranchPlanResult; noteRows: NotificationRow[] } | null> {
    const comp = await client.query('SELECT default_plan_id FROM companies WHERE id = $1', [companyId]);
    const planId = comp.rows[0]?.default_plan_id;
    if (!planId) return null;
    return this.assignBranchPlanTx(client, actor, branchId, planId, 'assign');
  }

  /**
   * SaaS Admin adds a branch to a company (owner ruling 11 Dec 2026:
   * Company Admins edit branch details only, they do not create
   * branches). Plan = explicit planId, else the company default plan;
   * grandfathered company with neither -> branch without subscription.
   * Invoice raised at the plan's full price via assignBranchPlanTx.
   */
  async createBranchForCompany(
    user: AuthedUser,
    companyId: string,
    dto: { name: string; code: string; planId?: string },
  ) {
    this.requirePlatform(user);
    const name = dto.name?.trim();
    const code = dto.code?.trim();
    if (!name) throw new BadRequestException('Branch name is required');
    if (!code) throw new BadRequestException('Branch code is required');
    let noteRows: NotificationRow[] = [];
    const result = await this.db.withTransaction(async (client) => {
      const comp = await client.query(
        'SELECT id, default_plan_id FROM companies WHERE id = $1 AND deleted_at IS NULL FOR UPDATE',
        [companyId],
      );
      if (!comp.rows[0]) throw new NotFoundException('Company not found');
      let res: any;
      try {
        res = await client.query(
          'INSERT INTO branches (company_id, name, code) VALUES ($1,$2,$3) RETURNING id',
          [companyId, name, code],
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
      const planId = dto.planId ?? comp.rows[0].default_plan_id;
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
      return { id: branchId, name, code, subscription };
    });
    await this.notifications.emit(noteRows);
    return result;
  }
}
