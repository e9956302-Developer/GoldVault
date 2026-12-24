import {
  BadRequestException, ForbiddenException, Injectable, NotFoundException,
} from '@nestjs/common';
import { PoolClient } from 'pg';
import { DbService } from '../db/db.service';
import { AuditService } from '../audit/audit.service';
import { NumberingService } from '../numbering/numbering.service';
import { PostingService } from '../posting/posting.service';
import { dIsNegative, dIsZero, dNeg, dSub, GOLD_SCALE, MONEY_SCALE } from '../posting/dec';
import { AuthedUser } from '../auth/auth.types';
import { hasRight, isManagementOnlyAccount } from '../auth/rights';
import { branchScopeForList, resolveAccountBranch } from '../auth/branch-resolution';
import { assertReferencesLive, ref } from '../posting/deleted-reference.guard';
import { assignedCounter, mayUseAnyCounter } from '../counters/counter-binding';
import { NUMERIC_LIMITS, vDec, vText } from '../common/validate';

/**
 * Party balance transfer between counters, with receiving-counter
 * approval (owner plan, 24 Dec 2026; Lane B on Lane A's counter-wise
 * party balances, migrations 0077/0078).
 *
 * Counters never net automatically: this explicit document is the
 * only way a party balance moves between counters. The sending
 * counter's employee (or a Manager — counters.manage) raises the
 * request; while PENDING the balance stays on the sending counter.
 * The receiving counter's employee (or a Manager) approves/rejects
 * on the Counters page; only approval posts, through the central
 * posting service (applyPartyCounterDelta, two legs, same
 * transaction), so the overall party balance never changes — only
 * its counter split.
 *
 * gold/amount are SIGNED in balance terms (positive = party owes
 * the shop / due, negative = advance). Approval applies
 * sender -= value, receiver += value. Example: advance -3 g at
 * counter B, due 4 g at counter A; a -3 g transfer B -> A approved
 * leaves B at 0 and A due 1 g. Sign-aware validation at request
 * AND re-checked at approval under lock: each non-zero leg must
 * carry the sender balance's sign and not exceed its magnitude, so
 * a transfer can never flip the sender past zero or move a
 * due/advance the sender does not hold. Several pending requests
 * may together exceed the balance; approval revalidation is the
 * guard, and a refused approval leaves the request pending.
 */
const TABLE = 'party_balance_transfer_requests';
const STATUSES = ['pending', 'approved', 'rejected', 'cancelled'] as const;

/** Parse + range-check the signed legs (gold 3dp, money whole Rs). */
export function parseTransferAmounts(dto: { gold?: unknown; amount?: unknown }) {
  const gold = vDec(dto.gold ?? '0', 'Gold', {
    min: `-${NUMERIC_LIMITS.weight}`, max: NUMERIC_LIMITS.weight, maxDecimals: 3,
  });
  const amount = vDec(dto.amount ?? '0', 'Amount', {
    min: `-${NUMERIC_LIMITS.amount}`, max: NUMERIC_LIMITS.amount,
    maxDecimals: 0, wholeSuffix: ' (no paisa)',
  });
  const norm = (v: string, scale: number) => (dIsZero(v, scale) ? '0' : v);
  const g = norm(gold, GOLD_SCALE);
  const a = norm(amount, MONEY_SCALE);
  if (g === '0' && a === '0') {
    throw new BadRequestException('Enter a gold or amount to transfer');
  }
  return { gold: g, amount: a };
}

const absText = (v: string, scale: number) => (dIsNegative(v, scale) ? dNeg(v, scale) : v);

/** One leg against the sender's current balance (sign-aware). */
export function assertTransferLeg(
  balance: string, value: string, label: 'Gold' | 'Amount',
  counterName: string, scale: number,
) {
  if (dIsZero(value, scale)) return;
  const unit = label === 'Gold' ? ' g' : '';
  const fmt = (v: string) => (label === 'Gold'
    ? Number(absText(v, scale)).toFixed(3)
    : `Rs ${Number(absText(v, scale)).toLocaleString('en-PK')}`);
  const kind = (v: string) => (dIsNegative(v, scale) ? 'advance' : 'due');
  if (dIsZero(balance, scale) || dIsNegative(balance, scale) !== dIsNegative(value, scale)) {
    throw new BadRequestException(
      `Party has no ${label.toLowerCase()} ${kind(value)} at ${counterName}`
      + (dIsZero(balance, scale) ? '' : ` (${kind(balance)} ${fmt(balance)}${unit})`)
      + ` — a ${fmt(value)}${unit} ${kind(value)} cannot be transferred from there`,
    );
  }
  if (!dIsNegative(dSub(absText(balance, scale), absText(value, scale), scale), scale)) return;
  throw new BadRequestException(
    `Party ${label.toLowerCase()} ${kind(balance)} at ${counterName} is ${fmt(balance)}${unit}`
    + ` — transfer of ${fmt(value)}${unit} exceeds it`,
  );
}

@Injectable()
export class PartyBalanceTransfersService {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
    private readonly numbering: NumberingService,
    private readonly posting: PostingService,
  ) {}

  /** Counters-page gate: Company Admin never operates; counters.view
   *  is the page right, assignment/Manager rules below decide who
   *  may send/approve. Revokes win via hasRight. */
  private gate(user: AuthedUser) {
    if (isManagementOnlyAccount(user)) {
      throw new ForbiddenException('Company Admin accounts manage the company and do not run operations. Use an employee account for operations.');
    }
    if (!user.isPlatform && !hasRight(user, 'counters.view')) {
      throw new ForbiddenException('Missing right: counters.view');
    }
  }

  private ctx(user: AuthedUser) {
    return {
      companyId: user.companyId, employeeId: user.employeeId,
      sessionId: user.sessionId, deviceId: user.deviceId, entityTable: 'party_balance_transfer_requests',
    };
  }

  /** Row + names; flags (can_approve etc.) are computed per caller. */
  private async fetchRow(client: PoolClient, companyId: string, id: string, deleted = false) {
    const res = await client.query(
      `SELECT t.*, p.name AS party_name, br.name AS branch_name,
              fc.name AS from_counter_name, tc.name AS to_counter_name,
              req.full_name AS requested_by_name, app.full_name AS approved_by_name,
              rej.full_name AS rejected_by_name, can.full_name AS cancelled_by_name
         FROM ${TABLE} t
         JOIN parties p ON p.id = t.party_id AND p.company_id = t.company_id
         JOIN branches br ON br.id = t.branch_id AND br.company_id = t.company_id
         JOIN cash_counters fc ON fc.id = t.from_counter_id AND fc.company_id = t.company_id
         JOIN cash_counters tc ON tc.id = t.to_counter_id AND tc.company_id = t.company_id
         LEFT JOIN employees req ON req.id = t.requested_by AND req.company_id = t.company_id
         LEFT JOIN employees app ON app.id = t.approved_by AND app.company_id = t.company_id
         LEFT JOIN employees rej ON rej.id = t.rejected_by AND rej.company_id = t.company_id
         LEFT JOIN employees can ON can.id = t.cancelled_by AND can.company_id = t.company_id
        WHERE t.id = $1 AND t.company_id = $2
          AND (CASE WHEN $3 THEN t.deleted_at IS NOT NULL ELSE t.deleted_at IS NULL END)`,
      [id, companyId, deleted],
    );
    return res.rows[0] ?? null;
  }

  private shape(row: any, user: AuthedUser, myCounterId: string | null) {
    const manager = mayUseAnyCounter(user);
    const mineFrom = !!myCounterId && row.from_counter_id === myCounterId;
    const mineTo = !!myCounterId && row.to_counter_id === myCounterId;
    return {
      ...row,
      gold: String(row.gold), amount: String(row.amount),
      is_my_from_counter: mineFrom,
      is_my_to_counter: mineTo,
      can_approve: row.status === 'pending' && !row.deleted_at && (manager || mineTo),
      can_reject: row.status === 'pending' && !row.deleted_at && (manager || mineTo),
      can_cancel: row.status === 'pending' && !row.deleted_at
        && (manager || mineFrom || row.requested_by === user.employeeId),
      can_delete: row.status !== 'approved' && !row.deleted_at
        && (manager || mineFrom || row.requested_by === user.employeeId),
    };
  }

  private async myCounterId(client: PoolClient, user: AuthedUser) {
    const mine = await assignedCounter(client, user.companyId, user.employeeId);
    return mine?.counter_id ?? null;
  }

  /** Visible = Manager (branch scope) or a counter the employee is
   *  bound to is on either side of the transfer. */
  private assertVisible(user: AuthedUser, row: any, myCounterId: string | null) {
    resolveAccountBranch(user, row.branch_id); // branch staff: own branch only
    if (mayUseAnyCounter(user)) return;
    if (myCounterId && (row.from_counter_id === myCounterId || row.to_counter_id === myCounterId)) return;
    throw new ForbiddenException('This transfer belongs to other counters — you can only see transfers involving your assigned counter.');
  }

  async list(user: AuthedUser, opts: { status?: string; deleted?: boolean } = {}) {
    this.gate(user);
    if (opts.status && !(STATUSES as readonly string[]).includes(opts.status)) {
      throw new BadRequestException(`Status must be one of: ${STATUSES.join(', ')}`);
    }
    const branchId = branchScopeForList(user);
    return this.db.withTenant(user.companyId, async (client) => {
      const myCounterId = await this.myCounterId(client, user);
      const res = await client.query(
        `SELECT t.*, p.name AS party_name, br.name AS branch_name,
                fc.name AS from_counter_name, tc.name AS to_counter_name,
                req.full_name AS requested_by_name, app.full_name AS approved_by_name,
                rej.full_name AS rejected_by_name, can.full_name AS cancelled_by_name
           FROM ${TABLE} t
           JOIN parties p ON p.id = t.party_id AND p.company_id = t.company_id
           JOIN branches br ON br.id = t.branch_id AND br.company_id = t.company_id
           JOIN cash_counters fc ON fc.id = t.from_counter_id AND fc.company_id = t.company_id
           JOIN cash_counters tc ON tc.id = t.to_counter_id AND tc.company_id = t.company_id
           LEFT JOIN employees req ON req.id = t.requested_by AND req.company_id = t.company_id
           LEFT JOIN employees app ON app.id = t.approved_by AND app.company_id = t.company_id
           LEFT JOIN employees rej ON rej.id = t.rejected_by AND rej.company_id = t.company_id
           LEFT JOIN employees can ON can.id = t.cancelled_by AND can.company_id = t.company_id
          WHERE t.company_id = $1
            AND (CASE WHEN $2 THEN t.deleted_at IS NOT NULL ELSE t.deleted_at IS NULL END)
            AND ($3::text IS NULL OR t.status = $3)
            AND ($4::uuid IS NULL OR t.branch_id = $4)
            AND ($5 OR t.from_counter_id = $6::uuid OR t.to_counter_id = $6::uuid)
          ORDER BY t.requested_at DESC, t.created_at DESC`,
        [user.companyId, !!opts.deleted, opts.status ?? null, branchId,
         mayUseAnyCounter(user), myCounterId],
      );
      return res.rows.map((r: any) => this.shape(r, user, myCounterId));
    });
  }

  async details(user: AuthedUser, id: string) {
    this.gate(user);
    return this.db.withTenant(user.companyId, async (client) => {
      const row = await this.fetchRow(client, user.companyId, id);
      if (!row) throw new NotFoundException('Transfer request not found');
      const myCounterId = await this.myCounterId(client, user);
      this.assertVisible(user, row, myCounterId);
      return this.shape(row, user, myCounterId);
    });
  }

  /** Live same-company counters of one branch; named refusal for
   *  deleted/foreign/mismatched counters. */
  private async loadCounters(
    client: PoolClient, user: AuthedUser, fromCounterId: string, toCounterId: string,
  ) {
    await assertReferencesLive(client, user.companyId, [
      ref('counter', fromCounterId), ref('counter', toCounterId),
    ]);
    const res = await client.query(
      `SELECT c.id, c.branch_id, c.name,
              (ec.employee_id IS NOT NULL) AS is_mine
         FROM cash_counters c
         LEFT JOIN employee_counters ec
           ON ec.counter_id = c.id AND ec.employee_id = $3
        WHERE c.company_id = $1 AND c.deleted_at IS NULL
          AND c.id = ANY($2::uuid[])`,
      [user.companyId, [fromCounterId, toCounterId], user.employeeId],
    );
    const from = res.rows.find((r: any) => r.id === fromCounterId);
    const to = res.rows.find((r: any) => r.id === toCounterId);
    if (!from) throw new BadRequestException('Sending counter not found in your company');
    if (!to) throw new BadRequestException('Receiving counter not found in your company');
    if (from.branch_id !== to.branch_id) {
      throw new BadRequestException('Balance transfer is between counters of the same branch — sending and receiving counters are in different branches');
    }
    resolveAccountBranch(user, from.branch_id);
    return { from, to, branchId: from.branch_id as string };
  }

  /** Sender bucket balance, locked (absent row = zero). */
  private async senderBalanceForUpdate(
    client: PoolClient, companyId: string, partyId: string,
    branchId: string, counterId: string,
  ) {
    const res = await client.query(
      `SELECT gold_balance::text AS gold, amount_balance::text AS amount
         FROM party_counter_balances
        WHERE company_id = $1 AND party_id = $2
          AND branch_id = $3 AND counter_id = $4
        FOR UPDATE`,
      [companyId, partyId, branchId, counterId],
    );
    return {
      gold: (res.rows[0]?.gold ?? '0') as string,
      amount: (res.rows[0]?.amount ?? '0') as string,
    };
  }

  async create(user: AuthedUser, dto: {
    partyId: string; fromCounterId: string; toCounterId: string;
    gold?: string; amount?: string; note?: string;
  }) {
    this.gate(user);
    if (!dto.partyId || !dto.fromCounterId || !dto.toCounterId) {
      throw new BadRequestException('Party, sending counter and receiving counter are required');
    }
    if (dto.fromCounterId === dto.toCounterId) {
      throw new BadRequestException('Sending and receiving counters must differ');
    }
    const { gold, amount } = parseTransferAmounts(dto);
    const note = vText(dto.note, 'Note', { max: 500 }) || null;
    return this.db.withTenant(user.companyId, async (client) => {
      await assertReferencesLive(client, user.companyId, [ref('party', dto.partyId)]);
      const party = await client.query(
        'SELECT id, name FROM parties WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL',
        [dto.partyId, user.companyId],
      );
      if (!party.rows[0]) throw new BadRequestException('Party not found in your company');
      const { from, to, branchId } = await this.loadCounters(
        client, user, dto.fromCounterId, dto.toCounterId,
      );
      // Sender rule: own counter, or Manager (any counter in branch).
      if (!mayUseAnyCounter(user) && !from.is_mine) {
        throw new ForbiddenException(
          `You can only send a balance transfer from your assigned counter — ${from.name} is another counter. Ask your Manager if needed.`,
        );
      }
      const balance = await this.senderBalanceForUpdate(
        client, user.companyId, dto.partyId, branchId, dto.fromCounterId,
      );
      assertTransferLeg(balance.gold, gold, 'Gold', from.name, GOLD_SCALE);
      assertTransferLeg(balance.amount, amount, 'Amount', from.name, MONEY_SCALE);
      const branch = await client.query(
        'SELECT code FROM branches WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL',
        [branchId, user.companyId],
      );
      if (!branch.rows[0]) throw new BadRequestException('Branch not found in your company');
      // Dual numbering at successful save; a refused save consumes
      // neither number. Pending moves nothing — balance stays sender.
      const numbers = await this.numbering.allocate(client, {
        companyId: user.companyId, branchId, branchCode: branch.rows[0].code,
        docType: 'PBT', year: new Date().getFullYear(),
      });
      const inserted = await client.query(
        `INSERT INTO ${TABLE}
           (company_id, branch_id, party_id, from_counter_id, to_counter_id,
            gold, amount, status, company_doc_no, branch_serial_no, note,
            requested_by, requested_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,'pending',$8,$9,$10,$11,now())
         RETURNING id`,
        [user.companyId, branchId, dto.partyId, dto.fromCounterId, dto.toCounterId,
         gold, amount, numbers.companyDocNo, numbers.branchSerialNo, note, user.employeeId],
      );
      const id = inserted.rows[0].id as string;
      await this.audit.log(client, {
        ...this.ctx(user), branchId, entityId: id, action: 'create',
        documentNo: numbers.companyDocNo,
        newValue: `pending: ${party.rows[0].name} ${gold} g / Rs ${amount} ${from.name} -> ${to.name}`,
      });
      const row = await this.fetchRow(client, user.companyId, id);
      return this.shape(row, user, await this.myCounterId(client, user));
    });
  }

  /** Lock the request and prove it is still pending. */
  private async lockPending(client: PoolClient, user: AuthedUser, id: string) {
    const res = await client.query(
      `SELECT * FROM ${TABLE}
        WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL FOR UPDATE`,
      [id, user.companyId],
    );
    const doc = res.rows[0];
    if (!doc) throw new NotFoundException('Transfer request not found');
    resolveAccountBranch(user, doc.branch_id);
    if (doc.status !== 'pending') {
      throw new BadRequestException(`Only a pending transfer can be actioned — this one is ${doc.status}`);
    }
    return doc;
  }

  /** Receiver rule: receiving counter's employee, or Manager. */
  private async assertReceiver(
    client: PoolClient, user: AuthedUser, doc: any, verb: string,
  ) {
    if (mayUseAnyCounter(user)) return;
    const myCounterId = await this.myCounterId(client, user);
    if (myCounterId && myCounterId === doc.to_counter_id) return;
    throw new ForbiddenException(
      `Only the receiving counter's employee or a Manager can ${verb} this transfer.`,
    );
  }

  async approve(user: AuthedUser, id: string) {
    this.gate(user);
    return this.db.withTenant(user.companyId, async (client) => {
      const doc = await this.lockPending(client, user, id);
      await this.assertReceiver(client, user, doc, 'approve');
      await assertReferencesLive(client, user.companyId, [
        ref('party', doc.party_id), ref('branch', doc.branch_id),
        ref('counter', doc.from_counter_id), ref('counter', doc.to_counter_id),
      ]);
      const counters = await client.query(
        `SELECT id, name FROM cash_counters
          WHERE company_id = $1 AND deleted_at IS NULL AND id = ANY($2::uuid[])`,
        [user.companyId, [doc.from_counter_id, doc.to_counter_id]],
      );
      if (counters.rows.length !== 2) {
        throw new BadRequestException('Sending or receiving counter not found in your company');
      }
      const fromName = counters.rows.find((r: any) => r.id === doc.from_counter_id)?.name ?? 'sending counter';
      // Lock both buckets in counter-id order (deadlock-free), then
      // revalidate sign-aware against the sender's CURRENT balance:
      // it may have moved since the request was raised.
      await client.query(
        `SELECT counter_id FROM party_counter_balances
          WHERE company_id = $1 AND party_id = $2 AND branch_id = $3
            AND counter_id = ANY($4::uuid[])
          ORDER BY counter_id FOR UPDATE`,
        [user.companyId, doc.party_id, doc.branch_id,
         [doc.from_counter_id, doc.to_counter_id]],
      );
      const balance = await this.senderBalanceForUpdate(
        client, user.companyId, doc.party_id, doc.branch_id, doc.from_counter_id,
      );
      const gold = String(doc.gold);
      const amount = String(doc.amount);
      assertTransferLeg(balance.gold, gold, 'Gold', fromName, GOLD_SCALE);
      assertTransferLeg(balance.amount, amount, 'Amount', fromName, MONEY_SCALE);
      // Two legs through the central posting service, same
      // transaction; overall party balance unchanged, no netting.
      await this.posting.applyPartyCounterDelta(
        client, user.companyId, doc.party_id,
        { branchId: doc.branch_id, counterId: doc.from_counter_id },
        dNeg(gold, GOLD_SCALE), dNeg(amount, MONEY_SCALE),
      );
      await this.posting.applyPartyCounterDelta(
        client, user.companyId, doc.party_id,
        { branchId: doc.branch_id, counterId: doc.to_counter_id },
        gold, amount,
      );
      await client.query(
        `UPDATE ${TABLE}
            SET status = 'approved', approved_by = $1, approved_at = now(), updated_at = now()
          WHERE id = $2 AND company_id = $3`,
        [user.employeeId, id, user.companyId],
      );
      await this.audit.log(client, {
        ...this.ctx(user), branchId: doc.branch_id, entityId: id, action: 'approve',
        documentNo: doc.company_doc_no, fieldName: 'status',
        oldValue: 'pending', newValue: `approved: ${gold} g / Rs ${amount} moved to receiving counter`,
      });
      const row = await this.fetchRow(client, user.companyId, id);
      return this.shape(row, user, await this.myCounterId(client, user));
    });
  }

  async reject(user: AuthedUser, id: string, reason: string) {
    this.gate(user);
    const clean = vText(reason, 'Reject reason', { required: true, max: 500 });
    if (clean.length < 3) throw new BadRequestException('A reject reason of at least 3 characters is required');
    return this.db.withTenant(user.companyId, async (client) => {
      const doc = await this.lockPending(client, user, id);
      await this.assertReceiver(client, user, doc, 'reject');
      await client.query(
        `UPDATE ${TABLE}
            SET status = 'rejected', rejected_by = $1, rejected_at = now(),
                reject_reason = $2, updated_at = now()
          WHERE id = $3 AND company_id = $4`,
        [user.employeeId, clean, id, user.companyId],
      );
      await this.audit.log(client, {
        ...this.ctx(user), branchId: doc.branch_id, entityId: id, action: 'reject',
        documentNo: doc.company_doc_no, fieldName: 'status',
        oldValue: 'pending', newValue: 'rejected', reason: clean,
      });
      const row = await this.fetchRow(client, user.companyId, id);
      return this.shape(row, user, await this.myCounterId(client, user));
    });
  }

  async cancel(user: AuthedUser, id: string, reason?: string) {
    this.gate(user);
    const clean = vText(reason, 'Cancel reason', { max: 500 }) || null;
    return this.db.withTenant(user.companyId, async (client) => {
      const doc = await this.lockPending(client, user, id);
      const myCounterId = await this.myCounterId(client, user);
      const allowed = mayUseAnyCounter(user)
        || doc.requested_by === user.employeeId
        || (!!myCounterId && myCounterId === doc.from_counter_id);
      if (!allowed) {
        throw new ForbiddenException('Only the requesting employee, the sending counter\'s employee or a Manager can cancel this transfer.');
      }
      await client.query(
        `UPDATE ${TABLE}
            SET status = 'cancelled', cancelled_by = $1, cancelled_at = now(),
                cancel_reason = $2, updated_at = now()
          WHERE id = $3 AND company_id = $4`,
        [user.employeeId, clean, id, user.companyId],
      );
      await this.audit.log(client, {
        ...this.ctx(user), branchId: doc.branch_id, entityId: id, action: 'cancel',
        documentNo: doc.company_doc_no, fieldName: 'status',
        oldValue: 'pending', newValue: 'cancelled', reason: clean,
      });
      const row = await this.fetchRow(client, user.companyId, id);
      return this.shape(row, user, myCounterId);
    });
  }

  /** Soft delete (reason mandatory). An approved transfer has posted
   *  balance legs, so it is never deleted — correct it with a new
   *  transfer back, keeping history whole. */
  async softDelete(user: AuthedUser, id: string, reason: string) {
    this.gate(user);
    const clean = vText(reason, 'Delete reason', { required: true, max: 500 });
    if (clean.length < 3) throw new BadRequestException('A delete reason of at least 3 characters is required');
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT * FROM ${TABLE}
          WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL FOR UPDATE`,
        [id, user.companyId],
      );
      const doc = res.rows[0];
      if (!doc) throw new NotFoundException('Transfer request not found');
      resolveAccountBranch(user, doc.branch_id);
      if (doc.status === 'approved') {
        throw new BadRequestException('An approved transfer cannot be deleted — send a new transfer back to correct it');
      }
      const myCounterId = await this.myCounterId(client, user);
      const allowed = mayUseAnyCounter(user)
        || doc.requested_by === user.employeeId
        || (!!myCounterId && myCounterId === doc.from_counter_id);
      if (!allowed) {
        throw new ForbiddenException('Only the requesting employee, the sending counter\'s employee or a Manager can delete this transfer.');
      }
      await client.query(
        `UPDATE ${TABLE}
            SET deleted_at = now(), deleted_by = $1, delete_reason = $2, updated_at = now()
          WHERE id = $3 AND company_id = $4`,
        [user.employeeId, clean, id, user.companyId],
      );
      await this.audit.log(client, {
        ...this.ctx(user), branchId: doc.branch_id, entityId: id, action: 'delete',
        documentNo: doc.company_doc_no, reason: clean,
      });
      return { ok: true };
    });
  }

  async restore(user: AuthedUser, id: string) {
    this.gate(user);
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT * FROM ${TABLE}
          WHERE id = $1 AND company_id = $2 AND deleted_at IS NOT NULL FOR UPDATE`,
        [id, user.companyId],
      );
      const doc = res.rows[0];
      if (!doc) throw new NotFoundException('Deleted transfer request not found');
      resolveAccountBranch(user, doc.branch_id);
      const myCounterId = await this.myCounterId(client, user);
      const allowed = mayUseAnyCounter(user)
        || doc.requested_by === user.employeeId
        || (!!myCounterId && myCounterId === doc.from_counter_id);
      if (!allowed) {
        throw new ForbiddenException('Only the requesting employee, the sending counter\'s employee or a Manager can restore this transfer.');
      }
      await client.query(
        `UPDATE ${TABLE}
            SET deleted_at = NULL, deleted_by = NULL, delete_reason = NULL, updated_at = now()
          WHERE id = $1 AND company_id = $2`,
        [id, user.companyId],
      );
      await this.audit.log(client, {
        ...this.ctx(user), branchId: doc.branch_id, entityId: id, action: 'restore',
        documentNo: doc.company_doc_no,
      });
      const row = await this.fetchRow(client, user.companyId, id);
      return this.shape(row, user, myCounterId);
    });
  }
}
