import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { AuditService } from '../audit/audit.service';
import { NumberingService } from '../numbering/numbering.service';
import { PostingService } from '../posting/posting.service';
import { issuePure, jobLoss, sumStrings } from '../posting/melting.formula';
import { dNeg, GOLD_SCALE, MONEY_SCALE } from '../posting/dec';
import { appendGoldRateAuditNote, BranchGoldRateResolution, resolveBranchGoldRate } from '../common/branch-gold-rate';
import { AuthedUser } from '../auth/auth.types';
import { requireRight } from '../auth/rights';
import { branchScopeForList, resolveAccountBranch } from '../auth/branch-resolution';
import { assertCounterSessionLive, assertReferencesLive, lineReferences, ref, refs } from '../posting/deleted-reference.guard';
import { mayUseAnyCounter } from '../counters/counter-binding';
import { vDec, vDocDate, vNonNeg, vPositive, vPurity96 } from '../common/validate';

/**
 * Melting & Refining (spec section 9.6) + Return (section 5A). The workshop
 * pattern applied to a refiner party: issuing material puts its pure content
 * on the refiner's gold balance; receipts (parts, over time) bring pure gold
 * into stock and reduce the balance by what came back plus charges taken in
 * gold; cash charges are owed to the refiner. Loss = issued pure - returned -
 * gold charges; closing a job with a remaining loss needs an authorised
 * decision (waive / leave as gold owed / charge in cash) — never automatic.
 */
@Injectable()
export class MeltingService {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
    private readonly numbering: NumberingService,
    private readonly posting: PostingService,
  ) {}

  private ctx(user: AuthedUser) {
    return {
      companyId: user.companyId, employeeId: user.employeeId, sessionId: user.sessionId,
      deviceId: user.deviceId, entityTable: 'melting_documents',
    };
  }

  // ---- Tenant isolation ----
  // RLS is ENABLEd but not FORCEd and the app connects as table owner, so
  // RLS never scopes anything: every query below carries an explicit
  // company_id predicate, and every caller-supplied FK (branch / party /
  // product) is proven to belong to the caller's company before it is
  // stored, numbered against, or posted to. A foreign id is
  // indistinguishable from a missing one.

  private async assertBranchOwned(client: any, user: AuthedUser, branchId: string | null | undefined) {
    await assertReferencesLive(client, user.companyId, [ref('branch', branchId)]);
    const res = await client.query(
      'SELECT code FROM branches WHERE id::text = $1 AND company_id = $2 AND deleted_at IS NULL',
      [branchId ?? null, user.companyId]);
    if (!res.rows[0]) throw new BadRequestException('Branch not found');
    return res.rows[0].code as string;
  }

  private async assertPartyOwned(client: any, user: AuthedUser, partyId: string) {
    await assertReferencesLive(client, user.companyId, [ref('party', partyId)]);
    const res = await client.query(
      'SELECT id FROM parties WHERE id::text = $1 AND company_id = $2 AND deleted_at IS NULL',
      [partyId ?? null, user.companyId]);
    if (!res.rows[0]) throw new BadRequestException('Party not found');
  }

  private async assertProductsOwned(client: any, user: AuthedUser, productIds: (string | null | undefined)[]) {
    await assertReferencesLive(client, user.companyId, refs('product', productIds));
    const ids = [...new Set(productIds.filter(Boolean) as string[])];
    if (ids.length === 0) return;
    const res = await client.query(
      'SELECT id FROM products WHERE company_id = $1 AND deleted_at IS NULL AND id::text = ANY($2::text[])',
      [user.companyId, ids]);
    if (res.rows.length !== ids.length) throw new BadRequestException('Product not found');
  }

  /** By-id gate: load a job only if it belongs to the caller's company. */
  private async loadJob(client: any, user: AuthedUser, id: string, notFound = 'Job not found') {
    const res = await client.query(
      'SELECT * FROM melting_documents WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL FOR UPDATE',
      [id, user.companyId]);
    if (!res.rows[0]) throw new NotFoundException(notFound);
    return res.rows[0];
  }

  private async issueLines(client: any, user: AuthedUser, docId: string) {
    const res = await client.query(
      `SELECT l.* FROM melting_issue_lines l
        WHERE l.document_id = $1
          AND EXISTS (SELECT 1 FROM melting_documents d WHERE d.id = l.document_id AND d.company_id = $2)
        ORDER BY l.id`, [docId, user.companyId]);
    return res.rows;
  }

  /** Create-time issue-line computation, shared by create and draft edit
   *  (DC.2): pure content per line by the melting formula, plus job totals. */
  private computeIssueLines(rawLines: any[]) {
    if (!rawLines || rawLines.length === 0) throw new BadRequestException('A melting job needs at least one issue line');
    // REQ-125: issue gross weight > 0, purity on the 96 scale.
    const computed = (rawLines as any[]).map((l) => {
      const grossWeight = vPositive(l.grossWeight, 'Gross weight');
      const purity = vPurity96(l.purity, 'Purity');
      return { ...l, grossWeight, purity, pureWeight: issuePure(grossWeight, purity) };
    });
    return {
      computed,
      totalGross: sumStrings(computed.map((l) => l.grossWeight), 3),
      totalPure: sumStrings(computed.map((l) => l.pureWeight), 4),
    };
  }

  private async insertIssueLines(client: any, docId: string, computed: any[]) {
    for (const l of computed) {
      await client.query(
        'INSERT INTO melting_issue_lines (document_id, product_id, qty, gross_weight, purity, pure_weight) VALUES ($1,$2,$3,$4,$5,$6)',
        [docId, l.productId, l.qty ?? '0', l.grossWeight, l.purity, l.pureWeight],
      );
    }
  }

  async create(user: AuthedUser, dto: any) {
    requireRight(user, 'melting_refining.create');
    vDocDate(dto.docDate, 'Date');
    return this.db.withTenant(user.companyId, async (client) => {
      const { computed, totalGross, totalPure } = this.computeIssueLines(dto.lines);
      // Single branch (owner, 16 Dec 2026): branch staff act on their
      // one branch — a different client-sent branchId is refused 403;
      // management accounts may name a same-company branch. Either way
      // it (and the party / every product) must belong to the company.
      const branchId = resolveAccountBranch(user, dto.branchId);
      await this.assertBranchOwned(client, user, branchId);
      await this.assertPartyOwned(client, user, dto.partyId);
      await this.assertProductsOwned(client, user, [dto.returnProductId, ...computed.map((l) => l.productId)]);
      const doc = await client.query(
        `INSERT INTO melting_documents (company_id, branch_id, party_id, return_product_id, doc_date,
                                        expected_return_date, charge_basis, narration, total_gross_weight,
                                        total_issued_pure, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
        [user.companyId, branchId, dto.partyId, dto.returnProductId ?? null, dto.docDate,
         dto.expectedReturnDate ?? null, dto.chargeBasis ?? null, dto.narration ?? null,
         totalGross, totalPure, user.employeeId],
      );
      const docId: string = doc.rows[0].id;
      await this.insertIssueLines(client, docId, computed);
      await this.audit.log(client, { ...this.ctx(user), branchId, entityId: docId, action: 'create' });
      return { id: docId, status: 'draft', totalIssuedPure: totalPure };
    });
  }

  async post(user: AuthedUser, id: string) {
    requireRight(user, 'melting_refining.post');
    return this.db.withTenant(user.companyId, async (client) => {
      const doc = await this.loadJob(client, user, id, 'Document not found');
      if (doc.status !== 'draft' || doc.is_return) throw new BadRequestException('Only a draft job can be issued');
      const lines = { rows: await this.issueLines(client, user, id) };
      await assertReferencesLive(client, user.companyId, [
        ref('branch', doc.branch_id), ref('party', doc.party_id), ref('product', doc.return_product_id),
        ...refs('product', lines.rows.map((l: any) => l.product_id)),
      ]);
      const branchCode = await this.assertBranchOwned(client, user, doc.branch_id);
      const numbers = await this.numbering.allocate(client, {
        companyId: user.companyId, branchId: doc.branch_id, branchCode,
        docType: 'ML', year: new Date(doc.doc_date).getFullYear(),
      });
      for (const l of lines.rows) {
        await this.posting.applyStockDelta(client, user.companyId, doc.branch_id, l.product_id,
          dNeg(l.qty, 2), dNeg(l.gross_weight, GOLD_SCALE), { employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user) });
      }
      // The refiner carries the material as a party gold balance (spec 9.6).
      await this.posting.applyPartyDelta(client, user.companyId, doc.party_id, doc.total_issued_pure, '0', { entityTable: 'melting_documents', entityId: id, documentNo: numbers.companyDocNo, docDate: doc.doc_date, branchId: doc.branch_id, employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user) });
      await client.query(
        "UPDATE melting_documents SET status = 'open', company_doc_no = $1, branch_serial_no = $2, posted_gold_delta = $3 WHERE id = $4 AND company_id = $5",
        [numbers.companyDocNo, numbers.branchSerialNo, doc.total_issued_pure, id, user.companyId]);
      await this.audit.log(client, {
        ...this.ctx(user), branchId: doc.branch_id, entityId: id, action: 'post',
        documentNo: numbers.companyDocNo, newValue: `issued pure ${doc.total_issued_pure} g to refiner`,
      });
      return { id, ...numbers, status: 'open' };
    });
  }

  private async receiptTotals(client: any, user: AuthedUser, jobId: string) {
    const res = await client.query(
      `SELECT COALESCE(SUM(pure_weight),0) AS returned_pure, COALESCE(SUM(charges_gold),0) AS charges_gold,
              COALESCE(SUM(charges_cash),0) AS charges_cash
         FROM melting_receipts WHERE job_id = $1 AND company_id = $2 AND deleted_at IS NULL`, [jobId, user.companyId]);
    return res.rows[0];
  }

  async addReceipt(user: AuthedUser, jobId: string, dto: any) {
    requireRight(user, 'melting_refining.receive');
    // REQ-125: receipt pure weight > 0; gold/cash charges >= 0.
    vDocDate(dto.receiptDate, 'Receipt date');
    dto.pureWeight = vPositive(dto.pureWeight, 'Pure weight');
    dto.chargesGold = vNonNeg(dto.chargesGold, 'Gold charges');
    dto.chargesCash = vNonNeg(dto.chargesCash, 'Cash charges');
    return this.db.withTenant(user.companyId, async (client) => {
      const doc = await this.loadJob(client, user, jobId);
      if (doc.status !== 'open' && doc.status !== 'partially_received') throw new BadRequestException('Receipts can only be added to an open job');
      const productId = dto.productId ?? doc.return_product_id;
      if (!productId) throw new BadRequestException('Say which pure-gold product the receipt enters stock as');
      await assertReferencesLive(client, user.companyId, [
        ref('branch', doc.branch_id), ref('party', doc.party_id), ref('product', productId),
      ]);
      await this.assertProductsOwned(client, user, [productId]);
      const branchCode = await this.assertBranchOwned(client, user, doc.branch_id);
      const numbers = await this.numbering.allocate(client, {
        companyId: user.companyId, branchId: doc.branch_id, branchCode,
        docType: 'ML', year: new Date(dto.receiptDate).getFullYear(),
      });
      const rec = await client.query(
        `INSERT INTO melting_receipts (company_id, job_id, product_id, company_doc_no, branch_serial_no,
                                       receipt_date, pure_weight, charges_gold, charges_cash, narration, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
        [user.companyId, jobId, productId, numbers.companyDocNo, numbers.branchSerialNo, dto.receiptDate,
         dto.pureWeight, dto.chargesGold ?? '0', dto.chargesCash ?? '0', dto.narration ?? null, user.employeeId],
      );
      // Pure gold enters branch stock; the refiner's balance falls by what
      // came back plus charges taken in gold; cash charges are owed to him.
      await this.posting.applyStockDelta(client, user.companyId, doc.branch_id, productId, '0', dto.pureWeight, { employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user) });
      const dGold = dNeg((Number(dto.pureWeight) + Number(dto.chargesGold ?? '0')).toFixed(4), 4);
      await this.posting.applyPartyDelta(client, user.companyId, doc.party_id, dGold,
        dNeg(dto.chargesCash ?? '0', MONEY_SCALE), { entityTable: 'melting_receipts', entityId: rec.rows[0].id, documentNo: numbers.companyDocNo, docDate: dto.receiptDate, branchId: doc.branch_id, employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user) });
      await client.query("UPDATE melting_documents SET status = 'partially_received' WHERE id = $1 AND company_id = $2", [jobId, user.companyId]);
      const totals = await this.receiptTotals(client, user, jobId);
      const loss = jobLoss(doc.total_issued_pure, totals.returned_pure, totals.charges_gold);
      await this.audit.log(client, {
        ...this.ctx(user), branchId: doc.branch_id, entityId: rec.rows[0].id, action: 'create',
        documentNo: numbers.companyDocNo, newValue: `receipt pure ${dto.pureWeight} g; job loss now ${loss} g`,
      });
      return { id: rec.rows[0].id, ...numbers, jobLoss: loss };
    });
  }

  async close(user: AuthedUser, id: string, dto: { decision?: string; goldRate?: string }) {
    requireRight(user, 'melting_refining.close');
    return this.db.withTenant(user.companyId, async (client) => {
      const doc = await this.loadJob(client, user, id);
      if (doc.status !== 'open' && doc.status !== 'partially_received') throw new BadRequestException('Only an open job can be closed');
      const totals = await this.receiptTotals(client, user, id);
      const loss = jobLoss(doc.total_issued_pure, totals.returned_pure, totals.charges_gold);
      let decision = dto.decision ?? 'waive';
      let rateRes: BranchGoldRateResolution | null = null;
      if (Number(loss) <= 0) {
        decision = 'waive'; // nothing outstanding to decide
      } else {
        if (!['waive', 'leave_owed', 'charge_cash'].includes(decision)) {
          throw new BadRequestException('Closing with a loss needs a decision: waive, leave_owed or charge_cash');
        }
        if (decision === 'waive') {
          await this.posting.applyPartyDelta(client, user.companyId, doc.party_id, dNeg(loss, GOLD_SCALE), '0', { entityTable: 'melting_documents', entityId: id, documentNo: doc.company_doc_no, docDate: new Date().toISOString().slice(0, 10), branchId: doc.branch_id, employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user) });
        } else if (decision === 'charge_cash') {
          // REQ-125: the rate prices the loss, so it must be > 0. A
          // provided rate is checked here; an omitted/blank one defaults
          // to the branch gold rate (required-positive), and a differing
          // entered rate is an audited override.
          if (dto.goldRate !== undefined && dto.goldRate !== null && String(dto.goldRate).trim() !== '') {
            vDec(dto.goldRate, 'Gold rate', { required: true, min: '0', minExclusive: true });
          }
          rateRes = await resolveBranchGoldRate(client, { companyId: user.companyId, branchId: doc.branch_id, provided: dto.goldRate, requiredPositive: true });
          const amount = (Number(loss) * Number(rateRes.rate)).toFixed(2);
          await this.posting.applyPartyDelta(client, user.companyId, doc.party_id, dNeg(loss, GOLD_SCALE), amount, { entityTable: 'melting_documents', entityId: id, documentNo: doc.company_doc_no, docDate: new Date().toISOString().slice(0, 10), branchId: doc.branch_id, employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user) });
        }
        // leave_owed: the balance keeps carrying the loss as gold owed.
      }
      await client.query(
        `UPDATE melting_documents SET status = 'closed', close_decision = $1, close_gold_rate = $2,
                close_loss = $3, closed_by = $4, closed_at = now() WHERE id = $5 AND company_id = $6`,
        [decision, rateRes ? rateRes.rate : dto.goldRate ?? null, loss, user.employeeId, id, user.companyId]);
      await this.audit.log(client, {
        ...this.ctx(user), branchId: doc.branch_id, entityId: id, action: 'post',
        documentNo: doc.company_doc_no, newValue: appendGoldRateAuditNote(`closed; loss ${loss} g; decision ${decision}`, rateRes),
      });
      return { id, status: 'closed', loss, decision };
    });
  }

  async returnDocument(user: AuthedUser, originalId: string, dto: { docDate: string; narration?: string }) {
    requireRight(user, 'melting_refining.return');
    vDocDate(dto.docDate, 'Date');
    return this.db.withTenant(user.companyId, async (client) => {
      const orig = await this.loadJob(client, user, originalId, 'Original document not found');
      if (orig.is_return || orig.status === 'draft' || orig.status === 'closed') {
        throw new BadRequestException('Only an open job can be returned');
      }
      const receipts = await client.query('SELECT COUNT(*) AS n FROM melting_receipts WHERE job_id = $1 AND company_id = $2 AND deleted_at IS NULL', [originalId, user.companyId]);
      if (Number(receipts.rows[0].n) > 0) {
        throw new BadRequestException('This job already has receipts — it can no longer be inverted exactly; close it with a loss decision instead');
      }
      const existing = await client.query(
        "SELECT id FROM melting_documents WHERE original_document_id = $1 AND company_id = $2 AND is_return = true", [originalId, user.companyId]);
      if (existing.rows[0]) throw new BadRequestException('This job has already been returned');
      const lines = { rows: await this.issueLines(client, user, originalId) };
      await assertReferencesLive(client, user.companyId, [
        ref('branch', orig.branch_id), ref('party', orig.party_id), ref('product', orig.return_product_id),
        ...refs('product', lines.rows.map((l: any) => l.product_id)),
      ]);
      const branchCode = await this.assertBranchOwned(client, user, orig.branch_id);
      const numbers = await this.numbering.allocate(client, {
        companyId: user.companyId, branchId: orig.branch_id, branchCode,
        docType: 'MLR', year: new Date(dto.docDate).getFullYear(),
      });
      const ret = await client.query(
        `INSERT INTO melting_documents (company_id, branch_id, party_id, return_product_id, doc_date, status,
                                        charge_basis, narration, total_gross_weight, total_issued_pure,
                                        posted_gold_delta, is_return, original_document_id, company_doc_no,
                                        branch_serial_no, created_by)
         VALUES ($1,$2,$3,$4,$5,'closed',$6,$7,$8,$9,$10,true,$11,$12,$13,$14) RETURNING id`,
        [user.companyId, orig.branch_id, orig.party_id, orig.return_product_id, dto.docDate, orig.charge_basis,
         dto.narration ?? `Return of ${orig.company_doc_no}`, orig.total_gross_weight, orig.total_issued_pure,
         dNeg(orig.posted_gold_delta, GOLD_SCALE), originalId, numbers.companyDocNo, numbers.branchSerialNo,
         user.employeeId],
      );
      const returnId: string = ret.rows[0].id;
      for (const l of lines.rows) {
        await client.query(
          'INSERT INTO melting_issue_lines (document_id, product_id, qty, gross_weight, purity, pure_weight) VALUES ($1,$2,$3,$4,$5,$6)',
          [returnId, l.product_id, l.qty, l.gross_weight, l.purity, l.pure_weight]);
        await this.posting.applyStockDelta(client, user.companyId, orig.branch_id, l.product_id, l.qty, l.gross_weight, { employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user), originalCounter: true, preferEmployeeCounter: false });
      }
      await this.posting.applyPartyDelta(client, user.companyId, orig.party_id, dNeg(orig.posted_gold_delta, GOLD_SCALE), '0', { entityTable: 'melting_documents', entityId: returnId, documentNo: numbers.companyDocNo, docDate: dto.docDate, branchId: orig.branch_id, employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user), originalCounter: true, preferEmployeeCounter: false });
      await client.query("UPDATE melting_documents SET status = 'closed', close_decision = 'returned' WHERE id = $1 AND company_id = $2", [originalId, user.companyId]);
      await this.audit.log(client, {
        ...this.ctx(user), branchId: orig.branch_id, entityId: returnId, action: 'return',
        documentNo: numbers.companyDocNo, newValue: `returns ${orig.company_doc_no}`,
      });
      return { id: returnId, ...numbers };
    });
  }

  async list(user: AuthedUser, filter: { branchId?: string; status?: string; deleted?: boolean } = {}) {
    // Branch staff see only their single branch; a different named
    // branch is refused. Management keeps the filter as sent.
    const branchId = branchScopeForList(user, filter.branchId);
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT d.*, p.name AS refiner_name,
                (SELECT COALESCE(SUM(pure_weight),0) FROM melting_receipts r WHERE r.job_id = d.id AND r.company_id = d.company_id AND r.deleted_at IS NULL) AS returned_pure,
                (SELECT COALESCE(SUM(charges_gold),0) FROM melting_receipts r WHERE r.job_id = d.id AND r.company_id = d.company_id AND r.deleted_at IS NULL) AS charges_gold_total
           FROM melting_documents d JOIN parties p ON p.id = d.party_id AND p.company_id = d.company_id
          WHERE d.company_id = $4
            AND ($3::boolean AND d.deleted_at IS NOT NULL OR NOT $3::boolean AND d.deleted_at IS NULL)
            AND ($1::uuid IS NULL OR d.branch_id = $1) AND ($2::text IS NULL OR d.status = $2)
          ORDER BY d.created_at DESC LIMIT 10000`,
        [branchId, filter.status ?? null, !!filter.deleted, user.companyId]);
      return res.rows.map((r: any) => ({
        ...r,
        current_loss: r.status === 'closed' && r.close_loss !== null
          ? r.close_loss
          : jobLoss(r.total_issued_pure, r.returned_pure, r.charges_gold_total),
      }));
    });
  }

  // ---- DC.2: view-one with lines + receipts, draft edit, draft delete/restore ----
  // An issued (open/closed) job is never edited or deleted: the paired
  // Return (MLR) is the correction path (spec 5A).

  async get(user: AuthedUser, id: string) {
    return this.db.withTenant(user.companyId, async (client) => {
      const doc = await client.query(
        `SELECT d.*, p.name AS refiner_name, rp.name AS return_product_name
           FROM melting_documents d
           JOIN parties p ON p.id = d.party_id AND p.company_id = d.company_id
           LEFT JOIN products rp ON rp.id = d.return_product_id AND rp.company_id = d.company_id
          WHERE d.id = $1 AND d.company_id = $2 AND d.deleted_at IS NULL`, [id, user.companyId]);
      if (!doc.rows[0]) throw new NotFoundException('Document not found');
      const lines = await client.query(
        `SELECT l.*, pr.name AS product_name, pr.sku AS product_sku
           FROM melting_issue_lines l JOIN products pr ON pr.id = l.product_id AND pr.company_id = $2
          WHERE l.document_id = $1
            AND EXISTS (SELECT 1 FROM melting_documents d WHERE d.id = l.document_id AND d.company_id = $2)
          ORDER BY l.id`, [id, user.companyId]);
      const receipts = await client.query(
        `SELECT r.*, pr.name AS product_name FROM melting_receipts r
           JOIN products pr ON pr.id = r.product_id AND pr.company_id = r.company_id
          WHERE r.job_id = $1 AND r.company_id = $2 AND r.deleted_at IS NULL ORDER BY r.receipt_date, r.id`, [id, user.companyId]);
      const totals = await this.receiptTotals(client, user, id);
      const currentLoss = doc.rows[0].status === 'closed' && doc.rows[0].close_loss !== null
        ? doc.rows[0].close_loss
        : jobLoss(doc.rows[0].total_issued_pure, totals.returned_pure, totals.charges_gold);
      return { ...doc.rows[0], lines: lines.rows, receipts: receipts.rows, receipt_totals: totals, current_loss: currentLoss };
    });
  }

  private async loadDraft(client: any, user: AuthedUser, id: string) {
    const doc = await client.query('SELECT * FROM melting_documents WHERE id = $1 AND company_id = $2 FOR UPDATE', [id, user.companyId]);
    if (!doc.rows[0] || doc.rows[0].deleted_at) throw new NotFoundException('Document not found');
    if (doc.rows[0].status !== 'draft') {
      throw new BadRequestException('Only a draft can be changed — an issued melting job is corrected with its paired Return (MLR)');
    }
    if (doc.rows[0].is_return) throw new BadRequestException('Return documents cannot be edited');
    return doc.rows[0];
  }

  async update(user: AuthedUser, id: string, dto: any) {
    requireRight(user, 'melting_refining.create');
    vDocDate(dto.docDate, 'Date');
    return this.db.withTenant(user.companyId, async (client) => {
      const doc = await this.loadDraft(client, user, id);
      const { computed, totalGross, totalPure } = this.computeIssueLines(dto.lines);
      await this.assertPartyOwned(client, user, dto.partyId);
      await this.assertProductsOwned(client, user, [dto.returnProductId, ...computed.map((l) => l.productId)]);
      await client.query(
        `UPDATE melting_documents
            SET party_id = $1, return_product_id = $2, doc_date = $3, expected_return_date = $4,
                charge_basis = $5, narration = $6, total_gross_weight = $7, total_issued_pure = $8
          WHERE id = $9 AND company_id = $10`,
        [dto.partyId, dto.returnProductId ?? null, dto.docDate, dto.expectedReturnDate ?? null,
         dto.chargeBasis ?? null, dto.narration ?? null, totalGross, totalPure, id, user.companyId]);
      await client.query(
        `DELETE FROM melting_issue_lines WHERE document_id = $1
          AND EXISTS (SELECT 1 FROM melting_documents d WHERE d.id = document_id AND d.company_id = $2)`,
        [id, user.companyId]);
      await this.insertIssueLines(client, id, computed);
      await this.audit.log(client, {
        ...this.ctx(user), branchId: doc.branch_id, entityId: id, action: 'update',
        newValue: `draft edited: ${computed.length} issue lines, issued pure ${totalPure} g`,
      });
      return { id, status: 'draft', totalIssuedPure: totalPure };
    });
  }

  async delete(user: AuthedUser, id: string, reason: string) {
    requireRight(user, 'melting_refining.create');
    if (!reason?.trim()) throw new BadRequestException('A reason is required to delete a document');
    return this.db.withTenant(user.companyId, async (client) => {
      const doc = await this.loadDraft(client, user, id);
      await client.query(
        'UPDATE melting_documents SET deleted_at = now(), deleted_by = $2, delete_reason = $3 WHERE id = $1 AND company_id = $4',
        [id, user.employeeId, reason, user.companyId]);
      await this.audit.log(client, {
        ...this.ctx(user), branchId: doc.branch_id, entityId: id, action: 'delete', newValue: reason,
      });
      return { id, deleted: true };
    });
  }

  async restore(user: AuthedUser, id: string) {
    requireRight(user, 'melting_refining.create');
    return this.db.withTenant(user.companyId, async (client) => {
      const doc = await client.query('SELECT * FROM melting_documents WHERE id = $1 AND company_id = $2 FOR UPDATE', [id, user.companyId]);
      if (!doc.rows[0] || !doc.rows[0].deleted_at) throw new NotFoundException('Deleted document not found');
      await assertReferencesLive(client, user.companyId, [
        ...[ref('branch', doc.rows[0].branch_id), ref('party', doc.rows[0].party_id), ref('product', doc.rows[0].return_product_id)],
        ...(await lineReferences(client, 'melting_issue_lines', id, 'product', 'product_id')),
      ]);
      await client.query(
        'UPDATE melting_documents SET deleted_at = NULL, deleted_by = NULL, delete_reason = NULL WHERE id = $1 AND company_id = $2 AND deleted_at IS NOT NULL',
        [id, user.companyId]);
      await this.audit.log(client, {
        ...this.ctx(user), branchId: doc.rows[0].branch_id, entityId: id, action: 'restore',
      });
      return { id, restored: true };
    });
  }
}
