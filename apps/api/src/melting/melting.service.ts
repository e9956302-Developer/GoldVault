import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { AuditService } from '../audit/audit.service';
import { NumberingService } from '../numbering/numbering.service';
import { PostingService } from '../posting/posting.service';
import { issuePure, jobLoss, sumStrings } from '../posting/melting.formula';
import { dNeg, GOLD_SCALE, MONEY_SCALE } from '../posting/dec';
import { AuthedUser } from '../auth/auth.types';
import { requireRight } from '../auth/rights';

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

  async create(user: AuthedUser, dto: any) {
    requireRight(user, 'melting_refining.create');
    if (!dto.lines || dto.lines.length === 0) throw new BadRequestException('A melting job needs at least one issue line');
    return this.db.withTenant(user.companyId, async (client) => {
      const computed = (dto.lines as any[]).map((l) => ({ ...l, pureWeight: issuePure(l.grossWeight, l.purity) }));
      const totalGross = sumStrings(computed.map((l) => l.grossWeight), 3);
      const totalPure = sumStrings(computed.map((l) => l.pureWeight), 4);
      const doc = await client.query(
        `INSERT INTO melting_documents (company_id, branch_id, party_id, return_product_id, doc_date,
                                        expected_return_date, charge_basis, narration, total_gross_weight,
                                        total_issued_pure, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
        [user.companyId, dto.branchId, dto.partyId, dto.returnProductId ?? null, dto.docDate,
         dto.expectedReturnDate ?? null, dto.chargeBasis ?? null, dto.narration ?? null,
         totalGross, totalPure, user.employeeId],
      );
      const docId: string = doc.rows[0].id;
      for (const l of computed) {
        await client.query(
          'INSERT INTO melting_issue_lines (document_id, product_id, qty, gross_weight, purity, pure_weight) VALUES ($1,$2,$3,$4,$5,$6)',
          [docId, l.productId, l.qty ?? '0', l.grossWeight, l.purity, l.pureWeight],
        );
      }
      await this.audit.log(client, { ...this.ctx(user), branchId: dto.branchId, entityId: docId, action: 'create' });
      return { id: docId, status: 'draft', totalIssuedPure: totalPure };
    });
  }

  async post(user: AuthedUser, id: string) {
    requireRight(user, 'melting_refining.post');
    return this.db.withTenant(user.companyId, async (client) => {
      const docRes = await client.query('SELECT * FROM melting_documents WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [id]);
      const doc = docRes.rows[0];
      if (!doc) throw new NotFoundException('Document not found');
      if (doc.status !== 'draft' || doc.is_return) throw new BadRequestException('Only a draft job can be issued');
      const lines = await client.query('SELECT * FROM melting_issue_lines WHERE document_id = $1 ORDER BY id', [id]);
      const branch = await client.query('SELECT code FROM branches WHERE id = $1', [doc.branch_id]);
      const numbers = await this.numbering.allocate(client, {
        companyId: user.companyId, branchId: doc.branch_id, branchCode: branch.rows[0].code,
        docType: 'ML', year: new Date(doc.doc_date).getFullYear(),
      });
      for (const l of lines.rows) {
        await this.posting.applyStockDelta(client, user.companyId, doc.branch_id, l.product_id,
          dNeg(l.qty, 2), dNeg(l.gross_weight, GOLD_SCALE));
      }
      // The refiner carries the material as a party gold balance (spec 9.6).
      await this.posting.applyPartyDelta(client, user.companyId, doc.party_id, doc.total_issued_pure, '0', { entityTable: 'melting_documents', entityId: id, documentNo: numbers.companyDocNo, docDate: doc.doc_date });
      await client.query(
        "UPDATE melting_documents SET status = 'open', company_doc_no = $1, branch_serial_no = $2, posted_gold_delta = $3 WHERE id = $4",
        [numbers.companyDocNo, numbers.branchSerialNo, doc.total_issued_pure, id]);
      await this.audit.log(client, {
        ...this.ctx(user), branchId: doc.branch_id, entityId: id, action: 'post',
        documentNo: numbers.companyDocNo, newValue: `issued pure ${doc.total_issued_pure} g to refiner`,
      });
      return { id, ...numbers, status: 'open' };
    });
  }

  private async receiptTotals(client: any, jobId: string) {
    const res = await client.query(
      `SELECT COALESCE(SUM(pure_weight),0) AS returned_pure, COALESCE(SUM(charges_gold),0) AS charges_gold,
              COALESCE(SUM(charges_cash),0) AS charges_cash
         FROM melting_receipts WHERE job_id = $1 AND deleted_at IS NULL`, [jobId]);
    return res.rows[0];
  }

  async addReceipt(user: AuthedUser, jobId: string, dto: any) {
    requireRight(user, 'melting_refining.receive');
    return this.db.withTenant(user.companyId, async (client) => {
      const docRes = await client.query('SELECT * FROM melting_documents WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [jobId]);
      const doc = docRes.rows[0];
      if (!doc) throw new NotFoundException('Job not found');
      if (doc.status !== 'open' && doc.status !== 'partially_received') throw new BadRequestException('Receipts can only be added to an open job');
      const productId = dto.productId ?? doc.return_product_id;
      if (!productId) throw new BadRequestException('Say which pure-gold product the receipt enters stock as');
      const branch = await client.query('SELECT code FROM branches WHERE id = $1', [doc.branch_id]);
      const numbers = await this.numbering.allocate(client, {
        companyId: user.companyId, branchId: doc.branch_id, branchCode: branch.rows[0].code,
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
      await this.posting.applyStockDelta(client, user.companyId, doc.branch_id, productId, '0', dto.pureWeight);
      const dGold = dNeg((Number(dto.pureWeight) + Number(dto.chargesGold ?? '0')).toFixed(4), 4);
      await this.posting.applyPartyDelta(client, user.companyId, doc.party_id, dGold,
        dNeg(dto.chargesCash ?? '0', MONEY_SCALE), { entityTable: 'melting_receipts', entityId: rec.rows[0].id, documentNo: numbers.companyDocNo, docDate: dto.receiptDate });
      await client.query("UPDATE melting_documents SET status = 'partially_received' WHERE id = $1", [jobId]);
      const totals = await this.receiptTotals(client, jobId);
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
      const docRes = await client.query('SELECT * FROM melting_documents WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [id]);
      const doc = docRes.rows[0];
      if (!doc) throw new NotFoundException('Job not found');
      if (doc.status !== 'open' && doc.status !== 'partially_received') throw new BadRequestException('Only an open job can be closed');
      const totals = await this.receiptTotals(client, id);
      const loss = jobLoss(doc.total_issued_pure, totals.returned_pure, totals.charges_gold);
      let decision = dto.decision ?? 'waive';
      if (Number(loss) <= 0) {
        decision = 'waive'; // nothing outstanding to decide
      } else {
        if (!['waive', 'leave_owed', 'charge_cash'].includes(decision)) {
          throw new BadRequestException('Closing with a loss needs a decision: waive, leave_owed or charge_cash');
        }
        if (decision === 'waive') {
          await this.posting.applyPartyDelta(client, user.companyId, doc.party_id, dNeg(loss, GOLD_SCALE), '0', { entityTable: 'melting_documents', entityId: id, documentNo: doc.company_doc_no, docDate: new Date().toISOString().slice(0, 10) });
        } else if (decision === 'charge_cash') {
          if (!dto.goldRate) throw new BadRequestException('A gold rate is needed to charge the loss in cash');
          const amount = (Number(loss) * Number(dto.goldRate)).toFixed(2);
          await this.posting.applyPartyDelta(client, user.companyId, doc.party_id, dNeg(loss, GOLD_SCALE), amount, { entityTable: 'melting_documents', entityId: id, documentNo: doc.company_doc_no, docDate: new Date().toISOString().slice(0, 10) });
        }
        // leave_owed: the balance keeps carrying the loss as gold owed.
      }
      await client.query(
        `UPDATE melting_documents SET status = 'closed', close_decision = $1, close_gold_rate = $2,
                close_loss = $3, closed_by = $4, closed_at = now() WHERE id = $5`,
        [decision, dto.goldRate ?? null, loss, user.employeeId, id]);
      await this.audit.log(client, {
        ...this.ctx(user), branchId: doc.branch_id, entityId: id, action: 'post',
        documentNo: doc.company_doc_no, newValue: `closed; loss ${loss} g; decision ${decision}`,
      });
      return { id, status: 'closed', loss, decision };
    });
  }

  async returnDocument(user: AuthedUser, originalId: string, dto: { docDate: string; narration?: string }) {
    requireRight(user, 'melting_refining.return');
    return this.db.withTenant(user.companyId, async (client) => {
      const origRes = await client.query('SELECT * FROM melting_documents WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [originalId]);
      const orig = origRes.rows[0];
      if (!orig) throw new NotFoundException('Original document not found');
      if (orig.is_return || orig.status === 'draft' || orig.status === 'closed') {
        throw new BadRequestException('Only an open job can be returned');
      }
      const receipts = await client.query('SELECT COUNT(*) AS n FROM melting_receipts WHERE job_id = $1 AND deleted_at IS NULL', [originalId]);
      if (Number(receipts.rows[0].n) > 0) {
        throw new BadRequestException('This job already has receipts — it can no longer be inverted exactly; close it with a loss decision instead');
      }
      const existing = await client.query(
        "SELECT id FROM melting_documents WHERE original_document_id = $1 AND is_return = true", [originalId]);
      if (existing.rows[0]) throw new BadRequestException('This job has already been returned');
      const lines = await client.query('SELECT * FROM melting_issue_lines WHERE document_id = $1 ORDER BY id', [originalId]);
      const branch = await client.query('SELECT code FROM branches WHERE id = $1', [orig.branch_id]);
      const numbers = await this.numbering.allocate(client, {
        companyId: user.companyId, branchId: orig.branch_id, branchCode: branch.rows[0].code,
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
        await this.posting.applyStockDelta(client, user.companyId, orig.branch_id, l.product_id, l.qty, l.gross_weight);
      }
      await this.posting.applyPartyDelta(client, user.companyId, orig.party_id, dNeg(orig.posted_gold_delta, GOLD_SCALE), '0', { entityTable: 'melting_documents', entityId: returnId, documentNo: numbers.companyDocNo, docDate: dto.docDate });
      await client.query("UPDATE melting_documents SET status = 'closed', close_decision = 'returned' WHERE id = $1", [originalId]);
      await this.audit.log(client, {
        ...this.ctx(user), branchId: orig.branch_id, entityId: returnId, action: 'return',
        documentNo: numbers.companyDocNo, newValue: `returns ${orig.company_doc_no}`,
      });
      return { id: returnId, ...numbers };
    });
  }

  async list(user: AuthedUser) {
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT d.*, p.name AS refiner_name,
                (SELECT COALESCE(SUM(pure_weight),0) FROM melting_receipts r WHERE r.job_id = d.id AND r.deleted_at IS NULL) AS returned_pure,
                (SELECT COALESCE(SUM(charges_gold),0) FROM melting_receipts r WHERE r.job_id = d.id AND r.deleted_at IS NULL) AS charges_gold_total
           FROM melting_documents d JOIN parties p ON p.id = d.party_id
          WHERE d.deleted_at IS NULL ORDER BY d.created_at DESC LIMIT 100`);
      return res.rows.map((r: any) => ({
        ...r,
        current_loss: r.status === 'closed' && r.close_loss !== null
          ? r.close_loss
          : jobLoss(r.total_issued_pure, r.returned_pure, r.charges_gold_total),
      }));
    });
  }
}
