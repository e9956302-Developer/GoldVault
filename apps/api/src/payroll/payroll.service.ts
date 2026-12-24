import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { AuditService } from '../audit/audit.service';
import { NumberingService } from '../numbering/numbering.service';
import { PostingService } from '../posting/posting.service';
import { summarizeAttendance, AttendanceStatus } from '../posting/hr.formula';
import { computePayLine } from '../posting/payroll.formula';
import { dNeg, MONEY_SCALE } from '../posting/dec';
import { AuthedUser } from '../auth/auth.types';
import { requireRight } from '../auth/rights';
import { resolveAccountBranch } from '../auth/branch-resolution';
import { assertCounterSessionLive, assertReferencesLive, lineReferences, ref, refs } from '../posting/deleted-reference.guard';
import { assertOwnCounterSession, mayUseAnyCounter } from '../counters/counter-binding';
import { vNonNeg } from '../common/validate';
import { NotificationsService, NotificationRow } from '../notifications/notifications.service';

/**
 * Monthly Payroll (spec section 6.5). Prepare pulls the month's attendance
 * summary, the salary effective for the month, with-salary bonuses and each
 * employee's outstanding advances. The operator types advance deductions
 * manually (confirmed decision, section 6.3) and may add noted deduction
 * lines. Finalising allocates the PAY numbers, pays the total net out of the
 * chosen counter, consumes the bonuses, reduces advance balances (through
 * the finalised lines) and locks the month's attendance. Unfinalising needs
 * the HR override right and the original counter session still open.
 */
@Injectable()
export class PayrollService {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
    private readonly numbering: NumberingService,
    private readonly posting: PostingService,
    private readonly notifications: NotificationsService,
  ) {}

  private ctx(user: AuthedUser) {
    return {
      companyId: user.companyId, employeeId: user.employeeId, sessionId: user.sessionId,
      deviceId: user.deviceId, entityTable: 'payroll_documents',
    };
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

  private async assertCounterSession(client: any, user: AuthedUser, sessionId?: string | null) {
    if (!sessionId) return;
    await assertCounterSessionLive(client, user.companyId, sessionId);
    await assertOwnCounterSession(client, user, sessionId);
    const res = await client.query(
      'SELECT id FROM counter_sessions WHERE id = $1 AND company_id = $2',
      [sessionId, user.companyId]);
    if (!res.rows[0]) throw new NotFoundException('Counter session not found');
  }

  private async loadPayroll(client: any, user: AuthedUser, id: string, forUpdate = false) {
    const res = await client.query(
      `SELECT * FROM payroll_documents WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL${forUpdate ? ' FOR UPDATE' : ''}`,
      [id, user.companyId]);
    if (!res.rows[0]) throw new NotFoundException('Payroll not found');
    return res.rows[0];
  }

  private async outstandingAdvance(client: any, user: AuthedUser, employeeId: string): Promise<string> {
    const res = await client.query(
      `SELECT
         (SELECT COALESCE(SUM(amount),0) FROM advance_documents
           WHERE employee_id = $1 AND company_id = $2 AND status = 'posted' AND deleted_at IS NULL)
         -
         (SELECT COALESCE(SUM(l.advance_deduction),0) FROM payroll_lines l
           JOIN payroll_documents d ON d.id = l.payroll_id
           WHERE l.employee_id = $1 AND d.company_id = $2 AND d.status = 'finalised' AND d.deleted_at IS NULL) AS outstanding`,
      [employeeId, user.companyId]);
    return res.rows[0].outstanding;
  }

  async prepare(user: AuthedUser, dto: { branchId: string; month: string }) {
    requireRight(user, 'hr_payroll.prepare');
    const monthStart = `${dto.month}-01`;
    return this.db.withTenant(user.companyId, async (client) => {
      await this.assertBranch(client, user, dto.branchId);
      const existing = await client.query(
        'SELECT id, status FROM payroll_documents WHERE branch_id = $1 AND month = $2 AND company_id = $3 AND deleted_at IS NULL',
        [dto.branchId, monthStart, user.companyId]);
      if (existing.rows[0]) {
        if (existing.rows[0].status === 'finalised') throw new BadRequestException('Payroll for this month is already finalised');
        return { id: existing.rows[0].id, status: 'draft', reused: true };
      }
      const daysInMonth = new Date(Number(dto.month.slice(0, 4)), Number(dto.month.slice(5, 7)), 0).getDate();
      const doc = await client.query(
        `INSERT INTO payroll_documents (company_id, branch_id, month, created_by) VALUES ($1,$2,$3,$4) RETURNING id`,
        [user.companyId, dto.branchId, monthStart, user.employeeId]);
      const payrollId: string = doc.rows[0].id;
      const employees = await client.query(
        `SELECT e.id, e.full_name, e.pay_method,
                (SELECT monthly_salary FROM salary_history
                  WHERE employee_id = e.id AND company_id = $3 AND deleted_at IS NULL AND effective_from < ($2::date + INTERVAL '1 month')
                  ORDER BY effective_from DESC LIMIT 1) AS salary
           FROM employees e
          WHERE e.branch_id = $1 AND e.company_id = $3 AND e.is_active = true AND e.deleted_at IS NULL
          ORDER BY e.full_name`, [dto.branchId, monthStart, user.companyId]);
      for (const emp of employees.rows) {
        const att = await client.query(
          `SELECT status FROM attendance_records
            WHERE employee_id = $1 AND branch_id = $2 AND company_id = $4
              AND att_date >= $3::date AND att_date < ($3::date + INTERVAL '1 month')`,
          [emp.id, dto.branchId, monthStart, user.companyId]);
        const summary = summarizeAttendance(att.rows.map((r: any) => r.status as AttendanceStatus));
        const unpaidUnits = String(
          summary.absent + summary.leaveUnpaid + summary.halfDays * 0.5);
        const bonuses = await client.query(
          `SELECT COALESCE(SUM(amount),0) AS total FROM bonus_entries
            WHERE employee_id = $1 AND company_id = $3 AND pay_mode = 'with_salary' AND consumed_by_payroll_id IS NULL
              AND deleted_at IS NULL
              AND bonus_date >= $2::date AND bonus_date < ($2::date + INTERVAL '1 month')`,
          [emp.id, monthStart, user.companyId]);
        const outstanding = await this.outstandingAdvance(client, user, emp.id);
        const computed = computePayLine({
          payMethod: emp.pay_method === 'daily' ? 'daily' : 'monthly',
          monthlySalary: emp.salary ?? '0',
          daysInMonth,
          payableDays: summary.payableDays,
          unpaidUnits,
          bonusTotal: bonuses.rows[0].total,
          advanceDeduction: '0',
          otherDeductionsTotal: '0',
        });
        await client.query(
          `INSERT INTO payroll_lines (payroll_id, employee_id, pay_method, monthly_salary, days_in_month,
                                      payable_days, unpaid_units, gross_pay, bonus_total,
                                      advance_outstanding_before, net_pay)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
          [payrollId, emp.id, computed.payMethod, computed.monthlySalary, daysInMonth,
           summary.payableDays, unpaidUnits, computed.grossPay, computed.bonusTotal,
           outstanding, computed.netPay]);
      }
      await this.recomputeTotals(client, user, payrollId);
      await this.audit.log(client, { ...this.ctx(user), branchId: dto.branchId, entityId: payrollId, action: 'create', newValue: `payroll prepared for ${dto.month}` });
      return { id: payrollId, status: 'draft' };
    });
  }

  private async recomputeTotals(client: any, user: AuthedUser, payrollId: string) {
    await client.query(
      `UPDATE payroll_documents SET
         total_gross = (SELECT COALESCE(SUM(gross_pay),0) FROM payroll_lines WHERE payroll_id = $1 AND EXISTS (SELECT 1 FROM payroll_documents d WHERE d.id = payroll_lines.payroll_id AND d.company_id = $2)),
         total_bonuses = (SELECT COALESCE(SUM(bonus_total),0) FROM payroll_lines WHERE payroll_id = $1 AND EXISTS (SELECT 1 FROM payroll_documents d WHERE d.id = payroll_lines.payroll_id AND d.company_id = $2)),
         total_deductions = (SELECT COALESCE(SUM(advance_deduction + other_deductions_total),0) FROM payroll_lines WHERE payroll_id = $1 AND EXISTS (SELECT 1 FROM payroll_documents d WHERE d.id = payroll_lines.payroll_id AND d.company_id = $2)),
         total_net = (SELECT COALESCE(SUM(net_pay),0) FROM payroll_lines WHERE payroll_id = $1 AND EXISTS (SELECT 1 FROM payroll_documents d WHERE d.id = payroll_lines.payroll_id AND d.company_id = $2))
       WHERE id = $1 AND company_id = $2`, [payrollId, user.companyId]);
  }

  async updateLines(user: AuthedUser, id: string, dto: { lines: any[] }) {
    requireRight(user, 'hr_payroll.prepare');
    return this.db.withTenant(user.companyId, async (client) => {
      const doc = await this.loadPayroll(client, user, id, true);
      if (doc.status !== 'draft') throw new BadRequestException('A finalised payroll cannot be edited');
      for (const input of dto.lines ?? []) {
        const lineRes = await client.query(
          `SELECT l.* FROM payroll_lines l
             JOIN employees e ON e.id = l.employee_id AND e.company_id = $3
            WHERE l.id = $1 AND l.payroll_id = $2`, [input.lineId, id, user.companyId]);
        const line = lineRes.rows[0];
        if (!line) throw new BadRequestException(`Payroll line not found: ${input.lineId}`);
        // REQ-125: deductions >= 0 (the outstanding-advance cap below is
        // the pre-existing rule and stays).
        const advanceDeduction = input.advanceDeduction !== undefined && input.advanceDeduction !== null
          ? vNonNeg(input.advanceDeduction, 'Advance deduction') : line.advance_deduction;
        if (Number(advanceDeduction) > Number(line.advance_outstanding_before)) {
          throw new BadRequestException('Advance deduction cannot exceed the outstanding advance balance');
        }
        const others: { note: string; amount: string }[] = input.otherDeductions ?? JSON.parse(JSON.stringify(line.other_deductions ?? []));
        if (input.otherDeductions !== undefined && input.otherDeductions !== null) {
          for (const d of others) d.amount = vNonNeg(d.amount, 'Deduction amount');
        }
        const otherTotal = others.reduce((sum, d) => sum + Number(d.amount), 0).toFixed(2);
        const computed = computePayLine({
          payMethod: line.pay_method, monthlySalary: line.monthly_salary, daysInMonth: line.days_in_month,
          payableDays: line.payable_days, unpaidUnits: line.unpaid_units, bonusTotal: line.bonus_total,
          advanceDeduction, otherDeductionsTotal: otherTotal,
        });
        await client.query(
          `UPDATE payroll_lines SET advance_deduction = $1, other_deductions = $2,
                  other_deductions_total = $3, gross_pay = $4, net_pay = $5
            WHERE id = $6 AND payroll_id = $7`,
          [advanceDeduction, JSON.stringify(others), otherTotal, computed.grossPay, computed.netPay, line.id, id]);
      }
      await this.recomputeTotals(client, user, id);
      const totals = await client.query(
        'SELECT total_net FROM payroll_documents WHERE id = $1 AND company_id = $2', [id, user.companyId]);
      // Audit (full-audit Lane C): deduction edits move money, so the
      // edit is logged in the same transaction like every other
      // payroll mutation — it was the one silent write in this module.
      await this.audit.log(client, {
        ...this.ctx(user), branchId: doc.branch_id, entityId: id, action: 'edit',
        newValue: `payroll lines edited (${(dto.lines ?? []).length} line(s)); total net ${totals.rows[0].total_net}`,
      });
      return { id, totalNet: totals.rows[0].total_net };
    });
  }

  async finalise(user: AuthedUser, id: string, dto: { counterSessionId: string }) {
    requireRight(user, 'hr_payroll.finalise');
    let noteRows: NotificationRow[] = [];
    const result = await this.db.withTenant(user.companyId, async (client) => {
      const doc = await this.loadPayroll(client, user, id, true);
      if (doc.status !== 'draft') throw new BadRequestException('Only a draft payroll can be finalised');
      await assertReferencesLive(client, user.companyId, [
        ref('branch', doc.branch_id),
        ...(await lineReferences(client, 'payroll_lines', id, 'employee', 'employee_id', 'payroll_id')),
      ]);
      await assertCounterSessionLive(client, user.companyId, dto.counterSessionId);
      await this.assertCounterSession(client, user, dto.counterSessionId);
      const negative = await client.query(`SELECT COUNT(*) AS n FROM payroll_lines l JOIN payroll_documents d ON d.id = l.payroll_id AND d.company_id = $2 WHERE l.payroll_id = $1 AND l.net_pay < 0`, [id, user.companyId]);
      if (Number(negative.rows[0].n) > 0) throw new BadRequestException('Some employees have a negative net pay — adjust their deductions first');
      const branch = await client.query(
        'SELECT code FROM branches WHERE id = $1 AND company_id = $2', [doc.branch_id, user.companyId]);
      if (!branch.rows[0]) throw new NotFoundException('Branch not found');
      const numbers = await this.numbering.allocate(client, {
        companyId: user.companyId, branchId: doc.branch_id, branchCode: branch.rows[0].code,
        docType: 'PAY', year: new Date(doc.month).getFullYear(),
      });
      await this.posting.applyCounterMovement(client, {
        companyId: user.companyId, employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user), sessionId: dto.counterSessionId, entityTable: 'payroll_documents',
        entityId: id, documentNo: numbers.companyDocNo, dGold: '0', dAmount: dNeg(doc.total_net, MONEY_SCALE),
      });
      await client.query(
        `UPDATE bonus_entries SET consumed_by_payroll_id = $1
          WHERE company_id = $4 AND pay_mode = 'with_salary' AND consumed_by_payroll_id IS NULL AND deleted_at IS NULL
            AND branch_id = $2
            AND bonus_date >= $3::date AND bonus_date < ($3::date + INTERVAL '1 month')
            AND employee_id IN (SELECT employee_id FROM payroll_lines WHERE payroll_id = $1 AND EXISTS (SELECT 1 FROM payroll_documents d WHERE d.id = payroll_lines.payroll_id AND d.company_id = $4))`,
        [id, doc.branch_id, doc.month, user.companyId]);
      await client.query(
        `INSERT INTO hr_month_locks (company_id, branch_id, month, locked_by) VALUES ($1,$2,$3,$4)
         ON CONFLICT (branch_id, month) DO NOTHING`,
        [user.companyId, doc.branch_id, doc.month, user.employeeId]);
      await client.query(
        `UPDATE payroll_documents SET status = 'finalised', company_doc_no = $1, branch_serial_no = $2,
                counter_session_id = $3, finalised_by = $4, finalised_at = now()
          WHERE id = $5 AND company_id = $6`,
        [numbers.companyDocNo, numbers.branchSerialNo, dto.counterSessionId, user.employeeId, id, user.companyId]);
      await this.audit.log(client, {
        ...this.ctx(user), branchId: doc.branch_id, entityId: id, action: 'post',
        documentNo: numbers.companyDocNo, newValue: `payroll finalised; total net ${doc.total_net} paid from counter`,
      });
      // One notification per payslip line, to that employee (including the
      // operator if they are in the run — it is their payslip too).
      const lines = await client.query(
        `SELECT l.employee_id, l.net_pay FROM payroll_lines l
           JOIN employees e ON e.id = l.employee_id AND e.company_id = $2
          WHERE l.payroll_id = $1`, [id, user.companyId]);
      const month = String(doc.month).slice(0, 7);
      for (const line of lines.rows) {
        noteRows.push(...await this.notifications.notify(client, 'payroll_finalised', {
          title: 'Payroll finalised',
          body: `${month} · net Rs ${line.net_pay}`,
          companyId: user.companyId,
          branchId: doc.branch_id,
          entityTable: 'payroll_documents',
          entityId: id,
          recipientEmployeeId: line.employee_id,
        }));
      }
      return { id, ...numbers, totalNet: doc.total_net };
    });
    await this.notifications.emit(noteRows);
    return result;
  }

  async unfinalise(user: AuthedUser, id: string) {
    requireRight(user, 'hr_payroll.override');
    return this.db.withTenant(user.companyId, async (client) => {
      const doc = await this.loadPayroll(client, user, id, true);
      if (doc.status !== 'finalised') throw new BadRequestException('Only a finalised payroll can be unfinalised');
      const session = await client.query(
        'SELECT closed_at FROM counter_sessions WHERE id = $1 AND company_id = $2',
        [doc.counter_session_id, user.companyId]);
      if (!session.rows[0] || session.rows[0].closed_at) {
        throw new BadRequestException('The counter session used for this payroll is closed — correct it with a reversal entry instead');
      }
      await this.posting.applyCounterMovement(client, {
        companyId: user.companyId, employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user), sessionId: doc.counter_session_id, entityTable: 'payroll_documents',
        entityId: id, documentNo: doc.company_doc_no, dGold: '0', dAmount: doc.total_net,
      });
      await client.query(
        'UPDATE bonus_entries SET consumed_by_payroll_id = NULL WHERE consumed_by_payroll_id = $1 AND company_id = $2',
        [id, user.companyId]);
      await client.query(
        'DELETE FROM hr_month_locks WHERE branch_id = $1 AND month = $2 AND company_id = $3',
        [doc.branch_id, doc.month, user.companyId]);
      await client.query(
        `UPDATE payroll_documents SET status = 'draft', counter_session_id = NULL, finalised_by = NULL, finalised_at = NULL
          WHERE id = $1 AND company_id = $2`, [id, user.companyId]);
      await this.audit.log(client, {
        ...this.ctx(user), branchId: doc.branch_id, entityId: id, action: 'edit',
        documentNo: doc.company_doc_no, newValue: 'payroll UNFINALISED (override)',
      });
      return { id, status: 'draft' };
    });
  }

  async get(user: AuthedUser, id: string) {
    return this.db.withTenant(user.companyId, async (client) => {
      const doc = await this.loadPayroll(client, user, id);
      const lines = await client.query(
        `SELECT l.*, e.full_name FROM payroll_lines l
           JOIN employees e ON e.id = l.employee_id AND e.company_id = $2
          WHERE l.payroll_id = $1 ORDER BY e.full_name`, [id, user.companyId]);
      return { ...doc, lines: lines.rows };
    });
  }

  async list(user: AuthedUser, filter: { status?: string; deleted?: boolean } = {}) {
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT d.*, b.name AS branch_name FROM payroll_documents d
           JOIN branches b ON b.id = d.branch_id AND b.company_id = $3
          WHERE d.company_id = $3
            AND ($2::boolean AND d.deleted_at IS NOT NULL OR NOT $2::boolean AND d.deleted_at IS NULL)
            AND ($1::text IS NULL OR d.status = $1)
          ORDER BY d.month DESC LIMIT 10000`,
        [filter.status ?? null, !!filter.deleted, user.companyId]);
      return res.rows;
    });
  }

  // ---- DC.2: draft delete / restore ----
  // Payroll lines are editable by design (updateLines), and the view-one
  // with lines already exists above; the missing piece was removing a
  // never-finalised draft. A finalised payroll is never deleted — it is
  // unfinalised first (HR override, original counter session still open).
  // Deleting a draft frees the branch+month for a fresh prepare.

  async deleteDraft(user: AuthedUser, id: string, reason: string) {
    requireRight(user, 'hr_payroll.prepare');
    if (!reason?.trim()) throw new BadRequestException('A reason is required to delete a document');
    return this.db.withTenant(user.companyId, async (client) => {
      const docRes = await client.query(
        'SELECT * FROM payroll_documents WHERE id = $1 AND company_id = $2 FOR UPDATE', [id, user.companyId]);
      const doc = docRes.rows[0];
      if (!doc || doc.deleted_at) throw new NotFoundException('Payroll not found');
      if (doc.status !== 'draft') {
        throw new BadRequestException('Only a draft payroll can be deleted — a finalised payroll must be unfinalised first (HR override)');
      }
      await client.query(
        'UPDATE payroll_documents SET deleted_at = now(), deleted_by = $2, delete_reason = $3 WHERE id = $1 AND company_id = $4',
        [id, user.employeeId, reason, user.companyId]);
      await this.audit.log(client, {
        ...this.ctx(user), branchId: doc.branch_id, entityId: id, action: 'delete', newValue: reason,
      });
      return { id, deleted: true };
    });
  }

  async restore(user: AuthedUser, id: string) {
    requireRight(user, 'hr_payroll.prepare');
    return this.db.withTenant(user.companyId, async (client) => {
      const docRes = await client.query(
        'SELECT * FROM payroll_documents WHERE id = $1 AND company_id = $2 FOR UPDATE', [id, user.companyId]);
      const doc = docRes.rows[0];
      if (!doc || !doc.deleted_at) throw new NotFoundException('Deleted payroll not found');
      await assertReferencesLive(client, user.companyId, [
        ref('branch', doc.branch_id),
        ...(await lineReferences(client, 'payroll_lines', id, 'employee', 'employee_id', 'payroll_id')),
      ]);
      await client.query(
        'UPDATE payroll_documents SET deleted_at = NULL, deleted_by = NULL, delete_reason = NULL WHERE id = $1 AND company_id = $2',
        [id, user.companyId]);
      await this.audit.log(client, {
        ...this.ctx(user), branchId: doc.branch_id, entityId: id, action: 'restore',
      });
      return { id, restored: true };
    });
  }
}
