import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PoolClient } from 'pg';
import { DbService } from '../db/db.service';
import { AuditService } from '../audit/audit.service';
import { NumberingService } from '../numbering/numbering.service';
import { PostingService } from '../posting/posting.service';
import { AuthedUser } from '../auth/auth.types';
import { requireRight } from '../auth/rights';
import { vDec, vDocDate, vNonNeg } from '../common/validate';

export interface BalanceLine { partyId: string; gold: string; amount: string }
export interface StockLine { productId: string; qty: string; weight: string }

/**
 * Opening Balance (OB) and Opening Stock (OS) documents (spec section 9.11) —
 * also the Gate 0 migration vehicle: every party's stored desktop balance and
 * every branch's stored stock enter the new system as a posted OB/OS document.
 * Drafts carry NO numbers; posting allocates the dual numbers atomically and
 * applies the balances in the same transaction (spec section 8A, build rule 1:
 * this is the Phase 1 posting path for openings — the Phase 2 PostingService
 * will own all later movements). After a branch is opened, further changes
 * are only dated Opening Adjustments with a reason.
 */
@Injectable()
export class OpeningsService {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
    private readonly numbering: NumberingService,
    private readonly posting: PostingService,
  ) {}

  private async branch(client: PoolClient, branchId: string) {
    const res = await client.query('SELECT id, code, is_opened FROM branches WHERE id = $1 AND deleted_at IS NULL', [branchId]);
    if (!res.rows[0]) throw new NotFoundException('Branch not found');
    return res.rows[0] as { id: string; code: string; is_opened: boolean };
  }

  private checkAdjustmentRules(branch: { is_opened: boolean }, isAdjustment: boolean, reason?: string) {
    if (branch.is_opened && !isAdjustment) {
      throw new BadRequestException('Branch is already opened — further changes must be an Opening Adjustment with a reason');
    }
    if (isAdjustment && !reason?.trim()) {
      throw new BadRequestException('An Opening Adjustment requires a reason');
    }
  }

  /** REQ-125: as-of date sane; OB lines are SIGNED balances (the matrix's
   *  one exception) so they get a format check only — negatives allowed. */
  private validateBalanceLines(dto: { asOfDate: string; lines: BalanceLine[] }) {
    vDocDate(dto.asOfDate, 'As-of date');
    for (const line of dto.lines ?? []) {
      line.gold = vDec(line.gold, 'Opening gold');
      line.amount = vDec(line.amount, 'Opening amount');
    }
  }

  /** REQ-125: OS lines are NOT signed — qty >= 0, weight >= 0. */
  private validateStockLines(dto: { asOfDate: string; lines: StockLine[] }) {
    vDocDate(dto.asOfDate, 'As-of date');
    for (const line of dto.lines ?? []) {
      line.qty = vDec(line.qty, 'Quantity', { min: '0' });
      line.weight = vNonNeg(line.weight, 'Weight');
    }
  }

  async createBalanceDoc(user: AuthedUser, dto: { branchId: string; asOfDate: string; isAdjustment?: boolean; adjustmentReason?: string; lines: BalanceLine[] }) {
    requireRight(user, 'openings.manage');
    this.validateBalanceLines(dto);
    return this.db.withTenant(user.companyId, async (client) => {
      const branch = await this.branch(client, dto.branchId);
      this.checkAdjustmentRules(branch, !!dto.isAdjustment, dto.adjustmentReason);
      const doc = await client.query(
        `INSERT INTO opening_balance_documents (company_id, branch_id, as_of_date, is_adjustment, adjustment_reason, created_by)
         VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
        [user.companyId, dto.branchId, dto.asOfDate, !!dto.isAdjustment, dto.adjustmentReason ?? null, user.employeeId],
      );
      for (const line of dto.lines) {
        await client.query(
          'INSERT INTO opening_balance_lines (document_id, party_id, gold, amount) VALUES ($1,$2,$3,$4)',
          [doc.rows[0].id, line.partyId, line.gold, line.amount],
        );
      }
      await this.audit.log(client, {
        companyId: user.companyId, branchId: dto.branchId, employeeId: user.employeeId, sessionId: user.sessionId,
        deviceId: user.deviceId, entityTable: 'opening_balance_documents', entityId: doc.rows[0].id, action: 'create',
        newValue: `${dto.lines.length} lines as of ${dto.asOfDate}`,
      });
      return { id: doc.rows[0].id, status: 'draft' };
    });
  }

  async postBalanceDoc(user: AuthedUser, id: string) {
    requireRight(user, 'openings.post');
    return this.db.withTenant(user.companyId, async (client) => {
      const docRes = await client.query('SELECT * FROM opening_balance_documents WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [id]);
      const doc = docRes.rows[0];
      if (!doc) throw new NotFoundException('Opening document not found');
      if (doc.status !== 'draft') throw new BadRequestException('Only a draft can be posted');
      const lineCount = await client.query('SELECT COUNT(*)::int AS n FROM opening_balance_lines WHERE document_id = $1', [id]);
      if (lineCount.rows[0].n === 0) throw new BadRequestException('A document with no lines cannot be posted');
      const branch = await this.branch(client, doc.branch_id);
      const year = new Date(doc.as_of_date).getFullYear();
      const numbers = await this.numbering.allocate(client, {
        companyId: user.companyId, branchId: doc.branch_id, branchCode: branch.code, docType: 'OB', year,
      });
      const lines = await client.query('SELECT party_id, gold, amount FROM opening_balance_lines WHERE document_id = $1', [id]);
      for (const line of lines.rows) {
        await this.posting.applyPartyDelta(client, user.companyId, line.party_id, line.gold, line.amount, { entityTable: 'opening_balance_documents', entityId: id, documentNo: numbers.companyDocNo, docDate: doc.as_of_date });
      }
      await client.query(
        'UPDATE opening_balance_documents SET status = $1, company_doc_no = $2, branch_serial_no = $3 WHERE id = $4',
        ['posted', numbers.companyDocNo, numbers.branchSerialNo, id],
      );
      await this.audit.log(client, {
        companyId: user.companyId, branchId: doc.branch_id, employeeId: user.employeeId, sessionId: user.sessionId,
        deviceId: user.deviceId, entityTable: 'opening_balance_documents', entityId: id, action: 'post',
        documentNo: numbers.companyDocNo, newValue: numbers.branchSerialNo,
      });
      await this.maybeMarkBranchOpened(client, doc.branch_id);
      return { id, ...numbers };
    });
  }

  /**
   * REQ-150: record a single party's opening balance inline at party
   * creation — the same OB document, numbering, posting and audit as the
   * two-step Openings flow, executed on the caller's transaction client so
   * the party and its opening post or fail together. gold/amount arrive
   * SIGNED (positive = the party owes the shop). On an already-opened
   * branch the document is an Opening Adjustment with a system reason, per
   * the section 9.11 correction rule.
   */
  async recordPartyOpening(
    client: PoolClient,
    user: AuthedUser,
    input: { branchId: string; partyId: string; gold: string; amount: string; asOfDate: string },
  ): Promise<{ companyDocNo: string; branchSerialNo: string }> {
    const branch = await this.branch(client, input.branchId);
    const isAdjustment = branch.is_opened;
    const doc = await client.query(
      `INSERT INTO opening_balance_documents (company_id, branch_id, as_of_date, is_adjustment, adjustment_reason, created_by)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [user.companyId, input.branchId, input.asOfDate, isAdjustment,
       isAdjustment ? 'Opening balance entered at party creation' : null, user.employeeId],
    );
    const docId: string = doc.rows[0].id;
    await client.query(
      'INSERT INTO opening_balance_lines (document_id, party_id, gold, amount) VALUES ($1,$2,$3,$4)',
      [docId, input.partyId, input.gold, input.amount],
    );
    const year = new Date(input.asOfDate).getFullYear();
    const numbers = await this.numbering.allocate(client, {
      companyId: user.companyId, branchId: input.branchId, branchCode: branch.code, docType: 'OB', year,
    });
    await this.posting.applyPartyDelta(client, user.companyId, input.partyId, input.gold, input.amount, {
      entityTable: 'opening_balance_documents', entityId: docId, documentNo: numbers.companyDocNo, docDate: input.asOfDate,
    });
    await client.query(
      'UPDATE opening_balance_documents SET status = $1, company_doc_no = $2, branch_serial_no = $3 WHERE id = $4',
      ['posted', numbers.companyDocNo, numbers.branchSerialNo, docId],
    );
    await this.audit.log(client, {
      companyId: user.companyId, branchId: input.branchId, employeeId: user.employeeId, sessionId: user.sessionId,
      deviceId: user.deviceId, entityTable: 'opening_balance_documents', entityId: docId, action: 'post',
      documentNo: numbers.companyDocNo, newValue: `Party opening at creation (${numbers.branchSerialNo})`,
    });
    await this.maybeMarkBranchOpened(client, input.branchId);
    return numbers;
  }

  async createStockDoc(user: AuthedUser, dto: { branchId: string; asOfDate: string; isAdjustment?: boolean; adjustmentReason?: string; lines: StockLine[] }) {
    requireRight(user, 'openings.manage');
    this.validateStockLines(dto);
    return this.db.withTenant(user.companyId, async (client) => {
      const branch = await this.branch(client, dto.branchId);
      this.checkAdjustmentRules(branch, !!dto.isAdjustment, dto.adjustmentReason);
      const doc = await client.query(
        `INSERT INTO opening_stock_documents (company_id, branch_id, as_of_date, is_adjustment, adjustment_reason, created_by)
         VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
        [user.companyId, dto.branchId, dto.asOfDate, !!dto.isAdjustment, dto.adjustmentReason ?? null, user.employeeId],
      );
      for (const line of dto.lines) {
        await client.query(
          'INSERT INTO opening_stock_lines (document_id, product_id, qty, weight) VALUES ($1,$2,$3,$4)',
          [doc.rows[0].id, line.productId, line.qty, line.weight],
        );
      }
      await this.audit.log(client, {
        companyId: user.companyId, branchId: dto.branchId, employeeId: user.employeeId, sessionId: user.sessionId,
        deviceId: user.deviceId, entityTable: 'opening_stock_documents', entityId: doc.rows[0].id, action: 'create',
        newValue: `${dto.lines.length} lines as of ${dto.asOfDate}`,
      });
      return { id: doc.rows[0].id, status: 'draft' };
    });
  }

  async postStockDoc(user: AuthedUser, id: string) {
    requireRight(user, 'openings.post');
    return this.db.withTenant(user.companyId, async (client) => {
      const docRes = await client.query('SELECT * FROM opening_stock_documents WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [id]);
      const doc = docRes.rows[0];
      if (!doc) throw new NotFoundException('Opening document not found');
      if (doc.status !== 'draft') throw new BadRequestException('Only a draft can be posted');
      const lineCount = await client.query('SELECT COUNT(*)::int AS n FROM opening_stock_lines WHERE document_id = $1', [id]);
      if (lineCount.rows[0].n === 0) throw new BadRequestException('A document with no lines cannot be posted');
      const branch = await this.branch(client, doc.branch_id);
      const year = new Date(doc.as_of_date).getFullYear();
      const numbers = await this.numbering.allocate(client, {
        companyId: user.companyId, branchId: doc.branch_id, branchCode: branch.code, docType: 'OS', year,
      });
      const lines = await client.query('SELECT product_id, qty, weight FROM opening_stock_lines WHERE document_id = $1', [id]);
      for (const line of lines.rows) {
        await this.posting.applyStockDelta(client, user.companyId, doc.branch_id, line.product_id, line.qty, line.weight);
      }
      await client.query(
        'UPDATE opening_stock_documents SET status = $1, company_doc_no = $2, branch_serial_no = $3 WHERE id = $4',
        ['posted', numbers.companyDocNo, numbers.branchSerialNo, id],
      );
      await this.audit.log(client, {
        companyId: user.companyId, branchId: doc.branch_id, employeeId: user.employeeId, sessionId: user.sessionId,
        deviceId: user.deviceId, entityTable: 'opening_stock_documents', entityId: id, action: 'post',
        documentNo: numbers.companyDocNo, newValue: numbers.branchSerialNo,
      });
      await this.maybeMarkBranchOpened(client, doc.branch_id);
      return { id, ...numbers };
    });
  }

  private async maybeMarkBranchOpened(client: PoolClient, branchId: string) {
    const res = await client.query(
      `SELECT (EXISTS (SELECT 1 FROM opening_balance_documents WHERE branch_id = $1 AND status = 'posted')) AS has_ob,
              (EXISTS (SELECT 1 FROM opening_stock_documents   WHERE branch_id = $1 AND status = 'posted')) AS has_os`,
      [branchId],
    );
    if (res.rows[0].has_ob && res.rows[0].has_os) {
      await client.query('UPDATE branches SET is_opened = true WHERE id = $1', [branchId]);
    }
  }

  async listBalanceDocs(user: AuthedUser, filter: { branchId?: string; status?: string; deleted?: boolean } = {}) {
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT d.id, d.branch_id, d.company_doc_no, d.branch_serial_no, d.as_of_date, d.status, d.is_adjustment,
                d.deleted_at, d.delete_reason,
                (SELECT COUNT(*) FROM opening_balance_lines l WHERE l.document_id = d.id) AS line_count,
                COALESCE((SELECT SUM(l.gold) FROM opening_balance_lines l WHERE l.document_id = d.id), 0) AS total_gold,
                COALESCE((SELECT SUM(l.amount) FROM opening_balance_lines l WHERE l.document_id = d.id), 0) AS total_amount
           FROM opening_balance_documents d
          WHERE ($3::boolean AND d.deleted_at IS NOT NULL OR NOT $3::boolean AND d.deleted_at IS NULL)
            AND ($1::uuid IS NULL OR d.branch_id = $1) AND ($2::text IS NULL OR d.status = $2)
          ORDER BY d.created_at DESC`,
        [filter.branchId ?? null, filter.status ?? null, !!filter.deleted],
      );
      return res.rows;
    });
  }

  async listStockDocs(user: AuthedUser, filter: { branchId?: string; status?: string; deleted?: boolean } = {}) {
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT d.id, d.branch_id, d.company_doc_no, d.branch_serial_no, d.as_of_date, d.status, d.is_adjustment,
                d.deleted_at, d.delete_reason,
                (SELECT COUNT(*) FROM opening_stock_lines l WHERE l.document_id = d.id) AS line_count,
                COALESCE((SELECT SUM(l.qty) FROM opening_stock_lines l WHERE l.document_id = d.id), 0) AS total_qty,
                COALESCE((SELECT SUM(l.weight) FROM opening_stock_lines l WHERE l.document_id = d.id), 0) AS total_weight
           FROM opening_stock_documents d
          WHERE ($3::boolean AND d.deleted_at IS NOT NULL OR NOT $3::boolean AND d.deleted_at IS NULL)
            AND ($1::uuid IS NULL OR d.branch_id = $1) AND ($2::text IS NULL OR d.status = $2)
          ORDER BY d.created_at DESC`,
        [filter.branchId ?? null, filter.status ?? null, !!filter.deleted],
      );
      return res.rows;
    });
  }

  // ---- DC.1: view-one with lines, draft edit, draft delete/restore ----
  // Posted opening documents are never edited or deleted (spec 5A pattern):
  // a posted opening is corrected by a dated Opening Adjustment.

  async getBalanceDoc(user: AuthedUser, id: string) {
    return this.db.withTenant(user.companyId, async (client) => {
      const doc = await client.query('SELECT * FROM opening_balance_documents WHERE id = $1 AND deleted_at IS NULL', [id]);
      if (!doc.rows[0]) throw new NotFoundException('Opening document not found');
      const lines = await client.query(
        `SELECT l.id, l.party_id, p.name AS party_name, l.gold, l.amount
           FROM opening_balance_lines l JOIN parties p ON p.id = l.party_id
          WHERE l.document_id = $1 ORDER BY l.id`,
        [id],
      );
      const totals = await client.query(
        'SELECT COALESCE(SUM(gold),0) AS gold, COALESCE(SUM(amount),0) AS amount FROM opening_balance_lines WHERE document_id = $1',
        [id],
      );
      return { ...doc.rows[0], lines: lines.rows, totals: totals.rows[0] };
    });
  }

  async getStockDoc(user: AuthedUser, id: string) {
    return this.db.withTenant(user.companyId, async (client) => {
      const doc = await client.query('SELECT * FROM opening_stock_documents WHERE id = $1 AND deleted_at IS NULL', [id]);
      if (!doc.rows[0]) throw new NotFoundException('Opening document not found');
      const lines = await client.query(
        `SELECT l.id, l.product_id, p.name AS product_name, p.sku AS product_sku, l.qty, l.weight
           FROM opening_stock_lines l JOIN products p ON p.id = l.product_id
          WHERE l.document_id = $1 ORDER BY l.id`,
        [id],
      );
      const totals = await client.query(
        'SELECT COALESCE(SUM(qty),0) AS qty, COALESCE(SUM(weight),0) AS weight FROM opening_stock_lines WHERE document_id = $1',
        [id],
      );
      return { ...doc.rows[0], lines: lines.rows, totals: totals.rows[0] };
    });
  }

  private async loadDraft(client: PoolClient, table: 'opening_balance_documents' | 'opening_stock_documents', id: string) {
    const doc = await client.query(`SELECT * FROM ${table} WHERE id = $1 FOR UPDATE`, [id]);
    if (!doc.rows[0] || doc.rows[0].deleted_at) throw new NotFoundException('Opening document not found');
    if (doc.rows[0].status !== 'draft') {
      throw new BadRequestException('Only a draft can be changed — a posted opening is corrected with an Opening Adjustment');
    }
    return doc.rows[0];
  }

  async updateBalanceDoc(user: AuthedUser, id: string, dto: { asOfDate: string; isAdjustment?: boolean; adjustmentReason?: string; lines: BalanceLine[] }) {
    requireRight(user, 'openings.manage');
    this.validateBalanceLines(dto);
    return this.db.withTenant(user.companyId, async (client) => {
      const doc = await this.loadDraft(client, 'opening_balance_documents', id);
      const branch = await this.branch(client, doc.branch_id);
      this.checkAdjustmentRules(branch, !!dto.isAdjustment, dto.adjustmentReason);
      await client.query(
        'UPDATE opening_balance_documents SET as_of_date = $2, is_adjustment = $3, adjustment_reason = $4 WHERE id = $1',
        [id, dto.asOfDate, !!dto.isAdjustment, dto.adjustmentReason ?? null],
      );
      await client.query('DELETE FROM opening_balance_lines WHERE document_id = $1', [id]);
      for (const line of dto.lines) {
        await client.query(
          'INSERT INTO opening_balance_lines (document_id, party_id, gold, amount) VALUES ($1,$2,$3,$4)',
          [id, line.partyId, line.gold, line.amount],
        );
      }
      await this.audit.log(client, {
        companyId: user.companyId, branchId: doc.branch_id, employeeId: user.employeeId, sessionId: user.sessionId,
        deviceId: user.deviceId, entityTable: 'opening_balance_documents', entityId: id, action: 'update',
        newValue: `draft edited: ${dto.lines.length} lines as of ${dto.asOfDate}`,
      });
      return { id, status: 'draft' };
    });
  }

  async updateStockDoc(user: AuthedUser, id: string, dto: { asOfDate: string; isAdjustment?: boolean; adjustmentReason?: string; lines: StockLine[] }) {
    requireRight(user, 'openings.manage');
    this.validateStockLines(dto);
    return this.db.withTenant(user.companyId, async (client) => {
      const doc = await this.loadDraft(client, 'opening_stock_documents', id);
      const branch = await this.branch(client, doc.branch_id);
      this.checkAdjustmentRules(branch, !!dto.isAdjustment, dto.adjustmentReason);
      await client.query(
        'UPDATE opening_stock_documents SET as_of_date = $2, is_adjustment = $3, adjustment_reason = $4 WHERE id = $1',
        [id, dto.asOfDate, !!dto.isAdjustment, dto.adjustmentReason ?? null],
      );
      await client.query('DELETE FROM opening_stock_lines WHERE document_id = $1', [id]);
      for (const line of dto.lines) {
        await client.query(
          'INSERT INTO opening_stock_lines (document_id, product_id, qty, weight) VALUES ($1,$2,$3,$4)',
          [id, line.productId, line.qty, line.weight],
        );
      }
      await this.audit.log(client, {
        companyId: user.companyId, branchId: doc.branch_id, employeeId: user.employeeId, sessionId: user.sessionId,
        deviceId: user.deviceId, entityTable: 'opening_stock_documents', entityId: id, action: 'update',
        newValue: `draft edited: ${dto.lines.length} lines as of ${dto.asOfDate}`,
      });
      return { id, status: 'draft' };
    });
  }

  async deleteBalanceDoc(user: AuthedUser, id: string, reason: string) {
    return this.deleteDoc(user, 'opening_balance_documents', id, reason);
  }
  async deleteStockDoc(user: AuthedUser, id: string, reason: string) {
    return this.deleteDoc(user, 'opening_stock_documents', id, reason);
  }
  async restoreBalanceDoc(user: AuthedUser, id: string) {
    return this.restoreDoc(user, 'opening_balance_documents', id);
  }
  async restoreStockDoc(user: AuthedUser, id: string) {
    return this.restoreDoc(user, 'opening_stock_documents', id);
  }

  private async deleteDoc(user: AuthedUser, table: 'opening_balance_documents' | 'opening_stock_documents', id: string, reason: string) {
    requireRight(user, 'openings.manage');
    if (!reason?.trim()) throw new BadRequestException('A reason is required to delete a document');
    return this.db.withTenant(user.companyId, async (client) => {
      const doc = await this.loadDraft(client, table, id);
      await client.query(
        `UPDATE ${table} SET deleted_at = now(), deleted_by = $2, delete_reason = $3 WHERE id = $1`,
        [id, user.employeeId, reason],
      );
      await this.audit.log(client, {
        companyId: user.companyId, branchId: doc.branch_id, employeeId: user.employeeId, sessionId: user.sessionId,
        deviceId: user.deviceId, entityTable: table, entityId: id, action: 'delete', newValue: reason,
      });
      return { id, deleted: true };
    });
  }

  private async restoreDoc(user: AuthedUser, table: 'opening_balance_documents' | 'opening_stock_documents', id: string) {
    requireRight(user, 'openings.manage');
    return this.db.withTenant(user.companyId, async (client) => {
      const doc = await client.query(`SELECT * FROM ${table} WHERE id = $1 FOR UPDATE`, [id]);
      if (!doc.rows[0] || !doc.rows[0].deleted_at) throw new NotFoundException('Deleted opening document not found');
      await client.query(
        `UPDATE ${table} SET deleted_at = NULL, deleted_by = NULL, delete_reason = NULL WHERE id = $1`,
        [id],
      );
      await this.audit.log(client, {
        companyId: user.companyId, branchId: doc.rows[0].branch_id, employeeId: user.employeeId, sessionId: user.sessionId,
        deviceId: user.deviceId, entityTable: table, entityId: id, action: 'restore',
      });
      return { id, restored: true };
    });
  }
}
