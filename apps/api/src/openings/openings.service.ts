import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PoolClient } from 'pg';
import { DbService } from '../db/db.service';
import { AuditService } from '../audit/audit.service';
import { NumberingService } from '../numbering/numbering.service';
import { PostingService } from '../posting/posting.service';
import { AuthedUser } from '../auth/auth.types';
import { requireRight } from '../auth/rights';
import { branchScopeForList, resolveAccountBranch } from '../auth/branch-resolution';
import { vDec, vDocDate, vNonNeg } from '../common/validate';
import { assertReferencesLive, lineReferences, ref, refs } from '../posting/deleted-reference.guard';
import { assertNamedCountersAreOwn, mayUseAnyCounter } from '../counters/counter-binding';

export interface BalanceLine { partyId: string; gold: string; amount: string; counterId?: string | null }

/** Owner opening-entry convention (24 Dec 2026): entered negative =
 * advance, entered positive = we owe the client. Party balances are
 * stored the other way round (+ party owes shop / - shop owes party),
 * so opening documents store the negated entered figure and the API
 * negates again on the way out. Gold and amount sign independently. */
export function negateOpeningFigure(value: string | number): string {
  const text = String(value ?? '0').trim();
  if (!text || /^-?0+(\.0+)?$/.test(text)) return text.startsWith('-') ? text.slice(1) : text;
  return text.startsWith('-') ? text.slice(1) : `-${text}`;
}
export interface StockLine { productId: string; qty: string; weight: string; counterId?: string | null }

/**
 * Opening Balance (OB) and Opening Stock (OS) documents (spec section 9.11) —
 * also the Gate 0 migration vehicle: every party's stored desktop balance and
 * every branch's stored stock enter the new system as a posted OB/OS document.
 * Drafts carry NO numbers; posting allocates the dual numbers atomically and
 * applies the balances in the same transaction (spec section 8A, build rule 1:
 * this is the Phase 1 posting path for openings — the Phase 2 PostingService
 * will own all later movements). After a branch is opened, further changes
 * are only dated Opening Adjustments with a reason.
 *
 * Separate pages/grants (owner, 17 Dec 2026): OB actions need
 * opening_balances.<action>, OS actions opening_stock.<action> —
 * one page's grant never opens the other. Legacy openings.* rows
 * are translated by migration 0072 (and expanded in rights.ts).
 *
 * Tenant isolation: every query carries an explicit company_id filter.
 * RLS is ENABLEd but not FORCEd and the app connects as table owner, so
 * RLS alone does NOT scope these queries (see company-admin). The branch
 * filter on lists is optional — omitted, the list defaults to the
 * caller's company (never every company); a foreign branchId matches
 * nothing. By-id fetches/mutations of another company's document answer
 * NotFound; foreign branch/party/product FKs are refused on create/edit
 * and re-checked at post for lines already stored.
 */
@Injectable()
export class OpeningsService {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
    private readonly numbering: NumberingService,
    private readonly posting: PostingService,
  ) {}

  private async branch(client: PoolClient, companyId: string, branchId: string) {
    const res = await client.query(
      'SELECT id, code, is_opened FROM branches WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL',
      [branchId, companyId]);
    if (!res.rows[0]) throw new NotFoundException('Branch not found');
    return res.rows[0] as { id: string; code: string; is_opened: boolean };
  }

  /** FK ownership gate: every id must be a live row of the caller's
   *  company. `live=false` (post-time re-check of lines already stored)
   *  checks ownership only, so soft-deleting a master after drafting
   *  does not strand the draft. Table names are a closed union. */
  private async assertOwned(
    client: PoolClient, companyId: string,
    table: 'parties' | 'products',
    ids: (string | null | undefined)[], label: string, live = true,
  ) {
    const wanted = [...new Set(ids.filter((x): x is string => !!x))];
    if (wanted.length === 0) return;
    const res = await client.query(
      `SELECT id FROM ${table} WHERE company_id = $1 ${live ? 'AND deleted_at IS NULL ' : ''}AND id = ANY($2::uuid[])`,
      [companyId, wanted]);
    if (res.rows.length !== wanted.length) {
      throw new BadRequestException(`${label} does not belong to this company`);
    }
  }

  /** Counter-wise opening lines (24 Dec 2026): a line may name the
   *  counter its balance/stock belongs to; NULL allocates at
   *  posting (see postBalanceDoc/postStockDoc), preserving totals.
   *  A named counter must be a live counter of the document's
   *  branch/company — never another branch's or company's. A plain
   *  bound employee may name only their assigned counter (hide-
   *  counter-options plan): another counter of the same branch is
   *  refused on create/edit/post/party-creation alike; Manager/
   *  Owner/SaaS keep any counter of the branch. */
  private async assertLineCounters(
    client: PoolClient, user: AuthedUser, branchId: string,
    lines: { counterId?: string | null }[],
  ) {
    const wanted = [...new Set(lines.map((l) => l.counterId).filter((x): x is string => !!x))];
    if (wanted.length === 0) return;
    const res = await client.query(
      `SELECT id FROM cash_counters
        WHERE company_id = $1 AND branch_id = $2 AND deleted_at IS NULL AND id = ANY($3::uuid[])`,
      [user.companyId, branchId, wanted]);
    if (res.rows.length !== wanted.length) {
      throw new BadRequestException('Counter does not belong to this branch');
    }
    await assertNamedCountersAreOwn(client, user, wanted);
  }

  private checkAdjustmentRules(branch: { is_opened: boolean }, isAdjustment: boolean, reason?: string) {
    if (branch.is_opened && !isAdjustment) {
      throw new BadRequestException('Branch is already opened — further changes must be an Opening Adjustment with a reason');
    }
    if (isAdjustment && !reason?.trim()) {
      throw new BadRequestException('An Opening Adjustment requires a reason');
    }
  }

  /** REQ-125 + owner 24 Dec 2026: OB gold/amount are independently
   *  SIGNED entered figures (- advance / + we owe the client), gold
   *  max 3dp and amount whole rupees. Stored negated (see above). */
  private validateBalanceLines(dto: { asOfDate: string; lines: BalanceLine[] }) {
    vDocDate(dto.asOfDate, 'As-of date');
    for (const line of dto.lines ?? []) {
      line.gold = negateOpeningFigure(vDec(line.gold, 'Opening gold', { maxDecimals: 3 }));
      line.amount = negateOpeningFigure(vDec(line.amount, 'Opening amount', { maxDecimals: 0 }));
    }
  }

  /** REQ-125: OS lines are NOT signed — qty >= 0, weight >= 0. */
  private validateStockLines(dto: { asOfDate: string; lines: StockLine[] }) {
    vDocDate(dto.asOfDate, 'As-of date');
    for (const line of dto.lines ?? []) {
      line.qty = vDec(line.qty, 'Quantity', { min: '0' });
      line.weight = vNonNeg(line.weight, 'Weight');
    }
  }

  async createBalanceDoc(user: AuthedUser, dto: { branchId: string; asOfDate: string; isAdjustment?: boolean; adjustmentReason?: string; lines: BalanceLine[] }) {
    requireRight(user, 'opening_balances.add');
    // Single branch (owner, 16 Dec 2026): branch staff act only in
    // their one branch — a different client-sent branchId is refused.
    dto.branchId = resolveAccountBranch(user, dto.branchId);
    this.validateBalanceLines(dto);
    return this.db.withTenant(user.companyId, async (client) => {
      await assertReferencesLive(client, user.companyId, [
        ref('branch', dto.branchId), ...refs('party', dto.lines.map((l) => l.partyId)),
      ]);
      const branch = await this.branch(client, user.companyId, dto.branchId);
      await this.assertOwned(client, user.companyId, 'parties', dto.lines.map((l) => l.partyId), 'Party');
      await this.assertLineCounters(client, user, dto.branchId, dto.lines);
      this.checkAdjustmentRules(branch, !!dto.isAdjustment, dto.adjustmentReason);
      const doc = await client.query(
        `INSERT INTO opening_balance_documents (company_id, branch_id, as_of_date, is_adjustment, adjustment_reason, created_by)
         VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
        [user.companyId, dto.branchId, dto.asOfDate, !!dto.isAdjustment, dto.adjustmentReason ?? null, user.employeeId],
      );
      for (const line of dto.lines) {
        await client.query(
          'INSERT INTO opening_balance_lines (document_id, party_id, gold, amount, counter_id) VALUES ($1,$2,$3,$4,$5)',
          [doc.rows[0].id, line.partyId, line.gold, line.amount, line.counterId ?? null],
        );
      }
      await this.audit.log(client, {
        companyId: user.companyId, branchId: dto.branchId, employeeId: user.employeeId, sessionId: user.sessionId,
        deviceId: user.deviceId, entityTable: 'opening_balance_documents', entityId: doc.rows[0].id, action: 'create',
        newValue: `${dto.lines.length} lines as of ${dto.asOfDate}`,
      });
      return { id: doc.rows[0].id, status: 'draft' };
    });
  }

  async postBalanceDoc(user: AuthedUser, id: string) {
    requireRight(user, 'opening_balances.post');
    return this.db.withTenant(user.companyId, async (client) => {
      const docRes = await client.query('SELECT * FROM opening_balance_documents WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL FOR UPDATE', [id, user.companyId]);
      const doc = docRes.rows[0];
      if (!doc) throw new NotFoundException('Opening document not found');
      if (doc.status !== 'draft') throw new BadRequestException('Only a draft can be posted');
      const lineCount = await client.query(
        `SELECT COUNT(*)::int AS n FROM opening_balance_lines l
           JOIN opening_balance_documents d ON d.id = l.document_id AND d.company_id = $2
          WHERE l.document_id = $1`, [id, user.companyId]);
      if (lineCount.rows[0].n === 0) throw new BadRequestException('A document with no lines cannot be posted');
      const lines = await client.query(
        `SELECT l.party_id, l.gold, l.amount, l.counter_id FROM opening_balance_lines l
           JOIN opening_balance_documents d ON d.id = l.document_id AND d.company_id = $2
          WHERE l.document_id = $1`, [id, user.companyId]);
      await this.assertOwned(client, user.companyId, 'parties', lines.rows.map((l: any) => l.party_id), 'Party', false);
      await this.assertLineCounters(client, user, doc.branch_id,
        lines.rows.map((l: any) => ({ counterId: l.counter_id })));
      // Deleted-reference guard: branch + every line party, named together.
      await assertReferencesLive(client, user.companyId, [
        ref('branch', doc.branch_id), ...refs('party', lines.rows.map((l: any) => l.party_id)),
      ]);
      const branch = await this.branch(client, user.companyId, doc.branch_id);
      const year = new Date(doc.as_of_date).getFullYear();
      const numbers = await this.numbering.allocate(client, {
        companyId: user.companyId, branchId: doc.branch_id, branchCode: branch.code, docType: 'OB', year,
      });
      for (const line of lines.rows) {
        await this.posting.applyPartyDelta(client, user.companyId, line.party_id, line.gold, line.amount, {
          entityTable: 'opening_balance_documents', entityId: id, documentNo: numbers.companyDocNo, docDate: doc.as_of_date,
          branchId: doc.branch_id, counterId: line.counter_id ?? null,
          employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user),
          // No counter named: a plain employee's opening lands on
          // their own counter automatically (as opening stock
          // already did); a Manager entering branch openings
          // allocates to the branch default counter.
          preferEmployeeCounter: !mayUseAnyCounter(user),
        });
      }
      await client.query(
        'UPDATE opening_balance_documents SET status = $1, company_doc_no = $2, branch_serial_no = $3 WHERE id = $4 AND company_id = $5',
        ['posted', numbers.companyDocNo, numbers.branchSerialNo, id, user.companyId],
      );
      await this.audit.log(client, {
        companyId: user.companyId, branchId: doc.branch_id, employeeId: user.employeeId, sessionId: user.sessionId,
        deviceId: user.deviceId, entityTable: 'opening_balance_documents', entityId: id, action: 'post',
        documentNo: numbers.companyDocNo, newValue: numbers.branchSerialNo,
      });
      await this.maybeMarkBranchOpened(client, user.companyId, doc.branch_id);
      return { id, ...numbers };
    });
  }

  /**
   * REQ-150: record a single party's opening balance inline at party
   * creation — the same OB document, numbering, posting and audit as the
   * two-step Openings flow, executed on the caller's transaction client so
   * the party and its opening post or fail together. gold/amount arrive
   * SIGNED (positive = the party owes the shop). On an already-opened
   * branch the document is an Opening Adjustment with a system reason, per
   * the section 9.11 correction rule.
   */
  async recordPartyOpening(
    client: PoolClient,
    user: AuthedUser,
    input: { branchId: string; partyId: string; gold: string; amount: string; asOfDate: string; counterId?: string | null },
  ): Promise<{ companyDocNo: string; branchSerialNo: string }> {
    const branch = await this.branch(client, user.companyId, input.branchId);
    await this.assertOwned(client, user.companyId, 'parties', [input.partyId], 'Party');
    await this.assertLineCounters(client, user, input.branchId, [{ counterId: input.counterId }]);
    const isAdjustment = branch.is_opened;
    const doc = await client.query(
      `INSERT INTO opening_balance_documents (company_id, branch_id, as_of_date, is_adjustment, adjustment_reason, created_by)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [user.companyId, input.branchId, input.asOfDate, isAdjustment,
       isAdjustment ? 'Opening balance entered at party creation' : null, user.employeeId],
    );
    const docId: string = doc.rows[0].id;
    await client.query(
      'INSERT INTO opening_balance_lines (document_id, party_id, gold, amount, counter_id) VALUES ($1,$2,$3,$4,$5)',
      [docId, input.partyId, input.gold, input.amount, input.counterId ?? null],
    );
    const year = new Date(input.asOfDate).getFullYear();
    const numbers = await this.numbering.allocate(client, {
      companyId: user.companyId, branchId: input.branchId, branchCode: branch.code, docType: 'OB', year,
    });
    await this.posting.applyPartyDelta(client, user.companyId, input.partyId, input.gold, input.amount, {
      entityTable: 'opening_balance_documents', entityId: docId, documentNo: numbers.companyDocNo, docDate: input.asOfDate,
      branchId: input.branchId, counterId: input.counterId ?? null,
      employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user),
      // Party created at the employee's counter: an unnamed counter
      // is their assigned counter, else the branch default.
    });
    await client.query(
      'UPDATE opening_balance_documents SET status = $1, company_doc_no = $2, branch_serial_no = $3 WHERE id = $4 AND company_id = $5',
      ['posted', numbers.companyDocNo, numbers.branchSerialNo, docId, user.companyId],
    );
    await this.audit.log(client, {
      companyId: user.companyId, branchId: input.branchId, employeeId: user.employeeId, sessionId: user.sessionId,
      deviceId: user.deviceId, entityTable: 'opening_balance_documents', entityId: docId, action: 'post',
      documentNo: numbers.companyDocNo, newValue: `Party opening at creation (${numbers.branchSerialNo})`,
    });
    await this.maybeMarkBranchOpened(client, user.companyId, input.branchId);
    return numbers;
  }

  async createStockDoc(user: AuthedUser, dto: { branchId: string; asOfDate: string; isAdjustment?: boolean; adjustmentReason?: string; lines: StockLine[] }) {
    requireRight(user, 'opening_stock.add');
    // Single branch (owner, 16 Dec 2026): branch staff act only in
    // their one branch — a different client-sent branchId is refused.
    dto.branchId = resolveAccountBranch(user, dto.branchId);
    this.validateStockLines(dto);
    return this.db.withTenant(user.companyId, async (client) => {
      await assertReferencesLive(client, user.companyId, [
        ref('branch', dto.branchId), ...refs('product', dto.lines.map((l) => l.productId)),
      ]);
      const branch = await this.branch(client, user.companyId, dto.branchId);
      await this.assertOwned(client, user.companyId, 'products', dto.lines.map((l) => l.productId), 'Product');
      await this.assertLineCounters(client, user, dto.branchId, dto.lines);
      this.checkAdjustmentRules(branch, !!dto.isAdjustment, dto.adjustmentReason);
      const doc = await client.query(
        `INSERT INTO opening_stock_documents (company_id, branch_id, as_of_date, is_adjustment, adjustment_reason, created_by)
         VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
        [user.companyId, dto.branchId, dto.asOfDate, !!dto.isAdjustment, dto.adjustmentReason ?? null, user.employeeId],
      );
      for (const line of dto.lines) {
        await client.query(
          'INSERT INTO opening_stock_lines (document_id, product_id, qty, weight, counter_id) VALUES ($1,$2,$3,$4,$5)',
          [doc.rows[0].id, line.productId, line.qty, line.weight, line.counterId ?? null],
        );
      }
      await this.audit.log(client, {
        companyId: user.companyId, branchId: dto.branchId, employeeId: user.employeeId, sessionId: user.sessionId,
        deviceId: user.deviceId, entityTable: 'opening_stock_documents', entityId: doc.rows[0].id, action: 'create',
        newValue: `${dto.lines.length} lines as of ${dto.asOfDate}`,
      });
      return { id: doc.rows[0].id, status: 'draft' };
    });
  }

  async postStockDoc(user: AuthedUser, id: string) {
    requireRight(user, 'opening_stock.post');
    return this.db.withTenant(user.companyId, async (client) => {
      const docRes = await client.query('SELECT * FROM opening_stock_documents WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL FOR UPDATE', [id, user.companyId]);
      const doc = docRes.rows[0];
      if (!doc) throw new NotFoundException('Opening document not found');
      if (doc.status !== 'draft') throw new BadRequestException('Only a draft can be posted');
      const lineCount = await client.query(
        `SELECT COUNT(*)::int AS n FROM opening_stock_lines l
           JOIN opening_stock_documents d ON d.id = l.document_id AND d.company_id = $2
          WHERE l.document_id = $1`, [id, user.companyId]);
      if (lineCount.rows[0].n === 0) throw new BadRequestException('A document with no lines cannot be posted');
      const lines = await client.query(
        `SELECT l.product_id, l.qty, l.weight, l.counter_id FROM opening_stock_lines l
           JOIN opening_stock_documents d ON d.id = l.document_id AND d.company_id = $2
          WHERE l.document_id = $1`, [id, user.companyId]);
      await this.assertOwned(client, user.companyId, 'products', lines.rows.map((l: any) => l.product_id), 'Product', false);
      await this.assertLineCounters(client, user, doc.branch_id,
        lines.rows.map((l: any) => ({ counterId: l.counter_id })));
      await assertReferencesLive(client, user.companyId, [
        ref('branch', doc.branch_id), ...refs('product', lines.rows.map((l: any) => l.product_id)),
      ]);
      const branch = await this.branch(client, user.companyId, doc.branch_id);
      const year = new Date(doc.as_of_date).getFullYear();
      const numbers = await this.numbering.allocate(client, {
        companyId: user.companyId, branchId: doc.branch_id, branchCode: branch.code, docType: 'OS', year,
      });
      for (const line of lines.rows) {
        await this.posting.applyStockDelta(client, user.companyId, doc.branch_id, line.product_id, line.qty, line.weight, {
          counterId: line.counter_id ?? null,
          employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user),
          // No counter named: a plain employee's opening/adjustment
          // lands on their own counter; a Manager entering branch
          // openings allocates to the branch default counter.
          // Either way the branch/company total is preserved.
          preferEmployeeCounter: !mayUseAnyCounter(user),
        });
      }
      await client.query(
        'UPDATE opening_stock_documents SET status = $1, company_doc_no = $2, branch_serial_no = $3 WHERE id = $4 AND company_id = $5',
        ['posted', numbers.companyDocNo, numbers.branchSerialNo, id, user.companyId],
      );
      await this.audit.log(client, {
        companyId: user.companyId, branchId: doc.branch_id, employeeId: user.employeeId, sessionId: user.sessionId,
        deviceId: user.deviceId, entityTable: 'opening_stock_documents', entityId: id, action: 'post',
        documentNo: numbers.companyDocNo, newValue: numbers.branchSerialNo,
      });
      await this.maybeMarkBranchOpened(client, user.companyId, doc.branch_id);
      return { id, ...numbers };
    });
  }

  private async maybeMarkBranchOpened(client: PoolClient, companyId: string, branchId: string) {
    const res = await client.query(
      `SELECT (EXISTS (SELECT 1 FROM opening_balance_documents WHERE branch_id = $1 AND company_id = $2 AND status = 'posted')) AS has_ob,
              (EXISTS (SELECT 1 FROM opening_stock_documents   WHERE branch_id = $1 AND company_id = $2 AND status = 'posted')) AS has_os`,
      [branchId, companyId],
    );
    if (res.rows[0].has_ob && res.rows[0].has_os) {
      await client.query('UPDATE branches SET is_opened = true WHERE id = $1 AND company_id = $2', [branchId, companyId]);
    }
  }

  async listBalanceDocs(user: AuthedUser, filter: { branchId?: string; status?: string; deleted?: boolean } = {}) {
    requireRight(user, 'opening_balances.view');
    const branchId = branchScopeForList(user, filter.branchId);
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT d.id, d.branch_id, d.company_doc_no, d.branch_serial_no, d.as_of_date, d.status, d.is_adjustment,
                d.deleted_at, d.delete_reason,
                (SELECT COUNT(*) FROM opening_balance_lines l WHERE l.document_id = d.id) AS line_count,
                COALESCE(-(SELECT SUM(l.gold) FROM opening_balance_lines l WHERE l.document_id = d.id), 0) AS total_gold,
                COALESCE(-(SELECT SUM(l.amount) FROM opening_balance_lines l WHERE l.document_id = d.id), 0) AS total_amount
           FROM opening_balance_documents d
          WHERE d.company_id = $4
            AND ($3::boolean AND d.deleted_at IS NOT NULL OR NOT $3::boolean AND d.deleted_at IS NULL)
            AND ($1::uuid IS NULL OR d.branch_id = $1) AND ($2::text IS NULL OR d.status = $2)
          ORDER BY d.created_at DESC`,
        [branchId, filter.status ?? null, !!filter.deleted, user.companyId],
      );
      return res.rows;
    });
  }

  async listStockDocs(user: AuthedUser, filter: { branchId?: string; status?: string; deleted?: boolean } = {}) {
    requireRight(user, 'opening_stock.view');
    const branchId = branchScopeForList(user, filter.branchId);
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT d.id, d.branch_id, d.company_doc_no, d.branch_serial_no, d.as_of_date, d.status, d.is_adjustment,
                d.deleted_at, d.delete_reason,
                (SELECT COUNT(*) FROM opening_stock_lines l WHERE l.document_id = d.id) AS line_count,
                COALESCE((SELECT SUM(l.qty) FROM opening_stock_lines l WHERE l.document_id = d.id), 0) AS total_qty,
                COALESCE((SELECT SUM(l.weight) FROM opening_stock_lines l WHERE l.document_id = d.id), 0) AS total_weight
           FROM opening_stock_documents d
          WHERE d.company_id = $4
            AND ($3::boolean AND d.deleted_at IS NOT NULL OR NOT $3::boolean AND d.deleted_at IS NULL)
            AND ($1::uuid IS NULL OR d.branch_id = $1) AND ($2::text IS NULL OR d.status = $2)
          ORDER BY d.created_at DESC`,
        [branchId, filter.status ?? null, !!filter.deleted, user.companyId],
      );
      return res.rows;
    });
  }

  // ---- DC.1: view-one with lines, draft edit, draft delete/restore ----
  // Posted opening documents are never edited or deleted (spec 5A pattern):
  // a posted opening is corrected by a dated Opening Adjustment.

  async getBalanceDoc(user: AuthedUser, id: string) {
    requireRight(user, 'opening_balances.view');
    return this.db.withTenant(user.companyId, async (client) => {
      const doc = await client.query('SELECT * FROM opening_balance_documents WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL', [id, user.companyId]);
      if (!doc.rows[0]) throw new NotFoundException('Opening document not found');
      const lines = await client.query(
        `SELECT l.id, l.party_id, p.name AS party_name, l.gold, l.amount,
                l.counter_id, c.name AS counter_name
           FROM opening_balance_lines l
           JOIN opening_balance_documents d ON d.id = l.document_id AND d.company_id = $2
           JOIN parties p ON p.id = l.party_id AND p.company_id = d.company_id
           LEFT JOIN cash_counters c ON c.id = l.counter_id AND c.company_id = d.company_id
          WHERE l.document_id = $1 ORDER BY l.id`,
        [id, user.companyId],
      );
      const totals = await client.query(
        `SELECT COALESCE(-SUM(l.gold),0) AS gold, COALESCE(-SUM(l.amount),0) AS amount
           FROM opening_balance_lines l
           JOIN opening_balance_documents d ON d.id = l.document_id AND d.company_id = $2
          WHERE l.document_id = $1`,
        [id, user.companyId],
      );
      return {
        ...doc.rows[0],
        lines: lines.rows.map((l: any) => ({ ...l, gold: negateOpeningFigure(l.gold), amount: negateOpeningFigure(l.amount) })),
        totals: totals.rows[0],
      };
    });
  }

  async getStockDoc(user: AuthedUser, id: string) {
    requireRight(user, 'opening_stock.view');
    return this.db.withTenant(user.companyId, async (client) => {
      const doc = await client.query('SELECT * FROM opening_stock_documents WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL', [id, user.companyId]);
      if (!doc.rows[0]) throw new NotFoundException('Opening document not found');
      const lines = await client.query(
        `SELECT l.id, l.product_id, p.name AS product_name, p.sku AS product_sku, l.qty, l.weight,
                l.counter_id, c.name AS counter_name
           FROM opening_stock_lines l
           JOIN opening_stock_documents d ON d.id = l.document_id AND d.company_id = $2
           JOIN products p ON p.id = l.product_id AND p.company_id = d.company_id
           LEFT JOIN cash_counters c ON c.id = l.counter_id AND c.company_id = d.company_id
          WHERE l.document_id = $1 ORDER BY l.id`,
        [id, user.companyId],
      );
      const totals = await client.query(
        `SELECT COALESCE(SUM(l.qty),0) AS qty, COALESCE(SUM(l.weight),0) AS weight
           FROM opening_stock_lines l
           JOIN opening_stock_documents d ON d.id = l.document_id AND d.company_id = $2
          WHERE l.document_id = $1`,
        [id, user.companyId],
      );
      return { ...doc.rows[0], lines: lines.rows, totals: totals.rows[0] };
    });
  }

  private async loadDraft(client: PoolClient, companyId: string, table: 'opening_balance_documents' | 'opening_stock_documents', id: string) {
    const doc = await client.query(`SELECT * FROM ${table} WHERE id = $1 AND company_id = $2 FOR UPDATE`, [id, companyId]);
    if (!doc.rows[0] || doc.rows[0].deleted_at) throw new NotFoundException('Opening document not found');
    if (doc.rows[0].status !== 'draft') {
      throw new BadRequestException('Only a draft can be changed — a posted opening is corrected with an Opening Adjustment');
    }
    return doc.rows[0];
  }

  async updateBalanceDoc(user: AuthedUser, id: string, dto: { asOfDate: string; isAdjustment?: boolean; adjustmentReason?: string; lines: BalanceLine[] }) {
    requireRight(user, 'opening_balances.edit');
    this.validateBalanceLines(dto);
    return this.db.withTenant(user.companyId, async (client) => {
      const doc = await this.loadDraft(client, user.companyId, 'opening_balance_documents', id);
      await this.assertOwned(client, user.companyId, 'parties', dto.lines.map((l) => l.partyId), 'Party');
      await this.assertLineCounters(client, user, doc.branch_id, dto.lines);
      const branch = await this.branch(client, user.companyId, doc.branch_id);
      this.checkAdjustmentRules(branch, !!dto.isAdjustment, dto.adjustmentReason);
      await client.query(
        'UPDATE opening_balance_documents SET as_of_date = $2, is_adjustment = $3, adjustment_reason = $4 WHERE id = $1 AND company_id = $5',
        [id, dto.asOfDate, !!dto.isAdjustment, dto.adjustmentReason ?? null, user.companyId],
      );
      await client.query(
        `DELETE FROM opening_balance_lines l USING opening_balance_documents d
          WHERE l.document_id = $1 AND d.id = l.document_id AND d.company_id = $2`, [id, user.companyId]);
      for (const line of dto.lines) {
        await client.query(
          'INSERT INTO opening_balance_lines (document_id, party_id, gold, amount, counter_id) VALUES ($1,$2,$3,$4,$5)',
          [id, line.partyId, line.gold, line.amount, line.counterId ?? null],
        );
      }
      await this.audit.log(client, {
        companyId: user.companyId, branchId: doc.branch_id, employeeId: user.employeeId, sessionId: user.sessionId,
        deviceId: user.deviceId, entityTable: 'opening_balance_documents', entityId: id, action: 'update',
        newValue: `draft edited: ${dto.lines.length} lines as of ${dto.asOfDate}`,
      });
      return { id, status: 'draft' };
    });
  }

  async updateStockDoc(user: AuthedUser, id: string, dto: { asOfDate: string; isAdjustment?: boolean; adjustmentReason?: string; lines: StockLine[] }) {
    requireRight(user, 'opening_stock.edit');
    this.validateStockLines(dto);
    return this.db.withTenant(user.companyId, async (client) => {
      const doc = await this.loadDraft(client, user.companyId, 'opening_stock_documents', id);
      await this.assertOwned(client, user.companyId, 'products', dto.lines.map((l) => l.productId), 'Product');
      await this.assertLineCounters(client, user, doc.branch_id, dto.lines);
      const branch = await this.branch(client, user.companyId, doc.branch_id);
      this.checkAdjustmentRules(branch, !!dto.isAdjustment, dto.adjustmentReason);
      await client.query(
        'UPDATE opening_stock_documents SET as_of_date = $2, is_adjustment = $3, adjustment_reason = $4 WHERE id = $1 AND company_id = $5',
        [id, dto.asOfDate, !!dto.isAdjustment, dto.adjustmentReason ?? null, user.companyId],
      );
      await client.query(
        `DELETE FROM opening_stock_lines l USING opening_stock_documents d
          WHERE l.document_id = $1 AND d.id = l.document_id AND d.company_id = $2`, [id, user.companyId]);
      for (const line of dto.lines) {
        await client.query(
          'INSERT INTO opening_stock_lines (document_id, product_id, qty, weight, counter_id) VALUES ($1,$2,$3,$4,$5)',
          [id, line.productId, line.qty, line.weight, line.counterId ?? null],
        );
      }
      await this.audit.log(client, {
        companyId: user.companyId, branchId: doc.branch_id, employeeId: user.employeeId, sessionId: user.sessionId,
        deviceId: user.deviceId, entityTable: 'opening_stock_documents', entityId: id, action: 'update',
        newValue: `draft edited: ${dto.lines.length} lines as of ${dto.asOfDate}`,
      });
      return { id, status: 'draft' };
    });
  }

  async deleteBalanceDoc(user: AuthedUser, id: string, reason: string) {
    return this.deleteDoc(user, 'opening_balance_documents', 'opening_balances', id, reason);
  }
  async deleteStockDoc(user: AuthedUser, id: string, reason: string) {
    return this.deleteDoc(user, 'opening_stock_documents', 'opening_stock', id, reason);
  }
  async restoreBalanceDoc(user: AuthedUser, id: string) {
    return this.restoreDoc(user, 'opening_balance_documents', 'opening_balances', id);
  }
  async restoreStockDoc(user: AuthedUser, id: string) {
    return this.restoreDoc(user, 'opening_stock_documents', 'opening_stock', id);
  }

  private async deleteDoc(user: AuthedUser, table: 'opening_balance_documents' | 'opening_stock_documents', page: 'opening_balances' | 'opening_stock', id: string, reason: string) {
    requireRight(user, `${page}.delete`);
    if (!reason?.trim()) throw new BadRequestException('A reason is required to delete a document');
    return this.db.withTenant(user.companyId, async (client) => {
      const doc = await this.loadDraft(client, user.companyId, table, id);
      await client.query(
        `UPDATE ${table} SET deleted_at = now(), deleted_by = $2, delete_reason = $3 WHERE id = $1 AND company_id = $4`,
        [id, user.employeeId, reason, user.companyId],
      );
      await this.audit.log(client, {
        companyId: user.companyId, branchId: doc.branch_id, employeeId: user.employeeId, sessionId: user.sessionId,
        deviceId: user.deviceId, entityTable: table, entityId: id, action: 'delete', newValue: reason,
      });
      return { id, deleted: true };
    });
  }

  private async restoreDoc(user: AuthedUser, table: 'opening_balance_documents' | 'opening_stock_documents', page: 'opening_balances' | 'opening_stock', id: string) {
    requireRight(user, `${page}.restore`);
    return this.db.withTenant(user.companyId, async (client) => {
      const doc = await client.query(`SELECT * FROM ${table} WHERE id = $1 AND company_id = $2 FOR UPDATE`, [id, user.companyId]);
      if (!doc.rows[0] || !doc.rows[0].deleted_at) throw new NotFoundException('Deleted opening document not found');
      await assertReferencesLive(client, user.companyId, [
        ref('branch', doc.rows[0].branch_id),
        ...(await lineReferences(client,
          table === 'opening_balance_documents' ? 'opening_balance_lines' : 'opening_stock_lines',
          id, table === 'opening_balance_documents' ? 'party' : 'product',
          table === 'opening_balance_documents' ? 'party_id' : 'product_id')),
      ]);
      await client.query(
        `UPDATE ${table} SET deleted_at = NULL, deleted_by = NULL, delete_reason = NULL WHERE id = $1 AND company_id = $2`,
        [id, user.companyId],
      );
      await this.audit.log(client, {
        companyId: user.companyId, branchId: doc.rows[0].branch_id, employeeId: user.employeeId, sessionId: user.sessionId,
        deviceId: user.deviceId, entityTable: table, entityId: id, action: 'restore',
      });
      return { id, restored: true };
    });
  }
}
