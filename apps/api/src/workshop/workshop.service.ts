import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { AuditService } from '../audit/audit.service';
import { NumberingService } from '../numbering/numbering.service';
import { PostingService } from '../posting/posting.service';
import { expectedLoss, excessLoss } from '../posting/workshop.formula';
import { dAdd, dNeg, GOLD_SCALE } from '../posting/dec';
import { appendGoldRateAuditNote, BranchGoldRateResolution, resolveBranchGoldRate } from '../common/branch-gold-rate';
import { AuthedUser } from '../auth/auth.types';
import { requireRight } from '../auth/rights';
import { branchScopeForList, resolveAccountBranch } from '../auth/branch-resolution';
import { assertCounterSessionLive, assertReferencesLive, lineReferences, ref, refs } from '../posting/deleted-reference.guard';
import { mayUseAnyCounter } from '../counters/counter-binding';
import { vDocDate, vNonNeg, vPositive, vPurity96 } from '../common/validate';
import { NotificationsService, NotificationRow } from '../notifications/notifications.service';

interface SettleInput {
  amount: string;
  waive: string;
  chargeGold: string;
  chargeCashWeight: string;
  goldRate?: string;
  reason?: string;
}

/**
 * Jewellery Workshop (spec section 7). Job cards (WJ) issue material to a
 * karigar — an employee, or an outside worker kept as a party — whose
 * material balance is kept exactly like a customer's gold balance. Returns
 * (WR) are partial, in pieces, over any number of returns; returned material
 * may be a different finished product, plus extra material lines. Loss
 * settles only by an authorised decision (waive / charge in gold / charge in
 * cash, part-splits allowed) — never automatically — and every settled gram
 * is written to the Workshop Loss account per branch and karat.
 *
 * Tenant isolation: every query carries an explicit company_id filter.
 * RLS is ENABLEd but not FORCEd and the app connects as table owner, so
 * RLS alone does NOT scope these queries (see company-admin). By-id
 * fetches/mutations of another company's job answer NotFound (existence
 * is not leaked); foreign branch/karigar/product FKs on create/edit/
 * return are refused, and pre-existing lines are re-checked at post.
 */
@Injectable()
export class WorkshopService {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
    private readonly numbering: NumberingService,
    private readonly posting: PostingService,
    private readonly notifications: NotificationsService,
  ) {}

  private ctx(user: AuthedUser, table: string) {
    return {
      companyId: user.companyId, employeeId: user.employeeId, sessionId: user.sessionId,
      deviceId: user.deviceId, entityTable: table,
    };
  }

  /** FK ownership gate: every id must be a live row of the caller's
   *  company. `live=false` (post-time re-check of lines already stored)
   *  checks ownership only, so soft-deleting a master after drafting
   *  does not strand the draft. Table names are a closed union. */
  private async assertOwned(
    client: any, companyId: string,
    table: 'branches' | 'employees' | 'parties' | 'products',
    ids: (string | null | undefined)[], label: string, live = true,
  ) {
    const wanted = [...new Set(ids.filter((x): x is string => !!x))];
    if (wanted.length === 0) return;
    // Deleted-reference guard applies even on live=false re-checks:
    // owner ruling supersedes the old "do not strand the draft" rule.
    const kind = table === 'branches' ? 'branch' : table === 'employees' ? 'employee' : table === 'parties' ? 'party' : 'product';
    await assertReferencesLive(client, companyId, refs(kind, wanted));
    const res = await client.query(
      `SELECT id FROM ${table} WHERE company_id = $1 ${live ? 'AND deleted_at IS NULL ' : ''}AND id = ANY($2::uuid[])`,
      [companyId, wanted]);
    if (res.rows.length !== wanted.length) {
      throw new BadRequestException(`${label} does not belong to this company`);
    }
  }

  private async assertKarigarOwned(client: any, companyId: string, employeeId: any, partyId: any, live = true) {
    await this.assertOwned(client, companyId, 'employees', [employeeId], 'Karigar', live);
    await this.assertOwned(client, companyId, 'parties', [partyId], 'Karigar', live);
  }

  private async branchCode(client: any, companyId: string, branchId: string): Promise<string> {
    const res = await client.query(
      'SELECT code FROM branches WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL',
      [branchId, companyId]);
    if (!res.rows[0]) throw new NotFoundException('Branch not found');
    return res.rows[0].code;
  }

  private async jobFigures(client: any, companyId: string, job: any) {
    const res = await client.query(
      `SELECT COALESCE(SUM(total_returned),0) AS returned, COALESCE(SUM(settled_loss),0) AS settled,
              COALESCE(SUM(charged_gold),0) AS charged_gold, COALESCE(SUM(excess_loss),0) AS excess
         FROM workshop_returns WHERE job_id = $1 AND company_id = $2 AND deleted_at IS NULL`, [job.id, companyId]);
    const r = res.rows[0];
    const unsettled = (Number(job.total_issued) - Number(r.returned) - Number(r.settled)).toFixed(3);
    return {
      returned: r.returned, settledLoss: r.settled, chargedGold: r.charged_gold,
      excessRecorded: r.excess, unsettled,
    };
  }

  /** Settles `input.amount` grams of loss on a job: writes the loss-account
   *  entries (per issue karat, proportionally), moves the karigar balance,
   *  and records cash charges. Caller validates rights and totals. */
  private async settleLoss(client: any, user: AuthedUser, job: any, returnId: string | null,
                           input: SettleInput, figures: { excess: string; expected: string }) {
    const amount = input.amount;
    // Karigar balance: the settled loss leaves his material balance; the
    // part charged in gold goes straight back on as gold he owes (spec 7.4).
    await this.posting.applyKarigarDelta(client, {
      companyId: user.companyId, employeeId: job.karigar_employee_id, partyId: job.karigar_party_id,
      dGold: (Number(input.chargeGold) - Number(amount)).toFixed(3),
    });
    const issueLines = await client.query(
      `SELECT l.purity, l.weight FROM workshop_issue_lines l
         JOIN workshop_documents d ON d.id = l.document_id AND d.company_id = $2
        WHERE l.document_id = $1`, [job.id, user.companyId]);
    for (const line of issueLines.rows) {
      const share = Number(job.total_issued) > 0
        ? (Number(amount) * Number(line.weight) / Number(job.total_issued)).toFixed(3)
        : '0.000';
      if (Number(share) <= 0) continue;
      await client.query(
        `INSERT INTO workshop_loss_entries (company_id, branch_id, job_id, return_id, purity, loss_weight, excess_loss, decision)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [user.companyId, job.branch_id, job.id, returnId, line.purity, share,
         (Number(figures.excess) * Number(share) / Number(amount)).toFixed(3),
         Number(input.waive) > 0 && (Number(input.chargeGold) > 0 || Number(input.chargeCashWeight) > 0)
           ? 'split'
           : Number(input.chargeGold) > 0 ? 'charge_gold'
           : Number(input.chargeCashWeight) > 0 ? 'charge_cash' : 'waive'],
      );
    }
    if (Number(input.chargeCashWeight) > 0) {
      if (!input.goldRate) throw new BadRequestException('A gold rate is needed to charge loss in cash');
      const cashAmount = (Number(input.chargeCashWeight) * Number(input.goldRate)).toFixed(2);
      if (job.karigar_employee_id) {
        // Employee karigar: a pending charge the payroll operator can add as
        // a deduction line (spec 7.4 -> 6.5 step 3), or he pays it directly.
        await client.query(
          `INSERT INTO workshop_charges (company_id, job_id, return_id, employee_id, amount, gold_rate)
           VALUES ($1,$2,$3,$4,$5,$6)`,
          [user.companyId, job.id, returnId, job.karigar_employee_id, cashAmount, input.goldRate]);
      } else {
        // Outside worker (party): the cash charge posts to his party balance,
        // settled through a payment voucher (spec 7.4).
        await this.posting.applyPartyDelta(client, user.companyId, job.karigar_party_id, '0', cashAmount, { entityTable: 'workshop_returns', entityId: returnId ?? job.id, documentNo: job.company_doc_no, docDate: new Date().toISOString().slice(0, 10), branchId: job.branch_id, employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user) });
      }
    }
  }

  private validateSettle(input: SettleInput | undefined, unsettled: string): SettleInput | null {
    if (!input) return null;
    // REQ-125: every split part >= 0 (a negative part must be refused, not
    // silently treated as "no settlement"). The sum and cap rules below
    // are unchanged.
    vNonNeg(input.amount, 'Settled loss');
    vNonNeg(input.waive, 'Waived loss');
    vNonNeg(input.chargeGold, 'Charge in gold');
    vNonNeg(input.chargeCashWeight, 'Charge in cash (weight)');
    if (Number(input.chargeCashWeight) > 0
        && input.goldRate !== undefined && input.goldRate !== null && String(input.goldRate).trim() !== '') {
      // A provided rate must be > 0; an omitted/blank one defaults to
      // the branch gold rate at settle time (resolveSettleRate).
      vPositive(input.goldRate, 'Gold rate');
    }
    if (Number(input.amount) <= 0) return null;
    const parts = Number(input.waive) + Number(input.chargeGold) + Number(input.chargeCashWeight);
    if (Math.abs(parts - Number(input.amount)) > 0.0005) {
      throw new BadRequestException('The waive / charge-in-gold / charge-in-cash parts must add up to the settled loss');
    }
    if (Number(input.amount) > Number(unsettled) + 0.0005) {
      throw new BadRequestException(`Cannot settle ${input.amount} g — only ${unsettled} g is unaccounted on this job`);
    }
    return input;
  }

  /** Branch gold rate for a cash charge (16 Dec 2026): an omitted/blank
   *  settle rate defaults to the job branch's latest gold rate
   *  (required-positive — a cash charge cannot price at 0); a provided
   *  rate differing from the branch rate is returned for the audit log.
   *  Mutates settle.goldRate to the resolved rate so the return row and
   *  settleLoss both record/use it. Null when no cash is charged. */
  private async resolveSettleRate(client: any, user: AuthedUser, branchId: string, settle: SettleInput | null): Promise<BranchGoldRateResolution | null> {
    if (!settle || Number(settle.chargeCashWeight) <= 0) return null;
    const rateRes = await resolveBranchGoldRate(client, {
      companyId: user.companyId, branchId, provided: settle.goldRate, requiredPositive: true,
    });
    settle.goldRate = rateRes.rate;
    return rateRes;
  }

  // ---------------- Job cards ----------------
  /** Create-time input rules, shared by create and draft edit (DC.2). */
  private assertJobInput(dto: any) {
    if (!!dto.karigarEmployeeId === !!dto.karigarPartyId) {
      throw new BadRequestException('A job goes to exactly one karigar: an employee or an outside worker (party)');
    }
    if (!dto.lines || dto.lines.length === 0) throw new BadRequestException('A job card needs at least one issued line');
    // REQ-125: issue line weight > 0; purity (when given — it defaults to
    // 96 at insert) on the 96 scale.
    vDocDate(dto.docDate, 'Date');
    for (const l of dto.lines) {
      l.weight = vPositive(l.weight, 'Weight');
      if (l.purity !== undefined && l.purity !== null && l.purity !== '') vPurity96(l.purity, 'Purity');
    }
  }

  private jobTotal(lines: any[]): string {
    let total = '0';
    for (const l of lines) total = dAdd(total, l.weight, GOLD_SCALE);
    return total;
  }

  private async insertIssueLines(client: any, docId: string, lines: any[]) {
    for (const l of lines) {
      await client.query(
        'INSERT INTO workshop_issue_lines (document_id, product_id, purity, qty, weight, source) VALUES ($1,$2,$3,$4,$5,$6)',
        [docId, l.productId, l.purity ?? '96', l.qty ?? '0', l.weight, l.source ?? 'stock']);
    }
  }

  async create(user: AuthedUser, dto: any) {
    requireRight(user, 'workshop.create');
    // Single branch (owner, 16 Dec 2026): branch staff act only in
    // their one branch — a different client-sent branchId is refused.
    dto.branchId = resolveAccountBranch(user, dto.branchId);
    this.assertJobInput(dto);
    return this.db.withTenant(user.companyId, async (client) => {
      await this.assertOwned(client, user.companyId, 'branches', [dto.branchId], 'Branch');
      await this.assertKarigarOwned(client, user.companyId, dto.karigarEmployeeId, dto.karigarPartyId);
      await this.assertOwned(client, user.companyId, 'products', dto.lines.map((l: any) => l.productId), 'Product');
      const total = this.jobTotal(dto.lines);
      const doc = await client.query(
        `INSERT INTO workshop_documents (company_id, branch_id, karigar_employee_id, karigar_party_id, doc_date,
                                         work_description, expected_return_date, linked_order_ref, total_issued,
                                         narration, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
        [user.companyId, dto.branchId, dto.karigarEmployeeId ?? null, dto.karigarPartyId ?? null, dto.docDate,
         dto.workDescription ?? null, dto.expectedReturnDate ?? null, dto.linkedOrderRef ?? null, total,
         dto.narration ?? null, user.employeeId]);
      const docId: string = doc.rows[0].id;
      await this.insertIssueLines(client, docId, dto.lines);
      await this.audit.log(client, { ...this.ctx(user, 'workshop_documents'), branchId: dto.branchId, entityId: docId, action: 'create' });
      return { id: docId, status: 'draft', totalIssued: total };
    });
  }

  async post(user: AuthedUser, id: string) {
    requireRight(user, 'workshop.post');
    let noteRows: NotificationRow[] = [];
    const result = await this.db.withTenant(user.companyId, async (client) => {
      const docRes = await client.query('SELECT * FROM workshop_documents WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL FOR UPDATE', [id, user.companyId]);
      const doc = docRes.rows[0];
      if (!doc) throw new NotFoundException('Document not found');
      if (doc.status !== 'draft') throw new BadRequestException('Only a draft job card can be issued');
      const lines = await client.query(
        `SELECT l.* FROM workshop_issue_lines l
           JOIN workshop_documents d ON d.id = l.document_id AND d.company_id = $2
          WHERE l.document_id = $1 ORDER BY l.id`, [id, user.companyId]);
      await assertReferencesLive(client, user.companyId, [
        ref('branch', doc.branch_id), ref('employee', doc.karigar_employee_id), ref('party', doc.karigar_party_id),
        ...refs('product', lines.rows.map((l: any) => l.product_id)),
      ]);
      await this.assertKarigarOwned(client, user.companyId, doc.karigar_employee_id, doc.karigar_party_id, false);
      await this.assertOwned(client, user.companyId, 'products', lines.rows.map((l: any) => l.product_id), 'Product', false);
      const branchCode = await this.branchCode(client, user.companyId, doc.branch_id);
      const numbers = await this.numbering.allocate(client, {
        companyId: user.companyId, branchId: doc.branch_id, branchCode,
        docType: 'WJ', year: new Date(doc.doc_date).getFullYear(),
      });
      for (const l of lines.rows) {
        if (l.source === 'stock') {
          await this.posting.applyStockDelta(client, user.companyId, doc.branch_id, l.product_id,
            dNeg(l.qty, 2), dNeg(l.weight, GOLD_SCALE), { employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user) });
        }
      }
      await this.posting.applyKarigarDelta(client, {
        companyId: user.companyId, employeeId: doc.karigar_employee_id, partyId: doc.karigar_party_id,
        dGold: doc.total_issued,
      });
      await client.query(
        "UPDATE workshop_documents SET status = 'open', company_doc_no = $1, branch_serial_no = $2, posted_gold_delta = $3 WHERE id = $4 AND company_id = $5",
        [numbers.companyDocNo, numbers.branchSerialNo, doc.total_issued, id, user.companyId]);
      await this.audit.log(client, {
        ...this.ctx(user, 'workshop_documents'), branchId: doc.branch_id, entityId: id, action: 'post',
        documentNo: numbers.companyDocNo, newValue: `issued ${doc.total_issued} g to karigar`,
      });
      // Employee karigar only; an outside-worker (party) karigar has no
      // account to notify.
      if (doc.karigar_employee_id) {
        noteRows = await this.notifications.notify(client, 'workshop_job_assigned', {
          title: 'Workshop job assigned',
          body: `${numbers.companyDocNo} · ${doc.total_issued} g`,
          companyId: user.companyId,
          branchId: doc.branch_id,
          entityTable: 'workshop_documents',
          entityId: id,
          recipientEmployeeId: doc.karigar_employee_id,
          excludeEmployeeId: user.employeeId,
        });
      }
      return { id, ...numbers, status: 'open' };
    });
    await this.notifications.emit(noteRows);
    return result;
  }

  // ---------------- Returns (WR) ----------------
  async addReturn(user: AuthedUser, jobId: string, dto: any) {
    requireRight(user, 'workshop.return');
    // REQ-125: return line weights >= 0, and the return must move something
    // — a material total > 0 OR a loss settlement (settlement-only returns
    // are a real flow, so the check is on the combination).
    vDocDate(dto.returnDate, 'Return date');
    for (const l of dto.lines ?? []) l.weight = vNonNeg(l.weight, 'Returned weight');
    const hasSettlement = dto.settle && Number(dto.settle.amount) > 0;
    const linesTotal = (dto.lines ?? []).reduce((sum: number, l: any) => sum + Number(l.weight), 0);
    if (!hasSettlement && linesTotal <= 0) {
      throw new BadRequestException('A return needs returned material or a loss settlement');
    }
    let noteRows: NotificationRow[] = [];
    const result = await this.db.withTenant(user.companyId, async (client) => {
      const docRes = await client.query('SELECT * FROM workshop_documents WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL FOR UPDATE', [jobId, user.companyId]);
      const doc = docRes.rows[0];
      if (!doc) throw new NotFoundException('Job not found');
      if (doc.status !== 'open' && doc.status !== 'partially_returned') {
        throw new BadRequestException('Returns can only be added to an open job');
      }
      await assertReferencesLive(client, user.companyId, [
        ref('branch', doc.branch_id), ref('employee', doc.karigar_employee_id), ref('party', doc.karigar_party_id),
        ...refs('product', (dto.lines ?? []).map((l: any) => l.productId)),
      ]);
      await this.assertKarigarOwned(client, user.companyId, doc.karigar_employee_id, doc.karigar_party_id, false);
      await this.assertOwned(client, user.companyId, 'products', (dto.lines ?? []).map((l: any) => l.productId), 'Product');
      const before = await this.jobFigures(client, user.companyId, doc);
      let returnedTotal = '0';
      for (const l of dto.lines ?? []) returnedTotal = dAdd(returnedTotal, l.weight, GOLD_SCALE);
      const settle = this.validateSettle(dto.settle, (
        Number(before.unsettled) - Number(returnedTotal)).toFixed(3));
      if (settle) requireRight(user, 'workshop.charge_loss');
      const rateRes = await this.resolveSettleRate(client, user, doc.branch_id, settle);
      const branchCode = await this.branchCode(client, user.companyId, doc.branch_id);
      const numbers = await this.numbering.allocate(client, {
        companyId: user.companyId, branchId: doc.branch_id, branchCode,
        docType: 'WR', year: new Date(dto.returnDate).getFullYear(),
      });
      const company = await client.query('SELECT workshop_wastage_method, workshop_wastage_rate FROM companies WHERE id = $1', [user.companyId]);
      const expectedTotal = expectedLoss(doc.total_issued, company.rows[0].workshop_wastage_method, company.rows[0].workshop_wastage_rate);
      let newExcess = '0.000';
      if (settle) {
        const cumulativeSettled = (Number(before.settledLoss) + Number(settle.amount)).toFixed(3);
        newExcess = (Number(excessLoss(cumulativeSettled, expectedTotal)) - Number(before.excessRecorded)).toFixed(3);
        if (Number(newExcess) < 0) newExcess = '0.000';
      }
      const ret = await client.query(
        `INSERT INTO workshop_returns (company_id, job_id, company_doc_no, branch_serial_no, return_date,
                                       total_returned, settled_loss, expected_loss, excess_loss, waived_loss,
                                       charged_gold, charged_cash_weight, charged_cash_amount, charge_gold_rate,
                                       decision_by, decision_reason, narration, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) RETURNING id`,
        [user.companyId, jobId, numbers.companyDocNo, numbers.branchSerialNo, dto.returnDate,
         returnedTotal, settle?.amount ?? '0', settle ? expectedTotal : null, settle ? newExcess : null,
         settle?.waive ?? '0', settle?.chargeGold ?? '0', settle?.chargeCashWeight ?? '0',
         settle && Number(settle.chargeCashWeight) > 0 ? (Number(settle.chargeCashWeight) * Number(settle.goldRate ?? '0')).toFixed(2) : '0',
         settle?.goldRate ?? null, settle ? user.employeeId : null, settle?.reason ?? null,
         dto.narration ?? null, user.employeeId]);
      const returnId: string = ret.rows[0].id;
      for (const l of dto.lines ?? []) {
        await client.query(
          'INSERT INTO workshop_return_lines (return_id, product_id, kind, qty, weight) VALUES ($1,$2,$3,$4,$5)',
          [returnId, l.productId, l.kind ?? 'finished', l.qty ?? '0', l.weight]);
        await this.posting.applyStockDelta(client, user.companyId, doc.branch_id, l.product_id, l.qty ?? '0', l.weight, { employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user) });
      }
      if (Number(returnedTotal) !== 0) {
        await this.posting.applyKarigarDelta(client, {
          companyId: user.companyId, employeeId: doc.karigar_employee_id, partyId: doc.karigar_party_id,
          dGold: dNeg(returnedTotal, GOLD_SCALE),
        });
      }
      if (settle) {
        await this.settleLoss(client, user, doc, returnId, settle, { excess: newExcess, expected: expectedTotal });
      }
      const after = await this.jobFigures(client, user.companyId, doc);
      const newStatus = Number(after.unsettled) <= 0 && Number(after.chargedGold) <= 0 ? 'completed' : 'partially_returned';
      await client.query('UPDATE workshop_documents SET status = $1 WHERE id = $2 AND company_id = $3', [newStatus, jobId, user.companyId]);
      await this.audit.log(client, {
        ...this.ctx(user, 'workshop_returns'), branchId: doc.branch_id, entityId: returnId, action: 'create',
        documentNo: numbers.companyDocNo,
        newValue: appendGoldRateAuditNote(`returned ${returnedTotal} g${settle ? `; settled loss ${settle.amount} g (waive ${settle.waive} / gold ${settle.chargeGold} / cash ${settle.chargeCashWeight})` : ''}`, rateRes),
      });
      noteRows = await this.notifications.notify(client, 'workshop_material_returned', {
        title: 'Workshop material returned',
        body: `${doc.company_doc_no} · ${returnedTotal} g returned`,
        companyId: user.companyId,
        branchId: doc.branch_id,
        entityTable: 'workshop_returns',
        entityId: returnId,
        excludeEmployeeId: user.employeeId,
      });
      return { id: returnId, ...numbers, jobStatus: newStatus, figures: after };
    });
    await this.notifications.emit(noteRows);
    return result;
  }

  async close(user: AuthedUser, id: string, dto: { settle?: SettleInput }) {
    requireRight(user, 'workshop.close');
    return this.db.withTenant(user.companyId, async (client) => {
      const docRes = await client.query('SELECT * FROM workshop_documents WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL FOR UPDATE', [id, user.companyId]);
      const doc = docRes.rows[0];
      if (!doc) throw new NotFoundException('Job not found');
      await this.assertKarigarOwned(client, user.companyId, doc.karigar_employee_id, doc.karigar_party_id, false);
      if (doc.status === 'closed' || doc.status === 'draft') throw new BadRequestException('This job cannot be closed now');
      const figures = await this.jobFigures(client, user.companyId, doc);
      let rateRes: BranchGoldRateResolution | null = null;
      if (Number(figures.unsettled) > 0) {
        // A job cannot close while material is unaccounted (spec 7.1): the
        // remainder must be settled as loss in this closing action.
        const settle = this.validateSettle(dto.settle, figures.unsettled);
        if (!settle || Number(settle.amount) < Number(figures.unsettled) - 0.0005) {
          throw new BadRequestException(`${figures.unsettled} g is still unaccounted — settle it as loss (waive / charge gold / charge cash) to close the job`);
        }
        requireRight(user, 'workshop.charge_loss');
        rateRes = await this.resolveSettleRate(client, user, doc.branch_id, settle);
        const company = await client.query('SELECT workshop_wastage_method, workshop_wastage_rate FROM companies WHERE id = $1', [user.companyId]);
        const expectedTotal = expectedLoss(doc.total_issued, company.rows[0].workshop_wastage_method, company.rows[0].workshop_wastage_rate);
        const cumulativeSettled = (Number(figures.settledLoss) + Number(settle.amount)).toFixed(3);
        const newExcess = Math.max(0, Number(excessLoss(cumulativeSettled, expectedTotal)) - Number(figures.excessRecorded)).toFixed(3);
        const branchCode = await this.branchCode(client, user.companyId, doc.branch_id);
        const numbers = await this.numbering.allocate(client, {
          companyId: user.companyId, branchId: doc.branch_id, branchCode,
          docType: 'WR', year: new Date().getFullYear(),
        });
        const ret = await client.query(
          `INSERT INTO workshop_returns (company_id, job_id, company_doc_no, branch_serial_no, return_date,
                                         total_returned, settled_loss, expected_loss, excess_loss, waived_loss,
                                         charged_gold, charged_cash_weight, charged_cash_amount, charge_gold_rate,
                                         decision_by, decision_reason, narration, created_by)
           VALUES ($1,$2,$3,$4,CURRENT_DATE,'0',$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'Closing settlement',$15) RETURNING id`,
          [user.companyId, id, numbers.companyDocNo, numbers.branchSerialNo, settle.amount, expectedTotal, newExcess,
           settle.waive, settle.chargeGold, settle.chargeCashWeight,
           Number(settle.chargeCashWeight) > 0 ? (Number(settle.chargeCashWeight) * Number(settle.goldRate ?? '0')).toFixed(2) : '0',
           settle.goldRate ?? null, user.employeeId, settle.reason ?? null, user.employeeId]);
        await this.settleLoss(client, user, doc, ret.rows[0].id, settle, { excess: newExcess, expected: expectedTotal });
      }
      await client.query("UPDATE workshop_documents SET status = 'closed' WHERE id = $1 AND company_id = $2", [id, user.companyId]);
      await this.audit.log(client, {
        ...this.ctx(user, 'workshop_documents'), branchId: doc.branch_id, entityId: id, action: 'post',
        documentNo: doc.company_doc_no, newValue: appendGoldRateAuditNote('job closed', rateRes),
      });
      return { id, status: 'closed' };
    });
  }

  // ---------------- Views ----------------
  async list(user: AuthedUser, filter: { status?: string; deleted?: boolean } = {}) {
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT d.*, e.full_name AS karigar_employee_name, p.name AS karigar_party_name,
                (SELECT COALESCE(SUM(total_returned),0) FROM workshop_returns r WHERE r.job_id = d.id AND r.company_id = d.company_id AND r.deleted_at IS NULL) AS returned_total,
                (SELECT COALESCE(SUM(settled_loss),0) FROM workshop_returns r WHERE r.job_id = d.id AND r.company_id = d.company_id AND r.deleted_at IS NULL) AS settled_total,
                (d.expected_return_date IS NOT NULL AND d.expected_return_date < CURRENT_DATE
                 AND d.status IN ('open','partially_returned')) AS is_overdue
           FROM workshop_documents d
           LEFT JOIN employees e ON e.id = d.karigar_employee_id AND e.company_id = d.company_id
           LEFT JOIN parties p ON p.id = d.karigar_party_id AND p.company_id = d.company_id
          WHERE d.company_id = $3
            AND ($2::boolean AND d.deleted_at IS NOT NULL OR NOT $2::boolean AND d.deleted_at IS NULL)
            AND ($1::text IS NULL OR d.status = $1)
          ORDER BY d.created_at DESC LIMIT 10000`, [filter.status ?? null, !!filter.deleted, user.companyId]);
      return res.rows;
    });
  }

  // ---- DC.2: view-one with lines + returns, draft edit, draft delete/restore ----
  // An issued job is never edited or deleted: material comes back through
  // Returns (WR) and the closing loss settlement (spec 7).

  async get(user: AuthedUser, id: string) {
    return this.db.withTenant(user.companyId, async (client) => {
      const doc = await client.query(
        `SELECT d.*, e.full_name AS karigar_employee_name, p.name AS karigar_party_name
           FROM workshop_documents d
           LEFT JOIN employees e ON e.id = d.karigar_employee_id AND e.company_id = d.company_id
           LEFT JOIN parties p ON p.id = d.karigar_party_id AND p.company_id = d.company_id
          WHERE d.id = $1 AND d.company_id = $2 AND d.deleted_at IS NULL`, [id, user.companyId]);
      if (!doc.rows[0]) throw new NotFoundException('Document not found');
      const job = doc.rows[0];
      const lines = await client.query(
        `SELECT l.*, pr.name AS product_name, pr.sku AS product_sku
           FROM workshop_issue_lines l
           JOIN workshop_documents d ON d.id = l.document_id AND d.company_id = $2
           JOIN products pr ON pr.id = l.product_id AND pr.company_id = d.company_id
          WHERE l.document_id = $1 ORDER BY l.id`, [id, user.companyId]);
      const returnsRes = await client.query(
        `SELECT * FROM workshop_returns WHERE job_id = $1 AND company_id = $2 AND deleted_at IS NULL ORDER BY created_at, id`, [id, user.companyId]);
      const returnLines = returnsRes.rows.length === 0 ? [] : (await client.query(
        `SELECT rl.*, pr.name AS product_name FROM workshop_return_lines rl
           JOIN workshop_returns r ON r.id = rl.return_id AND r.company_id = $2
           JOIN products pr ON pr.id = rl.product_id AND pr.company_id = r.company_id
          WHERE rl.return_id = ANY($1::uuid[]) ORDER BY rl.id`,
        [returnsRes.rows.map((r: any) => r.id), user.companyId])).rows;
      const returns = returnsRes.rows.map((r: any) => ({
        ...r,
        lines: returnLines.filter((rl: any) => rl.return_id === r.id),
      }));
      const figures = await this.jobFigures(client, user.companyId, job);
      return { ...job, lines: lines.rows, returns, figures };
    });
  }

  private async loadDraft(client: any, companyId: string, id: string) {
    const doc = await client.query('SELECT * FROM workshop_documents WHERE id = $1 AND company_id = $2 FOR UPDATE', [id, companyId]);
    if (!doc.rows[0] || doc.rows[0].deleted_at) throw new NotFoundException('Document not found');
    if (doc.rows[0].status !== 'draft') {
      throw new BadRequestException('Only a draft can be changed — an issued job card is corrected through its Returns (WR) and the closing settlement');
    }
    return doc.rows[0];
  }

  async update(user: AuthedUser, id: string, dto: any) {
    requireRight(user, 'workshop.create');
    this.assertJobInput(dto);
    return this.db.withTenant(user.companyId, async (client) => {
      const doc = await this.loadDraft(client, user.companyId, id);
      await this.assertKarigarOwned(client, user.companyId, dto.karigarEmployeeId, dto.karigarPartyId);
      await this.assertOwned(client, user.companyId, 'products', dto.lines.map((l: any) => l.productId), 'Product');
      const total = this.jobTotal(dto.lines);
      await client.query(
        `UPDATE workshop_documents
            SET karigar_employee_id = $1, karigar_party_id = $2, doc_date = $3, work_description = $4,
                expected_return_date = $5, linked_order_ref = $6, total_issued = $7, narration = $8
          WHERE id = $9 AND company_id = $10`,
        [dto.karigarEmployeeId ?? null, dto.karigarPartyId ?? null, dto.docDate, dto.workDescription ?? null,
         dto.expectedReturnDate ?? null, dto.linkedOrderRef ?? null, total, dto.narration ?? null, id, user.companyId]);
      await client.query(
        `DELETE FROM workshop_issue_lines l USING workshop_documents d
          WHERE l.document_id = $1 AND d.id = l.document_id AND d.company_id = $2`, [id, user.companyId]);
      await this.insertIssueLines(client, id, dto.lines);
      await this.audit.log(client, {
        ...this.ctx(user, 'workshop_documents'), branchId: doc.branch_id, entityId: id, action: 'update',
        newValue: `draft edited: ${dto.lines.length} lines, issued ${total} g`,
      });
      return { id, status: 'draft', totalIssued: total };
    });
  }

  async delete(user: AuthedUser, id: string, reason: string) {
    requireRight(user, 'workshop.create');
    if (!reason?.trim()) throw new BadRequestException('A reason is required to delete a document');
    return this.db.withTenant(user.companyId, async (client) => {
      const doc = await this.loadDraft(client, user.companyId, id);
      await client.query(
        'UPDATE workshop_documents SET deleted_at = now(), deleted_by = $2, delete_reason = $3 WHERE id = $1 AND company_id = $4',
        [id, user.employeeId, reason, user.companyId]);
      await this.audit.log(client, {
        ...this.ctx(user, 'workshop_documents'), branchId: doc.branch_id, entityId: id, action: 'delete', newValue: reason,
      });
      return { id, deleted: true };
    });
  }

  async restore(user: AuthedUser, id: string) {
    requireRight(user, 'workshop.create');
    return this.db.withTenant(user.companyId, async (client) => {
      const doc = await client.query('SELECT * FROM workshop_documents WHERE id = $1 AND company_id = $2 FOR UPDATE', [id, user.companyId]);
      if (!doc.rows[0] || !doc.rows[0].deleted_at) throw new NotFoundException('Deleted document not found');
      await assertReferencesLive(client, user.companyId, [
        ...[ref('branch', doc.rows[0].branch_id), ref('employee', doc.rows[0].karigar_employee_id), ref('party', doc.rows[0].karigar_party_id)],
        ...(await lineReferences(client, 'workshop_issue_lines', id, 'product', 'product_id')),
      ]);
      await client.query(
        'UPDATE workshop_documents SET deleted_at = NULL, deleted_by = NULL, delete_reason = NULL WHERE id = $1 AND company_id = $2',
        [id, user.companyId]);
      await this.audit.log(client, {
        ...this.ctx(user, 'workshop_documents'), branchId: doc.rows[0].branch_id, entityId: id, action: 'restore',
      });
      return { id, restored: true };
    });
  }

  async karigarBalances(user: AuthedUser) {
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT b.*, e.full_name AS employee_name, p.name AS party_name
           FROM karigar_balances b
           LEFT JOIN employees e ON e.id = b.employee_id AND e.company_id = b.company_id
           LEFT JOIN parties p ON p.id = b.party_id AND p.company_id = b.company_id
          WHERE b.company_id = $1
          ORDER BY b.gold_balance DESC`, [user.companyId]);
      return res.rows;
    });
  }

  async lossEntries(user: AuthedUser, requestedBranchId?: string) {
    const branchId = branchScopeForList(user, requestedBranchId);
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT l.*, d.company_doc_no AS job_no FROM workshop_loss_entries l
           JOIN workshop_documents d ON d.id = l.job_id AND d.company_id = l.company_id
          WHERE l.company_id = $2 AND ($1::uuid IS NULL OR l.branch_id = $1)
          ORDER BY l.created_at DESC LIMIT 10000`, [branchId, user.companyId]);
      return res.rows;
    });
  }

  async pendingCharges(user: AuthedUser) {
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT c.*, e.full_name, d.company_doc_no AS job_no FROM workshop_charges c
           JOIN employees e ON e.id = c.employee_id AND e.company_id = c.company_id
           JOIN workshop_documents d ON d.id = c.job_id AND d.company_id = c.company_id
          WHERE c.company_id = $1 AND c.status = 'pending' ORDER BY c.created_at DESC LIMIT 10000`, [user.companyId]);
      return res.rows;
    });
  }
}
