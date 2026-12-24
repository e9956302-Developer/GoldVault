import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { AuditService } from '../audit/audit.service';
import { NumberingService } from '../numbering/numbering.service';
import { PostingService } from '../posting/posting.service';
import { repairDeltas } from '../posting/repair.formula';
import { dNeg, MONEY_SCALE } from '../posting/dec';
import { AuthedUser } from '../auth/auth.types';
import { requireRight } from '../auth/rights';
import { resolveAccountBranch } from '../auth/branch-resolution';
import { assertCounterSessionLive, assertReferencesLive, ref, refs } from '../posting/deleted-reference.guard';
import { assertOwnCounterSession, mayUseAnyCounter } from '../counters/counter-binding';
import { vDocDate, vNonNeg } from '../common/validate';
import { NotificationsService, NotificationRow } from '../notifications/notifications.service';

/**
 * Repair Jobs (spec section 9.7) + Return (section 5A). A customer's own item
 * taken in for repair: the job number is allocated at intake because it is
 * the claim reference on the printed slip. Lifecycle: received -> in_workshop
 * -> ready -> delivered. Delivery posts the unpaid part of the final charges
 * to the customer's cash balance and the paid part to the counter. A Return
 * cancels the job, inverts anything posted, and records the item going back
 * to the customer (a cancelled delivery) so it never shows as still in shop.
 */
@Injectable()
export class RepairsService {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
    private readonly numbering: NumberingService,
    private readonly posting: PostingService,
    private readonly notifications: NotificationsService,
  ) {}

  private ctx(user: AuthedUser) {
    return {
      companyId: user.companyId, employeeId: user.employeeId, sessionId: user.sessionId,
      deviceId: user.deviceId, entityTable: 'repair_documents',
    };
  }

  // ---- Tenant isolation ----
  // RLS is ENABLEd but not FORCEd and the app connects as table owner, so
  // RLS never scopes anything: every query below carries an explicit
  // company_id predicate, and every caller-supplied FK (branch / party /
  // counter session / workshop job) is proven to belong to the caller's
  // company before it is stored, numbered against, or posted to. A foreign
  // id is indistinguishable from a missing one.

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

  private async assertCounterSessionOwned(client: any, user: AuthedUser, sessionId?: string | null) {
    await assertCounterSessionLive(client, user.companyId, sessionId);
    await assertOwnCounterSession(client, user, sessionId);
    if (!sessionId) return;
    const res = await client.query(
      'SELECT id FROM counter_sessions WHERE id::text = $1 AND company_id = $2',
      [sessionId, user.companyId]);
    if (!res.rows[0]) throw new BadRequestException('Counter session not found');
  }

  private async assertWorkshopJobOwned(client: any, user: AuthedUser, workshopJobId?: string | null) {
    if (!workshopJobId) return;
    const res = await client.query(
      'SELECT id FROM workshop_documents WHERE id::text = $1 AND company_id = $2 AND deleted_at IS NULL',
      [workshopJobId, user.companyId]);
    if (!res.rows[0]) throw new BadRequestException('Workshop job not found');
  }

  /** By-id gate: load a job only if it belongs to the caller's company. */
  private async loadJob(client: any, user: AuthedUser, id: string, notFound = 'Job not found') {
    const res = await client.query(
      'SELECT * FROM repair_documents WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL FOR UPDATE',
      [id, user.companyId]);
    if (!res.rows[0]) throw new NotFoundException(notFound);
    return res.rows[0];
  }

  async create(user: AuthedUser, dto: any) {
    requireRight(user, 'repair_jobs.create');
    // REQ-125 intake rules: weights/charges >= 0. promisedDate is NOT run
    // through vDocDate — it is a promise, in the future by nature.
    vDocDate(dto.docDate, 'Date');
    dto.grossWeightIntake = vNonNeg(dto.grossWeightIntake, 'Intake weight');
    dto.estimatedCharges = vNonNeg(dto.estimatedCharges, 'Estimated charges');
    return this.db.withTenant(user.companyId, async (client) => {
      // Single branch (owner, 16 Dec 2026): branch staff act on their
      // one branch — a different client-sent branchId is refused 403;
      // management accounts may name a same-company branch. Either way
      // it (and the party) must belong to the caller's company —
      // checked before a document number is allocated against it.
      const branchId = resolveAccountBranch(user, dto.branchId);
      const branchCode = await this.assertBranchOwned(client, user, branchId);
      await this.assertPartyOwned(client, user, dto.partyId);
      const numbers = await this.numbering.allocate(client, {
        companyId: user.companyId, branchId, branchCode,
        docType: 'RP', year: new Date(dto.docDate).getFullYear(),
      });
      const doc = await client.query(
        `INSERT INTO repair_documents (company_id, branch_id, party_id, company_doc_no, branch_serial_no, doc_date,
                                       item_description, intake_photo_ref, gross_weight_intake, problem,
                                       estimated_charges, promised_date, narration, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
        [user.companyId, branchId, dto.partyId, numbers.companyDocNo, numbers.branchSerialNo, dto.docDate,
         dto.itemDescription, dto.intakePhotoRef ?? null, dto.grossWeightIntake ?? '0', dto.problem ?? null,
         dto.estimatedCharges ?? '0', dto.promisedDate ?? null, dto.narration ?? null, user.employeeId],
      );
      const docId: string = doc.rows[0].id;
      await this.audit.log(client, {
        ...this.ctx(user), branchId, entityId: docId, action: 'create',
        documentNo: numbers.companyDocNo, newValue: `repair intake: ${dto.itemDescription}`,
      });
      return { id: docId, ...numbers, status: 'received' };
    });
  }

  async setStatus(user: AuthedUser, id: string, dto: { status: string; workshopJobId?: string }) {
    requireRight(user, 'repair_jobs.status');
    const flow: Record<string, string[]> = {
      received: ['in_workshop'],
      in_workshop: ['ready', 'in_workshop'],
      ready: ['in_workshop'],
    };
    let noteRows: NotificationRow[] = [];
    const result = await this.db.withTenant(user.companyId, async (client) => {
      const doc = await this.loadJob(client, user, id);
      if (doc.is_return) throw new BadRequestException('Return documents have no lifecycle');
      if (!(flow[doc.status] ?? []).includes(dto.status)) {
        throw new BadRequestException(`A ${doc.status} job cannot move to ${dto.status}`);
      }
      await this.assertWorkshopJobOwned(client, user, dto.workshopJobId);
      await client.query(
        'UPDATE repair_documents SET status = $1, workshop_job_id = COALESCE($2, workshop_job_id) WHERE id = $3 AND company_id = $4',
        [dto.status, dto.workshopJobId ?? null, id, user.companyId]);
      await this.audit.log(client, {
        ...this.ctx(user), branchId: doc.branch_id, entityId: id, action: 'edit',
        documentNo: doc.company_doc_no, oldValue: doc.status, newValue: dto.status,
      });
      if (dto.status === 'ready') {
        noteRows = await this.notifications.notify(client, 'repair_ready', {
          title: 'Repair ready',
          body: `${doc.company_doc_no} · ${doc.item_description}`,
          linkPath: '/repairs',
          companyId: user.companyId,
          branchId: doc.branch_id,
          entityTable: 'repair_documents',
          entityId: id,
          excludeEmployeeId: user.employeeId,
        });
      }
      return { id, status: dto.status };
    });
    await this.notifications.emit(noteRows);
    return result;
  }

  async deliver(user: AuthedUser, id: string, dto: any) {
    requireRight(user, 'repair_jobs.deliver');
    // REQ-125 delivery rules: final charges, paid amount, delivery weight
    // all >= 0.
    dto.finalCharges = vNonNeg(dto.finalCharges, 'Final charges');
    dto.paidAmount = vNonNeg(dto.paidAmount, 'Paid amount');
    dto.deliveryWeight = vNonNeg(dto.deliveryWeight, 'Delivery weight');
    return this.db.withTenant(user.companyId, async (client) => {
      const doc = await this.loadJob(client, user, id);
      if (doc.status !== 'ready') throw new BadRequestException('Only a ready job can be delivered');
      await assertReferencesLive(client, user.companyId, [ref('branch', doc.branch_id), ref('party', doc.party_id)]);
      await assertCounterSessionLive(client, user.companyId, dto.counterSessionId);
      await this.assertCounterSessionOwned(client, user, dto.counterSessionId);
      const deltas = repairDeltas(dto.finalCharges, dto.paidAmount ?? '0', doc.gross_weight_intake, dto.deliveryWeight);
      await this.posting.applyPartyDelta(client, user.companyId, doc.party_id, '0', deltas.dAmount, { entityTable: 'repair_documents', entityId: id, documentNo: doc.company_doc_no, docDate: doc.doc_date, branchId: doc.branch_id, counterSessionId: dto.counterSessionId ?? doc.counter_session_id ?? null, employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user) });
      if (dto.counterSessionId && Number(dto.paidAmount ?? '0') !== 0) {
        await this.posting.applyCounterMovement(client, {
          companyId: user.companyId, employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user), sessionId: dto.counterSessionId, entityTable: 'repair_documents',
          entityId: id, documentNo: doc.company_doc_no, dGold: '0', dAmount: dto.paidAmount,
        });
      }
      await client.query(
        `UPDATE repair_documents SET status = 'delivered', final_charges = $1, paid_amount = $2, delivery_weight = $3,
                weight_difference = $4, counter_session_id = $5, delivered_by = $6, delivered_at = now(),
                posted_amount_delta = $7 WHERE id = $8 AND company_id = $9`,
        [dto.finalCharges, dto.paidAmount ?? '0', dto.deliveryWeight, deltas.weightDifference,
         dto.counterSessionId ?? null, user.employeeId, deltas.dAmount, id, user.companyId]);
      await this.audit.log(client, {
        ...this.ctx(user), branchId: doc.branch_id, entityId: id, action: 'post',
        documentNo: doc.company_doc_no,
        newValue: `delivered; charges ${dto.finalCharges}, receivable ${deltas.dAmount}, weight diff ${deltas.weightDifference} g`,
      });
      return { id, status: 'delivered', deltas };
    });
  }

  async returnDocument(user: AuthedUser, originalId: string, dto: { docDate: string; counterSessionId?: string; narration?: string }) {
    requireRight(user, 'repair_jobs.return');
    vDocDate(dto.docDate, 'Date');
    return this.db.withTenant(user.companyId, async (client) => {
      const orig = await this.loadJob(client, user, originalId, 'Original document not found');
      await assertReferencesLive(client, user.companyId, [ref('branch', orig.branch_id), ref('party', orig.party_id)]);
      await assertCounterSessionLive(client, user.companyId, dto.counterSessionId);
      await this.assertCounterSessionOwned(client, user, dto.counterSessionId);
      if (orig.is_return || orig.status === 'cancelled') throw new BadRequestException('This job cannot be returned');
      const existing = await client.query(
        "SELECT id FROM repair_documents WHERE original_document_id = $1 AND company_id = $2 AND is_return = true", [originalId, user.companyId]);
      if (existing.rows[0]) throw new BadRequestException('This job has already been returned');
      const branchCode = await this.assertBranchOwned(client, user, orig.branch_id);
      const numbers = await this.numbering.allocate(client, {
        companyId: user.companyId, branchId: orig.branch_id, branchCode,
        docType: 'RPR', year: new Date(dto.docDate).getFullYear(),
      });
      const wasDelivered = orig.status === 'delivered';
      const dAmount = wasDelivered ? dNeg(orig.posted_amount_delta, MONEY_SCALE) : '0';
      const ret = await client.query(
        `INSERT INTO repair_documents (company_id, branch_id, party_id, company_doc_no, branch_serial_no, doc_date,
                                       item_description, intake_photo_ref, gross_weight_intake, problem,
                                       estimated_charges, promised_date, status, final_charges, paid_amount,
                                       delivery_weight, weight_difference, posted_amount_delta, narration,
                                       is_return, original_document_id, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'cancelled',$13,$14,$15,$16,$17,$18,true,$19,$20) RETURNING id`,
        [user.companyId, orig.branch_id, orig.party_id, numbers.companyDocNo, numbers.branchSerialNo, dto.docDate,
         orig.item_description, orig.intake_photo_ref, orig.gross_weight_intake, orig.problem,
         orig.estimated_charges, orig.promised_date, orig.final_charges, orig.paid_amount,
         orig.delivery_weight, orig.weight_difference, dAmount,
         dto.narration ?? `Return/cancellation of ${orig.company_doc_no} — item handed back to the customer`,
         originalId, user.employeeId],
      );
      const returnId: string = ret.rows[0].id;
      if (wasDelivered) {
        await this.posting.applyPartyDelta(client, user.companyId, orig.party_id, '0', dAmount, { entityTable: 'repair_documents', entityId: returnId, documentNo: numbers.companyDocNo, docDate: dto.docDate, branchId: orig.branch_id, counterSessionId: orig.counter_session_id ?? null, employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user), originalCounter: true, preferEmployeeCounter: false });
        if (dto.counterSessionId && Number(orig.paid_amount) !== 0) {
          await this.posting.applyCounterMovement(client, {
            companyId: user.companyId, employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user), sessionId: dto.counterSessionId, entityTable: 'repair_documents',
            entityId: returnId, documentNo: numbers.companyDocNo, dGold: '0', dAmount: dNeg(orig.paid_amount, MONEY_SCALE),
          });
        }
      }
      await client.query("UPDATE repair_documents SET status = 'cancelled' WHERE id = $1 AND company_id = $2", [originalId, user.companyId]);
      await this.audit.log(client, {
        ...this.ctx(user), branchId: orig.branch_id, entityId: returnId, action: 'return',
        documentNo: numbers.companyDocNo, newValue: `cancels ${orig.company_doc_no}; item returned to customer`,
      });
      return { id: returnId, ...numbers, deltas: { dAmount } };
    });
  }

  async list(user: AuthedUser, status?: string, deleted = false) {
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT d.*, p.name AS customer_name,
                (d.promised_date IS NOT NULL AND d.promised_date < CURRENT_DATE
                 AND d.status IN ('received','in_workshop')) AS is_overdue
           FROM repair_documents d JOIN parties p ON p.id = d.party_id AND p.company_id = d.company_id
          WHERE d.company_id = $3
            AND ($2::boolean AND d.deleted_at IS NOT NULL OR NOT $2::boolean AND d.deleted_at IS NULL)
            AND ($1::text IS NULL OR d.status = $1)
          ORDER BY d.created_at DESC LIMIT 10000`, [status ?? null, deleted, user.companyId]);
      return res.rows;
    });
  }

  // ---- DC.2: view-one ----
  // Repair jobs have NO draft state (the job number is allocated at intake
  // and the job is driven by its lifecycle), so there is no draft edit or
  // draft delete here by design — corrections run through the status flow
  // and the paired Return/cancellation (RPR). The view carries the stored
  // lifecycle facts plus the linked Return document (and, for a Return,
  // its original). No separate status-history table exists; transitions
  // are in the audit log.

  async get(user: AuthedUser, id: string) {
    return this.db.withTenant(user.companyId, async (client) => {
      const doc = await client.query(
        `SELECT d.*, p.name AS customer_name,
                (d.promised_date IS NOT NULL AND d.promised_date < CURRENT_DATE
                 AND d.status IN ('received','in_workshop')) AS is_overdue
           FROM repair_documents d JOIN parties p ON p.id = d.party_id AND p.company_id = d.company_id
          WHERE d.id = $1 AND d.company_id = $2 AND d.deleted_at IS NULL`, [id, user.companyId]);
      if (!doc.rows[0]) throw new NotFoundException('Job not found');
      const job = doc.rows[0];
      const returns = await client.query(
        `SELECT id, company_doc_no, branch_serial_no, doc_date, status, narration, created_at
           FROM repair_documents
          WHERE original_document_id = $1 AND company_id = $2 AND is_return = true AND deleted_at IS NULL
          ORDER BY created_at`, [id, user.companyId]);
      let original: any = null;
      if (job.is_return && job.original_document_id) {
        const orig = await client.query(
          `SELECT id, company_doc_no, branch_serial_no, doc_date, status
             FROM repair_documents WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL`, [job.original_document_id, user.companyId]);
        original = orig.rows[0] ?? null;
      }
      return { ...job, returns: returns.rows, original };
    });
  }
}
