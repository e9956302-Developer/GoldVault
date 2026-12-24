import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { AuditService } from '../audit/audit.service';
import { NumberingService } from '../numbering/numbering.service';
import { PostingService } from '../posting/posting.service';
import { computeJoLine, joDeltas, joHeadTotals, JoLineComputed } from '../posting/jewellery-order.formula';
import { dNeg, MONEY_SCALE } from '../posting/dec';
import { vDocDate, vFactor, vInt, vNonNeg, vPct, vPositive } from '../common/validate';
import { appendGoldRateAuditNote, resolveBranchGoldRate } from '../common/branch-gold-rate';
import { AuthedUser } from '../auth/auth.types';
import { resolveAccountBranch } from '../auth/branch-resolution';
import { requireRight } from '../auth/rights';
import { assertCounterSessionLive, assertReferencesLive, lineReferences, ref, refs } from '../posting/deleted-reference.guard';
import { assertOwnCounterSession, mayUseAnyCounter } from '../counters/counter-binding';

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

  // ---- Tenant isolation (RLS is ENABLEd, not FORCEd, and the app connects
  // as table owner, so explicit company_id predicates are the only guard).
  // Foreign ids behave exactly like missing ids / unowned FKs. ----
  private async assertBranchOwned(client: any, companyId: string, branchId: string) {
    const res = await client.query(
      'SELECT id FROM branches WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL',
      [branchId, companyId],
    );
    if (!res.rows[0]) throw new BadRequestException('Branch does not belong to this company');
  }

  private async assertPartyOwned(client: any, companyId: string, partyId: string) {
    const res = await client.query(
      'SELECT id FROM parties WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL',
      [partyId, companyId],
    );
    if (!res.rows[0]) throw new BadRequestException('Party does not belong to this company');
  }

  private async assertCounterSessionOwned(client: any, companyId: string, sessionId?: string | null) {
    if (!sessionId) return;
    const res = await client.query(
      'SELECT id FROM counter_sessions WHERE id = $1 AND company_id = $2',
      [sessionId, companyId],
    );
    if (!res.rows[0]) throw new BadRequestException('Counter session does not belong to this company');
  }

  private async assertProductsOwned(client: any, companyId: string, productIds: string[]) {
    await assertReferencesLive(client, companyId, refs('product', productIds));
    const unique = [...new Set(productIds)];
    if (unique.length === 0) return;
    const res = await client.query(
      'SELECT id FROM products WHERE company_id = $1 AND deleted_at IS NULL AND id = ANY($2::uuid[])',
      [companyId, unique],
    );
    if (res.rows.length !== unique.length) {
      throw new BadRequestException('One or more products do not belong to this company');
    }
  }

  private async assertHeaderFks(client: any, user: AuthedUser, branchId: string, partyId: string, counterSessionId?: string | null) {
    await assertReferencesLive(client, user.companyId, [ref('branch', branchId), ref('party', partyId)]);
    await assertCounterSessionLive(client, user.companyId, counterSessionId);
    await this.assertBranchOwned(client, user.companyId, branchId);
    await this.assertPartyOwned(client, user.companyId, partyId);
    await this.assertCounterSessionOwned(client, user.companyId, counterSessionId);
    await assertOwnCounterSession(client, user, counterSessionId);
  }

  /** Create-time line computation (shared by create and draft edit): line
   *  values always come from computeJoLine, never the client. */
  private async computeLines(client: any, companyId: string, lines: any[], goldRate: string): Promise<JoLineComputed[]> {
    const computedLines: JoLineComputed[] = [];
    for (const line of lines) {
      const prod = await client.query('SELECT waste, impurity FROM products WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL', [line.productId, companyId]);
      if (!prod.rows[0]) throw new BadRequestException(`Product not found: ${line.productId}`);
      // REQ-125: validate the EFFECTIVE line values (client value or the
      // product default it falls back to) before they feed the formula.
      const itemWeight = vPositive(line.itemWeight, 'Item weight');
      const polishRate = vFactor(line.polishRate ?? String(prod.rows[0].waste ?? '0'), 'Polish rate');
      const labourRate = vFactor(line.labourRate ?? String(prod.rows[0].impurity ?? '0'), 'Labour rate');
      vInt(line.noOfPieces ?? '0', 'Number of pieces', { min: 0 });
      computedLines.push(computeJoLine({
        productId: line.productId,
        itemWeight,
        polishRate,
        labourRate,
        goldRate,
        noOfPieces: line.noOfPieces ?? '0',
        description: line.description,
      }));
    }
    return computedLines;
  }

  private async insertLines(client: any, docId: string, computedLines: JoLineComputed[]) {
    for (const l of computedLines) {
      await client.query(
        `INSERT INTO jewellery_order_lines (document_id, product_id, item_weight, polish_rate, polish, total_weight,
                                            gold_price, no_of_pieces, labour_rate, labour, total_amount, description)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [
          docId, l.productId, l.itemWeight, l.polishRate, l.polish, l.totalWeight,
          l.goldPrice, l.noOfPieces, l.labourRate, l.labour, l.totalAmount, l.description ?? null,
        ],
      );
    }
  }

  /** REQ-125 header range validation: date sane; the gold rate prices every
   *  line so it must be > 0; discount is a percentage; other charges and the
   *  amount received are money legs >= 0. */
  private validateHeader(dto: any, goldRate: unknown) {
    vDocDate(dto.docDate);
    // A provided rate must be > 0; an omitted/blank one defaults to the
    // branch gold rate (resolveBranchGoldRate, required-positive).
    if (goldRate !== undefined && goldRate !== null && String(goldRate).trim() !== '') {
      vPositive(goldRate, 'Gold rate');
    }
    vNonNeg(dto.otherAmount, 'Other charges');
    vPct(dto.discountPercent, 'Discount %');
    vNonNeg(dto.receiveAmount, 'Amount received');
  }

  async create(user: AuthedUser, dto: any) {
    requireRight(user, 'jewellery_order.create');
    this.validateHeader(dto, dto.goldRate);
    const branchId = resolveAccountBranch(user, dto.branchId);
    return this.db.withTenant(user.companyId, async (client) => {
      await this.assertHeaderFks(client, user, branchId, dto.partyId, dto.counterSessionId);
      const rate = await resolveBranchGoldRate(client, { companyId: user.companyId, branchId, provided: dto.goldRate, requiredPositive: true });
      const computedLines = await this.computeLines(client, user.companyId, dto.lines ?? [], rate.rate);
      if (computedLines.length === 0) throw new BadRequestException('An order needs at least one line');
      const head = joHeadTotals(computedLines, {
        otherAmount: dto.otherAmount ?? '0',
        discountPercent: dto.discountPercent ?? '0',
        receiveAmount: dto.receiveAmount ?? '0',
      });
      const doc = await client.query(
        `INSERT INTO jewellery_order_documents (company_id, branch_id, party_id, doc_date, gold_rate, total_bill, other_amount, discount_percent,
                                                discount_amount, payable_amount, receive_amount, remaining_amount, comments,
                                                counter_session_id, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING id`,
        [
          user.companyId, branchId, dto.partyId, dto.docDate, rate.rate, head.totalBill, dto.otherAmount ?? '0',
          dto.discountPercent ?? '0', head.discountAmount, head.payableAmount, dto.receiveAmount ?? '0',
          head.remainingAmount, dto.comments ?? null, dto.counterSessionId ?? null, user.employeeId,
        ],
      );
      const docId: string = doc.rows[0].id;
      await this.insertLines(client, docId, computedLines);
      await this.audit.log(client, { ...this.ctx(user), branchId: branchId, entityId: docId, action: 'create', newValue: appendGoldRateAuditNote(undefined, rate) });
      return { id: docId, status: 'draft', head };
    });
  }

  private async loadLines(client: any, companyId: string, docId: string, goldRate: string): Promise<JoLineComputed[]> {
    const res = await client.query(
      `SELECT l.* FROM jewellery_order_lines l
        WHERE l.document_id = $1
          AND EXISTS (SELECT 1 FROM jewellery_order_documents d WHERE d.id = l.document_id AND d.company_id = $2)
        ORDER BY l.id`,
      [docId, companyId],
    );
    return res.rows.map((r: any) => ({
      productId: r.product_id, itemWeight: r.item_weight, polishRate: r.polish_rate, labourRate: r.labour_rate,
      goldRate, noOfPieces: r.no_of_pieces, description: r.description,
      polish: r.polish, totalWeight: r.total_weight, labour: r.labour, goldPrice: r.gold_price, totalAmount: r.total_amount,
    }));
  }

  async post(user: AuthedUser, id: string) {
    requireRight(user, 'jewellery_order.post');
    return this.db.withTenant(user.companyId, async (client) => {
      const docRes = await client.query('SELECT * FROM jewellery_order_documents WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL FOR UPDATE', [id, user.companyId]);
      const doc = docRes.rows[0];
      if (!doc) throw new NotFoundException('Document not found');
      if (doc.status !== 'draft') throw new BadRequestException('Only a draft can be posted');
      if (doc.is_return) throw new BadRequestException('Return documents are posted through the return action');
      await this.assertHeaderFks(client, user, doc.branch_id, doc.party_id, doc.counter_session_id);
      const lines = await this.loadLines(client, user.companyId, id, doc.gold_rate);
      await this.assertProductsOwned(client, user.companyId, lines.map((l) => l.productId));
      const deltas = joDeltas(lines, {
        totalBill: doc.total_bill, discountAmount: doc.discount_amount,
        payableAmount: doc.payable_amount, remainingAmount: doc.remaining_amount,
      });
      const branch = await client.query('SELECT code FROM branches WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL', [doc.branch_id, user.companyId]);
      if (!branch.rows[0]) throw new BadRequestException('Branch does not belong to this company');
      const numbers = await this.numbering.allocate(client, {
        companyId: user.companyId, branchId: doc.branch_id, branchCode: branch.rows[0].code,
        docType: 'JO', year: new Date(doc.doc_date).getFullYear(),
      });
      await this.posting.applyPartyDelta(client, user.companyId, doc.party_id, '0', deltas.dAmount, { entityTable: 'jewellery_order_documents', entityId: id, documentNo: numbers.companyDocNo, docDate: doc.doc_date, branchId: doc.branch_id, counterSessionId: doc.counter_session_id ?? null, employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user) });
      for (const s of deltas.stock) {
        await this.posting.applyStockDelta(client, user.companyId, doc.branch_id, s.productId, s.dQty, s.dWeight, { counterSessionId: doc.counter_session_id ?? null, employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user), requireCounterStock: true });
        await client.query(
          `UPDATE jewellery_order_lines SET posted_stock_qty_delta = $1, posted_stock_weight_delta = $2
            WHERE document_id = $3 AND product_id = $4
              AND EXISTS (SELECT 1 FROM jewellery_order_documents d WHERE d.id = jewellery_order_lines.document_id AND d.company_id = $5)`,
          [s.dQty, s.dWeight, id, s.productId, user.companyId],
        );
      }
      if (doc.counter_session_id) {
        await this.posting.applyCounterMovement(client, {
          companyId: user.companyId, employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user), sessionId: doc.counter_session_id, entityTable: 'jewellery_order_documents',
          entityId: id, documentNo: numbers.companyDocNo, dGold: '0', dAmount: doc.receive_amount,
        });
      }
      await client.query(
        `UPDATE jewellery_order_documents SET status = 'posted', company_doc_no = $1, branch_serial_no = $2,
                posted_amount_delta = $3 WHERE id = $4 AND company_id = $5`,
        [numbers.companyDocNo, numbers.branchSerialNo, deltas.dAmount, id, user.companyId],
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
    vDocDate(dto.docDate);
    return this.db.withTenant(user.companyId, async (client) => {
      const origRes = await client.query('SELECT * FROM jewellery_order_documents WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL FOR UPDATE', [originalId, user.companyId]);
      const orig = origRes.rows[0];
      if (!orig) throw new NotFoundException('Original document not found');
      if (orig.status !== 'posted' || orig.is_return) throw new BadRequestException('Only a posted document can be returned');
      const existing = await client.query(
        "SELECT id FROM jewellery_order_documents WHERE original_document_id = $1 AND company_id = $2 AND is_return = true AND status = 'posted'",
        [originalId, user.companyId],
      );
      if (existing.rows[0]) throw new BadRequestException('This document has already been returned');
      await this.assertHeaderFks(client, user, orig.branch_id, orig.party_id, dto.counterSessionId);
      const dAmount = dNeg(orig.posted_amount_delta, MONEY_SCALE);
      const branch = await client.query('SELECT code FROM branches WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL', [orig.branch_id, user.companyId]);
      if (!branch.rows[0]) throw new BadRequestException('Branch does not belong to this company');
      const numbers = await this.numbering.allocate(client, {
        companyId: user.companyId, branchId: orig.branch_id, branchCode: branch.rows[0].code,
        docType: 'JOR', year: new Date(dto.docDate).getFullYear(),
      });
      const ret = await client.query(
        `INSERT INTO jewellery_order_documents (company_id, branch_id, party_id, doc_date, status, gold_rate, total_bill, other_amount, discount_percent,
                                                discount_amount, payable_amount, receive_amount, remaining_amount, comments,
                                                counter_session_id, posted_amount_delta, is_return, original_document_id,
                                                company_doc_no, branch_serial_no, created_by)
         VALUES ($1,$2,$3,$4,'posted',$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,true,$16,$17,$18,$19) RETURNING id`,
        [
          user.companyId, orig.branch_id, orig.party_id, dto.docDate, orig.gold_rate, orig.total_bill, orig.other_amount, orig.discount_percent,
          orig.discount_amount, orig.payable_amount, orig.receive_amount, orig.remaining_amount,
          dto.narration ?? `Return of ${orig.company_doc_no}`, dto.counterSessionId ?? null,
          dAmount, originalId, numbers.companyDocNo, numbers.branchSerialNo, user.employeeId,
        ],
      );
      const returnId: string = ret.rows[0].id;
      const origLines = await client.query(
        `SELECT l.* FROM jewellery_order_lines l
          WHERE l.document_id = $1
            AND EXISTS (SELECT 1 FROM jewellery_order_documents d WHERE d.id = l.document_id AND d.company_id = $2)
          ORDER BY l.id`,
        [originalId, user.companyId],
      );
      await this.assertProductsOwned(client, user.companyId, origLines.rows.map((l: any) => l.product_id));
      for (const l of origLines.rows) {
        const qtyBack = dNeg(l.posted_stock_qty_delta ?? '0', 3);
        const weightBack = dNeg(l.posted_stock_weight_delta ?? '0', 3);
        await client.query(
          `INSERT INTO jewellery_order_lines (document_id, product_id, item_weight, polish_rate, polish, total_weight,
                                              gold_price, no_of_pieces, labour_rate, labour, total_amount, description,
                                              posted_stock_qty_delta, posted_stock_weight_delta)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
          [
            returnId, l.product_id, l.item_weight, l.polish_rate, l.polish, l.total_weight,
            l.gold_price, l.no_of_pieces, l.labour_rate, l.labour, l.total_amount, l.description,
            qtyBack, weightBack,
          ],
        );
        await this.posting.applyStockDelta(client, user.companyId, orig.branch_id, l.product_id, qtyBack, weightBack, { counterSessionId: orig.counter_session_id ?? null, employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user), originalCounter: true, preferEmployeeCounter: false });
      }
      await this.posting.applyPartyDelta(client, user.companyId, orig.party_id, '0', dAmount, { entityTable: 'jewellery_order_documents', entityId: returnId, documentNo: numbers.companyDocNo, docDate: dto.docDate, branchId: orig.branch_id, counterSessionId: orig.counter_session_id ?? null, employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user), originalCounter: true, preferEmployeeCounter: false });
      if (dto.counterSessionId) {
        await this.posting.applyCounterMovement(client, {
          companyId: user.companyId, employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user), sessionId: dto.counterSessionId, entityTable: 'jewellery_order_documents',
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

  async list(user: AuthedUser, filter: { branchId?: string; status?: string; deleted?: boolean } = {}) {
    const branchId = resolveAccountBranch(user, filter.branchId);
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT d.id, d.party_id, p.name AS party_name, d.company_doc_no, d.branch_serial_no, d.doc_date, d.status,
                d.total_bill, d.payable_amount, d.receive_amount, d.remaining_amount, d.is_return, d.original_document_id,
                d.deleted_at, d.delete_reason,
                (SELECT COUNT(*) FROM jewellery_order_lines l WHERE l.document_id = d.id) AS line_count
           FROM jewellery_order_documents d JOIN parties p ON p.id = d.party_id AND p.company_id = d.company_id
          WHERE ($2::boolean AND d.deleted_at IS NOT NULL OR NOT $2::boolean AND d.deleted_at IS NULL)
            AND ($1::text IS NULL OR d.status = $1)
            AND d.branch_id = $3
            AND d.company_id = $4
          ORDER BY d.created_at DESC LIMIT 10000`,
        [filter.status ?? null, !!filter.deleted, branchId, user.companyId],
      );
      return res.rows;
    });
  }

  // ---- DC.2: view-one with lines, draft edit, draft delete/restore ----

  async getOne(user: AuthedUser, id: string) {
    return this.db.withTenant(user.companyId, async (client) => {
      const doc = await client.query(
        `SELECT d.*, p.name AS party_name FROM jewellery_order_documents d JOIN parties p ON p.id = d.party_id AND p.company_id = d.company_id
          WHERE d.id = $1 AND d.company_id = $2 AND d.deleted_at IS NULL`,
        [id, user.companyId],
      );
      if (!doc.rows[0]) throw new NotFoundException('Document not found');
      const lines = await client.query(
        `SELECT l.*, p.name AS product_name, p.sku AS product_sku
           FROM jewellery_order_lines l JOIN products p ON p.id = l.product_id AND p.company_id = $2
          WHERE l.document_id = $1
            AND EXISTS (SELECT 1 FROM jewellery_order_documents d WHERE d.id = l.document_id AND d.company_id = $2)
          ORDER BY l.id`,
        [id, user.companyId],
      );
      const totals = await client.query(
        `SELECT COALESCE(SUM(item_weight),0) AS item_weight, COALESCE(SUM(total_weight),0) AS total_weight,
                COALESCE(SUM(total_amount),0) AS total_amount
           FROM jewellery_order_lines l WHERE l.document_id = $1
             AND EXISTS (SELECT 1 FROM jewellery_order_documents d WHERE d.id = l.document_id AND d.company_id = $2)`,
        [id, user.companyId],
      );
      return { ...doc.rows[0], lines: lines.rows, totals: totals.rows[0] };
    });
  }

  private async loadDraft(client: any, companyId: string, id: string) {
    const res = await client.query('SELECT * FROM jewellery_order_documents WHERE id = $1 AND company_id = $2 FOR UPDATE', [id, companyId]);
    if (!res.rows[0] || res.rows[0].deleted_at) throw new NotFoundException('Document not found');
    if (res.rows[0].status !== 'draft') {
      throw new BadRequestException('Only a draft can be changed — a posted Jewellery Order is corrected with its paired Return document (JOR)');
    }
    return res.rows[0];
  }

  async update(user: AuthedUser, id: string, dto: any) {
    requireRight(user, 'jewellery_order.create');
    return this.db.withTenant(user.companyId, async (client) => {
      const doc = await this.loadDraft(client, user.companyId, id);
      await this.assertHeaderFks(client, user, doc.branch_id, dto.partyId, dto.counterSessionId);
      // REQ-125 (draft edit): the rate falls back to the stored one when the
      // edit omits it, so validate the effective value.
      this.validateHeader(dto, dto.goldRate);
      // Edit: omitted/blank keeps the stored rate; a provided rate
      // differing from the branch's current rate is an override.
      const rate = await resolveBranchGoldRate(client, { companyId: user.companyId, branchId: doc.branch_id, provided: dto.goldRate, fallback: doc.gold_rate, requiredPositive: true });
      const computedLines = await this.computeLines(client, user.companyId, dto.lines ?? [], rate.rate);
      if (computedLines.length === 0) throw new BadRequestException('An order needs at least one line');
      // Header totals are derived from the lines at create time; a draft
      // edit recomputes them the same way (posted totals are never touched —
      // this path is draft-only).
      const head = joHeadTotals(computedLines, {
        otherAmount: dto.otherAmount ?? '0',
        discountPercent: dto.discountPercent ?? '0',
        receiveAmount: dto.receiveAmount ?? '0',
      });
      await client.query(
        `UPDATE jewellery_order_documents SET party_id = $2, doc_date = $3, gold_rate = $4, total_bill = $5, other_amount = $6,
                discount_percent = $7, discount_amount = $8, payable_amount = $9, receive_amount = $10,
                remaining_amount = $11, comments = $12, counter_session_id = $13 WHERE id = $1 AND company_id = $14`,
        [
          id, dto.partyId, dto.docDate, rate.rate, head.totalBill, dto.otherAmount ?? '0',
          dto.discountPercent ?? '0', head.discountAmount, head.payableAmount, dto.receiveAmount ?? '0',
          head.remainingAmount, dto.comments ?? null, dto.counterSessionId ?? null, user.companyId,
        ],
      );
      await client.query(
        `DELETE FROM jewellery_order_lines WHERE document_id = $1
           AND EXISTS (SELECT 1 FROM jewellery_order_documents d WHERE d.id = jewellery_order_lines.document_id AND d.company_id = $2)`,
        [id, user.companyId],
      );
      await this.insertLines(client, id, computedLines);
      await this.audit.log(client, { ...this.ctx(user), branchId: doc.branch_id, entityId: id, action: 'update', newValue: appendGoldRateAuditNote(`${computedLines.length} lines`, rate) });
      return { id, status: 'draft', head };
    });
  }

  async delete(user: AuthedUser, id: string, reason: string) {
    requireRight(user, 'jewellery_order.create');
    if (!reason?.trim()) throw new BadRequestException('A reason is required to delete a document');
    return this.db.withTenant(user.companyId, async (client) => {
      const doc = await this.loadDraft(client, user.companyId, id);
      await client.query(
        'UPDATE jewellery_order_documents SET deleted_at = now(), deleted_by = $2, delete_reason = $3 WHERE id = $1 AND company_id = $4',
        [id, user.employeeId, reason, user.companyId],
      );
      await this.audit.log(client, { ...this.ctx(user), branchId: doc.branch_id, entityId: id, action: 'delete', newValue: reason });
      return { id, deleted: true };
    });
  }

  async restore(user: AuthedUser, id: string) {
    requireRight(user, 'jewellery_order.create');
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query('SELECT * FROM jewellery_order_documents WHERE id = $1 AND company_id = $2 FOR UPDATE', [id, user.companyId]);
      if (!res.rows[0] || !res.rows[0].deleted_at) throw new NotFoundException('Deleted document not found');
      await assertReferencesLive(client, user.companyId, [
        ...[ref('branch', res.rows[0].branch_id), ref('party', res.rows[0].party_id)],
        ...(await lineReferences(client, 'jewellery_order_lines', id, 'product', 'product_id')),
      ]);
      await client.query(
        'UPDATE jewellery_order_documents SET deleted_at = NULL, deleted_by = NULL, delete_reason = NULL WHERE id = $1 AND company_id = $2',
        [id, user.companyId],
      );
      await this.audit.log(client, { ...this.ctx(user), branchId: res.rows[0].branch_id, entityId: id, action: 'restore' });
      return { id, restored: true };
    });
  }
}
