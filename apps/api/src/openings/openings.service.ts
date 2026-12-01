import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PoolClient } from 'pg';
import { DbService } from '../db/db.service';
import { AuditService } from '../audit/audit.service';
import { NumberingService } from '../numbering/numbering.service';
import { AuthedUser } from '../auth/auth.types';
import { requireRight } from '../auth/rights';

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

  async createBalanceDoc(user: AuthedUser, dto: { branchId: string; asOfDate: string; isAdjustment?: boolean; adjustmentReason?: string; lines: BalanceLine[] }) {
    requireRight(user, 'openings.manage');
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
      const docRes = await client.query('SELECT * FROM opening_balance_documents WHERE id = $1 FOR UPDATE', [id]);
      const doc = docRes.rows[0];
      if (!doc) throw new NotFoundException('Opening document not found');
      if (doc.status !== 'draft') throw new BadRequestException('Only a draft can be posted');
      const branch = await this.branch(client, doc.branch_id);
      const year = new Date(doc.as_of_date).getFullYear();
      const numbers = await this.numbering.allocate(client, {
        companyId: user.companyId, branchId: doc.branch_id, branchCode: branch.code, docType: 'OB', year,
      });
      const lines = await client.query('SELECT party_id, gold, amount FROM opening_balance_lines WHERE document_id = $1', [id]);
      for (const line of lines.rows) {
        await client.query(
          `INSERT INTO party_balances (party_id, company_id, gold_balance, amount_balance) VALUES ($1,$2,$3,$4)
           ON CONFLICT (party_id) DO UPDATE SET gold_balance = party_balances.gold_balance + EXCLUDED.gold_balance,
                                                amount_balance = party_balances.amount_balance + EXCLUDED.amount_balance`,
          [line.party_id, user.companyId, line.gold, line.amount],
        );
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

  async createStockDoc(user: AuthedUser, dto: { branchId: string; asOfDate: string; isAdjustment?: boolean; adjustmentReason?: string; lines: StockLine[] }) {
    requireRight(user, 'openings.manage');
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
      const docRes = await client.query('SELECT * FROM opening_stock_documents WHERE id = $1 FOR UPDATE', [id]);
      const doc = docRes.rows[0];
      if (!doc) throw new NotFoundException('Opening document not found');
      if (doc.status !== 'draft') throw new BadRequestException('Only a draft can be posted');
      const branch = await this.branch(client, doc.branch_id);
      const year = new Date(doc.as_of_date).getFullYear();
      const numbers = await this.numbering.allocate(client, {
        companyId: user.companyId, branchId: doc.branch_id, branchCode: branch.code, docType: 'OS', year,
      });
      const lines = await client.query('SELECT product_id, qty, weight FROM opening_stock_lines WHERE document_id = $1', [id]);
      for (const line of lines.rows) {
        await client.query(
          `INSERT INTO branch_stock (branch_id, product_id, company_id, qty, weight) VALUES ($1,$2,$3,$4,$5)
           ON CONFLICT (branch_id, product_id) DO UPDATE SET qty = branch_stock.qty + EXCLUDED.qty,
                                                             weight = branch_stock.weight + EXCLUDED.weight`,
          [doc.branch_id, line.product_id, user.companyId, line.qty, line.weight],
        );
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

  async listBalanceDocs(user: AuthedUser) {
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT d.id, d.branch_id, d.company_doc_no, d.branch_serial_no, d.as_of_date, d.status, d.is_adjustment,
                (SELECT COUNT(*) FROM opening_balance_lines l WHERE l.document_id = d.id) AS line_count
           FROM opening_balance_documents d WHERE d.deleted_at IS NULL ORDER BY d.created_at DESC`,
      );
      return res.rows;
    });
  }

  async listStockDocs(user: AuthedUser) {
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT d.id, d.branch_id, d.company_doc_no, d.branch_serial_no, d.as_of_date, d.status, d.is_adjustment,
                (SELECT COUNT(*) FROM opening_stock_lines l WHERE l.document_id = d.id) AS line_count
           FROM opening_stock_documents d WHERE d.deleted_at IS NULL ORDER BY d.created_at DESC`,
      );
      return res.rows;
    });
  }
}
