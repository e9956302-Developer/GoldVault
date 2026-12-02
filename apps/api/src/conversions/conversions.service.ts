import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { AuditService } from '../audit/audit.service';
import { NumberingService } from '../numbering/numbering.service';
import { PostingService } from '../posting/posting.service';
import { cvComplete, cvDeltas, scMovements, ScLine } from '../posting/utilities.formula';
import { dAdd, dNeg, GOLD_SCALE, MONEY_SCALE } from '../posting/dec';
import { AuthedUser } from '../auth/auth.types';
import { requireRight } from '../auth/rights';

/**
 * Gold Conversion (CV) + Stock Conversion (SC), spec section 5, with their
 * Returns (section 5A). Gold Conversion reclassifies a party's OWN balances
 * (gold <-> cash at a rate) and keeps the desktop's old/new balance record.
 * Stock Conversion moves quantity+weight between products in one branch:
 * sources out (desktop detail triggers), target in (desktop head trigger).
 * Neither touches the counter — no physical money moves.
 */
@Injectable()
export class ConversionsService {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
    private readonly numbering: NumberingService,
    private readonly posting: PostingService,
  ) {}

  // ---------------- Gold Conversion ----------------
  async createConversion(user: AuthedUser, dto: any) {
    requireRight(user, 'gold_conversion.create');
    return this.db.withTenant(user.companyId, async (client) => {
      const { convGold, convAmount } = cvComplete({ convGold: dto.convGold, convAmount: dto.convAmount, goldRate: dto.goldRate });
      const res = await client.query(
        `INSERT INTO conversion_documents (company_id, branch_id, party_id, doc_date, direction, conv_gold, conv_amount, gold_rate, narration, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
        [user.companyId, dto.branchId, dto.partyId, dto.docDate, dto.direction, convGold, convAmount, dto.goldRate, dto.narration ?? null, user.employeeId],
      );
      const id: string = res.rows[0].id;
      await this.audit.log(client, {
        companyId: user.companyId, employeeId: user.employeeId, sessionId: user.sessionId, deviceId: user.deviceId,
        entityTable: 'conversion_documents', branchId: dto.branchId, entityId: id, action: 'create',
      });
      return { id, status: 'draft', convGold, convAmount };
    });
  }

  async postConversion(user: AuthedUser, id: string) {
    requireRight(user, 'gold_conversion.post');
    return this.db.withTenant(user.companyId, async (client) => {
      const docRes = await client.query('SELECT * FROM conversion_documents WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [id]);
      const doc = docRes.rows[0];
      if (!doc) throw new NotFoundException('Document not found');
      if (doc.status !== 'draft') throw new BadRequestException('Only a draft can be posted');
      if (doc.is_return) throw new BadRequestException('Return documents are posted through the return action');
      const before = await client.query(
        'SELECT gold_balance, amount_balance FROM party_balances WHERE party_id = $1', [doc.party_id]);
      const oldGold = before.rows[0]?.gold_balance ?? '0';
      const oldAmount = before.rows[0]?.amount_balance ?? '0';
      const deltas = cvDeltas(doc.direction, doc.conv_gold, doc.conv_amount);
      const branch = await client.query('SELECT code FROM branches WHERE id = $1', [doc.branch_id]);
      const numbers = await this.numbering.allocate(client, {
        companyId: user.companyId, branchId: doc.branch_id, branchCode: branch.rows[0].code,
        docType: 'CV', year: new Date(doc.doc_date).getFullYear(),
      });
      await this.posting.applyPartyDelta(client, user.companyId, doc.party_id, deltas.dGold, deltas.dAmount, { entityTable: 'conversion_documents', entityId: id, documentNo: numbers.companyDocNo, docDate: doc.doc_date });
      await client.query(
        `UPDATE conversion_documents SET status = 'posted', company_doc_no = $1, branch_serial_no = $2,
                old_gold_balance = $3, old_amount_balance = $4, new_gold_balance = $5, new_amount_balance = $6,
                posted_gold_delta = $7, posted_amount_delta = $8 WHERE id = $9`,
        [numbers.companyDocNo, numbers.branchSerialNo, oldGold, oldAmount,
         dAdd(oldGold, deltas.dGold, GOLD_SCALE), dAdd(oldAmount, deltas.dAmount, MONEY_SCALE),
         deltas.dGold, deltas.dAmount, id],
      );
      await this.audit.log(client, {
        companyId: user.companyId, employeeId: user.employeeId, sessionId: user.sessionId, deviceId: user.deviceId,
        entityTable: 'conversion_documents', branchId: doc.branch_id, entityId: id, action: 'post',
        documentNo: numbers.companyDocNo, newValue: `${doc.direction}: gold ${deltas.dGold}, amount ${deltas.dAmount}`,
      });
      return { id, ...numbers, deltas };
    });
  }

  async returnConversion(user: AuthedUser, originalId: string, dto: { docDate: string; narration?: string }) {
    requireRight(user, 'gold_conversion.return');
    return this.db.withTenant(user.companyId, async (client) => {
      const origRes = await client.query('SELECT * FROM conversion_documents WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [originalId]);
      const orig = origRes.rows[0];
      if (!orig) throw new NotFoundException('Original document not found');
      if (orig.status !== 'posted' || orig.is_return) throw new BadRequestException('Only a posted document can be returned');
      const existing = await client.query(
        "SELECT id FROM conversion_documents WHERE original_document_id = $1 AND is_return = true AND status = 'posted'", [originalId]);
      if (existing.rows[0]) throw new BadRequestException('This document has already been returned');
      const dGold = dNeg(orig.posted_gold_delta, GOLD_SCALE);
      const dAmount = dNeg(orig.posted_amount_delta, MONEY_SCALE);
      const branch = await client.query('SELECT code FROM branches WHERE id = $1', [orig.branch_id]);
      const numbers = await this.numbering.allocate(client, {
        companyId: user.companyId, branchId: orig.branch_id, branchCode: branch.rows[0].code,
        docType: 'CVR', year: new Date(dto.docDate).getFullYear(),
      });
      const ret = await client.query(
        `INSERT INTO conversion_documents (company_id, branch_id, party_id, doc_date, status, direction, conv_gold, conv_amount, gold_rate,
                                           narration, posted_gold_delta, posted_amount_delta, is_return, original_document_id,
                                           company_doc_no, branch_serial_no, created_by)
         VALUES ($1,$2,$3,$4,'posted',$5,$6,$7,$8,$9,$10,$11,true,$12,$13,$14,$15) RETURNING id`,
        [user.companyId, orig.branch_id, orig.party_id, dto.docDate, orig.direction, orig.conv_gold, orig.conv_amount,
         orig.gold_rate, dto.narration ?? `Return of ${orig.company_doc_no}`, dGold, dAmount, originalId,
         numbers.companyDocNo, numbers.branchSerialNo, user.employeeId],
      );
      const returnId: string = ret.rows[0].id;
      await this.posting.applyPartyDelta(client, user.companyId, orig.party_id, dGold, dAmount, { entityTable: 'conversion_documents', entityId: returnId, documentNo: numbers.companyDocNo, docDate: dto.docDate });
      await this.audit.log(client, {
        companyId: user.companyId, employeeId: user.employeeId, sessionId: user.sessionId, deviceId: user.deviceId,
        entityTable: 'conversion_documents', branchId: orig.branch_id, entityId: returnId, action: 'return',
        documentNo: numbers.companyDocNo, newValue: `returns ${orig.company_doc_no}`,
      });
      return { id: returnId, ...numbers, deltas: { dGold, dAmount } };
    });
  }

  // ---------------- Stock Conversion (one <-> many, decision 24) ----------------
  async createStockConversion(user: AuthedUser, dto: any) {
    requireRight(user, 'stock_conversion.create');
    return this.db.withTenant(user.companyId, async (client) => {
      // Generalized shape: outLines (stock leaves) + inLines (stock enters).
      // Legacy single-target shape (targetProductId + lines) is still accepted.
      const outLines: ScLine[] = (dto.outLines ?? dto.lines ?? []).map((l: any) => ({
        productId: l.productId, qty: l.qty ?? '0', weight: l.weight ?? '0',
      }));
      const inLines: ScLine[] = (dto.inLines ?? []).map((l: any) => ({
        productId: l.productId, qty: l.qty ?? '0', weight: l.weight ?? '0',
      }));
      if (dto.targetProductId) {
        inLines.push({ productId: dto.targetProductId, qty: dto.qtyUp ?? '0', weight: dto.weightIn ?? '0' });
      }
      if (outLines.length === 0) throw new BadRequestException('A stock conversion needs at least one OUT line (stock leaving)');
      if (inLines.length === 0) throw new BadRequestException('A stock conversion needs at least one IN line (stock entering)');
      const res = await client.query(
        `INSERT INTO stock_conversion_documents (company_id, branch_id, doc_date, target_product_id, qty_up, weight_in, narration, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
        [user.companyId, dto.branchId, dto.docDate, dto.targetProductId ?? null, dto.qtyUp ?? '0', dto.weightIn ?? '0', dto.narration ?? null, user.employeeId],
      );
      const id: string = res.rows[0].id;
      for (const line of outLines) {
        await client.query(
          'INSERT INTO stock_conversion_lines (document_id, product_id, qty, weight) VALUES ($1,$2,$3,$4)',
          [id, line.productId, line.qty, line.weight],
        );
      }
      for (const line of inLines) {
        await client.query(
          'INSERT INTO stock_conversion_in_lines (document_id, product_id, qty, weight) VALUES ($1,$2,$3,$4)',
          [id, line.productId, line.qty, line.weight],
        );
      }
      await this.audit.log(client, {
        companyId: user.companyId, employeeId: user.employeeId, sessionId: user.sessionId, deviceId: user.deviceId,
        entityTable: 'stock_conversion_documents', branchId: dto.branchId, entityId: id, action: 'create',
      });
      return { id, status: 'draft', outLines: outLines.length, inLines: inLines.length };
    });
  }

  /** The document's stock movements, derived purely from its stored lines —
   *  so a Return negating them inverts the posting exactly. */
  private async loadScMovements(client: any, doc: any) {
    const outRes = await client.query('SELECT * FROM stock_conversion_lines WHERE document_id = $1 ORDER BY id', [doc.id]);
    const inRes = await client.query('SELECT * FROM stock_conversion_in_lines WHERE document_id = $1 ORDER BY id', [doc.id]);
    const outLines: ScLine[] = outRes.rows.map((r: any) => ({ productId: r.product_id, qty: r.qty, weight: r.weight }));
    const inLines: ScLine[] = inRes.rows.map((r: any) => ({ productId: r.product_id, qty: r.qty, weight: r.weight }));
    if (inLines.length === 0 && doc.target_product_id) {
      inLines.push({ productId: doc.target_product_id, qty: doc.qty_up, weight: doc.weight_in });
    }
    return { outLines, inLines, movements: scMovements(outLines, inLines) };
  }

  async postStockConversion(user: AuthedUser, id: string) {
    requireRight(user, 'stock_conversion.post');
    return this.db.withTenant(user.companyId, async (client) => {
      const docRes = await client.query('SELECT * FROM stock_conversion_documents WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [id]);
      const doc = docRes.rows[0];
      if (!doc) throw new NotFoundException('Document not found');
      if (doc.status !== 'draft') throw new BadRequestException('Only a draft can be posted');
      if (doc.is_return) throw new BadRequestException('Return documents are posted through the return action');
      const { movements } = await this.loadScMovements(client, doc);
      const branch = await client.query('SELECT code FROM branches WHERE id = $1', [doc.branch_id]);
      const numbers = await this.numbering.allocate(client, {
        companyId: user.companyId, branchId: doc.branch_id, branchCode: branch.rows[0].code,
        docType: 'SC', year: new Date(doc.doc_date).getFullYear(),
      });
      for (const m of movements) {
        await this.posting.applyStockDelta(client, user.companyId, doc.branch_id, m.productId, m.dQty, m.dWeight);
      }
      await client.query(
        `UPDATE stock_conversion_documents SET status = 'posted', company_doc_no = $1, branch_serial_no = $2 WHERE id = $3`,
        [numbers.companyDocNo, numbers.branchSerialNo, id]);
      await this.audit.log(client, {
        companyId: user.companyId, employeeId: user.employeeId, sessionId: user.sessionId, deviceId: user.deviceId,
        entityTable: 'stock_conversion_documents', branchId: doc.branch_id, entityId: id, action: 'post', documentNo: numbers.companyDocNo,
      });
      return { id, ...numbers, movements };
    });
  }

  async returnStockConversion(user: AuthedUser, originalId: string, dto: { docDate: string; narration?: string }) {
    requireRight(user, 'stock_conversion.return');
    return this.db.withTenant(user.companyId, async (client) => {
      const origRes = await client.query('SELECT * FROM stock_conversion_documents WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [originalId]);
      const orig = origRes.rows[0];
      if (!orig) throw new NotFoundException('Original document not found');
      if (orig.status !== 'posted' || orig.is_return) throw new BadRequestException('Only a posted document can be returned');
      const existing = await client.query(
        "SELECT id FROM stock_conversion_documents WHERE original_document_id = $1 AND is_return = true AND status = 'posted'", [originalId]);
      if (existing.rows[0]) throw new BadRequestException('This document has already been returned');
      const { outLines, inLines, movements } = await this.loadScMovements(client, orig);
      const branch = await client.query('SELECT code FROM branches WHERE id = $1', [orig.branch_id]);
      const numbers = await this.numbering.allocate(client, {
        companyId: user.companyId, branchId: orig.branch_id, branchCode: branch.rows[0].code,
        docType: 'SCR', year: new Date(dto.docDate).getFullYear(),
      });
      const ret = await client.query(
        `INSERT INTO stock_conversion_documents (company_id, branch_id, doc_date, status, target_product_id, qty_up, weight_in,
                                                 narration, is_return, original_document_id, company_doc_no, branch_serial_no, created_by)
         VALUES ($1,$2,$3,'posted',$4,$5,$6,$7,true,$8,$9,$10,$11) RETURNING id`,
        [user.companyId, orig.branch_id, dto.docDate, orig.target_product_id, orig.qty_up, orig.weight_in,
         dto.narration ?? `Return of ${orig.company_doc_no}`, originalId, numbers.companyDocNo, numbers.branchSerialNo, user.employeeId],
      );
      const returnId: string = ret.rows[0].id;
      for (const line of outLines) {
        await client.query(
          'INSERT INTO stock_conversion_lines (document_id, product_id, qty, weight) VALUES ($1,$2,$3,$4)',
          [returnId, line.productId, line.qty, line.weight]);
      }
      for (const line of inLines) {
        await client.query(
          'INSERT INTO stock_conversion_in_lines (document_id, product_id, qty, weight) VALUES ($1,$2,$3,$4)',
          [returnId, line.productId, line.qty, line.weight]);
      }
      for (const m of movements) {
        await this.posting.applyStockDelta(client, user.companyId, orig.branch_id, m.productId,
          dNeg(m.dQty, GOLD_SCALE), dNeg(m.dWeight, GOLD_SCALE));
      }
      await this.audit.log(client, {
        companyId: user.companyId, employeeId: user.employeeId, sessionId: user.sessionId, deviceId: user.deviceId,
        entityTable: 'stock_conversion_documents', branchId: orig.branch_id, entityId: returnId, action: 'return',
        documentNo: numbers.companyDocNo, newValue: `returns ${orig.company_doc_no}`,
      });
      return { id: returnId, ...numbers };
    });
  }

  async list(user: AuthedUser, table: 'conversion_documents' | 'stock_conversion_documents') {
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT * FROM ${table} WHERE deleted_at IS NULL ORDER BY created_at DESC LIMIT 100`);
      return res.rows;
    });
  }
}
