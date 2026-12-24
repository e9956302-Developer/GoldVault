import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { AuditService } from '../audit/audit.service';
import { NumberingService } from '../numbering/numbering.service';
import { PostingService } from '../posting/posting.service';
import { goldCashDeltas } from '../posting/gold-cash.formula';
import { dAdd, dIsZero, dNeg, GOLD_SCALE, MONEY_SCALE } from '../posting/dec';
import { vDocDate, vNonNeg } from '../common/validate';
import { AuthedUser } from '../auth/auth.types';
import { hasRight, requireRight } from '../auth/rights';
import { resolveAccountBranch } from '../auth/branch-resolution';
import { assertCounterSessionLive, assertReferencesLive, ref } from '../posting/deleted-reference.guard';
import { assertOwnCounterSession, mayUseAnyCounter } from '../counters/counter-binding';

const PREFIX = { receive: 'GR', payment: 'GP' } as const;
const RETURN_PREFIX = { receive: 'GRR', payment: 'GPR' } as const;

/**
 * Gold/Cash Receive & Payment (spec sections 4/5A; conversion decision 21).
 * Receive and Payment are separate pages/grants (owner, 16 Dec 2026):
 * every action requires gold_cash.<kind>.<action> for the document's own
 * direction — a Receive grant can never create/post/return/view a
 * Payment document and vice versa. Legacy combined gold_cash.* holders
 * were copied to both directions by migration 0050.
 * Posted documents are never edited: correction = a Return document that
 * negates the RECORDED posted deltas of the original (section 5A), so the
 * reversal is exact whatever the balance has done since.
 */
@Injectable()
export class GoldCashService {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
    private readonly numbering: NumberingService,
    private readonly posting: PostingService,
  ) {}

  private ctx(user: AuthedUser) {
    return {
      companyId: user.companyId, employeeId: user.employeeId, sessionId: user.sessionId,
      deviceId: user.deviceId, entityTable: 'gold_cash_documents',
    };
  }


  private right(kind: string, action: string): string {
    return `gold_cash.${kind}.${action}`;
  }
  private requireKind(user: AuthedUser, kind: string, action: string): void {
    if (kind !== 'receive' && kind !== 'payment') {
      throw new BadRequestException(`Unknown Gold/Cash kind: ${kind}`);
    }
    requireRight(user, this.right(kind, action));
  }

  /** Tenant isolation (Lane A1): RLS is ENABLEd, not FORCEd, and the app
   *  connects as table owner, so only an explicit company_id predicate
   *  scopes a query. Every read/write below carries one; a foreign id is
   *  indistinguishable from a missing one. FK ids supplied by the client
   *  (party / counter session; the branch comes from the account) must
   *  belong to the caller's company before they are stored. */
  private async assertOwned(client: any, companyId: string, table: 'branches' | 'parties' | 'counter_sessions', id: string, label: string) {
    const res = await client.query(`SELECT id FROM ${table} WHERE id = $1 AND company_id = $2`, [id, companyId]);
    if (!res.rows[0]) throw new BadRequestException(`${label} not found: ${id}`);
  }

  /** REQ-125 range validation for the write paths (create + draft edit):
   *  every leg >= 0, conversion inputs >= 0 on their side, and the document
   *  must move something — at least one of the four legs > 0. */
  private validateWrite(dto: any) {
    vDocDate(dto.docDate);
    vNonNeg(dto.gold1, 'Gold 1');
    vNonNeg(dto.amount1, 'Amount 1');
    vNonNeg(dto.gold2, 'Gold 2');
    vNonNeg(dto.amount2, 'Amount 2');
    vNonNeg(dto.goldConvert, 'Gold convert');
    vNonNeg(dto.amountConvert, 'Amount convert');
    const legs = [dto.gold1 ?? '0', dto.amount1 ?? '0', dto.gold2 ?? '0', dto.amount2 ?? '0'];
    if (legs.every((v) => dIsZero(String(v), 10))) {
      throw new BadRequestException('At least one of Gold 1, Amount 1, Gold 2 or Amount 2 must be greater than 0');
    }
  }

  async create(user: AuthedUser, dto: any) {
    // .add is implied by legacy .create/.manage (hasRight derivation),
    // so action-ticked and legacy holders both pass — direction only.
    this.requireKind(user, dto.kind, 'add');
    // Single branch (owner, 16 Dec 2026): branch staff act only in
    // their one branch — a different client-sent branchId is refused.
    dto.branchId = resolveAccountBranch(user, dto.branchId);
    this.validateWrite(dto);
    return this.db.withTenant(user.companyId, async (client) => {
      await assertReferencesLive(client, user.companyId, [ref('branch', dto.branchId), ref('party', dto.partyId)]);
      await assertCounterSessionLive(client, user.companyId, dto.counterSessionId);
      await assertOwnCounterSession(client, user, dto.counterSessionId);
      await this.assertOwned(client, user.companyId, 'branches', dto.branchId, 'Branch');
      await this.assertOwned(client, user.companyId, 'parties', dto.partyId, 'Party');
      if (dto.counterSessionId) await this.assertOwned(client, user.companyId, 'counter_sessions', dto.counterSessionId, 'Counter session');
      const res = await client.query(
        `INSERT INTO gold_cash_documents (company_id, branch_id, kind, party_id, doc_date, gold_1, amount_1, gold_2, amount_2,
                                          conv_type, gold_convert, amount_convert, counter_session_id, narration, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING id`,
        [
          user.companyId, dto.branchId, dto.kind, dto.partyId, dto.docDate,
          dto.gold1 ?? '0', dto.amount1 ?? '0', dto.gold2 ?? '0', dto.amount2 ?? '0',
          dto.convType ?? 1, dto.goldConvert ?? '0', dto.amountConvert ?? '0',
          dto.counterSessionId ?? null, dto.narration ?? null, user.employeeId,
        ],
      );
      await this.audit.log(client, { ...this.ctx(user), branchId: dto.branchId, entityId: res.rows[0].id, action: 'create', newValue: dto.kind });
      return { id: res.rows[0].id, status: 'draft' };
    });
  }

  async post(user: AuthedUser, id: string) {
    return this.db.withTenant(user.companyId, async (client) => {
      const docRes = await client.query('SELECT * FROM gold_cash_documents WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL FOR UPDATE', [id, user.companyId]);
      const doc = docRes.rows[0];
      if (!doc) throw new NotFoundException('Document not found');
      this.requireKind(user, doc.kind, 'post');
      if (doc.status !== 'draft') throw new BadRequestException('Only a draft can be posted');
      if (doc.is_return) throw new BadRequestException('Return documents are posted through the return action');

      await assertReferencesLive(client, user.companyId, [ref('branch', doc.branch_id), ref('party', doc.party_id)]);
      await assertCounterSessionLive(client, user.companyId, doc.counter_session_id);
      await assertOwnCounterSession(client, user, doc.counter_session_id);
      const branch = await client.query('SELECT code FROM branches WHERE id = $1 AND company_id = $2', [doc.branch_id, user.companyId]);
      // Settlement basis = the document counter's balance (overall
      // shown separately); conversion flip reads the counter balance.
      const balance = await this.posting.partyBalanceForUpdate(client, user.companyId, doc.party_id, {
        branchId: doc.branch_id, counterSessionId: doc.counter_session_id ?? null,
        employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user),
      });
      const deltas = goldCashDeltas(doc.kind, {
        gold1: doc.gold_1, amount1: doc.amount_1, gold2: doc.gold_2, amount2: doc.amount_2,
        convType: doc.conv_type, goldConvert: doc.gold_convert, amountConvert: doc.amount_convert,
      }, balance.gold, balance.amount);

      const numbers = await this.numbering.allocate(client, {
        companyId: user.companyId, branchId: doc.branch_id, branchCode: branch.rows[0].code,
        docType: PREFIX[doc.kind as 'receive' | 'payment'], year: new Date(doc.doc_date).getFullYear(),
      });
      await this.posting.applyPartyDelta(client, user.companyId, doc.party_id, deltas.dGold, deltas.dAmount, { entityTable: 'gold_cash_documents', entityId: id, documentNo: numbers.companyDocNo, docDate: doc.doc_date, branchId: doc.branch_id, counterSessionId: doc.counter_session_id ?? null, employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user) });
      if (doc.counter_session_id) {
        // Counter movement = the PHYSICAL settlement (the two legs only, in
        // drawer direction). The conversion is a book reclassification of the
        // party's balance — nothing crosses the counter for it.
        const legGold = dAdd(doc.gold_1, doc.gold_2, GOLD_SCALE);
        const legAmount = dAdd(doc.amount_1, doc.amount_2, MONEY_SCALE);
        await this.posting.applyCounterMovement(client, {
          companyId: user.companyId, employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user), sessionId: doc.counter_session_id, entityTable: 'gold_cash_documents',
          entityId: id, documentNo: numbers.companyDocNo,
          dGold: doc.kind === 'receive' ? legGold : dNeg(legGold, GOLD_SCALE),
          dAmount: doc.kind === 'receive' ? legAmount : dNeg(legAmount, MONEY_SCALE),
        });
      }
      await client.query(
        `UPDATE gold_cash_documents SET status = 'posted', company_doc_no = $1, branch_serial_no = $2,
                posted_gold_delta = $3, posted_amount_delta = $4 WHERE id = $5 AND company_id = $6`,
        [numbers.companyDocNo, numbers.branchSerialNo, deltas.dGold, deltas.dAmount, id, user.companyId],
      );
      await this.audit.log(client, {
        ...this.ctx(user), branchId: doc.branch_id, entityId: id, action: 'post',
        documentNo: numbers.companyDocNo, newValue: `gold ${deltas.dGold}, amount ${deltas.dAmount}`,
      });
      return { id, ...numbers, deltas };
    });
  }

  /** Full return of a posted document (spec section 5A): posts the exact inverse. */
  async returnDocument(user: AuthedUser, originalId: string, dto: { docDate: string; counterSessionId?: string; narration?: string }) {
    vDocDate(dto.docDate);
    return this.db.withTenant(user.companyId, async (client) => {
      const origRes = await client.query('SELECT * FROM gold_cash_documents WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL FOR UPDATE', [originalId, user.companyId]);
      const orig = origRes.rows[0];
      if (!orig) throw new NotFoundException('Original document not found');
      this.requireKind(user, orig.kind, 'return');
      if (orig.status !== 'posted' || orig.is_return) throw new BadRequestException('Only a posted document can be returned');
      const existing = await client.query(
        "SELECT id FROM gold_cash_documents WHERE original_document_id = $1 AND company_id = $2 AND is_return = true AND status = 'posted'",
        [originalId, user.companyId],
      );
      if (existing.rows[0]) throw new BadRequestException('This document has already been returned');

      const dGold = dNeg(orig.posted_gold_delta, GOLD_SCALE);
      const dAmount = dNeg(orig.posted_amount_delta, MONEY_SCALE);
      await assertReferencesLive(client, user.companyId, [ref('branch', orig.branch_id), ref('party', orig.party_id)]);
      await assertCounterSessionLive(client, user.companyId, dto.counterSessionId);
      await assertOwnCounterSession(client, user, dto.counterSessionId);
      if (dto.counterSessionId) await this.assertOwned(client, user.companyId, 'counter_sessions', dto.counterSessionId, 'Counter session');
      const branch = await client.query('SELECT code FROM branches WHERE id = $1 AND company_id = $2', [orig.branch_id, user.companyId]);
      const numbers = await this.numbering.allocate(client, {
        companyId: user.companyId, branchId: orig.branch_id, branchCode: branch.rows[0].code,
        docType: RETURN_PREFIX[orig.kind as 'receive' | 'payment'], year: new Date(dto.docDate).getFullYear(),
      });
      const ret = await client.query(
        `INSERT INTO gold_cash_documents (company_id, branch_id, kind, party_id, doc_date, status, gold_1, amount_1, gold_2, amount_2,
                                          conv_type, gold_convert, amount_convert, counter_session_id, narration,
                                          posted_gold_delta, posted_amount_delta, is_return, original_document_id,
                                          company_doc_no, branch_serial_no, created_by)
         VALUES ($1,$2,$3,$4,$5,'posted',$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,true,$17,$18,$19,$20) RETURNING id`,
        [
          user.companyId, orig.branch_id, orig.kind, orig.party_id, dto.docDate,
          orig.gold_1, orig.amount_1, orig.gold_2, orig.amount_2, orig.conv_type, orig.gold_convert, orig.amount_convert,
          dto.counterSessionId ?? null, dto.narration ?? `Return of ${orig.company_doc_no}`,
          dGold, dAmount, originalId, numbers.companyDocNo, numbers.branchSerialNo, user.employeeId,
        ],
      );
      await this.posting.applyPartyDelta(client, user.companyId, orig.party_id, dGold, dAmount, { entityTable: 'gold_cash_documents', entityId: ret.rows[0].id, documentNo: numbers.companyDocNo, docDate: dto.docDate, branchId: orig.branch_id, counterSessionId: orig.counter_session_id ?? null, employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user), originalCounter: true, preferEmployeeCounter: false });
      if (dto.counterSessionId) {
        // Physical reversal of the original settlement legs.
        const legGold = dAdd(orig.gold_1, orig.gold_2, GOLD_SCALE);
        const legAmount = dAdd(orig.amount_1, orig.amount_2, MONEY_SCALE);
        await this.posting.applyCounterMovement(client, {
          companyId: user.companyId, employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user), sessionId: dto.counterSessionId, entityTable: 'gold_cash_documents',
          entityId: ret.rows[0].id, documentNo: numbers.companyDocNo,
          dGold: orig.kind === 'receive' ? dNeg(legGold, GOLD_SCALE) : legGold,
          dAmount: orig.kind === 'receive' ? dNeg(legAmount, MONEY_SCALE) : legAmount,
        });
      }
      await this.audit.log(client, {
        ...this.ctx(user), branchId: orig.branch_id, entityId: ret.rows[0].id, action: 'return',
        documentNo: numbers.companyDocNo, newValue: `returns ${orig.company_doc_no}: gold ${dGold}, amount ${dAmount}`,
      });
      return { id: ret.rows[0].id, ...numbers, deltas: { dGold, dAmount } };
    });
  }

  async list(user: AuthedUser, filter: { kind?: string; status?: string; deleted?: boolean } = {}) {
    // Direction view grants decide what the list may show: an explicit
    // kind needs that direction's .view; no kind returns only the
    // directions the account may view (never the other page's rows).
    let kinds: string[];
    if (filter.kind) {
      this.requireKind(user, filter.kind, 'view');
      kinds = [filter.kind];
    } else {
      kinds = ['receive', 'payment'].filter((k) => hasRight(user, this.right(k, 'view')));
      if (kinds.length === 0) requireRight(user, 'gold_cash.receive.view'); // throws, naming a right
    }
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT d.id, d.kind, d.party_id, p.name AS party_name, d.company_doc_no, d.branch_serial_no, d.doc_date, d.status,
                d.gold_1, d.amount_1, d.gold_2, d.amount_2, d.conv_type, d.gold_convert, d.amount_convert,
                d.is_return, d.original_document_id, d.deleted_at, d.delete_reason
           FROM gold_cash_documents d JOIN parties p ON p.id = d.party_id AND p.company_id = d.company_id
          WHERE ($3::boolean AND d.deleted_at IS NOT NULL OR NOT $3::boolean AND d.deleted_at IS NULL)
            AND d.kind = ANY($1::text[]) AND ($2::text IS NULL OR d.status = $2)
            AND d.company_id = $4
          ORDER BY d.created_at DESC LIMIT 10000`,
        [kinds, filter.status ?? null, !!filter.deleted, user.companyId],
      );
      return res.rows;
    });
  }

  // ---- DC.2: view-one, draft edit, draft delete/restore ----
  // Gold/Cash documents carry their legs on the header (no line table), so
  // view-one is the header with the party name; the legs ARE the content.

  async getOne(user: AuthedUser, id: string) {
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT d.*, p.name AS party_name
           FROM gold_cash_documents d JOIN parties p ON p.id = d.party_id AND p.company_id = d.company_id
          WHERE d.id = $1 AND d.company_id = $2 AND d.deleted_at IS NULL`,
        [id, user.companyId],
      );
      if (!res.rows[0]) throw new NotFoundException('Document not found');
      this.requireKind(user, res.rows[0].kind, 'view');
      return res.rows[0];
    });
  }

  private async loadDraft(client: any, companyId: string, id: string) {
    const res = await client.query('SELECT * FROM gold_cash_documents WHERE id = $1 AND company_id = $2 FOR UPDATE', [id, companyId]);
    if (!res.rows[0] || res.rows[0].deleted_at) throw new NotFoundException('Document not found');
    if (res.rows[0].status !== 'draft') {
      throw new BadRequestException('Only a draft can be changed — a posted Gold/Cash document is corrected with its paired Return document (GRR/GPR)');
    }
    return res.rows[0];
  }

  async update(user: AuthedUser, id: string, dto: any) {
    this.validateWrite(dto);
    return this.db.withTenant(user.companyId, async (client) => {
      const doc = await this.loadDraft(client, user.companyId, id);
      this.requireKind(user, doc.kind, 'edit');
      await assertReferencesLive(client, user.companyId, [ref('branch', doc.branch_id), ref('party', dto.partyId)]);
      await assertCounterSessionLive(client, user.companyId, dto.counterSessionId);
      await assertOwnCounterSession(client, user, dto.counterSessionId);
      await this.assertOwned(client, user.companyId, 'parties', dto.partyId, 'Party');
      if (dto.counterSessionId) await this.assertOwned(client, user.companyId, 'counter_sessions', dto.counterSessionId, 'Counter session');
      await client.query(
        `UPDATE gold_cash_documents SET party_id = $2, doc_date = $3, gold_1 = $4, amount_1 = $5, gold_2 = $6, amount_2 = $7,
                conv_type = $8, gold_convert = $9, amount_convert = $10, counter_session_id = $11, narration = $12
          WHERE id = $1 AND company_id = $13`,
        [
          id, dto.partyId, dto.docDate,
          dto.gold1 ?? '0', dto.amount1 ?? '0', dto.gold2 ?? '0', dto.amount2 ?? '0',
          dto.convType ?? 1, dto.goldConvert ?? '0', dto.amountConvert ?? '0',
          dto.counterSessionId ?? null, dto.narration ?? null, user.companyId,
        ],
      );
      await this.audit.log(client, { ...this.ctx(user), branchId: doc.branch_id, entityId: id, action: 'update', newValue: doc.kind });
      return { id, status: 'draft' };
    });
  }

  async delete(user: AuthedUser, id: string, reason: string) {
    if (!reason?.trim()) throw new BadRequestException('A reason is required to delete a document');
    return this.db.withTenant(user.companyId, async (client) => {
      const doc = await this.loadDraft(client, user.companyId, id);
      this.requireKind(user, doc.kind, 'delete');
      await client.query(
        'UPDATE gold_cash_documents SET deleted_at = now(), deleted_by = $2, delete_reason = $3 WHERE id = $1 AND company_id = $4',
        [id, user.employeeId, reason, user.companyId],
      );
      await this.audit.log(client, { ...this.ctx(user), branchId: doc.branch_id, entityId: id, action: 'delete', newValue: reason });
      return { id, deleted: true };
    });
  }

  async restore(user: AuthedUser, id: string) {
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query('SELECT * FROM gold_cash_documents WHERE id = $1 AND company_id = $2 FOR UPDATE', [id, user.companyId]);
      if (!res.rows[0] || !res.rows[0].deleted_at) throw new NotFoundException('Deleted document not found');
      await assertReferencesLive(client, user.companyId, [ref('branch', res.rows[0].branch_id), ref('party', res.rows[0].party_id)]);
      this.requireKind(user, res.rows[0].kind, 'restore');
      await client.query(
        'UPDATE gold_cash_documents SET deleted_at = NULL, deleted_by = NULL, delete_reason = NULL WHERE id = $1 AND company_id = $2',
        [id, user.companyId],
      );
      await this.audit.log(client, { ...this.ctx(user), branchId: res.rows[0].branch_id, entityId: id, action: 'restore' });
      return { id, restored: true };
    });
  }
}
