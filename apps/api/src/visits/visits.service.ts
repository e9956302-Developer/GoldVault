import {
  BadRequestException, ForbiddenException, Injectable, NotFoundException,
} from '@nestjs/common';
import { PoolClient } from 'pg';
import { DbService } from '../db/db.service';
import { AuditService } from '../audit/audit.service';
import { AuthedUser } from '../auth/auth.types';
import { hasRight, isManagementOnlyAccount, requireRight } from '../auth/rights';
import { branchScopeForList, resolveAccountBranch } from '../auth/branch-resolution';
import { VISIT_FAMILIES, isVisitFamily } from './visits';
import { loadVisitEntries, loadVisitTotalsMap } from './visit-entries';
import { autoCloseStaleVisits, insertVisit } from './visit-posting';
import { assertCounterSessionLive, assertReferencesLive, ref } from '../posting/deleted-reference.guard';
import { assertOwnCounter, assertOwnCounterSession } from '../counters/counter-binding';

/**
 * Customer Visits (owner, 16 Dec 2026 — plan
 * goldvault-customer-visit-session-plan.md). Grouping layer only:
 * documents keep their own numbering/posting/returns; visit totals
 * are computed from linked party-ledger entries. Rights:
 * visits.view/add/edit/close/reopen/print/export (+delete/restore
 * soft-delete standard); Owner portal has no Customer Visits page
 * at all (owner, 16 Dec 2026) — every action is an operation.
 * Tenant isolation explicit on every query.
 */
const VISIT_SELECT = `
  SELECT v.*, p.name AS party_name, p.mobile AS party_mobile,
         b.name AS branch_name, b.code AS branch_code,
         c.name AS counter_name,
         ob.full_name AS opened_by_name, cb.full_name AS closed_by_name
    FROM customer_visits v
    JOIN parties p ON p.id = v.party_id AND p.company_id = v.company_id
    JOIN branches b ON b.id = v.branch_id AND b.company_id = v.company_id
    LEFT JOIN cash_counters c ON c.id = v.counter_id AND c.company_id = v.company_id
    LEFT JOIN employees ob ON ob.id = v.opened_by AND ob.company_id = v.company_id
    LEFT JOIN employees cb ON cb.id = v.closed_by AND cb.company_id = v.company_id`;

@Injectable()
export class VisitsService {
  constructor(private readonly db: DbService, private readonly audit: AuditService) {}

  private ctx(user: AuthedUser, branchId?: string | null) {
    return {
      companyId: user.companyId, branchId: branchId ?? user.branchId,
      employeeId: user.employeeId, sessionId: user.sessionId,
      deviceId: user.deviceId, entityTable: 'customer_visits',
    };
  }

  /** visits.<action> gate. Every action is an operation (owner,
   *  16 Dec 2026: no Customer Visits in the Owner portal).
   *  visits.manage implies every action; an individual revoke of the
   *  action itself still wins. */
  requireVisitRight(user: AuthedUser, action: string): void {
    if (isManagementOnlyAccount(user)) {
      throw new ForbiddenException('Company Admin accounts manage the company and do not run operations. Use an employee account for operations.');
    }
    if ((user.revokedRights ?? []).includes(`visits.${action}`)) {
      throw new ForbiddenException(`Missing right: visits.${action}`);
    }
    if (hasRight(user, `visits.${action}`) || hasRight(user, 'visits.manage')) return;
    requireRight(user, `visits.${action}`); // package / missing-right message
  }

  private isoDay(v: any): string | null {
    if (!v) return null;
    if (v instanceof Date) return v.toISOString().slice(0, 10);
    return String(v).slice(0, 10);
  }

  private shape(row: any, totals?: any) {
    return {
      ...row,
      visit_date: this.isoDay(row.visit_date),
      opening_gold: String(row.opening_gold ?? '0'),
      opening_cash: String(row.opening_cash ?? '0'),
      entry_count: totals?.entry_count ?? 0,
      gold_in: totals?.gold_in ?? '0', gold_out: totals?.gold_out ?? '0',
      gold_net: totals?.gold_net ?? '0',
      cash_in: totals?.cash_in ?? '0', cash_out: totals?.cash_out ?? '0',
      cash_net: totals?.cash_net ?? '0',
      closing_gold: totals?.closing_gold ?? String(row.opening_gold ?? '0'),
      closing_cash: totals?.closing_cash ?? String(row.opening_cash ?? '0'),
    };
  }

  private async loadVisit(client: PoolClient, companyId: string, id: string, includeDeleted = false) {
    const res = await client.query(
      `${VISIT_SELECT} WHERE v.id = $1 AND v.company_id = $2 ${includeDeleted ? '' : 'AND v.deleted_at IS NULL'}`,
      [id, companyId],
    );
    if (!res.rows[0]) throw new NotFoundException('Visit not found');
    return res.rows[0];
  }

  async list(user: AuthedUser, f: {
    date?: string; from?: string; to?: string; partyId?: string; branchId?: string;
    status?: string; search?: string; deleted?: boolean; counterSessionId?: string;
    shiftLabel?: string;
  }) {
    this.requireVisitRight(user, 'view');
    // Single branch (owner, 16 Dec 2026): branch staff list only their
    // one branch (a different named branch is refused 403).
    const branchId = branchScopeForList(user, f.branchId);
    return this.db.withTenant(user.companyId, async (client) => {
      await autoCloseStaleVisits(client, user.companyId);
      const res = await client.query(
        `${VISIT_SELECT}
          WHERE v.company_id = $1
            AND ($2::boolean AND v.deleted_at IS NOT NULL OR NOT $2::boolean AND v.deleted_at IS NULL)
            AND ($3::date IS NULL OR v.visit_date = $3)
            AND ($4::date IS NULL OR v.visit_date >= $4)
            AND ($5::date IS NULL OR v.visit_date <= $5)
            AND ($6::uuid IS NULL OR v.party_id = $6)
            AND ($7::uuid IS NULL OR v.branch_id = $7)
            AND ($8::text IS NULL OR v.status = $8)
            AND ($9::uuid IS NULL OR v.counter_session_id = $9)
            AND ($10::text IS NULL OR v.shift_label = $10)
            AND ($11::text IS NULL OR v.visit_no ILIKE '%' || $11 || '%'
                 OR v.branch_serial_no ILIKE '%' || $11 || '%'
                 OR p.name ILIKE '%' || $11 || '%'
                 OR EXISTS (SELECT 1 FROM customer_visit_documents l
                              JOIN party_ledger_entries e
                                ON e.company_id = l.company_id
                               AND e.entity_table = l.entity_table
                               AND e.entity_id = l.entity_id
                             WHERE l.visit_id = v.id AND l.company_id = v.company_id
                               AND l.deleted_at IS NULL
                               AND e.document_no ILIKE '%' || $11 || '%'))
          ORDER BY v.visit_date DESC, v.opened_at DESC
          LIMIT 10000`,
        [
          user.companyId, !!f.deleted, f.date ?? null, f.from ?? null, f.to ?? null,
          f.partyId ?? null, branchId, f.status ?? null,
          f.counterSessionId ?? null, f.shiftLabel ?? null, f.search?.trim() || null,
        ],
      );
      const totals = await loadVisitTotalsMap(client, user.companyId, res.rows);
      const visits = res.rows.map((r: any) => this.shape(r, totals.get(r.id)));

      // Summary strip: today's visits (branch filter applies).
      const today = await client.query(
        `SELECT v.id, v.status, v.party_id, v.opening_gold, v.opening_cash
           FROM customer_visits v
          WHERE v.company_id = $1 AND v.deleted_at IS NULL
            AND v.visit_date = CURRENT_DATE
            AND ($2::uuid IS NULL OR v.branch_id = $2)`,
        [user.companyId, branchId],
      );
      const todayTotals = await loadVisitTotalsMap(client, user.companyId, today.rows);
      let goldNet = 0, cashNet = 0;
      for (const t of todayTotals.values()) {
        goldNet += Number(t.gold_net); cashNet += Number(t.cash_net);
      }
      const summary = {
        visits_today: today.rows.length,
        open: today.rows.filter((r: any) => r.status === 'open').length,
        closed: today.rows.filter((r: any) => r.status === 'closed').length,
        parties_today: new Set(today.rows.map((r: any) => r.party_id)).size,
        gold_net_today: goldNet.toFixed(3),
        cash_net_today: cashNet.toFixed(2),
      };
      return { visits, summary };
    });
  }

  async get(user: AuthedUser, id: string) {
    this.requireVisitRight(user, 'view');
    return this.db.withTenant(user.companyId, async (client) => {
      await autoCloseStaleVisits(client, user.companyId);
      const row = await this.loadVisit(client, user.companyId, id, true);
      const { entries, totals } = await loadVisitEntries(client, user.companyId, row);
      return { ...this.shape(row, totals), entries };
    });
  }

  /** The caller's current open visit (visit bar adoption): latest
   *  open visit today in the caller's branch, optionally for a party
   *  or counter session. Null when none. */
  async open(user: AuthedUser, f: { partyId?: string; counterSessionId?: string }) {
    this.requireVisitRight(user, 'view');
    return this.db.withTenant(user.companyId, async (client) => {
      await autoCloseStaleVisits(client, user.companyId);
      const res = await client.query(
        `${VISIT_SELECT}
          WHERE v.company_id = $1 AND v.deleted_at IS NULL AND v.status = 'open'
            AND v.visit_date = CURRENT_DATE
            AND ($2::uuid IS NULL OR v.branch_id = $2)
            AND ($3::uuid IS NULL OR v.party_id = $3)
            AND ($4::uuid IS NULL OR v.counter_session_id = $4)
          ORDER BY (v.opened_by = $5) DESC, v.opened_at DESC
          LIMIT 1`,
        [user.companyId, user.branchId ?? null, f.partyId ?? null,
         f.counterSessionId ?? null, user.employeeId],
      );
      if (!res.rows[0]) return null;
      const totals = await loadVisitTotalsMap(client, user.companyId, res.rows);
      return this.shape(res.rows[0], totals.get(res.rows[0].id));
    });
  }

  async create(user: AuthedUser, dto: {
    partyId: string; branchId?: string; counterId?: string;
    counterSessionId?: string; note?: string; shiftLabel?: string;
  }) {
    this.requireVisitRight(user, 'add');
    if (!dto.partyId) throw new BadRequestException('Choose a party first');
    // Single branch: branch staff open visits only in their one
    // branch (different client-sent branchId refused 403); management
    // accounts may name a same-company branch.
    const branchId = resolveAccountBranch(user, dto.branchId);
    return this.db.withTenant(user.companyId, async (client) => {
      await assertReferencesLive(client, user.companyId, [
        ref('party', dto.partyId), ref('branch', branchId), ref('counter', dto.counterId),
      ]);
      await assertCounterSessionLive(client, user.companyId, dto.counterSessionId);
      await assertOwnCounterSession(client, user, dto.counterSessionId);
      await assertOwnCounter(client, user, dto.counterId);
      await autoCloseStaleVisits(client, user.companyId, dto.partyId, branchId);
      let counterId = dto.counterId ?? null;
      if (dto.counterSessionId) {
        const ses = await client.query(
          `SELECT counter_id, branch_id, closed_at FROM counter_sessions
            WHERE id = $1 AND company_id = $2`,
          [dto.counterSessionId, user.companyId],
        );
        if (!ses.rows[0]) throw new BadRequestException('Counter session not found');
        if (ses.rows[0].branch_id !== branchId) {
          throw new BadRequestException('Counter session belongs to another branch');
        }
        if (ses.rows[0].closed_at) throw new BadRequestException('Counter session is closed');
        counterId = ses.rows[0].counter_id;
      } else if (counterId) {
        const c = await client.query(
          'SELECT id FROM cash_counters WHERE id = $1 AND company_id = $2 AND branch_id = $3 AND deleted_at IS NULL',
          [counterId, user.companyId, branchId],
        );
        if (!c.rows[0]) throw new BadRequestException('Counter not found in this branch');
      }

      // Idempotent start: an open visit for the same sitting is
      // returned instead of a duplicate. A visit at another counter
      // is a separate sitting — warn, do not block (plan §4).
      const existing = await client.query(
        `${VISIT_SELECT}
          WHERE v.company_id = $1 AND v.party_id = $2 AND v.branch_id = $3
            AND v.status = 'open' AND v.deleted_at IS NULL
            AND v.visit_date = CURRENT_DATE
          ORDER BY v.opened_at DESC`,
        [user.companyId, dto.partyId, branchId],
      );
      const sameSitting = existing.rows.find((r: any) =>
        !r.counter_session_id || !dto.counterSessionId
        || r.counter_session_id === dto.counterSessionId);
      if (sameSitting) {
        const totals = await loadVisitTotalsMap(client, user.companyId, [sameSitting]);
        return {
          ...this.shape(sameSitting, totals.get(sameSitting.id)),
          warning: `Visit ${sameSitting.visit_no} is already open for this party`,
        };
      }
      const otherCounter = existing.rows[0];

      const visit = await insertVisit(client, {
        companyId: user.companyId, branchId, partyId: dto.partyId,
        counterId, counterSessionId: dto.counterSessionId ?? null,
        shiftLabel: dto.shiftLabel ?? null, note: dto.note ?? null,
        openedBy: user.employeeId,
      });
      await this.audit.log(client, {
        ...this.ctx(user, branchId), entityId: visit.id, documentNo: visit.visit_no,
        action: 'create', newValue: `visit opened for party ${dto.partyId}`,
      });
      const row = await this.loadVisit(client, user.companyId, visit.id);
      return {
        ...this.shape(row),
        warning: otherCounter
          ? `This party also has open visit ${otherCounter.visit_no} at another counter`
          : null,
      };
    });
  }

  async update(user: AuthedUser, id: string, dto: { note?: string; shiftLabel?: string }) {
    this.requireVisitRight(user, 'edit');
    return this.db.withTenant(user.companyId, async (client) => {
      const before = await this.loadVisit(client, user.companyId, id);
      const res = await client.query(
        `UPDATE customer_visits
            SET note = COALESCE($3, note), shift_label = COALESCE($4, shift_label)
          WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL
          RETURNING id`,
        [id, user.companyId, dto.note ?? null, dto.shiftLabel ?? null],
      );
      if (!res.rows[0]) throw new NotFoundException('Visit not found');
      await this.audit.logDiff(client,
        { ...this.ctx(user, before.branch_id), entityId: id, documentNo: before.visit_no },
        before, { ...before, note: dto.note ?? before.note, shift_label: dto.shiftLabel ?? before.shift_label },
        ['note', 'shift_label']);
      const row = await this.loadVisit(client, user.companyId, id);
      const totals = await loadVisitTotalsMap(client, user.companyId, [row]);
      return this.shape(row, totals.get(id));
    });
  }

  async close(user: AuthedUser, id: string) {
    this.requireVisitRight(user, 'close');
    return this.db.withTenant(user.companyId, async (client) => {
      const visit = await this.loadVisit(client, user.companyId, id);
      if (visit.status === 'closed') throw new BadRequestException('Visit is already closed');
      await client.query(
        `UPDATE customer_visits
            SET status = 'closed', closed_by = $3, closed_at = now(), auto_closed = false
          WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL`,
        [id, user.companyId, user.employeeId],
      );
      await this.audit.log(client, {
        ...this.ctx(user, visit.branch_id), entityId: id, documentNo: visit.visit_no,
        action: 'visit_close', oldValue: 'open', newValue: 'closed',
      });
      const row = await this.loadVisit(client, user.companyId, id);
      const { entries, totals } = await loadVisitEntries(client, user.companyId, row);
      return { ...this.shape(row, totals), entries };
    });
  }

  async reopen(user: AuthedUser, id: string, reason: string) {
    this.requireVisitRight(user, 'reopen');
    if (!reason?.trim()) throw new BadRequestException('A reason is required to reopen a visit');
    return this.db.withTenant(user.companyId, async (client) => {
      const visit = await this.loadVisit(client, user.companyId, id);
      if (visit.status === 'open') throw new BadRequestException('Visit is already open');
      // Same shift only: today, and its counter session (if any) open.
      if (this.isoDay(visit.visit_date) !== new Date().toISOString().slice(0, 10)) {
        throw new BadRequestException('Only a visit from the current shift/day can be reopened');
      }
      if (visit.counter_session_id) {
        const ses = await client.query(
          'SELECT closed_at FROM counter_sessions WHERE id = $1 AND company_id = $2',
          [visit.counter_session_id, user.companyId],
        );
        if (!ses.rows[0] || ses.rows[0].closed_at) {
          throw new BadRequestException('The counter session for this visit is closed — start a new visit');
        }
      }
      await client.query(
        `UPDATE customer_visits
            SET status = 'open', closed_by = NULL, closed_at = NULL, auto_closed = false
          WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL`,
        [id, user.companyId],
      );
      await this.audit.log(client, {
        ...this.ctx(user, visit.branch_id), entityId: id, documentNo: visit.visit_no,
        action: 'visit_reopen', oldValue: 'closed', newValue: 'open', reason,
      });
      const row = await this.loadVisit(client, user.companyId, id);
      const totals = await loadVisitTotalsMap(client, user.companyId, [row]);
      return this.shape(row, totals.get(id));
    });
  }

  async delete(user: AuthedUser, id: string, reason: string) {
    this.requireVisitRight(user, 'delete');
    if (!reason?.trim()) throw new BadRequestException('A reason is required to delete a visit');
    return this.db.withTenant(user.companyId, async (client) => {
      const visit = await this.loadVisit(client, user.companyId, id);
      const linked = await client.query(
        `SELECT COUNT(*)::int AS n FROM customer_visit_documents
          WHERE visit_id = $1 AND company_id = $2 AND deleted_at IS NULL`,
        [id, user.companyId],
      );
      if (linked.rows[0].n > 0) {
        throw new BadRequestException(
          `Visit ${visit.visit_no} has ${linked.rows[0].n} linked document(s) — unlink them before deleting the visit`);
      }
      await client.query(
        `UPDATE customer_visits SET deleted_at = now(), deleted_by = $3, delete_reason = $4
          WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL`,
        [id, user.companyId, user.employeeId, reason],
      );
      await this.audit.log(client, {
        ...this.ctx(user, visit.branch_id), entityId: id, documentNo: visit.visit_no,
        action: 'delete', reason,
      });
      return { id, deleted: true };
    });
  }

  async restore(user: AuthedUser, id: string) {
    this.requireVisitRight(user, 'restore');
    return this.db.withTenant(user.companyId, async (client) => {
      const visit = await this.loadVisit(client, user.companyId, id, true);
      if (!visit.deleted_at) throw new BadRequestException('Visit is not deleted');
      await client.query(
        `UPDATE customer_visits SET deleted_at = NULL, deleted_by = NULL, delete_reason = NULL
          WHERE id = $1 AND company_id = $2`,
        [id, user.companyId],
      );
      await this.audit.log(client, {
        ...this.ctx(user, visit.branch_id), entityId: id, documentNo: visit.visit_no,
        action: 'restore',
      });
      const row = await this.loadVisit(client, user.companyId, id);
      const totals = await loadVisitTotalsMap(client, user.companyId, [row]);
      return this.shape(row, totals.get(id));
    });
  }

  /** Manual link / move a document into this visit. Posted figures
   *  never change; the document must be the visit party's, in the
   *  visit branch, and the visit must be open. */
  async link(user: AuthedUser, visitId: string, dto: {
    entityTable: string; entityId: string; reason?: string;
  }) {
    this.requireVisitRight(user, 'edit');
    if (!isVisitFamily(dto.entityTable)) {
      throw new BadRequestException(`Documents of type ${dto.entityTable} cannot be linked to a visit`);
    }
    return this.db.withTenant(user.companyId, async (client) => {
      const visit = await this.loadVisit(client, user.companyId, visitId);
      if (visit.status !== 'open') {
        throw new BadRequestException('Visit is closed — reopen it before linking documents');
      }
      const doc = await client.query(
        `SELECT id, party_id, branch_id, company_doc_no FROM ${dto.entityTable}
          WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL`,
        [dto.entityId, user.companyId],
      );
      if (!doc.rows[0]) throw new NotFoundException('Document not found');
      if (doc.rows[0].party_id !== visit.party_id) {
        throw new BadRequestException('Document belongs to a different party than the visit');
      }
      if (doc.rows[0].branch_id !== visit.branch_id) {
        throw new BadRequestException('Document belongs to a different branch than the visit');
      }
      const current = await client.query(
        `SELECT l.id, l.visit_id, v.visit_no FROM customer_visit_documents l
           JOIN customer_visits v ON v.id = l.visit_id AND v.company_id = l.company_id
          WHERE l.company_id = $1 AND l.entity_table = $2 AND l.entity_id = $3
            AND l.deleted_at IS NULL`,
        [user.companyId, dto.entityTable, dto.entityId],
      );
      if (current.rows[0]?.visit_id === visitId) {
        return { ok: true, visit_id: visitId, already_linked: true };
      }
      if (current.rows[0] && !dto.reason?.trim()) {
        throw new BadRequestException(
          `Document is already in visit ${current.rows[0].visit_no} — a reason is required to move it`);
      }
      if (current.rows[0]) {
        await client.query(
          `UPDATE customer_visit_documents
              SET deleted_at = now(), deleted_by = $2, delete_reason = $3
            WHERE id = $1 AND company_id = $4`,
          [current.rows[0].id, user.employeeId, dto.reason, user.companyId],
        );
      }
      await client.query(
        `INSERT INTO customer_visit_documents
           (company_id, visit_id, entity_table, entity_id, link_source, linked_by)
         VALUES ($1,$2,$3,$4,'manual',$5)`,
        [user.companyId, visitId, dto.entityTable, dto.entityId, user.employeeId],
      );
      await this.audit.log(client, {
        ...this.ctx(user, visit.branch_id), entityId: visitId, documentNo: visit.visit_no,
        action: 'visit_link',
        oldValue: current.rows[0]?.visit_no ?? null,
        newValue: `${dto.entityTable} ${doc.rows[0].company_doc_no ?? dto.entityId} linked to visit ${visit.visit_no} (manual)`,
        reason: dto.reason ?? null,
      });
      return { ok: true, visit_id: visitId, moved_from: current.rows[0]?.visit_no ?? null };
    });
  }

  async unlink(user: AuthedUser, visitId: string, dto: {
    entityTable: string; entityId: string; reason: string;
  }) {
    this.requireVisitRight(user, 'edit');
    if (!dto.reason?.trim()) throw new BadRequestException('A reason is required to unlink a document');
    return this.db.withTenant(user.companyId, async (client) => {
      const visit = await this.loadVisit(client, user.companyId, visitId);
      const res = await client.query(
        `UPDATE customer_visit_documents
            SET deleted_at = now(), deleted_by = $4, delete_reason = $5
          WHERE visit_id = $1 AND company_id = $2 AND entity_table = $3
            AND entity_id = $6 AND deleted_at IS NULL
          RETURNING id`,
        [visitId, user.companyId, dto.entityTable, user.employeeId, dto.reason, dto.entityId],
      );
      if (!res.rows[0]) throw new NotFoundException('Document is not linked to this visit');
      await this.audit.log(client, {
        ...this.ctx(user, visit.branch_id), entityId: visitId, documentNo: visit.visit_no,
        action: 'visit_unlink',
        newValue: `${dto.entityTable} ${dto.entityId} unlinked from visit ${visit.visit_no}`,
        reason: dto.reason,
      });
      return { ok: true, unlinked: true };
    });
  }

  /** Which visit a document sits in (document Details). */
  async documentVisit(user: AuthedUser, entityTable: string, entityId: string) {
    this.requireVisitRight(user, 'view');
    if (!isVisitFamily(entityTable)) {
      throw new BadRequestException(`Documents of type ${entityTable} cannot be linked to a visit`);
    }
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `${VISIT_SELECT}
           JOIN customer_visit_documents l
             ON l.visit_id = v.id AND l.company_id = v.company_id AND l.deleted_at IS NULL
          WHERE v.company_id = $1 AND v.deleted_at IS NULL
            AND l.entity_table = $2 AND l.entity_id = $3`,
        [user.companyId, entityTable, entityId],
      );
      if (!res.rows[0]) return null;
      const totals = await loadVisitTotalsMap(client, user.companyId, res.rows);
      return this.shape(res.rows[0], totals.get(res.rows[0].id));
    });
  }

  /** Visit Summary print data (combined print; template rendering
   *  also available as print docType visit_summary). */
  async printSummary(user: AuthedUser, id: string) {
    this.requireVisitRight(user, 'print');
    return this.db.withTenant(user.companyId, async (client) => {
      const row = await this.loadVisit(client, user.companyId, id, true);
      const { entries, totals } = await loadVisitEntries(client, user.companyId, row);
      return { ...this.shape(row, totals), entries };
    });
  }

  async exportRows(user: AuthedUser, f: Parameters<VisitsService['list']>[1]) {
    this.requireVisitRight(user, 'export');
    const { visits } = await this.list(user, f);
    return visits;
  }

  /**
   * Optional one-time backfill (plan §6): group unlinked posted party
   * documents in a date range into closed visits by party/branch/day.
   * Reversible by unlink. Employee tool — visits.edit (a non-Owner
   * company_admin.manage holder keeps it; Owner portal has no Visits).
   */
  async backfill(user: AuthedUser, dto: { from: string; to: string; branchId?: string }) {
    if (isManagementOnlyAccount(user)) this.requireVisitRight(user, 'edit');
    else if (!hasRight(user, 'company_admin.manage')) this.requireVisitRight(user, 'edit');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dto.from ?? '') || !/^\d{4}-\d{2}-\d{2}$/.test(dto.to ?? '')
        || dto.from > dto.to) {
      throw new BadRequestException('Choose a valid date range');
    }
    // Single branch: branch staff backfill only their one branch.
    const branchId = branchScopeForList(user, dto.branchId);
    return this.db.withTenant(user.companyId, async (client) => {
      const unions = Object.keys(VISIT_FAMILIES).map((t) => `
        SELECT '${t}' AS entity_table, d.id AS entity_id, d.party_id, d.branch_id,
               d.doc_date, d.created_at
          FROM ${t} d
         WHERE d.company_id = $1 AND d.deleted_at IS NULL
           AND d.party_id IS NOT NULL AND d.company_doc_no IS NOT NULL
           AND d.doc_date >= $2::date AND d.doc_date <= $3::date
           AND ($4::uuid IS NULL OR d.branch_id = $4)
           AND NOT EXISTS (SELECT 1 FROM customer_visit_documents l
                            WHERE l.company_id = d.company_id
                              AND l.entity_table = '${t}' AND l.entity_id = d.id
                              AND l.deleted_at IS NULL)`).join('\n        UNION ALL');
      const docs = await client.query(
        `${unions} ORDER BY doc_date, created_at`,
        [user.companyId, dto.from, dto.to, branchId],
      );
      const groups = new Map<string, any[]>();
      for (const d of docs.rows) {
        const key = `${d.party_id}:${d.branch_id}:${this.isoDay(d.doc_date)}`;
        groups.set(key, [...(groups.get(key) ?? []), d]);
      }
      let visitsCreated = 0;
      for (const group of groups.values()) {
        const first = group[0];
        const visit = await insertVisit(client, {
          companyId: user.companyId, branchId: first.branch_id, partyId: first.party_id,
          note: 'Backfill', openedBy: user.employeeId,
        });
        // Backfilled visits are historical: date them to the documents
        // and close them (opening balances are today's snapshot — the
        // running figures are visit arithmetic, noted in the plan).
        await client.query(
          `UPDATE customer_visits
              SET visit_date = $3::date, status = 'closed', closed_at = now(),
                  closed_by = $4, auto_closed = true
            WHERE id = $1 AND company_id = $2`,
          [visit.id, user.companyId, this.isoDay(first.doc_date), user.employeeId],
        );
        for (const d of group) {
          await client.query(
            `INSERT INTO customer_visit_documents
               (company_id, visit_id, entity_table, entity_id, link_source, linked_by)
             VALUES ($1,$2,$3,$4,'manual',$5)
             ON CONFLICT (company_id, entity_table, entity_id) WHERE deleted_at IS NULL DO NOTHING`,
            [user.companyId, visit.id, d.entity_table, d.entity_id, user.employeeId],
          );
        }
        visitsCreated += 1;
      }
      await this.audit.log(client, {
        ...this.ctx(user), entityId: null, action: 'visit_backfill',
        newValue: `${docs.rows.length} documents grouped into ${visitsCreated} visits (${dto.from} to ${dto.to})`,
      });
      return { ok: true, documents: docs.rows.length, visits_created: visitsCreated };
    });
  }
}
