import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { randomBytes } from 'crypto';
import * as bcrypt from 'bcryptjs';
import { DbService } from '../db/db.service';
import { AuditService } from '../audit/audit.service';
import { AuthedUser } from '../auth/auth.types';
import { totpSuspended, TOTP_SUSPENDED_MESSAGE } from '../auth/totp-suspension';
import { NotificationsService, NotificationRow } from '../notifications/notifications.service';
import { contactUpdates } from '../common/contact-fields';

/**
 * Company lifecycle (admin batch SB1; closes CRUD-audit gap 3 — companies
 * previously had create/list/module-grants only, no view-one, edit or
 * suspend). Platform-only, mirroring ModulesService: platform reads run via
 * platformQuery, every mutation runs in ONE transaction together with its
 * audit entries (spec section 11.2).
 *
 * Company status vocabulary (foundation schema): the stored DELIBERATE
 * states are active | blocked | closed. 'grace' exists in the vocabulary
 * but is never written by this service — grace/expired are derived from
 * branch subscription dates at read time (migration 0024 notes).
 */
@Injectable()
export class AdminLifecycleService {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  private requirePlatform(user: AuthedUser) {
    if (!user.isPlatform) throw new ForbiddenException('SaaS admin only');
  }

  /** Snapshot limit lookup — same key conventions as CompanyAdminService. */
  private snapshotLimits(subscription: any): { branchLimit: number | null; employeeLimit: number | null } {
    if (!subscription) return { branchLimit: null, employeeLimit: null };
    const s = (subscription.snapshot ?? {}) as Record<string, any>;
    const pick = (...keys: string[]): number | null => {
      for (const k of keys) {
        if (s[k] !== undefined && s[k] !== null) return Number(s[k]);
      }
      return null;
    };
    return {
      branchLimit:
        subscription.branch_limit_override ??
        pick('branch_limit', 'branchLimit', 'max_branches', 'maxBranches'),
      employeeLimit: pick('employee_limit', 'employeeLimit', 'max_employees', 'maxEmployees'),
    };
  }

  /** Full company detail for the SaaS admin Manage panel. */
  async companyDetail(user: AuthedUser, companyId: string) {
    this.requirePlatform(user);
    const companies = await this.db.platformQuery(
      `SELECT c.id, c.name, c.status, c.code, c.software_name, c.tagline, c.receipt_footer,
              c.address, c.phone, c.email, c.website,
              c.logo_attachment_id, c.created_at, c.default_plan_id,
              dp.name AS default_plan_name
         FROM companies c
         LEFT JOIN subscription_plans dp ON dp.id = c.default_plan_id
        WHERE c.id = $1 AND c.deleted_at IS NULL`,
      [companyId],
    );
    if (!companies[0]) throw new NotFoundException('Company not found');
    const company = companies[0];

    // The live company subscription is the latest one (same convention as
    // CompanyAdminService's limit lookup).
    const subs = await this.db.platformQuery(
      `SELECT id, plan_id, snapshot, starts_on, expires_on, branch_limit_override,
              status, trial_days, grace_days, created_at
         FROM company_subscriptions WHERE company_id = $1
        ORDER BY created_at DESC LIMIT 1`,
      [companyId],
    );
    const subscription = subs[0] ?? null;

    const branchRows = await this.db.platformQuery(
      `SELECT b.id, b.name, b.code, b.address, b.phone, b.email, b.is_opened, b.is_active, b.created_at,
              bs.id AS sub_id, bs.status AS sub_status, bs.plan_id AS sub_plan_id,
              bs.starts_on AS sub_starts_on, bs.trial_ends_on AS sub_trial_ends_on,
              bs.current_period_start AS sub_period_start,
              bs.current_period_end AS sub_period_end,
              bs.grace_ends_on AS sub_grace_ends_on,
              COALESCE(bs.snapshot->>'plan_name', sp.name) AS sub_plan_name
         FROM branches b
         LEFT JOIN branch_subscriptions bs
           ON bs.branch_id = b.id AND bs.deleted_at IS NULL
         LEFT JOIN subscription_plans sp ON sp.id = bs.plan_id
        WHERE b.company_id = $1 AND b.deleted_at IS NULL
        ORDER BY b.code`,
      [companyId],
    );
    const branches = branchRows.map((b: any) => ({
      id: b.id,
      name: b.name,
      code: b.code,
      address: b.address ?? null,
      phone: b.phone ?? null,
      email: b.email ?? null,
      is_opened: b.is_opened,
      is_active: b.is_active,
      created_at: b.created_at,
      subscription: b.sub_id
        ? {
            id: b.sub_id,
            status: b.sub_status,
            plan_id: b.sub_plan_id,
            starts_on: b.sub_starts_on,
            trial_ends_on: b.sub_trial_ends_on,
            current_period_start: b.sub_period_start,
            current_period_end: b.sub_period_end,
            grace_ends_on: b.sub_grace_ends_on,
            plan_name: b.sub_plan_name,
          }
        : null,
    }));

    const owners = await this.db.platformQuery(
      `SELECT e.id, e.full_name, e.login_email, e.is_active, e.created_at
         FROM employees e
         JOIN employee_roles er ON er.employee_id = e.id
         JOIN roles r ON r.id = er.role_id AND r.company_id = $1 AND r.name = 'Owner'
        WHERE e.company_id = $1 AND e.deleted_at IS NULL
        ORDER BY e.created_at`,
      [companyId],
    );

    const moduleRows = await this.db.platformQuery<{ module_key: string }>(
      'SELECT module_key FROM company_modules WHERE company_id = $1 ORDER BY module_key',
      [companyId],
    );

    const empCount = await this.db.platformQuery<{ n: number }>(
      'SELECT COUNT(*)::int AS n FROM employees WHERE company_id = $1 AND deleted_at IS NULL',
      [companyId],
    );

    const invoiceRows = await this.db.platformQuery(
      `SELECT i.id, i.invoice_no, i.plan_name, i.amount, i.adjustment, i.paid_amount,
              (i.amount + i.adjustment - i.paid_amount) AS outstanding,
              i.status, i.due_date::text AS due_date, i.created_at,
              br.name AS branch_name, br.code AS branch_code
         FROM subscription_invoices i
         LEFT JOIN branch_subscriptions bs ON bs.id = i.branch_subscription_id
         LEFT JOIN branches br ON br.id = bs.branch_id
        WHERE i.company_id = $1 AND i.deleted_at IS NULL
        ORDER BY i.created_at DESC LIMIT 10`,
      [companyId],
    );

    const limits = this.snapshotLimits(subscription);
    return {
      invoices: invoiceRows,
      company,
      subscription,
      branches,
      owners,
      modules: moduleRows.map((m) => m.module_key),
      usage: {
        branchCount: branches.length,
        branchLimit: limits.branchLimit,
        employeeCount: empCount[0]?.n ?? 0,
        employeeLimit: limits.employeeLimit,
      },
    };
  }

  /**
   * SaaS-side Owner password reset (lockout recovery). Without this, an
   * owner who cannot sign in has NO recovery path: the staff reset screen
   * lives inside the company they are locked out of. Sets a new password,
   * optionally clears the TOTP secret (lost authenticator — the owner
   * re-enrols at next sign-in), revokes every live session of that
   * employee, and audit-logs the fact (never the password).
   */
  async resetOwnerPassword(
    user: AuthedUser,
    companyId: string,
    employeeId: string,
    dto: { newPassword: string; resetTotp?: boolean },
  ) {
    this.requirePlatform(user);
    const resetTotp = dto.resetTotp === true && !totpSuspended(); // secret retained while suspended
    const passwordHash = await bcrypt.hash(dto.newPassword, 12);
    return this.db.withTransaction(async (client) => {
      const owner = await client.query(
        `SELECT e.id FROM employees e
           JOIN employee_roles er ON er.employee_id = e.id
           JOIN roles r ON r.id = er.role_id AND r.company_id = $1 AND r.name = 'Owner'
          WHERE e.id = $2 AND e.company_id = $1 AND e.deleted_at IS NULL`,
        [companyId, employeeId],
      );
      if (!owner.rows[0]) throw new NotFoundException('Owner account not found for this company');
      await client.query(
        `UPDATE employees SET password_hash = $2, totp_secret = CASE WHEN $3 THEN NULL ELSE totp_secret END WHERE id = $1`,
        [employeeId, passwordHash, resetTotp],
      );
      const revoked = await client.query(
        'UPDATE sessions SET revoked_at = now() WHERE employee_id = $1 AND revoked_at IS NULL RETURNING id',
        [employeeId],
      );
      await this.audit.log(client, {
        companyId, employeeId: user.employeeId, entityTable: 'employees', entityId: employeeId,
        action: 'reset_password',
        newValue: `password reset by SaaS Admin${resetTotp ? '; TOTP cleared for re-enrollment' : dto.resetTotp ? '; authenticator retained (suspended)' : ''}; ${revoked.rowCount} session(s) revoked`,
      });
      return { employeeId, sessionsRevoked: revoked.rowCount ?? 0, totpReset: resetTotp };
    });
  }

  /** Rename + branding only. Field-by-field audit via logDiff. */
  async updateCompany(
    user: AuthedUser,
    companyId: string,
    dto: {
      name?: string; code?: string | null; softwareName?: string | null; tagline?: string | null;
      receiptFooter?: string | null;
      address?: string | null; phone?: string | null; email?: string | null; website?: string | null;
    },
  ) {
    this.requirePlatform(user);
    const contacts = contactUpdates(dto, ['address', 'phone', 'email', 'website']);
    return this.db.withTransaction(async (client) => {
      const cur = await client.query(
        `SELECT id, name, code, software_name, tagline, receipt_footer, address, phone, email, website
           FROM companies WHERE id = $1 AND deleted_at IS NULL`,
        [companyId],
      );
      if (!cur.rows[0]) throw new NotFoundException('Company not found');
      const before = cur.rows[0];
      const after = {
        name: dto.name !== undefined ? dto.name.trim() : before.name,
        code: dto.code !== undefined ? dto.code : before.code,
        software_name: dto.softwareName !== undefined ? dto.softwareName : before.software_name,
        tagline: dto.tagline !== undefined ? dto.tagline : before.tagline,
        receipt_footer: dto.receiptFooter !== undefined ? dto.receiptFooter : before.receipt_footer,
        address: contacts.address !== undefined ? contacts.address : before.address ?? null,
        phone: contacts.phone !== undefined ? contacts.phone : before.phone ?? null,
        email: contacts.email !== undefined ? contacts.email : before.email ?? null,
        website: contacts.website !== undefined ? contacts.website : before.website ?? null,
      };
      await client.query(
        `UPDATE companies SET name = $2, code = $3, software_name = $4, tagline = $5, receipt_footer = $6,
                address = $7, phone = $8, email = $9, website = $10
          WHERE id = $1`,
        [companyId, after.name, after.code, after.software_name, after.tagline, after.receipt_footer,
         after.address, after.phone, after.email, after.website],
      );
      await this.audit.logDiff(
        client,
        { companyId, employeeId: user.employeeId, entityTable: 'companies', entityId: companyId },
        before,
        after,
        ['name', 'code', 'software_name', 'tagline', 'receipt_footer', 'address', 'phone', 'email', 'website'],
      );
      return { ok: true, company: { id: companyId, ...after } };
    });
  }

  /**
   * Suspend: companies.status -> 'blocked' and the live company
   * subscription -> 'suspended'. The reason has no column anywhere — it
   * lives in the audit entries, per spec section 11.2.
   */
  async suspendCompany(user: AuthedUser, companyId: string, dto: { reason: string }) {
    this.requirePlatform(user);
    const reason = dto.reason?.trim();
    if (!reason) throw new BadRequestException('A reason is required to suspend a company');
    let noteRows: NotificationRow[] = [];
    const result = await this.db.withTransaction(async (client) => {
      const cur = await client.query(
        'SELECT id, name, status FROM companies WHERE id = $1 AND deleted_at IS NULL',
        [companyId],
      );
      if (!cur.rows[0]) throw new NotFoundException('Company not found');
      const oldStatus: string = cur.rows[0].status;
      await client.query(`UPDATE companies SET status = 'blocked' WHERE id = $1`, [companyId]);
      await this.audit.log(client, {
        companyId, employeeId: user.employeeId, entityTable: 'companies', entityId: companyId,
        action: 'suspend', fieldName: 'status', oldValue: oldStatus, newValue: 'blocked', reason,
      });
      const sub = await client.query(
        `UPDATE company_subscriptions SET status = 'suspended'
          WHERE id = (SELECT id FROM company_subscriptions WHERE company_id = $1 ORDER BY created_at DESC LIMIT 1)
          RETURNING id, status`,
        [companyId],
      );
      if (sub.rows[0]) {
        await this.audit.log(client, {
          companyId, employeeId: user.employeeId, entityTable: 'company_subscriptions', entityId: sub.rows[0].id,
          action: 'suspend', fieldName: 'status', newValue: 'suspended', reason,
        });
      }
      noteRows = await this.notifications.notify(client, 'company_suspended', {
        title: 'Company suspended',
        body: `${cur.rows[0].name} · ${reason}`,
        linkPath: '/admin/companies',
        companyId,
        entityTable: 'companies',
        entityId: companyId,
      });
      // Batch 2: the company's own admins are told too (same transaction).
      noteRows.push(...await this.notifications.notify(client, 'subscription_suspended', {
        title: 'Subscription suspended',
        body: `${cur.rows[0].name} · ${reason}`,
        companyId,
        entityTable: 'companies',
        entityId: companyId,
      }));
      return { ok: true, status: 'blocked' };
    });
    await this.notifications.emit(noteRows);
    return result;
  }

/**
   * Cancel (Part 1 lifecycle, REQ-141): companies.status -> 'blocked' and
   * EVERY live subscription (company + branch level) -> 'cancelled'. Unlike
   * suspend, reactivate does NOT revive cancelled subscriptions — a
   * cancelled company returns through a new subscription/payment. The
   * reason lives in the audit entries, per spec section 11.2.
   */
  async cancelCompany(user: AuthedUser, companyId: string, dto: { reason: string }) {
    this.requirePlatform(user);
    const reason = dto.reason?.trim();
    if (!reason) throw new BadRequestException('A reason is required to cancel a company');
    let noteRows: NotificationRow[] = [];
    const result = await this.db.withTransaction(async (client) => {
      const cur = await client.query(
        'SELECT id, name, status FROM companies WHERE id = $1 AND deleted_at IS NULL', [companyId]);
      if (!cur.rows[0]) throw new NotFoundException('Company not found');
      const oldStatus: string = cur.rows[0].status;
      await client.query(`UPDATE companies SET status = 'blocked' WHERE id = $1`, [companyId]);
      await this.audit.log(client, {
        companyId, employeeId: user.employeeId, entityTable: 'companies', entityId: companyId,
        action: 'cancel', fieldName: 'status', oldValue: oldStatus, newValue: 'blocked', reason,
      });
      const cs = await client.query(
        `UPDATE company_subscriptions SET status = 'cancelled'
          WHERE company_id = $1 AND status IN ('active', 'trialing', 'suspended') RETURNING id`, [companyId]);
      for (const row of cs.rows) {
        await this.audit.log(client, {
          companyId, employeeId: user.employeeId, entityTable: 'company_subscriptions', entityId: row.id,
          action: 'cancel', fieldName: 'status', newValue: 'cancelled', reason,
        });
      }
      const bs = await client.query(
        `UPDATE branch_subscriptions SET status = 'cancelled'
          WHERE branch_id IN (SELECT id FROM branches WHERE company_id = $1)
            AND deleted_at IS NULL AND status IN ('active', 'trialing', 'suspended') RETURNING id`, [companyId]);
      for (const row of bs.rows) {
        await this.audit.log(client, {
          companyId, employeeId: user.employeeId, entityTable: 'branch_subscriptions', entityId: row.id,
          action: 'cancel', fieldName: 'status', newValue: 'cancelled', reason,
        });
      }
      noteRows = await this.notifications.notify(client, 'company_cancelled', {
        title: 'Company cancelled',
        body: `${cur.rows[0].name} · ${reason}`,
        linkPath: '/admin/companies',
        companyId,
        entityTable: 'companies',
        entityId: companyId,
      });
      noteRows.push(...await this.notifications.notify(client, 'subscription_cancelled', {
        title: 'Subscription cancelled',
        body: `${cur.rows[0].name} · ${reason}`,
        companyId,
        entityTable: 'companies',
        entityId: companyId,
      }));
      return { ok: true, status: 'blocked', subscriptionsCancelled: cs.rowCount + bs.rowCount };
    });
    await this.notifications.emit(noteRows);
    return result;
  }

  /**
   * Manual subscription extension (Part 1 lifecycle, REQ-141): shifts every
   * live branch subscription's period end (and its stored grace end, and
   * the trial end while trialing) plus the company subscription's expiry
   * by the given number of days. Cancelled subscriptions are never shifted.
   * Audited per subscription row.
   */
  async extendSubscription(user: AuthedUser, companyId: string, dto: { days: number; reason?: string }) {
    this.requirePlatform(user);
    const days = Math.trunc(dto.days ?? 0);
    if (!days || days < 1 || days > 366) throw new BadRequestException('Extension days must be between 1 and 366');
    return this.db.withTransaction(async (client) => {
      const cur = await client.query(
        'SELECT id FROM companies WHERE id = $1 AND deleted_at IS NULL', [companyId]);
      if (!cur.rows[0]) throw new NotFoundException('Company not found');
      const bs = await client.query(
        `UPDATE branch_subscriptions
            SET current_period_end = current_period_end + $2::int,
                grace_ends_on = CASE WHEN grace_ends_on IS NULL THEN NULL ELSE grace_ends_on + $2::int END,
                trial_ends_on = CASE WHEN status = 'trialing' AND trial_ends_on IS NOT NULL THEN trial_ends_on + $2::int ELSE trial_ends_on END
          WHERE branch_id IN (SELECT id FROM branches WHERE company_id = $1)
            AND deleted_at IS NULL AND status <> 'cancelled'
          RETURNING id, current_period_end::text AS new_end`, [companyId, days]);
      for (const row of bs.rows) {
        await this.audit.log(client, {
          companyId, employeeId: user.employeeId, entityTable: 'branch_subscriptions', entityId: row.id,
          action: 'extend', fieldName: 'current_period_end', newValue: row.new_end,
          reason: dto.reason?.trim() || `manual extension +${days} day(s)`,
        });
      }
      await client.query(
        `UPDATE company_subscriptions SET expires_on = expires_on + $2::int
          WHERE company_id = $1 AND status IN ('active', 'trialing', 'suspended')`, [companyId, days]);
      return { ok: true, days, branchSubscriptionsExtended: bs.rowCount, newPeriodEnd: bs.rows[0]?.new_end ?? null };
    });
  }

  /** Reactivate: status back to 'active' on company and live subscription. */
  async reactivateCompany(user: AuthedUser, companyId: string) {
    this.requirePlatform(user);
    let noteRows: NotificationRow[] = [];
    const result = await this.db.withTransaction(async (client) => {
      const cur = await client.query(
        'SELECT id, name, status FROM companies WHERE id = $1 AND deleted_at IS NULL',
        [companyId],
      );
      if (!cur.rows[0]) throw new NotFoundException('Company not found');
      const oldStatus: string = cur.rows[0].status;
      await client.query(`UPDATE companies SET status = 'active' WHERE id = $1`, [companyId]);
      await this.audit.log(client, {
        companyId, employeeId: user.employeeId, entityTable: 'companies', entityId: companyId,
        action: 'reactivate', fieldName: 'status', oldValue: oldStatus, newValue: 'active',
      });
      const sub = await client.query(
        `UPDATE company_subscriptions SET status = 'active'
          WHERE id = (SELECT id FROM company_subscriptions WHERE company_id = $1 ORDER BY created_at DESC LIMIT 1)
            AND status = 'suspended'
          RETURNING id`,
        [companyId],
      );
      if (sub.rows[0]) {
        await this.audit.log(client, {
          companyId, employeeId: user.employeeId, entityTable: 'company_subscriptions', entityId: sub.rows[0].id,
          action: 'reactivate', fieldName: 'status', oldValue: 'suspended', newValue: 'active',
        });
      }
      noteRows = await this.notifications.notify(client, 'company_reactivated', {
        title: 'Company reactivated',
        body: cur.rows[0].name,
        linkPath: '/admin/companies',
        companyId,
        entityTable: 'companies',
        entityId: companyId,
      });
      noteRows.push(...await this.notifications.notify(client, 'subscription_reactivated', {
        title: 'Subscription reactivated',
        body: cur.rows[0].name,
        companyId,
        entityTable: 'companies',
        entityId: companyId,
      }));
      return { ok: true, status: 'active' };
    });
    await this.notifications.emit(noteRows);
    return result;
  }

  /**
   * Per-company branch-limit override (spec section 16.2: overrides are
   * recorded with a reason). Writes company_subscriptions.branch_limit_override
   * on the live subscription; null clears the override back to the plan terms.
   */
  async setOverrides(
    user: AuthedUser,
    companyId: string,
    dto: { branchLimitOverride?: number | null; reason: string },
  ) {
    this.requirePlatform(user);
    const reason = dto.reason?.trim();
    if (!reason) throw new BadRequestException('A reason is required to change a company override');
    const value = dto.branchLimitOverride ?? null;
    if (value !== null && (!Number.isInteger(value) || value < 0)) {
      throw new BadRequestException('branchLimitOverride must be a non-negative integer or null');
    }
    return this.db.withTransaction(async (client) => {
      const exists = await client.query('SELECT id FROM companies WHERE id = $1 AND deleted_at IS NULL', [companyId]);
      if (!exists.rows[0]) throw new NotFoundException('Company not found');
      const sub = await client.query(
        `SELECT id, branch_limit_override FROM company_subscriptions
          WHERE company_id = $1 ORDER BY created_at DESC LIMIT 1`,
        [companyId],
      );
      if (!sub.rows[0]) {
        throw new BadRequestException('This company has no subscription yet — assign a plan before setting overrides');
      }
      await client.query('UPDATE company_subscriptions SET branch_limit_override = $2 WHERE id = $1', [
        sub.rows[0].id,
        value,
      ]);
      await this.audit.log(client, {
        companyId, employeeId: user.employeeId, entityTable: 'company_subscriptions', entityId: sub.rows[0].id,
        action: 'edit', fieldName: 'branch_limit_override',
        oldValue: sub.rows[0].branch_limit_override === null ? null : String(sub.rows[0].branch_limit_override),
        newValue: value === null ? null : String(value),
        reason,
      });
      return { ok: true, branchLimitOverride: value };
    });
  }

  // ---------------- Owner accounts register (11 Dec 2026) ----------------
  // The SaaS Admin Owner Accounts page is the single home for company
  // Owner (Company Admin) accounts: register, add an Owner to an
  // existing company, edit, suspend/reactivate, delete/restore, and the
  // two explicit recovery actions. The old company-scoped reset endpoint
  // above keeps working until Batch 2 slims Companies Details.

  private generateTemporaryPassword(): string {
    return `GV-${randomBytes(6).toString('base64url')}`;
  }

  /** Load one Owner account (any state) or throw. */
  private async loadOwnerAccount(client: any, id: string) {
    const res = await client.query(
      `SELECT e.id, e.full_name, e.login_email, e.is_active, e.created_at,
              e.deleted_at, e.deleted_by, e.delete_reason, e.last_login_at,
              (e.totp_secret IS NOT NULL) AS totp_enrolled,
              c.id AS company_id, c.name AS company_name
         FROM employees e
         JOIN companies c ON c.id = e.company_id AND c.deleted_at IS NULL
         JOIN employee_roles er ON er.employee_id = e.id
         JOIN roles r ON r.id = er.role_id AND r.company_id = e.company_id AND r.name = 'Owner'
        WHERE e.id = $1`,
      [id],
    );
    if (!res.rows[0]) throw new NotFoundException('Owner account not found');
    return res.rows[0];
  }

  /** Guard rail: a company must keep at least one active Owner. */
  private async assertNotLastActiveOwner(client: any, owner: any, verb: string) {
    if (!owner.is_active || owner.deleted_at) return;
    const others = await client.query(
      `SELECT COUNT(*)::int AS n FROM employees e
         JOIN employee_roles er ON er.employee_id = e.id
         JOIN roles r ON r.id = er.role_id AND r.company_id = e.company_id AND r.name = 'Owner'
        WHERE e.company_id = $1 AND e.id <> $2 AND e.is_active AND e.deleted_at IS NULL`,
      [owner.company_id, owner.id],
    );
    if ((others.rows[0]?.n ?? 0) < 1) {
      throw new BadRequestException(
        `This is the last active Owner account of ${owner.company_name} — it cannot be ${verb}. Create or reactivate another Owner first.`,
      );
    }
  }

  private async notifyOwners(
    client: any, type: string, owner: any, title: string, body: string,
  ): Promise<NotificationRow[]> {
    return this.notifications.notify(client, type, {
      title, body,
      companyId: owner.company_id,
      entityTable: 'employees',
      entityId: owner.id,
      excludeEmployeeId: owner.id,
    });
  }

  /** Platform-wide Owner register, ordered company name then created. */
  async listOwnerAccounts(user: AuthedUser, opts: { companyId?: string; deleted?: boolean } = {}) {
    this.requirePlatform(user);
    const companyId = opts.companyId?.trim() || null;
    if (companyId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(companyId)) {
      throw new BadRequestException('companyId is not a valid company id');
    }
    const rows = await this.db.platformQuery(
      `SELECT e.id, e.full_name, e.login_email, e.is_active, e.created_at,
              e.deleted_at, e.deleted_by, e.delete_reason, e.last_login_at,
              (e.totp_secret IS NOT NULL) AS totp_enrolled,
              c.id AS company_id, c.name AS company_name,
              (SELECT COUNT(*)::int FROM sessions s
                WHERE s.employee_id = e.id AND s.revoked_at IS NULL) AS sessions_count
         FROM employees e
         JOIN companies c ON c.id = e.company_id AND c.deleted_at IS NULL
         JOIN employee_roles er ON er.employee_id = e.id
         JOIN roles r ON r.id = er.role_id AND r.company_id = e.company_id AND r.name = 'Owner'
        WHERE (CASE WHEN $2 THEN e.deleted_at IS NOT NULL ELSE e.deleted_at IS NULL END)
          AND ($1::uuid IS NULL OR e.company_id = $1)
        ORDER BY c.name, e.created_at, e.id`,
      [companyId, !!opts.deleted],
    );
    return rows.map((r: any) => ({
      id: r.id,
      name: r.full_name,
      email: r.login_email,
      companyId: r.company_id,
      companyName: r.company_name,
      isActive: r.is_active,
      totpEnrolled: r.totp_enrolled,
      lastLoginAt: r.last_login_at,
      createdAt: r.created_at,
      deletedAt: r.deleted_at,
      deletedBy: r.deleted_by,
      deleteReason: r.delete_reason,
      sessionsCount: r.sessions_count,
    }));
  }

  /**
   * Add an Owner to an existing company. Follows create-company owner
   * mechanics (home branch = first branch, Owner role with '*' right,
   * global email uniqueness). No forced-change flag exists in the schema
   * (plan: no migration), so the temporary password is returned once for
   * the SaaS Admin to hand over, exactly like the reset flow.
   */
  async createOwnerAccount(
    user: AuthedUser, companyId: string,
    dto: { name: string; email: string; temporaryPassword?: string },
  ) {
    this.requirePlatform(user);
    const name = dto.name?.trim();
    const email = dto.email?.trim().toLowerCase();
    if (!name) throw new BadRequestException('A name is required');
    if (!email) throw new BadRequestException('An email is required');
    const temporaryPassword = dto.temporaryPassword?.trim() || this.generateTemporaryPassword();
    if (temporaryPassword.length < 8) throw new BadRequestException('Temporary password must be at least 8 characters');
    const taken = await this.db.platformQuery(
      'SELECT id FROM employees WHERE lower(login_email) = lower($1) AND deleted_at IS NULL', [email]);
    if (taken[0]) throw new ConflictException('A login account with this email already exists.');
    const passwordHash = await bcrypt.hash(temporaryPassword, 12);
    let noteRows: NotificationRow[] = [];
    const result = await this.db.withTransaction(async (client) => {
      const comp = await client.query(
        'SELECT id, name FROM companies WHERE id = $1 AND deleted_at IS NULL', [companyId]);
      if (!comp.rows[0]) throw new NotFoundException('Company not found');
      const branch = await client.query(
        `SELECT id FROM branches WHERE company_id = $1 AND deleted_at IS NULL
          ORDER BY created_at, id LIMIT 1`, [companyId]);
      const emp = await client.query(
        `INSERT INTO employees (company_id, branch_id, full_name, login_email, password_hash)
         VALUES ($1,$2,$3,$4,$5) RETURNING id`,
        [companyId, branch.rows[0]?.id ?? null, name, email, passwordHash]);
      let role = await client.query(
        `SELECT id FROM roles WHERE company_id = $1 AND name = 'Owner'`, [companyId]);
      if (!role.rows[0]) {
        role = await client.query(
          `INSERT INTO roles (company_id, name) VALUES ($1, 'Owner') RETURNING id`, [companyId]);
        await client.query(
          `INSERT INTO role_rights (role_id, right_key) VALUES ($1, '*') ON CONFLICT DO NOTHING`,
          [role.rows[0].id]);
      }
      await client.query(
        'INSERT INTO employee_roles (employee_id, role_id) VALUES ($1,$2)',
        [emp.rows[0].id, role.rows[0].id]);
      // Single branch (0067): the Owner's one assignment row matches
      // the home branch (when the company has a branch yet).
      if (branch.rows[0]?.id) {
        await client.query(
          'INSERT INTO employee_branches (employee_id, branch_id, is_primary) VALUES ($1,$2,true)',
          [emp.rows[0].id, branch.rows[0].id]);
      }
      await this.audit.log(client, {
        companyId, employeeId: user.employeeId, entityTable: 'employees', entityId: emp.rows[0].id,
        action: 'create', newValue: `Owner account ${email} created by SaaS Admin`,
      });
      noteRows = await this.notifyOwners(client, 'owner_account_created',
        { id: emp.rows[0].id, company_id: companyId },
        'Owner account created', `${name} (${email}) · ${comp.rows[0].name}`);
      return {
        id: emp.rows[0].id, name, email,
        companyId, companyName: comp.rows[0].name, temporaryPassword,
      };
    });
    await this.notifications.emit(noteRows);
    return result;
  }

  /** Edit name/email; company never changes. Audit old -> new. */
  async updateOwnerAccount(user: AuthedUser, id: string, dto: { name?: string; email?: string }) {
    this.requirePlatform(user);
    return this.db.withTransaction(async (client) => {
      const owner = await this.loadOwnerAccount(client, id);
      const name = dto.name !== undefined ? dto.name.trim() : owner.full_name;
      const email = dto.email !== undefined ? dto.email.trim().toLowerCase() : owner.login_email;
      if (!name) throw new BadRequestException('A name is required');
      if (!email) throw new BadRequestException('An email is required');
      if (email !== owner.login_email) {
        const taken = await client.query(
          'SELECT id FROM employees WHERE lower(login_email) = lower($1) AND deleted_at IS NULL AND id <> $2',
          [email, id]);
        if (taken.rows[0]) throw new ConflictException('A login account with this email already exists.');
      }
      await client.query(
        'UPDATE employees SET full_name = $2, login_email = $3 WHERE id = $1', [id, name, email]);
      await this.audit.logDiff(client,
        { companyId: owner.company_id, employeeId: user.employeeId, entityTable: 'employees', entityId: id },
        { full_name: owner.full_name, login_email: owner.login_email },
        { full_name: name, login_email: email },
        ['full_name', 'login_email']);
      return { id, name, email, companyId: owner.company_id, companyName: owner.company_name };
    });
  }

  /** Suspend account: inactive + every live session revoked. */
  async suspendOwnerAccount(user: AuthedUser, id: string, dto: { reason?: string } = {}) {
    this.requirePlatform(user);
    let noteRows: NotificationRow[] = [];
    const result = await this.db.withTransaction(async (client) => {
      const owner = await this.loadOwnerAccount(client, id);
      if (owner.deleted_at) throw new BadRequestException('This Owner account is deleted — restore it first');
      await this.assertNotLastActiveOwner(client, owner, 'suspended');
      await client.query('UPDATE employees SET is_active = false WHERE id = $1', [id]);
      const revoked = await client.query(
        'UPDATE sessions SET revoked_at = now() WHERE employee_id = $1 AND revoked_at IS NULL RETURNING id', [id]);
      await this.audit.log(client, {
        companyId: owner.company_id, employeeId: user.employeeId, entityTable: 'employees', entityId: id,
        action: 'suspend', fieldName: 'is_active', oldValue: String(owner.is_active), newValue: 'false',
        reason: dto.reason?.trim() || null,
      });
      noteRows = await this.notifyOwners(client, 'owner_account_suspended', owner,
        'Owner account suspended', `${owner.full_name} (${owner.login_email}) · ${owner.company_name}`);
      return { ok: true, id, isActive: false, sessionsRevoked: revoked.rowCount ?? 0 };
    });
    await this.notifications.emit(noteRows);
    return result;
  }

  async reactivateOwnerAccount(user: AuthedUser, id: string) {
    this.requirePlatform(user);
    let noteRows: NotificationRow[] = [];
    const result = await this.db.withTransaction(async (client) => {
      const owner = await this.loadOwnerAccount(client, id);
      if (owner.deleted_at) throw new BadRequestException('This Owner account is deleted — restore it first');
      await client.query('UPDATE employees SET is_active = true WHERE id = $1', [id]);
      await this.audit.log(client, {
        companyId: owner.company_id, employeeId: user.employeeId, entityTable: 'employees', entityId: id,
        action: 'reactivate', fieldName: 'is_active', oldValue: String(owner.is_active), newValue: 'true',
      });
      noteRows = await this.notifyOwners(client, 'owner_account_reactivated', owner,
        'Owner account reactivated', `${owner.full_name} (${owner.login_email}) · ${owner.company_name}`);
      return { ok: true, id, isActive: true };
    });
    await this.notifications.emit(noteRows);
    return result;
  }

  /** Soft delete with mandatory reason; sessions revoked. */
  async deleteOwnerAccount(user: AuthedUser, id: string, dto: { reason: string }) {
    this.requirePlatform(user);
    const reason = dto.reason?.trim();
    if (!reason) throw new BadRequestException('A reason is required to delete an Owner account');
    let noteRows: NotificationRow[] = [];
    const result = await this.db.withTransaction(async (client) => {
      const owner = await this.loadOwnerAccount(client, id);
      if (owner.deleted_at) throw new BadRequestException('This Owner account is already deleted');
      await this.assertNotLastActiveOwner(client, owner, 'deleted');
      await client.query(
        'UPDATE employees SET deleted_at = now(), deleted_by = $2, delete_reason = $3 WHERE id = $1',
        [id, user.employeeId, reason]);
      const revoked = await client.query(
        'UPDATE sessions SET revoked_at = now() WHERE employee_id = $1 AND revoked_at IS NULL RETURNING id', [id]);
      await this.audit.log(client, {
        companyId: owner.company_id, employeeId: user.employeeId, entityTable: 'employees', entityId: id,
        action: 'delete', newValue: reason, reason,
      });
      noteRows = await this.notifyOwners(client, 'owner_account_deleted', owner,
        'Owner account deleted', `${owner.full_name} (${owner.login_email}) · ${owner.company_name} · ${reason}`);
      return { ok: true, id, sessionsRevoked: revoked.rowCount ?? 0 };
    });
    await this.notifications.emit(noteRows);
    return result;
  }

  /** Restore a deleted Owner; active state is left exactly as it was. */
  async restoreOwnerAccount(user: AuthedUser, id: string) {
    this.requirePlatform(user);
    return this.db.withTransaction(async (client) => {
      const owner = await this.loadOwnerAccount(client, id);
      if (!owner.deleted_at) throw new BadRequestException('This Owner account is not deleted');
      await client.query(
        'UPDATE employees SET deleted_at = NULL, deleted_by = NULL, delete_reason = NULL WHERE id = $1', [id]);
      await this.audit.log(client, {
        companyId: owner.company_id, employeeId: user.employeeId, entityTable: 'employees', entityId: id,
        action: 'restore',
      });
      return { ok: true, id, isActive: owner.is_active };
    });
  }

  /**
   * Reset password (explicit recovery action): generates a temporary
   * password, returns it ONCE, revokes sessions, audit-logs the fact
   * (never the password). TOTP is untouched — that is the separate
   * reset-authenticator action.
   */
  async resetOwnerAccountPassword(user: AuthedUser, id: string) {
    this.requirePlatform(user);
    const temporaryPassword = this.generateTemporaryPassword();
    const passwordHash = await bcrypt.hash(temporaryPassword, 12);
    let noteRows: NotificationRow[] = [];
    const result = await this.db.withTransaction(async (client) => {
      const owner = await this.loadOwnerAccount(client, id);
      if (owner.deleted_at) throw new BadRequestException('This Owner account is deleted — restore it first');
      await client.query('UPDATE employees SET password_hash = $2 WHERE id = $1', [id, passwordHash]);
      const revoked = await client.query(
        'UPDATE sessions SET revoked_at = now() WHERE employee_id = $1 AND revoked_at IS NULL RETURNING id', [id]);
      await this.audit.log(client, {
        companyId: owner.company_id, employeeId: user.employeeId, entityTable: 'employees', entityId: id,
        action: 'reset_password',
        newValue: `password reset by SaaS Admin; ${revoked.rowCount ?? 0} session(s) revoked`,
      });
      noteRows = await this.notifyOwners(client, 'owner_account_password_reset', owner,
        'Owner password reset', `${owner.full_name} (${owner.login_email}) · ${owner.company_name}`);
      return { id, temporaryPassword, sessionsRevoked: revoked.rowCount ?? 0 };
    });
    await this.notifications.emit(noteRows);
    return result;
  }

  /** Reset authenticator: clears TOTP + unused recovery codes only. */
  async resetOwnerAccountAuthenticator(user: AuthedUser, id: string) {
    this.requirePlatform(user);
    if (totpSuspended()) throw new BadRequestException(TOTP_SUSPENDED_MESSAGE);
    let noteRows: NotificationRow[] = [];
    const result = await this.db.withTransaction(async (client) => {
      const owner = await this.loadOwnerAccount(client, id);
      if (owner.deleted_at) throw new BadRequestException('This Owner account is deleted — restore it first');
      await client.query('UPDATE employees SET totp_secret = NULL WHERE id = $1', [id]);
      await client.query(
        'DELETE FROM totp_recovery_codes WHERE employee_id = $1 AND used_at IS NULL', [id]);
      const revoked = await client.query(
        'UPDATE sessions SET revoked_at = now() WHERE employee_id = $1 AND revoked_at IS NULL RETURNING id', [id]);
      await this.audit.log(client, {
        companyId: owner.company_id, employeeId: user.employeeId, entityTable: 'employees', entityId: id,
        action: 'reset_authenticator',
        newValue: `TOTP cleared by SaaS Admin for re-enrollment; ${revoked.rowCount ?? 0} session(s) revoked`,
      });
      noteRows = await this.notifyOwners(client, 'owner_account_authenticator_reset', owner,
        'Owner authenticator reset', `${owner.full_name} (${owner.login_email}) · ${owner.company_name}`);
      return { ok: true, id, totpReset: true, sessionsRevoked: revoked.rowCount ?? 0 };
    });
    await this.notifications.emit(noteRows);
    return result;
  }
}
