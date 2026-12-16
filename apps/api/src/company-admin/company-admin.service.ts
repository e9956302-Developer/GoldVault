import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { AuditService } from '../audit/audit.service';
import { AuthService } from '../auth/auth.service';
import { AuthedUser } from '../auth/auth.types';
import { requireRight, moduleForRight, computeEffectiveRights, expandPermissionStatus, canonicalRightKey } from '../auth/rights';
import { assertReferencesLive, refs } from '../posting/deleted-reference.guard';
import { NotificationsService, NotificationRow } from '../notifications/notifications.service';
import { deriveBranchStatus, BranchSubRow } from '../subscriptions/subscription-status';
import { contactUpdates } from '../common/contact-fields';

const MANAGE = 'company_admin.manage';

/**
 * Company Admin foundation (admin batch SB3, adoption list A1/A2/A9):
 * branches, staff accounts and roles for ONE company. Every query carries
 * an explicit company_id filter: RLS is enabled but not FORCEd and the app
 * connects as table owner, so RLS alone does NOT scope these queries
 * (that leak showed the SaaS Admin as company staff, 11 Dec 2026). Every entity follows build rule 9 — list / view / edit /
 * delete / restore in the same batch as create; deletes are soft with a
 * mandatory reason. Roles joined the standard pattern with migration 0029
 * (soft-delete columns on roles); a role still assigned to staff is refused
 * with 409, and a deleted role grants no rights (the auth guard filters
 * deleted roles out of rights resolution).
 *
 * Rights pipeline (A2): role_rights are tier 2; employee_rights rows are the
 * per-user tier 3 (grant/revoke). Any rights WRITE is cut by the company's
 * package: a right whose module prefix (text before '.') is not in
 * company_modules is rejected, naming the offending keys. The '*' right is
 * reserved for the role named 'Owner' and can never be set as a per-user
 * override.
 */
@Injectable()
export class CompanyAdminService {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
    private readonly auth: AuthService,
    private readonly notifications: NotificationsService,
  ) {}

  private ctx(user: AuthedUser, entityTable: string) {
    return {
      companyId: user.companyId, employeeId: user.employeeId, sessionId: user.sessionId, deviceId: user.deviceId,
      entityTable,
    };
  }

  /**
   * Staff limit for a new employee (per-branch packages, Batch 1): the
   * HOME BRANCH plan's employee_limit, counted over that branch's staff
   * (owner excluded). No home branch, or a branch without a subscription,
   * falls back to the legacy company-wide snapshot + count. There is NO
   * branch cap: branch_limit/override no longer gate branch creation.
   * No subscription recorded yet -> no limit enforced (null).
   */
  private async staffLimit(
    client: any,
    companyId: string,
    homeBranchId: string | null,
  ): Promise<{ limit: number | null; branchScoped: boolean }> {
    const pick = (snap: any): number | null => {
      const s = (snap ?? {}) as Record<string, any>;
      for (const k of ['employee_limit', 'employeeLimit', 'max_employees', 'maxEmployees']) {
        const v = s[k];
        if (v !== undefined && v !== null && !Number.isNaN(Number(v))) return Number(v);
      }
      return null;
    };
    if (homeBranchId) {
      const bs = await client.query(
        'SELECT snapshot FROM branch_subscriptions WHERE branch_id = $1 AND deleted_at IS NULL',
        [homeBranchId],
      );
      if (bs.rows[0]) return { limit: pick(bs.rows[0].snapshot), branchScoped: true };
    }
    const res = await client.query(
      'SELECT snapshot FROM company_subscriptions WHERE company_id = $1 ORDER BY created_at DESC LIMIT 1',
      [companyId],
    );
    if (!res.rows[0]) return { limit: null, branchScoped: false };
    return { limit: pick(res.rows[0].snapshot), branchScoped: false };
  }

  /**
   * The package cut (A2): reject rights that belong to a REGISTERED module
   * the company has not been granted. Rights whose prefix is not a module in
   * the registry at all are foundation rights (parties, products, counters,
   * openings, company_admin, …) — core masters/admin that are not sold as
   * modules — and always pass (orchestrator ruling, 2026-12-02).
   */
  private async assertPackageCut(client: any, companyId: string, rightKeys: string[]) {
    const res = await client.query('SELECT module_key FROM company_modules WHERE company_id = $1', [companyId]);
    const granted = new Set<string>(res.rows.map((r: any) => r.module_key));
    if (granted.size === 0) return; // legacy/grandfathered, same posture as requireRight
    const bad = [
      ...new Set(
        rightKeys.filter((k) => {
          if (k === '*') return false;
          const mod = moduleForRight(k);
          return mod !== null && !granted.has(mod);
        }),
      ),
    ];
    if (bad.length > 0) {
      throw new BadRequestException(
        `These rights are not in the company's active package and cannot be granted: ${bad.join(', ')}`,
      );
    }
  }

  private async assertRolesOwned(client: any, companyId: string, roleIds: string[]) {
    if (roleIds.length === 0) return;
    const res = await client.query('SELECT id FROM roles WHERE company_id = $1 AND deleted_at IS NULL AND id = ANY($2::uuid[])', [companyId, roleIds]);
    if (res.rows.length !== new Set(roleIds).size) throw new BadRequestException('One or more roles do not belong to this company');
  }

  private async assertBranchesOwned(client: any, companyId: string, branchIds: string[]) {
    if (branchIds.length === 0) return;
    await assertReferencesLive(client, companyId, refs('branch', branchIds));
    const res = await client.query(
      'SELECT id FROM branches WHERE company_id = $1 AND deleted_at IS NULL AND id = ANY($2::uuid[])',
      [companyId, branchIds],
    );
    if (res.rows.length !== new Set(branchIds).size) throw new BadRequestException('One or more branches do not belong to this company');
  }

  // ================= branches (edit only; SaaS Admin adds branches — owner 11 Dec 2026) =================

  async listBranches(user: AuthedUser, deleted = false) {
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT branches.id, branches.name, branches.code, branches.address, branches.phone, branches.email,
                branches.is_opened, branches.is_active,
                branches.deleted_at, branches.delete_reason,
                (SELECT COUNT(*)::int FROM cash_counters cc
                  WHERE cc.branch_id = branches.id AND cc.deleted_at IS NULL) AS counter_count,
                (SELECT COUNT(*)::int FROM employee_branches eb
                   JOIN employees e ON e.id = eb.employee_id AND e.deleted_at IS NULL
                  WHERE eb.branch_id = branches.id) AS staff_count,
                COALESCE(bs.snapshot->>'plan_name', p.name) AS plan_name,
                bs.status AS subscription_status, bs.trial_ends_on::text AS trial_ends_on,
                bs.current_period_end::text AS current_period_end,
                bs.grace_ends_on::text AS grace_ends_on, bs.snapshot AS subscription_snapshot
           FROM branches
           LEFT JOIN branch_subscriptions bs ON bs.branch_id = branches.id AND bs.deleted_at IS NULL
           LEFT JOIN subscription_plans p ON p.id = bs.plan_id
          WHERE branches.company_id = $2
            AND (CASE WHEN $1 THEN branches.deleted_at IS NOT NULL ELSE branches.deleted_at IS NULL END)
          ORDER BY branches.code`,
        [deleted, user.companyId],
      );
      const today = new Date().toISOString().slice(0, 10);
      return res.rows.map((r: any) => {
        const { subscription_snapshot, ...row } = r;
        return {
          ...row,
          subscription_status: r.subscription_status
            ? deriveBranchStatus(
                { status: r.subscription_status, trial_ends_on: r.trial_ends_on, current_period_end: r.current_period_end, grace_ends_on: r.grace_ends_on, snapshot: subscription_snapshot } as BranchSubRow,
                today,
              )
            : null,
        };
      });
    });
  }

  async updateBranch(
    user: AuthedUser, id: string,
    dto: { name?: string; code?: string; address?: string | null; phone?: string | null; email?: string | null },
  ) {
    requireRight(user, MANAGE);
    // Contact fields (0060): optional, blank clears to NULL; validated
    // before the transaction so a bad value saves nothing.
    const contacts = contactUpdates(dto, ['address', 'phone', 'email']);
    return this.db.withTenant(user.companyId, async (client) => {
      const before = await client.query('SELECT * FROM branches WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL', [id, user.companyId]);
      if (!before.rows[0]) throw new NotFoundException('Branch not found');
      const updates: Record<string, string | null> = { ...contacts };
      for (const f of ['name', 'code'] as const) {
        if (dto[f] !== undefined) updates[f] = dto[f]!.trim();
      }
      const fields = Object.keys(updates);
      if (fields.length === 0) return { ok: true, changed: [] };
      const sets = fields.map((f, i) => `${f} = $${i + 2}`).join(', ');
      try {
        await client.query(`UPDATE branches SET ${sets} WHERE id = $1 AND company_id = $${fields.length + 2}`,
          [id, ...fields.map((f) => updates[f]), user.companyId]);
      } catch (err: any) {
        if (err?.code === '23505') throw new ConflictException('A branch with this code already exists in this company');
        throw err;
      }
      const after = await client.query('SELECT * FROM branches WHERE id = $1', [id]);
      await this.audit.logDiff(client, { ...this.ctx(user, 'branches'), entityId: id }, before.rows[0], after.rows[0], fields);
      return { ok: true, changed: fields };
    });
  }

  async toggleBranchActive(user: AuthedUser, id: string) {
    requireRight(user, MANAGE);
    return this.db.withTenant(user.companyId, async (client) => {
      const before = await client.query('SELECT * FROM branches WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL', [id, user.companyId]);
      if (!before.rows[0]) throw new NotFoundException('Branch not found');
      await client.query('UPDATE branches SET is_active = NOT is_active WHERE id = $1', [id]);
      const after = await client.query('SELECT * FROM branches WHERE id = $1', [id]);
      await this.audit.logDiff(client, { ...this.ctx(user, 'branches'), entityId: id }, before.rows[0], after.rows[0], ['is_active']);
      return { ok: true, is_active: after.rows[0].is_active };
    });
  }

  // ================= staff =================

  async listStaff(user: AuthedUser, deleted = false) {
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT e.id, e.full_name, e.login_email, e.branch_id AS home_branch_id, e.is_active,
                (e.totp_secret IS NOT NULL) AS totp_enrolled, e.last_login_at,
                e.pay_method, e.employee_code,
                e.created_at, e.deleted_at, e.delete_reason,
                COALESCE((SELECT jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name))
                            FROM employee_roles er JOIN roles r ON r.id = er.role_id
                           WHERE er.employee_id = e.id AND r.deleted_at IS NULL), '[]') AS roles,
                COALESCE((SELECT jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name, 'is_primary', eb.is_primary))
                            FROM employee_branches eb JOIN branches b ON b.id = eb.branch_id
                           WHERE eb.employee_id = e.id), '[]') AS branches
           FROM employees e
          WHERE e.company_id = $2
            AND (CASE WHEN $1 THEN e.deleted_at IS NOT NULL ELSE e.deleted_at IS NULL END)
            -- Platform (SaaS Admin) accounts are never company staff, even
            -- if a stray platform-role row ever lands in this company.
            AND NOT EXISTS (SELECT 1 FROM employee_roles er JOIN roles r ON r.id = er.role_id
                             WHERE er.employee_id = e.id AND r.company_id IS NULL AND r.deleted_at IS NULL)
            -- REQ-154: the company Admin (Owner account) is not staff — an
            -- account holding the Owner role never appears in the employee
            -- list (his account is managed from his own profile, not here).
            AND NOT EXISTS (SELECT 1 FROM employee_roles er JOIN roles r ON r.id = er.role_id
                             WHERE er.employee_id = e.id AND r.name = 'Owner' AND r.deleted_at IS NULL)
          ORDER BY e.full_name`,
        [deleted, user.companyId],
      );
      return res.rows;
    });
  }

  async createStaff(user: AuthedUser, dto: {
    name: string; loginEmail: string; password: string;
    roleIds?: string[]; branchIds?: string[]; homeBranchId?: string | null;
  }) {
    requireRight(user, MANAGE);
    const email = dto.loginEmail.toLowerCase();
    const taken = await this.db.platformQuery('SELECT id FROM employees WHERE login_email = $1 AND deleted_at IS NULL', [email]);
    if (taken[0]) throw new ConflictException('This login email is already used by another account');
    const passwordHash = await this.auth.hashPassword(dto.password);
    let noteRows: NotificationRow[] = [];
    const result = await this.db.withTenant(user.companyId, async (client) => {
      const roleIds = [...new Set(dto.roleIds ?? [])];
      const branchIds = [...new Set(dto.branchIds ?? [])];
      await this.assertRolesOwned(client, user.companyId, roleIds);
      await this.assertBranchesOwned(client, user.companyId, branchIds);
      // Home branch and assignments stay in sync (branch-resolution.ts):
      // home defaults to the first assigned branch, and a named home
      // branch is always one of the assignments (its primary row), so
      // an account can never be assigned-but-homeless or home-but-
      // unassigned from this path.
      const homeBranchId = dto.homeBranchId ?? branchIds[0] ?? null;
      if (homeBranchId) {
        await this.assertBranchesOwned(client, user.companyId, [homeBranchId]);
        if (!branchIds.includes(homeBranchId)) branchIds.push(homeBranchId);
      }
      const { limit: employeeLimit, branchScoped } = await this.staffLimit(client, user.companyId, homeBranchId);
      if (employeeLimit !== null) {
        const count = await client.query(
          `SELECT COUNT(*)::int AS n FROM employees e WHERE e.deleted_at IS NULL AND e.company_id = $2
             AND ($1::uuid IS NULL OR e.branch_id = $1)
             AND NOT EXISTS (SELECT 1 FROM employee_roles er JOIN roles r ON r.id = er.role_id
                              WHERE er.employee_id = e.id AND r.name = 'Owner' AND r.deleted_at IS NULL)`,
          [branchScoped ? homeBranchId : null, user.companyId],
        );
        if (count.rows[0].n >= employeeLimit) {
          throw new ConflictException(
            branchScoped
              ? `Employee limit reached: this branch's plan allows ${employeeLimit} employee(s).`
              : `Employee limit reached: the company's plan allows ${employeeLimit} employee(s).`,
          );
        }
      }
      const res = await client.query(
        `INSERT INTO employees (company_id, branch_id, full_name, login_email, password_hash)
         VALUES ($1,$2,$3,$4,$5) RETURNING id`,
        [user.companyId, homeBranchId, dto.name.trim(), email, passwordHash],
      );
      const id: string = res.rows[0].id;
      for (const roleId of roleIds) {
        await client.query('INSERT INTO employee_roles (employee_id, role_id) VALUES ($1,$2)', [id, roleId]);
      }
      for (const branchId of branchIds) {
        await client.query(
          'INSERT INTO employee_branches (employee_id, branch_id, is_primary) VALUES ($1,$2,$3)',
          [id, branchId, branchId === homeBranchId],
        );
      }
      await this.audit.log(client, { ...this.ctx(user, 'employees'), entityId: id, action: 'create', newValue: dto.name });
      // Notification centre Batch 2: company admins (actor excluded).
      noteRows = await this.notifications.notify(client, 'employee_created', {
        title: 'Employee created',
        body: `${dto.name.trim()} · ${email}`,
        companyId: user.companyId,
        branchId: homeBranchId,
        entityTable: 'employees',
        entityId: id,
        excludeEmployeeId: user.employeeId,
      });
      return { id };
    });
    await this.notifications.emit(noteRows);
    return result;
  }

  async updateStaff(user: AuthedUser, id: string, dto: { name?: string; homeBranchId?: string | null; isActive?: boolean }) {
    requireRight(user, MANAGE);
    return this.db.withTenant(user.companyId, async (client) => {
      const before = await client.query('SELECT * FROM employees WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL', [id, user.companyId]);
      if (!before.rows[0]) throw new NotFoundException('Staff member not found');
      const map: Record<string, string> = { name: 'full_name', homeBranchId: 'branch_id', isActive: 'is_active' };
      const keys = Object.keys(map).filter((k) => (dto as any)[k] !== undefined);
      if (keys.length === 0) return { ok: true, changed: [] };
      if (dto.homeBranchId) await this.assertBranchesOwned(client, user.companyId, [dto.homeBranchId]);
      const sets = keys.map((k, i) => `${map[k]} = $${i + 2}`).join(', ');
      await client.query(`UPDATE employees SET ${sets} WHERE id = $1`, [id, ...keys.map((k) => (dto as any)[k])]);
      // Home/assignment sync: a named home branch becomes the primary
      // assignment (added when missing, others demoted); clearing the
      // home branch demotes every primary flag but keeps assignments.
      if (dto.homeBranchId !== undefined) {
        if (dto.homeBranchId) {
          await client.query(
            `INSERT INTO employee_branches (employee_id, branch_id, is_primary) VALUES ($1,$2,true)
             ON CONFLICT (employee_id, branch_id) DO UPDATE SET is_primary = true`,
            [id, dto.homeBranchId],
          );
          await client.query(
            'UPDATE employee_branches SET is_primary = false WHERE employee_id = $1 AND branch_id <> $2',
            [id, dto.homeBranchId],
          );
        } else {
          await client.query(
            'UPDATE employee_branches SET is_primary = false WHERE employee_id = $1',
            [id],
          );
        }
      }
      const after = await client.query('SELECT * FROM employees WHERE id = $1', [id]);
      await this.audit.logDiff(client, { ...this.ctx(user, 'employees'), entityId: id }, before.rows[0], after.rows[0], keys.map((k) => map[k]));
      return { ok: true, changed: keys };
    });
  }

  async resetStaffPassword(user: AuthedUser, id: string, newPassword: string) {
    requireRight(user, MANAGE);
    const passwordHash = await this.auth.hashPassword(newPassword);
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        'UPDATE employees SET password_hash = $2 WHERE id = $1 AND company_id = $3 AND deleted_at IS NULL RETURNING id',
        [id, passwordHash, user.companyId],
      );
      if (!res.rows[0]) throw new NotFoundException('Staff member not found');
      // The password itself is never written to the audit log — only the fact.
      await this.audit.log(client, { ...this.ctx(user, 'employees'), entityId: id, action: 'reset_password' });
      return { ok: true };
    });
  }

  /** Part 2 (three-part structure): Company Admin resets an employee's
   *  authenticator (MFA setup help). Clears the TOTP secret and any unused
   *  recovery codes, revokes live sessions; the employee re-enrols at their
   *  next sign-in. Audited; the secret itself is never logged. */
  async resetStaffTotp(user: AuthedUser, id: string) {
    requireRight(user, MANAGE);
    let noteRows: NotificationRow[] = [];
    const result = await this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        'UPDATE employees SET totp_secret = NULL WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL RETURNING id, full_name, login_email, branch_id', [id, user.companyId]);
      if (!res.rows[0]) throw new NotFoundException('Staff member not found');
      await client.query('DELETE FROM totp_recovery_codes WHERE employee_id = $1 AND used_at IS NULL', [id]);
      const revoked = await client.query(
        'UPDATE sessions SET revoked_at = now() WHERE employee_id = $1 AND revoked_at IS NULL RETURNING id', [id]);
      await this.audit.log(client, { ...this.ctx(user, 'employees'), entityId: id, action: 'reset_totp', newValue: `${revoked.rowCount ?? 0} session(s) revoked` });
      // Notification centre Batch 2: security-relevant — company admins
      // (actor excluded) are told whose authenticator was reset.
      noteRows = await this.notifications.notify(client, 'employee_authenticator_reset', {
        title: 'Authenticator reset',
        body: `${res.rows[0].full_name} · ${res.rows[0].login_email}`,
        companyId: user.companyId,
        branchId: res.rows[0].branch_id,
        entityTable: 'employees',
        entityId: id,
        excludeEmployeeId: user.employeeId,
      });
      return { ok: true, sessionsRevoked: revoked.rowCount ?? 0 };
    });
    await this.notifications.emit(noteRows);
    return result;
  }

  /** Part 2: the company's deletion/editing logs (audit log), filterable by
   *  branch, employee, record type, action and date range. Read-only; the
   *  log itself is append-only. Requires the audit.view right. */
  async listAuditLog(user: AuthedUser, q: { branchId?: string; employeeId?: string; entityTable?: string; action?: string; from?: string; to?: string; search?: string; limit?: number; offset?: number }) {
    requireRight(user, 'audit.view');
    return this.db.withTenant(user.companyId, async (client) => {
      const limit = Math.min(Math.max(q.limit ?? 100, 1), 500);
      const offset = Math.max(q.offset ?? 0, 0);
      const rows = await client.query(
        `SELECT a.id, a.created_at, a.branch_id, b.name AS branch_name, a.employee_id,
                e.full_name AS employee_name, a.entity_table, a.entity_id, a.document_no,
                a.action, a.field_name, a.old_value, a.new_value, a.reason, a.ip_address
           FROM audit_log a
           LEFT JOIN employees e ON e.id = a.employee_id
           LEFT JOIN branches b ON b.id = a.branch_id
          WHERE a.company_id = $10 AND ($1::uuid IS NULL OR a.branch_id = $1)
            AND ($2::uuid IS NULL OR a.employee_id = $2)
            AND ($3::text IS NULL OR a.entity_table = $3)
            AND ($4::text IS NULL OR a.action = $4)
            AND ($5::date IS NULL OR a.created_at::date >= $5)
            AND ($6::date IS NULL OR a.created_at::date <= $6)
            AND ($9::text IS NULL OR a.entity_table ILIKE '%' || $9 || '%' OR a.document_no ILIKE '%' || $9 || '%'
                 OR a.action ILIKE '%' || $9 || '%' OR a.field_name ILIKE '%' || $9 || '%'
                 OR a.old_value ILIKE '%' || $9 || '%' OR a.new_value ILIKE '%' || $9 || '%'
                 OR a.reason ILIKE '%' || $9 || '%' OR e.full_name ILIKE '%' || $9 || '%')
          ORDER BY a.created_at DESC
          LIMIT $7 OFFSET $8`,
        [q.branchId ?? null, q.employeeId ?? null, q.entityTable ?? null, q.action ?? null, q.from ?? null, q.to ?? null, limit, offset, q.search?.trim() || null, user.companyId]);
      const total = await client.query(
        `SELECT COUNT(*)::int AS n FROM audit_log a
           LEFT JOIN employees e ON e.id = a.employee_id
          WHERE a.company_id = $8 AND ($1::uuid IS NULL OR a.branch_id = $1)
            AND ($2::uuid IS NULL OR a.employee_id = $2)
            AND ($3::text IS NULL OR a.entity_table = $3)
            AND ($4::text IS NULL OR a.action = $4)
            AND ($5::date IS NULL OR a.created_at::date >= $5)
            AND ($6::date IS NULL OR a.created_at::date <= $6)
            AND ($7::text IS NULL OR a.entity_table ILIKE '%' || $7 || '%' OR a.document_no ILIKE '%' || $7 || '%'
                 OR a.action ILIKE '%' || $7 || '%' OR a.field_name ILIKE '%' || $7 || '%'
                 OR a.old_value ILIKE '%' || $7 || '%' OR a.new_value ILIKE '%' || $7 || '%'
                 OR a.reason ILIKE '%' || $7 || '%' OR e.full_name ILIKE '%' || $7 || '%')`,
        [q.branchId ?? null, q.employeeId ?? null, q.entityTable ?? null, q.action ?? null, q.from ?? null, q.to ?? null, q.search?.trim() || null, user.companyId]);
      return { rows: rows.rows, total: total.rows[0].n, limit, offset };
    });
  }

  async setStaffRoles(user: AuthedUser, id: string, roleIds: string[]) {
    requireRight(user, MANAGE);
    return this.db.withTenant(user.companyId, async (client) => {
      const emp = await client.query('SELECT id FROM employees WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL', [id, user.companyId]);
      if (!emp.rows[0]) throw new NotFoundException('Staff member not found');
      const unique = [...new Set(roleIds)];
      await this.assertRolesOwned(client, user.companyId, unique);
      await client.query('DELETE FROM employee_roles WHERE employee_id = $1', [id]);
      for (const roleId of unique) {
        await client.query('INSERT INTO employee_roles (employee_id, role_id) VALUES ($1,$2)', [id, roleId]);
      }
      await this.audit.log(client, { ...this.ctx(user, 'employees'), entityId: id, action: 'edit', fieldName: 'roles', newValue: unique.join(',') });
      return { ok: true, roleIds: unique };
    });
  }

  async setStaffBranches(user: AuthedUser, id: string, branchIds: string[], primaryBranchId?: string | null) {
    requireRight(user, MANAGE);
    return this.db.withTenant(user.companyId, async (client) => {
      const emp = await client.query('SELECT id FROM employees WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL', [id, user.companyId]);
      if (!emp.rows[0]) throw new NotFoundException('Staff member not found');
      const unique = [...new Set(branchIds)];
      await this.assertBranchesOwned(client, user.companyId, unique);
      const primary = primaryBranchId ?? unique[0] ?? null;
      if (primary && !unique.includes(primary)) throw new BadRequestException('The primary branch must be one of the assigned branches');
      await client.query('DELETE FROM employee_branches WHERE employee_id = $1', [id]);
      for (const branchId of unique) {
        await client.query(
          'INSERT INTO employee_branches (employee_id, branch_id, is_primary) VALUES ($1,$2,$3)',
          [id, branchId, branchId === primary],
        );
      }
      // Home stays synced with the primary assignment — including
      // clearing ALL branches, which must clear the home branch too
      // (previously the stale home survived an empty assignment set).
      await client.query('UPDATE employees SET branch_id = $2 WHERE id = $1', [id, primary]);
      await this.audit.log(client, { ...this.ctx(user, 'employees'), entityId: id, action: 'edit', fieldName: 'branches', newValue: unique.join(',') });
      return { ok: true, branchIds: unique, primaryBranchId: primary };
    });
  }

  async getStaffRights(user: AuthedUser, id: string) {
    return this.db.withTenant(user.companyId, async (client) => {
      const emp = await client.query('SELECT id FROM employees WHERE id = $1 AND company_id = $2', [id, user.companyId]);
      if (!emp.rows[0]) throw new NotFoundException('Staff member not found');
      const res = await client.query(
        'SELECT right_key, effect, granted_by, created_at FROM employee_rights WHERE employee_id = $1 ORDER BY right_key',
        [id],
      );
      return res.rows;
    });
  }

  /** Employee Permissions screen data: assigned roles, individual
   *  grant/revoke overrides, and the effective result per right with
   *  its source (plan §2). Effective = (role OR grant) AND NOT revoke. */
  async getStaffPermissions(user: AuthedUser, id: string) {
    requireRight(user, MANAGE);
    return this.db.withTenant(user.companyId, async (client) => {
      const emp = await client.query('SELECT id, full_name FROM employees WHERE id = $1 AND company_id = $2', [id, user.companyId]);
      if (!emp.rows[0]) throw new NotFoundException('Staff member not found');
      const roles = await client.query(
        `SELECT r.id, r.name FROM employee_roles er JOIN roles r ON r.id = er.role_id
          WHERE er.employee_id = $1 AND r.company_id = $2 AND r.deleted_at IS NULL ORDER BY r.name`,
        [id, user.companyId],
      );
      const roleRights = await client.query(
        `SELECT rr.right_key, r.name AS role_name FROM employee_roles er
           JOIN roles r ON r.id = er.role_id JOIN role_rights rr ON rr.role_id = er.role_id
          WHERE er.employee_id = $1 AND r.company_id = $2 AND r.deleted_at IS NULL`,
        [id, user.companyId],
      );
      const overrides = await client.query(
        'SELECT right_key, effect, granted_by, created_at FROM employee_rights WHERE employee_id = $1 ORDER BY right_key',
        [id],
      );
      const { rights: effective, revokedRights } = computeEffectiveRights(
        roleRights.rows.map((r: any) => r.right_key), overrides.rows,
      );
      // Actual status (owner, 15 Dec 2026): legacy rights expanded
      // server-side exactly as hasRight enforces, with counts.
      const expanded = expandPermissionStatus(roleRights.rows, overrides.rows);
      return {
        employee: emp.rows[0],
        roles: roles.rows,
        overrides: overrides.rows,
        effective_rights: effective,
        expanded_effective_rights: expanded.expanded_effective_rights,
        revoked_rights: revokedRights,
        permissions: expanded.permissions,
        counts: expanded.counts,
      };
    });
  }

  async setStaffRights(user: AuthedUser, id: string, rights: { right_key: string; effect: string }[]) {
    requireRight(user, MANAGE);
    return this.db.withTenant(user.companyId, async (client) => {
      const emp = await client.query('SELECT id FROM employees WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL', [id, user.companyId]);
      if (!emp.rows[0]) throw new NotFoundException('Staff member not found');
      for (const r of rights) {
        if (!r || typeof r.right_key !== 'string' || !['grant', 'revoke'].includes(r.effect)) {
          throw new BadRequestException('Each override needs a right_key and an effect of "grant" or "revoke"');
        }
        if (r.right_key === '*') {
          throw new BadRequestException("The '*' right cannot be set as a per-user override — it belongs to the Owner role only");
        }
      }
      // Normalise page-key rights to the API's canonical keys before
      // the package cut, so an alias can never slip the ceiling.
      // Revoke wins when both spellings arrive for one right.
      const normalised = rights.map((r) => ({ ...r, right_key: canonicalRightKey(r.right_key) }));
      const deduped = [...new Map(
        [...normalised.filter((r) => r.effect === 'grant'),
         ...normalised.filter((r) => r.effect === 'revoke')]
          .map((r) => [r.right_key, r]),
      ).values()];
      // Package ceiling bounds GRANTS (role or individual); revoking an
      // out-of-package right is always allowed.
      await this.assertPackageCut(client, user.companyId, deduped.filter((r) => r.effect === 'grant').map((r) => r.right_key));
      const before = await client.query('SELECT right_key, effect FROM employee_rights WHERE employee_id = $1 ORDER BY right_key', [id]);
      await client.query('DELETE FROM employee_rights WHERE employee_id = $1', [id]);
      for (const r of deduped) {
        await client.query(
          `INSERT INTO employee_rights (employee_id, right_key, effect, granted_by) VALUES ($1,$2,$3,$4)
           ON CONFLICT (employee_id, right_key) DO UPDATE SET effect = EXCLUDED.effect, granted_by = EXCLUDED.granted_by`,
          [id, r.right_key, r.effect, user.employeeId],
        );
      }
      await this.audit.log(client, {
        ...this.ctx(user, 'employee_rights'), entityId: id, action: 'edit', fieldName: 'rights',
        oldValue: before.rows.map((r: any) => `${r.effect}:${r.right_key}`).join(','),
        newValue: deduped.map((r) => `${r.effect}:${r.right_key}`).join(','),
      });
      return { ok: true, count: deduped.length };
    });
  }

  async deleteStaff(user: AuthedUser, id: string, reason: string) {
    requireRight(user, MANAGE);
    if (id === user.employeeId) throw new ConflictException('You cannot delete your own account');
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        'UPDATE employees SET deleted_at = now(), deleted_by = $2, delete_reason = $3 WHERE id = $1 AND company_id = $4 AND deleted_at IS NULL RETURNING id',
        [id, user.employeeId, reason, user.companyId],
      );
      if (!res.rows[0]) throw new NotFoundException('Staff member not found');
      await this.audit.log(client, { ...this.ctx(user, 'employees'), entityId: id, action: 'delete', reason });
      return { ok: true };
    });
  }

  async restoreStaff(user: AuthedUser, id: string) {
    requireRight(user, MANAGE);
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        'UPDATE employees SET deleted_at = NULL, deleted_by = NULL, delete_reason = NULL WHERE id = $1 AND company_id = $2 AND deleted_at IS NOT NULL RETURNING id',
        [id, user.companyId],
      );
      if (!res.rows[0]) throw new NotFoundException('Deleted staff member not found');
      await this.audit.log(client, { ...this.ctx(user, 'employees'), entityId: id, action: 'restore' });
      return { ok: true };
    });
  }

  // ================= roles =================

  async listRoles(user: AuthedUser, deleted = false) {
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT r.id, r.name, r.deleted_at, r.delete_reason,
                COALESCE((SELECT jsonb_agg(rr.right_key ORDER BY rr.right_key) FROM role_rights rr WHERE rr.role_id = r.id), '[]') AS rights,
                (SELECT COUNT(*)::int FROM employee_roles er WHERE er.role_id = r.id) AS employee_count
           FROM roles r
          WHERE r.company_id = $1
            AND (CASE WHEN $2 THEN r.deleted_at IS NOT NULL ELSE r.deleted_at IS NULL END)
          ORDER BY r.name`,
        [user.companyId, deleted],
      );
      return res.rows;
    });
  }

  async createRole(user: AuthedUser, name: string) {
    requireRight(user, MANAGE);
    return this.db.withTenant(user.companyId, async (client) => {
      const trimmed = name.trim();
      const dup = await client.query('SELECT id FROM roles WHERE company_id = $1 AND name = $2 AND deleted_at IS NULL', [user.companyId, trimmed]);
      if (dup.rows[0]) throw new ConflictException(`A role named "${trimmed}" already exists in this company`);
      const res = await client.query('INSERT INTO roles (company_id, name) VALUES ($1,$2) RETURNING id', [user.companyId, trimmed]);
      await this.audit.log(client, { ...this.ctx(user, 'roles'), entityId: res.rows[0].id, action: 'create', newValue: trimmed });
      return { id: res.rows[0].id };
    });
  }

  async renameRole(user: AuthedUser, id: string, name: string) {
    requireRight(user, MANAGE);
    return this.db.withTenant(user.companyId, async (client) => {
      const before = await client.query('SELECT * FROM roles WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL', [id, user.companyId]);
      if (!before.rows[0]) throw new NotFoundException('Role not found');
      const trimmed = name.trim();
      const dup = await client.query('SELECT id FROM roles WHERE company_id = $1 AND name = $2 AND id <> $3 AND deleted_at IS NULL', [user.companyId, trimmed, id]);
      if (dup.rows[0]) throw new ConflictException(`A role named "${trimmed}" already exists in this company`);
      await client.query('UPDATE roles SET name = $2 WHERE id = $1', [id, trimmed]);
      const after = await client.query('SELECT * FROM roles WHERE id = $1', [id]);
      await this.audit.logDiff(client, { ...this.ctx(user, 'roles'), entityId: id }, before.rows[0], after.rows[0], ['name']);
      return { ok: true };
    });
  }

  /** Standard soft delete (migration 0029): an assigned role is refused
   *  (409); an unassigned role is soft-deleted with a mandatory reason. The
   *  role's rights rows are kept — restore brings the role back with its
   *  rights intact, and while deleted the auth guard grants nothing through
   *  it. */
  async deleteRole(user: AuthedUser, id: string, reason: string) {
    requireRight(user, MANAGE);
    return this.db.withTenant(user.companyId, async (client) => {
      const role = await client.query('SELECT * FROM roles WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL', [id, user.companyId]);
      if (!role.rows[0]) throw new NotFoundException('Role not found');
      const assigned = await client.query('SELECT COUNT(*)::int AS n FROM employee_roles WHERE role_id = $1', [id]);
      if (assigned.rows[0].n > 0) {
        throw new ConflictException(`This role is assigned to ${assigned.rows[0].n} staff member(s). Unassign it from everyone before deleting.`);
      }
      await client.query(
        'UPDATE roles SET deleted_at = now(), deleted_by = $2, delete_reason = $3 WHERE id = $1 AND deleted_at IS NULL',
        [id, user.employeeId, reason],
      );
      await this.audit.log(client, { ...this.ctx(user, 'roles'), entityId: id, action: 'delete', oldValue: role.rows[0].name, reason });
      return { ok: true };
    });
  }

  async restoreRole(user: AuthedUser, id: string) {
    requireRight(user, MANAGE);
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        'UPDATE roles SET deleted_at = NULL, deleted_by = NULL, delete_reason = NULL WHERE id = $1 AND company_id = $2 AND deleted_at IS NOT NULL RETURNING id',
        [id, user.companyId],
      );
      if (!res.rows[0]) throw new NotFoundException('Deleted role not found');
      await this.audit.log(client, { ...this.ctx(user, 'roles'), entityId: id, action: 'restore' });
      return { ok: true };
    });
  }

  async getRoleRights(user: AuthedUser, id: string) {
    return this.db.withTenant(user.companyId, async (client) => {
      const role = await client.query('SELECT id FROM roles WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL', [id, user.companyId]);
      if (!role.rows[0]) throw new NotFoundException('Role not found');
      const res = await client.query('SELECT right_key FROM role_rights WHERE role_id = $1 ORDER BY right_key', [id]);
      return res.rows.map((r: any) => r.right_key as string);
    });
  }

  async setRoleRights(user: AuthedUser, id: string, rightKeys: string[]) {
    requireRight(user, MANAGE);
    return this.db.withTenant(user.companyId, async (client) => {
      const role = await client.query('SELECT * FROM roles WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL', [id, user.companyId]);
      if (!role.rows[0]) throw new NotFoundException('Role not found');
      const unique = [...new Set(rightKeys.map((k) => canonicalRightKey(k)))];
      if (unique.includes('*') && role.rows[0].name !== 'Owner') {
        throw new ForbiddenException("The '*' (all rights) right is reserved for the Owner role");
      }
      await this.assertPackageCut(client, user.companyId, unique);
      await client.query('DELETE FROM role_rights WHERE role_id = $1', [id]);
      for (const key of unique) {
        await client.query('INSERT INTO role_rights (role_id, right_key) VALUES ($1,$2)', [id, key]);
      }
      await this.audit.log(client, {
        ...this.ctx(user, 'roles'), entityId: id, action: 'edit', fieldName: 'rights', newValue: unique.join(','),
      });
      return { ok: true, rights: unique };
    });
  }
}
