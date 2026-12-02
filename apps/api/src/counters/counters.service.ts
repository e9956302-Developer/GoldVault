import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { AuditService } from '../audit/audit.service';
import { AuthedUser } from '../auth/auth.types';
import { hasRight, requireRight } from '../auth/rights';

/**
 * Cash counters (spec section 8). Sessions open with a counted opening and
 * close with a counted closing; a difference requires a note. In Phase 1 the
 * expected closing equals the opening (no transaction movements yet — the
 * Phase 2 posting service will feed session movements).
 * All money/gold arithmetic happens in SQL on NUMERIC columns (build rule 3).
 */
@Injectable()
export class CountersService {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
  ) {}

  async list(user: AuthedUser) {
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT c.id, c.branch_id, c.name,
                (ec.employee_id IS NOT NULL OR $2) AS i_may_open,
                os.id AS open_session_id, os.opened_at, os.opening_gold, os.opening_cash
           FROM cash_counters c
           LEFT JOIN employee_counters ec ON ec.counter_id = c.id AND ec.employee_id = $1
           LEFT JOIN counter_sessions os ON os.counter_id = c.id AND os.closed_at IS NULL
          WHERE c.deleted_at IS NULL
          ORDER BY c.name`,
        [user.employeeId, hasRight(user, '*')],
      );
      return res.rows;
    });
  }

  async create(user: AuthedUser, dto: { branchId: string; name: string }) {
    requireRight(user, 'counters.manage');
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        'INSERT INTO cash_counters (company_id, branch_id, name) VALUES ($1,$2,$3) RETURNING id',
        [user.companyId, dto.branchId, dto.name],
      );
      await this.audit.log(client, {
        companyId: user.companyId, branchId: dto.branchId, employeeId: user.employeeId, sessionId: user.sessionId,
        deviceId: user.deviceId, entityTable: 'cash_counters', entityId: res.rows[0].id, action: 'create', newValue: dto.name,
      });
      return { id: res.rows[0].id };
    });
  }

  async assign(user: AuthedUser, counterId: string, employeeId: string) {
    requireRight(user, 'counters.manage');
    return this.db.withTenant(user.companyId, async (client) => {
      await client.query(
        'INSERT INTO employee_counters (employee_id, counter_id) VALUES ($1,$2) ON CONFLICT DO NOTHING',
        [employeeId, counterId],
      );
      await this.audit.log(client, {
        companyId: user.companyId, employeeId: user.employeeId, sessionId: user.sessionId, deviceId: user.deviceId,
        entityTable: 'cash_counters', entityId: counterId, action: 'assign_counter', newValue: employeeId,
      });
      return { ok: true };
    });
  }

  async rename(user: AuthedUser, counterId: string, name: string) {
    requireRight(user, 'counters.manage');
    return this.db.withTenant(user.companyId, async (client) => {
      const before = await client.query('SELECT * FROM cash_counters WHERE id = $1 AND deleted_at IS NULL', [counterId]);
      if (!before.rows[0]) throw new NotFoundException('Counter not found');
      await client.query('UPDATE cash_counters SET name = $2 WHERE id = $1', [counterId, name.trim()]);
      const after = await client.query('SELECT * FROM cash_counters WHERE id = $1', [counterId]);
      await this.audit.logDiff(client, {
        companyId: user.companyId, branchId: before.rows[0].branch_id, employeeId: user.employeeId,
        sessionId: user.sessionId, deviceId: user.deviceId, entityTable: 'cash_counters', entityId: counterId,
      }, before.rows[0], after.rows[0], ['name']);
      return { ok: true };
    });
  }

  async softDelete(user: AuthedUser, counterId: string, reason: string) {
    requireRight(user, 'counters.manage');
    return this.db.withTenant(user.companyId, async (client) => {
      const open = await client.query('SELECT id FROM counter_sessions WHERE counter_id = $1 AND closed_at IS NULL', [counterId]);
      if (open.rows[0]) throw new ConflictException('This counter has an open session — close the session before deleting the counter.');
      const res = await client.query(
        'UPDATE cash_counters SET deleted_at = now(), deleted_by = $2, delete_reason = $3 WHERE id = $1 AND deleted_at IS NULL RETURNING id, branch_id',
        [counterId, user.employeeId, reason],
      );
      if (!res.rows[0]) throw new NotFoundException('Counter not found');
      await this.audit.log(client, {
        companyId: user.companyId, branchId: res.rows[0].branch_id, employeeId: user.employeeId, sessionId: user.sessionId,
        deviceId: user.deviceId, entityTable: 'cash_counters', entityId: counterId, action: 'delete', reason,
      });
      return { ok: true };
    });
  }

  async open(user: AuthedUser, counterId: string, dto: { openingGold: string; openingCash: string }) {
    return this.db.withTenant(user.companyId, async (client) => {
      const access = await client.query(
        `SELECT c.branch_id FROM cash_counters c
          LEFT JOIN employee_counters ec ON ec.counter_id = c.id AND ec.employee_id = $2
          WHERE c.id = $1 AND c.deleted_at IS NULL AND (ec.employee_id IS NOT NULL OR $3)`,
        [counterId, user.employeeId, hasRight(user, '*')],
      );
      if (!access.rows[0]) throw new NotFoundException('Counter not found or not assigned to you');
      try {
        const res = await client.query(
          `INSERT INTO counter_sessions (counter_id, company_id, branch_id, opened_by, opening_gold, opening_cash)
           VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
          [counterId, user.companyId, access.rows[0].branch_id, user.employeeId, dto.openingGold, dto.openingCash],
        );
        await this.audit.log(client, {
          companyId: user.companyId, branchId: access.rows[0].branch_id, employeeId: user.employeeId,
          sessionId: user.sessionId, deviceId: user.deviceId, entityTable: 'counter_sessions',
          entityId: res.rows[0].id, action: 'counter_open',
          newValue: `gold ${dto.openingGold} g, cash Rs ${dto.openingCash}`,
        });
        return { sessionId: res.rows[0].id };
      } catch (err: any) {
        if (err?.code === '23505') throw new ConflictException('This counter already has an open session');
        throw err;
      }
    });
  }

  async close(user: AuthedUser, sessionId: string, dto: { countedGold: string; countedCash: string; differenceNote?: string }) {
    return this.db.withTenant(user.companyId, async (client) => {
      const ses = await client.query(
        'SELECT * FROM counter_sessions WHERE id = $1 AND closed_at IS NULL FOR UPDATE',
        [sessionId],
      );
      if (!ses.rows[0]) throw new NotFoundException('Open session not found');
      const s = ses.rows[0];
      // Expected = opening + the session's posted movements (spec section 8).
      // Difference computed in SQL on NUMERICs.
      const mv = await client.query(
        'SELECT COALESCE(SUM(gold_delta),0) AS g, COALESCE(SUM(amount_delta),0) AS a FROM counter_movements WHERE session_id = $1',
        [sessionId],
      );
      const expectedGold = `(${s.opening_gold} + ${mv.rows[0].g})`;
      const expectedCash = `(${s.opening_cash} + ${mv.rows[0].a})`;
      const diff = await client.query(
        `SELECT ($1::numeric - ${expectedGold}::numeric) AS d_gold, ($2::numeric - ${expectedCash}::numeric) AS d_cash`,
        [dto.countedGold, dto.countedCash],
      );
      const dGold = diff.rows[0].d_gold as string;
      const dCash = diff.rows[0].d_cash as string;
      if ((Number(dGold) !== 0 || Number(dCash) !== 0) && !dto.differenceNote?.trim()) {
        throw new BadRequestException(
          `Counted closing differs from expected (gold ${dGold} g, cash Rs ${dCash}) — a difference note is required`,
        );
      }
      await client.query(
        `UPDATE counter_sessions SET closed_by = $1, closed_at = now(), counted_gold = $2, counted_cash = $3, difference_note = $4 WHERE id = $5`,
        [user.employeeId, dto.countedGold, dto.countedCash, dto.differenceNote ?? null, sessionId],
      );
      await this.audit.log(client, {
        companyId: user.companyId, branchId: s.branch_id, employeeId: user.employeeId, sessionId: user.sessionId,
        deviceId: user.deviceId, entityTable: 'counter_sessions', entityId: sessionId, action: 'counter_close',
        newValue: `counted gold ${dto.countedGold} g, cash Rs ${dto.countedCash}; difference gold ${dGold} g, cash Rs ${dCash}`,
        reason: dto.differenceNote ?? null,
      });
      return { ok: true, difference: { gold: dGold, cash: dCash } };
    });
  }
}
