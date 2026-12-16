import { BadRequestException, Injectable } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { AuditService } from '../audit/audit.service';
import { AuthedUser } from '../auth/auth.types';
import { isBranchManagementAccount, ownBranchId, resolveAccountBranch } from '../auth/branch-resolution';
import { requireRight } from '../auth/rights';
import { NotificationsService, NotificationRow } from '../notifications/notifications.service';
import { vRate } from '../common/validate';

/**
 * Branch gold rate register (REQ-136, spec decision 27): append-only,
 * effective-dated gold rates per branch. The current rate is the entry with
 * the greatest effective_at at or before now (ties: later-created wins) and
 * carries forward indefinitely. Entries are never edited or deleted — there
 * is deliberately no update or delete path in this service or its controller.
 * Documents keep their own header rates; this register only prefills forms
 * and answers "what was the branch rate, and when did it change".
 * Tenant isolation: every query carries an explicit company_id predicate
 * (RLS is enabled, not FORCEd, and the app connects as table owner, so RLS
 * alone does not scope anything — see company-admin).
 */
@Injectable()
export class GoldRatesService {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  /** Resolve which branch a read/write targets, through the central
   *  branch resolution (branch-resolution.ts): branch staff always act
   *  on their single branch (a different named branch is refused 403);
   *  naming another branch of the same company remains a
   *  management-account act (Owner / company_admin.manage / SaaS
   *  Admin — the Branches page) — the queries below still prove the
   *  branch belongs to the caller's company. */
  private targetBranch(user: AuthedUser, branchId?: string): string {
    return resolveAccountBranch(user, branchId);
  }

  /** The rate effective at a moment: latest entry with effective_at <= moment.
   *  For a date, the moment is the end of that date.
   *
   *  Operational prefill (16 Dec 2026): branch staff reading the
   *  CURRENT rate of their own single branch need no gold_rate.view —
   *  every branch transaction form prefills from it, including for
   *  staff who hold no gold-rate grant. Anything beyond that still
   *  requires the view right: a point-in-time (date) read is history;
   *  naming another branch is a management act, and management
   *  accounts (Owner / company_admin.manage / SaaS Admin) are not
   *  single-branch staff, so their reads — own branch or another —
   *  keep requiring gold_rate.view (the Owner's '*' passes as a
   *  management right). Branch staff naming another branch are
   *  refused by targetBranch regardless of the view right. */
  async current(user: AuthedUser, branchId?: string, date?: string) {
    const requested = branchId?.trim() ? branchId.trim() : null;
    const own = ownBranchId(user);
    const ownCurrent = !date && !!own && (!requested || requested === own)
      && !isBranchManagementAccount(user);
    if (!ownCurrent) requireRight(user, 'gold_rate.view');
    const branch = this.targetBranch(user, branchId);
    return this.db.withTenant(user.companyId, async (client) => {
      const moment = date ? `${date}T23:59:59.999Z` : new Date().toISOString();
      const res = await client.query(
        `SELECT r.id, r.rate, r.effective_at, r.source, r.created_at, e.full_name AS set_by_name
           FROM branch_gold_rates r
           JOIN branches b ON b.id = r.branch_id AND b.company_id = r.company_id
           LEFT JOIN employees e ON e.id = r.set_by AND e.company_id = r.company_id
          WHERE r.branch_id = $1 AND r.company_id = $3 AND r.effective_at <= $2
          ORDER BY r.effective_at DESC, r.created_at DESC LIMIT 1`,
        [branch, moment, user.companyId],
      );
      return res.rows[0] ?? null;
    });
  }

  /** Full history for one branch, newest first, optional date range on
   *  effective_at (from/to are inclusive dates). Change vs the previous
   *  entry is computed in SQL so pagination stays honest. */
  async history(user: AuthedUser, q: { branchId?: string; from?: string; to?: string; limit?: number }) {
    requireRight(user, 'gold_rate.view');
    const branch = this.targetBranch(user, q.branchId);
    const limit = Math.min(Math.max(Number(q.limit ?? 100) || 100, 1), 10000);
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT id, rate, effective_at, source, created_at, set_by_name,
                CASE WHEN prev_rate IS NULL THEN NULL ELSE rate - prev_rate END AS change
           FROM (
             SELECT r.id, r.rate, r.effective_at, r.source, r.created_at, e.full_name AS set_by_name,
                    LAG(r.rate) OVER (ORDER BY r.effective_at, r.created_at) AS prev_rate
               FROM branch_gold_rates r
               JOIN branches b ON b.id = r.branch_id AND b.company_id = r.company_id
               LEFT JOIN employees e ON e.id = r.set_by AND e.company_id = r.company_id
              WHERE r.branch_id = $1 AND r.company_id = $2
           ) h
          WHERE ($3::date IS NULL OR effective_at::date >= $3::date)
            AND ($4::date IS NULL OR effective_at::date <= $4::date)
          ORDER BY effective_at DESC, created_at DESC
          LIMIT $5`,
        [branch, user.companyId, q.from ?? null, q.to ?? null, limit],
      );
      return res.rows;
    });
  }

  /** Append a new entry, effective now (server time). The only write path. */
  async setRate(user: AuthedUser, dto: { branchId?: string; rate: string; source?: string }) {
    requireRight(user, 'gold_rate.set');
    const branch = this.targetBranch(user, dto.branchId);
    const rate = Number(vRate(dto.rate, 'Gold rate'));
    const source = dto.source === 'form' ? 'form' : 'manual';
    let noteRows: NotificationRow[] = [];
    const result = await this.db.withTenant(user.companyId, async (client) => {
      const b = await client.query('SELECT id, name FROM branches WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL', [branch, user.companyId]);
      if (!b.rows[0]) throw new BadRequestException('Branch not found');
      const res = await client.query(
        `INSERT INTO branch_gold_rates (company_id, branch_id, rate, effective_at, set_by, source)
         VALUES ($1,$2,$3,now(),$4,$5)
         RETURNING id, rate, effective_at, source, created_at`,
        [user.companyId, branch, String(rate), user.employeeId, source],
      );
      await this.audit.log(client, {
        companyId: user.companyId, branchId: branch, employeeId: user.employeeId,
        sessionId: user.sessionId, deviceId: user.deviceId,
        entityTable: 'branch_gold_rates', entityId: res.rows[0].id, action: 'create',
        newValue: `rate ${rate} (${source})`,
      });
      noteRows = await this.notifications.notify(client, 'branch_gold_rate_changed', {
        title: 'Branch gold rate changed',
        body: `${b.rows[0].name} · Rs ${rate}/g`,
        companyId: user.companyId,
        branchId: branch,
        entityTable: 'branch_gold_rates',
        entityId: res.rows[0].id,
        excludeEmployeeId: user.employeeId,
      });
      return { ...res.rows[0], set_by_name: undefined };
    });
    await this.notifications.emit(noteRows);
    return result;
  }
}
