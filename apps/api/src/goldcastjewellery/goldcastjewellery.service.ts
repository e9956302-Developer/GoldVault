import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { AuditService } from '../audit/audit.service';
import { NumberingService } from '../numbering/numbering.service';
import { PostingService } from '../posting/posting.service';
import { computeGcjLine, gcjDeltas, GcjLineComputed } from '../posting/gold-cast-jewellery.formula';
import { dAdd, dNeg, GOLD_SCALE, MONEY_SCALE } from '../posting/dec';
import { vAmount, vDocDate, vInt, vNonNeg, vPositive, vWholeFactor } from '../common/validate';
import { appendGoldRateAuditNote, resolveBranchGoldRate } from '../common/branch-gold-rate';
import { AuthedUser } from '../auth/auth.types';
import { resolveAccountBranch } from '../auth/branch-resolution';
import { requireRight } from '../auth/rights';
import { assertCounterSessionLive, assertReferencesLive, lineReferences, ref, refs } from '../posting/deleted-reference.guard';
import { assertOwnCounterSession, mayUseAnyCounter } from '../counters/counter-binding';
import { PreservedLineFactors, resolveProductFactors } from '../common/product-factors';

/**
 * Wholesale (spec section 4) + Return (section 5A).
 * Its calculation chain stays distinct from Gold Cast by design (decision 8
 * principle): NetWt = CastWt * (96 - Mul_Factor) / Div_Factor with the
 * desktop's custom rounding; labour is PER GRAM (decision 7).
 */
@Injectable()
export class GoldCastJewelleryService {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
    private readonly numbering: NumberingService,
    private readonly posting: PostingService,
  ) {}


  private ctx(user: AuthedUser) {
    return {
      companyId: user.companyId, employeeId: user.employeeId, sessionId: user.sessionId,
      deviceId: user.deviceId, entityTable: 'gold_cast_jewellery_documents',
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

  /** REQ-125 header range validation (create path): date sane, header gold
   *  rate and the received/paid settlement legs all >= 0. Line values are
   *  validated on their effective (default-resolved) values in insertLines. */
  private validateHeader(dto: any) {
    vDocDate(dto.docDate);
    vNonNeg(dto.goldRate, 'Gold rate');
    vNonNeg(dto.receiveGold, 'Received gold');
    vNonNeg(dto.receiveAmount, 'Received amount');
    vNonNeg(dto.receiveLabour, 'Received labour');
  }

  async create(user: AuthedUser, dto: any) {
    requireRight(user, 'gold_cast_jewellery.create');
    this.validateHeader(dto);
    const branchId = resolveAccountBranch(user, dto.branchId);
    return this.db.withTenant(user.companyId, async (client) => {
      await this.assertHeaderFks(client, user, branchId, dto.partyId, dto.counterSessionId);
      // Branch gold rate (16 Dec 2026): omitted/blank defaults to the
      // branch's latest rate; a differing entered rate is an override.
      const rate = await resolveBranchGoldRate(client, { companyId: user.companyId, branchId, provided: dto.goldRate });
      const doc = await client.query(
        `INSERT INTO gold_cast_jewellery_documents (company_id, branch_id, party_id, doc_date, gold_rate, receive_gold, receive_amount, receive_labour,
                                                    counter_session_id, narration, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
        [
          user.companyId, branchId, dto.partyId, dto.docDate, rate.rate,
          dto.receiveGold ?? '0', dto.receiveAmount ?? '0', dto.receiveLabour ?? '0',
          dto.counterSessionId ?? null, dto.narration ?? null, user.employeeId,
        ],
      );
      const docId: string = doc.rows[0].id;
      await this.insertLines(client, user.companyId, docId, dto.lines ?? [], rate.rate);
      await this.audit.log(client, { ...this.ctx(user), branchId: branchId, entityId: docId, action: 'create', newValue: appendGoldRateAuditNote(undefined, rate) });
      return { id: docId, status: 'draft' };
    });
  }

  /** Create-time line computation + insert (shared by create and draft edit):
   *  computed values always come from computeGcjLine, never the client. */
  private async insertLines(client: any, companyId: string, docId: string, lines: any[], goldRate: string, preservedPool: PreservedLineFactors[] = []) {
    for (const line of lines) {
      const prod = await client.query('SELECT mul_factor, div_factor, per_gram_lab FROM products WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL', [line.productId, companyId]);
      if (!prod.rows[0]) throw new BadRequestException(`Product not found: ${line.productId}`);
      // REQ-125: validate the EFFECTIVE line values before the formula —
      // cast weight > 0, pieces a whole number >= 1 (the line moves stock),
      // mul/labour >= 0, and the div factor > 0 (it is a divisor).
      const castWeight = vPositive(line.castWeight, 'Cast weight');
      const noOfPieces = line.noOfPieces ?? '0';
      vInt(noOfPieces, 'Number of pieces', { min: 1 });
      // Owner (18 Dec 2026): factors calculate from the Product; only a
      // line already saved on this document keeps its stored factors.
      const factors = resolveProductFactors(line, prod.rows[0], preservedPool);
      const mulFactor = vWholeFactor(factors.mulFactor, 'Multiplication factor');
      const divFactor = vWholeFactor(factors.divFactor, 'Div factor', { positive: true });
      const labourPerGram = vAmount(line.labourPerGram ?? String(prod.rows[0].per_gram_lab ?? '0'), 'Labour per gram');
      const computed = computeGcjLine({
        productId: line.productId,
        castWeight,
        noOfPieces,
        mulFactor,
        divFactor,
        labourPerGram,
        goldRate,
        description: line.description,
      });
      await client.query(
        `INSERT INTO gold_cast_jewellery_lines (document_id, product_id, cast_weight, no_of_pieces, mul_factor, div_factor,
                                                net_weight, labour_per_gram, labour_total, description)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [
          docId, computed.productId, computed.castWeight, computed.noOfPieces, computed.mulFactor, computed.divFactor,
          computed.netWeight, computed.labourPerGram, computed.labourTotal, computed.description ?? null,
        ],
      );
    }
  }

  private async loadLines(client: any, companyId: string, docId: string, goldRate: string): Promise<GcjLineComputed[]> {
    const res = await client.query(
      `SELECT l.* FROM gold_cast_jewellery_lines l
        WHERE l.document_id = $1
          AND EXISTS (SELECT 1 FROM gold_cast_jewellery_documents d WHERE d.id = l.document_id AND d.company_id = $2)
        ORDER BY l.id`,
      [docId, companyId],
    );
    return res.rows.map((r: any) => ({
      productId: r.product_id, castWeight: r.cast_weight, noOfPieces: r.no_of_pieces, mulFactor: r.mul_factor,
      divFactor: r.div_factor, labourPerGram: r.labour_per_gram, goldRate, description: r.description,
      netWeight: r.net_weight, labourTotal: r.labour_total,
    }));
  }

  async post(user: AuthedUser, id: string) {
    requireRight(user, 'gold_cast_jewellery.post');
    return this.db.withTenant(user.companyId, async (client) => {
      const docRes = await client.query('SELECT * FROM gold_cast_jewellery_documents WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL FOR UPDATE', [id, user.companyId]);
      const doc = docRes.rows[0];
      if (!doc) throw new NotFoundException('Document not found');
      if (doc.status !== 'draft') throw new BadRequestException('Only a draft can be posted');
      if (doc.is_return) throw new BadRequestException('Return documents are posted through the return action');

      await this.assertHeaderFks(client, user, doc.branch_id, doc.party_id, doc.counter_session_id);
      const lines = await this.loadLines(client, user.companyId, id, doc.gold_rate);
      await this.assertProductsOwned(client, user.companyId, lines.map((l) => l.productId));
      if (lines.length === 0) throw new BadRequestException('Document has no lines');
      const deltas = gcjDeltas(lines, { receiveGold: doc.receive_gold, receiveLabour: doc.receive_labour });
      const branch = await client.query('SELECT code FROM branches WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL', [doc.branch_id, user.companyId]);
      if (!branch.rows[0]) throw new BadRequestException('Branch does not belong to this company');
      const numbers = await this.numbering.allocate(client, {
        companyId: user.companyId, branchId: doc.branch_id, branchCode: branch.rows[0].code,
        docType: 'GCJ', year: new Date(doc.doc_date).getFullYear(),
      });
      await this.posting.applyPartyDelta(client, user.companyId, doc.party_id, deltas.dGold, deltas.dAmount, { entityTable: 'gold_cast_jewellery_documents', entityId: id, documentNo: numbers.companyDocNo, docDate: doc.doc_date, branchId: doc.branch_id, counterSessionId: doc.counter_session_id ?? null, employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user) });
      for (const s of deltas.stock) {
        await this.posting.applyStockDelta(client, user.companyId, doc.branch_id, s.productId, s.dQty, s.dWeight, { counterSessionId: doc.counter_session_id ?? null, employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user), requireCounterStock: true });
        await client.query(
          `UPDATE gold_cast_jewellery_lines SET posted_stock_qty_delta = $1, posted_stock_weight_delta = $2
            WHERE document_id = $3 AND product_id = $4
              AND EXISTS (SELECT 1 FROM gold_cast_jewellery_documents d WHERE d.id = gold_cast_jewellery_lines.document_id AND d.company_id = $5)`,
          [s.dQty, s.dWeight, id, s.productId, user.companyId],
        );
      }
      if (doc.counter_session_id) {
        await this.posting.applyCounterMovement(client, {
          companyId: user.companyId, employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user), sessionId: doc.counter_session_id, entityTable: 'gold_cast_jewellery_documents',
          entityId: id, documentNo: numbers.companyDocNo,
          dGold: doc.receive_gold, dAmount: dAdd(doc.receive_labour, doc.receive_amount, MONEY_SCALE),
        });
      }
      await client.query(
        `UPDATE gold_cast_jewellery_documents SET status = 'posted', company_doc_no = $1, branch_serial_no = $2,
                posted_gold_delta = $3, posted_amount_delta = $4 WHERE id = $5 AND company_id = $6`,
        [numbers.companyDocNo, numbers.branchSerialNo, deltas.dGold, deltas.dAmount, id, user.companyId],
      );
      await this.audit.log(client, {
        ...this.ctx(user), branchId: doc.branch_id, entityId: id, action: 'post',
        documentNo: numbers.companyDocNo, newValue: `gold ${deltas.dGold}, amount ${deltas.dAmount}`,
      });
      return { id, ...numbers, deltas: { dGold: deltas.dGold, dAmount: deltas.dAmount } };
    });
  }

  async returnDocument(user: AuthedUser, originalId: string, dto: { docDate: string; counterSessionId?: string; narration?: string }) {
    requireRight(user, 'gold_cast_jewellery.return');
    vDocDate(dto.docDate);
    return this.db.withTenant(user.companyId, async (client) => {
      const origRes = await client.query('SELECT * FROM gold_cast_jewellery_documents WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL FOR UPDATE', [originalId, user.companyId]);
      const orig = origRes.rows[0];
      if (!orig) throw new NotFoundException('Original document not found');
      if (orig.status !== 'posted' || orig.is_return) throw new BadRequestException('Only a posted document can be returned');
      const existing = await client.query(
        "SELECT id FROM gold_cast_jewellery_documents WHERE original_document_id = $1 AND company_id = $2 AND is_return = true AND status = 'posted'",
        [originalId, user.companyId],
      );
      if (existing.rows[0]) throw new BadRequestException('This document has already been returned');

      await this.assertHeaderFks(client, user, orig.branch_id, orig.party_id, dto.counterSessionId);
      const dGold = dNeg(orig.posted_gold_delta, GOLD_SCALE);
      const dAmount = dNeg(orig.posted_amount_delta, MONEY_SCALE);
      const branch = await client.query('SELECT code FROM branches WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL', [orig.branch_id, user.companyId]);
      if (!branch.rows[0]) throw new BadRequestException('Branch does not belong to this company');
      const numbers = await this.numbering.allocate(client, {
        companyId: user.companyId, branchId: orig.branch_id, branchCode: branch.rows[0].code,
        docType: 'GCJR', year: new Date(dto.docDate).getFullYear(),
      });
      const ret = await client.query(
        `INSERT INTO gold_cast_jewellery_documents (company_id, branch_id, party_id, doc_date, status, gold_rate, receive_gold, receive_amount, receive_labour,
                                                    counter_session_id, narration, posted_gold_delta, posted_amount_delta, is_return,
                                                    original_document_id, company_doc_no, branch_serial_no, created_by)
         VALUES ($1,$2,$3,$4,'posted',$5,$6,$7,$8,$9,$10,$11,$12,true,$13,$14,$15,$16) RETURNING id`,
        [
          user.companyId, orig.branch_id, orig.party_id, dto.docDate, orig.gold_rate, orig.receive_gold, orig.receive_amount, orig.receive_labour,
          dto.counterSessionId ?? null, dto.narration ?? `Return of ${orig.company_doc_no}`,
          dGold, dAmount, originalId, numbers.companyDocNo, numbers.branchSerialNo, user.employeeId,
        ],
      );
      const returnId: string = ret.rows[0].id;
      const origLines = await client.query(
        `SELECT l.* FROM gold_cast_jewellery_lines l
          WHERE l.document_id = $1
            AND EXISTS (SELECT 1 FROM gold_cast_jewellery_documents d WHERE d.id = l.document_id AND d.company_id = $2)
          ORDER BY l.id`,
        [originalId, user.companyId],
      );
      await this.assertProductsOwned(client, user.companyId, origLines.rows.map((l: any) => l.product_id));
      for (const l of origLines.rows) {
        const qtyBack = dNeg(l.posted_stock_qty_delta ?? '0', GOLD_SCALE);
        const weightBack = dNeg(l.posted_stock_weight_delta ?? '0', GOLD_SCALE);
        await client.query(
          `INSERT INTO gold_cast_jewellery_lines (document_id, product_id, cast_weight, no_of_pieces, mul_factor, div_factor,
                                                  net_weight, labour_per_gram, labour_total, description,
                                                  posted_stock_qty_delta, posted_stock_weight_delta)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
          [
            returnId, l.product_id, l.cast_weight, l.no_of_pieces, l.mul_factor, l.div_factor,
            l.net_weight, l.labour_per_gram, l.labour_total, l.description, qtyBack, weightBack,
          ],
        );
        await this.posting.applyStockDelta(client, user.companyId, orig.branch_id, l.product_id, qtyBack, weightBack, { counterSessionId: orig.counter_session_id ?? null, employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user), originalCounter: true, preferEmployeeCounter: false });
      }
      await this.posting.applyPartyDelta(client, user.companyId, orig.party_id, dGold, dAmount, { entityTable: 'gold_cast_jewellery_documents', entityId: returnId, documentNo: numbers.companyDocNo, docDate: dto.docDate, branchId: orig.branch_id, counterSessionId: orig.counter_session_id ?? null, employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user), originalCounter: true, preferEmployeeCounter: false });
      if (dto.counterSessionId) {
        await this.posting.applyCounterMovement(client, {
          companyId: user.companyId, employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user), sessionId: dto.counterSessionId, entityTable: 'gold_cast_jewellery_documents',
          entityId: returnId, documentNo: numbers.companyDocNo,
          dGold: dNeg(orig.receive_gold, GOLD_SCALE),
          dAmount: dNeg(dAdd(orig.receive_labour, orig.receive_amount, MONEY_SCALE), MONEY_SCALE),
        });
      }
      await this.audit.log(client, {
        ...this.ctx(user), branchId: orig.branch_id, entityId: returnId, action: 'return',
        documentNo: numbers.companyDocNo, newValue: `returns ${orig.company_doc_no}: gold ${dGold}, amount ${dAmount}`,
      });
      return { id: returnId, ...numbers, deltas: { dGold, dAmount } };
    });
  }

  async list(user: AuthedUser, filter: { branchId?: string; status?: string; deleted?: boolean } = {}) {
    const branchId = resolveAccountBranch(user, filter.branchId);
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT d.id, d.party_id, p.name AS party_name, d.company_doc_no, d.branch_serial_no, d.doc_date, d.status,
                d.receive_gold, d.receive_amount, d.receive_labour, d.is_return, d.original_document_id,
                d.deleted_at, d.delete_reason,
                (SELECT COUNT(*) FROM gold_cast_jewellery_lines l WHERE l.document_id = d.id) AS line_count,
                (SELECT COALESCE(SUM(net_weight),0) FROM gold_cast_jewellery_lines l WHERE l.document_id = d.id) AS total_net_weight,
                (SELECT COALESCE(SUM(cast_weight),0) FROM gold_cast_jewellery_lines l WHERE l.document_id = d.id) AS total_cast_weight,
                (SELECT COALESCE(SUM(labour_total),0) FROM gold_cast_jewellery_lines l WHERE l.document_id = d.id) AS total_labour
           FROM gold_cast_jewellery_documents d JOIN parties p ON p.id = d.party_id AND p.company_id = d.company_id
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
        `SELECT d.*, p.name AS party_name FROM gold_cast_jewellery_documents d JOIN parties p ON p.id = d.party_id AND p.company_id = d.company_id
          WHERE d.id = $1 AND d.company_id = $2 AND d.deleted_at IS NULL`,
        [id, user.companyId],
      );
      if (!doc.rows[0]) throw new NotFoundException('Document not found');
      const lines = await client.query(
        `SELECT l.*, p.name AS product_name, p.sku AS product_sku
           FROM gold_cast_jewellery_lines l JOIN products p ON p.id = l.product_id AND p.company_id = $2
          WHERE l.document_id = $1
            AND EXISTS (SELECT 1 FROM gold_cast_jewellery_documents d WHERE d.id = l.document_id AND d.company_id = $2)
          ORDER BY l.id`,
        [id, user.companyId],
      );
      const totals = await client.query(
        `SELECT COALESCE(SUM(cast_weight),0) AS cast_weight, COALESCE(SUM(net_weight),0) AS net_weight,
                COALESCE(SUM(labour_total),0) AS labour_total
           FROM gold_cast_jewellery_lines l WHERE l.document_id = $1
             AND EXISTS (SELECT 1 FROM gold_cast_jewellery_documents d WHERE d.id = l.document_id AND d.company_id = $2)`,
        [id, user.companyId],
      );
      return { ...doc.rows[0], lines: lines.rows, totals: totals.rows[0] };
    });
  }

  private async loadDraft(client: any, companyId: string, id: string) {
    const res = await client.query('SELECT * FROM gold_cast_jewellery_documents WHERE id = $1 AND company_id = $2 FOR UPDATE', [id, companyId]);
    if (!res.rows[0] || res.rows[0].deleted_at) throw new NotFoundException('Document not found');
    if (res.rows[0].status !== 'draft') {
      throw new BadRequestException('Only a draft can be changed — a posted Wholesale document is corrected with its paired Return document (GCJR)');
    }
    return res.rows[0];
  }

  async update(user: AuthedUser, id: string, dto: any) {
    requireRight(user, 'gold_cast_jewellery.create');
    return this.db.withTenant(user.companyId, async (client) => {
      const doc = await this.loadDraft(client, user.companyId, id);
      await this.assertHeaderFks(client, user, doc.branch_id, dto.partyId, dto.counterSessionId);
      // REQ-125 (draft edit): same header rules; the rate falls back to the
      // stored one when the edit omits it, so validate the effective value.
      vDocDate(dto.docDate);
      // Edit: omitted/blank keeps the stored rate; a provided rate
      // differing from the branch's current rate is an override.
      const rate = await resolveBranchGoldRate(client, { companyId: user.companyId, branchId: doc.branch_id, provided: dto.goldRate, fallback: doc.gold_rate });
      vNonNeg(rate.rate, 'Gold rate');
      vNonNeg(dto.receiveGold, 'Received gold');
      vNonNeg(dto.receiveAmount, 'Received amount');
      vNonNeg(dto.receiveLabour, 'Received labour');
      await client.query(
        `UPDATE gold_cast_jewellery_documents SET party_id = $2, doc_date = $3, gold_rate = $4, receive_gold = $5, receive_amount = $6,
                receive_labour = $7, counter_session_id = $8, narration = $9 WHERE id = $1 AND company_id = $10`,
        [
          id, dto.partyId, dto.docDate, rate.rate,
          dto.receiveGold ?? '0', dto.receiveAmount ?? '0', dto.receiveLabour ?? '0',
          dto.counterSessionId ?? null, dto.narration ?? null, user.companyId,
        ],
      );
      const existingLines = await client.query(
        'SELECT product_id, mul_factor, div_factor FROM gold_cast_jewellery_lines WHERE document_id = $1',
        [id],
      );
      const preservedPool: PreservedLineFactors[] = existingLines.rows.map((r: any) => ({
        productId: r.product_id, mulFactor: String(r.mul_factor), divFactor: String(r.div_factor),
      }));
      await client.query(
        `DELETE FROM gold_cast_jewellery_lines WHERE document_id = $1
           AND EXISTS (SELECT 1 FROM gold_cast_jewellery_documents d WHERE d.id = gold_cast_jewellery_lines.document_id AND d.company_id = $2)`,
        [id, user.companyId],
      );
      await this.insertLines(client, user.companyId, id, dto.lines ?? [], rate.rate, preservedPool);
      await this.audit.log(client, { ...this.ctx(user), branchId: doc.branch_id, entityId: id, action: 'update', newValue: appendGoldRateAuditNote(`${(dto.lines ?? []).length} lines`, rate) });
      return { id, status: 'draft' };
    });
  }

  async delete(user: AuthedUser, id: string, reason: string) {
    requireRight(user, 'gold_cast_jewellery.create');
    if (!reason?.trim()) throw new BadRequestException('A reason is required to delete a document');
    return this.db.withTenant(user.companyId, async (client) => {
      const doc = await this.loadDraft(client, user.companyId, id);
      await client.query(
        'UPDATE gold_cast_jewellery_documents SET deleted_at = now(), deleted_by = $2, delete_reason = $3 WHERE id = $1 AND company_id = $4',
        [id, user.employeeId, reason, user.companyId],
      );
      await this.audit.log(client, { ...this.ctx(user), branchId: doc.branch_id, entityId: id, action: 'delete', newValue: reason });
      return { id, deleted: true };
    });
  }

  async restore(user: AuthedUser, id: string) {
    requireRight(user, 'gold_cast_jewellery.create');
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query('SELECT * FROM gold_cast_jewellery_documents WHERE id = $1 AND company_id = $2 FOR UPDATE', [id, user.companyId]);
      if (!res.rows[0] || !res.rows[0].deleted_at) throw new NotFoundException('Deleted document not found');
      await assertReferencesLive(client, user.companyId, [
        ...[ref('branch', res.rows[0].branch_id), ref('party', res.rows[0].party_id)],
        ...(await lineReferences(client, 'gold_cast_jewellery_lines', id, 'product', 'product_id')),
      ]);
      await client.query(
        'UPDATE gold_cast_jewellery_documents SET deleted_at = NULL, deleted_by = NULL, delete_reason = NULL WHERE id = $1 AND company_id = $2',
        [id, user.companyId],
      );
      await this.audit.log(client, { ...this.ctx(user), branchId: res.rows[0].branch_id, entityId: id, action: 'restore' });
      return { id, restored: true };
    });
  }
}
