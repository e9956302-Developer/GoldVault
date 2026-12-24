import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { AuditService } from '../audit/audit.service';
import { NumberingService } from '../numbering/numbering.service';
import { PostingService } from '../posting/posting.service';
import { summarizeAttendance, AttendanceStatus } from '../posting/hr.formula';
import { dAdd, dDiv, dMul, dNeg, dRound, dSub, MONEY_SCALE } from '../posting/dec';
import { AuthedUser } from '../auth/auth.types';
import { isManagementOnlyAccount, requireRight } from '../auth/rights';
import { resolveAccountBranch } from '../auth/branch-resolution';
import { assertCounterSessionLive, assertReferencesLive, lineReferences, ref, refs } from '../posting/deleted-reference.guard';
import { assertOwnCounterSession, mayUseAnyCounter } from '../counters/counter-binding';
import { planFlagEnabled } from '../subscriptions/plan-flags';
import { vDocDate, vPositive } from '../common/validate';

/**
 * HR foundation (spec sections 6.1-6.4): salary history (increments),
 * attendance (manual entry, biometric/CSV import by employee code, month
 * locks), salary advances (ADV — paid from a counter, deduction is manual at
 * payroll per the confirmed decision), and bonus entries (immediate-paid or
 * payable with salary). Payroll itself is batch 3.7.
 */
@Injectable()
export class HrService {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
    private readonly numbering: NumberingService,
    private readonly posting: PostingService,
  ) {}

  private ctx(user: AuthedUser, table: string) {
    return {
      companyId: user.companyId, employeeId: user.employeeId, sessionId: user.sessionId,
      deviceId: user.deviceId, entityTable: table,
    };
  }

  private monthStart(month: string): string {
    // month = 'YYYY-MM'
    return `${month}-01`;
  }

  // Tenant isolation: RLS is ENABLEd, not FORCEd, and the API connects as
  // table owner, so only these explicit company_id predicates isolate.
  private async assertBranch(client: any, user: AuthedUser, branchId: string) {
    // Single branch (owner, 16 Dec 2026): branch staff act only in
    // their one branch; Company Admin / management keep naming any
    // same-company branch across branches.
    resolveAccountBranch(user, branchId);
    await assertReferencesLive(client, user.companyId, [ref('branch', branchId)]);
    const res = await client.query(
      'SELECT id FROM branches WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL',
      [branchId, user.companyId]);
    if (!res.rows[0]) throw new NotFoundException('Branch not found');
  }

  private async assertEmployee(client: any, user: AuthedUser, employeeId: string) {
    await assertReferencesLive(client, user.companyId, [ref('employee', employeeId)]);
    const res = await client.query(
      'SELECT id, branch_id FROM employees WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL',
      [employeeId, user.companyId]);
    if (!res.rows[0]) throw new NotFoundException('Employee not found');
    return res.rows[0];
  }

  private async assertCounterSession(client: any, user: AuthedUser, sessionId?: string | null) {
    if (!sessionId) return;
    await assertCounterSessionLive(client, user.companyId, sessionId);
    await assertOwnCounterSession(client, user, sessionId);
    const res = await client.query(
      'SELECT id FROM counter_sessions WHERE id = $1 AND company_id = $2',
      [sessionId, user.companyId]);
    if (!res.rows[0]) throw new NotFoundException('Counter session not found');
  }

  private async assertMonthUnlocked(client: any, user: AuthedUser, branchId: string, date: string) {
    const month = `${date.slice(0, 7)}-01`;
    const lock = await client.query(
      'SELECT 1 FROM hr_month_locks WHERE branch_id = $1 AND month = $2 AND company_id = $3',
      [branchId, month, user.companyId]);
    if (lock.rows[0]) {
      throw new BadRequestException(`Attendance for ${date.slice(0, 7)} is locked (payroll finalised)`);
    }
  }

  // ---------------- Salary history / increments (6.1, 6.4) ----------------
  // Salary Setup upgrade (owner plan 15 Dec 2026, flat salary Option A):
  // all-employees overview + totals, entry edit/soft-delete/restore,
  // bulk increment with preview, paid-month protection, joining-date
  // guard. Action rights Add/Edit/Delete/Print/View ticked separately
  // (hr_payroll.salary_setup.<action>); legacy hr_payroll.salary keeps
  // granting every action so existing roles do not break. Revoke of the
  // specific action wins over legacy and grants.
  private requireSalaryAction(user: AuthedUser, action: 'view' | 'add' | 'edit' | 'delete' | 'restore' | 'print' | 'export') {
    const key = `hr_payroll.salary_setup.${action}`;
    const revoked = user.revokedRights ?? [];
    if (revoked.includes(key)) throw new ForbiddenException(`Missing right: ${key}`);
    if (user.modules && user.modules.length > 0 && !user.modules.includes('hr_payroll')) {
      throw new ForbiddenException("The hr_payroll module is not in your company's package");
    }
    if (user.isPlatform || isManagementOnlyAccount(user)) return; // Owner: management (D2)
    const rights = user.rights ?? [];
    const granted = rights.includes(key)
      || rights.includes('hr_payroll.salary_setup.manage')
      || rights.includes('hr_payroll.manage')
      || rights.includes('company_admin.manage')
      || (rights.includes('hr_payroll.salary') && !revoked.includes('hr_payroll.salary'))
      || (action === 'view' && rights.some((k) => k.startsWith('hr_payroll.salary_setup.') && !revoked.includes(k)));
    if (!granted) throw new ForbiddenException(`Missing right: ${key}`);
  }

  private isoDay(v: any): string {
    if (!v) return '';
    if (v instanceof Date) return v.toISOString().slice(0, 10);
    return String(v).slice(0, 10);
  }

  /** Payroll already prepared/finalised covering this employee in the
   * month of effectiveFrom. Paid payroll lines are never auto-changed;
   * the caller must confirm knowingly (confirmPaidMonth) to proceed. */
  private async paidMonthConflict(client: any, user: AuthedUser, employeeId: string, effectiveFrom: string) {
    const month = `${effectiveFrom.slice(0, 7)}-01`;
    const res = await client.query(
      `SELECT d.id, d.status, d.month, d.company_doc_no, l.monthly_salary, l.net_pay
         FROM payroll_documents d
         JOIN payroll_lines l ON l.payroll_id = d.id AND l.employee_id = $1
        WHERE d.company_id = $3 AND d.month = $2 AND d.deleted_at IS NULL
        LIMIT 1`, [employeeId, month, user.companyId]);
    if (!res.rows[0]) return null;
    const r = res.rows[0];
    return {
      code: 'PAID_MONTH', employeeId, month: effectiveFrom.slice(0, 7),
      payrollId: r.id, payrollStatus: r.status, payrollDocNo: r.company_doc_no ?? null,
      payrollMonthlySalary: r.monthly_salary, payrollNetPay: r.net_pay,
    };
  }

  private async assertSalaryDateAllowed(client: any, user: AuthedUser, employeeId: string,
    effectiveFrom: string, confirmPaidMonth?: boolean) {
    const emp = await client.query(
      'SELECT joining_date FROM employees WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL',
      [employeeId, user.companyId]);
    if (!emp.rows[0]) throw new NotFoundException('Employee not found');
    const joining = this.isoDay(emp.rows[0].joining_date);
    if (joining && effectiveFrom < joining) {
      throw new BadRequestException(`Salary cannot be effective before the joining date (${joining})`);
    }
    const conflict = await this.paidMonthConflict(client, user, employeeId, effectiveFrom);
    if (conflict && !confirmPaidMonth) {
      throw new ConflictException({
        ...conflict,
        message: `Payroll for ${conflict.month} is already ${conflict.payrollStatus === 'finalised' ? 'finalised (paid)' : 'prepared'} `
          + `with monthly salary Rs ${conflict.payrollMonthlySalary}. Saving this entry will not change that payroll. `
          + 'Confirm to proceed, or pick a later effective date.',
      });
    }
    return conflict;
  }

  async setSalary(user: AuthedUser, employeeId: string,
    dto: { monthlySalary: string; effectiveFrom: string; note?: string; confirmPaidMonth?: boolean }) {
    this.requireSalaryAction(user, 'add');
    // REQ-125: salary > 0. effectiveFrom is deliberately NOT run through
    // vDocDate — an increment can legitimately be effective in the future.
    dto.monthlySalary = dRound(vPositive(dto.monthlySalary, 'Monthly salary'), MONEY_SCALE);
    return this.db.withTenant(user.companyId, async (client) => {
      const empRow = await this.assertEmployee(client, user, employeeId);
      const conflict = await this.assertSalaryDateAllowed(client, user, employeeId, dto.effectiveFrom, dto.confirmPaidMonth);
      const prev = await client.query(
        `SELECT monthly_salary FROM salary_history
          WHERE employee_id = $1 AND company_id = $3 AND effective_from <= $2 AND deleted_at IS NULL
          ORDER BY effective_from DESC, created_at DESC LIMIT 1`, [employeeId, dto.effectiveFrom, user.companyId]);
      const res = await client.query(
        `INSERT INTO salary_history (company_id, employee_id, monthly_salary, effective_from, note, created_by)
         VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
        [user.companyId, employeeId, dto.monthlySalary, dto.effectiveFrom, dto.note ?? null, user.employeeId]);
      await this.audit.log(client, {
        ...this.ctx(user, 'salary_history'), branchId: empRow.branch_id, entityId: res.rows[0].id,
        action: 'create', oldValue: prev.rows[0]?.monthly_salary ?? null,
        newValue: `${dto.monthlySalary} from ${dto.effectiveFrom}`,
        reason: conflict ? `Confirmed over ${conflict.payrollStatus} payroll ${conflict.month}` : null,
      });
      return { id: res.rows[0].id, previousSalary: prev.rows[0]?.monthly_salary ?? null, paidMonth: conflict };
    });
  }

  async salaryHistory(user: AuthedUser, employeeId: string, includeDeleted = false) {
    this.requireSalaryAction(user, 'view');
    return this.db.withTenant(user.companyId, async (client) => {
      await this.assertEmployee(client, user, employeeId);
      const res = await client.query(
        `SELECT * FROM salary_history
          WHERE employee_id = $1 AND company_id = $2
            AND ($3::boolean OR deleted_at IS NULL)
          ORDER BY effective_from DESC, created_at DESC`,
        [employeeId, user.companyId, includeDeleted]);
      return res.rows.map((r: any) => ({
        ...r,
        effective_from: this.isoDay(r.effective_from),
        is_current: false, // filled below
      })).map((r: any, _i: number, all: any[]) => ({
        ...r,
        is_current: !r.deleted_at && r.effective_from <= new Date().toISOString().slice(0, 10)
          && all.find((x) => !x.deleted_at && x.effective_from <= new Date().toISOString().slice(0, 10))?.id === r.id,
      }));
    });
  }

  /** All-employees current salary table + summary totals (plan §1). */
  async salaryOverview(user: AuthedUser, filter: { branchId?: string; search?: string; sort?: string; includeInactive?: boolean } = {}) {
    this.requireSalaryAction(user, 'view');
    return this.db.withTenant(user.companyId, async (client) => {
      if (filter.branchId) await this.assertBranch(client, user, filter.branchId);
      const res = await client.query(
        `SELECT e.id AS employee_id, e.full_name, e.branch_id, b.name AS branch_name,
                e.designation, e.is_active, e.joining_date,
                (SELECT string_agg(r.name, ', ' ORDER BY r.name)
                   FROM employee_roles er JOIN roles r ON r.id = er.role_id
                  WHERE er.employee_id = e.id AND r.deleted_at IS NULL) AS roles,
                cur.id AS entry_id, cur.monthly_salary AS current_salary,
                cur.effective_from AS effective_since,
                prev.monthly_salary AS previous_salary
           FROM employees e
           LEFT JOIN branches b ON b.id = e.branch_id AND b.company_id = $2
           LEFT JOIN LATERAL (
             SELECT id, monthly_salary, effective_from FROM salary_history
              WHERE employee_id = e.id AND company_id = $2 AND deleted_at IS NULL
                AND effective_from <= CURRENT_DATE
              ORDER BY effective_from DESC, created_at DESC LIMIT 1) cur ON true
           LEFT JOIN LATERAL (
             SELECT monthly_salary FROM salary_history
              WHERE employee_id = e.id AND company_id = $2 AND deleted_at IS NULL
                AND (effective_from, created_at) < (cur.effective_from, (SELECT created_at FROM salary_history WHERE id = cur.id))
              ORDER BY effective_from DESC, created_at DESC LIMIT 1) prev ON cur.id IS NOT NULL
          WHERE e.company_id = $2 AND e.deleted_at IS NULL
            AND ($1::uuid IS NULL OR e.branch_id = $1)
            AND ($3::boolean OR e.is_active = true)
          ORDER BY e.full_name`,
        [filter.branchId ?? null, user.companyId, !!filter.includeInactive]);
      const rows = res.rows.map((r: any) => {
        const cur = r.current_salary !== null && r.current_salary !== undefined ? String(r.current_salary) : null;
        const prev = r.previous_salary !== null && r.previous_salary !== undefined ? String(r.previous_salary) : null;
        const incRs = cur !== null && prev !== null ? dSub(cur, prev, MONEY_SCALE) : null;
        const incPct = incRs !== null && prev !== null && Number(prev) !== 0
          ? dRound(dMul(dDiv(incRs, prev, 6), '100', 6), 2) : null;
        return {
          employee_id: r.employee_id, full_name: r.full_name,
          branch_id: r.branch_id, branch_name: r.branch_name ?? null,
          designation: r.designation ?? null, roles: r.roles ?? null,
          is_active: r.is_active, joining_date: r.joining_date ? this.isoDay(r.joining_date) : null,
          salary_set: cur !== null, entry_id: r.entry_id ?? null,
          current_salary: cur,
          effective_since: r.effective_since ? this.isoDay(r.effective_since) : null,
          previous_salary: prev, last_increment_rs: incRs, last_increment_pct: incPct,
        };
      });
      const withSalary = rows.filter((r: any) => r.salary_set);
      const total = withSalary.reduce((acc: string, r: any) => dAdd(acc, r.current_salary, MONEY_SCALE), '0.00');
      const summary = {
        employees_total: rows.length,
        employees_with_salary: withSalary.length,
        employees_without_salary: rows.length - withSalary.length,
        total_monthly_burden: total,
        average_salary: withSalary.length ? dRound(dDiv(total, String(withSalary.length), 6), 0) : null,
      };
      let out = rows;
      if (filter.search?.trim()) {
        const q = filter.search.trim().toLowerCase();
        out = out.filter((r: any) => [r.full_name, r.branch_name, r.designation, r.roles]
          .some((v: any) => String(v ?? '').toLowerCase().includes(q)));
      }
      if (filter.sort === 'salary_desc') out = [...out].sort((a: any, b: any) => Number(b.current_salary ?? -1) - Number(a.current_salary ?? -1));
      if (filter.sort === 'salary_asc') out = [...out].sort((a: any, b: any) => Number(a.current_salary ?? Infinity) - Number(b.current_salary ?? Infinity));
      return { rows: out, summary };
    });
  }

  private async loadSalaryEntry(client: any, user: AuthedUser, id: string, allowDeleted = false) {
    const res = await client.query(
      `SELECT s.*, e.branch_id, e.full_name AS employee_name
         FROM salary_history s JOIN employees e ON e.id = s.employee_id AND e.company_id = $2
        WHERE s.id = $1 AND s.company_id = $2 FOR UPDATE OF s`, [id, user.companyId]);
    if (!res.rows[0] || (!allowDeleted && res.rows[0].deleted_at)) {
      throw new NotFoundException('Salary entry not found');
    }
    return res.rows[0];
  }

  async getSalaryEntry(user: AuthedUser, id: string) {
    this.requireSalaryAction(user, 'view');
    return this.db.withTenant(user.companyId, async (client) => {
      const e = await this.loadSalaryEntry(client, user, id, true);
      return { ...e, effective_from: this.isoDay(e.effective_from) };
    });
  }

  async updateSalaryEntry(user: AuthedUser, id: string,
    dto: { monthlySalary: string; effectiveFrom: string; note?: string; confirmPaidMonth?: boolean }) {
    this.requireSalaryAction(user, 'edit');
    dto.monthlySalary = dRound(vPositive(dto.monthlySalary, 'Monthly salary'), MONEY_SCALE);
    return this.db.withTenant(user.companyId, async (client) => {
      const entry = await this.loadSalaryEntry(client, user, id);
      const oldFrom = this.isoDay(entry.effective_from);
      // Paid-month check on both the old and new effective months.
      let conflict = await this.assertSalaryDateAllowed(client, user, entry.employee_id, dto.effectiveFrom, dto.confirmPaidMonth);
      if (!conflict && oldFrom.slice(0, 7) !== dto.effectiveFrom.slice(0, 7)) {
        conflict = await this.assertSalaryDateAllowed(client, user, entry.employee_id, oldFrom, dto.confirmPaidMonth);
      }
      const before = { monthly_salary: String(entry.monthly_salary), effective_from: oldFrom, note: entry.note ?? '' };
      const after = { monthly_salary: dto.monthlySalary, effective_from: dto.effectiveFrom, note: dto.note ?? '' };
      await client.query(
        `UPDATE salary_history SET monthly_salary = $1, effective_from = $2, note = $3,
                updated_at = now(), updated_by = $4
          WHERE id = $5 AND company_id = $6`,
        [dto.monthlySalary, dto.effectiveFrom, dto.note ?? null, user.employeeId, id, user.companyId]);
      await this.audit.logDiff(client, {
        ...this.ctx(user, 'salary_history'), branchId: entry.branch_id, entityId: id,
      }, before, after, ['monthly_salary', 'effective_from', 'note']);
      return { id, paidMonth: conflict };
    });
  }

  async deleteSalaryEntry(user: AuthedUser, id: string, reason: string, confirmPaidMonth?: boolean) {
    this.requireSalaryAction(user, 'delete');
    if (!reason?.trim()) throw new BadRequestException('A reason is required to delete a salary entry');
    return this.db.withTenant(user.companyId, async (client) => {
      const entry = await this.loadSalaryEntry(client, user, id);
      const conflict = await this.assertSalaryDateAllowed(
        client, user, entry.employee_id, this.isoDay(entry.effective_from), confirmPaidMonth);
      await client.query(
        `UPDATE salary_history SET deleted_at = now(), deleted_by = $2, delete_reason = $3
          WHERE id = $1 AND company_id = $4`,
        [id, user.employeeId, reason.trim(), user.companyId]);
      await this.audit.log(client, {
        ...this.ctx(user, 'salary_history'), branchId: entry.branch_id, entityId: id,
        action: 'delete', oldValue: `${entry.monthly_salary} from ${this.isoDay(entry.effective_from)}`,
        reason: reason.trim(),
      });
      // Current falls back to the previous live entry automatically —
      // current/payroll picks exclude deleted rows.
      const cur = await client.query(
        `SELECT monthly_salary, effective_from FROM salary_history
          WHERE employee_id = $1 AND company_id = $2 AND deleted_at IS NULL AND effective_from <= CURRENT_DATE
          ORDER BY effective_from DESC, created_at DESC LIMIT 1`, [entry.employee_id, user.companyId]);
      return {
        id, deleted: true, paidMonth: conflict,
        currentSalary: cur.rows[0]?.monthly_salary ?? null,
        currentSince: cur.rows[0] ? this.isoDay(cur.rows[0].effective_from) : null,
      };
    });
  }

  async restoreSalaryEntry(user: AuthedUser, id: string, confirmPaidMonth?: boolean) {
    this.requireSalaryAction(user, 'restore');
    return this.db.withTenant(user.companyId, async (client) => {
      const entry = await this.loadSalaryEntry(client, user, id, true);
      if (!entry.deleted_at) throw new NotFoundException('Deleted salary entry not found');
      await assertReferencesLive(client, user.companyId, [ref('branch', entry.branch_id), ref('employee', entry.employee_id)]);
      const conflict = await this.assertSalaryDateAllowed(
        client, user, entry.employee_id, this.isoDay(entry.effective_from), confirmPaidMonth);
      await client.query(
        `UPDATE salary_history SET deleted_at = NULL, deleted_by = NULL, delete_reason = NULL
          WHERE id = $1 AND company_id = $2`, [id, user.companyId]);
      await this.audit.log(client, {
        ...this.ctx(user, 'salary_history'), branchId: entry.branch_id, entityId: id,
        action: 'restore', newValue: `${entry.monthly_salary} from ${this.isoDay(entry.effective_from)}`,
      });
      return { id, restored: true, paidMonth: conflict };
    });
  }

  /** Bulk increment (plan §3): preview old -> new per employee, then
   * apply in one transaction — one entry per employee, audit-logged.
   * Employees with no salary effective at the date are skipped with a
   * reason, never silently given a made-up base. */
  async bulkIncrement(user: AuthedUser, dto: {
    employeeIds?: string[]; branchId?: string; mode: 'percent' | 'amount';
    value: string; effectiveFrom: string; note?: string;
    preview?: boolean; confirmPaidMonth?: boolean;
  }) {
    this.requireSalaryAction(user, 'add');
    dto.value = vPositive(dto.value, dto.mode === 'percent' ? 'Increase %' : 'Increase amount');
    if (dto.mode === 'percent' && Number(dto.value) > 1000) {
      throw new BadRequestException('Increase % looks too large — check the value');
    }
    return this.db.withTenant(user.companyId, async (client) => {
      if (dto.branchId) await this.assertBranch(client, user, dto.branchId);
      const ids = [...new Set(dto.employeeIds ?? [])];
      const emps = await client.query(
        `SELECT e.id, e.full_name, e.branch_id, e.joining_date,
                (SELECT monthly_salary FROM salary_history
                  WHERE employee_id = e.id AND company_id = $4 AND deleted_at IS NULL
                    AND effective_from <= $3
                  ORDER BY effective_from DESC, created_at DESC LIMIT 1) AS base_salary
           FROM employees e
          WHERE e.company_id = $4 AND e.deleted_at IS NULL AND e.is_active = true
            AND ($1::uuid[] IS NULL OR e.id = ANY($1))
            AND ($2::uuid IS NULL OR e.branch_id = $2)
          ORDER BY e.full_name`,
        [ids.length ? ids : null, dto.branchId ?? null, dto.effectiveFrom, user.companyId]);
      if (ids.length && emps.rows.length !== ids.length) {
        throw new NotFoundException('One or more employees were not found in this company');
      }
      const planned: any[] = [];
      const skipped: any[] = [];
      const conflicts: any[] = [];
      for (const e of emps.rows) {
        if (e.base_salary === null || e.base_salary === undefined) {
          skipped.push({ employee_id: e.id, full_name: e.full_name, reason: 'No salary set yet' });
          continue;
        }
        const joining = this.isoDay(e.joining_date);
        if (joining && dto.effectiveFrom < joining) {
          skipped.push({ employee_id: e.id, full_name: e.full_name, reason: `Effective before joining date (${joining})` });
          continue;
        }
        const oldSalary = String(e.base_salary);
        const increase = dto.mode === 'percent'
          ? dRound(dDiv(dMul(oldSalary, dto.value, 6), '100', 6), 0)
          : dRound(dto.value, 0);
        const newSalary = dAdd(oldSalary, increase, MONEY_SCALE);
        const conflict = await this.paidMonthConflict(client, user, e.id, dto.effectiveFrom);
        if (conflict) conflicts.push({ ...conflict, full_name: e.full_name });
        planned.push({
          employee_id: e.id, full_name: e.full_name, branch_id: e.branch_id,
          old_salary: oldSalary, increase_rs: increase, new_salary: newSalary,
          effective_from: dto.effectiveFrom, paid_month: conflict,
        });
      }
      if (dto.preview) {
        return { preview: true, rows: planned, skipped, paidMonthConflicts: conflicts };
      }
      if (conflicts.length && !dto.confirmPaidMonth) {
        throw new ConflictException({
          code: 'PAID_MONTH', paidMonthConflicts: conflicts,
          message: `Payroll for ${dto.effectiveFrom.slice(0, 7)} is already prepared/finalised for `
            + `${conflicts.length} employee(s). Applying will not change that payroll. Confirm to proceed, or pick a later effective date.`,
        });
      }
      const applied: any[] = [];
      for (const p of planned) {
        const res = await client.query(
          `INSERT INTO salary_history (company_id, employee_id, monthly_salary, effective_from, note, created_by)
           VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
          [user.companyId, p.employee_id, p.new_salary, dto.effectiveFrom,
           dto.note ?? `Bulk increment ${dto.mode === 'percent' ? `${dto.value}%` : `Rs ${dto.value}`}`,
           user.employeeId]);
        await this.audit.log(client, {
          ...this.ctx(user, 'salary_history'), branchId: p.branch_id, entityId: res.rows[0].id,
          action: 'create', oldValue: p.old_salary,
          newValue: `${p.new_salary} from ${dto.effectiveFrom} (bulk increment +${p.increase_rs})`,
          reason: p.paid_month ? `Confirmed over ${p.paid_month.payrollStatus} payroll ${p.paid_month.month}` : null,
        });
        applied.push({ ...p, entry_id: res.rows[0].id });
      }
      return { preview: false, applied, skipped, paidMonthConflicts: conflicts };
    });
  }

  // ---------------- Attendance (6.2) ----------------
  async upsertAttendance(user: AuthedUser, dto: { branchId: string; entries: any[]; source?: string }) {
    requireRight(user, 'hr_payroll.attendance');
    return this.db.withTenant(user.companyId, async (client) => {
      await this.assertBranch(client, user, dto.branchId);
      let written = 0;
      for (const entry of dto.entries ?? []) {
        await this.assertEmployee(client, user, entry.employeeId);
        await this.assertMonthUnlocked(client, user, dto.branchId, entry.date);
        // The conflict target is (employee_id, att_date) with no company in
        // it: the WHERE on DO UPDATE stops a foreign company's row for the
        // same employee/date from being overwritten.
        const res = await client.query(
          `INSERT INTO attendance_records (company_id, branch_id, employee_id, att_date, status, in_time, out_time, note, source)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
           ON CONFLICT (employee_id, att_date)
           DO UPDATE SET status = EXCLUDED.status, in_time = EXCLUDED.in_time, out_time = EXCLUDED.out_time,
                         note = EXCLUDED.note, source = EXCLUDED.source, branch_id = EXCLUDED.branch_id
           WHERE attendance_records.company_id = EXCLUDED.company_id
           RETURNING id`,
          [user.companyId, dto.branchId, entry.employeeId, entry.date, entry.status,
           entry.inTime ?? null, entry.outTime ?? null, entry.note ?? null, dto.source ?? 'manual']);
        if (!res.rows[0]) throw new NotFoundException('Employee not found');
        written += 1;
      }
      await this.audit.log(client, {
        ...this.ctx(user, 'attendance_records'), branchId: dto.branchId, entityId: dto.branchId,
        action: 'edit', newValue: `${written} attendance entries (${dto.source ?? 'manual'})`,
      });
      return { written };
    });
  }

  async importAttendance(user: AuthedUser, dto: { branchId: string; rows: any[] }) {
    requireRight(user, 'hr_payroll.attendance');
    // Biometric / machine import is an Enterprise-plan flag inside HR
    // (REQ-147); manual attendance entry is not flag-gated.
    if (!(await planFlagEnabled(this.db, user.companyId, 'biometric_import'))) {
      throw new BadRequestException('Attendance import is available on the Enterprise package.');
    }
    return this.db.withTenant(user.companyId, async (client) => {
      await this.assertBranch(client, user, dto.branchId);
      const entries: any[] = [];
      const unmatched: string[] = [];
      for (const row of dto.rows ?? []) {
        // Biometric codes are only unique inside a company: match strictly
        // within the caller's own employees, never another company's.
        const emp = await client.query(
          'SELECT id FROM employees WHERE employee_code = $1 AND company_id = $2 AND deleted_at IS NULL',
          [row.employeeCode, user.companyId]);
        if (!emp.rows[0]) { unmatched.push(row.employeeCode); continue; }
        entries.push({
          employeeId: emp.rows[0].id, date: row.date, status: row.status,
          inTime: row.inTime, outTime: row.outTime, note: row.note,
        });
      }
      let written = 0;
      for (const entry of entries) {
        await this.assertMonthUnlocked(client, user, dto.branchId, entry.date);
        const res = await client.query(
          `INSERT INTO attendance_records (company_id, branch_id, employee_id, att_date, status, in_time, out_time, note, source)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'import')
           ON CONFLICT (employee_id, att_date)
           DO UPDATE SET status = EXCLUDED.status, in_time = EXCLUDED.in_time, out_time = EXCLUDED.out_time,
                         note = EXCLUDED.note, source = 'import', branch_id = EXCLUDED.branch_id
           WHERE attendance_records.company_id = EXCLUDED.company_id
           RETURNING id`,
          [user.companyId, dto.branchId, entry.employeeId, entry.date, entry.status,
           entry.inTime ?? null, entry.outTime ?? null, entry.note ?? null]);
        if (!res.rows[0]) throw new NotFoundException('Employee not found');
        written += 1;
      }
      await this.audit.log(client, {
        ...this.ctx(user, 'attendance_records'), branchId: dto.branchId, entityId: dto.branchId,
        action: 'edit', newValue: `import: ${written} entries, ${unmatched.length} unmatched codes`,
      });
      return { written, unmatched };
    });
  }

  async monthlySummary(user: AuthedUser, branchId: string, month: string) {
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT e.id AS employee_id, e.full_name, a.status
           FROM employees e
           LEFT JOIN attendance_records a
             ON a.employee_id = e.id AND a.branch_id = $1 AND a.company_id = $3
            AND a.att_date >= $2::date AND a.att_date < ($2::date + INTERVAL '1 month')
          WHERE e.branch_id = $1 AND e.company_id = $3 AND e.deleted_at IS NULL AND e.is_active = true
          ORDER BY e.full_name, a.att_date`,
        [branchId, this.monthStart(month), user.companyId]);
      const byEmployee = new Map<string, { employeeId: string; fullName: string; statuses: AttendanceStatus[] }>();
      for (const row of res.rows) {
        if (!byEmployee.has(row.employee_id)) {
          byEmployee.set(row.employee_id, { employeeId: row.employee_id, fullName: row.full_name, statuses: [] });
        }
        if (row.status) byEmployee.get(row.employee_id)!.statuses.push(row.status);
      }
      return [...byEmployee.values()].map((e) => ({
        employeeId: e.employeeId, fullName: e.fullName, ...summarizeAttendance(e.statuses),
      }));
    });
  }

  /** Day-by-day attendance rows for a branch+month (TX.7 follow-up): the
   * monthly summary alone cannot show WHICH days an entry covers, and a
   * correction should never be typed blind. */
  async dailyRecords(user: AuthedUser, branchId: string, month: string) {
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT a.employee_id, e.full_name, a.att_date, a.status, a.in_time, a.out_time, a.note, a.source
           FROM attendance_records a JOIN employees e ON e.id = a.employee_id
          WHERE a.branch_id = $1 AND a.company_id = $3 AND e.company_id = $3
            AND a.att_date >= $2::date AND a.att_date < ($2::date + INTERVAL '1 month')
          ORDER BY e.full_name, a.att_date`,
        [branchId, this.monthStart(month), user.companyId],
      );
      return res.rows;
    });
  }

  async monthLockState(user: AuthedUser, branchId: string, month: string) {
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        'SELECT 1 FROM hr_month_locks WHERE branch_id = $1 AND month = $2 AND company_id = $3',
        [branchId, this.monthStart(month), user.companyId],
      );
      return { locked: res.rows.length > 0 };
    });
  }

  async setMonthLock(user: AuthedUser, dto: { branchId: string; month: string; locked: boolean }) {
    return this.db.withTenant(user.companyId, async (client) => {
      await this.assertBranch(client, user, dto.branchId);
      if (dto.locked) {
        requireRight(user, 'hr_payroll.attendance');
        await client.query(
          `INSERT INTO hr_month_locks (company_id, branch_id, month, locked_by) VALUES ($1,$2,$3,$4)
           ON CONFLICT (branch_id, month) DO NOTHING`,
          [user.companyId, dto.branchId, this.monthStart(dto.month), user.employeeId]);
      } else {
        // Unlocking a finalised month needs the HR override right (spec 6.2).
        requireRight(user, 'hr_payroll.override');
        await client.query('DELETE FROM hr_month_locks WHERE branch_id = $1 AND month = $2 AND company_id = $3',
          [dto.branchId, this.monthStart(dto.month), user.companyId]);
      }
      await this.audit.log(client, {
        ...this.ctx(user, 'hr_month_locks'), branchId: dto.branchId, entityId: dto.branchId,
        action: 'edit', newValue: `${dto.month} ${dto.locked ? 'locked' : 'UNLOCKED (override)'}`,
      });
      return { branchId: dto.branchId, month: dto.month, locked: dto.locked };
    });
  }

  // ---------------- Advances (6.3) ----------------
  async createAdvance(user: AuthedUser, dto: any) {
    requireRight(user, 'hr_payroll.advance');
    // REQ-125: advance amount > 0.
    vDocDate(dto.docDate, 'Date');
    dto.amount = vPositive(dto.amount, 'Advance amount');
    return this.db.withTenant(user.companyId, async (client) => {
      await this.assertBranch(client, user, dto.branchId);
      await this.assertEmployee(client, user, dto.employeeId);
      await this.assertCounterSession(client, user, dto.counterSessionId);
      const doc = await client.query(
        `INSERT INTO advance_documents (company_id, branch_id, employee_id, doc_date, amount, counter_session_id, reason, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
        [user.companyId, dto.branchId, dto.employeeId, dto.docDate, dto.amount,
         dto.counterSessionId ?? null, dto.reason ?? null, user.employeeId]);
      await this.audit.log(client, { ...this.ctx(user, 'advance_documents'), branchId: dto.branchId, entityId: doc.rows[0].id, action: 'create' });
      return { id: doc.rows[0].id, status: 'draft' };
    });
  }

  async postAdvance(user: AuthedUser, id: string) {
    requireRight(user, 'hr_payroll.advance');
    return this.db.withTenant(user.companyId, async (client) => {
      const docRes = await client.query('SELECT * FROM advance_documents WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL FOR UPDATE', [id, user.companyId]);
      const doc = docRes.rows[0];
      if (!doc) throw new NotFoundException('Document not found');
      if (doc.status !== 'draft') throw new BadRequestException('Only a draft can be posted');
      await assertReferencesLive(client, user.companyId, [ref('branch', doc.branch_id), ref('employee', doc.employee_id)]);
      await assertCounterSessionLive(client, user.companyId, doc.counter_session_id);
      const branch = await client.query('SELECT code FROM branches WHERE id = $1 AND company_id = $2', [doc.branch_id, user.companyId]);
      if (!branch.rows[0]) throw new NotFoundException('Branch not found');
      await this.assertCounterSession(client, user, doc.counter_session_id);
      const numbers = await this.numbering.allocate(client, {
        companyId: user.companyId, branchId: doc.branch_id, branchCode: branch.rows[0].code,
        docType: 'ADV', year: new Date(doc.doc_date).getFullYear(),
      });
      if (doc.counter_session_id) {
        await this.posting.applyCounterMovement(client, {
          companyId: user.companyId, employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user), sessionId: doc.counter_session_id, entityTable: 'advance_documents',
          entityId: id, documentNo: numbers.companyDocNo, dGold: '0', dAmount: dNeg(doc.amount, MONEY_SCALE),
        });
      }
      await client.query(
        "UPDATE advance_documents SET status = 'posted', company_doc_no = $1, branch_serial_no = $2 WHERE id = $3 AND company_id = $4",
        [numbers.companyDocNo, numbers.branchSerialNo, id, user.companyId]);
      await this.audit.log(client, {
        ...this.ctx(user, 'advance_documents'), branchId: doc.branch_id, entityId: id, action: 'post',
        documentNo: numbers.companyDocNo, newValue: `advance ${doc.amount}`,
      });
      return { id, ...numbers };
    });
  }

  async outstandingAdvances(user: AuthedUser, branchId?: string) {
    return this.db.withTenant(user.companyId, async (client) => {
      // Outstanding = posted advances minus deductions in finalised payrolls.
      const res = await client.query(
        `SELECT e.id AS employee_id, e.full_name,
                COALESCE((SELECT SUM(a.amount) FROM advance_documents a
                           WHERE a.employee_id = e.id AND a.company_id = $2 AND a.status = 'posted' AND a.deleted_at IS NULL
                             AND ($1::uuid IS NULL OR a.branch_id = $1)),0)
                - COALESCE((SELECT SUM(l.advance_deduction) FROM payroll_lines l
                             JOIN payroll_documents d ON d.id = l.payroll_id
                             WHERE l.employee_id = e.id AND d.company_id = $2 AND d.status = 'finalised' AND d.deleted_at IS NULL
                               AND ($1::uuid IS NULL OR d.branch_id = $1)),0) AS outstanding
           FROM employees e
          WHERE e.deleted_at IS NULL AND e.company_id = $2
          ORDER BY e.full_name`, [branchId ?? null, user.companyId]);
      return res.rows.filter((r: any) => Number(r.outstanding) !== 0);
    });
  }

  // ---- DC.2: advances list / view-one / draft edit / draft delete / restore ----
  // Advances are documents with a draft state; a posted advance has no
  // Return (spec: ADV has none) and is corrected through payroll deductions.

  async listAdvances(user: AuthedUser, filter: { branchId?: string; employeeId?: string; status?: string; deleted?: boolean } = {}) {
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT d.*, e.full_name AS employee_name
           FROM advance_documents d JOIN employees e ON e.id = d.employee_id
          WHERE d.company_id = $5 AND e.company_id = $5
            AND ($4::boolean AND d.deleted_at IS NOT NULL OR NOT $4::boolean AND d.deleted_at IS NULL)
            AND ($1::uuid IS NULL OR d.branch_id = $1)
            AND ($2::uuid IS NULL OR d.employee_id = $2)
            AND ($3::text IS NULL OR d.status = $3)
          ORDER BY d.created_at DESC LIMIT 10000`,
        [filter.branchId ?? null, filter.employeeId ?? null, filter.status ?? null, !!filter.deleted, user.companyId]);
      return res.rows;
    });
  }

  async getAdvance(user: AuthedUser, id: string) {
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT d.*, e.full_name AS employee_name
           FROM advance_documents d JOIN employees e ON e.id = d.employee_id
          WHERE d.id = $1 AND d.company_id = $2 AND e.company_id = $2 AND d.deleted_at IS NULL`,
        [id, user.companyId]);
      if (!res.rows[0]) throw new NotFoundException('Document not found');
      return res.rows[0];
    });
  }

  private async loadDraftAdvance(client: any, user: AuthedUser, id: string) {
    const doc = await client.query(
      'SELECT * FROM advance_documents WHERE id = $1 AND company_id = $2 FOR UPDATE', [id, user.companyId]);
    if (!doc.rows[0] || doc.rows[0].deleted_at) throw new NotFoundException('Document not found');
    if (doc.rows[0].status !== 'draft') {
      throw new BadRequestException('Only a draft can be changed — a posted advance has no Return document; it is settled through payroll deductions');
    }
    return doc.rows[0];
  }

  async updateAdvance(user: AuthedUser, id: string, dto: any) {
    requireRight(user, 'hr_payroll.advance');
    vDocDate(dto.docDate, 'Date');
    dto.amount = vPositive(dto.amount, 'Advance amount');
    return this.db.withTenant(user.companyId, async (client) => {
      const doc = await this.loadDraftAdvance(client, user, id);
      await this.assertEmployee(client, user, dto.employeeId);
      await this.assertCounterSession(client, user, dto.counterSessionId);
      await client.query(
        `UPDATE advance_documents SET employee_id = $1, doc_date = $2, amount = $3,
                counter_session_id = $4, reason = $5
          WHERE id = $6 AND company_id = $7`,
        [dto.employeeId, dto.docDate, dto.amount, dto.counterSessionId ?? null, dto.reason ?? null, id, user.companyId]);
      await this.audit.log(client, {
        ...this.ctx(user, 'advance_documents'), branchId: doc.branch_id, entityId: id, action: 'update',
        newValue: `draft edited: advance ${dto.amount} on ${dto.docDate}`,
      });
      return { id, status: 'draft' };
    });
  }

  async deleteAdvance(user: AuthedUser, id: string, reason: string) {
    requireRight(user, 'hr_payroll.advance');
    if (!reason?.trim()) throw new BadRequestException('A reason is required to delete a document');
    return this.db.withTenant(user.companyId, async (client) => {
      const doc = await this.loadDraftAdvance(client, user, id);
      await client.query(
        'UPDATE advance_documents SET deleted_at = now(), deleted_by = $2, delete_reason = $3 WHERE id = $1 AND company_id = $4',
        [id, user.employeeId, reason, user.companyId]);
      await this.audit.log(client, {
        ...this.ctx(user, 'advance_documents'), branchId: doc.branch_id, entityId: id, action: 'delete', newValue: reason,
      });
      return { id, deleted: true };
    });
  }

  async restoreAdvance(user: AuthedUser, id: string) {
    requireRight(user, 'hr_payroll.advance');
    return this.db.withTenant(user.companyId, async (client) => {
      const doc = await client.query(
        'SELECT * FROM advance_documents WHERE id = $1 AND company_id = $2 FOR UPDATE', [id, user.companyId]);
      if (!doc.rows[0] || !doc.rows[0].deleted_at) throw new NotFoundException('Deleted document not found');
      await assertReferencesLive(client, user.companyId, [ref('branch', doc.rows[0].branch_id), ref('employee', doc.rows[0].employee_id)]);
      await client.query(
        'UPDATE advance_documents SET deleted_at = NULL, deleted_by = NULL, delete_reason = NULL WHERE id = $1 AND company_id = $2',
        [id, user.companyId]);
      await this.audit.log(client, {
        ...this.ctx(user, 'advance_documents'), branchId: doc.rows[0].branch_id, entityId: id, action: 'restore',
      });
      return { id, restored: true };
    });
  }

  // ---------------- Bonuses (6.4) ----------------
  async createBonus(user: AuthedUser, dto: any) {
    requireRight(user, 'hr_payroll.bonus');
    // REQ-125: bonus amount > 0.
    vDocDate(dto.bonusDate, 'Bonus date');
    dto.amount = vPositive(dto.amount, 'Bonus amount');
    return this.db.withTenant(user.companyId, async (client) => {
      await this.assertBranch(client, user, dto.branchId);
      await this.assertEmployee(client, user, dto.employeeId);
      await this.assertCounterSession(client, user, dto.payMode === 'immediate' ? dto.counterSessionId : null);
      const res = await client.query(
        `INSERT INTO bonus_entries (company_id, branch_id, employee_id, bonus_date, occasion, amount, pay_mode, counter_session_id, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
        [user.companyId, dto.branchId, dto.employeeId, dto.bonusDate, dto.occasion ?? null, dto.amount,
         dto.payMode, dto.payMode === 'immediate' ? (dto.counterSessionId ?? null) : null, user.employeeId]);
      const id: string = res.rows[0].id;
      if (dto.payMode === 'immediate' && dto.counterSessionId) {
        await this.posting.applyCounterMovement(client, {
          companyId: user.companyId, employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user), sessionId: dto.counterSessionId, entityTable: 'bonus_entries',
          entityId: id, documentNo: null, dGold: '0', dAmount: dNeg(dto.amount, MONEY_SCALE),
        });
      }
      await this.audit.log(client, {
        ...this.ctx(user, 'bonus_entries'), branchId: dto.branchId, entityId: id, action: 'create',
        newValue: `bonus ${dto.amount} (${dto.payMode})`,
      });
      return { id };
    });
  }

  // ---- DC.2: bonus list / view-one / edit of UNPOSTED bonuses ----
  // A bonus is posted once money has moved for it: a with-salary bonus
  // consumed by a payroll, or an immediate bonus paid out of a counter
  // session at creation. Posted bonuses are locked — the money trail must
  // not be rewritten; unposted ones can be edited, deleted and restored.

  private bonusPosted(bonus: any): boolean {
    return bonus.consumed_by_payroll_id !== null
      || (bonus.pay_mode === 'immediate' && bonus.counter_session_id !== null);
  }

  async listBonuses(user: AuthedUser, filter: { branchId?: string; employeeId?: string; deleted?: boolean } = {}) {
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT b.*, e.full_name AS employee_name,
                (b.consumed_by_payroll_id IS NOT NULL
                 OR (b.pay_mode = 'immediate' AND b.counter_session_id IS NOT NULL)) AS is_posted
           FROM bonus_entries b JOIN employees e ON e.id = b.employee_id
          WHERE b.company_id = $4 AND e.company_id = $4
            AND ($3::boolean AND b.deleted_at IS NOT NULL OR NOT $3::boolean AND b.deleted_at IS NULL)
            AND ($1::uuid IS NULL OR b.branch_id = $1)
            AND ($2::uuid IS NULL OR b.employee_id = $2)
          ORDER BY b.bonus_date DESC, b.created_at DESC LIMIT 10000`,
        [filter.branchId ?? null, filter.employeeId ?? null, !!filter.deleted, user.companyId]);
      return res.rows;
    });
  }

  async getBonus(user: AuthedUser, id: string) {
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT b.*, e.full_name AS employee_name,
                (b.consumed_by_payroll_id IS NOT NULL
                 OR (b.pay_mode = 'immediate' AND b.counter_session_id IS NOT NULL)) AS is_posted
           FROM bonus_entries b JOIN employees e ON e.id = b.employee_id
          WHERE b.id = $1 AND b.company_id = $2 AND e.company_id = $2 AND b.deleted_at IS NULL`,
        [id, user.companyId]);
      if (!res.rows[0]) throw new NotFoundException('Bonus not found');
      return res.rows[0];
    });
  }

  private async loadUnpostedBonus(client: any, user: AuthedUser, id: string) {
    const res = await client.query(
      'SELECT * FROM bonus_entries WHERE id = $1 AND company_id = $2 FOR UPDATE', [id, user.companyId]);
    if (!res.rows[0] || res.rows[0].deleted_at) throw new NotFoundException('Bonus not found');
    if (this.bonusPosted(res.rows[0])) {
      throw new BadRequestException('This bonus has already been paid (counter payment made or consumed by a payroll) and cannot be changed');
    }
    return res.rows[0];
  }

  async updateBonus(user: AuthedUser, id: string, dto: any) {
    requireRight(user, 'hr_payroll.bonus');
    vDocDate(dto.bonusDate, 'Bonus date');
    dto.amount = vPositive(dto.amount, 'Bonus amount');
    return this.db.withTenant(user.companyId, async (client) => {
      const bonus = await this.loadUnpostedBonus(client, user, id);
      // Mirror create semantics exactly: the counter session is kept only
      // for immediate bonuses, and choosing one pays the (new) amount out
      // of that counter at edit time — after which the bonus is posted.
      const counterSessionId = dto.payMode === 'immediate' ? (dto.counterSessionId ?? null) : null;
      await this.assertCounterSession(client, user, counterSessionId);
      await client.query(
        `UPDATE bonus_entries SET bonus_date = $1, occasion = $2, amount = $3, pay_mode = $4,
                counter_session_id = $5
          WHERE id = $6 AND company_id = $7`,
        [dto.bonusDate, dto.occasion ?? null, dto.amount, dto.payMode, counterSessionId, id, user.companyId]);
      if (dto.payMode === 'immediate' && counterSessionId) {
        await this.posting.applyCounterMovement(client, {
          companyId: user.companyId, employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user), sessionId: counterSessionId, entityTable: 'bonus_entries',
          entityId: id, documentNo: null, dGold: '0', dAmount: dNeg(dto.amount, MONEY_SCALE),
        });
      }
      await this.audit.log(client, {
        ...this.ctx(user, 'bonus_entries'), branchId: bonus.branch_id, entityId: id, action: 'update',
        oldValue: `bonus ${bonus.amount} (${bonus.pay_mode})`,
        newValue: `bonus ${dto.amount} (${dto.payMode})`,
      });
      return { id };
    });
  }

  async deleteBonus(user: AuthedUser, id: string, reason: string) {
    requireRight(user, 'hr_payroll.bonus');
    if (!reason?.trim()) throw new BadRequestException('A reason is required to delete a bonus');
    return this.db.withTenant(user.companyId, async (client) => {
      const bonus = await this.loadUnpostedBonus(client, user, id);
      await client.query(
        'UPDATE bonus_entries SET deleted_at = now(), deleted_by = $2, delete_reason = $3 WHERE id = $1 AND company_id = $4',
        [id, user.employeeId, reason, user.companyId]);
      await this.audit.log(client, {
        ...this.ctx(user, 'bonus_entries'), branchId: bonus.branch_id, entityId: id, action: 'delete', newValue: reason,
      });
      return { id, deleted: true };
    });
  }

  async restoreBonus(user: AuthedUser, id: string) {
    requireRight(user, 'hr_payroll.bonus');
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        'SELECT * FROM bonus_entries WHERE id = $1 AND company_id = $2 FOR UPDATE', [id, user.companyId]);
      if (!res.rows[0] || !res.rows[0].deleted_at) throw new NotFoundException('Deleted bonus not found');
      await assertReferencesLive(client, user.companyId, [ref('branch', res.rows[0].branch_id), ref('employee', res.rows[0].employee_id)]);
      await client.query(
        'UPDATE bonus_entries SET deleted_at = NULL, deleted_by = NULL, delete_reason = NULL WHERE id = $1 AND company_id = $2',
        [id, user.companyId]);
      await this.audit.log(client, {
        ...this.ctx(user, 'bonus_entries'), branchId: res.rows[0].branch_id, entityId: id, action: 'restore',
      });
      return { id, restored: true };
    });
  }
}
