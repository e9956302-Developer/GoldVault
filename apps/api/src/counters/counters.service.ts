import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { AuditService } from '../audit/audit.service';
import { AuthedUser } from '../auth/auth.types';
import { canUsePicker, hasRight, isManagementOnlyAccount, requireRight } from '../auth/rights';
import { branchScopeForList, resolveAccountBranch } from '../auth/branch-resolution';
import { vNonNeg, vText } from '../common/validate';
import { NotificationsService, NotificationRow } from '../notifications/notifications.service';
import { assertCounterSessionLive, assertReferencesLive, ref } from '../posting/deleted-reference.guard';
import { assignedCounter, mayUseAnyCounter } from './counter-binding';

/**
 * Cash counters (spec section 8). Sessions open with a counted opening and
 * close with a counted closing; a difference requires a note. A closed
 * session is not final: it sits in PENDING VERIFICATION until a holder of
 * the counters.verify right verifies it, or rejects the close — which
 * re-opens the session for a recount. Session state is derived, never
 * stored: closed_at IS NULL -> 'open'; closed_at set and verified_at NULL
 * -> 'pending_verification'; verified_at set -> 'verified' (final).
 * All money/gold arithmetic happens in SQL on NUMERIC columns (build rule 3).
 * Tenant isolation: every query carries an explicit company_id predicate
 * (RLS is enabled, not FORCEd, and the app connects as table owner, so RLS
 * alone does not scope anything — see company-admin).
 */
const SESSION_STATE_SQL = `CASE WHEN s.closed_at IS NULL THEN 'open'
     WHEN s.verified_at IS NULL THEN 'pending_verification'
     ELSE 'verified' END`;
@Injectable()
export class CountersService {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  /** Single branch (owner, 16 Dec 2026): counters belong to the
   *  employee's one branch. Branch staff list/open/manage only their
   *  branch's counters; management accounts keep every branch. */
  private assertCounterBranch(user: AuthedUser, branchId: string) {
    resolveAccountBranch(user, branchId); // 403 when not their branch
  }

  /** Who may open a counter session (owner, 16 Dec 2026): an employee
   *  assigned to that counter, OR a counters.manage holder (Manager) —
   *  manage already lets them assign themselves to any branch counter
   *  and then open it, so requiring the assignment step first only hid
   *  the Open Counter link from the very Manager who runs the branch.
   *  A '*' employee account likewise; Company Admin (Owner) accounts
   *  never operate. Revokes win via hasRight. */
  /** Counter creation/deletion (owner, 24 Dec 2026): SaaS Admin only.
   *  Company Owner/Manager/employee may view, assign, open/close/
   *  verify sessions and approve transfers, but may not create,
   *  rename, delete or restore a counter. */
  private requirePlatform(user: AuthedUser) {
    if (!user.isPlatform) throw new ForbiddenException('Counters are created and deleted by SaaS Admin only');
  }

  private mayOpenAnyCounter(user: AuthedUser): boolean {
    // One definition (counter-binding.ts): Manager (counters.manage)
    // or '*' employee, never the management-only Owner account.
    return mayUseAnyCounter(user);
  }

  async list(user: AuthedUser, deleted = false, picker = false) {
    const branchId = branchScopeForList(user);
    if (picker) {
      // No Counters in the Owner portal (owner, 16 Dec 2026), picker included.
      if (isManagementOnlyAccount(user)) throw new ForbiddenException('Company Admin accounts manage the company and do not run operations. Use an employee account for operations.');
      if (!canUsePicker(user, 'counters.view')) throw new ForbiddenException('Missing right: counters.view');
      return this.db.withTenant(user.companyId, async (client) => {
        const res = await client.query(
          `SELECT c.id, c.branch_id, c.name, os.id AS open_session_id, os.opened_at,
                  (ec.employee_id IS NOT NULL OR $4) AS i_may_open, (ec.employee_id IS NOT NULL) AS is_my_counter
             FROM cash_counters c
             LEFT JOIN employee_counters ec ON ec.counter_id = c.id AND ec.employee_id = $3
             LEFT JOIN counter_sessions os ON os.counter_id=c.id AND os.company_id=c.company_id AND os.closed_at IS NULL
            WHERE c.company_id=$1 AND c.deleted_at IS NULL
              AND ($2::uuid IS NULL OR c.branch_id = $2) ORDER BY c.name`,
          [user.companyId, branchId, user.employeeId, this.mayOpenAnyCounter(user)]);
        return res.rows;
      });
    }
    if (isManagementOnlyAccount(user)) throw new ForbiddenException('Company Admin accounts manage the company and do not run operations. Use an employee account for operations.');
    if (!user.isPlatform && !hasRight(user, 'counters.view')) throw new ForbiddenException('Missing right: counters.view');
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT c.id, c.branch_id, c.name, c.deleted_at, c.delete_reason,
                (ec.employee_id IS NOT NULL OR $2) AS i_may_open, (ec.employee_id IS NOT NULL) AS is_my_counter,
                os.id AS open_session_id, os.opened_at, os.opening_gold, os.opening_cash,
                ob.full_name AS opened_by_name,
                CASE WHEN os.id IS NULL THEN NULL ELSE
                  os.opening_gold + COALESCE((SELECT SUM(gold_delta) FROM counter_movements m WHERE m.session_id = os.id AND m.company_id = c.company_id), 0)
                END AS gold_in_hand,
                CASE WHEN os.id IS NULL THEN NULL ELSE
                  os.opening_cash + COALESCE((SELECT SUM(amount_delta) FROM counter_movements m WHERE m.session_id = os.id AND m.company_id = c.company_id), 0)
                END AS cash_in_hand
           FROM cash_counters c
           LEFT JOIN employee_counters ec ON ec.counter_id = c.id AND ec.employee_id = $1
           LEFT JOIN counter_sessions os ON os.counter_id = c.id AND os.company_id = c.company_id AND os.closed_at IS NULL
           LEFT JOIN employees ob ON ob.id = os.opened_by AND ob.company_id = c.company_id
          WHERE c.company_id = $4
            AND (CASE WHEN $3 THEN c.deleted_at IS NOT NULL ELSE c.deleted_at IS NULL END)
            AND ($5::uuid IS NULL OR c.branch_id = $5)
          ORDER BY c.name`,
        [user.employeeId, this.mayOpenAnyCounter(user), deleted, user.companyId, branchId],
      );
      return res.rows;
    });
  }

  /** SaaS Admin counter list across companies (owner, 24 Dec 2026). */
  async adminList(user: AuthedUser, deleted = false) {
    this.requirePlatform(user);
    return this.db.platformQuery(
      `SELECT c.id, c.company_id, co.name AS company_name, c.branch_id,
              b.name AS branch_name, b.code AS branch_code, c.name,
              c.deleted_at, c.delete_reason, c.created_at,
              os.id AS open_session_id,
              (SELECT COUNT(*)::int FROM employee_counters ec WHERE ec.counter_id = c.id) AS assigned_employees
         FROM cash_counters c
         JOIN companies co ON co.id = c.company_id
         JOIN branches b ON b.id = c.branch_id AND b.company_id = c.company_id
         LEFT JOIN counter_sessions os ON os.counter_id = c.id AND os.company_id = c.company_id AND os.closed_at IS NULL
        WHERE (CASE WHEN $1 THEN c.deleted_at IS NOT NULL ELSE c.deleted_at IS NULL END)
          AND co.is_platform = false
        ORDER BY co.name, b.name, c.name`, [deleted]);
  }

  async restore(user: AuthedUser, counterId: string) {
    this.requirePlatform(user);
    const found = await this.db.platformQuery(
      'SELECT company_id FROM cash_counters WHERE id = $1 AND deleted_at IS NOT NULL', [counterId]);
    if (!found[0]) throw new NotFoundException('Deleted counter not found');
    const companyId = found[0].company_id as string;
    return this.db.withTenant(companyId, async (client) => {
      const existing = await client.query(
        'SELECT branch_id FROM cash_counters WHERE id = $1 AND company_id = $2 AND deleted_at IS NOT NULL',
        [counterId, companyId],
      );
      if (!existing.rows[0]) throw new NotFoundException('Deleted counter not found');
      const res = await client.query(
        'UPDATE cash_counters SET deleted_at = NULL, deleted_by = NULL, delete_reason = NULL WHERE id = $1 AND company_id = $2 AND deleted_at IS NOT NULL RETURNING id, branch_id',
        [counterId, companyId],
      );
      if (!res.rows[0]) throw new NotFoundException('Deleted counter not found');
      await this.audit.log(client, {
        companyId, branchId: res.rows[0].branch_id, employeeId: user.employeeId, sessionId: user.sessionId,
        deviceId: user.deviceId, entityTable: 'cash_counters', entityId: counterId, action: 'restore',
      });
      return { ok: true };
    });
  }

  /** Session history for the company (newest first), each row carrying its
   *  derived `state` plus the names of who opened / closed / verified it. */
  async sessions(user: AuthedUser) {
    if (isManagementOnlyAccount(user)) throw new ForbiddenException('Company Admin accounts manage the company and do not run operations. Use an employee account for operations.');
    const branchId = branchScopeForList(user);
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT s.id, s.counter_id, c.name AS counter_name, s.branch_id,
                s.opened_by, ob.full_name AS opened_by_name, s.opened_at, s.opening_gold, s.opening_cash,
                s.closed_by, cb.full_name AS closed_by_name, s.closed_at, s.counted_gold, s.counted_cash,
                s.difference_note,
                s.verified_by, vb.full_name AS verified_by_name, s.verified_at, s.verify_note,
                (ec.employee_id IS NOT NULL) AS is_my_counter,
                (ec.employee_id IS NOT NULL OR $4) AS can_operate,
                ${SESSION_STATE_SQL} AS state
           FROM counter_sessions s
           JOIN cash_counters c ON c.id = s.counter_id AND c.company_id = s.company_id
           LEFT JOIN employees ob ON ob.id = s.opened_by AND ob.company_id = s.company_id
           LEFT JOIN employees cb ON cb.id = s.closed_by AND cb.company_id = s.company_id
           LEFT JOIN employees vb ON vb.id = s.verified_by AND vb.company_id = s.company_id
           LEFT JOIN employee_counters ec ON ec.counter_id = s.counter_id AND ec.employee_id = $3
          WHERE s.company_id = $1
            AND ($2::uuid IS NULL OR s.branch_id = $2)
          ORDER BY s.opened_at DESC
          LIMIT 10000`,
        [user.companyId, branchId, user.employeeId, this.mayOpenAnyCounter(user)],
      );
      return res.rows;
    });
  }

  async create(user: AuthedUser, dto: { companyId: string; branchId: string; name: string }) {
    this.requirePlatform(user);
    vText(dto.name, 'Counter name', { required: true, max: 80 });
    if (!dto.companyId) throw new BadRequestException('Select the company');
    return this.db.withTenant(dto.companyId, async (client) => {
      await assertReferencesLive(client, dto.companyId, [ref('branch', dto.branchId)]);
      const branch = await client.query(
        'SELECT id FROM branches WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL',
        [dto.branchId, dto.companyId],
      );
      if (!branch.rows[0]) throw new NotFoundException('Branch not found');
      // Plan cap (REQ-147; per-branch Batch 1): counters per branch from
      // THAT branch's subscription snapshot (Basic 1 / Medium 2 /
      // Enterprise 10); a branch without a subscription falls back to
      // the company snapshot as before. NULL/absent = unlimited (legacy
      // companies). Counters already above a downgraded cap keep
      // working — only creating new ones blocks.
      let sub = await client.query(
        'SELECT snapshot FROM branch_subscriptions WHERE branch_id = $1 AND company_id = $2 AND deleted_at IS NULL',
        [dto.branchId, dto.companyId],
      );
      if (!sub.rows[0]) {
        sub = await client.query(
          'SELECT snapshot FROM company_subscriptions WHERE company_id = $1 ORDER BY created_at DESC LIMIT 1',
          [dto.companyId],
        );
      }
      const snap = (sub.rows[0]?.snapshot ?? {}) as Record<string, any>;
      const limitRaw = snap.counter_limit ?? snap.counterLimit ?? null;
      const limit = limitRaw === null || limitRaw === undefined ? null : Number(limitRaw);
      if (limit !== null && Number.isFinite(limit)) {
        const count = await client.query(
          'SELECT COUNT(*)::int AS n FROM cash_counters WHERE branch_id = $1 AND company_id = $2 AND deleted_at IS NULL',
          [dto.branchId, dto.companyId],
        );
        if (count.rows[0].n >= limit) {
          throw new BadRequestException(`Your package allows up to ${limit} cash counters per branch`);
        }
      }
      const res = await client.query(
        'INSERT INTO cash_counters (company_id, branch_id, name) VALUES ($1,$2,$3) RETURNING id',
        [dto.companyId, dto.branchId, dto.name],
      );
      await this.audit.log(client, {
        companyId: dto.companyId, branchId: dto.branchId, employeeId: user.employeeId, sessionId: user.sessionId,
        deviceId: user.deviceId, entityTable: 'cash_counters', entityId: res.rows[0].id, action: 'create', newValue: dto.name,
      });
      return { id: res.rows[0].id };
    });
  }

  /** Staff counter assignment is staff MANAGEMENT (Lane D, 24 Dec
   *  2026): the Company Admin assigns an employee's one counter from
   *  the Staff form, so a management-only account holding
   *  company_admin.manage may assign / read assignments / list
   *  assignment options — it still may not operate a counter
   *  (open/close/verify/post stay refused for Owner accounts). */
  private mayManageAssignments(user: AuthedUser): boolean {
    return isManagementOnlyAccount(user) && hasRight(user, 'company_admin.manage');
  }

  async assign(user: AuthedUser, counterId: string, employeeId: string) {
    if (!this.mayManageAssignments(user)) requireRight(user, 'counters.manage');
    return this.db.withTenant(user.companyId, async (client) => {
      await assertReferencesLive(client, user.companyId, [ref('counter', counterId), ref('employee', employeeId)]);
      const counter = await client.query(
        'SELECT id, branch_id FROM cash_counters WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL',
        [counterId, user.companyId],
      );
      if (!counter.rows[0]) throw new NotFoundException('Counter not found');
      this.assertCounterBranch(user, counter.rows[0].branch_id);
      const employee = await client.query(
        `SELECT e.id, COALESCE(e.branch_id,
                  (SELECT eb.branch_id FROM employee_branches eb
                    WHERE eb.employee_id = e.id LIMIT 1)) AS branch_id
           FROM employees e
          WHERE e.id = $1 AND e.company_id = $2 AND e.deleted_at IS NULL`,
        [employeeId, user.companyId],
      );
      if (!employee.rows[0]) throw new NotFoundException('Employee not found');
      // Single branch: an employee works only their own branch's
      // counters (a branchless management account is not assigned
      // counters in practice, but is not blocked here).
      if (employee.rows[0].branch_id
        && employee.rows[0].branch_id !== counter.rows[0].branch_id) {
        throw new BadRequestException(
          'That employee belongs to another branch — counters are of the employee\'s single branch');
      }
      // Counter-bound employee (24 Dec 2026): exactly ONE counter.
      // Assigning replaces any previous counter (reassignment by a
      // counters.manage holder — Manager, or Owner through their
      // employee account; Company Admin accounts hold no operation
      // rights), audited old -> new, effective from the next session.
      // An open session must close first: the employee's own open
      // session, or any open session on their current counter.
      const current = await client.query(
        `SELECT ec.counter_id, c.name AS counter_name
           FROM employee_counters ec
           JOIN cash_counters c ON c.id = ec.counter_id AND c.company_id = $2
          WHERE ec.employee_id = $1
          LIMIT 1`,
        [employeeId, user.companyId],
      );
      const previousCounterId: string | null = current.rows[0]?.counter_id ?? null;
      if (previousCounterId === counterId) {
        return { ok: true, changed: false, counterId, previousCounterId };
      }
      if (previousCounterId) {
        const open = await client.query(
          `SELECT s.id, c.name AS counter_name
             FROM counter_sessions s
             JOIN cash_counters c ON c.id = s.counter_id AND c.company_id = s.company_id
            WHERE s.company_id = $1 AND s.closed_at IS NULL
              AND (s.opened_by = $2 OR s.counter_id = $3)
            LIMIT 1`,
          [user.companyId, employeeId, previousCounterId],
        );
        if (open.rows[0]) {
          throw new ConflictException(
            `That employee has an open session on ${open.rows[0].counter_name} — close the session before reassigning the counter.`,
          );
        }
      }
      await client.query('DELETE FROM employee_counters WHERE employee_id = $1', [employeeId]);
      await client.query(
        'INSERT INTO employee_counters (employee_id, counter_id, assigned_by) VALUES ($1,$2,$3)',
        [employeeId, counterId, user.employeeId],
      );
      await this.audit.log(client, {
        companyId: user.companyId, branchId: counter.rows[0].branch_id,
        employeeId: user.employeeId, sessionId: user.sessionId, deviceId: user.deviceId,
        entityTable: 'employees', entityId: employeeId, action: 'assign_counter',
        fieldName: 'counter_id', oldValue: previousCounterId, newValue: counterId,
      });
      return { ok: true, changed: true, counterId, previousCounterId };
    });
  }

  /** The signed-in employee's one assigned counter + its open
   *  session (null counter = unassigned; Manager-authorised accounts
   *  also carry mayUseAnyCounter for the picker). */
  async myCounter(user: AuthedUser) {
    if (isManagementOnlyAccount(user)) throw new ForbiddenException('Company Admin accounts manage the company and do not run operations. Use an employee account for operations.');
    return this.db.withTenant(user.companyId, async (client) => {
      const mine = await assignedCounter(client, user.companyId, user.employeeId);
      let openSessionId: string | null = null;
      if (mine) {
        const open = await client.query(
          'SELECT id FROM counter_sessions WHERE counter_id = $1 AND company_id = $2 AND closed_at IS NULL',
          [mine.counter_id, user.companyId],
        );
        openSessionId = open.rows[0]?.id ?? null;
      }
      return {
        counterId: mine?.counter_id ?? null,
        counterName: mine?.name ?? null,
        branchId: mine?.branch_id ?? user.branchId,
        openSessionId,
        mayUseAnyCounter: this.mayOpenAnyCounter(user),
      };
    });
  }

  /** Who is bound to which counter in the caller's branch (Manager
   *  assignment screen): one row per assigned employee. */
  async assignments(user: AuthedUser) {
    if (!this.mayManageAssignments(user)) {
      if (isManagementOnlyAccount(user)) throw new ForbiddenException('Company Admin accounts manage the company and do not run operations. Use an employee account for operations.');
      if (!user.isPlatform && !hasRight(user, 'counters.view')) throw new ForbiddenException('Missing right: counters.view');
    }
    const branchId = branchScopeForList(user);
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT ec.employee_id, e.full_name AS employee_name,
                ec.counter_id, c.name AS counter_name, c.branch_id, ec.created_at AS assigned_at,
                os.id AS open_session_id,
                (os.id IS NOT NULL) AS has_open_session
           FROM employee_counters ec
           LEFT JOIN counter_sessions os ON os.counter_id = ec.counter_id
             AND os.company_id = $1 AND os.closed_at IS NULL
           JOIN cash_counters c ON c.id = ec.counter_id AND c.company_id = $1 AND c.deleted_at IS NULL
           JOIN employees e ON e.id = ec.employee_id AND e.company_id = $1 AND e.deleted_at IS NULL
          WHERE ($2::uuid IS NULL OR c.branch_id = $2)
          ORDER BY c.name, e.full_name`,
        [user.companyId, branchId],
      );
      return res.rows;
    });
  }

  /** Assignment options for the Staff form (Lane D): every live
   *  counter (branch-scoped for branch staff, all branches for
   *  Company Admin) with its open session, plus current assignments
   *  — one read so the form can warn before a reassignment that an
   *  open session blocks. Read-only; assigning stays assign(). */
  async assignmentOptions(user: AuthedUser) {
    if (!this.mayManageAssignments(user)) {
      if (isManagementOnlyAccount(user)) throw new ForbiddenException('Company Admin accounts manage the company and do not run operations. Use an employee account for operations.');
      if (!user.isPlatform && !hasRight(user, 'counters.view') && !hasRight(user, 'counters.manage')) {
        throw new ForbiddenException('Missing right: counters.view');
      }
    }
    const branchId = this.mayManageAssignments(user) ? null : branchScopeForList(user);
    const counters = await this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT c.id, c.branch_id, c.name, os.id AS open_session_id, os.opened_at
           FROM cash_counters c
           LEFT JOIN counter_sessions os ON os.counter_id = c.id
             AND os.company_id = c.company_id AND os.closed_at IS NULL
          WHERE c.company_id = $1 AND c.deleted_at IS NULL
            AND ($2::uuid IS NULL OR c.branch_id = $2)
          ORDER BY c.name`,
        [user.companyId, branchId],
      );
      return res.rows;
    });
    const assignments = await this.assignments(user);
    return { counters, assignments };
  }

  async rename(user: AuthedUser, counterId: string, name: string) {
    this.requirePlatform(user);
    vText(name, 'Counter name', { required: true, max: 80 });
    const found = await this.db.platformQuery(
      'SELECT company_id FROM cash_counters WHERE id = $1 AND deleted_at IS NULL', [counterId]);
    if (!found[0]) throw new NotFoundException('Counter not found');
    const companyId = found[0].company_id as string;
    return this.db.withTenant(companyId, async (client) => {
      const before = await client.query('SELECT * FROM cash_counters WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL', [counterId, companyId]);
      if (!before.rows[0]) throw new NotFoundException('Counter not found');
      await client.query('UPDATE cash_counters SET name = $2 WHERE id = $1 AND company_id = $3', [counterId, name.trim(), companyId]);
      const after = await client.query('SELECT * FROM cash_counters WHERE id = $1 AND company_id = $2', [counterId, companyId]);
      await this.audit.logDiff(client, {
        companyId, branchId: before.rows[0].branch_id, employeeId: user.employeeId,
        sessionId: user.sessionId, deviceId: user.deviceId, entityTable: 'cash_counters', entityId: counterId,
      }, before.rows[0], after.rows[0], ['name']);
      return { ok: true };
    });
  }

  async softDelete(user: AuthedUser, counterId: string, reason: string) {
    this.requirePlatform(user);
    const found = await this.db.platformQuery(
      'SELECT company_id FROM cash_counters WHERE id = $1 AND deleted_at IS NULL', [counterId]);
    if (!found[0]) throw new NotFoundException('Counter not found');
    const companyId = found[0].company_id as string;
    return this.db.withTenant(companyId, async (client) => {
      const existing = await client.query(
        'SELECT branch_id FROM cash_counters WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL',
        [counterId, companyId],
      );
      if (!existing.rows[0]) throw new NotFoundException('Counter not found');
      const open = await client.query('SELECT id FROM counter_sessions WHERE counter_id = $1 AND company_id = $2 AND closed_at IS NULL', [counterId, companyId]);
      if (open.rows[0]) throw new ConflictException('This counter has an open session — close the session before deleting the counter.');
      // Counter-bound employees + counter-wise party balances live on
      // this counter: reassign the employees and transfer the party
      // balances (explicit transfer document) before deleting it.
      const bound = await client.query(
        `SELECT (SELECT COUNT(*)::int FROM employee_counters ec
                  JOIN employees e ON e.id = ec.employee_id AND e.company_id = $2 AND e.deleted_at IS NULL
                  WHERE ec.counter_id = $1) AS employees,
                (SELECT COUNT(*)::int FROM party_counter_balances
                  WHERE counter_id = $1 AND company_id = $2
                    AND (gold_balance <> 0 OR amount_balance <> 0)) AS party_balances`,
        [counterId, companyId],
      );
      if (bound.rows[0]?.employees > 0) {
        throw new ConflictException(
          `${bound.rows[0].employees} employee(s) are assigned to this counter — reassign them before deleting the counter.`);
      }
      if (bound.rows[0]?.party_balances > 0) {
        throw new ConflictException(
          `${bound.rows[0].party_balances} party balance(s) sit on this counter — transfer them to another counter before deleting it.`);
      }
      const res = await client.query(
        'UPDATE cash_counters SET deleted_at = now(), deleted_by = $2, delete_reason = $3 WHERE id = $1 AND company_id = $4 AND deleted_at IS NULL RETURNING id, branch_id',
        [counterId, user.employeeId, reason, companyId],
      );
      if (!res.rows[0]) throw new NotFoundException('Counter not found');
      await this.audit.log(client, {
        companyId: companyId, branchId: res.rows[0].branch_id, employeeId: user.employeeId, sessionId: user.sessionId,
        deviceId: user.deviceId, entityTable: 'cash_counters', entityId: counterId, action: 'delete', reason,
      });
      return { ok: true };
    });
  }

  async open(user: AuthedUser, counterId: string, dto: { openingGold: string; openingCash: string }) {
    if (isManagementOnlyAccount(user)) throw new ForbiddenException('Company Admin accounts manage the company and do not run operations. Use an employee account for operations.');
    // REQ-125: opening position cannot be negative.
    dto.openingGold = vNonNeg(dto.openingGold, 'Opening gold');
    dto.openingCash = vNonNeg(dto.openingCash, 'Opening cash');
    let noteRows: NotificationRow[] = [];
    const result = await this.db.withTenant(user.companyId, async (client) => {
      await assertReferencesLive(client, user.companyId, [ref('counter', counterId)]);
      const access = await client.query(
        `SELECT c.branch_id, c.name AS counter_name, b.name AS branch_name FROM cash_counters c
          JOIN branches b ON b.id = c.branch_id AND b.company_id = c.company_id
          LEFT JOIN employee_counters ec ON ec.counter_id = c.id AND ec.employee_id = $2
          WHERE c.id = $1 AND c.company_id = $4 AND c.deleted_at IS NULL AND (ec.employee_id IS NOT NULL OR $3)`,
        [counterId, user.employeeId, this.mayOpenAnyCounter(user), user.companyId],
      );
      if (!access.rows[0]) throw new NotFoundException('Counter not found or not assigned to you');
      this.assertCounterBranch(user, access.rows[0].branch_id);
      await assertReferencesLive(client, user.companyId, [ref('branch', access.rows[0].branch_id)]);
      try {
        const res = await client.query(
          `INSERT INTO counter_sessions (counter_id, company_id, branch_id, opened_by, opening_gold, opening_cash)
           VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
          [counterId, user.companyId, access.rows[0].branch_id, user.employeeId, dto.openingGold, dto.openingCash],
        );
        await this.audit.log(client, {
          companyId: user.companyId, branchId: access.rows[0].branch_id, employeeId: user.employeeId,
          sessionId: user.sessionId, deviceId: user.deviceId, entityTable: 'counter_sessions',
          entityId: res.rows[0].id, action: 'counter_open',
          newValue: `gold ${dto.openingGold} g, cash Rs ${dto.openingCash}`,
        });
        noteRows = await this.notifications.notify(client, 'counter_session_opened', {
          title: 'Counter session opened',
          body: `${access.rows[0].counter_name} · ${access.rows[0].branch_name}`,
          companyId: user.companyId,
          branchId: access.rows[0].branch_id,
          entityTable: 'counter_sessions',
          entityId: res.rows[0].id,
          excludeEmployeeId: user.employeeId,
        });
        return { sessionId: res.rows[0].id };
      } catch (err: any) {
        if (err?.code === '23505') throw new ConflictException('This counter already has an open session');
        throw err;
      }
    });
    await this.notifications.emit(noteRows);
    return result;
  }

  async close(user: AuthedUser, sessionId: string, dto: { countedGold: string; countedCash: string; differenceNote?: string }) {
    // REQ-125: counted closing cannot be negative.
    dto.countedGold = vNonNeg(dto.countedGold, 'Counted gold');
    dto.countedCash = vNonNeg(dto.countedCash, 'Counted cash');
    let noteRows: NotificationRow[] = [];
    const result = await this.db.withTenant(user.companyId, async (client) => {
      const ses = await client.query(
        'SELECT * FROM counter_sessions WHERE id = $1 AND company_id = $2 FOR UPDATE',
        [sessionId, user.companyId],
      );
      if (!ses.rows[0]) throw new NotFoundException('Session not found');
      const s = ses.rows[0];
      if (s.verified_at) {
        throw new BadRequestException('This session is verified and final — it cannot be closed again');
      }
      if (s.closed_at) {
        throw new BadRequestException('This session is already closed and is pending verification');
      }
      // Counter-bound employee: a plain branch employee closes only
      // their assigned counter's session; a Manager closes any
      // counter's session in the branch.
      if (user.branchId) this.assertCounterBranch(user, s.branch_id);
      if (!this.mayOpenAnyCounter(user)) {
        const mine = await client.query(
          'SELECT 1 FROM employee_counters WHERE employee_id = $1 AND counter_id = $2',
          [user.employeeId, s.counter_id],
        );
        if (!mine.rows[0]) {
          throw new ForbiddenException(
            'This counter session belongs to another counter — you can only work on your assigned counter. Ask your Manager to reassign you if needed.');
        }
      }
      // Expected = opening + the session's posted movements (spec section 8).
      // Difference computed in SQL on NUMERICs.
      const mv = await client.query(
        'SELECT COALESCE(SUM(gold_delta),0) AS g, COALESCE(SUM(amount_delta),0) AS a FROM counter_movements WHERE session_id = $1 AND company_id = $2',
        [sessionId, user.companyId],
      );
      const expectedGold = `(${s.opening_gold} + ${mv.rows[0].g})`;
      const expectedCash = `(${s.opening_cash} + ${mv.rows[0].a})`;
      const diff = await client.query(
        `SELECT ($1::numeric - ${expectedGold}::numeric) AS d_gold, ($2::numeric - ${expectedCash}::numeric) AS d_cash`,
        [dto.countedGold, dto.countedCash],
      );
      const dGold = diff.rows[0].d_gold as string;
      const dCash = diff.rows[0].d_cash as string;
      if ((Number(dGold) !== 0 || Number(dCash) !== 0) && !dto.differenceNote?.trim()) {
        throw new BadRequestException(
          `Counted closing differs from expected (gold ${dGold} g, cash Rs ${dCash}) — a difference note is required`,
        );
      }
      await client.query(
        `UPDATE counter_sessions SET closed_by = $1, closed_at = now(), counted_gold = $2, counted_cash = $3, difference_note = $4 WHERE id = $5 AND company_id = $6`,
        [user.employeeId, dto.countedGold, dto.countedCash, dto.differenceNote ?? null, sessionId, user.companyId],
      );
      // Customer Visits (owner, 16 Dec 2026): shift end auto-closes
      // this session's open visits, marked auto.
      const autoClosedVisits = await client.query(
        `UPDATE customer_visits
            SET status = 'closed', closed_at = now(), closed_by = $3, auto_closed = true
          WHERE counter_session_id = $1 AND company_id = $2
            AND status = 'open' AND deleted_at IS NULL`,
        [sessionId, user.companyId, user.employeeId],
      );
      await this.audit.log(client, {
        companyId: user.companyId, branchId: s.branch_id, employeeId: user.employeeId, sessionId: user.sessionId,
        deviceId: user.deviceId, entityTable: 'counter_sessions', entityId: sessionId, action: 'counter_close',
        newValue: `counted gold ${dto.countedGold} g, cash Rs ${dto.countedCash}; difference gold ${dGold} g, cash Rs ${dCash}`,
        reason: dto.differenceNote ?? null,
      });
      const names = await client.query(
        `SELECT cc.name AS counter_name, b.name AS branch_name FROM cash_counters cc
          JOIN branches b ON b.id = cc.branch_id AND b.company_id = cc.company_id
         WHERE cc.id = $1 AND cc.company_id = $2`, [s.counter_id, user.companyId]);
      noteRows = await this.notifications.notify(client, 'counter_session_closed', {
        title: 'Counter session closed',
        body: `${names.rows[0]?.counter_name ?? 'Counter'} · ${names.rows[0]?.branch_name ?? ''}`,
        companyId: user.companyId,
        branchId: s.branch_id,
        entityTable: 'counter_sessions',
        entityId: sessionId,
        excludeEmployeeId: user.employeeId,
      });
      return {
        ok: true, difference: { gold: dGold, cash: dCash },
        autoClosedVisits: autoClosedVisits.rowCount ?? 0,
      };
    });
    await this.notifications.emit(noteRows);
    return result;
  }

  /** Manager verification of a closed session (right: counters.verify).
   *  The employee who closed the session cannot verify their own close
   *  (a '*' employee account may; the Owner portal has no Counters). */
  async verify(user: AuthedUser, sessionId: string, note?: string) {
    requireRight(user, 'counters.verify');
    return this.db.withTenant(user.companyId, async (client) => {
      const ses = await client.query('SELECT * FROM counter_sessions WHERE id = $1 AND company_id = $2 FOR UPDATE', [sessionId, user.companyId]);
      if (!ses.rows[0]) throw new NotFoundException('Session not found');
      const s = ses.rows[0];
      if (s.verified_at) {
        throw new BadRequestException('This session is already verified — verified sessions are final');
      }
      if (!s.closed_at) {
        throw new BadRequestException('This session is still open — it must be closed before it can be verified');
      }
      if (s.closed_by === user.employeeId && !hasRight(user, '*')) {
        throw new BadRequestException(
          'You closed this session, so you cannot verify it — another manager must verify it',
        );
      }
      const cleanNote = note?.trim() ? note.trim() : null;
      await client.query(
        'UPDATE counter_sessions SET verified_by = $1, verified_at = now(), verify_note = $2 WHERE id = $3 AND company_id = $4',
        [user.employeeId, cleanNote, sessionId, user.companyId],
      );
      await this.audit.log(client, {
        companyId: user.companyId, branchId: s.branch_id, employeeId: user.employeeId, sessionId: user.sessionId,
        deviceId: user.deviceId, entityTable: 'counter_sessions', entityId: sessionId, action: 'verify',
        newValue: cleanNote ? `Verified — ${cleanNote}` : 'Verified',
      });
      return { ok: true, state: 'verified' };
    });
  }

  /** Reject a pending verification: the close is undone and the session
   *  returns to OPEN for a recount (right: counters.verify, reason required). */
  async rejectVerification(user: AuthedUser, sessionId: string, reason: string) {
    requireRight(user, 'counters.verify');
    const cleanReason = reason?.trim();
    if (!cleanReason) throw new BadRequestException('A reason is required to reject the verification');
    return this.db.withTenant(user.companyId, async (client) => {
      const ses = await client.query('SELECT * FROM counter_sessions WHERE id = $1 AND company_id = $2 FOR UPDATE', [sessionId, user.companyId]);
      if (!ses.rows[0]) throw new NotFoundException('Session not found');
      const s = ses.rows[0];
      if (s.verified_at) {
        throw new BadRequestException('This session is already verified — verified sessions are final');
      }
      if (!s.closed_at) {
        throw new BadRequestException('This session is still open — only a closed session pending verification can be rejected');
      }
      try {
        await client.query(
          `UPDATE counter_sessions
              SET closed_by = NULL, closed_at = NULL, counted_gold = NULL, counted_cash = NULL, difference_note = NULL
            WHERE id = $1 AND company_id = $2`,
          [sessionId, user.companyId],
        );
      } catch (err: any) {
        // The one-open-session index: a newer session may have been opened
        // on this counter while this one awaited verification.
        if (err?.code === '23505') {
          throw new ConflictException('This counter already has an open session — it must be closed before this session can be re-opened');
        }
        throw err;
      }
      await this.audit.log(client, {
        companyId: user.companyId, branchId: s.branch_id, employeeId: user.employeeId, sessionId: user.sessionId,
        deviceId: user.deviceId, entityTable: 'counter_sessions', entityId: sessionId, action: 'reject_verification',
        newValue: 'Close rejected — session re-opened', reason: cleanReason,
      });
      return { ok: true, state: 'open' };
    });
  }
}
