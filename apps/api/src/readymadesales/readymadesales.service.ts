import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { AuditService } from '../audit/audit.service';
import { NumberingService } from '../numbering/numbering.service';
import { PostingService } from '../posting/posting.service';
import { computeSaleLine, saleTotals, SaleLineComputed } from '../posting/ready-made-sale.formula';
import { dAdd, dDiv, dIsNegative, dMul, dNeg, dSub, MONEY_SCALE } from '../posting/dec';
import { appendGoldRateAuditNote, resolveBranchGoldRate } from '../common/branch-gold-rate';
import { AuthedUser } from '../auth/auth.types';
import { hasRight, requireRight } from '../auth/rights';
import { branchScopeForList, resolveAccountBranch } from '../auth/branch-resolution';
import { assertCounterSessionLive, assertReferencesLive, lineReferences, ref, refs } from '../posting/deleted-reference.guard';
import { assertOwnCounterSession, mayUseAnyCounter } from '../counters/counter-binding';
import { vDocDate, vNonNeg, vPositive, vPurity96 } from '../common/validate';

/**
 * Sales (spec section 9.2) + Return (section 5A) and Stock Items
 * (Tags) — separate pages, separate grants (owner, 17 Dec 2026),
 * one ready_made_sales package module. Stock-item actions need
 * stock_items.<action>, sale actions sales.<action>; the one bridge
 * is the tag picker a sale needs (sales.create/add reads minimal
 * picker fields, never the Stock Items page). Tagging an item
 * brings it into branch stock (qty 1 at its gross weight); selling
 * marks the tag sold — a tag can never sell twice — and any
 * shortfall becomes a receivable on the customer's balance.
 * Counter-wise inventory (24 Dec 2026, migration 0079): a tag
 * belongs to one counter (dto.counterId, else the creator's
 * assigned counter, else the branch default). A sale deducts the
 * tag's counter only — a session on another counter is refused,
 * transfer the tag first (approved counter stock transfer) — and
 * the sale Return restores the same counter. Editing a tag never
 * moves it between counters.
 */
@Injectable()
export class ReadyMadeSalesService {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
    private readonly numbering: NumberingService,
    private readonly posting: PostingService,
  ) {}

  private ctx(user: AuthedUser, table: string) {
    return {
      companyId: user.companyId, employeeId: user.employeeId, sessionId: user.sessionId,
      deviceId: user.deviceId, entityTable: table,
    };
  }

  // Tenant isolation: RLS is enabled but not FORCEd and the API connects as
  // table owner, so only explicit company_id predicates isolate tenants.
  // Every read/write below is scoped to user.companyId, and every foreign
  // key taken from the caller is asserted to belong to that company.
  private async assertBranchOwned(client: any, companyId: string, branchId: string): Promise<string> {
    await assertReferencesLive(client, companyId, [ref('branch', branchId)]);
    const res = await client.query(
      'SELECT code FROM branches WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL', [branchId, companyId]);
    if (!res.rows[0]) throw new BadRequestException('Branch not found');
    return res.rows[0].code;
  }
  private async assertProductOwned(client: any, companyId: string, productId: string) {
    await assertReferencesLive(client, companyId, [ref('product', productId)]);
    const res = await client.query(
      'SELECT id FROM products WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL', [productId, companyId]);
    if (!res.rows[0]) throw new BadRequestException('Product not found');
  }
  private async assertPartyOwned(client: any, companyId: string, partyId?: string | null) {
    if (!partyId) return;
    await assertReferencesLive(client, companyId, [ref('party', partyId)]);
    const res = await client.query(
      'SELECT id FROM parties WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL', [partyId, companyId]);
    if (!res.rows[0]) throw new BadRequestException('Customer not found');
  }
  private async assertCounterSessionOwned(client: any, user: AuthedUser, sessionId?: string | null, branchId?: string) {
    if (!sessionId) return;
    const companyId = user.companyId;
    await assertCounterSessionLive(client, companyId, sessionId);
    await assertOwnCounterSession(client, user, sessionId);
    const res = await client.query(
      'SELECT id FROM counter_sessions WHERE id = $1 AND company_id = $2 AND ($3::uuid IS NULL OR branch_id = $3)',
      [sessionId, companyId, branchId ?? null]);
    if (!res.rows[0]) throw new BadRequestException('Counter session not found');
  }

  // ---------------- Tagged stock items ----------------
  async createTag(user: AuthedUser, dto: any) {
    requireRight(user, 'stock_items.add');
    // Single branch (owner, 16 Dec 2026): branch staff act only in
    // their one branch — a different client-sent branchId is refused.
    dto.branchId = resolveAccountBranch(user, dto.branchId);
    // REQ-125 tagging rules: gross/net weights > 0 with net <= gross,
    // purity on the 96 scale, labour/stone charges >= 0.
    const grossWeight = vPositive(dto.grossWeight, 'Gross weight');
    const netWeight = vPositive(dto.netWeight, 'Net weight');
    if (dIsNegative(dSub(grossWeight, netWeight, 10), 10)) {
      throw new BadRequestException('Net weight cannot be more than Gross weight');
    }
    const purity = vPurity96(dto.purity, 'Purity');
    const labour = vNonNeg(dto.labour, 'Labour');
    const stoneCharges = vNonNeg(dto.stoneCharges, 'Stone charges');
    return this.db.withTenant(user.companyId, async (client) => {
      const branchCode = await this.assertBranchOwned(client, user.companyId, dto.branchId);
      await this.assertProductOwned(client, user.companyId, dto.productId);
      let tagNo: string = dto.tagNo;
      if (!tagNo) {
        const numbers = await this.numbering.allocate(client, {
          companyId: user.companyId, branchId: dto.branchId, branchCode,
          docType: 'TAG', year: new Date().getFullYear(),
        });
        tagNo = numbers.companyDocNo;
      }
      // Stock first: posting resolves/gates the counter (named
      // counter must be this branch's and, for a plain employee,
      // their own; unnamed = assigned counter, else branch
      // default) and the tag is stored on that same counter.
      const where = await this.posting.applyStockDelta(
        client, user.companyId, dto.branchId, dto.productId, '1', grossWeight,
        { counterId: dto.counterId ?? null, employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user) },
      );
      const res = await client.query(
        `INSERT INTO stock_items (company_id, branch_id, counter_id, product_id, tag_no, gross_weight, net_weight, purity,
                                  labour, stone_charges, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
        [user.companyId, dto.branchId, where?.counterId ?? dto.counterId ?? null, dto.productId, tagNo, grossWeight, netWeight, purity,
         labour, stoneCharges, user.employeeId],
      );
      const id: string = res.rows[0].id;
      await this.audit.log(client, { ...this.ctx(user, 'stock_items'), branchId: dto.branchId, entityId: id, action: 'create', newValue: `tag ${tagNo}` });
      return { id, tagNo, status: 'in_stock', counterId: where?.counterId ?? dto.counterId ?? null };
    });
  }

  /** Stock Items list (stock_items.view) — or, in picker mode, the
   *  minimal tag list a sale needs: a sales-only user
   *  (sales.create/add, no stock_items.*) may pick a tag to sell,
   *  with picker fields only and never deleted items. */
  async listItems(user: AuthedUser, requestedBranchId?: string, status?: string, deleted = false, picker = false) {
    if (picker) {
      if (!hasRight(user, 'stock_items.view') && !hasRight(user, 'sales.create') && !hasRight(user, 'sales.add')) {
        requireRight(user, 'sales.create'); // throws the named missing right (Owner: operations refused)
      }
    } else {
      requireRight(user, 'stock_items.view');
    }
    const branchId = branchScopeForList(user, requestedBranchId);
    const columns = picker
      ? `i.id, i.branch_id, i.counter_id, c.name AS counter_name, i.product_id, i.tag_no, i.gross_weight, i.net_weight,
         i.purity, i.labour, i.stone_charges, i.status, p.name AS product_name`
      : 'i.*, p.name AS product_name, c.name AS counter_name, b.name AS branch_name';
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT ${columns} FROM stock_items i
           JOIN products p ON p.id = i.product_id AND p.company_id = i.company_id
           LEFT JOIN cash_counters c ON c.id = i.counter_id AND c.company_id = i.company_id
           LEFT JOIN branches b ON b.id = i.branch_id AND b.company_id = i.company_id
          WHERE i.company_id = $4
            AND ($3::boolean AND i.deleted_at IS NOT NULL OR NOT $3::boolean AND i.deleted_at IS NULL)
            AND ($1::uuid IS NULL OR i.branch_id = $1)
            AND ($2::text IS NULL OR i.status = $2)
          ORDER BY i.created_at DESC LIMIT 10000`,
        [branchId, status ?? null, picker ? false : deleted, user.companyId],
      );
      return res.rows;
    });
  }

  async getItem(user: AuthedUser, id: string) {
    requireRight(user, 'stock_items.view');
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT i.*, p.name AS product_name, c.name AS counter_name, b.name AS branch_name
           FROM stock_items i
           JOIN products p ON p.id = i.product_id AND p.company_id = i.company_id
           LEFT JOIN cash_counters c ON c.id = i.counter_id AND c.company_id = i.company_id
           LEFT JOIN branches b ON b.id = i.branch_id AND b.company_id = i.company_id
          WHERE i.id = $1 AND i.company_id = $2 AND i.deleted_at IS NULL`, [id, user.companyId]);
      if (!res.rows[0]) throw new NotFoundException('Stock item not found');
      return res.rows[0];
    });
  }

  /** Edit a tagged item (stock_items.edit). Only an in-stock item:
   *  a sold item's figures are settled by its sale (correction is
   *  the sale's Return). A product/branch/gross-weight change moves
   *  the tagging stock delta with it, through the posting service. */
  async updateItem(user: AuthedUser, id: string, dto: any) {
    requireRight(user, 'stock_items.edit');
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query('SELECT * FROM stock_items WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL FOR UPDATE', [id, user.companyId]);
      const item = res.rows[0];
      if (!item) throw new NotFoundException('Stock item not found');
      if (item.status !== 'in_stock') throw new BadRequestException('Only an in-stock item can be edited — a sold item is corrected by returning its sale');
      const branchId = dto.branchId ? resolveAccountBranch(user, dto.branchId) : item.branch_id;
      const productId = dto.productId ?? item.product_id;
      const tagNo = dto.tagNo?.trim() ? dto.tagNo.trim() : item.tag_no;
      const grossWeight = vPositive(dto.grossWeight ?? item.gross_weight, 'Gross weight');
      const netWeight = vPositive(dto.netWeight ?? item.net_weight, 'Net weight');
      if (dIsNegative(dSub(grossWeight, netWeight, 10), 10)) {
        throw new BadRequestException('Net weight cannot be more than Gross weight');
      }
      const purity = vPurity96(dto.purity ?? item.purity, 'Purity');
      const labour = vNonNeg(dto.labour ?? item.labour, 'Labour');
      const stoneCharges = vNonNeg(dto.stoneCharges ?? item.stone_charges, 'Stone charges');
      await this.assertBranchOwned(client, user.companyId, branchId);
      await this.assertProductOwned(client, user.companyId, productId);
      // A tag moves counter only through an approved counter stock
      // transfer — an edit naming another counter in the same
      // branch is refused, never a silent move.
      if (branchId === item.branch_id && dto.counterId !== undefined
        && (dto.counterId ?? null) !== (item.counter_id ?? null)) {
        throw new BadRequestException(
          'A stock item moves to another counter only through an approved counter stock transfer');
      }
      const stockMoved = branchId !== item.branch_id || productId !== item.product_id
        || String(grossWeight) !== String(item.gross_weight);
      let counterId: string | null = item.counter_id ?? null;
      if (stockMoved) {
        // Out of the tag's own counter (a plain employee editing
        // another counter's tag is refused by the posting gate).
        await this.posting.applyStockDelta(
          client, user.companyId, item.branch_id, item.product_id, '-1', dNeg(item.gross_weight, 3),
          { counterId: item.counter_id ?? null, employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user) },
        );
        // Back in on the same counter; a branch change re-allocates
        // to the named/assigned/default counter of the new branch.
        const where = await this.posting.applyStockDelta(
          client, user.companyId, branchId, productId, '1', grossWeight,
          branchId === item.branch_id
            ? { counterId: item.counter_id ?? null, employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user) }
            : { counterId: dto.counterId ?? null, employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user) },
        );
        counterId = where?.counterId ?? counterId;
      }
      await client.query(
        `UPDATE stock_items SET branch_id = $2, counter_id = $3, product_id = $4, tag_no = $5, gross_weight = $6,
                net_weight = $7, purity = $8, labour = $9, stone_charges = $10
          WHERE id = $1 AND company_id = $11`,
        [id, branchId, counterId, productId, tagNo, grossWeight, netWeight, purity, labour, stoneCharges, user.companyId]);
      await this.audit.log(client, { ...this.ctx(user, 'stock_items'), branchId, entityId: id, action: 'update', newValue: `tag ${tagNo}` });
      return { id, tagNo, status: item.status };
    });
  }

  /** Soft-delete a tagged item (DC.4 leftover, added with TX.5 as a pair
   * with restoreItem). Only an in-stock item can be deleted: its tagging
   * stock (+1 pc at gross weight) is reversed. A sold item's correction is
   * the sale's Return, never a delete. */
  async deleteItem(user: AuthedUser, id: string, reason: string) {
    requireRight(user, 'stock_items.delete');
    if (!reason?.trim()) throw new BadRequestException('A reason is required to delete a stock item');
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query('SELECT * FROM stock_items WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL FOR UPDATE', [id, user.companyId]);
      const item = res.rows[0];
      if (!item) throw new NotFoundException('Stock item not found');
      if (item.status !== 'in_stock') throw new BadRequestException('Only an in-stock item can be deleted — a sold item is corrected by returning its sale');
      await client.query('UPDATE stock_items SET deleted_at = now(), deleted_by = $2, delete_reason = $3 WHERE id = $1 AND company_id = $4', [id, user.employeeId, reason, user.companyId]);
      await this.posting.applyStockDelta(
        client, user.companyId, item.branch_id, item.product_id, '-1', dNeg(item.gross_weight, 3),
        { counterId: item.counter_id ?? null, employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user) },
      );
      await this.audit.log(client, { ...this.ctx(user, 'stock_items'), branchId: item.branch_id, entityId: id, action: 'delete', newValue: reason });
      return { id, deleted: true };
    });
  }

  /** Restore a soft-deleted tagged item: re-applies the tagging stock that
   * deleteItem reversed. Sold items never reach here (they cannot be
   * deleted), but the guard stays as a safety net. */
  async restoreItem(user: AuthedUser, id: string) {
    requireRight(user, 'stock_items.restore');
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query('SELECT * FROM stock_items WHERE id = $1 AND company_id = $2 FOR UPDATE', [id, user.companyId]);
      const item = res.rows[0];
      if (!item || !item.deleted_at) throw new NotFoundException('Deleted stock item not found');
      if (item.status === 'sold') throw new BadRequestException('A sold item cannot be restored — its stock was settled by the sale');
      await assertReferencesLive(client, user.companyId, [ref('branch', item.branch_id), ref('product', item.product_id)]);
      await client.query('UPDATE stock_items SET deleted_at = NULL, deleted_by = NULL, delete_reason = NULL WHERE id = $1 AND company_id = $2', [id, user.companyId]);
      await this.posting.applyStockDelta(
        client, user.companyId, item.branch_id, item.product_id, '1', item.gross_weight,
        { counterId: item.counter_id ?? null, employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user) },
      );
      await this.audit.log(client, { ...this.ctx(user, 'stock_items'), branchId: item.branch_id, entityId: id, action: 'restore', newValue: `tag ${item.tag_no}` });
      return { id, restored: true };
    });
  }

  /** Tag lookup: full row on stock_items.view; a sales-only user
   *  scanning a tag into a sale (sales.create/add) gets the picker
   *  fields only. A stock-only user gains no sale from this. */
  async getByTag(user: AuthedUser, tagNo: string) {
    const full = hasRight(user, 'stock_items.view');
    if (!full && !hasRight(user, 'sales.create') && !hasRight(user, 'sales.add')) {
      requireRight(user, 'stock_items.view'); // throws the named missing right
    }
    const columns = full
      ? 'i.*, p.name AS product_name, c.name AS counter_name, b.name AS branch_name'
      : `i.id, i.branch_id, i.counter_id, c.name AS counter_name, i.product_id, i.tag_no, i.gross_weight, i.net_weight,
         i.purity, i.labour, i.stone_charges, i.status, p.name AS product_name`;
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT ${columns} FROM stock_items i
           JOIN products p ON p.id = i.product_id AND p.company_id = i.company_id
           LEFT JOIN cash_counters c ON c.id = i.counter_id AND c.company_id = i.company_id
           LEFT JOIN branches b ON b.id = i.branch_id AND b.company_id = i.company_id
          WHERE i.tag_no = $1 AND i.company_id = $2 AND i.deleted_at IS NULL`, [tagNo, user.companyId]);
      if (!res.rows[0]) throw new NotFoundException('Tag not found');
      return res.rows[0];
    });
  }

  // ---------------- Sales ----------------
  /** Create-time line computation, shared by create and draft edit (DC.2):
   *  each line is priced off its tagged stock item by the sale formula. */
  private async computeLines(client: any, companyId: string, branchId: string, rawLines: any[], goldRate: string, counterSessionId?: string | null): Promise<SaleLineComputed[]> {
    if (!rawLines || rawLines.length === 0) throw new BadRequestException('A sale needs at least one tag');
    await assertReferencesLive(client, companyId, refs('tag', rawLines.map((l: any) => l.stockItemId)));
    // Counter-wise stock: a sale on one counter cannot sell another
    // counter's tag — transfer it first (approved stock transfer).
    let sessionCounterId: string | null = null;
    if (counterSessionId) {
      const ses = await client.query(
        'SELECT counter_id FROM counter_sessions WHERE id = $1 AND company_id = $2',
        [counterSessionId, companyId]);
      sessionCounterId = ses.rows[0]?.counter_id ?? null;
    }
    const computed: SaleLineComputed[] = [];
    for (const line of rawLines) {
      const item = await client.query('SELECT * FROM stock_items WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL', [line.stockItemId, companyId]);
      if (!item.rows[0]) throw new BadRequestException(`Tag not found: ${line.stockItemId}`);
      if (item.rows[0].branch_id !== branchId) throw new BadRequestException(`Tag ${item.rows[0].tag_no} belongs to another branch`);
      if (sessionCounterId && item.rows[0].counter_id && item.rows[0].counter_id !== sessionCounterId) {
        throw new BadRequestException(
          `Tag ${item.rows[0].tag_no} belongs to another counter — transfer it to this counter first (approved counter stock transfer)`);
      }
      // REQ-125: line discount >= 0 and never more than the line's gold
      // value + labour + stones (checked on the priced line).
      const discount = vNonNeg(line.discount, 'Discount');
      const priced = computeSaleLine({
        stockItemId: item.rows[0].id, tagNo: item.rows[0].tag_no,
        netWeight: item.rows[0].net_weight, purity: item.rows[0].purity,
        goldRate, labour: item.rows[0].labour, stoneCharges: item.rows[0].stone_charges,
        discount,
      });
      const cap = dAdd(dAdd(priced.goldValue, priced.labour, MONEY_SCALE), priced.stoneCharges, MONEY_SCALE);
      if (dIsNegative(dSub(cap, discount, 10), 10)) {
        throw new BadRequestException(`Discount on tag ${item.rows[0].tag_no} cannot be more than the line's gold value + labour + stones (${cap})`);
      }
      computed.push(priced);
    }
    return computed;
  }

  private async insertLines(client: any, docId: string, computed: SaleLineComputed[]) {
    for (const l of computed) {
      await client.query(
        `INSERT INTO sales_lines (document_id, stock_item_id, tag_no, net_weight, purity, pure_weight,
                                  gold_value, labour, stone_charges, discount, line_total)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
        [docId, l.stockItemId, l.tagNo, l.netWeight, l.purity, l.pureWeight,
         l.goldValue, l.labour, l.stoneCharges, l.discount, l.lineTotal],
      );
    }
  }

  async create(user: AuthedUser, dto: any) {
    requireRight(user, 'sales.create');
    // Single branch (owner, 16 Dec 2026): branch staff act only in
    // their one branch — a different client-sent branchId is refused.
    dto.branchId = resolveAccountBranch(user, dto.branchId);
    // REQ-125 header rules: the rate prices every line, so it must be > 0;
    // received amount >= 0.
    vDocDate(dto.docDate, 'Date');
    // A provided rate must be > 0; an omitted/blank one defaults to the
    // branch gold rate inside the transaction (required-positive).
    if (dto.goldRate !== undefined && dto.goldRate !== null && String(dto.goldRate).trim() !== '') {
      vPositive(dto.goldRate, 'Gold rate');
    }
    const receivedAmount = vNonNeg(dto.receivedAmount, 'Received amount');
    return this.db.withTenant(user.companyId, async (client) => {
      await this.assertBranchOwned(client, user.companyId, dto.branchId);
      await this.assertPartyOwned(client, user.companyId, dto.partyId);
      await this.assertCounterSessionOwned(client, user, dto.counterSessionId, dto.branchId);
      const rate = await resolveBranchGoldRate(client, { companyId: user.companyId, branchId: dto.branchId, provided: dto.goldRate, requiredPositive: true });
      const goldRate = rate.rate;
      const computed = await this.computeLines(client, user.companyId, dto.branchId, dto.lines, goldRate, dto.counterSessionId);
      const totals = saleTotals(computed, receivedAmount);
      const doc = await client.query(
        `INSERT INTO sales_documents (company_id, branch_id, party_id, customer_name, doc_date, gold_rate, total_amount,
                                      discount_total, received_amount, counter_session_id, narration, created_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
        [user.companyId, dto.branchId, dto.partyId ?? null, dto.customerName ?? null, dto.docDate, goldRate,
         totals.totalAmount, totals.discountTotal, receivedAmount,
         dto.counterSessionId ?? null, dto.narration ?? null, user.employeeId],
      );
      const docId: string = doc.rows[0].id;
      await this.insertLines(client, docId, computed);
      await this.audit.log(client, { ...this.ctx(user, 'sales_documents'), branchId: dto.branchId, entityId: docId, action: 'create', newValue: appendGoldRateAuditNote(undefined, rate) });
      return { id: docId, status: 'draft', totals };
    });
  }

  async post(user: AuthedUser, id: string) {
    requireRight(user, 'sales.post');
    return this.db.withTenant(user.companyId, async (client) => {
      const docRes = await client.query('SELECT * FROM sales_documents WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL FOR UPDATE', [id, user.companyId]);
      const doc = docRes.rows[0];
      if (!doc) throw new NotFoundException('Document not found');
      if (doc.status !== 'draft') throw new BadRequestException('Only a draft can be posted');
      if (doc.is_return) throw new BadRequestException('Return documents are posted through the return action');
      const lineRes = await client.query('SELECT * FROM sales_lines WHERE document_id = $1 ORDER BY id', [id]);
      if (lineRes.rows.length === 0) throw new BadRequestException('Document has no lines');

      // Discount approval (spec 9.2 + section 1): a line discount above the
      // company's limit percent needs the approve-discount right.
      const company = await client.query('SELECT sales_discount_limit_percent FROM companies WHERE id = $1', [user.companyId]);
      const limit = company.rows[0].sales_discount_limit_percent;
      for (const l of lineRes.rows) {
        const base = (Number(l.gold_value) + Number(l.labour) + Number(l.stone_charges)).toFixed(2);
        if (Number(base) > 0 && Number(l.discount) > 0) {
          const pct = dDiv(dMul(l.discount, '100', 10), base, 4);
          if (Number(pct) > Number(limit) && !hasRight(user, 'sales.approve_discount') && !hasRight(user, 'sales.approve')) {
            throw new BadRequestException(
              `Discount on tag ${l.tag_no} is ${pct}% — above the ${limit}% limit; it needs the discount-approval right`);
          }
        }
      }
      const dAmount = saleTotals(
        lineRes.rows.map((r: any) => ({
          stockItemId: r.stock_item_id, tagNo: r.tag_no, netWeight: r.net_weight, purity: r.purity,
          goldRate: doc.gold_rate, labour: r.labour, stoneCharges: r.stone_charges, discount: r.discount,
          pureWeight: r.pure_weight, goldValue: r.gold_value, lineTotal: r.line_total,
        })),
        doc.received_amount,
      ).dAmount;
      if (!doc.party_id && Number(dAmount) !== 0) {
        throw new BadRequestException('A walk-in sale must be paid in full — pick a customer to record a shortfall');
      }
      await assertReferencesLive(client, user.companyId, [
        ref('branch', doc.branch_id), ref('party', doc.party_id),
        ...(await lineReferences(client, 'sales_lines', id, 'tag', 'stock_item_id')),
      ]);
      await assertCounterSessionLive(client, user.companyId, doc.counter_session_id);
      const branchCode = await this.assertBranchOwned(client, user.companyId, doc.branch_id);
      const numbers = await this.numbering.allocate(client, {
        companyId: user.companyId, branchId: doc.branch_id, branchCode,
        docType: 'SL', year: new Date(doc.doc_date).getFullYear(),
      });
      let sessionCounterId: string | null = null;
      if (doc.counter_session_id) {
        const ses = await client.query(
          'SELECT counter_id FROM counter_sessions WHERE id = $1 AND company_id = $2',
          [doc.counter_session_id, user.companyId]);
        sessionCounterId = ses.rows[0]?.counter_id ?? null;
      }
      for (const l of lineRes.rows) {
        const item = await client.query('SELECT * FROM stock_items WHERE id = $1 AND company_id = $2 FOR UPDATE', [l.stock_item_id, user.companyId]);
        if (!item.rows[0] || item.rows[0].status !== 'in_stock') {
          throw new BadRequestException(`Tag ${l.tag_no} is no longer in stock`);
        }
        if (sessionCounterId && item.rows[0].counter_id && item.rows[0].counter_id !== sessionCounterId) {
          throw new BadRequestException(
            `Tag ${l.tag_no} belongs to another counter — transfer it to this counter first (approved counter stock transfer)`);
        }
        // Deduct the tag's own counter only. With a session, the
        // tag must belong to that session's counter; without one a
        // plain employee is gated to their assigned counter by the
        // posting service. An unassigned tag is pinned to the
        // resolved counter so its Return restores the same bucket.
        const where = await this.posting.applyStockDelta(
          client, user.companyId, doc.branch_id, item.rows[0].product_id, '-1', dNeg(item.rows[0].gross_weight, 3),
          item.rows[0].counter_id
            ? { counterId: item.rows[0].counter_id, employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user), requireCounterStock: true }
            : { counterSessionId: doc.counter_session_id ?? null, employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user), requireCounterStock: true },
        );
        await client.query(
          "UPDATE stock_items SET status = 'sold', counter_id = COALESCE(counter_id, $3) WHERE id = $1 AND company_id = $2",
          [l.stock_item_id, user.companyId, where?.counterId ?? null]);
      }
      if (doc.party_id) {
        await this.posting.applyPartyDelta(client, user.companyId, doc.party_id, '0', dAmount, { entityTable: 'sales_documents', entityId: id, documentNo: numbers.companyDocNo, docDate: doc.doc_date, branchId: doc.branch_id, counterSessionId: doc.counter_session_id ?? null, employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user) });
      }
      if (doc.counter_session_id) {
        await this.posting.applyCounterMovement(client, {
          companyId: user.companyId, employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user), sessionId: doc.counter_session_id, entityTable: 'sales_documents',
          entityId: id, documentNo: numbers.companyDocNo, dGold: '0', dAmount: doc.received_amount,
        });
      }
      await client.query(
        `UPDATE sales_documents SET status = 'posted', company_doc_no = $1, branch_serial_no = $2,
                posted_amount_delta = $3 WHERE id = $4 AND company_id = $5`,
        [numbers.companyDocNo, numbers.branchSerialNo, dAmount, id, user.companyId],
      );
      await this.audit.log(client, {
        ...this.ctx(user, 'sales_documents'), branchId: doc.branch_id, entityId: id, action: 'post',
        documentNo: numbers.companyDocNo, newValue: `total ${doc.total_amount}, receivable ${dAmount}`,
      });
      return { id, ...numbers, deltas: { dAmount } };
    });
  }

  async returnDocument(user: AuthedUser, originalId: string, dto: { docDate: string; counterSessionId?: string; narration?: string }) {
    requireRight(user, 'sales.return');
    vDocDate(dto.docDate, 'Date');
    return this.db.withTenant(user.companyId, async (client) => {
      const origRes = await client.query('SELECT * FROM sales_documents WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL FOR UPDATE', [originalId, user.companyId]);
      const orig = origRes.rows[0];
      if (!orig) throw new NotFoundException('Original document not found');
      if (orig.status !== 'posted' || orig.is_return) throw new BadRequestException('Only a posted document can be returned');
      const existing = await client.query(
        "SELECT id FROM sales_documents WHERE original_document_id = $1 AND company_id = $2 AND is_return = true AND status = 'posted'", [originalId, user.companyId]);
      if (existing.rows[0]) throw new BadRequestException('This document has already been returned');
      const dAmount = dNeg(orig.posted_amount_delta, MONEY_SCALE);
      await assertReferencesLive(client, user.companyId, [
        ref('branch', orig.branch_id), ref('party', orig.party_id),
        ...(await lineReferences(client, 'sales_lines', originalId, 'tag', 'stock_item_id')),
      ]);
      await assertCounterSessionLive(client, user.companyId, dto.counterSessionId);
      await this.assertCounterSessionOwned(client, user, dto.counterSessionId, orig.branch_id);
      const branchCode = await this.assertBranchOwned(client, user.companyId, orig.branch_id);
      const numbers = await this.numbering.allocate(client, {
        companyId: user.companyId, branchId: orig.branch_id, branchCode,
        docType: 'SLR', year: new Date(dto.docDate).getFullYear(),
      });
      const ret = await client.query(
        `INSERT INTO sales_documents (company_id, branch_id, party_id, customer_name, doc_date, status, gold_rate, total_amount,
                                      discount_total, received_amount, counter_session_id, narration, posted_amount_delta,
                                      is_return, original_document_id, company_doc_no, branch_serial_no, created_by)
         VALUES ($1,$2,$3,$4,$5,'posted',$6,$7,$8,$9,$10,$11,$12,true,$13,$14,$15,$16) RETURNING id`,
        [user.companyId, orig.branch_id, orig.party_id, orig.customer_name, dto.docDate, orig.gold_rate, orig.total_amount,
         orig.discount_total, orig.received_amount, dto.counterSessionId ?? null,
         dto.narration ?? `Return of ${orig.company_doc_no}`, dAmount, originalId,
         numbers.companyDocNo, numbers.branchSerialNo, user.employeeId],
      );
      const returnId: string = ret.rows[0].id;
      const lineRes = await client.query('SELECT * FROM sales_lines WHERE document_id = $1 ORDER BY id', [originalId]);
      for (const l of lineRes.rows) {
        await client.query(
          `INSERT INTO sales_lines (document_id, stock_item_id, tag_no, net_weight, purity, pure_weight,
                                    gold_value, labour, stone_charges, discount, line_total)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
          [returnId, l.stock_item_id, l.tag_no, l.net_weight, l.purity, l.pure_weight,
           l.gold_value, l.labour, l.stone_charges, l.discount, l.line_total],
        );
        // The item returns to stock under its SAME tag (spec 9.2).
        const item = await client.query('SELECT * FROM stock_items WHERE id = $1 AND company_id = $2 FOR UPDATE', [l.stock_item_id, user.companyId]);
        // Back to the ORIGINAL counter (the tag's counter), whoever
        // processes the return and whatever session settles it.
        const where = await this.posting.applyStockDelta(
          client, user.companyId, orig.branch_id, item.rows[0].product_id, '1', item.rows[0].gross_weight,
          { counterId: item.rows[0].counter_id ?? null, employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user), originalCounter: true, preferEmployeeCounter: false },
        );
        await client.query(
          "UPDATE stock_items SET status = 'in_stock', counter_id = COALESCE(counter_id, $3) WHERE id = $1 AND company_id = $2",
          [l.stock_item_id, user.companyId, where?.counterId ?? null]);
      }
      if (orig.party_id) {
        await this.posting.applyPartyDelta(client, user.companyId, orig.party_id, '0', dAmount, { entityTable: 'sales_documents', entityId: returnId, documentNo: numbers.companyDocNo, docDate: dto.docDate, branchId: orig.branch_id, counterSessionId: orig.counter_session_id ?? null, employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user), originalCounter: true, preferEmployeeCounter: false });
      }
      if (dto.counterSessionId) {
        await this.posting.applyCounterMovement(client, {
          companyId: user.companyId, employeeId: user.employeeId, mayUseAnyCounter: mayUseAnyCounter(user), sessionId: dto.counterSessionId, entityTable: 'sales_documents',
          entityId: returnId, documentNo: numbers.companyDocNo, dGold: '0', dAmount: dNeg(orig.received_amount, MONEY_SCALE),
        });
      }
      await this.audit.log(client, {
        ...this.ctx(user, 'sales_documents'), branchId: orig.branch_id, entityId: returnId, action: 'return',
        documentNo: numbers.companyDocNo, newValue: `returns ${orig.company_doc_no}: amount ${dAmount}`,
      });
      return { id: returnId, ...numbers, deltas: { dAmount } };
    });
  }

  async list(user: AuthedUser, filter: { branchId?: string; status?: string; deleted?: boolean } = {}) {
    requireRight(user, 'sales.view');
    const branchId = branchScopeForList(user, filter.branchId);
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT d.*, p.name AS party_name,
                (SELECT COUNT(*) FROM sales_lines l WHERE l.document_id = d.id) AS line_count
           FROM sales_documents d LEFT JOIN parties p ON p.id = d.party_id AND p.company_id = d.company_id
          WHERE d.company_id = $4
            AND ($3::boolean AND d.deleted_at IS NOT NULL OR NOT $3::boolean AND d.deleted_at IS NULL)
            AND ($1::uuid IS NULL OR d.branch_id = $1) AND ($2::text IS NULL OR d.status = $2)
          ORDER BY d.created_at DESC LIMIT 10000`,
        [branchId, filter.status ?? null, !!filter.deleted, user.companyId]);
      return res.rows;
    });
  }

  // ---- DC.2: view-one with lines, draft edit, draft delete/restore ----
  // Posted sales are never edited or deleted: the paired Return (SLR) is
  // the correction path (spec 5A).

  async get(user: AuthedUser, id: string) {
    requireRight(user, 'sales.view');
    return this.db.withTenant(user.companyId, async (client) => {
      const doc = await client.query(
        `SELECT d.*, p.name AS party_name FROM sales_documents d
           LEFT JOIN parties p ON p.id = d.party_id AND p.company_id = d.company_id
          WHERE d.id = $1 AND d.company_id = $2 AND d.deleted_at IS NULL`, [id, user.companyId]);
      if (!doc.rows[0]) throw new NotFoundException('Document not found');
      const lines = await client.query(
        `SELECT l.*, i.product_id, pr.name AS product_name FROM sales_lines l
           JOIN stock_items i ON i.id = l.stock_item_id AND i.company_id = $2
           JOIN products pr ON pr.id = i.product_id AND pr.company_id = i.company_id
          WHERE l.document_id = $1 ORDER BY l.id`, [id, user.companyId]);
      const totals = await client.query(
        `SELECT COALESCE(SUM(line_total),0) AS line_total, COALESCE(SUM(discount),0) AS discount,
                COALESCE(SUM(pure_weight),0) AS pure_weight, COALESCE(SUM(gold_value),0) AS gold_value
           FROM sales_lines WHERE document_id = $1`, [id]);
      return { ...doc.rows[0], lines: lines.rows, totals: totals.rows[0] };
    });
  }

  private async loadDraft(client: any, companyId: string, id: string) {
    const doc = await client.query('SELECT * FROM sales_documents WHERE id = $1 AND company_id = $2 FOR UPDATE', [id, companyId]);
    if (!doc.rows[0] || doc.rows[0].deleted_at) throw new NotFoundException('Document not found');
    if (doc.rows[0].status !== 'draft') {
      throw new BadRequestException('Only a draft can be changed — a posted sale is corrected with its paired Return (SLR)');
    }
    if (doc.rows[0].is_return) throw new BadRequestException('Return documents cannot be edited');
    return doc.rows[0];
  }

  async update(user: AuthedUser, id: string, dto: any) {
    requireRight(user, 'sales.edit');
    // REQ-125 header rules on the draft edit too (a supplied rate must be
    // > 0; an omitted one keeps the stored rate, already valid).
    vDocDate(dto.docDate, 'Date');
    const receivedAmount = vNonNeg(dto.receivedAmount, 'Received amount');
    return this.db.withTenant(user.companyId, async (client) => {
      const doc = await this.loadDraft(client, user.companyId, id);
      await this.assertPartyOwned(client, user.companyId, dto.partyId);
      await this.assertCounterSessionOwned(client, user, dto.counterSessionId, doc.branch_id);
      // Edit: omitted/blank keeps the stored rate; a provided rate
      // differing from the branch's current rate is an override.
      if (dto.goldRate !== undefined && dto.goldRate !== null && String(dto.goldRate).trim() !== '') {
        vPositive(dto.goldRate, 'Gold rate');
      }
      const rateRes = await resolveBranchGoldRate(client, { companyId: user.companyId, branchId: doc.branch_id, provided: dto.goldRate, fallback: doc.gold_rate, requiredPositive: true });
      const rate = rateRes.rate;
      const computed = await this.computeLines(client, user.companyId, doc.branch_id, dto.lines, rate, dto.counterSessionId);
      const totals = saleTotals(computed, receivedAmount);
      await client.query(
        `UPDATE sales_documents
            SET party_id = $1, customer_name = $2, doc_date = $3, gold_rate = $4, total_amount = $5, discount_total = $6,
                received_amount = $7, counter_session_id = $8, narration = $9
          WHERE id = $10 AND company_id = $11`,
        [dto.partyId ?? null, dto.customerName ?? null, dto.docDate, rate, totals.totalAmount, totals.discountTotal,
         receivedAmount, dto.counterSessionId ?? null, dto.narration ?? null, id, user.companyId]);
      // Company-scoped like every other module's line delete (full-audit
      // Lane C): this was the one line-table delete with no tenant
      // predicate, relying only on the earlier loadDraft check.
      await client.query(
        `DELETE FROM sales_lines WHERE document_id = $1
          AND EXISTS (SELECT 1 FROM sales_documents d WHERE d.id = sales_lines.document_id AND d.company_id = $2)`,
        [id, user.companyId]);
      await this.insertLines(client, id, computed);
      await this.audit.log(client, {
        ...this.ctx(user, 'sales_documents'), branchId: doc.branch_id, entityId: id, action: 'update',
        newValue: appendGoldRateAuditNote(`draft edited: ${computed.length} lines, total ${totals.totalAmount}`, rateRes),
      });
      return { id, status: 'draft', totals };
    });
  }

  async delete(user: AuthedUser, id: string, reason: string) {
    requireRight(user, 'sales.delete');
    if (!reason?.trim()) throw new BadRequestException('A reason is required to delete a document');
    return this.db.withTenant(user.companyId, async (client) => {
      const doc = await this.loadDraft(client, user.companyId, id);
      await client.query(
        'UPDATE sales_documents SET deleted_at = now(), deleted_by = $2, delete_reason = $3 WHERE id = $1 AND company_id = $4',
        [id, user.employeeId, reason, user.companyId]);
      await this.audit.log(client, {
        ...this.ctx(user, 'sales_documents'), branchId: doc.branch_id, entityId: id, action: 'delete', newValue: reason,
      });
      return { id, deleted: true };
    });
  }

  async restore(user: AuthedUser, id: string) {
    requireRight(user, 'sales.restore');
    return this.db.withTenant(user.companyId, async (client) => {
      const doc = await client.query('SELECT * FROM sales_documents WHERE id = $1 AND company_id = $2 FOR UPDATE', [id, user.companyId]);
      if (!doc.rows[0] || !doc.rows[0].deleted_at) throw new NotFoundException('Deleted document not found');
      await assertReferencesLive(client, user.companyId, [
        ...[ref('branch', doc.rows[0].branch_id), ref('party', doc.rows[0].party_id)],
        ...(await lineReferences(client, 'sales_lines', id, 'tag', 'stock_item_id')),
      ]);
      await client.query(
        'UPDATE sales_documents SET deleted_at = NULL, deleted_by = NULL, delete_reason = NULL WHERE id = $1 AND company_id = $2',
        [id, user.companyId]);
      await this.audit.log(client, {
        ...this.ctx(user, 'sales_documents'), branchId: doc.rows[0].branch_id, entityId: id, action: 'restore',
      });
      return { id, restored: true };
    });
  }
}
