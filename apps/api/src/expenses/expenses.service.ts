import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { AuditService } from '../audit/audit.service';
import { NumberingService } from '../numbering/numbering.service';
import { PostingService } from '../posting/posting.service';
import { dAdd, dIsZero, dMul, dNeg, dRound, GOLD_SCALE, MONEY_SCALE } from '../posting/dec';
import { vDocDate, vNonNeg, vPositive, vText } from '../common/validate';
import { appendGoldRateAuditNote, resolveBranchGoldRate } from '../common/branch-gold-rate';
import { AuthedUser } from '../auth/auth.types';
import { requireRight } from '../auth/rights';
import { resolveAccountBranch } from '../auth/branch-resolution';
import { assertCounterSessionLive, assertReferencesLive, ref, refs } from '../posting/deleted-reference.guard';
import { assertOwnCounterSession, mayUseAnyCounter } from '../counters/counter-binding';

/**
 * Expenses + Gold Expense (spec section 5). Expenses are shop costs: they
 * move the COUNTER (cash and/or gold out), never a party balance. Returns
 * (EXPR / GER) refund the expense back into the counter.
 */
@Injectable()
export class ExpensesService {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
    private readonly numbering: NumberingService,
    private readonly posting: PostingService,
  ) {}

  // ---- Expense types master (desktop tbl_Expense) ----
  // Full rule-9 management, mirroring the product-categories master: rename,
  // delete-with-reason and restore alongside create. All writes use the same
  // right as create ('expenses.create'), as categories use one right
  // ('products.manage') for every master operation.
  private typeCtx(user: AuthedUser) {
    return {
      companyId: user.companyId, employeeId: user.employeeId, sessionId: user.sessionId, deviceId: user.deviceId,
      entityTable: 'expense_types',
    };
  }

  // Tenant isolation: RLS is enabled but not FORCEd and the API connects as
  // table owner, so only explicit company_id predicates isolate tenants.
  // Every read/write below is scoped to user.companyId, and every foreign
  // key taken from the caller is asserted to belong to that company.
  private async assertBranchOwned(client: any, companyId: string, branchId: string): Promise<string> {
    await assertReferencesLive(client, companyId, [ref('branch', branchId)]);
    const res = await client.query(
      'SELECT code FROM branches WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL', [branchId, companyId]);
    if (!res.rows[0]) throw new BadRequestException('Branch not found');
    return res.rows[0].code;
  }
  private async assertExpenseTypeOwned(client: any, companyId: string, expenseTypeId?: string | null) {
    if (!expenseTypeId) return;
    await assertReferencesLive(client, companyId, [ref('expenseType', expenseTypeId)]);
    const res = await client.query(
      'SELECT id FROM expense_types WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL', [expenseTypeId, companyId]);
    if (!res.rows[0]) throw new BadRequestException('Expense type not found');
  }
  private async assertCounterSessionOwned(client: any, user: AuthedUser, sessionId?: string | null, branchId?: string) {
    if (!sessionId) return;
    const companyId = user.companyId;
    await assertCounterSessionLive(client, companyId, sessionId);
    await assertOwnCounterSession(client, user, sessionId);
    const res = await client.query(
      'SELECT id FROM counter_sessions WHERE id = $1 AND company_id = $2 AND ($3::uuid IS NULL OR branch_id = $3)',
      [sessionId, companyId, branchId ?? null]);
    if (!res.rows[0]) throw new BadRequestException('Counter session not found');
  }

  async listTypes(user: AuthedUser, deleted = false) {
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT id, name, deleted_at, delete_reason FROM expense_types
          WHERE company_id = $2
            AND (CASE WHEN $1 THEN deleted_at IS NOT NULL ELSE deleted_at IS NULL END)
          ORDER BY name`,
        [deleted, user.companyId],
      );
      return res.rows;
    });
  }

  async createType(user: AuthedUser, dto: { name: string }) {
    requireRight(user, 'expenses.create');
    // REQ-125 (masters): a type name is required and capped at 80 chars.
    const trimmed = vText(dto.name, 'Expense type name', { required: true, max: 80 });
    return this.db.withTenant(user.companyId, async (client) => {
      const dup = await client.query('SELECT id FROM expense_types WHERE company_id = $2 AND name = $1 AND deleted_at IS NULL', [trimmed, user.companyId]);
      if (dup.rows[0]) throw new ConflictException(`Expense type "${trimmed}" already exists`);
      const res = await client.query(
        'INSERT INTO expense_types (company_id, name) VALUES ($1,$2) RETURNING id',
        [user.companyId, trimmed],
      );
      const id: string = res.rows[0].id;
      await this.audit.log(client, {
        ...this.typeCtx(user), entityId: id, action: 'create', newValue: trimmed,
      });
      return { id, name: trimmed };
    });
  }

  async renameType(user: AuthedUser, id: string, name: string) {
    requireRight(user, 'expenses.create');
    // REQ-125 (masters): a type name is required and capped at 80 chars.
    const trimmed = vText(name, 'Expense type name', { required: true, max: 80 });
    return this.db.withTenant(user.companyId, async (client) => {
      const before = await client.query('SELECT * FROM expense_types WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL', [id, user.companyId]);
      if (!before.rows[0]) throw new NotFoundException('Expense type not found');
      const dup = await client.query('SELECT id FROM expense_types WHERE company_id = $3 AND name = $1 AND deleted_at IS NULL AND id <> $2', [trimmed, id, user.companyId]);
      if (dup.rows[0]) throw new ConflictException(`Expense type "${trimmed}" already exists`);
      await client.query('UPDATE expense_types SET name = $2 WHERE id = $1 AND company_id = $3', [id, trimmed, user.companyId]);
      const after = await client.query('SELECT * FROM expense_types WHERE id = $1 AND company_id = $2', [id, user.companyId]);
      await this.audit.logDiff(client, { ...this.typeCtx(user), entityId: id }, before.rows[0], after.rows[0], ['name']);
      return { ok: true };
    });
  }

  async deleteType(user: AuthedUser, id: string, reason: string) {
    requireRight(user, 'expenses.create');
    return this.db.withTenant(user.companyId, async (client) => {
      // A type in use by any live expense document (cash or gold) cannot be
      // deleted — the documents keep naming it in lists and registers.
      const used = await client.query(
        `SELECT
           (SELECT COUNT(*)::int FROM expense_documents WHERE expense_type_id = $1 AND company_id = $2 AND deleted_at IS NULL) +
           (SELECT COUNT(*)::int FROM gold_expense_documents WHERE expense_type_id = $1 AND company_id = $2 AND deleted_at IS NULL) AS n`,
        [id, user.companyId],
      );
      if (used.rows[0].n > 0) {
        throw new ConflictException(
          `This expense type is used by ${used.rows[0].n} expense document(s). It can only be deleted once no live document uses it.`,
        );
      }
      const res = await client.query(
        'UPDATE expense_types SET deleted_at = now(), deleted_by = $2, delete_reason = $3 WHERE id = $1 AND company_id = $4 AND deleted_at IS NULL RETURNING id',
        [id, user.employeeId, reason, user.companyId],
      );
      if (!res.rows[0]) throw new NotFoundException('Expense type not found');
      await this.audit.log(client, { ...this.typeCtx(user), entityId: id, action: 'delete', reason });
      return { ok: true };
    });
  }

  async restoreType(user: AuthedUser, id: string) {
    requireRight(user, 'expenses.create');
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        'UPDATE expense_types SET deleted_at = NULL, deleted_by = NULL, delete_reason = NULL WHERE id = $1 AND company_id = $2 AND deleted_at IS NOT NULL RETURNING id',
        [id, user.companyId],
      );
      if (!res.rows[0]) throw new NotFoundException('Deleted expense type not found');
      await this.audit.log(client, { ...this.typeCtx(user), entityId: id, action: 'restore' });
      return { ok: true };
    });
  }

  /** REQ-125 range validation for expense documents (create + draft edit):
   *  a cash expense carries an amount and/or a gold weight — both >= 0 and
   *  at least one > 0; a gold expense's gold weight carries it (> 0) with
   *  its rate >= 0. */
  private validateDoc(table: 'expense_documents' | 'gold_expense_documents', dto: any) {
    vDocDate(dto.docDate);
    if (table === 'expense_documents') {
      vNonNeg(dto.amount, 'Amount');
      vNonNeg(dto.goldWeight, 'Gold weight');
      if (dIsZero(String(dto.amount ?? '0'), 10) && dIsZero(String(dto.goldWeight ?? '0'), 10)) {
        throw new BadRequestException('An expense must move something — enter an amount or a gold weight greater than 0');
      }
    } else {
      vPositive(dto.goldWeight, 'Gold weight');
      vNonNeg(dto.goldRate, 'Gold rate');
    }
  }

  // ---- Generic document engine for the two expense tables ----
  private async createDoc(user: AuthedUser, table: 'expense_documents' | 'gold_expense_documents', right: string, dto: any) {
    requireRight(user, right);
    // Single branch (owner, 16 Dec 2026): branch staff act only in
    // their one branch — a different client-sent branchId is refused.
    dto.branchId = resolveAccountBranch(user, dto.branchId);
    this.validateDoc(table, dto);
    return this.db.withTenant(user.companyId, async (client) => {
      await this.assertBranchOwned(client, user.companyId, dto.branchId);
      await this.assertExpenseTypeOwned(client, user.companyId, dto.expenseTypeId);
      await this.assertCounterSessionOwned(client, user, dto.counterSessionId, dto.branchId);
      let res: any;
      // Gold expense: omitted/blank rate defaults to the branch's latest
      // gold rate; a differing entered rate is an audited override.
      const rate = table === 'gold_expense_documents'
        ? await resolveBranchGoldRate(client, { companyId: user.companyId, branchId: dto.branchId, provided: dto.goldRate })
        : null;
      if (table === 'expense_documents') {
        res = await client.query(
          `INSERT INTO expense_documents (company_id, branch_id, expense_type_id, doc_date, description, amount, gold_weight, counter_session_id, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
          [user.companyId, dto.branchId, dto.expenseTypeId ?? null, dto.docDate, dto.description ?? null,
           dto.amount ?? '0', dto.goldWeight ?? '0', dto.counterSessionId ?? null, user.employeeId],
        );
      } else {
        const amountEquivalent = dRound(dMul(dto.goldWeight ?? '0', rate!.rate, 10), 0);
        res = await client.query(
          `INSERT INTO gold_expense_documents (company_id, branch_id, expense_type_id, doc_date, description, gold_weight, gold_rate, amount_equivalent, counter_session_id, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
          [user.companyId, dto.branchId, dto.expenseTypeId ?? null, dto.docDate, dto.description ?? null,
           dto.goldWeight ?? '0', rate!.rate, amountEquivalent, dto.counterSessionId ?? null, user.employeeId],
        );
      }
      const id: string = res.rows[0].id;
      await this.audit.log(client, {
        companyId: user.companyId, employeeId: user.employeeId, sessionId: user.sessionId, deviceId: user.deviceId,
        entityTable: table, branchId: dto.branchId, entityId: id, action: 'create',
        newValue: appendGoldRateAuditNote(undefined, rate),
      });
      return { id, status: 'draft' };
    });
  }

  private async postDoc(user: AuthedUser, table: 'expense_documents' | 'gold_expense_documents', prefix: string, right: string, id: string) {
    requireRight(user, right);
    return this.db.withTenant(user.companyId, async (client) => {
      const docRes = await client.query(`SELECT * FROM ${table} WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL FOR UPDATE`, [id, user.companyId]);
      const doc = docRes.rows[0];
      if (!doc) throw new NotFoundException('Document not found');
      if (doc.status !== 'draft') throw new BadRequestException('Only a draft can be posted');
      if (doc.is_return) throw new BadRequestException('Return documents are posted through the return action');
      await assertReferencesLive(client, user.companyId, [ref('branch', doc.branch_id), ref('expenseType', doc.expense_type_id)]);
      await assertCounterSessionLive(client, user.companyId, doc.counter_session_id);
      const branchCode = await this.assertBranchOwned(client, user.companyId, doc.branch_id);
      const numbers = await this.numbering.allocate(client, {
        companyId: user.companyId, branchId: doc.branch_id, branchCode,
        docType: prefix, year: new Date(doc.doc_date).getFullYear(),
      });
      if (doc.counter_session_id) {
        await this.posting.applyCounterMovement(client, {
          companyId: user.companyId, employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user), sessionId: doc.counter_session_id, entityTable: table, entityId: id,
          documentNo: numbers.companyDocNo,
          dGold: dNeg(doc.gold_weight, GOLD_SCALE),
          dAmount: table === 'expense_documents' ? dNeg(doc.amount, MONEY_SCALE) : '0',
        });
      }
      await client.query(`UPDATE ${table} SET status = 'posted', company_doc_no = $1, branch_serial_no = $2 WHERE id = $3 AND company_id = $4`,
        [numbers.companyDocNo, numbers.branchSerialNo, id, user.companyId]);
      await this.audit.log(client, {
        companyId: user.companyId, employeeId: user.employeeId, sessionId: user.sessionId, deviceId: user.deviceId,
        entityTable: table, branchId: doc.branch_id, entityId: id, action: 'post', documentNo: numbers.companyDocNo,
      });
      return { id, ...numbers };
    });
  }

  private async returnDoc(user: AuthedUser, table: 'expense_documents' | 'gold_expense_documents', prefix: string, right: string,
                          originalId: string, dto: { docDate: string; counterSessionId?: string; narration?: string }) {
    requireRight(user, right);
    vDocDate(dto.docDate);
    return this.db.withTenant(user.companyId, async (client) => {
      const origRes = await client.query(`SELECT * FROM ${table} WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL FOR UPDATE`, [originalId, user.companyId]);
      const orig = origRes.rows[0];
      if (!orig) throw new NotFoundException('Original document not found');
      if (orig.status !== 'posted' || orig.is_return) throw new BadRequestException('Only a posted document can be returned');
      const existing = await client.query(
        `SELECT id FROM ${table} WHERE original_document_id = $1 AND company_id = $2 AND is_return = true AND status = 'posted'`, [originalId, user.companyId]);
      if (existing.rows[0]) throw new BadRequestException('This document has already been returned');
      await assertReferencesLive(client, user.companyId, [ref('branch', orig.branch_id), ref('expenseType', orig.expense_type_id)]);
      await assertCounterSessionLive(client, user.companyId, dto.counterSessionId);
      await this.assertCounterSessionOwned(client, user, dto.counterSessionId, orig.branch_id);
      const branchCode = await this.assertBranchOwned(client, user.companyId, orig.branch_id);
      const numbers = await this.numbering.allocate(client, {
        companyId: user.companyId, branchId: orig.branch_id, branchCode,
        docType: prefix, year: new Date(dto.docDate).getFullYear(),
      });
      let ret: any;
      if (table === 'expense_documents') {
        ret = await client.query(
          `INSERT INTO expense_documents (company_id, branch_id, expense_type_id, doc_date, status, description, amount, gold_weight,
                                          counter_session_id, is_return, original_document_id, company_doc_no, branch_serial_no, created_by)
           VALUES ($1,$2,$3,$4,'posted',$5,$6,$7,$8,true,$9,$10,$11,$12) RETURNING id`,
          [user.companyId, orig.branch_id, orig.expense_type_id, dto.docDate,
           dto.narration ?? `Return of ${orig.company_doc_no}`, orig.amount, orig.gold_weight,
           dto.counterSessionId ?? null, originalId, numbers.companyDocNo, numbers.branchSerialNo, user.employeeId],
        );
      } else {
        ret = await client.query(
          `INSERT INTO gold_expense_documents (company_id, branch_id, expense_type_id, doc_date, status, description, gold_weight, gold_rate,
                                               amount_equivalent, counter_session_id, is_return, original_document_id, company_doc_no, branch_serial_no, created_by)
           VALUES ($1,$2,$3,$4,'posted',$5,$6,$7,$8,$9,true,$10,$11,$12,$13) RETURNING id`,
          [user.companyId, orig.branch_id, orig.expense_type_id, dto.docDate,
           dto.narration ?? `Return of ${orig.company_doc_no}`, orig.gold_weight, orig.gold_rate, orig.amount_equivalent,
           dto.counterSessionId ?? null, originalId, numbers.companyDocNo, numbers.branchSerialNo, user.employeeId],
        );
      }
      const returnId: string = ret.rows[0].id;
      if (dto.counterSessionId) {
        await this.posting.applyCounterMovement(client, {
          companyId: user.companyId, employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user), sessionId: dto.counterSessionId, entityTable: table, entityId: returnId,
          documentNo: numbers.companyDocNo,
          dGold: orig.gold_weight,
          dAmount: table === 'expense_documents' ? orig.amount : '0',
        });
      }
      await this.audit.log(client, {
        companyId: user.companyId, employeeId: user.employeeId, sessionId: user.sessionId, deviceId: user.deviceId,
        entityTable: table, branchId: orig.branch_id, entityId: returnId, action: 'return',
        documentNo: numbers.companyDocNo, newValue: `returns ${orig.company_doc_no}`,
      });
      return { id: returnId, ...numbers };
    });
  }

  // ---- DC.2: view-one, draft edit, draft delete/restore (generic engine) ----
  // Expense documents are header-only (no line table): view-one is the
  // header with its expense type name joined.

  private async getDoc(user: AuthedUser, table: 'expense_documents' | 'gold_expense_documents', id: string) {
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT d.*, t.name AS expense_type_name FROM ${table} d
           LEFT JOIN expense_types t ON t.id = d.expense_type_id AND t.company_id = d.company_id
          WHERE d.id = $1 AND d.company_id = $2 AND d.deleted_at IS NULL`,
        [id, user.companyId],
      );
      if (!res.rows[0]) throw new NotFoundException('Document not found');
      return res.rows[0];
    });
  }

  private async loadDraftDoc(client: any, companyId: string, table: 'expense_documents' | 'gold_expense_documents', returnPrefix: string, id: string) {
    const res = await client.query(`SELECT * FROM ${table} WHERE id = $1 AND company_id = $2 FOR UPDATE`, [id, companyId]);
    if (!res.rows[0] || res.rows[0].deleted_at) throw new NotFoundException('Document not found');
    if (res.rows[0].status !== 'draft') {
      throw new BadRequestException(`Only a draft can be changed — a posted expense document is corrected with its paired Return document (${returnPrefix})`);
    }
    return res.rows[0];
  }

  private async updateDoc(user: AuthedUser, table: 'expense_documents' | 'gold_expense_documents', returnPrefix: string, right: string, id: string, dto: any) {
    requireRight(user, right);
    this.validateDoc(table, dto);
    return this.db.withTenant(user.companyId, async (client) => {
      const doc = await this.loadDraftDoc(client, user.companyId, table, returnPrefix, id);
      await this.assertExpenseTypeOwned(client, user.companyId, dto.expenseTypeId);
      await this.assertCounterSessionOwned(client, user, dto.counterSessionId, doc.branch_id);
      // Gold expense edit: omitted/blank keeps the stored rate; a
      // provided rate differing from the branch rate is an override.
      const rate = table === 'gold_expense_documents'
        ? await resolveBranchGoldRate(client, { companyId: user.companyId, branchId: doc.branch_id, provided: dto.goldRate, fallback: doc.gold_rate })
        : null;
      if (table === 'expense_documents') {
        await client.query(
          `UPDATE expense_documents SET expense_type_id = $2, doc_date = $3, description = $4, amount = $5,
                  gold_weight = $6, counter_session_id = $7 WHERE id = $1 AND company_id = $8`,
          [id, dto.expenseTypeId ?? null, dto.docDate, dto.description ?? null,
           dto.amount ?? '0', dto.goldWeight ?? '0', dto.counterSessionId ?? null, user.companyId],
        );
      } else {
        // amount_equivalent is recomputed with the create-time formula.
        const amountEquivalent = dRound(dMul(dto.goldWeight ?? '0', rate!.rate, 10), 0);
        await client.query(
          `UPDATE gold_expense_documents SET expense_type_id = $2, doc_date = $3, description = $4, gold_weight = $5,
                  gold_rate = $6, amount_equivalent = $7, counter_session_id = $8 WHERE id = $1 AND company_id = $9`,
          [id, dto.expenseTypeId ?? null, dto.docDate, dto.description ?? null,
           dto.goldWeight ?? '0', rate!.rate, amountEquivalent, dto.counterSessionId ?? null, user.companyId],
        );
      }
      await this.audit.log(client, {
        companyId: user.companyId, employeeId: user.employeeId, sessionId: user.sessionId, deviceId: user.deviceId,
        entityTable: table, branchId: doc.branch_id, entityId: id, action: 'update',
        newValue: appendGoldRateAuditNote(undefined, rate),
      });
      return { id, status: 'draft' };
    });
  }

  private async deleteDoc(user: AuthedUser, table: 'expense_documents' | 'gold_expense_documents', returnPrefix: string, right: string, id: string, reason: string) {
    requireRight(user, right);
    if (!reason?.trim()) throw new BadRequestException('A reason is required to delete a document');
    return this.db.withTenant(user.companyId, async (client) => {
      const doc = await this.loadDraftDoc(client, user.companyId, table, returnPrefix, id);
      await client.query(
        `UPDATE ${table} SET deleted_at = now(), deleted_by = $2, delete_reason = $3 WHERE id = $1 AND company_id = $4`,
        [id, user.employeeId, reason, user.companyId],
      );
      await this.audit.log(client, {
        companyId: user.companyId, employeeId: user.employeeId, sessionId: user.sessionId, deviceId: user.deviceId,
        entityTable: table, branchId: doc.branch_id, entityId: id, action: 'delete', newValue: reason,
      });
      return { id, deleted: true };
    });
  }

  private async restoreDoc(user: AuthedUser, table: 'expense_documents' | 'gold_expense_documents', right: string, id: string) {
    requireRight(user, right);
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(`SELECT * FROM ${table} WHERE id = $1 AND company_id = $2 FOR UPDATE`, [id, user.companyId]);
      if (!res.rows[0] || !res.rows[0].deleted_at) throw new NotFoundException('Deleted document not found');
      await assertReferencesLive(client, user.companyId, [ref('branch', res.rows[0].branch_id), ref('expenseType', res.rows[0].expense_type_id)]);
      await client.query(
        `UPDATE ${table} SET deleted_at = NULL, deleted_by = NULL, delete_reason = NULL WHERE id = $1 AND company_id = $2`,
        [id, user.companyId],
      );
      await this.audit.log(client, {
        companyId: user.companyId, employeeId: user.employeeId, sessionId: user.sessionId, deviceId: user.deviceId,
        entityTable: table, branchId: res.rows[0].branch_id, entityId: id, action: 'restore',
      });
      return { id, restored: true };
    });
  }

  // ---- Expenses (EXP / EXPR) ----
  createExpense(user: AuthedUser, dto: any) { return this.createDoc(user, 'expense_documents', 'expenses.create', dto); }
  postExpense(user: AuthedUser, id: string) { return this.postDoc(user, 'expense_documents', 'EXP', 'expenses.post', id); }
  returnExpense(user: AuthedUser, id: string, dto: any) { return this.returnDoc(user, 'expense_documents', 'EXPR', 'expenses.return', id, dto); }
  getExpense(user: AuthedUser, id: string) { return this.getDoc(user, 'expense_documents', id); }
  updateExpense(user: AuthedUser, id: string, dto: any) { return this.updateDoc(user, 'expense_documents', 'EXPR', 'expenses.create', id, dto); }
  deleteExpense(user: AuthedUser, id: string, reason: string) { return this.deleteDoc(user, 'expense_documents', 'EXPR', 'expenses.create', id, reason); }
  restoreExpense(user: AuthedUser, id: string) { return this.restoreDoc(user, 'expense_documents', 'expenses.create', id); }

  // ---- Gold Expense (GE / GER) ----
  // Gold expenses ride the one Expenses grant (audit 16 Dec 2026):
  // templates/matrix/menu hold expenses.*, never gold_expense.*.
  createGoldExpense(user: AuthedUser, dto: any) { return this.createDoc(user, 'gold_expense_documents', 'expenses.create', dto); }
  postGoldExpense(user: AuthedUser, id: string) { return this.postDoc(user, 'gold_expense_documents', 'GE', 'expenses.post', id); }
  returnGoldExpense(user: AuthedUser, id: string, dto: any) { return this.returnDoc(user, 'gold_expense_documents', 'GER', 'expenses.return', id, dto); }
  getGoldExpense(user: AuthedUser, id: string) { return this.getDoc(user, 'gold_expense_documents', id); }
  updateGoldExpense(user: AuthedUser, id: string, dto: any) { return this.updateDoc(user, 'gold_expense_documents', 'GER', 'expenses.create', id, dto); }
  deleteGoldExpense(user: AuthedUser, id: string, reason: string) { return this.deleteDoc(user, 'gold_expense_documents', 'GER', 'expenses.create', id, reason); }
  restoreGoldExpense(user: AuthedUser, id: string) { return this.restoreDoc(user, 'gold_expense_documents', 'expenses.create', id); }

  async list(user: AuthedUser, table: 'expense_documents' | 'gold_expense_documents', filter: { status?: string; deleted?: boolean } = {}) {
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT d.*, t.name AS expense_type_name FROM ${table} d
           LEFT JOIN expense_types t ON t.id = d.expense_type_id AND t.company_id = d.company_id
          WHERE d.company_id = $3
            AND ($2::boolean AND d.deleted_at IS NOT NULL OR NOT $2::boolean AND d.deleted_at IS NULL)
            AND ($1::text IS NULL OR d.status = $1)
          ORDER BY d.created_at DESC LIMIT 10000`,
        [filter.status ?? null, !!filter.deleted, user.companyId],
      );
      return res.rows;
    });
  }
}
