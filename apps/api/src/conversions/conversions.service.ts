import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { AuditService } from '../audit/audit.service';
import { NumberingService } from '../numbering/numbering.service';
import { PostingService } from '../posting/posting.service';
import { cvComplete, cvDeltas, scMovements, ScLine } from '../posting/utilities.formula';
import { dAdd, dIsZero, dNeg, GOLD_SCALE, MONEY_SCALE } from '../posting/dec';
import { vDocDate, vInt, vNonNeg, vPositive } from '../common/validate';
import { appendGoldRateAuditNote, resolveBranchGoldRate } from '../common/branch-gold-rate';
import { AuthedUser } from '../auth/auth.types';
import { requireRight } from '../auth/rights';
import { resolveAccountBranch } from '../auth/branch-resolution';
import { assertReferencesLive, lineReferences, ref, refs } from '../posting/deleted-reference.guard';
import { mayUseAnyCounter } from '../counters/counter-binding';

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

  // Tenant isolation: RLS is enabled but not FORCEd and the app connects as
  // table owner, so every query below carries an explicit company_id filter
  // and every client-supplied FK is verified to belong to the caller's
  // company before it is stored or acted on.
  private async assertOwned(client: any, table: 'branches' | 'parties' | 'products', companyId: string, ids: string[], label: string) {
    const kind = table === 'branches' ? 'branch' : table === 'parties' ? 'party' : 'product';
    await assertReferencesLive(client, companyId, refs(kind, ids));
    const unique = [...new Set(ids.filter(Boolean))];
    if (unique.length === 0) throw new BadRequestException(`${label} is required`);
    const res = await client.query(
      `SELECT id FROM ${table} WHERE company_id = $1 AND deleted_at IS NULL AND id = ANY($2::uuid[])`,
      [companyId, unique],
    );
    if (res.rows.length !== unique.length) throw new BadRequestException(`${label} not found in your company`);
  }
  private assertBranch(client: any, companyId: string, branchId: string) {
    return this.assertOwned(client, 'branches', companyId, [branchId], 'Branch');
  }
  private assertParty(client: any, companyId: string, partyId: string) {
    return this.assertOwned(client, 'parties', companyId, [partyId], 'Party');
  }
  private assertProducts(client: any, companyId: string, productIds: string[]) {
    return this.assertOwned(client, 'products', companyId, productIds, 'Product');
  }
  private async branchCode(client: any, companyId: string, branchId: string): Promise<string> {
    const res = await client.query(
      'SELECT code FROM branches WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL', [branchId, companyId]);
    if (!res.rows[0]) throw new BadRequestException('Branch not found in your company');
    return res.rows[0].code;
  }

  // ---------------- Gold Conversion ----------------
  /** REQ-125 range validation (create + draft edit): the rate prices the
   *  conversion in both directions (the missing side is derived from it —
   *  multiplied or divided), so it must be > 0, and whichever side the
   *  client actually gave must be > 0. */
  private validateConversion(dto: any) {
    vDocDate(dto.docDate);
    // A provided rate must be > 0; an omitted/blank one defaults to the
    // branch gold rate (resolveBranchGoldRate, required-positive).
    if (dto.goldRate !== undefined && dto.goldRate !== null && String(dto.goldRate).trim() !== '') {
      vPositive(dto.goldRate, 'Gold rate');
    }
    if (dto.convGold) vPositive(dto.convGold, 'Gold weight');
    if (dto.convAmount) vPositive(dto.convAmount, 'Amount');
  }

  async createConversion(user: AuthedUser, dto: any) {
    requireRight(user, 'gold_conversion.create');
    // Single branch (owner, 16 Dec 2026): branch staff act only in
    // their one branch — a different client-sent branchId is refused.
    dto.branchId = resolveAccountBranch(user, dto.branchId);
    this.validateConversion(dto);
    return this.db.withTenant(user.companyId, async (client) => {
      await this.assertBranch(client, user.companyId, dto.branchId);
      await this.assertParty(client, user.companyId, dto.partyId);
      const rate = await resolveBranchGoldRate(client, { companyId: user.companyId, branchId: dto.branchId, provided: dto.goldRate, requiredPositive: true });
      const { convGold, convAmount } = cvComplete({ convGold: dto.convGold, convAmount: dto.convAmount, goldRate: rate.rate });
      const res = await client.query(
        `INSERT INTO conversion_documents (company_id, branch_id, party_id, doc_date, direction, conv_gold, conv_amount, gold_rate, narration, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
        [user.companyId, dto.branchId, dto.partyId, dto.docDate, dto.direction, convGold, convAmount, rate.rate, dto.narration ?? null, user.employeeId],
      );
      const id: string = res.rows[0].id;
      await this.audit.log(client, {
        companyId: user.companyId, employeeId: user.employeeId, sessionId: user.sessionId, deviceId: user.deviceId,
        entityTable: 'conversion_documents', branchId: dto.branchId, entityId: id, action: 'create',
        newValue: appendGoldRateAuditNote(undefined, rate),
      });
      return { id, status: 'draft', convGold, convAmount };
    });
  }

  async postConversion(user: AuthedUser, id: string) {
    requireRight(user, 'gold_conversion.post');
    return this.db.withTenant(user.companyId, async (client) => {
      const docRes = await client.query('SELECT * FROM conversion_documents WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL FOR UPDATE', [id, user.companyId]);
      const doc = docRes.rows[0];
      if (!doc) throw new NotFoundException('Document not found');
      if (doc.status !== 'draft') throw new BadRequestException('Only a draft can be posted');
      if (doc.is_return) throw new BadRequestException('Return documents are posted through the return action');
      await assertReferencesLive(client, user.companyId, [ref('branch', doc.branch_id), ref('party', doc.party_id)]);
      await this.assertParty(client, user.companyId, doc.party_id);
      const before = await client.query(
        'SELECT gold_balance, amount_balance FROM party_balances WHERE party_id = $1 AND company_id = $2', [doc.party_id, user.companyId]);
      const oldGold = before.rows[0]?.gold_balance ?? '0';
      const oldAmount = before.rows[0]?.amount_balance ?? '0';
      const deltas = cvDeltas(doc.direction, doc.conv_gold, doc.conv_amount);
      const branchCode = await this.branchCode(client, user.companyId, doc.branch_id);
      const numbers = await this.numbering.allocate(client, {
        companyId: user.companyId, branchId: doc.branch_id, branchCode,
        docType: 'CV', year: new Date(doc.doc_date).getFullYear(),
      });
      await this.posting.applyPartyDelta(client, user.companyId, doc.party_id, deltas.dGold, deltas.dAmount, { entityTable: 'conversion_documents', entityId: id, documentNo: numbers.companyDocNo, docDate: doc.doc_date, branchId: doc.branch_id, employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user) });
      await client.query(
        `UPDATE conversion_documents SET status = 'posted', company_doc_no = $1, branch_serial_no = $2,
                old_gold_balance = $3, old_amount_balance = $4, new_gold_balance = $5, new_amount_balance = $6,
                posted_gold_delta = $7, posted_amount_delta = $8 WHERE id = $9 AND company_id = $10`,
        [numbers.companyDocNo, numbers.branchSerialNo, oldGold, oldAmount,
         dAdd(oldGold, deltas.dGold, GOLD_SCALE), dAdd(oldAmount, deltas.dAmount, MONEY_SCALE),
         deltas.dGold, deltas.dAmount, id, user.companyId],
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
    vDocDate(dto.docDate);
    return this.db.withTenant(user.companyId, async (client) => {
      const origRes = await client.query('SELECT * FROM conversion_documents WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL FOR UPDATE', [originalId, user.companyId]);
      const orig = origRes.rows[0];
      if (!orig) throw new NotFoundException('Original document not found');
      if (orig.status !== 'posted' || orig.is_return) throw new BadRequestException('Only a posted document can be returned');
      await assertReferencesLive(client, user.companyId, [ref('branch', orig.branch_id), ref('party', orig.party_id)]);
      await this.assertParty(client, user.companyId, orig.party_id);
      const existing = await client.query(
        "SELECT id FROM conversion_documents WHERE original_document_id = $1 AND company_id = $2 AND is_return = true AND status = 'posted'", [originalId, user.companyId]);
      if (existing.rows[0]) throw new BadRequestException('This document has already been returned');
      const dGold = dNeg(orig.posted_gold_delta, GOLD_SCALE);
      const dAmount = dNeg(orig.posted_amount_delta, MONEY_SCALE);
      const branchCode = await this.branchCode(client, user.companyId, orig.branch_id);
      const numbers = await this.numbering.allocate(client, {
        companyId: user.companyId, branchId: orig.branch_id, branchCode,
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
      await this.posting.applyPartyDelta(client, user.companyId, orig.party_id, dGold, dAmount, { entityTable: 'conversion_documents', entityId: returnId, documentNo: numbers.companyDocNo, docDate: dto.docDate, branchId: orig.branch_id, employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user), originalCounter: true, preferEmployeeCounter: false });
      await this.audit.log(client, {
        companyId: user.companyId, employeeId: user.employeeId, sessionId: user.sessionId, deviceId: user.deviceId,
        entityTable: 'conversion_documents', branchId: orig.branch_id, entityId: returnId, action: 'return',
        documentNo: numbers.companyDocNo, newValue: `returns ${orig.company_doc_no}`,
      });
      return { id: returnId, ...numbers, deltas: { dGold, dAmount } };
    });
  }

  // ---------------- Stock Conversion (one <-> many, decision 24) ----------------
  /** Create-time line normalization (shared by create and draft edit).
   *  Generalized shape: outLines (stock leaves) + inLines (stock enters).
   *  Legacy single-target shape (targetProductId + lines) is still accepted. */
  private normalizeScLines(dto: any): { outLines: ScLine[]; inLines: ScLine[] } {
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
    // REQ-125: per line, quantity is a whole number >= 0 and weight >= 0,
    // and the line must actually move something — qty and weight are
    // independent measures here (a line may carry either one alone).
    const checkLines = (lines: ScLine[], side: string) => {
      for (const line of lines) {
        vInt(line.qty, `${side} line quantity`, { min: 0 });
        vNonNeg(line.weight, `${side} line weight`);
        if (dIsZero(String(line.qty), 10) && dIsZero(String(line.weight), 10)) {
          throw new BadRequestException(`Each ${side} line must move a quantity or a weight greater than 0`);
        }
      }
    };
    checkLines(outLines, 'OUT');
    checkLines(inLines, 'IN');
    return { outLines, inLines };
  }

  private async insertScLines(client: any, docId: string, outLines: ScLine[], inLines: ScLine[]) {
    for (const line of outLines) {
      await client.query(
        'INSERT INTO stock_conversion_lines (document_id, product_id, qty, weight) VALUES ($1,$2,$3,$4)',
        [docId, line.productId, line.qty, line.weight],
      );
    }
    for (const line of inLines) {
      await client.query(
        'INSERT INTO stock_conversion_in_lines (document_id, product_id, qty, weight) VALUES ($1,$2,$3,$4)',
        [docId, line.productId, line.qty, line.weight],
      );
    }
  }

  async createStockConversion(user: AuthedUser, dto: any) {
    requireRight(user, 'stock_conversion.create');
    // Single branch (owner, 16 Dec 2026): branch staff act only in
    // their one branch — a different client-sent branchId is refused.
    dto.branchId = resolveAccountBranch(user, dto.branchId);
    vDocDate(dto.docDate);
    return this.db.withTenant(user.companyId, async (client) => {
      const { outLines, inLines } = this.normalizeScLines(dto);
      await this.assertBranch(client, user.companyId, dto.branchId);
      await this.assertProducts(client, user.companyId, [...outLines, ...inLines].map((l) => l.productId));
      const res = await client.query(
        `INSERT INTO stock_conversion_documents (company_id, branch_id, doc_date, target_product_id, qty_up, weight_in, narration, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
        [user.companyId, dto.branchId, dto.docDate, dto.targetProductId ?? null, dto.qtyUp ?? '0', dto.weightIn ?? '0', dto.narration ?? null, user.employeeId],
      );
      const id: string = res.rows[0].id;
      await this.insertScLines(client, id, outLines, inLines);
      await this.audit.log(client, {
        companyId: user.companyId, employeeId: user.employeeId, sessionId: user.sessionId, deviceId: user.deviceId,
        entityTable: 'stock_conversion_documents', branchId: dto.branchId, entityId: id, action: 'create',
      });
      return { id, status: 'draft', outLines: outLines.length, inLines: inLines.length };
    });
  }

  /** The document's stock movements, derived purely from its stored lines —
   *  so a Return negating them inverts the posting exactly. */
  private async loadScMovements(client: any, companyId: string, doc: any) {
    const outRes = await client.query('SELECT l.* FROM stock_conversion_lines l JOIN stock_conversion_documents d ON d.id = l.document_id AND d.company_id = $2 WHERE l.document_id = $1 ORDER BY l.id', [doc.id, companyId]);
    const inRes = await client.query('SELECT l.* FROM stock_conversion_in_lines l JOIN stock_conversion_documents d ON d.id = l.document_id AND d.company_id = $2 WHERE l.document_id = $1 ORDER BY l.id', [doc.id, companyId]);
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
      const docRes = await client.query('SELECT * FROM stock_conversion_documents WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL FOR UPDATE', [id, user.companyId]);
      const doc = docRes.rows[0];
      if (!doc) throw new NotFoundException('Document not found');
      if (doc.status !== 'draft') throw new BadRequestException('Only a draft can be posted');
      if (doc.is_return) throw new BadRequestException('Return documents are posted through the return action');
      const { outLines, inLines, movements } = await this.loadScMovements(client, user.companyId, doc);
      await assertReferencesLive(client, user.companyId, [
        ref('branch', doc.branch_id), ...refs('product', [...outLines, ...inLines].map((l) => l.productId)),
      ]);
      await this.assertProducts(client, user.companyId, [...outLines, ...inLines].map((l) => l.productId));
      const branchCode = await this.branchCode(client, user.companyId, doc.branch_id);
      const numbers = await this.numbering.allocate(client, {
        companyId: user.companyId, branchId: doc.branch_id, branchCode,
        docType: 'SC', year: new Date(doc.doc_date).getFullYear(),
      });
      for (const m of movements) {
        await this.posting.applyStockDelta(client, user.companyId, doc.branch_id, m.productId, m.dQty, m.dWeight, { employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user) });
      }
      await client.query(
        `UPDATE stock_conversion_documents SET status = 'posted', company_doc_no = $1, branch_serial_no = $2 WHERE id = $3 AND company_id = $4`,
        [numbers.companyDocNo, numbers.branchSerialNo, id, user.companyId]);
      await this.audit.log(client, {
        companyId: user.companyId, employeeId: user.employeeId, sessionId: user.sessionId, deviceId: user.deviceId,
        entityTable: 'stock_conversion_documents', branchId: doc.branch_id, entityId: id, action: 'post', documentNo: numbers.companyDocNo,
      });
      return { id, ...numbers, movements };
    });
  }

  async returnStockConversion(user: AuthedUser, originalId: string, dto: { docDate: string; narration?: string }) {
    requireRight(user, 'stock_conversion.return');
    vDocDate(dto.docDate);
    return this.db.withTenant(user.companyId, async (client) => {
      const origRes = await client.query('SELECT * FROM stock_conversion_documents WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL FOR UPDATE', [originalId, user.companyId]);
      const orig = origRes.rows[0];
      if (!orig) throw new NotFoundException('Original document not found');
      if (orig.status !== 'posted' || orig.is_return) throw new BadRequestException('Only a posted document can be returned');
      const existing = await client.query(
        "SELECT id FROM stock_conversion_documents WHERE original_document_id = $1 AND company_id = $2 AND is_return = true AND status = 'posted'", [originalId, user.companyId]);
      if (existing.rows[0]) throw new BadRequestException('This document has already been returned');
      const { outLines, inLines, movements } = await this.loadScMovements(client, user.companyId, orig);
      await assertReferencesLive(client, user.companyId, [
        ref('branch', orig.branch_id), ...refs('product', [...outLines, ...inLines].map((l) => l.productId)),
      ]);
      await this.assertProducts(client, user.companyId, [...outLines, ...inLines].map((l) => l.productId));
      const branchCode = await this.branchCode(client, user.companyId, orig.branch_id);
      const numbers = await this.numbering.allocate(client, {
        companyId: user.companyId, branchId: orig.branch_id, branchCode,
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
          dNeg(m.dQty, GOLD_SCALE), dNeg(m.dWeight, GOLD_SCALE), { employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user), originalCounter: true, preferEmployeeCounter: false });
      }
      await this.audit.log(client, {
        companyId: user.companyId, employeeId: user.employeeId, sessionId: user.sessionId, deviceId: user.deviceId,
        entityTable: 'stock_conversion_documents', branchId: orig.branch_id, entityId: returnId, action: 'return',
        documentNo: numbers.companyDocNo, newValue: `returns ${orig.company_doc_no}`,
      });
      return { id: returnId, ...numbers };
    });
  }

  async list(user: AuthedUser, table: 'conversion_documents' | 'stock_conversion_documents', filter: { status?: string; deleted?: boolean } = {}) {
    return this.db.withTenant(user.companyId, async (client) => {
      // Stock Conversion lists also carry the OUT/IN set totals so the
      // screen's list columns show real figures without per-row fetches.
      const extra = table === 'stock_conversion_documents'
        ? `, (SELECT COALESCE(SUM(weight),0) FROM stock_conversion_lines l WHERE l.document_id = ${table}.id) AS out_weight,
             (SELECT COALESCE(SUM(qty),0) FROM stock_conversion_lines l WHERE l.document_id = ${table}.id) AS out_qty,
             (SELECT COALESCE(SUM(weight),0) FROM stock_conversion_in_lines l WHERE l.document_id = ${table}.id) AS in_weight,
             (SELECT COALESCE(SUM(qty),0) FROM stock_conversion_in_lines l WHERE l.document_id = ${table}.id) AS in_qty`
        : '';
      const res = await client.query(
        `SELECT *${extra} FROM ${table}
          WHERE company_id = $3
            AND ($2::boolean AND deleted_at IS NOT NULL OR NOT $2::boolean AND deleted_at IS NULL)
            AND ($1::text IS NULL OR status = $1)
          ORDER BY created_at DESC LIMIT 10000`,
        [filter.status ?? null, !!filter.deleted, user.companyId],
      );
      return res.rows;
    });
  }

  // ---- DC.2: view-one, draft edit, draft delete/restore ----
  // Gold Conversion is header-only (its values are completed by cvComplete
  // at create time); Stock Conversion carries OUT + IN line sets.

  private async loadDraft(client: any, companyId: string, table: 'conversion_documents' | 'stock_conversion_documents', returnPrefix: string, id: string) {
    const res = await client.query(`SELECT * FROM ${table} WHERE id = $1 AND company_id = $2 FOR UPDATE`, [id, companyId]);
    if (!res.rows[0] || res.rows[0].deleted_at) throw new NotFoundException('Document not found');
    if (res.rows[0].status !== 'draft') {
      throw new BadRequestException(`Only a draft can be changed — a posted conversion document is corrected with its paired Return document (${returnPrefix})`);
    }
    return res.rows[0];
  }

  private async deleteDoc(user: AuthedUser, table: 'conversion_documents' | 'stock_conversion_documents', returnPrefix: string, right: string, id: string, reason: string) {
    requireRight(user, right);
    if (!reason?.trim()) throw new BadRequestException('A reason is required to delete a document');
    return this.db.withTenant(user.companyId, async (client) => {
      const doc = await this.loadDraft(client, user.companyId, table, returnPrefix, id);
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

  private async restoreDoc(user: AuthedUser, table: 'conversion_documents' | 'stock_conversion_documents', right: string, id: string) {
    requireRight(user, right);
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(`SELECT * FROM ${table} WHERE id = $1 AND company_id = $2 FOR UPDATE`, [id, user.companyId]);
      if (!res.rows[0] || !res.rows[0].deleted_at) throw new NotFoundException('Deleted document not found');
      await assertReferencesLive(client, user.companyId, [
        ref('branch', res.rows[0].branch_id), ref('party', res.rows[0].party_id),
        ref('product', res.rows[0].target_product_id),
        ...(table === 'stock_conversion_documents'
          ? [...(await lineReferences(client, 'stock_conversion_lines', id)),
             ...(await lineReferences(client, 'stock_conversion_in_lines', id))]
          : []),
      ]);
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

  // ---- Gold Conversion DC.2 ----

  async getConversion(user: AuthedUser, id: string) {
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT d.*, p.name AS party_name FROM conversion_documents d
           JOIN parties p ON p.id = d.party_id AND p.company_id = d.company_id
          WHERE d.id = $1 AND d.company_id = $2 AND d.deleted_at IS NULL`,
        [id, user.companyId],
      );
      if (!res.rows[0]) throw new NotFoundException('Document not found');
      return res.rows[0];
    });
  }

  async updateConversion(user: AuthedUser, id: string, dto: any) {
    requireRight(user, 'gold_conversion.create');
    this.validateConversion(dto);
    return this.db.withTenant(user.companyId, async (client) => {
      const doc = await this.loadDraft(client, user.companyId, 'conversion_documents', 'CVR', id);
      await this.assertParty(client, user.companyId, dto.partyId);
      // Edit: omitted/blank keeps the stored rate; a provided rate
      // differing from the branch's current rate is an override.
      const rate = await resolveBranchGoldRate(client, { companyId: user.companyId, branchId: doc.branch_id, provided: dto.goldRate, fallback: doc.gold_rate, requiredPositive: true });
      // Same completion rule as create: the missing side of the conversion
      // is derived from the gold rate by cvComplete.
      const { convGold, convAmount } = cvComplete({ convGold: dto.convGold, convAmount: dto.convAmount, goldRate: rate.rate });
      await client.query(
        `UPDATE conversion_documents SET party_id = $2, doc_date = $3, direction = $4, conv_gold = $5,
                conv_amount = $6, gold_rate = $7, narration = $8 WHERE id = $1 AND company_id = $9`,
        [id, dto.partyId, dto.docDate, dto.direction, convGold, convAmount, rate.rate, dto.narration ?? null, user.companyId],
      );
      await this.audit.log(client, {
        companyId: user.companyId, employeeId: user.employeeId, sessionId: user.sessionId, deviceId: user.deviceId,
        entityTable: 'conversion_documents', branchId: doc.branch_id, entityId: id, action: 'update',
        newValue: appendGoldRateAuditNote(undefined, rate),
      });
      return { id, status: 'draft', convGold, convAmount };
    });
  }

  deleteConversion(user: AuthedUser, id: string, reason: string) {
    return this.deleteDoc(user, 'conversion_documents', 'CVR', 'gold_conversion.create', id, reason);
  }
  restoreConversion(user: AuthedUser, id: string) {
    return this.restoreDoc(user, 'conversion_documents', 'gold_conversion.create', id);
  }

  // ---- Stock Conversion DC.2 ----

  async getStockConversion(user: AuthedUser, id: string) {
    return this.db.withTenant(user.companyId, async (client) => {
      const doc = await client.query(
        'SELECT * FROM stock_conversion_documents WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL',
        [id, user.companyId],
      );
      if (!doc.rows[0]) throw new NotFoundException('Document not found');
      const outLines = await client.query(
        `SELECT l.*, p.name AS product_name, p.sku AS product_sku
           FROM stock_conversion_lines l JOIN products p ON p.id = l.product_id AND p.company_id = $2
          WHERE l.document_id = $1 ORDER BY l.id`,
        [id, user.companyId],
      );
      const inLines = await client.query(
        `SELECT l.*, p.name AS product_name, p.sku AS product_sku
           FROM stock_conversion_in_lines l JOIN products p ON p.id = l.product_id AND p.company_id = $2
          WHERE l.document_id = $1 ORDER BY l.id`,
        [id, user.companyId],
      );
      const totals = await client.query(
        `SELECT (SELECT COALESCE(SUM(l.qty),0) FROM stock_conversion_lines l JOIN stock_conversion_documents d ON d.id = l.document_id AND d.company_id = $2 WHERE l.document_id = $1) AS out_qty,
                (SELECT COALESCE(SUM(l.weight),0) FROM stock_conversion_lines l JOIN stock_conversion_documents d ON d.id = l.document_id AND d.company_id = $2 WHERE l.document_id = $1) AS out_weight,
                (SELECT COALESCE(SUM(l.qty),0) FROM stock_conversion_in_lines l JOIN stock_conversion_documents d ON d.id = l.document_id AND d.company_id = $2 WHERE l.document_id = $1) AS in_qty,
                (SELECT COALESCE(SUM(l.weight),0) FROM stock_conversion_in_lines l JOIN stock_conversion_documents d ON d.id = l.document_id AND d.company_id = $2 WHERE l.document_id = $1) AS in_weight`,
        [id, user.companyId],
      );
      return { ...doc.rows[0], outLines: outLines.rows, inLines: inLines.rows, totals: totals.rows[0] };
    });
  }

  async updateStockConversion(user: AuthedUser, id: string, dto: any) {
    requireRight(user, 'stock_conversion.create');
    vDocDate(dto.docDate);
    return this.db.withTenant(user.companyId, async (client) => {
      const doc = await this.loadDraft(client, user.companyId, 'stock_conversion_documents', 'SCR', id);
      const { outLines, inLines } = this.normalizeScLines(dto);
      await this.assertProducts(client, user.companyId, [...outLines, ...inLines].map((l) => l.productId));
      await client.query(
        `UPDATE stock_conversion_documents SET doc_date = $2, target_product_id = $3, qty_up = $4,
                weight_in = $5, narration = $6 WHERE id = $1 AND company_id = $7`,
        [id, dto.docDate, dto.targetProductId ?? null, dto.qtyUp ?? '0', dto.weightIn ?? '0', dto.narration ?? null, user.companyId],
      );
      await client.query('DELETE FROM stock_conversion_lines WHERE document_id = $1 AND EXISTS (SELECT 1 FROM stock_conversion_documents d WHERE d.id = document_id AND d.company_id = $2)', [id, user.companyId]);
      await client.query('DELETE FROM stock_conversion_in_lines WHERE document_id = $1 AND EXISTS (SELECT 1 FROM stock_conversion_documents d WHERE d.id = document_id AND d.company_id = $2)', [id, user.companyId]);
      await this.insertScLines(client, id, outLines, inLines);
      await this.audit.log(client, {
        companyId: user.companyId, employeeId: user.employeeId, sessionId: user.sessionId, deviceId: user.deviceId,
        entityTable: 'stock_conversion_documents', branchId: doc.branch_id, entityId: id, action: 'update',
        newValue: `${outLines.length} out lines, ${inLines.length} in lines`,
      });
      return { id, status: 'draft', outLines: outLines.length, inLines: inLines.length };
    });
  }

  deleteStockConversion(user: AuthedUser, id: string, reason: string) {
    return this.deleteDoc(user, 'stock_conversion_documents', 'SCR', 'stock_conversion.create', id, reason);
  }
  restoreStockConversion(user: AuthedUser, id: string) {
    return this.restoreDoc(user, 'stock_conversion_documents', 'stock_conversion.create', id);
  }
}
