import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { AuditService } from '../audit/audit.service';
import { NumberingService } from '../numbering/numbering.service';
import { PostingService } from '../posting/posting.service';
import { computeJoLine, joDeltas, joHeadTotals, JoLineComputed } from '../posting/jewellery-order.formula';
import { dNeg, MONEY_SCALE } from '../posting/dec';
import { AuthedUser } from '../auth/auth.types';
import { requireRight } from '../auth/rights';

/**
 * Jewellery Order (spec section 4) + Return (section 5A). The order posts
 * its remaining amount to the party's cash balance once; stock is reserved
 * out per line. There is deliberately NO document link to Jewellery Receive
 * (desktop design) — settlement flows through the balances only.
 */
@Injectable()
export class JewelleryOrderService {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
    private readonly numbering: NumberingService,
    private readonly posting: PostingService,
  ) {}

  private ctx(user: AuthedUser) {
    return {
      companyId: user.companyId, employeeId: user.employeeId, sessionId: user.sessionId,
      deviceId: user.deviceId, entityTable: 'jewellery_order_documents',
    };
  }

  async create(user: AuthedUser, dto: any) {
    requireRight(user, 'jewellery_order.create');
    return this.db.withTenant(user.companyId, async (client) => {
      const computedLines: JoLineComputed[] = [];
      for (const line of dto.lines ?? []) {
        const prod = await client.query('SELECT waste, impurity FROM products WHERE id = $1', [line.productId]);
        if (!prod.rows[0]) throw new BadRequestException(`Product not found: ${line.productId}`);
        computedLines.push(computeJoLine({
          productId: line.productId,
          itemWeight: line.itemWeight,
          polishRate: line.polishRate ?? String(prod.rows[0].waste ?? '0'),
          labourRate: line.labourRate ?? String(prod.rows[0].impurity ?? '0'),
          goldRate: line.goldRate ?? '0',
          noOfPieces: line.noOfPieces ?? '0',
          description: line.description,
        }));
      }
      if (computedLines.length === 0) throw new BadRequestException('An order needs at least one line');
      const head = joHeadTotals(computedLines, {
        otherAmount: dto.otherAmount ?? '0',
        discountPercent: dto.discountPercent ?? '0',
        receiveAmount: dto.receiveAmount ?? '0',
      });
      const doc = await client.query(
        `INSERT INTO jewellery_order_documents (company_id, branch_id, party_id, doc_date, total_bill, other_amount, discount_percent,
                                                discount_amount, payable_amount, receive_amount, remaining_amount, comments,
                                                counter_session_id, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
        [
          user.companyId, dto.branchId, dto.partyId, dto.docDate, head.totalBill, dto.otherAmount ?? '0',
          dto.discountPercent ?? '0', head.discountAmount, head.payableAmount, dto.receiveAmount ?? '0',
          head.remainingAmount, dto.comments ?? null, dto.counterSessionId ?? null, user.employeeId,
        ],
      );
      const docId: string = doc.rows[0].id;
      for (const l of computedLines) {
        await client.query(
          `INSERT INTO jewellery_order_lines (document_id, product_id, item_weight, polish_rate, polish, total_weight,
                                              gold_rate, gold_price, no_of_pieces, labour_rate, labour, total_amount, description)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
          [
            docId, l.productId, l.itemWeight, l.polishRate, l.polish, l.totalWeight,
            l.goldRate, l.goldPrice, l.noOfPieces, l.labourRate, l.labour, l.totalAmount, l.description ?? null,
          ],
        );
      }
      await this.audit.log(client, { ...this.ctx(user), branchId: dto.branchId, entityId: docId, action: 'create' });
      return { id: docId, status: 'draft', head };
    });
  }

  private async loadLines(client: any, docId: string): Promise<JoLineComputed[]> {
    const res = await client.query('SELECT * FROM jewellery_order_lines WHERE document_id = $1 ORDER BY id', [docId]);
    return res.rows.map((r: any) => ({
      productId: r.product_id, itemWeight: r.item_weight, polishRate: r.polish_rate, labourRate: r.labour_rate,
      goldRate: r.gold_rate, noOfPieces: r.no_of_pieces, description: r.description,
      polish: r.polish, totalWeight: r.total_weight, labour: r.labour, goldPrice: r.gold_price, totalAmount: r.total_amount,
    }));
  }

  async post(user: AuthedUser, id: string) {
    requireRight(user, 'jewellery_order.post');
    return this.db.withTenant(user.companyId, async (client) => {
      const docRes = await client.query('SELECT * FROM jewellery_order_documents WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [id]);
      const doc = docRes.rows[0];
      if (!doc) throw new NotFoundException('Document not found');
      if (doc.status !== 'draft') throw new BadRequestException('Only a draft can be posted');
      if (doc.is_return) throw new BadRequestException('Return documents are posted through the return action');
      const lines = await this.loadLines(client, id);
      const deltas = joDeltas(lines, {
        totalBill: doc.total_bill, discountAmount: doc.discount_amount,
        payableAmount: doc.payable_amount, remainingAmount: doc.remaining_amount,
      });
      const branch = await client.query('SELECT code FROM branches WHERE id = $1', [doc.branch_id]);
      const numbers = await this.numbering.allocate(client, {
        companyId: user.companyId, branchId: doc.branch_id, branchCode: branch.rows[0].code,
        docType: 'JO', year: new Date(doc.doc_date).getFullYear(),
      });
      await this.posting.applyPartyDelta(client, user.companyId, doc.party_id, '0', deltas.dAmount, { entityTable: 'jewellery_order_documents', entityId: id, documentNo: numbers.companyDocNo, docDate: doc.doc_date });
      for (const s of deltas.stock) {
        await this.posting.applyStockDelta(client, user.companyId, doc.branch_id, s.productId, s.dQty, s.dWeight);
        await client.query(
          'UPDATE jewellery_order_lines SET posted_stock_qty_delta = $1, posted_stock_weight_delta = $2 WHERE document_id = $3 AND product_id = $4',
          [s.dQty, s.dWeight, id, s.productId],
        );
      }
      if (doc.counter_session_id) {
        await this.posting.applyCounterMovement(client, {
          companyId: user.companyId, sessionId: doc.counter_session_id, entityTable: 'jewellery_order_documents',
          entityId: id, documentNo: numbers.companyDocNo, dGold: '0', dAmount: doc.receive_amount,
        });
      }
      await client.query(
        `UPDATE jewellery_order_documents SET status = 'posted', company_doc_no = $1, branch_serial_no = $2,
                posted_amount_delta = $3 WHERE id = $4`,
        [numbers.companyDocNo, numbers.branchSerialNo, deltas.dAmount, id],
      );
      await this.audit.log(client, {
        ...this.ctx(user), branchId: doc.branch_id, entityId: id, action: 'post',
        documentNo: numbers.companyDocNo, newValue: `amount ${deltas.dAmount}`,
      });
      return { id, ...numbers, deltas: { dGold: '0', dAmount: deltas.dAmount } };
    });
  }

  async returnDocument(user: AuthedUser, originalId: string, dto: { docDate: string; counterSessionId?: string; narration?: string }) {
    requireRight(user, 'jewellery_order.return');
    return this.db.withTenant(user.companyId, async (client) => {
      const origRes = await client.query('SELECT * FROM jewellery_order_documents WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [originalId]);
      const orig = origRes.rows[0];
      if (!orig) throw new NotFoundException('Original document not found');
      if (orig.status !== 'posted' || orig.is_return) throw new BadRequestException('Only a posted document can be returned');
      const existing = await client.query(
        "SELECT id FROM jewellery_order_documents WHERE original_document_id = $1 AND is_return = true AND status = 'posted'",
        [originalId],
      );
      if (existing.rows[0]) throw new BadRequestException('This document has already been returned');
      const dAmount = dNeg(orig.posted_amount_delta, MONEY_SCALE);
      const branch = await client.query('SELECT code FROM branches WHERE id = $1', [orig.branch_id]);
      const numbers = await this.numbering.allocate(client, {
        companyId: user.companyId, branchId: orig.branch_id, branchCode: branch.rows[0].code,
        docType: 'JOR', year: new Date(dto.docDate).getFullYear(),
      });
      const ret = await client.query(
        `INSERT INTO jewellery_order_documents (company_id, branch_id, party_id, doc_date, status, total_bill, other_amount, discount_percent,
                                                discount_amount, payable_amount, receive_amount, remaining_amount, comments,
                                                counter_session_id, posted_amount_delta, is_return, original_document_id,
                                                company_doc_no, branch_serial_no, created_by)
         VALUES ($1,$2,$3,$4,'posted',$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,true,$15,$16,$17,$18) RETURNING id`,
        [
          user.companyId, orig.branch_id, orig.party_id, dto.docDate, orig.total_bill, orig.other_amount, orig.discount_percent,
          orig.discount_amount, orig.payable_amount, orig.receive_amount, orig.remaining_amount,
          dto.narration ?? `Return of ${orig.company_doc_no}`, dto.counterSessionId ?? null,
          dAmount, originalId, numbers.companyDocNo, numbers.branchSerialNo, user.employeeId,
        ],
      );
      const returnId: string = ret.rows[0].id;
      const origLines = await client.query('SELECT * FROM jewellery_order_lines WHERE document_id = $1 ORDER BY id', [originalId]);
      for (const l of origLines.rows) {
        const qtyBack = dNeg(l.posted_stock_qty_delta ?? '0', 3);
        const weightBack = dNeg(l.posted_stock_weight_delta ?? '0', 3);
        await client.query(
          `INSERT INTO jewellery_order_lines (document_id, product_id, item_weight, polish_rate, polish, total_weight,
                                              gold_rate, gold_price, no_of_pieces, labour_rate, labour, total_amount, description,
                                              posted_stock_qty_delta, posted_stock_weight_delta)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
          [
            returnId, l.product_id, l.item_weight, l.polish_rate, l.polish, l.total_weight,
            l.gold_rate, l.gold_price, l.no_of_pieces, l.labour_rate, l.labour, l.total_amount, l.description,
            qtyBack, weightBack,
          ],
        );
        await this.posting.applyStockDelta(client, user.companyId, orig.branch_id, l.product_id, qtyBack, weightBack);
      }
      await this.posting.applyPartyDelta(client, user.companyId, orig.party_id, '0', dAmount, { entityTable: 'jewellery_order_documents', entityId: returnId, documentNo: numbers.companyDocNo, docDate: dto.docDate });
      if (dto.counterSessionId) {
        await this.posting.applyCounterMovement(client, {
          companyId: user.companyId, sessionId: dto.counterSessionId, entityTable: 'jewellery_order_documents',
          entityId: returnId, documentNo: numbers.companyDocNo, dGold: '0', dAmount: dNeg(orig.receive_amount, MONEY_SCALE),
        });
      }
      await this.audit.log(client, {
        ...this.ctx(user), branchId: orig.branch_id, entityId: returnId, action: 'return',
        documentNo: numbers.companyDocNo, newValue: `returns ${orig.company_doc_no}: amount ${dAmount}`,
      });
      return { id: returnId, ...numbers, deltas: { dGold: '0', dAmount } };
    });
  }

  async list(user: AuthedUser) {
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT d.id, d.party_id, p.name AS party_name, d.company_doc_no, d.branch_serial_no, d.doc_date, d.status,
                d.total_bill, d.payable_amount, d.receive_amount, d.remaining_amount, d.is_return, d.original_document_id,
                (SELECT COUNT(*) FROM jewellery_order_lines l WHERE l.document_id = d.id) AS line_count
           FROM jewellery_order_documents d JOIN parties p ON p.id = d.party_id
          WHERE d.deleted_at IS NULL ORDER BY d.created_at DESC LIMIT 100`,
      );
      return res.rows;
    });
  }
}
