import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { AuditService } from '../audit/audit.service';
import { NumberingService } from '../numbering/numbering.service';
import { PostingService } from '../posting/posting.service';
import { computeGoldCastLine, goldCastDeltas, GoldCastLineComputed } from '../posting/gold-cast.formula';
import { dAdd, dDiv, dNeg, dRound, dSub, GOLD_SCALE, MONEY_SCALE } from '../posting/dec';
import { vDocDate, vFactor, vImpurityFactor, vNonNeg, vPositive } from '../common/validate';
import { appendGoldRateAuditNote, resolveBranchGoldRate } from '../common/branch-gold-rate';
import { AuthedUser } from '../auth/auth.types';
import { resolveAccountBranch } from '../auth/branch-resolution';
import { requireRight } from '../auth/rights';
import { assertCounterSessionLive, assertReferencesLive, lineReferences, ref, refs } from '../posting/deleted-reference.guard';
import { assertOwnCounterSession, mayUseAnyCounter } from '../counters/counter-binding';

/**
 * Gold Cast (spec section 4) + Gold Cast Return (section 5A).
 * Line calculations are computed server-side from the desktop chain
 * (gold-cast.formula.ts); the client never supplies computed values.
 * Settlement is read once from the header (decision 12).
 * Owner decision (4 Dec 2026): Gold Cast charges NO labour and never moves
 * the party's amount balance (posted amount delta always 0); Amount received
 * converts to gold at the header rate — the converted portion is stored in
 * converted_gold and only the physical gold portion moves the counter.
 */
@Injectable()
export class GoldCastService {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
    private readonly numbering: NumberingService,
    private readonly posting: PostingService,
  ) {}


  private ctx(user: AuthedUser) {
    return {
      companyId: user.companyId, employeeId: user.employeeId, sessionId: user.sessionId,
      deviceId: user.deviceId, entityTable: 'gold_cast_documents',
    };
  }


  /** Tenant isolation (Lane A1): RLS is ENABLEd, not FORCEd, and the app
   *  connects as table owner, so only an explicit company_id predicate
   *  scopes a query. Every read/write below carries one; a foreign id is
   *  indistinguishable from a missing one. FK ids supplied by the client
   *  (party / counter session; the branch comes from the account) must
   *  belong to the caller's company before they are stored. */
  private async assertOwned(client: any, companyId: string, table: 'branches' | 'parties' | 'counter_sessions', id: string, label: string) {
    if (table === 'branches') await assertReferencesLive(client, companyId, [ref('branch', id)]);
    if (table === 'parties') await assertReferencesLive(client, companyId, [ref('party', id)]);
    if (table === 'counter_sessions') await assertCounterSessionLive(client, companyId, id);
    const res = await client.query(`SELECT id FROM ${table} WHERE id = $1 AND company_id = $2`, [id, companyId]);
    if (!res.rows[0]) throw new BadRequestException(`${label} not found: ${id}`);
  }

  /** REQ-125 header range validation (create path): date sane, header gold
   *  rate and the received/paid settlement legs all >= 0. Line values are
   *  validated on their effective (default-resolved) values in insertLines. */
  private validateHeader(dto: any) {
    vDocDate(dto.docDate);
    vNonNeg(dto.goldRate, 'Gold rate');
    vNonNeg(dto.receiveGold, 'Received gold');
    vNonNeg(dto.receiveAmount, 'Received amount');
  }

  /** Cash-to-gold conversion (REQ-135): the server recomputes the converted
   *  portion from the submitted Amount and gold rate — Round(amount / rate, 3),
   *  half-even — and rejects a client figure that disagrees by > 0.001 g.
   *  receive_gold stays the TOTAL credited gold (physical + converted). */
  private resolveConvertedGold(dto: any): string {
    const amount = dto.receiveAmount ?? '0';
    const rate = dto.goldRate ?? '0';
    const converted = Number(amount) > 0 && Number(rate) > 0
      ? dRound(dDiv(String(amount), String(rate), 10), 3)
      : '0.000';
    if (dto.convertedGold !== undefined && dto.convertedGold !== null && dto.convertedGold !== '') {
      const diff = Math.abs(Number(dto.convertedGold) - Number(converted));
      if (Number.isNaN(diff) || diff > 0.001) {
        throw new BadRequestException(`Converted gold ${dto.convertedGold} does not match the recomputed ${converted} (Amount received / gold rate)`);
      }
    }
    if (Number(dto.receiveGold ?? '0') < Number(converted)) {
      throw new BadRequestException('Received gold cannot be less than the converted gold portion');
    }
    return converted;
  }

  async create(user: AuthedUser, dto: any) {
    requireRight(user, 'gold_cast.create');
    this.validateHeader(dto);
    const branchId = resolveAccountBranch(user, dto.branchId);
    return this.db.withTenant(user.companyId, async (client) => {
      // Branch gold rate (16 Dec 2026): omitted/blank defaults to the
      // branch's latest rate; an entered rate differing from it is an
      // audited override.
      const rate = await resolveBranchGoldRate(client, { companyId: user.companyId, branchId, provided: dto.goldRate });
      const convertedGold = this.resolveConvertedGold({ ...dto, goldRate: rate.rate });
      await this.assertOwned(client, user.companyId, 'branches', branchId, 'Branch');
      await this.assertOwned(client, user.companyId, 'parties', dto.partyId, 'Party');
      if (dto.counterSessionId) await this.assertOwned(client, user.companyId, 'counter_sessions', dto.counterSessionId, 'Counter session');
      await assertOwnCounterSession(client, user, dto.counterSessionId);
      const doc = await client.query(
        `INSERT INTO gold_cast_documents (company_id, branch_id, party_id, doc_date, gold_rate, receive_gold, receive_amount, converted_gold,
                                          counter_session_id, narration, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
        [
          user.companyId, branchId, dto.partyId, dto.docDate, rate.rate,
          dto.receiveGold ?? '0', dto.receiveAmount ?? '0', convertedGold,
          dto.counterSessionId ?? null, dto.narration ?? null, user.employeeId,
        ],
      );
      const docId: string = doc.rows[0].id;
      await this.insertLines(client, user.companyId, docId, dto.lines ?? [], rate.rate);
      await this.audit.log(client, { ...this.ctx(user), branchId, entityId: docId, action: 'create', newValue: appendGoldRateAuditNote(undefined, rate) });
      return { id: docId, status: 'draft' };
    });
  }

  /** Create-time line computation + insert (shared by create and draft edit):
   *  computed values always come from computeGoldCastLine, never the client. */
  private async insertLines(client: any, companyId: string, docId: string, lines: any[], goldRate: string) {
    await assertReferencesLive(client, companyId, refs('product', lines.map((l: any) => l.productId)));
    for (const line of lines) {
      const prod = await client.query('SELECT waste, impurity FROM products WHERE id = $1 AND company_id = $2', [line.productId, companyId]);
      if (!prod.rows[0]) throw new BadRequestException(`Product not found: ${line.productId}`);
      // REQ-125: validate the EFFECTIVE line values (client value or the
      // product default it falls back to) before they feed the formula.
      const castWeight = vPositive(line.castWeight, 'Cast weight');
      const wastePerTen = vFactor(line.wastePerTen ?? String(prod.rows[0].waste ?? '0'), 'Waste per 10 g');
      const impurityFactor = vImpurityFactor(line.impurityFactor ?? line.purityFactor ?? String(prod.rows[0].impurity ?? '0'), 'Impurity factor');
      const computed = computeGoldCastLine({
        productId: line.productId,
        castWeight,
        wastePerTen,
        impurityFactor,
        goldRate,
      });
      await client.query(
        `INSERT INTO gold_cast_lines (document_id, product_id, cast_weight, waste_per_ten, waste, tot_weight, purity_factor,
                                      impurity_weight, net_weight)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [
          docId, computed.productId, computed.castWeight, computed.wastePerTen, computed.waste, computed.totWeight,
          computed.impurityFactor, computed.impurityWeight, computed.netWeight,
        ],
      );
    }
  }

  private async loadLines(client: any, companyId: string, docId: string, goldRate: string): Promise<GoldCastLineComputed[]> {
    const res = await client.query(
      `SELECT * FROM gold_cast_lines WHERE document_id = $1
        AND EXISTS (SELECT 1 FROM gold_cast_documents d WHERE d.id = gold_cast_lines.document_id AND d.company_id = $2)
       ORDER BY id`,
      [docId, companyId],
    );
    return res.rows.map((r: any) => ({
      productId: r.product_id, castWeight: r.cast_weight, wastePerTen: r.waste_per_ten, impurityFactor: r.purity_factor,
      goldRate,
      waste: r.waste, totWeight: r.tot_weight, impurityWeight: r.impurity_weight, netWeight: r.net_weight,
    }));
  }

  async post(user: AuthedUser, id: string) {
    requireRight(user, 'gold_cast.post');
    return this.db.withTenant(user.companyId, async (client) => {
      const docRes = await client.query('SELECT * FROM gold_cast_documents WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL FOR UPDATE', [id, user.companyId]);
      const doc = docRes.rows[0];
      if (!doc) throw new NotFoundException('Document not found');
      if (doc.status !== 'draft') throw new BadRequestException('Only a draft can be posted');
      if (doc.is_return) throw new BadRequestException('Return documents are posted through the return action');

      const lines = await this.loadLines(client, user.companyId, id, doc.gold_rate);
      if (lines.length === 0) throw new BadRequestException('Document has no lines');
      await assertReferencesLive(client, user.companyId, [
        ref('branch', doc.branch_id), ref('party', doc.party_id),
        ...refs('product', lines.map((l) => l.productId)),
      ]);
      await assertCounterSessionLive(client, user.companyId, doc.counter_session_id);
      await assertOwnCounterSession(client, user, doc.counter_session_id);
      const deltas = goldCastDeltas(lines, { receiveGold: doc.receive_gold });
      const branch = await client.query('SELECT code FROM branches WHERE id = $1 AND company_id = $2', [doc.branch_id, user.companyId]);
      const numbers = await this.numbering.allocate(client, {
        companyId: user.companyId, branchId: doc.branch_id, branchCode: branch.rows[0].code,
        docType: 'GC', year: new Date(doc.doc_date).getFullYear(),
      });
      await this.posting.applyPartyDelta(client, user.companyId, doc.party_id, deltas.dGold, deltas.dAmount, { entityTable: 'gold_cast_documents', entityId: id, documentNo: numbers.companyDocNo, docDate: doc.doc_date, branchId: doc.branch_id, counterSessionId: doc.counter_session_id ?? null, employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user) });
      for (const s of deltas.stock) {
        await this.posting.applyStockDelta(client, user.companyId, doc.branch_id, s.productId, s.dQty, s.dWeight, { counterSessionId: doc.counter_session_id ?? null, employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user) });
        await client.query(
          `UPDATE gold_cast_lines SET posted_stock_delta = $1 WHERE document_id = $2 AND product_id = $3
            AND EXISTS (SELECT 1 FROM gold_cast_documents d WHERE d.id = gold_cast_lines.document_id AND d.company_id = $4)`,
          [s.dWeight, id, s.productId, user.companyId],
        );
      }
      if (doc.counter_session_id) {
        // Physical settlement at the counter: physical gold only (the
        // converted portion is paper conversion, not gold in the drawer)
        // plus the full cash amount.
        await this.posting.applyCounterMovement(client, {
          companyId: user.companyId, employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user), sessionId: doc.counter_session_id, entityTable: 'gold_cast_documents',
          entityId: id, documentNo: numbers.companyDocNo,
          dGold: dSub(doc.receive_gold, doc.converted_gold ?? '0', GOLD_SCALE), dAmount: doc.receive_amount,
        });
      }
      await client.query(
        `UPDATE gold_cast_documents SET status = 'posted', company_doc_no = $1, branch_serial_no = $2,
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

  /** Full return (section 5A): exact inverse of the recorded posting, stock back in. */
  async returnDocument(user: AuthedUser, originalId: string, dto: { docDate: string; counterSessionId?: string; narration?: string }) {
    requireRight(user, 'gold_cast.return');
    vDocDate(dto.docDate);
    return this.db.withTenant(user.companyId, async (client) => {
      const origRes = await client.query('SELECT * FROM gold_cast_documents WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL FOR UPDATE', [originalId, user.companyId]);
      const orig = origRes.rows[0];
      if (!orig) throw new NotFoundException('Original document not found');
      if (orig.status !== 'posted' || orig.is_return) throw new BadRequestException('Only a posted document can be returned');
      const existing = await client.query(
        "SELECT id FROM gold_cast_documents WHERE original_document_id = $1 AND company_id = $2 AND is_return = true AND status = 'posted'",
        [originalId, user.companyId],
      );
      if (existing.rows[0]) throw new BadRequestException('This document has already been returned');

      const dGold = dNeg(orig.posted_gold_delta, GOLD_SCALE);
      const dAmount = dNeg(orig.posted_amount_delta, MONEY_SCALE);
      await assertReferencesLive(client, user.companyId, [
        ref('branch', orig.branch_id), ref('party', orig.party_id),
        ...(await lineReferences(client, 'gold_cast_lines', originalId)),
      ]);
      await assertCounterSessionLive(client, user.companyId, dto.counterSessionId);
      await assertOwnCounterSession(client, user, dto.counterSessionId);
      if (dto.counterSessionId) await this.assertOwned(client, user.companyId, 'counter_sessions', dto.counterSessionId, 'Counter session');
      const branch = await client.query('SELECT code FROM branches WHERE id = $1 AND company_id = $2', [orig.branch_id, user.companyId]);
      const numbers = await this.numbering.allocate(client, {
        companyId: user.companyId, branchId: orig.branch_id, branchCode: branch.rows[0].code,
        docType: 'GCR', year: new Date(dto.docDate).getFullYear(),
      });
      const ret = await client.query(
        `INSERT INTO gold_cast_documents (company_id, branch_id, party_id, doc_date, status, gold_rate, receive_gold, receive_amount, converted_gold,
                                          counter_session_id, narration, posted_gold_delta, posted_amount_delta, is_return,
                                          original_document_id, company_doc_no, branch_serial_no, created_by)
         VALUES ($1,$2,$3,$4,'posted',$5,$6,$7,$8,$9,$10,$11,$12,true,$13,$14,$15,$16) RETURNING id`,
        [
          user.companyId, orig.branch_id, orig.party_id, dto.docDate, orig.gold_rate, orig.receive_gold, orig.receive_amount, orig.converted_gold ?? '0',
          dto.counterSessionId ?? null, dto.narration ?? `Return of ${orig.company_doc_no}`,
          dGold, dAmount, originalId, numbers.companyDocNo, numbers.branchSerialNo, user.employeeId,
        ],
      );
      const returnId: string = ret.rows[0].id;
      const origLines = await client.query(
        `SELECT * FROM gold_cast_lines WHERE document_id = $1
          AND EXISTS (SELECT 1 FROM gold_cast_documents d WHERE d.id = gold_cast_lines.document_id AND d.company_id = $2)
         ORDER BY id`,
        [originalId, user.companyId],
      );
      for (const l of origLines.rows) {
        const stockBack = dNeg(l.posted_stock_delta ?? '0', GOLD_SCALE);
        await client.query(
          `INSERT INTO gold_cast_lines (document_id, product_id, cast_weight, waste_per_ten, waste, tot_weight, purity_factor,
                                        impurity_weight, net_weight, posted_stock_delta)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
          [
            returnId, l.product_id, l.cast_weight, l.waste_per_ten, l.waste, l.tot_weight, l.purity_factor,
            l.impurity_weight, l.net_weight, stockBack,
          ],
        );
        await this.posting.applyStockDelta(client, user.companyId, orig.branch_id, l.product_id, '0', stockBack, { counterSessionId: orig.counter_session_id ?? null, employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user), originalCounter: true, preferEmployeeCounter: false });
      }
      await this.posting.applyPartyDelta(client, user.companyId, orig.party_id, dGold, dAmount, { entityTable: 'gold_cast_documents', entityId: returnId, documentNo: numbers.companyDocNo, docDate: dto.docDate, branchId: orig.branch_id, counterSessionId: orig.counter_session_id ?? null, employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user), originalCounter: true, preferEmployeeCounter: false });
      if (dto.counterSessionId) {
        // Exact inverse of the original's counter movement. For documents
        // posted before the labour removal, the original cash leg included
        // the archived receive_labour; converted_gold is 0 for them, so the
        // gold leg is the full receive_gold, exactly as originally posted.
        const arch = await client.query(
          `SELECT receive_labour FROM gold_cast_removed_fields_archive WHERE document_id = $1 AND receive_labour IS NOT NULL
            AND EXISTS (SELECT 1 FROM gold_cast_documents d WHERE d.id = gold_cast_removed_fields_archive.document_id AND d.company_id = $2)
           LIMIT 1`,
          [originalId, user.companyId],
        );
        const archivedLabour = arch.rows[0]?.receive_labour ?? '0';
        await this.posting.applyCounterMovement(client, {
          companyId: user.companyId, employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user), sessionId: dto.counterSessionId, entityTable: 'gold_cast_documents',
          entityId: returnId, documentNo: numbers.companyDocNo,
          dGold: dNeg(dSub(orig.receive_gold, orig.converted_gold ?? '0', GOLD_SCALE), GOLD_SCALE),
          dAmount: dNeg(dAdd(orig.receive_amount, archivedLabour, MONEY_SCALE), MONEY_SCALE),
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
                d.receive_gold, d.receive_amount, d.converted_gold, d.is_return, d.original_document_id,
                d.deleted_at, d.delete_reason,
                (SELECT COUNT(*) FROM gold_cast_lines l WHERE l.document_id = d.id) AS line_count,
                (SELECT COALESCE(SUM(net_weight),0) FROM gold_cast_lines l WHERE l.document_id = d.id) AS total_net_weight,
                (SELECT COALESCE(SUM(cast_weight),0) FROM gold_cast_lines l WHERE l.document_id = d.id) AS total_cast_weight
           FROM gold_cast_documents d JOIN parties p ON p.id = d.party_id AND p.company_id = d.company_id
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
        `SELECT d.*, p.name AS party_name FROM gold_cast_documents d JOIN parties p ON p.id = d.party_id AND p.company_id = d.company_id
          WHERE d.id = $1 AND d.company_id = $2 AND d.deleted_at IS NULL`,
        [id, user.companyId],
      );
      if (!doc.rows[0]) throw new NotFoundException('Document not found');
      const lines = await client.query(
        `SELECT l.*, p.name AS product_name, p.sku AS product_sku
           FROM gold_cast_lines l JOIN products p ON p.id = l.product_id AND p.company_id = $2
           JOIN gold_cast_documents d ON d.id = l.document_id AND d.company_id = $2
          WHERE l.document_id = $1 ORDER BY l.id`,
        [id, user.companyId],
      );
      const totals = await client.query(
        `SELECT COALESCE(SUM(cast_weight),0) AS cast_weight, COALESCE(SUM(net_weight),0) AS net_weight
           FROM gold_cast_lines WHERE document_id = $1
            AND EXISTS (SELECT 1 FROM gold_cast_documents d WHERE d.id = gold_cast_lines.document_id AND d.company_id = $2)`,
        [id, user.companyId],
      );
      return { ...doc.rows[0], lines: lines.rows, totals: totals.rows[0] };
    });
  }

  private async loadDraft(client: any, companyId: string, id: string) {
    const res = await client.query('SELECT * FROM gold_cast_documents WHERE id = $1 AND company_id = $2 FOR UPDATE', [id, companyId]);
    if (!res.rows[0] || res.rows[0].deleted_at) throw new NotFoundException('Document not found');
    if (res.rows[0].status !== 'draft') {
      throw new BadRequestException('Only a draft can be changed — a posted Gold Cast document is corrected with its paired Return document (GCR)');
    }
    return res.rows[0];
  }

  async update(user: AuthedUser, id: string, dto: any) {
    requireRight(user, 'gold_cast.create');
    return this.db.withTenant(user.companyId, async (client) => {
      const doc = await this.loadDraft(client, user.companyId, id);
      // REQ-125 (draft edit): same header rules; the rate falls back to the
      // stored one when the edit omits it, so validate the effective value.
      vDocDate(dto.docDate);
      // Edit: an omitted/blank rate keeps the document's stored rate
      // (fallback); a provided rate differing from the branch's current
      // rate is an audited override.
      const rate = await resolveBranchGoldRate(client, { companyId: user.companyId, branchId: doc.branch_id, provided: dto.goldRate, fallback: doc.gold_rate });
      vNonNeg(rate.rate, 'Gold rate');
      vNonNeg(dto.receiveGold, 'Received gold');
      vNonNeg(dto.receiveAmount, 'Received amount');
      const convertedGold = this.resolveConvertedGold({ ...dto, goldRate: rate.rate });
      await this.assertOwned(client, user.companyId, 'parties', dto.partyId, 'Party');
      if (dto.counterSessionId) await this.assertOwned(client, user.companyId, 'counter_sessions', dto.counterSessionId, 'Counter session');
      await assertOwnCounterSession(client, user, dto.counterSessionId);
      await client.query(
        `UPDATE gold_cast_documents SET party_id = $2, doc_date = $3, gold_rate = $4, receive_gold = $5, receive_amount = $6,
                converted_gold = $7, counter_session_id = $8, narration = $9 WHERE id = $1 AND company_id = $10`,
        [
          id, dto.partyId, dto.docDate, rate.rate,
          dto.receiveGold ?? '0', dto.receiveAmount ?? '0', convertedGold,
          dto.counterSessionId ?? null, dto.narration ?? null, user.companyId,
        ],
      );
      await client.query(
        `DELETE FROM gold_cast_lines WHERE document_id = $1
          AND EXISTS (SELECT 1 FROM gold_cast_documents d WHERE d.id = gold_cast_lines.document_id AND d.company_id = $2)`,
        [id, user.companyId],
      );
      await this.insertLines(client, user.companyId, id, dto.lines ?? [], rate.rate);
      await this.audit.log(client, { ...this.ctx(user), branchId: doc.branch_id, entityId: id, action: 'update', newValue: appendGoldRateAuditNote(`${(dto.lines ?? []).length} lines`, rate) });
      return { id, status: 'draft' };
    });
  }

  async delete(user: AuthedUser, id: string, reason: string) {
    requireRight(user, 'gold_cast.create');
    if (!reason?.trim()) throw new BadRequestException('A reason is required to delete a document');
    return this.db.withTenant(user.companyId, async (client) => {
      const doc = await this.loadDraft(client, user.companyId, id);
      await client.query(
        'UPDATE gold_cast_documents SET deleted_at = now(), deleted_by = $2, delete_reason = $3 WHERE id = $1 AND company_id = $4',
        [id, user.employeeId, reason, user.companyId],
      );
      await this.audit.log(client, { ...this.ctx(user), branchId: doc.branch_id, entityId: id, action: 'delete', newValue: reason });
      return { id, deleted: true };
    });
  }

  async restore(user: AuthedUser, id: string) {
    requireRight(user, 'gold_cast.create');
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query('SELECT * FROM gold_cast_documents WHERE id = $1 AND company_id = $2 FOR UPDATE', [id, user.companyId]);
      if (!res.rows[0] || !res.rows[0].deleted_at) throw new NotFoundException('Deleted document not found');
      await assertReferencesLive(client, user.companyId, [
        ...[ref('branch', res.rows[0].branch_id), ref('party', res.rows[0].party_id)],
        ...(await lineReferences(client, 'gold_cast_lines', id, 'product', 'product_id')),
      ]);
      await client.query(
        'UPDATE gold_cast_documents SET deleted_at = NULL, deleted_by = NULL, delete_reason = NULL WHERE id = $1 AND company_id = $2',
        [id, user.companyId],
      );
      await this.audit.log(client, { ...this.ctx(user), branchId: res.rows[0].branch_id, entityId: id, action: 'restore' });
      return { id, restored: true };
    });
  }
}
