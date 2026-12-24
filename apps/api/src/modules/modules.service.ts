import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { AuditService } from '../audit/audit.service';
import { seedBranchSampleTemplates } from '../printing/sample-templates';
import { AuthService } from '../auth/auth.service';
import { AuthedUser } from '../auth/auth.types';
import { ALWAYS_GRANTED_PAGE_KEYS, allPagesForModules, pagesForModule } from './page-registry';
import { NotificationsService, NotificationRow } from '../notifications/notifications.service';
import { snapshotModules, snapshotPages } from '../subscriptions/branch-plan-terms';
import { hasRight, isOwner } from '../auth/rights';
import { totpSuspended } from '../auth/totp-suspension';
import { seedStandardPartyTypes } from '../parties/party-types.service';
import { deriveBranchStatus, daysRemaining, graceEndFor, BranchSubRow } from '../subscriptions/subscription-status';
import { contactUpdates } from '../common/contact-fields';

/**
 * The ONE module registry (spec sections 9/16, build rule 7).
 * Access = (module granted to the company) INTERSECT (right held by the role),
 * enforced server-side here and in guards — never by hiding UI alone.
 */
@Injectable()
export class ModulesService {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
    private readonly auth: AuthService,
    private readonly notifications: NotificationsService,
  ) {}

  private requirePlatform(user: AuthedUser) {
    if (!user.isPlatform) throw new ForbiddenException('SaaS admin only');
  }

  /** Registry with the caller's package grants and rights. Per-branch
   *  packages (Batch 1): branch staff resolve modules/pages from their
   *  HOME BRANCH subscription snapshot; no-home-branch accounts
   *  (owner/company admin) resolve from the company union
   *  (company_modules/company_pages, synced on every assign/change).
   *  Legacy snapshots without module/page lists fall back to the union;
   *  a company with NO company_pages rows at all is legacy/grandfathered
   *  and holds every page of its granted modules. */
  async myModules(user: AuthedUser) {
    return this.db.withTenant(user.companyId, async (client) => {
      let branchModuleSet: Set<string> | null = null;
      let branchPageSet: Set<string> | null = null;
      // Owner accounts resolve the union of every branch package, not
      // their (arbitrary first) home branch's snapshot (Batch 3).
      if (user.branchId && !isOwner(user)) {
        const sub = await client.query(
          'SELECT snapshot FROM branch_subscriptions WHERE branch_id = $1 AND deleted_at IS NULL',
          [user.branchId],
        );
        if (sub.rows[0]) {
          const modules = snapshotModules(sub.rows[0].snapshot);
          if (modules !== null) branchModuleSet = new Set(modules);
          const pages = snapshotPages(sub.rows[0].snapshot);
          if (pages !== null) branchPageSet = new Set(pages);
        }
      }
      const res = await client.query(
        `SELECT r.module_key, r.display_name, r.sort_order,
                (cm.module_key IS NOT NULL) AS granted_to_company
           FROM module_registry r
           LEFT JOIN company_modules cm ON cm.module_key = r.module_key AND cm.company_id = $1
          ORDER BY r.sort_order, r.display_name`,
        [user.companyId],
      );
      const pageRes = await client.query<{ page_key: string }>(
        'SELECT page_key FROM company_pages WHERE company_id = $1',
        [user.companyId],
      );
      const grantedPages = branchPageSet ?? new Set(pageRes.rows.map((r) => r.page_key));
      const pageGated = grantedPages.size > 0;
      return res.rows.map((row) => {
        // Dashboard is in every package (owner, 15 Dec 2026): granted
        // even where an old snapshot/company row predates its registry
        // entry; the dashboard.view right alone decides usability.
        const isDashboard = row.module_key === 'dashboard';
        // Visits is likewise in every package (ALWAYS_GRANTED); an
        // older snapshot/company grant without the row must not hide
        // its permission-matrix row or refuse its favourite pin.
        const alwaysGranted = isDashboard || row.module_key === 'visits';
        const granted = alwaysGranted
          ? true
          : branchModuleSet ? branchModuleSet.has(row.module_key) : row.granted_to_company;
        return {
          ...row,
          granted_to_company: granted,
          // Company Admin = management only: '*' makes no operation
          // module usable by the Owner (reports stand with Owner, D3;
          // dashboard stands with Owner as a management page, subject
          // to an individual revoke like every other page).
          usable_by_me: isDashboard
            ? hasRight(user, 'dashboard.view')
            : granted &&
              // Owner portal is management-only (owner, 16 Dec 2026):
              // no operation module (Counters/Visits/transactions) is
              // usable by the Owner, even with an explicit right held;
              // reports alone stand with the Owner (D3).
              (isOwner(user) && !user.isPlatform
                ? row.module_key === 'reports'
                : user.rights.some((k) => {
                const fam: Record<string, string[]> = {
                  party_accounts: ['parties'], crm_reminders: ['crm'],
                  photos_attachments: ['attachments'],
                  // Separate pages, one module (owner, 17 Dec 2026):
                  // either page's rights make the module usable.
                  ready_made_sales: ['sales', 'stock_items'],
                };
                  return (fam[row.module_key] ?? [row.module_key])
                    .some((f) => k === f || k.startsWith(`${f}.`));
                })
                  || (user.rights.includes('*') && (user.isPlatform || !isOwner(user)))),
          pages: pagesForModule(row.module_key).map((page) => ({
            ...page,
            granted_to_company: alwaysGranted ? true : pageGated ? grantedPages.has(page.page_key) : granted,
          })),
        };
      });
    });
  }

  // ---------- SaaS admin surface (spec section 16) ----------
  async listCompanies(user: AuthedUser, deletedOnly = false) {
    this.requirePlatform(user);
    // Existing Companies tabular redesign (owner, 10 Dec 2026): live
    // companies by default, ?deleted=1 returns soft-deleted ones for the
    // Show-deleted view, mirroring Plans/Accounts.
    // trial_ends_on (summary-strip gap, 11 Dec 2026): nearest live branch
    // trial end still in the future — a stored 'trialing' row whose trial
    // date has passed is derived 'active' (subscription-status.ts), so it
    // no longer counts as a trial. Null when no branch is trialling.
    // trial_ending_7d is the same fact precomputed server-side so the
    // strip count and the click filter can never disagree on day maths.
    return this.db.platformQuery(
      `SELECT c.id, c.name, c.code, c.status, c.created_at, c.deleted_at, c.delete_reason,
              (SELECT COUNT(*) FROM branches b WHERE b.company_id = c.id AND b.deleted_at IS NULL) AS branch_count,
              t.trial_ends_on::text AS trial_ends_on,
              (t.trial_ends_on IS NOT NULL AND t.trial_ends_on <= CURRENT_DATE + 7) AS trial_ending_7d
         FROM companies c
         LEFT JOIN LATERAL (
           SELECT MIN(COALESCE(bs.trial_ends_on, bs.current_period_end)) AS trial_ends_on
             FROM branch_subscriptions bs
             JOIN branches b ON b.id = bs.branch_id AND b.deleted_at IS NULL
            WHERE bs.company_id = c.id AND bs.deleted_at IS NULL
              AND bs.status = 'trialing'
              AND COALESCE(bs.trial_ends_on, bs.current_period_end) >= CURRENT_DATE
         ) t ON true
        WHERE ${deletedOnly ? 'c.deleted_at IS NOT NULL' : 'c.deleted_at IS NULL'}
        ORDER BY c.created_at DESC`,
    );
  }

  async deleteCompany(user: AuthedUser, id: string, reason: string) {
    this.requirePlatform(user);
    if (!reason?.trim() || reason.trim().length < 3) {
      throw new BadRequestException('A reason is required to delete a company');
    }
    return this.db.withTransaction(async (client) => {
      const platformId = await this.platformCompanyId(client);
      if (id === platformId) throw new BadRequestException('The platform company cannot be deleted');
      const res = await client.query(
        'UPDATE companies SET deleted_at = now(), deleted_by = $2, delete_reason = $3 WHERE id = $1 AND deleted_at IS NULL RETURNING id',
        [id, user.employeeId, reason.trim()],
      );
      if (!res.rows[0]) throw new NotFoundException('Company not found');
      await this.audit.log(client, {
        companyId: id, employeeId: user.employeeId, entityTable: 'companies', entityId: id,
        action: 'delete', newValue: reason.trim(),
      });
      return { ok: true };
    });
  }

  async restoreCompany(user: AuthedUser, id: string) {
    this.requirePlatform(user);
    return this.db.withTransaction(async (client) => {
      const res = await client.query(
        'UPDATE companies SET deleted_at = NULL, deleted_by = NULL, delete_reason = NULL WHERE id = $1 AND deleted_at IS NOT NULL RETURNING id',
        [id],
      );
      if (!res.rows[0]) throw new NotFoundException('Deleted company not found');
      await this.audit.log(client, {
        companyId: id, employeeId: user.employeeId, entityTable: 'companies', entityId: id, action: 'restore',
      });
      return { ok: true };
    });
  }

  async createCompany(
    user: AuthedUser,
    dto: {
      name: string; code?: string; branchName: string; branchCode: string; adminName: string; adminEmail: string; adminPassword: string;
      planId?: string; startDate?: string;
      address?: string | null; phone?: string | null; email?: string | null; website?: string | null;
      branchAddress?: string | null; branchPhone?: string | null; branchEmail?: string | null;
    },
  ) {
    this.requirePlatform(user);
    const companyContacts = contactUpdates(dto, ['address', 'phone', 'email', 'website']);
    const branchContacts = contactUpdates(
      { address: dto.branchAddress, phone: dto.branchPhone, email: dto.branchEmail },
      ['address', 'phone', 'email'],
    );
    // Login is global by email (auth_find_employee): one live account per
    // email across the whole platform. Without this check, two companies
    // could register the same admin email and sign-in would land on an
    // arbitrary one of them. (Staff creation already guards this.)
    const taken = await this.db.platformQuery(
      'SELECT id FROM employees WHERE lower(login_email) = lower($1) AND deleted_at IS NULL',
      [dto.adminEmail],
    );
    if (taken[0]) {
      throw new ConflictException(
        'A login account with this email already exists. Use a different admin email for the new company.',
      );
    }
    const passwordHash = await this.auth.hashPassword(dto.adminPassword);
    let noteRows: NotificationRow[] = [];
    const result = await this.db.withTransaction(async (client) => {
      const comp = await client.query(
        'INSERT INTO companies (name, code, address, phone, email, website) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id',
        [dto.name, dto.code?.trim() || null,
         companyContacts.address ?? null, companyContacts.phone ?? null,
         companyContacts.email ?? null, companyContacts.website ?? null],
      );
      const companyId: string = comp.rows[0].id;
      const br = await client.query(
        'INSERT INTO branches (company_id, name, code, address, phone, email) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id',
        [companyId, dto.branchName, dto.branchCode,
         branchContacts.address ?? null, branchContacts.phone ?? null, branchContacts.email ?? null],
      );
      const branchId: string = br.rows[0].id;
      const emp = await client.query(
        `INSERT INTO employees (company_id, branch_id, full_name, login_email, password_hash)
         VALUES ($1,$2,$3,$4,$5) RETURNING id`,
        [companyId, branchId, dto.adminName, dto.adminEmail.toLowerCase(), passwordHash],
      );
      const role = await client.query(
        'INSERT INTO roles (company_id, name) VALUES ($1, $2) RETURNING id',
        [companyId, 'Owner'],
      );
      await client.query('INSERT INTO employee_roles (employee_id, role_id) VALUES ($1,$2)', [emp.rows[0].id, role.rows[0].id]);
      // Single branch (0067): the Owner's one assignment row matches
      // the home branch set above.
      await client.query(
        'INSERT INTO employee_branches (employee_id, branch_id, is_primary) VALUES ($1,$2,true)',
        [emp.rows[0].id, branchId]);
      await client.query('INSERT INTO role_rights (role_id, right_key) VALUES ($1, $2)', [role.rows[0].id, '*']);
      // Tier-1 role templates (adoption A2): copy the platform Manager /
      // Cashier / Technician defaults into the new company so it starts with
      // working roles; the company edits its own copies from there.
      const templates = await client.query(
        `SELECT id, name FROM roles WHERE company_id IS NULL AND name IN ('Manager','Cashier','Technician')`,
      );
      for (const tpl of templates.rows) {
        const copy = await client.query(
          'INSERT INTO roles (company_id, name) VALUES ($1, $2) RETURNING id',
          [companyId, tpl.name],
        );
        await client.query(
          'INSERT INTO role_rights (role_id, right_key) SELECT $1, right_key FROM role_rights WHERE role_id = $2 ON CONFLICT DO NOTHING',
          [copy.rows[0].id, tpl.id],
        );
      }
      // Party Types (owner, 16 Dec 2026): every new company starts
      // with the four standard system types (migration 0059 seeds
      // existing companies).
      await seedStandardPartyTypes(client, companyId);
      // REQ-138: every new branch starts with the sample print templates.
      const seeded = await seedBranchSampleTemplates(client, companyId, branchId);
      if (seeded > 0) {
        await this.audit.log(client, {
          companyId, branchId, employeeId: user.employeeId, entityTable: 'print_templates', entityId: branchId,
          action: 'create', newValue: 'Sample print templates seeded by system',
        });
      }
      await this.audit.log(client, {
        companyId, employeeId: user.employeeId, entityTable: 'companies', entityId: companyId,
        action: 'create', newValue: dto.name,
      });
      const result: Record<string, unknown> = { companyId, branchId, adminEmployeeId: emp.rows[0].id };

      // SB1 atomic onboarding (spec 16.3, adoption A3): when a plan is chosen,
      // the SAME transaction also grants the plan's modules, snapshots the
      // commercial terms into company_subscriptions, opens the first branch's
      // access record (trialing when the plan has trial days), and raises the
      // first invoice — no half-onboarded companies.
      if (dto.planId) {
        const planRes = await client.query(
          `SELECT id, name, duration_months, price, branch_limit, employee_limit, counter_limit, trial_days, grace_days, feature_flags, is_active
             FROM subscription_plans WHERE id = $1 AND deleted_at IS NULL`,
          [dto.planId],
        );
        const plan = planRes.rows[0];
        if (!plan) throw new NotFoundException('Plan not found');
        if (!plan.is_active) throw new BadRequestException('Plan is not active');
        // Per-branch packages: the onboarding plan is the first branch's
        // package AND the company default new branches auto-subscribe to.
        await client.query('UPDATE companies SET default_plan_id = $2 WHERE id = $1', [companyId, plan.id]);
        const pm = await client.query('SELECT module_key FROM plan_modules WHERE plan_id = $1 ORDER BY module_key', [plan.id]);
        const moduleKeys: string[] = pm.rows.map((r: any) => r.module_key);
        for (const key of moduleKeys) {
          await client.query(
            'INSERT INTO company_modules (company_id, module_key) VALUES ($1,$2) ON CONFLICT DO NOTHING',
            [companyId, key],
          );
        }
        const pp = await client.query('SELECT page_key FROM plan_pages WHERE plan_id = $1 ORDER BY page_key', [plan.id]);
        const pageKeys: string[] = pp.rows.map((r: any) => r.page_key);
        for (const key of pageKeys) {
          await client.query(
            'INSERT INTO company_pages (company_id, page_key) VALUES ($1,$2) ON CONFLICT DO NOTHING',
            [companyId, key],
          );
        }
        // Canonical snapshot keys (snake_case) — the one shape every reader
        // (Company Admin limits, lifecycle detail, SB2 gate) relies on.
        const snapshot = {
          plan_id: plan.id, plan_name: plan.name, duration_months: plan.duration_months,
          price: String(plan.price), branch_limit: plan.branch_limit, employee_limit: plan.employee_limit, counter_limit: plan.counter_limit ?? null,
          trial_days: plan.trial_days, grace_days: plan.grace_days,
          modules: moduleKeys, pages: pageKeys, feature_flags: plan.feature_flags ?? {},
        };
        const dates = await client.query(
          `SELECT COALESCE($1::date, CURRENT_DATE) AS starts_on,
                  (COALESCE($1::date, CURRENT_DATE) + ($2 || ' months')::interval)::date AS expires_on,
                  CASE WHEN $3 > 0 THEN (COALESCE($1::date, CURRENT_DATE) + ($3 || ' days')::interval)::date END AS trial_ends_on,
                  EXTRACT(YEAR FROM COALESCE($1::date, CURRENT_DATE))::int AS start_year`,
          [dto.startDate ?? null, String(plan.duration_months), plan.trial_days],
        );
        const { starts_on, expires_on, trial_ends_on, start_year } = dates.rows[0];
        const cs = await client.query(
          `INSERT INTO company_subscriptions (company_id, plan_id, snapshot, starts_on, expires_on, status, trial_days, grace_days)
           VALUES ($1,$2,$3,$4,$5,'active',$6,$7) RETURNING id`,
          [companyId, plan.id, JSON.stringify(snapshot), starts_on, expires_on, plan.trial_days, plan.grace_days],
        );
        const companySubscriptionId: string = cs.rows[0].id;
        const bsStatus = plan.trial_days > 0 ? 'trialing' : 'active';
        const bs = await client.query(
          `INSERT INTO branch_subscriptions (company_id, branch_id, company_subscription_id, plan_id, snapshot, status, starts_on, trial_ends_on, current_period_start, current_period_end)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
          [companyId, branchId, companySubscriptionId, plan.id, JSON.stringify(snapshot), bsStatus, starts_on, trial_ends_on, starts_on, expires_on],
        );
        const branchSubscriptionId: string = bs.rows[0].id;
        let invoiceNo: string | null = null;
        if (Number(plan.price) > 0) {
          const counter = await client.query(
            `INSERT INTO platform_counters (counter_key, next_value) VALUES ($1, 1)
             ON CONFLICT (counter_key) DO UPDATE SET next_value = platform_counters.next_value + 1
             RETURNING next_value`,
            [`invoice:${start_year}`],
          );
          invoiceNo = `INV-${start_year}-${String(counter.rows[0].next_value).padStart(6, '0')}`;
          const inv = await client.query(
            `INSERT INTO subscription_invoices (company_id, company_subscription_id, branch_subscription_id, invoice_no, plan_name, duration_months, amount, period_from, period_to, due_date, status)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'unpaid') RETURNING id`,
            [companyId, companySubscriptionId, branchSubscriptionId, invoiceNo, plan.name, plan.duration_months, plan.price, starts_on, expires_on, trial_ends_on ?? starts_on],
          );
          // Notification centre Batch 2: the company's admins (the new
          // Owner, created above in this same transaction) are told the
          // invoice was issued. This is the ONLY invoice-creation site in
          // the API (company creation / trial conversion both land here).
          const dueRaw = trial_ends_on ?? starts_on;
          const due = dueRaw instanceof Date ? dueRaw.toISOString().slice(0, 10) : String(dueRaw).slice(0, 10);
          const amount = Number(plan.price).toLocaleString('en-PK', {
            minimumFractionDigits: 2, maximumFractionDigits: 2,
          });
          noteRows = await this.notifications.notify(client, 'subscription_invoice_issued', {
            title: 'Invoice issued',
            body: `Rs ${amount} · invoice ${invoiceNo} · due ${due}`,
            companyId,
            branchId,
            entityTable: 'subscription_invoices',
            entityId: inv.rows[0].id,
          });
        }
        await this.audit.log(client, {
          companyId, employeeId: user.employeeId, entityTable: 'company_subscriptions', entityId: companySubscriptionId,
          action: 'create', newValue: `${plan.name} (${bsStatus}, period ends ${expires_on})${invoiceNo ? `, invoice ${invoiceNo}` : ''}`,
        });
        result.subscription = {
          companySubscriptionId, branchSubscriptionId, status: bsStatus,
          startsOn: starts_on, periodEnds: expires_on, trialEndsOn: trial_ends_on, invoiceNo,
        };
      }
      return result;
    });
    await this.notifications.emit(noteRows);
    return result;
  }

  /** Registry with one company's grant state — the admin portal's editor data. */
  async companyModules(user: AuthedUser, companyId: string) {
    this.requirePlatform(user);
    const exists = await this.db.platformQuery<{ id: string }>(
      'SELECT id FROM companies WHERE id = $1 AND deleted_at IS NULL',
      [companyId],
    );
    if (!exists[0]) throw new NotFoundException('Company not found');
    return this.db.platformQuery(
      `SELECT r.module_key, r.display_name, r.sort_order,
              (cm.module_key IS NOT NULL) AS granted
         FROM module_registry r
         LEFT JOIN company_modules cm ON cm.module_key = r.module_key AND cm.company_id = $1
        ORDER BY r.sort_order, r.display_name`,
      [companyId],
    );
  }

  async setCompanyModules(user: AuthedUser, companyId: string, moduleKeysIn: string[]) {
    this.requirePlatform(user);
    // Dashboard is in every package — a manual module edit cannot
    // remove it (owner, 15 Dec 2026).
    const moduleKeys = [...new Set([...moduleKeysIn, ...ALWAYS_GRANTED_PAGE_KEYS])];
    return this.db.withTransaction(async (client) => {
      const exists = await client.query('SELECT id FROM companies WHERE id = $1 AND deleted_at IS NULL', [companyId]);
      if (!exists.rows[0]) throw new NotFoundException('Company not found');
      await client.query('DELETE FROM company_modules WHERE company_id = $1', [companyId]);
      for (const key of moduleKeys) {
        await client.query(
          'INSERT INTO company_modules (company_id, module_key) VALUES ($1,$2) ON CONFLICT DO NOTHING',
          [companyId, key],
        );
      }
      // A manual module grant grants ALL of the module's pages (page-level
      // grants are set by plans; this editor works at module level).
      await client.query('DELETE FROM company_pages WHERE company_id = $1', [companyId]);
      for (const pageKey of allPagesForModules(moduleKeys)) {
        await client.query(
          'INSERT INTO company_pages (company_id, page_key) VALUES ($1,$2) ON CONFLICT DO NOTHING',
          [companyId, pageKey],
        );
      }
      await this.audit.log(client, {
        companyId, employeeId: user.employeeId, entityTable: 'company_modules', entityId: companyId,
        action: 'edit', fieldName: 'modules', newValue: moduleKeys.join(','),
      });
      return { ok: true, modules: moduleKeys };
    });
  }
  // ---------------- SaaS Admin accounts (Part 1, REQ-140) ----------------
  private async platformCompanyId(client: { query: (q: string, p?: any[]) => Promise<{ rows: any[] }> }): Promise<string> {
    // Stable platform marker (migration 0042), never the name: a tenant
    // company may be called 'GoldVault Platform' too.
    const res = await client.query(`SELECT id FROM companies WHERE is_platform AND deleted_at IS NULL ORDER BY created_at LIMIT 1`);
    if (!res.rows[0]) throw new NotFoundException('Platform company not found');
    return res.rows[0].id;
  }

  async listAdminAccounts(user: AuthedUser, deletedOnly = false) {
    this.requirePlatform(user);
    // Existing-panels pattern (10 Dec 2026): live accounts by default,
    // ?deleted=1 returns the deactivated (soft-deleted) ones for the
    // Show-deleted view; last sign-in + recovery-code state feed the
    // table's figure column and Details expansion.
    return this.db.platformQuery(
      `SELECT e.id, e.full_name, e.login_email, e.created_at, e.deleted_at,
              e.last_login_at,
              (e.totp_secret IS NOT NULL) AS totp_enrolled,
              (SELECT count(*)::int FROM totp_recovery_codes rc
                WHERE rc.employee_id = e.id AND rc.used_at IS NULL) AS recovery_codes_left
         FROM employees e
         JOIN employee_roles er ON er.employee_id = e.id
         JOIN roles r ON r.id = er.role_id AND r.company_id IS NULL AND r.name = 'SaaS Admin'
        WHERE ${deletedOnly ? 'e.deleted_at IS NOT NULL' : 'e.deleted_at IS NULL'}
        ORDER BY e.created_at`,
    );
  }

  async createAdminAccount(user: AuthedUser, dto: { name: string; email: string; password: string }) {
    this.requirePlatform(user);
    const taken = await this.db.platformQuery(
      'SELECT id FROM employees WHERE lower(login_email) = lower($1) AND deleted_at IS NULL', [dto.email]);
    if (taken[0]) throw new ConflictException('A login account with this email already exists.');
    const passwordHash = await this.auth.hashPassword(dto.password);
    return this.db.withTransaction(async (client) => {
      const companyId = await this.platformCompanyId(client);
      const emp = await client.query(
        'INSERT INTO employees (company_id, full_name, login_email, password_hash) VALUES ($1,$2,$3,$4) RETURNING id',
        [companyId, dto.name, dto.email.toLowerCase(), passwordHash]);
      const role = await client.query(`SELECT id FROM roles WHERE company_id IS NULL AND name = 'SaaS Admin'`);
      if (!role.rows[0]) throw new NotFoundException('SaaS Admin role not found');
      await client.query('INSERT INTO employee_roles (employee_id, role_id) VALUES ($1,$2)', [emp.rows[0].id, role.rows[0].id]);
      await this.audit.log(client, {
        companyId, employeeId: user.employeeId, entityTable: 'employees', entityId: emp.rows[0].id,
        action: 'create', newValue: `SaaS Admin account ${dto.email.toLowerCase()}`,
      });
      return { id: emp.rows[0].id };
    });
  }

  async resetAdminPassword(user: AuthedUser, id: string, dto: { newPassword: string; resetTotp?: boolean }) {
    this.requirePlatform(user);
    // Authenticator suspended (owner, 22/24 Dec 2026): SaaS Admin login is
    // password-only and the enrolled secret is retained for re-enable, so a
    // password reset must never clear it while suspended.
    const resetTotp = dto.resetTotp === true && !totpSuspended();
    const passwordHash = await this.auth.hashPassword(dto.newPassword);
    return this.db.withTransaction(async (client) => {
      const companyId = await this.platformCompanyId(client);
      const res = await client.query(
        `UPDATE employees SET password_hash = $2, totp_secret = CASE WHEN $3 THEN NULL ELSE totp_secret END
          WHERE id = $1 AND company_id = $4 AND deleted_at IS NULL RETURNING id`,
        [id, passwordHash, resetTotp, companyId]);
      if (!res.rows[0]) throw new NotFoundException('SaaS Admin account not found');
      if (resetTotp) {
        await client.query('DELETE FROM totp_recovery_codes WHERE employee_id = $1 AND used_at IS NULL', [id]);
      }
      const revoked = await client.query(
        'UPDATE sessions SET revoked_at = now() WHERE employee_id = $1 AND revoked_at IS NULL RETURNING id', [id]);
      await this.audit.log(client, {
        companyId, employeeId: user.employeeId, entityTable: 'employees', entityId: id,
        action: 'reset_password', newValue: `password reset by SaaS Admin${resetTotp ? '; TOTP cleared for re-enrollment' : dto.resetTotp ? '; authenticator retained (suspended)' : ''}; ${revoked.rowCount ?? 0} session(s) revoked`,
      });
      return { ok: true, sessionsRevoked: revoked.rowCount ?? 0, totpReset: resetTotp };
    });
  }

  async deleteAdminAccount(user: AuthedUser, id: string, reason: string) {
    this.requirePlatform(user);
    if (id === user.employeeId) throw new BadRequestException('You cannot deactivate your own SaaS Admin account');
    if (!reason?.trim()) throw new BadRequestException('A reason is required to deactivate an account');
    return this.db.withTransaction(async (client) => {
      const companyId = await this.platformCompanyId(client);
      const others = await client.query(
        `SELECT COUNT(*)::int AS n FROM employees e
           JOIN employee_roles er ON er.employee_id = e.id
           JOIN roles r ON r.id = er.role_id AND r.company_id IS NULL AND r.name = 'SaaS Admin'
          WHERE e.company_id = $1 AND e.deleted_at IS NULL AND e.id <> $2`, [companyId, id]);
      if ((others.rows[0]?.n ?? 0) < 1) throw new BadRequestException('At least one active SaaS Admin account must remain');
      const res = await client.query(
        'UPDATE employees SET deleted_at = now(), deleted_by = $3, delete_reason = $4 WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL RETURNING id',
        [id, companyId, user.employeeId, reason]);
      if (!res.rows[0]) throw new NotFoundException('SaaS Admin account not found');
      await client.query('UPDATE sessions SET revoked_at = now() WHERE employee_id = $1 AND revoked_at IS NULL', [id]);
      await this.audit.log(client, {
        companyId, employeeId: user.employeeId, entityTable: 'employees', entityId: id, action: 'delete', newValue: reason,
      });
      return { ok: true };
    });
  }

  async restoreAdminAccount(user: AuthedUser, id: string) {
    this.requirePlatform(user);
    return this.db.withTransaction(async (client) => {
      const companyId = await this.platformCompanyId(client);
      const res = await client.query(
        'UPDATE employees SET deleted_at = NULL, deleted_by = NULL, delete_reason = NULL WHERE id = $1 AND company_id = $2 AND deleted_at IS NOT NULL RETURNING id',
        [id, companyId]);
      if (!res.rows[0]) throw new NotFoundException('Deleted SaaS Admin account not found');
      await this.audit.log(client, {
        companyId, employeeId: user.employeeId, entityTable: 'employees', entityId: id, action: 'restore',
      });
      return { ok: true };
    });
  }

  /** The five website colour themes a Company Admin may choose (0032). */
  static readonly THEMES = ['gold', 'emerald', 'royal', 'burgundy', 'midnight'];

  /** Effective-rights check mirroring the AuthGuard pipeline (role rights
   *  union per-user grants minus revokes; '*' passes everything). */
  private async hasRight(client: any, user: AuthedUser, right: string): Promise<boolean> {
    const r = await client.query(
      `SELECT 1 WHERE
         EXISTS (
           SELECT 1 FROM employee_roles er JOIN role_rights rr ON rr.role_id = er.role_id
             JOIN roles ro ON ro.id = er.role_id AND ro.deleted_at IS NULL
            WHERE er.employee_id = $1 AND rr.right_key = '*'
         )
         OR (
           (
             EXISTS (
               SELECT 1 FROM employee_roles er JOIN role_rights rr ON rr.role_id = er.role_id
                 JOIN roles ro ON ro.id = er.role_id AND ro.deleted_at IS NULL
                WHERE er.employee_id = $1 AND rr.right_key = $2
             )
             OR EXISTS (
               SELECT 1 FROM employee_rights WHERE employee_id = $1 AND right_key = $2 AND effect = 'grant'
             )
           )
           AND NOT EXISTS (
             SELECT 1 FROM employee_rights WHERE employee_id = $1 AND right_key = $2 AND effect = 'revoke'
           )
         )
       LIMIT 1`,
      [user.employeeId, right],
    );
    return r.rows.length > 0;
  }

  /** Company Admin sets the company's website theme (0032). Stored on the
   *  company; every user of the company gets it at sign-in until changed. */
  async setTheme(user: AuthedUser, themeKey: string) {
    if (!ModulesService.THEMES.includes(themeKey)) {
      throw new BadRequestException(`Unknown theme "${themeKey}". Valid themes: ${ModulesService.THEMES.join(', ')}`);
    }
    return this.db.withTenant(user.companyId, async (client) => {
      if (!(await this.hasRight(client, user, 'company_admin.manage'))) {
        throw new ForbiddenException('Only a company admin can change the website theme.');
      }
      const cur = await client.query('SELECT theme_key FROM companies WHERE id = $1', [user.companyId]);
      const old = cur.rows[0]?.theme_key ?? 'gold';
      if (old !== themeKey) {
        await client.query('UPDATE companies SET theme_key = $2 WHERE id = $1', [user.companyId, themeKey]);
        await this.audit.log(client, {
          companyId: user.companyId, employeeId: user.employeeId, entityTable: 'companies', entityId: user.companyId,
          action: 'edit', fieldName: 'theme_key', oldValue: old, newValue: themeKey,
        });
      }
      return { ok: true, themeKey };
    });
  }

  /** Company Admin sets the company's own contact line (0060) shown in
   *  the print/export header when a branch has none of its own. Blank
   *  clears to NULL; field-by-field audit like every other edit. */
  async setCompanyContact(
    user: AuthedUser,
    dto: { address?: string | null; phone?: string | null; email?: string | null; website?: string | null },
  ) {
    const contacts = contactUpdates(dto, ['address', 'phone', 'email', 'website']);
    return this.db.withTenant(user.companyId, async (client) => {
      if (!(await this.hasRight(client, user, 'company_admin.manage'))) {
        throw new ForbiddenException('Only a company admin can change the company contact details.');
      }
      const cur = await client.query(
        'SELECT address, phone, email, website FROM companies WHERE id = $1', [user.companyId]);
      if (!cur.rows[0]) throw new NotFoundException('Company not found');
      const before = cur.rows[0];
      const after = {
        address: contacts.address !== undefined ? contacts.address : before.address ?? null,
        phone: contacts.phone !== undefined ? contacts.phone : before.phone ?? null,
        email: contacts.email !== undefined ? contacts.email : before.email ?? null,
        website: contacts.website !== undefined ? contacts.website : before.website ?? null,
      };
      const fields = Object.keys(contacts);
      if (fields.length > 0) {
        const sets = fields.map((f, i) => `${f} = $${i + 2}`).join(', ');
        await client.query(`UPDATE companies SET ${sets} WHERE id = $1`,
          [user.companyId, ...fields.map((f) => (after as any)[f])]);
        await this.audit.logDiff(
          client,
          { companyId: user.companyId, employeeId: user.employeeId, entityTable: 'companies', entityId: user.companyId },
          before, after, fields,
        );
      }
      return { ok: true, company: after, changed: fields };
    });
  }

  /** Company profile for the web app shell: company + branch names and the
   *  caller's current device (for the first-login labelling prompt, spec 11.2). */
  async myCompanyProfile(user: AuthedUser) {
    return this.db.withTenant(user.companyId, async (client) => {
      const comp = await client.query(
        `SELECT c.id, c.name, c.status, c.code, c.software_name, c.tagline, c.receipt_footer, c.theme_key,
                c.address, c.phone, c.email, c.website,
                c.cnic_threshold, c.sales_discount_limit_percent, c.workshop_wastage_method, c.workshop_wastage_rate,
                -- Company logo (owner, 15 Dec 2026): only a live logo
                -- attachment of THIS company counts; anything else is unset.
                CASE WHEN a.id IS NOT NULL THEN c.logo_attachment_id ELSE NULL END AS logo_attachment_id
           FROM companies c
           LEFT JOIN attachments a ON a.id = c.logo_attachment_id
             AND a.company_id = c.id AND a.entity_table = 'companies'
             AND a.entity_id = c.id AND a.kind = 'logo' AND a.deleted_at IS NULL
          WHERE c.id = $1`,
        [user.companyId],
      );
      const branches = await client.query(
        `SELECT b.id, b.name, b.code, b.address, b.phone, b.email, b.is_opened,
                -- Package name for the side-menu identity block (owner,
                -- 17 Dec 2026): the branch subscription's snapshot name
                -- (what was bought), falling back to the plan's name.
                COALESCE(bs.snapshot->>'plan_name', p.name) AS plan_name
           FROM branches b
           LEFT JOIN branch_subscriptions bs ON bs.branch_id = b.id AND bs.deleted_at IS NULL
           LEFT JOIN subscription_plans p ON p.id = bs.plan_id
          WHERE b.company_id = $1 AND b.deleted_at IS NULL ORDER BY b.code`,
        [user.companyId],
      );
      // Who is generating exports/prints (professional header/footer,
      // owner 16 Dec 2026): the caller's own employee row, tenant-scoped.
      const me = await client.query(
        'SELECT full_name, designation FROM employees WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL',
        [user.employeeId, user.companyId],
      );
      const generatedBy = me.rows[0]
        ? { name: me.rows[0].full_name ?? null, designation: me.rows[0].designation ?? null }
        : null;
      let device: any = null;
      if (user.deviceId) {
        const dev = await client.query('SELECT id, label FROM devices WHERE id = $1', [user.deviceId]);
        device = dev.rows[0] ?? null;
      }
      const canSetTheme = await this.hasRight(client, user, 'company_admin.manage');
      // Per-branch packages (Batch 3): the plan a new branch starts on,
      // the caller's home branch, and the expiry/grace alert the shell
      // banner shows (naming the branch). Branch staff see their home
      // branch's state; the Owner sees the worst branch state.
      const def = await client.query(
        `SELECT p.id, p.name, p.duration_months, p.price
           FROM companies c JOIN subscription_plans p ON p.id = c.default_plan_id
          WHERE c.id = $1`,
        [user.companyId],
      );
      const homeBranch = branches.rows.find((b: any) => b.id === user.branchId) ?? null;
      const subs = await client.query(
        `SELECT bs.status, bs.trial_ends_on::text AS trial_ends_on,
                bs.current_period_end::text AS current_period_end,
                bs.grace_ends_on::text AS grace_ends_on, bs.snapshot,
                b.id AS branch_id, b.name AS branch_name
           FROM branch_subscriptions bs JOIN branches b ON b.id = bs.branch_id
          WHERE bs.company_id = $1 AND bs.deleted_at IS NULL AND b.deleted_at IS NULL`,
        [user.companyId],
      );
      const today = new Date().toISOString().slice(0, 10);
      const rank: Record<string, number> = { expired: 0, suspended: 1, grace: 2, cancelled: 3, trialing: 4, active: 5 };
      const evaluated = subs.rows
        .filter((r: any) => isOwner(user) || r.branch_id === user.branchId)
        .map((r: any) => ({ row: r, derived: deriveBranchStatus(r as BranchSubRow, today) }))
        .sort((x: any, y: any) => (rank[x.derived] ?? 9) - (rank[y.derived] ?? 9));
      const worst = evaluated[0];
      let subscriptionAlert: any = null;
      if (worst) {
        const days = daysRemaining(worst.row as BranchSubRow, today);
        const alerting =
          ['expired', 'grace', 'suspended'].includes(worst.derived) ||
          ((worst.derived === 'active' || worst.derived === 'trialing') && days <= 7);
        if (alerting) {
          subscriptionAlert = {
            branchId: worst.row.branch_id,
            branchName: worst.row.branch_name,
            status: worst.derived,
            periodEnd: worst.row.current_period_end,
            graceEndsOn: graceEndFor(worst.row as BranchSubRow),
            trialEndsOn: worst.row.trial_ends_on,
            daysRemaining: days,
            branchesAffected: evaluated.filter((e: any) =>
              ['expired', 'grace', 'suspended'].includes(e.derived) ||
              ((e.derived === 'active' || e.derived === 'trialing') && daysRemaining(e.row as BranchSubRow, today) <= 7),
            ).length,
          };
        }
      }
      const company = comp.rows[0]
        ? {
            ...comp.rows[0],
            // apiRaw-relative (web prepends /api); null -> empty
            // placeholder beside the company name on the side menu.
            logo_url: comp.rows[0].logo_attachment_id ? '/company/logo' : null,
          }
        : null;
      return {
        company, branches: branches.rows, device, canSetTheme, generatedBy,
        homeBranch, defaultPlan: def.rows[0] ?? null, subscriptionAlert,
      };
    });
  }
}
