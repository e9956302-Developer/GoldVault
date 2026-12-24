import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { AuditService } from '../audit/audit.service';
import { NumberingService } from '../numbering/numbering.service';
import { PostingService } from '../posting/posting.service';
import { computeOpLine, opDeltas, OpLineComputed } from '../posting/old-gold-purchase.formula';
import { dNeg, GOLD_SCALE, MONEY_SCALE } from '../posting/dec';
import { appendGoldRateAuditNote, resolveBranchGoldRate } from '../common/branch-gold-rate';
import { AuthedUser } from '../auth/auth.types';
import { resolveAccountBranch } from '../auth/branch-resolution';
import { requireRight } from '../auth/rights';
import { assertCounterSessionLive, assertReferencesLive, lineReferences, ref, refs } from '../posting/deleted-reference.guard';
import { assertOwnCounterSession, mayUseAnyCounter } from '../counters/counter-binding';
import { vCnic, vDec, vDocDate, vPhone, vNonNeg, vPct, vPositive, vPurity96 } from '../common/validate';
import { allocatePartyCode } from '../parties/party-code';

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

  // Tenant isolation (RLS is not enforced): every FK taken from the client
  // (or read back off a stored document) must belong to the caller's company,
  // company-admin style. Local helpers — no shared files.
  private async assertBranchOwned(client: any, companyId: string, branchId: string) {
    await assertReferencesLive(client, companyId, [ref('branch', branchId)]);
    const res = await client.query('SELECT id FROM branches WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL', [branchId, companyId]);
    if (!res.rows[0]) throw new BadRequestException('Branch does not belong to this company');
  }

  private async assertPartyOwned(client: any, companyId: string, partyId: string) {
    await assertReferencesLive(client, companyId, [ref('party', partyId)]);
    const res = await client.query('SELECT id FROM parties WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL', [partyId, companyId]);
    if (!res.rows[0]) throw new BadRequestException('Party does not belong to this company');
  }

  private async assertCounterSessionOwned(client: any, user: AuthedUser, sessionId?: string | null) {
    if (!sessionId) return;
    const companyId = user.companyId;
    await assertCounterSessionLive(client, companyId, sessionId);
    await assertOwnCounterSession(client, user, sessionId);
    const res = await client.query('SELECT id FROM counter_sessions WHERE id = $1 AND company_id = $2', [sessionId, companyId]);
    if (!res.rows[0]) throw new BadRequestException('Counter session does not belong to this company');
  }

  /** Create-time line computation, shared by create and draft edit (DC.2):
   *  a draft edit re-runs the exact OP formula over the replacement lines. */
  private computeLines(rawLines: any[], goldRate: string): OpLineComputed[] {
    // REQ-125 line rules, checked BEFORE the formula runs: gross weight > 0,
    // purity on the 96 scale, deduction 0..gross (weight mode) / 0..100
    // (percent mode).
    const lines: OpLineComputed[] = (rawLines ?? []).map((l: any) => {
      const grossWeight = vPositive(l.grossWeight, 'Gross weight');
      const purity = vPurity96(l.purity, 'Purity');
      const deductionMode = l.deductionMode ?? 'weight';
      const deductionValue = deductionMode === 'percent'
        ? vPct(l.deductionValue ?? '0', 'Deduction percent')
        : vDec(l.deductionValue ?? '0', 'Deduction', { min: '0', max: grossWeight });
      return computeOpLine({
        description: l.description,
        grossWeight,
        purity,
        deductionMode,
        deductionValue,
        goldRate,
      });
    });
    if (lines.length === 0) throw new BadRequestException('A purchase needs at least one line');
    return lines;
  }

  private linesTotal(lines: OpLineComputed[]): string {
    let total = '0';
    for (const l of lines) total = (Number(total) + Number(l.amount)).toFixed(2);
    return total;
  }

  /** Seller resolution shared by create and draft edit: an existing party,
   *  or a quick walk-in record (spec 9.1) with the CNIC threshold rule. */
  private async resolveSeller(client: any, user: AuthedUser, dto: any, total: string) {
    let partyId: string | undefined = dto.partyId;
    let sellerName = dto.sellerName ?? null;
    let sellerCnic = dto.sellerCnic ?? null;
    let sellerPhone = dto.sellerPhone ?? null;
    // REQ-125: seller contact formats whenever they are given.
    sellerCnic = vCnic(sellerCnic, 'Seller CNIC');
    sellerPhone = vPhone(sellerPhone, 'Seller phone');
    if (partyId) await this.assertPartyOwned(client, user.companyId, partyId);
    if (!partyId) {
      // Quick walk-in record (spec 9.1): name/phone captured; CNIC mandatory
      // at or above the company's threshold.
      if (!dto.walkIn?.name) throw new BadRequestException('Select a seller or provide walk-in details');
      dto.walkIn.cnic = vCnic(dto.walkIn.cnic, 'Seller CNIC');
      dto.walkIn.phone = vPhone(dto.walkIn.phone, 'Seller phone');
      const company = await client.query('SELECT cnic_threshold FROM companies WHERE id = $1', [user.companyId]);
      const threshold = company.rows[0].cnic_threshold;
      if (Number(total) >= Number(threshold) && !dto.walkIn.cnic) {
        throw new BadRequestException(`CNIC is mandatory for purchases of ${threshold} or more`);
      }
      const { partyCodeNo, partyCode } = await allocatePartyCode(client, user.companyId);
      const party = await client.query(
        `INSERT INTO parties (company_id, party_code_no, party_code, name, mobile, cnic, is_customer, is_vendor)
         VALUES ($1,$2,$3,$4,$5,$6,true,true) RETURNING id`,
        [user.companyId, partyCodeNo, partyCode, dto.walkIn.name, dto.walkIn.phone ?? null, dto.walkIn.cnic ?? null],
      );
      partyId = party.rows[0].id;
      sellerName = dto.walkIn.name;
      sellerCnic = dto.walkIn.cnic ?? null;
      sellerPhone = dto.walkIn.phone ?? null;
    }
    return { partyId, sellerName, sellerCnic, sellerPhone };
  }

  async create(user: AuthedUser, dto: any) {
    requireRight(user, 'old_gold_purchase.create');
    // REQ-125 header rules: the rate prices every line, so it must be > 0.
    // A provided rate is checked here; an omitted/blank one defaults to
    // the branch gold rate inside the transaction (required-positive).
    vDocDate(dto.docDate, 'Date');
    if (dto.goldRate !== undefined && dto.goldRate !== null && String(dto.goldRate).trim() !== '') {
      vPositive(dto.goldRate, 'Gold rate');
    }
    const paidAmount = vNonNeg(dto.paidAmount, 'Paid amount');
    const branchId = resolveAccountBranch(user, dto.branchId);
    return this.db.withTenant(user.companyId, async (client) => {
      await this.assertBranchOwned(client, user.companyId, branchId);
      await this.assertCounterSessionOwned(client, user, dto.counterSessionId);
      const rate = await resolveBranchGoldRate(client, { companyId: user.companyId, branchId, provided: dto.goldRate, requiredPositive: true });
      const goldRate = rate.rate;
      const lines = this.computeLines(dto.lines, goldRate);
      const total = this.linesTotal(lines);
      // (exact total is recomputed by opDeltas at posting; this is for the CNIC threshold check)
      const { partyId, sellerName, sellerCnic, sellerPhone } = await this.resolveSeller(client, user, dto, total);
      const doc = await client.query(
        `INSERT INTO old_gold_purchase_documents (company_id, branch_id, party_id, seller_name, seller_cnic, seller_phone,
                                                  doc_date, gold_rate, total_amount, paid_amount, counter_session_id, narration, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
        [user.companyId, branchId, partyId, sellerName, sellerCnic, sellerPhone,
         dto.docDate, goldRate, total, paidAmount, dto.counterSessionId ?? null, dto.narration ?? null, user.employeeId],
      );
      const docId: string = doc.rows[0].id;
      for (const l of lines) {
        await client.query(
          `INSERT INTO old_gold_purchase_lines (document_id, description, gross_weight, purity, deduction_mode,
                                                deduction_value, net_weight, pure_weight, amount)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
          [docId, l.description ?? null, l.grossWeight, l.purity, l.deductionMode, l.deductionValue,
           l.netWeight, l.pureWeight, l.amount],
        );
      }
      await this.audit.log(client, { ...this.ctx(user), branchId: branchId, entityId: docId, action: 'create', newValue: appendGoldRateAuditNote(undefined, rate) });
      return { id: docId, status: 'draft', totalAmount: total };
    });
  }

  private async scrapProductId(client: any, companyId: string): Promise<string> {
    const res = await client.query(
      'SELECT id FROM products WHERE company_id = $1 AND is_scrap = true AND deleted_at IS NULL', [companyId]);
    if (res.rows.length !== 1) {
      throw new BadRequestException('Exactly one product must be flagged as "Old Gold / Scrap" before posting a purchase');
    }
    return res.rows[0].id;
  }

  async post(user: AuthedUser, id: string) {
    requireRight(user, 'old_gold_purchase.post');
    return this.db.withTenant(user.companyId, async (client) => {
      const docRes = await client.query('SELECT * FROM old_gold_purchase_documents WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL FOR UPDATE', [id, user.companyId]);
      const doc = docRes.rows[0];
      if (!doc) throw new NotFoundException('Document not found');
      if (doc.status !== 'draft') throw new BadRequestException('Only a draft can be posted');
      if (doc.is_return) throw new BadRequestException('Return documents are posted through the return action');
      await assertReferencesLive(client, user.companyId, [ref('branch', doc.branch_id), ref('party', doc.party_id)]);
      await assertCounterSessionLive(client, user.companyId, doc.counter_session_id);
      await this.assertPartyOwned(client, user.companyId, doc.party_id);
      await this.assertCounterSessionOwned(client, user, doc.counter_session_id);
      const lineRes = await client.query(
        `SELECT l.* FROM old_gold_purchase_lines l
          WHERE l.document_id = $1
            AND EXISTS (SELECT 1 FROM old_gold_purchase_documents d WHERE d.id = l.document_id AND d.company_id = $2)
          ORDER BY l.id`, [id, user.companyId]);
      const lines: OpLineComputed[] = lineRes.rows.map((r: any) => ({
        description: r.description, grossWeight: r.gross_weight, purity: r.purity, deductionMode: r.deduction_mode,
        deductionValue: r.deduction_value, goldRate: doc.gold_rate,
        netWeight: r.net_weight, pureWeight: r.pure_weight, amount: r.amount,
      }));
      const scrapId = await this.scrapProductId(client, user.companyId);
      const deltas = opDeltas(lines, doc.paid_amount, scrapId);
      const branch = await client.query('SELECT code FROM branches WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL', [doc.branch_id, user.companyId]);
      if (!branch.rows[0]) throw new BadRequestException('Branch does not belong to this company');
      const numbers = await this.numbering.allocate(client, {
        companyId: user.companyId, branchId: doc.branch_id, branchCode: branch.rows[0].code,
        docType: 'OP', year: new Date(doc.doc_date).getFullYear(),
      });
      await this.posting.applyPartyDelta(client, user.companyId, doc.party_id, '0', deltas.dAmount, { entityTable: 'old_gold_purchase_documents', entityId: id, documentNo: numbers.companyDocNo, docDate: doc.doc_date, branchId: doc.branch_id, counterSessionId: doc.counter_session_id ?? null, employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user) });
      await this.posting.applyStockDelta(client, user.companyId, doc.branch_id, scrapId, deltas.stock.dQty, deltas.stock.dWeight, { counterSessionId: doc.counter_session_id ?? null, employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user) });
      await client.query(
        `UPDATE old_gold_purchase_lines SET posted_stock_weight_delta = gross_weight
          WHERE document_id = $1
            AND EXISTS (SELECT 1 FROM old_gold_purchase_documents d WHERE d.id = document_id AND d.company_id = $2)`,
        [id, user.companyId]);
      if (doc.counter_session_id) {
        await this.posting.applyCounterMovement(client, {
          companyId: user.companyId, employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user), sessionId: doc.counter_session_id, entityTable: 'old_gold_purchase_documents',
          entityId: id, documentNo: numbers.companyDocNo, dGold: '0', dAmount: dNeg(doc.paid_amount, MONEY_SCALE),
        });
      }
      await client.query(
        `UPDATE old_gold_purchase_documents SET status = 'posted', company_doc_no = $1, branch_serial_no = $2,
                total_amount = $3, posted_amount_delta = $4 WHERE id = $5 AND company_id = $6`,
        [numbers.companyDocNo, numbers.branchSerialNo, deltas.totalAmount, deltas.dAmount, id, user.companyId],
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
    vDocDate(dto.docDate, 'Date');
    return this.db.withTenant(user.companyId, async (client) => {
      const origRes = await client.query('SELECT * FROM old_gold_purchase_documents WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL FOR UPDATE', [originalId, user.companyId]);
      const orig = origRes.rows[0];
      if (!orig) throw new NotFoundException('Original document not found');
      if (orig.status !== 'posted' || orig.is_return) throw new BadRequestException('Only a posted document can be returned');
      const existing = await client.query(
        "SELECT id FROM old_gold_purchase_documents WHERE original_document_id = $1 AND company_id = $2 AND is_return = true AND status = 'posted'", [originalId, user.companyId]);
      if (existing.rows[0]) throw new BadRequestException('This document has already been returned');
      await assertReferencesLive(client, user.companyId, [ref('branch', orig.branch_id), ref('party', orig.party_id)]);
      await assertCounterSessionLive(client, user.companyId, dto.counterSessionId);
      await this.assertPartyOwned(client, user.companyId, orig.party_id);
      await this.assertCounterSessionOwned(client, user, dto.counterSessionId);
      const scrapId = await this.scrapProductId(client, user.companyId);
      const dAmount = dNeg(orig.posted_amount_delta, MONEY_SCALE);
      const lineRes = await client.query(
        `SELECT l.* FROM old_gold_purchase_lines l
          WHERE l.document_id = $1
            AND EXISTS (SELECT 1 FROM old_gold_purchase_documents d WHERE d.id = l.document_id AND d.company_id = $2)
          ORDER BY l.id`, [originalId, user.companyId]);
      let gross = '0';
      for (const r of lineRes.rows) gross = (Number(gross) + Number(r.gross_weight)).toFixed(3);
      const branch = await client.query('SELECT code FROM branches WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL', [orig.branch_id, user.companyId]);
      if (!branch.rows[0]) throw new BadRequestException('Branch does not belong to this company');
      const numbers = await this.numbering.allocate(client, {
        companyId: user.companyId, branchId: orig.branch_id, branchCode: branch.rows[0].code,
        docType: 'OPR', year: new Date(dto.docDate).getFullYear(),
      });
      const ret = await client.query(
        `INSERT INTO old_gold_purchase_documents (company_id, branch_id, party_id, seller_name, seller_cnic, seller_phone,
                                                  doc_date, status, gold_rate, total_amount, paid_amount, counter_session_id, narration,
                                                  posted_amount_delta, is_return, original_document_id, company_doc_no,
                                                  branch_serial_no, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,'posted',$8,$9,$10,$11,$12,$13,true,$14,$15,$16,$17) RETURNING id`,
        [user.companyId, orig.branch_id, orig.party_id, orig.seller_name, orig.seller_cnic, orig.seller_phone,
         dto.docDate, orig.gold_rate, orig.total_amount, orig.paid_amount, dto.counterSessionId ?? null,
         dto.narration ?? `Return of ${orig.company_doc_no}`, dAmount, originalId,
         numbers.companyDocNo, numbers.branchSerialNo, user.employeeId],
      );
      const returnId: string = ret.rows[0].id;
      for (const r of lineRes.rows) {
        await client.query(
          `INSERT INTO old_gold_purchase_lines (document_id, description, gross_weight, purity, deduction_mode,
                                                deduction_value, net_weight, pure_weight, amount, posted_stock_weight_delta)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
          [returnId, r.description, r.gross_weight, r.purity, r.deduction_mode, r.deduction_value,
           r.net_weight, r.pure_weight, r.amount, dNeg(r.gross_weight, GOLD_SCALE)],
        );
      }
      await this.posting.applyPartyDelta(client, user.companyId, orig.party_id, '0', dAmount, { entityTable: 'old_gold_purchase_documents', entityId: returnId, documentNo: numbers.companyDocNo, docDate: dto.docDate, branchId: orig.branch_id, counterSessionId: orig.counter_session_id ?? null, employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user), originalCounter: true, preferEmployeeCounter: false });
      await this.posting.applyStockDelta(client, user.companyId, orig.branch_id, scrapId,
        String(-lineRes.rows.length), dNeg(gross, GOLD_SCALE), { counterSessionId: orig.counter_session_id ?? null, employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user), originalCounter: true, preferEmployeeCounter: false });
      if (dto.counterSessionId) {
        await this.posting.applyCounterMovement(client, {
          companyId: user.companyId, employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user), sessionId: dto.counterSessionId, entityTable: 'old_gold_purchase_documents',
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

  async list(user: AuthedUser, filter: { branchId?: string; status?: string; deleted?: boolean } = {}) {
    const branchId = resolveAccountBranch(user, filter.branchId);
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT d.*, p.name AS party_name,
                (SELECT COUNT(*) FROM old_gold_purchase_lines l WHERE l.document_id = d.id) AS line_count,
                (SELECT COALESCE(SUM(pure_weight),0) FROM old_gold_purchase_lines l WHERE l.document_id = d.id) AS total_pure_weight,
                (SELECT COALESCE(SUM(gross_weight),0) FROM old_gold_purchase_lines l WHERE l.document_id = d.id) AS total_gross_weight
           FROM old_gold_purchase_documents d JOIN parties p ON p.id = d.party_id AND p.company_id = d.company_id
          WHERE ($3::boolean AND d.deleted_at IS NOT NULL OR NOT $3::boolean AND d.deleted_at IS NULL)
            AND ($1::uuid IS NULL OR d.branch_id = $1) AND ($2::text IS NULL OR d.status = $2)
            AND d.company_id = $4
          ORDER BY d.created_at DESC LIMIT 10000`,
        [branchId, filter.status ?? null, !!filter.deleted, user.companyId]);
      return res.rows;
    });
  }

  // ---- DC.2: view-one with lines, draft edit, draft delete/restore ----
  // Posted documents are never edited or deleted: the paired Return (OPR)
  // is the correction path (spec 5A).

  async get(user: AuthedUser, id: string) {
    return this.db.withTenant(user.companyId, async (client) => {
      const doc = await client.query(
        `SELECT d.*, p.name AS party_name FROM old_gold_purchase_documents d
           JOIN parties p ON p.id = d.party_id AND p.company_id = d.company_id
          WHERE d.id = $1 AND d.company_id = $2 AND d.deleted_at IS NULL`, [id, user.companyId]);
      if (!doc.rows[0]) throw new NotFoundException('Document not found');
      const lines = await client.query(
        `SELECT l.* FROM old_gold_purchase_lines l
          WHERE l.document_id = $1
            AND EXISTS (SELECT 1 FROM old_gold_purchase_documents d WHERE d.id = l.document_id AND d.company_id = $2)
          ORDER BY l.id`, [id, user.companyId]);
      const totals = await client.query(
        `SELECT COALESCE(SUM(gross_weight),0) AS gross_weight, COALESCE(SUM(net_weight),0) AS net_weight,
                COALESCE(SUM(pure_weight),0) AS pure_weight, COALESCE(SUM(amount),0) AS amount
           FROM old_gold_purchase_lines l
          WHERE l.document_id = $1
            AND EXISTS (SELECT 1 FROM old_gold_purchase_documents d WHERE d.id = l.document_id AND d.company_id = $2)`,
        [id, user.companyId]);
      return { ...doc.rows[0], lines: lines.rows, totals: totals.rows[0] };
    });
  }

  private async loadDraft(client: any, companyId: string, id: string) {
    const doc = await client.query('SELECT * FROM old_gold_purchase_documents WHERE id = $1 AND company_id = $2 FOR UPDATE', [id, companyId]);
    if (!doc.rows[0] || doc.rows[0].deleted_at) throw new NotFoundException('Document not found');
    if (doc.rows[0].status !== 'draft') {
      throw new BadRequestException('Only a draft can be changed — a posted purchase is corrected with its paired Return (OPR)');
    }
    if (doc.rows[0].is_return) throw new BadRequestException('Return documents cannot be edited');
    return doc.rows[0];
  }

  async update(user: AuthedUser, id: string, dto: any) {
    requireRight(user, 'old_gold_purchase.create');
    // REQ-125 header rules on the draft edit too (a supplied rate must be
    // > 0; an omitted one keeps the stored rate, already valid).
    vDocDate(dto.docDate, 'Date');
    const paidAmount = vNonNeg(dto.paidAmount, 'Paid amount');
    return this.db.withTenant(user.companyId, async (client) => {
      const doc = await this.loadDraft(client, user.companyId, id);
      await this.assertBranchOwned(client, user.companyId, doc.branch_id);
      await this.assertCounterSessionOwned(client, user, dto.counterSessionId);
      // Edit: omitted/blank keeps the stored rate; a provided rate
      // differing from the branch's current rate is an override.
      if (dto.goldRate !== undefined && dto.goldRate !== null && String(dto.goldRate).trim() !== '') {
        vPositive(dto.goldRate, 'Gold rate');
      }
      const rateRes = await resolveBranchGoldRate(client, { companyId: user.companyId, branchId: doc.branch_id, provided: dto.goldRate, fallback: doc.gold_rate, requiredPositive: true });
      const rate = rateRes.rate;
      const lines = this.computeLines(dto.lines, rate);
      const total = this.linesTotal(lines);
      // Seller: re-resolve only when the edit supplies a party / walk-in;
      // otherwise the draft keeps the seller captured at creation.
      let seller;
      if (dto.partyId || dto.walkIn) {
        seller = await this.resolveSeller(client, user, dto, total);
      } else {
        await this.assertPartyOwned(client, user.companyId, doc.party_id);
        seller = { partyId: doc.party_id, sellerName: dto.sellerName !== undefined ? dto.sellerName : doc.seller_name,
          sellerCnic: dto.sellerCnic !== undefined ? dto.sellerCnic : doc.seller_cnic,
          sellerPhone: dto.sellerPhone !== undefined ? dto.sellerPhone : doc.seller_phone };
      }
      await client.query(
        `UPDATE old_gold_purchase_documents
            SET party_id = $1, seller_name = $2, seller_cnic = $3, seller_phone = $4, doc_date = $5,
                gold_rate = $6, total_amount = $7, paid_amount = $8, counter_session_id = $9, narration = $10
          WHERE id = $11 AND company_id = $12`,
        [seller.partyId, seller.sellerName, seller.sellerCnic, seller.sellerPhone, dto.docDate,
         rate, total, paidAmount, dto.counterSessionId ?? null, dto.narration ?? null, id, user.companyId]);
      await client.query(
        `DELETE FROM old_gold_purchase_lines WHERE document_id = $1
           AND EXISTS (SELECT 1 FROM old_gold_purchase_documents d WHERE d.id = document_id AND d.company_id = $2)`,
        [id, user.companyId]);
      for (const l of lines) {
        await client.query(
          `INSERT INTO old_gold_purchase_lines (document_id, description, gross_weight, purity, deduction_mode,
                                                deduction_value, net_weight, pure_weight, amount)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
          [id, l.description ?? null, l.grossWeight, l.purity, l.deductionMode, l.deductionValue,
           l.netWeight, l.pureWeight, l.amount]);
      }
      await this.audit.log(client, {
        ...this.ctx(user), branchId: doc.branch_id, entityId: id, action: 'update',
        newValue: appendGoldRateAuditNote(`draft edited: ${lines.length} lines, total ${total}`, rateRes),
      });
      return { id, status: 'draft', totalAmount: total };
    });
  }

  async delete(user: AuthedUser, id: string, reason: string) {
    requireRight(user, 'old_gold_purchase.create');
    if (!reason?.trim()) throw new BadRequestException('A reason is required to delete a document');
    return this.db.withTenant(user.companyId, async (client) => {
      const doc = await this.loadDraft(client, user.companyId, id);
      await client.query(
        'UPDATE old_gold_purchase_documents SET deleted_at = now(), deleted_by = $2, delete_reason = $3 WHERE id = $1 AND company_id = $4',
        [id, user.employeeId, reason, user.companyId]);
      await this.audit.log(client, {
        ...this.ctx(user), branchId: doc.branch_id, entityId: id, action: 'delete', newValue: reason,
      });
      return { id, deleted: true };
    });
  }

  async restore(user: AuthedUser, id: string) {
    requireRight(user, 'old_gold_purchase.create');
    return this.db.withTenant(user.companyId, async (client) => {
      const doc = await client.query('SELECT * FROM old_gold_purchase_documents WHERE id = $1 AND company_id = $2 FOR UPDATE', [id, user.companyId]);
      if (!doc.rows[0] || !doc.rows[0].deleted_at) throw new NotFoundException('Deleted document not found');
      await assertReferencesLive(client, user.companyId, [ref('branch', doc.rows[0].branch_id), ref('party', doc.rows[0].party_id)]);
      await client.query(
        'UPDATE old_gold_purchase_documents SET deleted_at = NULL, deleted_by = NULL, delete_reason = NULL WHERE id = $1 AND company_id = $2',
        [id, user.companyId]);
      await this.audit.log(client, {
        ...this.ctx(user), branchId: doc.rows[0].branch_id, entityId: id, action: 'restore',
      });
      return { id, restored: true };
    });
  }
}
