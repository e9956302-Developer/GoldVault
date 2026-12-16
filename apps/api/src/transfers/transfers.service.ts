import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { AuditService } from '../audit/audit.service';
import { NumberingService } from '../numbering/numbering.service';
import { PostingService } from '../posting/posting.service';
import { dIsZero, dNeg, GOLD_SCALE } from '../posting/dec';
import { AuthedUser } from '../auth/auth.types';
import { hasRight, requireRight } from '../auth/rights';
import { resolveAccountBranch } from '../auth/branch-resolution';
import { assertCounterSessionLive, assertReferencesLive, lineReferences, ref, refs } from '../posting/deleted-reference.guard';
import { vDec, vDocDate, vNonNeg, vPositive } from '../common/validate';

/**
 * Inter-Branch Stock Transfer (spec section 9.3) + Return, and Cash/Gold
 * Counter Transfer (spec section 9.5). Goods dispatched leave the sending
 * branch's stock and are in-transit (in neither branch's sellable stock)
 * until the receiving branch confirms; shortages at receipt need the
 * shortage-approval right. Counter transfers move expected position between
 * two open sessions of the same branch and are corrected only by a new
 * transfer back referencing the original.
 */
@Injectable()
export class TransfersService {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
    private readonly numbering: NumberingService,
    private readonly posting: PostingService,
  ) {}

  // Tenant isolation: RLS is enabled but not FORCEd and the app connects as
  // table owner, so every query below carries an explicit company_id filter
  // and every client-supplied FK (branch, product, counter session,
  // corrected document) is verified to belong to the caller's company
  // before it is stored or acted on.
  private async assertOwned(client: any, table: 'branches' | 'products', companyId: string, ids: string[], label: string) {
    await assertReferencesLive(client, companyId, refs(table === 'branches' ? 'branch' : 'product', ids));
    const unique = [...new Set(ids.filter(Boolean))];
    if (unique.length === 0) throw new BadRequestException(`${label} is required`);
    const res = await client.query(
      `SELECT id FROM ${table} WHERE company_id = $1 AND deleted_at IS NULL AND id = ANY($2::uuid[])`,
      [companyId, unique],
    );
    if (res.rows.length !== unique.length) throw new BadRequestException(`${label} not found in your company`);
  }
  private assertBranches(client: any, companyId: string, branchIds: string[]) {
    return this.assertOwned(client, 'branches', companyId, branchIds, 'Branch');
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
  private async assertCorrectsDocument(client: any, companyId: string, correctsDocumentId?: string | null) {
    if (!correctsDocumentId) return;
    const res = await client.query(
      'SELECT id FROM counter_transfer_documents WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL',
      [correctsDocumentId, companyId]);
    if (!res.rows[0]) throw new BadRequestException('Corrected document not found in your company');
  }

  private ctx(user: AuthedUser, table: string) {
    return {
      companyId: user.companyId, employeeId: user.employeeId, sessionId: user.sessionId,
      deviceId: user.deviceId, entityTable: table,
    };
  }

  // ---------------- Inter-branch transfers ----------------
  /** Create-time input rules, shared by create and draft edit (DC.2). */
  private assertTransferInput(dto: any) {
    if (dto.fromBranchId === dto.toBranchId) throw new BadRequestException('Source and destination branches must differ');
    if (!dto.lines || dto.lines.length === 0) throw new BadRequestException('A transfer needs at least one line');
    // REQ-125: dispatch line weight > 0, qty >= 1. (The matrix's whole-number
    // qty rule is NOT forced here: transfer_lines.qty is numeric(14,2) and
    // dispatch negates it at scale 2 — see the REQ-125 report flag.)
    vDocDate(dto.docDate, 'Date');
    for (const l of dto.lines) {
      l.weight = vPositive(l.weight, 'Weight');
      l.qty = vDec(l.qty, 'Quantity', { min: '1' });
    }
  }

  async create(user: AuthedUser, dto: any) {
    requireRight(user, 'inter_branch_transfer.create');
    // Single branch (owner, 16 Dec 2026): branch staff dispatch only
    // FROM their one branch; the destination may be any same-company
    // branch. Management accounts may name any from-branch.
    dto.fromBranchId = resolveAccountBranch(user, dto.fromBranchId);
    this.assertTransferInput(dto);
    return this.db.withTenant(user.companyId, async (client) => {
      await this.assertBranches(client, user.companyId, [dto.fromBranchId, dto.toBranchId]);
      await this.assertProducts(client, user.companyId, dto.lines.map((l: any) => l.productId));
      const doc = await client.query(
        `INSERT INTO transfer_documents (company_id, from_branch_id, to_branch_id, doc_date, narration, created_by)
         VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
        [user.companyId, dto.fromBranchId, dto.toBranchId, dto.docDate, dto.narration ?? null, user.employeeId],
      );
      const docId: string = doc.rows[0].id;
      for (const l of dto.lines) {
        await client.query(
          'INSERT INTO transfer_lines (document_id, product_id, qty, weight) VALUES ($1,$2,$3,$4)',
          [docId, l.productId, l.qty, l.weight],
        );
      }
      await this.audit.log(client, { ...this.ctx(user, 'transfer_documents'), branchId: dto.fromBranchId, entityId: docId, action: 'create' });
      return { id: docId, status: 'draft' };
    });
  }

  async dispatch(user: AuthedUser, id: string) {
    requireRight(user, 'inter_branch_transfer.dispatch');
    return this.db.withTenant(user.companyId, async (client) => {
      const docRes = await client.query('SELECT * FROM transfer_documents WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL FOR UPDATE', [id, user.companyId]);
      const doc = docRes.rows[0];
      if (!doc) throw new NotFoundException('Document not found');
      if (doc.status !== 'draft' || doc.is_return) throw new BadRequestException('Only a draft transfer can be dispatched');
      const lines = await client.query('SELECT l.* FROM transfer_lines l JOIN transfer_documents d ON d.id = l.document_id AND d.company_id = $2 WHERE l.document_id = $1 ORDER BY l.id', [id, user.companyId]);
      await assertReferencesLive(client, user.companyId, [
        ref('branch', doc.from_branch_id), ref('branch', doc.to_branch_id),
        ...refs('product', lines.rows.map((l: any) => l.product_id)),
      ]);
      await this.assertBranches(client, user.companyId, [doc.from_branch_id, doc.to_branch_id]);
      await this.assertProducts(client, user.companyId, lines.rows.map((l: any) => l.product_id));
      const branchCode = await this.branchCode(client, user.companyId, doc.from_branch_id);
      const numbers = await this.numbering.allocate(client, {
        companyId: user.companyId, branchId: doc.from_branch_id, branchCode,
        docType: 'TR', year: new Date(doc.doc_date).getFullYear(),
      });
      for (const l of lines.rows) {
        await this.posting.applyStockDelta(client, user.companyId, doc.from_branch_id, l.product_id,
          dNeg(l.qty, 2), dNeg(l.weight, GOLD_SCALE));
      }
      await client.query(
        "UPDATE transfer_documents SET status = 'in_transit', company_doc_no = $1, branch_serial_no = $2 WHERE id = $3 AND company_id = $4",
        [numbers.companyDocNo, numbers.branchSerialNo, id, user.companyId]);
      await this.audit.log(client, {
        ...this.ctx(user, 'transfer_documents'), branchId: doc.from_branch_id, entityId: id, action: 'post',
        documentNo: numbers.companyDocNo, newValue: 'dispatched (goods in-transit)',
      });
      return { id, ...numbers, status: 'in_transit' };
    });
  }

  async receive(user: AuthedUser, id: string, dto: { lines: { lineId: string; receivedQty?: string; receivedWeight?: string }[] }) {
    requireRight(user, 'inter_branch_transfer.receive');
    return this.db.withTenant(user.companyId, async (client) => {
      const docRes = await client.query('SELECT * FROM transfer_documents WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL FOR UPDATE', [id, user.companyId]);
      const doc = docRes.rows[0];
      if (!doc) throw new NotFoundException('Document not found');
      if (doc.status !== 'in_transit') throw new BadRequestException('Only an in-transit transfer can be received');
      await this.assertBranches(client, user.companyId, [doc.from_branch_id, doc.to_branch_id]);
      const lines = await client.query('SELECT l.* FROM transfer_lines l JOIN transfer_documents d ON d.id = l.document_id AND d.company_id = $2 WHERE l.document_id = $1 ORDER BY l.id', [id, user.companyId]);
      await this.assertProducts(client, user.companyId, lines.rows.map((l: any) => l.product_id));
      let hasShortage = false;
      const received = new Map<string, { qty: string; weight: string }>();
      for (const l of lines.rows) {
        const r = dto.lines?.find((x: any) => x.lineId === l.id);
        // REQ-125: received quantities are format-checked and >= 0 when the
        // receiver supplies them (the cannot-exceed-dispatched rule below
        // and the shortage flow stay as they are).
        const qty = r?.receivedQty !== undefined && r?.receivedQty !== null ? vNonNeg(r.receivedQty, 'Received quantity') : l.qty;
        const weight = r?.receivedWeight !== undefined && r?.receivedWeight !== null ? vNonNeg(r.receivedWeight, 'Received weight') : l.weight;
        if (Number(qty) > Number(l.qty) || Number(weight) > Number(l.weight)) {
          throw new BadRequestException('Received quantities cannot exceed what was sent');
        }
        if (Number(qty) < Number(l.qty) || Number(weight) < Number(l.weight)) hasShortage = true;
        received.set(l.id, { qty, weight });
      }
      if (hasShortage && !hasRight(user, 'inter_branch_transfer.accept_shortage')) {
        throw new BadRequestException('This receipt has shortages — accepting it needs the shortage-approval right');
      }
      for (const l of lines.rows) {
        const r = received.get(l.id)!;
        await client.query('UPDATE transfer_lines SET received_qty = $1, received_weight = $2 WHERE id = $3 AND document_id = $4', [r.qty, r.weight, l.id, id]);
        await this.posting.applyStockDelta(client, user.companyId, doc.to_branch_id, l.product_id, r.qty, r.weight);
      }
      await client.query(
        "UPDATE transfer_documents SET status = 'received', received_by = $1, received_at = now() WHERE id = $2 AND company_id = $3",
        [user.employeeId, id, user.companyId]);
      await this.audit.log(client, {
        ...this.ctx(user, 'transfer_documents'), branchId: doc.to_branch_id, entityId: id, action: 'post',
        documentNo: doc.company_doc_no, newValue: hasShortage ? 'received WITH shortage (approved)' : 'received in full',
      });
      return { id, status: 'received', hasShortage };
    });
  }

  async returnDocument(user: AuthedUser, originalId: string, dto: { docDate: string; narration?: string }) {
    requireRight(user, 'inter_branch_transfer.return');
    vDocDate(dto.docDate, 'Date');
    return this.db.withTenant(user.companyId, async (client) => {
      const origRes = await client.query('SELECT * FROM transfer_documents WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL FOR UPDATE', [originalId, user.companyId]);
      const orig = origRes.rows[0];
      if (!orig) throw new NotFoundException('Original document not found');
      if (orig.is_return || (orig.status !== 'in_transit' && orig.status !== 'received')) {
        throw new BadRequestException('Only an in-transit or received transfer can be returned');
      }
      const existing = await client.query(
        "SELECT id FROM transfer_documents WHERE original_document_id = $1 AND company_id = $2 AND is_return = true", [originalId, user.companyId]);
      if (existing.rows[0]) throw new BadRequestException('This transfer has already been returned');
      const lines = await client.query('SELECT l.* FROM transfer_lines l JOIN transfer_documents d ON d.id = l.document_id AND d.company_id = $2 WHERE l.document_id = $1 ORDER BY l.id', [originalId, user.companyId]);
      await assertReferencesLive(client, user.companyId, [
        ref('branch', orig.from_branch_id), ref('branch', orig.to_branch_id),
        ...refs('product', lines.rows.map((l: any) => l.product_id)),
      ]);
      await this.assertBranches(client, user.companyId, [orig.from_branch_id, orig.to_branch_id]);
      await this.assertProducts(client, user.companyId, lines.rows.map((l: any) => l.product_id));
      const branchCode = await this.branchCode(client, user.companyId, orig.to_branch_id);
      const numbers = await this.numbering.allocate(client, {
        companyId: user.companyId, branchId: orig.to_branch_id, branchCode,
        docType: 'TRR', year: new Date(dto.docDate).getFullYear(),
      });
      const ret = await client.query(
        `INSERT INTO transfer_documents (company_id, from_branch_id, to_branch_id, doc_date, status, narration,
                                         is_return, original_document_id, company_doc_no, branch_serial_no, created_by)
         VALUES ($1,$2,$3,$4,'received',$5,true,$6,$7,$8,$9) RETURNING id`,
        [user.companyId, orig.to_branch_id, orig.from_branch_id, dto.docDate,
         dto.narration ?? `Return of ${orig.company_doc_no}`, originalId,
         numbers.companyDocNo, numbers.branchSerialNo, user.employeeId],
      );
      const returnId: string = ret.rows[0].id;
      for (const l of lines.rows) {
        // Quantities that actually move back: what was received (or, if the
        // transfer never arrived, what was sent — the dispatch is undone).
        const qty = orig.status === 'received' ? l.received_qty : l.qty;
        const weight = orig.status === 'received' ? l.received_weight : l.weight;
        await client.query(
          'INSERT INTO transfer_lines (document_id, product_id, qty, weight, received_qty, received_weight) VALUES ($1,$2,$3,$4,$3,$4)',
          [returnId, l.product_id, qty, weight]);
        if (orig.status === 'received') {
          await this.posting.applyStockDelta(client, user.companyId, orig.to_branch_id, l.product_id,
            dNeg(qty, 2), dNeg(weight, GOLD_SCALE));
        }
        await this.posting.applyStockDelta(client, user.companyId, orig.from_branch_id, l.product_id, qty, weight);
      }
      if (orig.status === 'in_transit') {
        await client.query("UPDATE transfer_documents SET status = 'received' WHERE id = $1 AND company_id = $2", [originalId, user.companyId]);
      }
      await this.audit.log(client, {
        ...this.ctx(user, 'transfer_documents'), branchId: orig.to_branch_id, entityId: returnId, action: 'return',
        documentNo: numbers.companyDocNo, newValue: `returns ${orig.company_doc_no}`,
      });
      return { id: returnId, ...numbers };
    });
  }

  async listTransfers(user: AuthedUser, filter: { status?: string; deleted?: boolean } = {}) {
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT d.*, fb.name AS from_branch_name, tb.name AS to_branch_name,
                (SELECT COUNT(*) FROM transfer_lines l JOIN transfer_documents dd ON dd.id = l.document_id AND dd.company_id = d.company_id WHERE l.document_id = d.id) AS line_count
           FROM transfer_documents d
           JOIN branches fb ON fb.id = d.from_branch_id AND fb.company_id = d.company_id
           JOIN branches tb ON tb.id = d.to_branch_id AND tb.company_id = d.company_id
          WHERE d.company_id = $3
            AND ($2::boolean AND d.deleted_at IS NOT NULL OR NOT $2::boolean AND d.deleted_at IS NULL)
            AND ($1::text IS NULL OR d.status = $1)
          ORDER BY d.created_at DESC LIMIT 10000`,
        [filter.status ?? null, !!filter.deleted, user.companyId]);
      return res.rows;
    });
  }

  // ---- DC.2: view-one with lines, draft edit, draft delete/restore ----
  // Dispatched/received transfers are never edited or deleted: the paired
  // Return (TRR) is the correction path (spec 5A).

  async getTransfer(user: AuthedUser, id: string) {
    return this.db.withTenant(user.companyId, async (client) => {
      const doc = await client.query(
        `SELECT d.*, fb.name AS from_branch_name, tb.name AS to_branch_name
           FROM transfer_documents d
           JOIN branches fb ON fb.id = d.from_branch_id AND fb.company_id = d.company_id
           JOIN branches tb ON tb.id = d.to_branch_id AND tb.company_id = d.company_id
          WHERE d.id = $1 AND d.company_id = $2 AND d.deleted_at IS NULL`, [id, user.companyId]);
      if (!doc.rows[0]) throw new NotFoundException('Document not found');
      const lines = await client.query(
        `SELECT l.*, p.name AS product_name, p.sku AS product_sku
           FROM transfer_lines l JOIN products p ON p.id = l.product_id AND p.company_id = $2
          JOIN transfer_documents d ON d.id = l.document_id AND d.company_id = $2
          WHERE l.document_id = $1 ORDER BY l.id`, [id, user.companyId]);
      const totals = await client.query(
        `SELECT COALESCE(SUM(l.qty),0) AS qty, COALESCE(SUM(l.weight),0) AS weight,
                COALESCE(SUM(l.received_qty),0) AS received_qty, COALESCE(SUM(l.received_weight),0) AS received_weight
           FROM transfer_lines l JOIN transfer_documents d ON d.id = l.document_id AND d.company_id = $2
          WHERE l.document_id = $1`, [id, user.companyId]);
      return { ...doc.rows[0], lines: lines.rows, totals: totals.rows[0] };
    });
  }

  private async loadDraftTransfer(client: any, companyId: string, id: string) {
    const doc = await client.query('SELECT * FROM transfer_documents WHERE id = $1 AND company_id = $2 FOR UPDATE', [id, companyId]);
    if (!doc.rows[0] || doc.rows[0].deleted_at) throw new NotFoundException('Document not found');
    if (doc.rows[0].status !== 'draft') {
      throw new BadRequestException('Only a draft can be changed — a dispatched transfer is corrected with its paired Return (TRR)');
    }
    if (doc.rows[0].is_return) throw new BadRequestException('Return documents cannot be edited');
    return doc.rows[0];
  }

  async updateTransfer(user: AuthedUser, id: string, dto: any) {
    requireRight(user, 'inter_branch_transfer.create');
    this.assertTransferInput(dto);
    return this.db.withTenant(user.companyId, async (client) => {
      const doc = await this.loadDraftTransfer(client, user.companyId, id);
      await this.assertBranches(client, user.companyId, [dto.fromBranchId, dto.toBranchId]);
      await this.assertProducts(client, user.companyId, dto.lines.map((l: any) => l.productId));
      await client.query(
        `UPDATE transfer_documents SET from_branch_id = $1, to_branch_id = $2, doc_date = $3, narration = $4
          WHERE id = $5 AND company_id = $6`,
        [dto.fromBranchId, dto.toBranchId, dto.docDate, dto.narration ?? null, id, user.companyId]);
      await client.query('DELETE FROM transfer_lines WHERE document_id = $1 AND EXISTS (SELECT 1 FROM transfer_documents d WHERE d.id = document_id AND d.company_id = $2)', [id, user.companyId]);
      for (const l of dto.lines) {
        await client.query(
          'INSERT INTO transfer_lines (document_id, product_id, qty, weight) VALUES ($1,$2,$3,$4)',
          [id, l.productId, l.qty, l.weight]);
      }
      await this.audit.log(client, {
        ...this.ctx(user, 'transfer_documents'), branchId: dto.fromBranchId, entityId: id, action: 'update',
        newValue: `draft edited: ${dto.lines.length} lines`,
      });
      return { id, status: 'draft' };
    });
  }

  async deleteTransfer(user: AuthedUser, id: string, reason: string) {
    requireRight(user, 'inter_branch_transfer.create');
    if (!reason?.trim()) throw new BadRequestException('A reason is required to delete a document');
    return this.db.withTenant(user.companyId, async (client) => {
      const doc = await this.loadDraftTransfer(client, user.companyId, id);
      await client.query(
        'UPDATE transfer_documents SET deleted_at = now(), deleted_by = $2, delete_reason = $3 WHERE id = $1 AND company_id = $4',
        [id, user.employeeId, reason, user.companyId]);
      await this.audit.log(client, {
        ...this.ctx(user, 'transfer_documents'), branchId: doc.from_branch_id, entityId: id, action: 'delete', newValue: reason,
      });
      return { id, deleted: true };
    });
  }

  async restoreTransfer(user: AuthedUser, id: string) {
    requireRight(user, 'inter_branch_transfer.create');
    return this.db.withTenant(user.companyId, async (client) => {
      const doc = await client.query('SELECT * FROM transfer_documents WHERE id = $1 AND company_id = $2 FOR UPDATE', [id, user.companyId]);
      if (!doc.rows[0] || !doc.rows[0].deleted_at) throw new NotFoundException('Deleted document not found');
      await assertReferencesLive(client, user.companyId, [
        ref('branch', doc.rows[0].from_branch_id), ref('branch', doc.rows[0].to_branch_id),
        ...(await lineReferences(client, 'transfer_lines', id)),
      ]);
      await client.query(
        'UPDATE transfer_documents SET deleted_at = NULL, deleted_by = NULL, delete_reason = NULL WHERE id = $1 AND company_id = $2',
        [id, user.companyId]);
      await this.audit.log(client, {
        ...this.ctx(user, 'transfer_documents'), branchId: doc.rows[0].from_branch_id, entityId: id, action: 'restore',
      });
      return { id, restored: true };
    });
  }

  // ---------------- Counter transfers ----------------
  /** Create-time input rules, shared by create and draft edit (DC.2). */
  private assertCounterTransferInput(dto: any) {
    if (dto.fromSessionId === dto.toSessionId) throw new BadRequestException('Source and destination counters must differ');
    // REQ-125: both legs >= 0 and at least one leg > 0 (checked on the
    // normalised values, so '0.00' cannot slip past as before).
    vDocDate(dto.docDate, 'Date');
    dto.goldWeight = vNonNeg(dto.goldWeight, 'Gold weight');
    dto.cashAmount = vNonNeg(dto.cashAmount, 'Cash amount');
    if (dIsZero(dto.goldWeight, GOLD_SCALE) && dIsZero(dto.cashAmount, 2)) {
      throw new BadRequestException('A counter transfer needs a gold weight and/or a cash amount');
    }
  }

  /** Session validation shared by create and draft edit: both sessions
   *  exist, are open, and belong to one branch. Returns that branch id. */
  private async counterTransferBranch(client: any, user: AuthedUser, dto: any, requireOpen = true): Promise<string> {
    const companyId = user.companyId;
    await assertCounterSessionLive(client, companyId, dto.fromSessionId);
    await assertCounterSessionLive(client, companyId, dto.toSessionId);
    // Both sessions must belong to the caller's company (and to a branch and
    // counter of that same company/branch) — a foreign session id is
    // indistinguishable from a missing one.
    const sessions = await client.query(
      `SELECT cs.id, cs.branch_id, cs.closed_at
         FROM counter_sessions cs
         JOIN branches b ON b.id = cs.branch_id AND b.company_id = cs.company_id AND b.deleted_at IS NULL
         JOIN cash_counters cc ON cc.id = cs.counter_id AND cc.company_id = cs.company_id
              AND cc.branch_id = cs.branch_id AND cc.deleted_at IS NULL
        WHERE cs.id = ANY($1::uuid[]) AND cs.company_id = $2`,
      [[dto.fromSessionId, dto.toSessionId], companyId]);
    if (sessions.rows.length !== 2) throw new BadRequestException('Both counter sessions must exist in your company');
    const [from, to] = dto.fromSessionId === sessions.rows[0].id
      ? [sessions.rows[0], sessions.rows[1]] : [sessions.rows[1], sessions.rows[0]];
    if (from.branch_id !== to.branch_id) throw new BadRequestException('Counter transfers stay within one branch (spec 9.5)');
    // Single branch: branch staff transfer only between their own
    // branch's counters.
    resolveAccountBranch(user, from.branch_id);
    if (requireOpen && (from.closed_at || to.closed_at)) throw new BadRequestException('Both counter sessions must be open');
    return from.branch_id;
  }

  async createCounterTransfer(user: AuthedUser, dto: any) {
    requireRight(user, 'counter_transfer.create');
    this.assertCounterTransferInput(dto);
    return this.db.withTenant(user.companyId, async (client) => {
      const branchId = await this.counterTransferBranch(client, user, dto);
      await this.assertCorrectsDocument(client, user.companyId, dto.correctsDocumentId);
      const doc = await client.query(
        `INSERT INTO counter_transfer_documents (company_id, branch_id, from_session_id, to_session_id, doc_date,
                                                 gold_weight, cash_amount, narration, corrects_document_id, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
        [user.companyId, branchId, dto.fromSessionId, dto.toSessionId, dto.docDate,
         dto.goldWeight ?? '0', dto.cashAmount ?? '0', dto.narration ?? null,
         dto.correctsDocumentId ?? null, user.employeeId],
      );
      const docId: string = doc.rows[0].id;
      await this.audit.log(client, { ...this.ctx(user, 'counter_transfer_documents'), branchId, entityId: docId, action: 'create' });
      return { id: docId, status: 'draft' };
    });
  }

  async postCounterTransfer(user: AuthedUser, id: string) {
    requireRight(user, 'counter_transfer.post');
    return this.db.withTenant(user.companyId, async (client) => {
      const docRes = await client.query('SELECT * FROM counter_transfer_documents WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL FOR UPDATE', [id, user.companyId]);
      const doc = docRes.rows[0];
      if (!doc) throw new NotFoundException('Document not found');
      if (doc.status !== 'draft') throw new BadRequestException('Only a draft can be posted');
      // Re-verify the stored sessions still belong to this company/branch
      // before moving counter position (open-ness is a create/edit rule).
      const sessionBranchId = await this.counterTransferBranch(client, user,
        { fromSessionId: doc.from_session_id, toSessionId: doc.to_session_id }, false);
      if (sessionBranchId !== doc.branch_id) throw new BadRequestException('Counter sessions do not belong to the document branch');
      await assertReferencesLive(client, user.companyId, [ref('branch', doc.branch_id)]);
      await assertCounterSessionLive(client, user.companyId, doc.from_session_id);
      await assertCounterSessionLive(client, user.companyId, doc.to_session_id);
      const branchCode = await this.branchCode(client, user.companyId, doc.branch_id);
      const numbers = await this.numbering.allocate(client, {
        companyId: user.companyId, branchId: doc.branch_id, branchCode,
        docType: 'CT', year: new Date(doc.doc_date).getFullYear(),
      });
      await this.posting.applyCounterMovement(client, {
        companyId: user.companyId, sessionId: doc.from_session_id, entityTable: 'counter_transfer_documents',
        entityId: id, documentNo: numbers.companyDocNo,
        dGold: dNeg(doc.gold_weight, GOLD_SCALE), dAmount: dNeg(doc.cash_amount, 2),
      });
      await this.posting.applyCounterMovement(client, {
        companyId: user.companyId, sessionId: doc.to_session_id, entityTable: 'counter_transfer_documents',
        entityId: id, documentNo: numbers.companyDocNo,
        dGold: doc.gold_weight, dAmount: doc.cash_amount,
      });
      await client.query(
        "UPDATE counter_transfer_documents SET status = 'posted', company_doc_no = $1, branch_serial_no = $2 WHERE id = $3 AND company_id = $4",
        [numbers.companyDocNo, numbers.branchSerialNo, id, user.companyId]);
      await this.audit.log(client, {
        ...this.ctx(user, 'counter_transfer_documents'), branchId: doc.branch_id, entityId: id, action: 'post',
        documentNo: numbers.companyDocNo, newValue: `gold ${doc.gold_weight}, cash ${doc.cash_amount}`,
      });
      return { id, ...numbers };
    });
  }

  async listCounterTransfers(user: AuthedUser, filter: { status?: string; deleted?: boolean } = {}) {
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT d.*, fc.name AS from_counter_name, tc.name AS to_counter_name
           FROM counter_transfer_documents d
           JOIN counter_sessions fs ON fs.id = d.from_session_id AND fs.company_id = d.company_id AND fs.branch_id = d.branch_id
           JOIN cash_counters fc ON fc.id = fs.counter_id AND fc.company_id = d.company_id
           JOIN counter_sessions ts ON ts.id = d.to_session_id AND ts.company_id = d.company_id AND ts.branch_id = d.branch_id
           JOIN cash_counters tc ON tc.id = ts.counter_id AND tc.company_id = d.company_id
          WHERE d.company_id = $3
            AND ($2::boolean AND d.deleted_at IS NOT NULL OR NOT $2::boolean AND d.deleted_at IS NULL)
            AND ($1::text IS NULL OR d.status = $1)
          ORDER BY d.created_at DESC LIMIT 10000`,
        [filter.status ?? null, !!filter.deleted, user.companyId]);
      return res.rows;
    });
  }

  // ---- DC.2: view-one, draft edit, draft delete/restore ----
  // Counter transfers have NO paired Return by design: a posted transfer
  // is corrected by a new transfer back referencing the original
  // (corrects_document_id).

  async getCounterTransfer(user: AuthedUser, id: string) {
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT d.*, fc.name AS from_counter_name, tc.name AS to_counter_name
           FROM counter_transfer_documents d
           JOIN counter_sessions fs ON fs.id = d.from_session_id AND fs.company_id = d.company_id AND fs.branch_id = d.branch_id
           JOIN cash_counters fc ON fc.id = fs.counter_id AND fc.company_id = d.company_id
           JOIN counter_sessions ts ON ts.id = d.to_session_id AND ts.company_id = d.company_id AND ts.branch_id = d.branch_id
           JOIN cash_counters tc ON tc.id = ts.counter_id AND tc.company_id = d.company_id
          WHERE d.id = $1 AND d.company_id = $2 AND d.deleted_at IS NULL`, [id, user.companyId]);
      if (!res.rows[0]) throw new NotFoundException('Document not found');
      return res.rows[0];
    });
  }

  private async loadDraftCounterTransfer(client: any, companyId: string, id: string) {
    const doc = await client.query('SELECT * FROM counter_transfer_documents WHERE id = $1 AND company_id = $2 FOR UPDATE', [id, companyId]);
    if (!doc.rows[0] || doc.rows[0].deleted_at) throw new NotFoundException('Document not found');
    if (doc.rows[0].status !== 'draft') {
      throw new BadRequestException('Only a draft can be changed — a posted counter transfer is corrected by a new transfer back referencing it (there is no Return document for counter transfers)');
    }
    return doc.rows[0];
  }

  async updateCounterTransfer(user: AuthedUser, id: string, dto: any) {
    requireRight(user, 'counter_transfer.create');
    this.assertCounterTransferInput(dto);
    return this.db.withTenant(user.companyId, async (client) => {
      await this.loadDraftCounterTransfer(client, user.companyId, id);
      const branchId = await this.counterTransferBranch(client, user, dto);
      await this.assertCorrectsDocument(client, user.companyId, dto.correctsDocumentId);
      await client.query(
        `UPDATE counter_transfer_documents
            SET branch_id = $1, from_session_id = $2, to_session_id = $3, doc_date = $4,
                gold_weight = $5, cash_amount = $6, narration = $7, corrects_document_id = $8
          WHERE id = $9 AND company_id = $10`,
        [branchId, dto.fromSessionId, dto.toSessionId, dto.docDate,
         dto.goldWeight ?? '0', dto.cashAmount ?? '0', dto.narration ?? null,
         dto.correctsDocumentId ?? null, id, user.companyId]);
      await this.audit.log(client, {
        ...this.ctx(user, 'counter_transfer_documents'), branchId, entityId: id, action: 'update',
        newValue: `draft edited: gold ${dto.goldWeight ?? '0'}, cash ${dto.cashAmount ?? '0'}`,
      });
      return { id, status: 'draft' };
    });
  }

  async deleteCounterTransfer(user: AuthedUser, id: string, reason: string) {
    requireRight(user, 'counter_transfer.create');
    if (!reason?.trim()) throw new BadRequestException('A reason is required to delete a document');
    return this.db.withTenant(user.companyId, async (client) => {
      const doc = await this.loadDraftCounterTransfer(client, user.companyId, id);
      await client.query(
        'UPDATE counter_transfer_documents SET deleted_at = now(), deleted_by = $2, delete_reason = $3 WHERE id = $1 AND company_id = $4',
        [id, user.employeeId, reason, user.companyId]);
      await this.audit.log(client, {
        ...this.ctx(user, 'counter_transfer_documents'), branchId: doc.branch_id, entityId: id, action: 'delete', newValue: reason,
      });
      return { id, deleted: true };
    });
  }

  async restoreCounterTransfer(user: AuthedUser, id: string) {
    requireRight(user, 'counter_transfer.create');
    return this.db.withTenant(user.companyId, async (client) => {
      const doc = await client.query('SELECT * FROM counter_transfer_documents WHERE id = $1 AND company_id = $2 FOR UPDATE', [id, user.companyId]);
      if (!doc.rows[0] || !doc.rows[0].deleted_at) throw new NotFoundException('Deleted document not found');
      await assertReferencesLive(client, user.companyId, [ref('branch', doc.rows[0].branch_id)]);
      await assertCounterSessionLive(client, user.companyId, doc.rows[0].from_session_id);
      await assertCounterSessionLive(client, user.companyId, doc.rows[0].to_session_id);
      await client.query(
        'UPDATE counter_transfer_documents SET deleted_at = NULL, deleted_by = NULL, delete_reason = NULL WHERE id = $1 AND company_id = $2',
        [id, user.companyId]);
      await this.audit.log(client, {
        ...this.ctx(user, 'counter_transfer_documents'), branchId: doc.rows[0].branch_id, entityId: id, action: 'restore',
      });
      return { id, restored: true };
    });
  }
}
