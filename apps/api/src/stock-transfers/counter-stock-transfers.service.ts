import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PoolClient } from 'pg';
import { DbService } from '../db/db.service';
import { AuditService } from '../audit/audit.service';
import { PostingService } from '../posting/posting.service';
import { AuthedUser } from '../auth/auth.types';
import { hasRight, requireRight } from '../auth/rights';
import { branchScopeForList, resolveAccountBranch } from '../auth/branch-resolution';
import { mayUseAnyCounter } from '../counters/counter-binding';
import { vNonNeg } from '../common/validate';
import { dIsNegative, dSub } from '../posting/dec';

/**
 * Explicit counter stock transfers (owner plan, 24 Dec 2026;
 * migration 0079) — the ONLY way product inventory or a tagged
 * stock item moves between counters of a branch. A request stays
 * PENDING with the stock at the sending counter until the
 * RECEIVING counter approves it (an employee assigned to the
 * receiving counter, or a Manager authorised for every counter);
 * rejection needs a reason. Approval posts the two counter legs
 * through the central posting service in the same transaction —
 * counter_stock moves, the branch/company total does not — and a
 * tagged item's counter_id follows. History is the
 * counter_stock_transfers table itself (product/tag, from/to,
 * qty/weight, requested/decided by + dates, status, reason),
 * listed by list() and audited on every step.
 *
 * Rights reuse the existing grants (no new page grant): creating
 * needs stock_items.edit or counter_transfer.create, deciding
 * needs stock_items.edit or counter_transfer.post, viewing needs
 * any of those or stock_items.view/products.view — plus the
 * counter-assignment gate (sender creates, receiver decides,
 * Manager either side). Company Admin (Owner) accounts never
 * operate, as everywhere.
 */
@Injectable()
export class CounterStockTransfersService {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
    private readonly posting: PostingService,
  ) {}

  private ctx(user: AuthedUser, branchId: string, entityId: string) {
    return {
      companyId: user.companyId, branchId, employeeId: user.employeeId,
      sessionId: user.sessionId, deviceId: user.deviceId,
      entityTable: 'counter_stock_transfers', entityId,
    };
  }

  private requireAny(user: AuthedUser, rights: string[]) {
    if (rights.some((r) => hasRight(user, r))) return;
    requireRight(user, rights[0]); // throws the named missing right / Owner refusal
  }

  /** Counter-assignment gate: a plain employee acts only for their
   *  one assigned counter; a Manager (counters.manage) for any. */
  private async assertCounterActor(
    client: PoolClient, user: AuthedUser, counterId: string, role: 'sending' | 'receiving',
  ) {
    if (mayUseAnyCounter(user)) return;
    const res = await client.query(
      'SELECT 1 FROM employee_counters WHERE employee_id = $1 AND counter_id = $2',
      [user.employeeId, counterId],
    );
    if (!res.rows[0]) {
      throw new ForbiddenException(
        `Only an employee of the ${role} counter (or a Manager) can do this — you work on your assigned counter only.`,
      );
    }
  }

  private async liveCounter(client: PoolClient, companyId: string, branchId: string, counterId: string, label: string) {
    const res = await client.query(
      `SELECT id, name FROM cash_counters
        WHERE id = $1 AND company_id = $2 AND branch_id = $3 AND deleted_at IS NULL`,
      [counterId, companyId, branchId],
    );
    if (!res.rows[0]) throw new BadRequestException(`${label} counter does not belong to this branch`);
    return res.rows[0] as { id: string; name: string };
  }

  async create(user: AuthedUser, dto: {
    branchId: string; fromCounterId: string; toCounterId: string;
    productId?: string; stockItemId?: string;
    qty?: string; weight?: string; narration?: string;
  }) {
    this.requireAny(user, ['stock_items.edit', 'counter_transfer.create']);
    dto.branchId = resolveAccountBranch(user, dto.branchId);
    if (!dto.fromCounterId || !dto.toCounterId) {
      throw new BadRequestException('Sending and receiving counters are required');
    }
    if (dto.fromCounterId === dto.toCounterId) {
      throw new BadRequestException('Sending and receiving counters must differ');
    }
    if (!dto.productId && !dto.stockItemId) {
      throw new BadRequestException('Pick a product or a tagged stock item to transfer');
    }
    const qty = dto.stockItemId ? '1' : vNonNeg(dto.qty ?? '0', 'Quantity');
    const weight = dto.stockItemId ? null : vNonNeg(dto.weight ?? '0', 'Weight');
    if (!dto.stockItemId && Number(qty) === 0 && Number(weight) === 0) {
      throw new BadRequestException('A stock transfer needs a quantity and/or a weight');
    }
    return this.db.withTenant(user.companyId, async (client) => {
      const from = await this.liveCounter(client, user.companyId, dto.branchId, dto.fromCounterId, 'Sending');
      const to = await this.liveCounter(client, user.companyId, dto.branchId, dto.toCounterId, 'Receiving');
      await this.assertCounterActor(client, user, dto.fromCounterId, 'sending');

      let productId = dto.productId ?? null;
      let transferWeight = weight;
      if (dto.stockItemId) {
        const item = await client.query(
          `SELECT * FROM stock_items
            WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL FOR UPDATE`,
          [dto.stockItemId, user.companyId],
        );
        if (!item.rows[0]) throw new NotFoundException('Stock item not found');
        if (item.rows[0].status !== 'in_stock') {
          throw new BadRequestException(`Tag ${item.rows[0].tag_no} is not in stock`);
        }
        if (item.rows[0].branch_id !== dto.branchId) {
          throw new BadRequestException(`Tag ${item.rows[0].tag_no} belongs to another branch`);
        }
        if (item.rows[0].counter_id !== dto.fromCounterId) {
          throw new BadRequestException(
            `Tag ${item.rows[0].tag_no} is not on the sending counter`);
        }
        productId = item.rows[0].product_id;
        transferWeight = item.rows[0].gross_weight;
      } else {
        const product = await client.query(
          'SELECT id FROM products WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL',
          [productId, user.companyId],
        );
        if (!product.rows[0]) throw new BadRequestException('Product not found');
        // The sending counter must actually hold what is requested.
        const held = await client.query(
          `SELECT qty, weight FROM counter_stock
            WHERE company_id = $1 AND branch_id = $2 AND counter_id = $3 AND product_id = $4`,
          [user.companyId, dto.branchId, dto.fromCounterId, productId],
        );
        const heldQty = held.rows[0]?.qty ?? '0';
        const heldWeight = held.rows[0]?.weight ?? '0';
        if (dIsNegative(dSub(heldQty, qty, 10), 10) || dIsNegative(dSub(heldWeight, transferWeight!, 10), 10)) {
          throw new BadRequestException(
            `The sending counter holds ${heldQty} qty / ${heldWeight} weight of this product — less than the requested transfer`);
        }
      }

      const res = await client.query(
        `INSERT INTO counter_stock_transfers
           (company_id, branch_id, from_counter_id, to_counter_id, product_id, stock_item_id,
            qty, weight, narration, requested_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
        [user.companyId, dto.branchId, dto.fromCounterId, dto.toCounterId, productId,
         dto.stockItemId ?? null, qty, transferWeight, dto.narration ?? null, user.employeeId],
      );
      const id: string = res.rows[0].id;
      await this.audit.log(client, {
        ...this.ctx(user, dto.branchId, id), action: 'create',
        newValue: `pending: ${qty} qty / ${transferWeight} weight ${from.name} -> ${to.name}`,
      });
      return { id, status: 'pending' };
    });
  }

  /** Transfer history (all statuses), newest first. Branch staff
   *  see their branch; a status/counter filter narrows it — the
   *  receiving counter's pending approvals are status=pending
   *  with toCounterId = their counter. */
  async list(user: AuthedUser, filter: {
    branchId?: string; status?: string; counterId?: string; toCounterId?: string; id?: string;
  } = {}) {
    this.requireAny(user, ['stock_items.view', 'products.view', 'stock_items.edit', 'counter_transfer.create', 'counter_transfer.post']);
    const branchId = branchScopeForList(user, filter.branchId);
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT t.*, p.name AS product_name, i.tag_no,
                fc.name AS from_counter_name, tc.name AS to_counter_name,
                b.name AS branch_name,
                req.full_name AS requested_by_name, dec.full_name AS decided_by_name
           FROM counter_stock_transfers t
           JOIN products p ON p.id = t.product_id AND p.company_id = t.company_id
           LEFT JOIN stock_items i ON i.id = t.stock_item_id AND i.company_id = t.company_id
           JOIN cash_counters fc ON fc.id = t.from_counter_id AND fc.company_id = t.company_id
           JOIN cash_counters tc ON tc.id = t.to_counter_id AND tc.company_id = t.company_id
           JOIN branches b ON b.id = t.branch_id AND b.company_id = t.company_id
           LEFT JOIN employees req ON req.id = t.requested_by AND req.company_id = t.company_id
           LEFT JOIN employees dec ON dec.id = t.decided_by AND dec.company_id = t.company_id
          WHERE t.company_id = $1
            AND ($2::uuid IS NULL OR t.branch_id = $2)
            AND ($3::text IS NULL OR t.status = $3)
            AND ($4::uuid IS NULL OR t.from_counter_id = $4 OR t.to_counter_id = $4)
            AND ($5::uuid IS NULL OR t.to_counter_id = $5)
            AND ($6::uuid IS NULL OR t.id = $6)
          ORDER BY t.requested_at DESC LIMIT 10000`,
        [user.companyId, branchId, filter.status ?? null, filter.counterId ?? null, filter.toCounterId ?? null,
         filter.id ?? null],
      );
      return res.rows;
    });
  }

  async get(user: AuthedUser, id: string) {
    const rows = await this.list(user, { id });
    const row = rows.find((r: any) => r.id === id);
    if (!row) throw new NotFoundException('Stock transfer not found');
    return row;
  }

  /** Receiving counter approves: stock moves counter-to-counter
   *  through the posting service; branch total unchanged. */
  async approve(user: AuthedUser, id: string) {
    this.requireAny(user, ['stock_items.edit', 'counter_transfer.post']);
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        'SELECT * FROM counter_stock_transfers WHERE id = $1 AND company_id = $2 FOR UPDATE',
        [id, user.companyId],
      );
      const t = res.rows[0];
      if (!t) throw new NotFoundException('Stock transfer not found');
      if (t.status !== 'pending') {
        throw new BadRequestException(`Only a pending transfer can be approved — this one is ${t.status}`);
      }
      await this.assertCounterActor(client, user, t.to_counter_id, 'receiving');
      await this.liveCounter(client, user.companyId, t.branch_id, t.from_counter_id, 'Sending');
      await this.liveCounter(client, user.companyId, t.branch_id, t.to_counter_id, 'Receiving');

      if (t.stock_item_id) {
        const item = await client.query(
          'SELECT * FROM stock_items WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL FOR UPDATE',
          [t.stock_item_id, user.companyId],
        );
        if (!item.rows[0] || item.rows[0].status !== 'in_stock'
          || item.rows[0].counter_id !== t.from_counter_id) {
          throw new BadRequestException('The tagged item is no longer in stock on the sending counter');
        }
      } else {
        const held = await client.query(
          `SELECT qty, weight FROM counter_stock
            WHERE company_id = $1 AND branch_id = $2 AND counter_id = $3 AND product_id = $4 FOR UPDATE`,
          [user.companyId, t.branch_id, t.from_counter_id, t.product_id],
        );
        const heldQty = held.rows[0]?.qty ?? '0';
        const heldWeight = held.rows[0]?.weight ?? '0';
        if (dIsNegative(dSub(heldQty, t.qty, 10), 10) || dIsNegative(dSub(heldWeight, t.weight, 10), 10)) {
          throw new BadRequestException(
            `The sending counter now holds ${heldQty} qty / ${heldWeight} weight — less than this transfer`);
        }
      }

      await this.posting.applyCounterStockDelta(
        client, user.companyId, t.branch_id, t.product_id, t.from_counter_id,
        `-${t.qty}`, `-${t.weight}`,
      );
      await this.posting.applyCounterStockDelta(
        client, user.companyId, t.branch_id, t.product_id, t.to_counter_id,
        t.qty, t.weight,
      );
      if (t.stock_item_id) {
        await client.query(
          'UPDATE stock_items SET counter_id = $2 WHERE id = $1 AND company_id = $3',
          [t.stock_item_id, t.to_counter_id, user.companyId],
        );
      }
      await client.query(
        `UPDATE counter_stock_transfers
            SET status = 'approved', decided_by = $2, decided_at = now()
          WHERE id = $1 AND company_id = $3`,
        [id, user.employeeId, user.companyId],
      );
      await this.audit.log(client, {
        ...this.ctx(user, t.branch_id, id), action: 'approve',
        newValue: `approved: ${t.qty} qty / ${t.weight} weight moved to receiving counter`,
      });
      return { id, status: 'approved' };
    });
  }

  /** Receiving counter rejects with a reason; stock never moved. */
  async reject(user: AuthedUser, id: string, reason: string) {
    this.requireAny(user, ['stock_items.edit', 'counter_transfer.post']);
    if (!reason?.trim()) throw new BadRequestException('A reason is required to reject a stock transfer');
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        'SELECT * FROM counter_stock_transfers WHERE id = $1 AND company_id = $2 FOR UPDATE',
        [id, user.companyId],
      );
      const t = res.rows[0];
      if (!t) throw new NotFoundException('Stock transfer not found');
      if (t.status !== 'pending') {
        throw new BadRequestException(`Only a pending transfer can be rejected — this one is ${t.status}`);
      }
      await this.assertCounterActor(client, user, t.to_counter_id, 'receiving');
      await client.query(
        `UPDATE counter_stock_transfers
            SET status = 'rejected', decided_by = $2, decided_at = now(), reject_reason = $3
          WHERE id = $1 AND company_id = $4`,
        [id, user.employeeId, reason.trim(), user.companyId],
      );
      await this.audit.log(client, {
        ...this.ctx(user, t.branch_id, id), action: 'reject', reason: reason.trim(),
      });
      return { id, status: 'rejected' };
    });
  }
}
