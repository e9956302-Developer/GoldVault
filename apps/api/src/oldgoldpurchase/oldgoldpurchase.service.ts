import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { AuditService } from '../audit/audit.service';
import { NumberingService } from '../numbering/numbering.service';
import { PostingService } from '../posting/posting.service';
import { computeOpLine, opDeltas, OpLineComputed } from '../posting/old-gold-purchase.formula';
import { dNeg, GOLD_SCALE, MONEY_SCALE } from '../posting/dec';
import { AuthedUser } from '../auth/auth.types';
import { requireRight } from '../auth/rights';

/**
 * Old Gold Purchase (spec section 9.1) + Return (section 5A). Buying old gold
 * from walk-in sellers: pure-weight pricing, the unpaid remainder becomes a
 * balance the company owes the seller, and the gold enters branch stock under
 * the product flagged "Old Gold / Scrap" at gross weight.
 */
@Injectable()
export class OldGoldPurchaseService {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
    private readonly numbering: NumberingService,
    private readonly posting: PostingService,
  ) {}

  private ctx(user: AuthedUser) {
    return {
      companyId: user.companyId, employeeId: user.employeeId, sessionId: user.sessionId,
      deviceId: user.deviceId, entityTable: 'old_gold_purchase_documents',
    };
  }

  async create(user: AuthedUser, dto: any) {
    requireRight(user, 'old_gold_purchase.create');
    return this.db.withTenant(user.companyId, async (client) => {
      const lines: OpLineComputed[] = (dto.lines ?? []).map((l: any) => computeOpLine({
        description: l.description,
        grossWeight: l.grossWeight,
        purity: l.purity,
        deductionMode: l.deductionMode ?? 'weight',
        deductionValue: l.deductionValue ?? '0',
        goldRate: l.goldRate,
      }));
      if (lines.length === 0) throw new BadRequestException('A purchase needs at least one line');
      let total = '0';
      for (const l of lines) total = (Number(total) + Number(l.amount)).toFixed(2);
      // (exact total is recomputed by opDeltas at posting; this is for the CNIC threshold check)
      let partyId: string | undefined = dto.partyId;
      let sellerName = dto.sellerName ?? null;
      let sellerCnic = dto.sellerCnic ?? null;
      let sellerPhone = dto.sellerPhone ?? null;
      if (!partyId) {
        // Quick walk-in record (spec 9.1): name/phone captured; CNIC mandatory
        // at or above the company's threshold.
        if (!dto.walkIn?.name) throw new BadRequestException('Select a seller or provide walk-in details');
        const company = await client.query('SELECT cnic_threshold FROM companies WHERE id = $1', [user.companyId]);
        const threshold = company.rows[0].cnic_threshold;
        if (Number(total) >= Number(threshold) && !dto.walkIn.cnic) {
          throw new BadRequestException(`CNIC is mandatory for purchases of ${threshold} or more`);
        }
        const party = await client.query(
          `INSERT INTO parties (company_id, name, mobile, cnic, is_customer, is_vendor)
           VALUES ($1,$2,$3,$4,true,true) RETURNING id`,
          [user.companyId, dto.walkIn.name, dto.walkIn.phone ?? null, dto.walkIn.cnic ?? null],
        );
        partyId = party.rows[0].id;
        sellerName = dto.walkIn.name;
        sellerCnic = dto.walkIn.cnic ?? null;
        sellerPhone = dto.walkIn.phone ?? null;
      }
      const doc = await client.query(
        `INSERT INTO old_gold_purchase_documents (company_id, branch_id, party_id, seller_name, seller_cnic, seller_phone,
                                                  doc_date, total_amount, paid_amount, counter_session_id, narration, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
        [user.companyId, dto.branchId, partyId, sellerName, sellerCnic, sellerPhone,
         dto.docDate, total, dto.paidAmount ?? '0', dto.counterSessionId ?? null, dto.narration ?? null, user.employeeId],
      );
      const docId: string = doc.rows[0].id;
      for (const l of lines) {
        await client.query(
          `INSERT INTO old_gold_purchase_lines (document_id, description, gross_weight, purity, deduction_mode,
                                                deduction_value, net_weight, pure_weight, gold_rate, amount)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
          [docId, l.description ?? null, l.grossWeight, l.purity, l.deductionMode, l.deductionValue,
           l.netWeight, l.pureWeight, l.goldRate, l.amount],
        );
      }
      await this.audit.log(client, { ...this.ctx(user), branchId: dto.branchId, entityId: docId, action: 'create' });
      return { id: docId, status: 'draft', totalAmount: total };
    });
  }

  private async scrapProductId(client: any): Promise<string> {
    const res = await client.query('SELECT id FROM products WHERE is_scrap = true AND deleted_at IS NULL');
    if (res.rows.length !== 1) {
      throw new BadRequestException('Exactly one product must be flagged as "Old Gold / Scrap" before posting a purchase');
    }
    return res.rows[0].id;
  }

  async post(user: AuthedUser, id: string) {
    requireRight(user, 'old_gold_purchase.post');
    return this.db.withTenant(user.companyId, async (client) => {
      const docRes = await client.query('SELECT * FROM old_gold_purchase_documents WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [id]);
      const doc = docRes.rows[0];
      if (!doc) throw new NotFoundException('Document not found');
      if (doc.status !== 'draft') throw new BadRequestException('Only a draft can be posted');
      if (doc.is_return) throw new BadRequestException('Return documents are posted through the return action');
      const lineRes = await client.query('SELECT * FROM old_gold_purchase_lines WHERE document_id = $1 ORDER BY id', [id]);
      const lines: OpLineComputed[] = lineRes.rows.map((r: any) => ({
        description: r.description, grossWeight: r.gross_weight, purity: r.purity, deductionMode: r.deduction_mode,
        deductionValue: r.deduction_value, goldRate: r.gold_rate,
        netWeight: r.net_weight, pureWeight: r.pure_weight, amount: r.amount,
      }));
      const scrapId = await this.scrapProductId(client);
      const deltas = opDeltas(lines, doc.paid_amount, scrapId);
      const branch = await client.query('SELECT code FROM branches WHERE id = $1', [doc.branch_id]);
      const numbers = await this.numbering.allocate(client, {
        companyId: user.companyId, branchId: doc.branch_id, branchCode: branch.rows[0].code,
        docType: 'OP', year: new Date(doc.doc_date).getFullYear(),
      });
      await this.posting.applyPartyDelta(client, user.companyId, doc.party_id, '0', deltas.dAmount, { entityTable: 'old_gold_purchase_documents', entityId: id, documentNo: numbers.companyDocNo, docDate: doc.doc_date });
      await this.posting.applyStockDelta(client, user.companyId, doc.branch_id, scrapId, deltas.stock.dQty, deltas.stock.dWeight);
      await client.query(
        'UPDATE old_gold_purchase_lines SET posted_stock_weight_delta = gross_weight WHERE document_id = $1', [id]);
      if (doc.counter_session_id) {
        await this.posting.applyCounterMovement(client, {
          companyId: user.companyId, sessionId: doc.counter_session_id, entityTable: 'old_gold_purchase_documents',
          entityId: id, documentNo: numbers.companyDocNo, dGold: '0', dAmount: dNeg(doc.paid_amount, MONEY_SCALE),
        });
      }
      await client.query(
        `UPDATE old_gold_purchase_documents SET status = 'posted', company_doc_no = $1, branch_serial_no = $2,
                total_amount = $3, posted_amount_delta = $4 WHERE id = $5`,
        [numbers.companyDocNo, numbers.branchSerialNo, deltas.totalAmount, deltas.dAmount, id],
      );
      await this.audit.log(client, {
        ...this.ctx(user), branchId: doc.branch_id, entityId: id, action: 'post',
        documentNo: numbers.companyDocNo, newValue: `amount ${deltas.dAmount}, stock +${deltas.stock.dWeight} g scrap`,
      });
      return { id, ...numbers, deltas: { dAmount: deltas.dAmount, totalAmount: deltas.totalAmount } };
    });
  }

  async returnDocument(user: AuthedUser, originalId: string, dto: { docDate: string; counterSessionId?: string; narration?: string }) {
    requireRight(user, 'old_gold_purchase.return');
    return this.db.withTenant(user.companyId, async (client) => {
      const origRes = await client.query('SELECT * FROM old_gold_purchase_documents WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [originalId]);
      const orig = origRes.rows[0];
      if (!orig) throw new NotFoundException('Original document not found');
      if (orig.status !== 'posted' || orig.is_return) throw new BadRequestException('Only a posted document can be returned');
      const existing = await client.query(
        "SELECT id FROM old_gold_purchase_documents WHERE original_document_id = $1 AND is_return = true AND status = 'posted'", [originalId]);
      if (existing.rows[0]) throw new BadRequestException('This document has already been returned');
      const scrapId = await this.scrapProductId(client);
      const dAmount = dNeg(orig.posted_amount_delta, MONEY_SCALE);
      const lineRes = await client.query('SELECT * FROM old_gold_purchase_lines WHERE document_id = $1 ORDER BY id', [originalId]);
      let gross = '0';
      for (const r of lineRes.rows) gross = (Number(gross) + Number(r.gross_weight)).toFixed(3);
      const branch = await client.query('SELECT code FROM branches WHERE id = $1', [orig.branch_id]);
      const numbers = await this.numbering.allocate(client, {
        companyId: user.companyId, branchId: orig.branch_id, branchCode: branch.rows[0].code,
        docType: 'OPR', year: new Date(dto.docDate).getFullYear(),
      });
      const ret = await client.query(
        `INSERT INTO old_gold_purchase_documents (company_id, branch_id, party_id, seller_name, seller_cnic, seller_phone,
                                                  doc_date, status, total_amount, paid_amount, counter_session_id, narration,
                                                  posted_amount_delta, is_return, original_document_id, company_doc_no,
                                                  branch_serial_no, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,'posted',$8,$9,$10,$11,$12,true,$13,$14,$15,$16) RETURNING id`,
        [user.companyId, orig.branch_id, orig.party_id, orig.seller_name, orig.seller_cnic, orig.seller_phone,
         dto.docDate, orig.total_amount, orig.paid_amount, dto.counterSessionId ?? null,
         dto.narration ?? `Return of ${orig.company_doc_no}`, dAmount, originalId,
         numbers.companyDocNo, numbers.branchSerialNo, user.employeeId],
      );
      const returnId: string = ret.rows[0].id;
      for (const r of lineRes.rows) {
        await client.query(
          `INSERT INTO old_gold_purchase_lines (document_id, description, gross_weight, purity, deduction_mode,
                                                deduction_value, net_weight, pure_weight, gold_rate, amount, posted_stock_weight_delta)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
          [returnId, r.description, r.gross_weight, r.purity, r.deduction_mode, r.deduction_value,
           r.net_weight, r.pure_weight, r.gold_rate, r.amount, dNeg(r.gross_weight, GOLD_SCALE)],
        );
      }
      await this.posting.applyPartyDelta(client, user.companyId, orig.party_id, '0', dAmount, { entityTable: 'old_gold_purchase_documents', entityId: returnId, documentNo: numbers.companyDocNo, docDate: dto.docDate });
      await this.posting.applyStockDelta(client, user.companyId, orig.branch_id, scrapId,
        String(-lineRes.rows.length), dNeg(gross, GOLD_SCALE));
      if (dto.counterSessionId) {
        await this.posting.applyCounterMovement(client, {
          companyId: user.companyId, sessionId: dto.counterSessionId, entityTable: 'old_gold_purchase_documents',
          entityId: returnId, documentNo: numbers.companyDocNo, dGold: '0', dAmount: orig.paid_amount,
        });
      }
      await this.audit.log(client, {
        ...this.ctx(user), branchId: orig.branch_id, entityId: returnId, action: 'return',
        documentNo: numbers.companyDocNo, newValue: `returns ${orig.company_doc_no}: amount ${dAmount}`,
      });
      return { id: returnId, ...numbers, deltas: { dAmount } };
    });
  }

  async list(user: AuthedUser) {
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT d.*, p.name AS party_name,
                (SELECT COUNT(*) FROM old_gold_purchase_lines l WHERE l.document_id = d.id) AS line_count,
                (SELECT COALESCE(SUM(pure_weight),0) FROM old_gold_purchase_lines l WHERE l.document_id = d.id) AS total_pure_weight
           FROM old_gold_purchase_documents d JOIN parties p ON p.id = d.party_id
          WHERE d.deleted_at IS NULL ORDER BY d.created_at DESC LIMIT 100`);
      return res.rows;
    });
  }
}
