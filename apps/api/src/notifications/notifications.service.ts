import { Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { PoolClient } from 'pg';
import { Observable, Subject, interval, map, merge } from 'rxjs';
import { DbService } from '../db/db.service';
import { AuditService } from '../audit/audit.service';
import { AuthedUser } from '../auth/auth.types';
import { notificationType } from './notification-registry';

export interface NotifyPayload {
  title: string;
  body: string;
  linkPath?: string;
  companyId?: string | null;
  branchId?: string | null;
  entityTable?: string;
  entityId?: string;
  /** Periodic warnings: one row per recipient per key, ever. */
  dedupeKey?: string;
  /** The actor who caused the event, when they should not notify themselves. */
  excludeEmployeeId?: string;
  /** branch_right audience override; defaults to the registry rightKey. */
  rightKey?: string;
  /** 'employee' audience only. */
  recipientEmployeeId?: string;
}

export interface NotificationRow {
  id: string;
  recipient_employee_id: string;
  company_id: string | null;
  branch_id: string | null;
  type_key: string;
  title: string;
  body: string;
  link_path: string | null;
  entity_table: string | null;
  entity_id: string | null;
  tone: string;
  dedupe_key: string | null;
  read_at: string | null;
  deleted_at: string | null;
  created_at: string;
}

type Querier = (sql: string, params: any[]) => Promise<any[]>;

/**
 * Central notification service (plan sections 3-4) — the one place
 * notifications are created, mirroring the central posting discipline.
 * Producers call notify() INSIDE the transaction of the event that caused
 * it (so a rolled-back event announces nothing) and emit() AFTER commit
 * (so SSE subscribers only hear about committed rows). Audience resolution
 * lives here, driven by the registry; producers never hand-pick user lists.
 */
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);
  /** employeeId -> live SSE connection subjects. */
  private readonly subscribers = new Map<string, Set<Subject<any>>>();

  constructor(
    private readonly db: DbService,
    @Optional() private readonly audit?: AuditService,
  ) {}

  /**
   * Insert one row per resolved recipient. Pass the producer's transaction
   * client, or null to run on the pool (platform-scope events). Returns the
   * rows actually inserted (dedupe conflicts insert nothing).
   */
  async notify(
    client: PoolClient | null,
    typeKey: string,
    payload: NotifyPayload,
  ): Promise<NotificationRow[]> {
    const type = notificationType(typeKey);
    const q: Querier = client
      ? async (sql, params) => (await client.query(sql, params)).rows
      : (sql, params) => this.db.platformQuery(sql, params);

    const recipientIds = await this.resolveAudience(q, type.audience, payload, type.rightKey);
    const rows: NotificationRow[] = [];
    for (const recipientId of recipientIds) {
      if (payload.excludeEmployeeId && recipientId === payload.excludeEmployeeId) continue;
      const inserted = await q(
        `INSERT INTO notifications
           (recipient_employee_id, company_id, branch_id, type_key, title, body,
            link_path, entity_table, entity_id, tone, dedupe_key)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
         ON CONFLICT (recipient_employee_id, dedupe_key) WHERE dedupe_key IS NOT NULL
         DO NOTHING
         RETURNING *`,
        [
          recipientId,
          payload.companyId ?? null,
          payload.branchId ?? null,
          type.key,
          payload.title,
          payload.body ?? '',
          payload.linkPath ?? type.linkPath,
          payload.entityTable ?? null,
          payload.entityId ?? null,
          type.tone,
          payload.dedupeKey ?? null,
        ],
      );
      if (inserted[0]) rows.push(inserted[0] as NotificationRow);
    }
    return rows;
  }

  /** Push committed rows to live SSE subscribers, with each recipient's
   *  fresh unread count. Call AFTER the producer transaction commits. */
  async emit(rows: NotificationRow[]): Promise<void> {
    for (const row of rows) {
      const set = this.subscribers.get(row.recipient_employee_id);
      if (!set || set.size === 0) continue;
      try {
        const unreadCount = await this.unreadCountFor(row.recipient_employee_id);
        for (const subject of set) {
          subject.next({ data: { kind: 'notification', notification: row, unreadCount } });
        }
      } catch (err) {
        // Live push is best-effort; the stored row + polling fallback are truth.
        this.logger.warn(`notification emit failed: ${(err as Error).message}`);
      }
    }
  }

  /** SSE stream for one signed-in employee, with a 25s heartbeat event so
   *  proxies do not reap the idle connection. */
  stream(employeeId: string): Observable<any> {
    const subject = new Subject<any>();
    let set = this.subscribers.get(employeeId);
    if (!set) {
      set = new Set();
      this.subscribers.set(employeeId, set);
    }
    set.add(subject);
    const heartbeat = interval(25_000).pipe(map(() => ({ type: 'heartbeat', data: '' })));
    return new Observable((subscriber) => {
      const sub = merge(subject.asObservable(), heartbeat).subscribe(subscriber);
      return () => {
        sub.unsubscribe();
        set.delete(subject);
        if (set.size === 0) this.subscribers.delete(employeeId);
      };
    });
  }

  // ---------------- audience resolution ----------------

  private async resolveAudience(
    q: Querier,
    audience: string,
    payload: NotifyPayload,
    registryRightKey?: string,
  ): Promise<string[]> {
    switch (audience) {
      case 'saas_admins': {
        const rows = await q(
          `SELECT DISTINCT e.id FROM employees e
             JOIN employee_roles er ON er.employee_id = e.id
             JOIN roles r ON r.id = er.role_id AND r.company_id IS NULL AND r.name = 'SaaS Admin'
            WHERE e.is_active AND e.deleted_at IS NULL`,
          [],
        );
        return rows.map((r) => r.id);
      }
      case 'company_admins': {
        if (!payload.companyId) return [];
        const rows = await q(
          `SELECT DISTINCT e.id FROM employees e
             JOIN employee_roles er ON er.employee_id = e.id
             JOIN roles r ON r.id = er.role_id AND r.company_id = e.company_id AND r.name = 'Owner'
            WHERE e.company_id = $1 AND e.is_active AND e.deleted_at IS NULL`,
          [payload.companyId],
        );
        return rows.map((r) => r.id);
      }
      case 'branch_right': {
        const rightKey = payload.rightKey ?? registryRightKey;
        if (!payload.companyId || !payload.branchId || !rightKey) return [];
        // 'prefix.*' matches any right under the prefix; otherwise exact.
        // '*' role right (Owner) matches everything. Per-user overrides:
        // a matching grant adds the employee, a matching revoke removes
        // them even when a role grants it (0025 semantics).
        const pattern = rightKey.endsWith('.*') ? `${rightKey.slice(0, -1)}%` : null;
        const rows = await q(
          `SELECT e.id FROM employees e
            WHERE e.company_id = $1 AND e.is_active AND e.deleted_at IS NULL
              AND (e.branch_id = $2
                   OR EXISTS (SELECT 1 FROM employee_branches eb
                               WHERE eb.employee_id = e.id AND eb.branch_id = $2))
              AND (
                EXISTS (SELECT 1 FROM employee_roles er
                          JOIN role_rights rr ON rr.role_id = er.role_id
                         WHERE er.employee_id = e.id
                           AND (rr.right_key = '*'
                                OR ($4::text IS NOT NULL AND rr.right_key LIKE $4)
                                OR ($4::text IS NULL AND rr.right_key = $3)))
                OR EXISTS (SELECT 1 FROM employee_rights x
                            WHERE x.employee_id = e.id AND x.effect = 'grant'
                              AND (x.right_key = '*'
                                   OR ($4::text IS NOT NULL AND x.right_key LIKE $4)
                                   OR ($4::text IS NULL AND x.right_key = $3)))
              )
              AND NOT EXISTS (SELECT 1 FROM employee_rights x
                               WHERE x.employee_id = e.id AND x.effect = 'revoke'
                                 AND (($4::text IS NOT NULL AND x.right_key LIKE $4)
                                      OR ($4::text IS NULL AND x.right_key = $3)))`,
          [payload.companyId, payload.branchId, rightKey, pattern],
        );
        return rows.map((r) => r.id);
      }
      case 'employee': {
        return payload.recipientEmployeeId ? [payload.recipientEmployeeId] : [];
      }
      default:
        return [];
    }
  }

  // ---------------- own-rows reads/writes (controller) ----------------
  // Every query is scoped to recipient_employee_id = the signed-in user;
  // platformQuery is used because a user's rows may span company contexts
  // (SaaS Admin rows carry the payer company or NULL), so a tenant
  // transaction would hide legitimate own rows. Recipient scoping is the
  // enforcement; RLS is the second wall.

  async list(
    user: AuthedUser,
    opts: { limit?: number; deleted?: boolean; unread?: boolean; type?: string; q?: string },
  ): Promise<NotificationRow[]> {
    const limit = Math.min(Math.max(opts.limit ?? 50, 1), 10000);
    return this.db.platformQuery(
      `SELECT * FROM notifications
        WHERE recipient_employee_id = $1
          AND ($2::boolean AND deleted_at IS NOT NULL OR NOT $2::boolean AND deleted_at IS NULL)
          AND (NOT $3::boolean OR read_at IS NULL)
          AND ($4::text IS NULL OR type_key = $4)
          AND ($5::text IS NULL OR title ILIKE '%' || $5 || '%' OR body ILIKE '%' || $5 || '%')
        ORDER BY created_at DESC
        LIMIT $6`,
      [user.employeeId, !!opts.deleted, !!opts.unread, opts.type ?? null, opts.q?.trim() || null, limit],
    );
  }

  private async unreadCountFor(employeeId: string): Promise<number> {
    const rows = await this.db.platformQuery<{ count: string }>(
      `SELECT count(*)::text AS count FROM notifications
        WHERE recipient_employee_id = $1 AND read_at IS NULL AND deleted_at IS NULL`,
      [employeeId],
    );
    return Number(rows[0]?.count ?? 0);
  }

  async unreadCount(user: AuthedUser): Promise<{ count: number }> {
    return { count: await this.unreadCountFor(user.employeeId) };
  }

  /** Distinct type keys this user actually has, with registry labels —
   *  drives the full-page type filter. */
  async types(user: AuthedUser): Promise<{ key: string; label: string }[]> {
    const rows = await this.db.platformQuery<{ type_key: string }>(
      `SELECT DISTINCT type_key FROM notifications
        WHERE recipient_employee_id = $1 AND deleted_at IS NULL
        ORDER BY type_key`,
      [user.employeeId],
    );
    return rows.map((r) => {
      let label = r.type_key;
      try {
        label = notificationType(r.type_key).label;
      } catch {
        /* retired type key: show the key itself */
      }
      return { key: r.type_key, label };
    });
  }

  private async updateOwn(user: AuthedUser, id: string, setSql: string, whereSql: string) {
    const rows = await this.db.platformQuery(
      `UPDATE notifications SET ${setSql}
        WHERE id = $1 AND recipient_employee_id = $2 AND ${whereSql}
        RETURNING *`,
      [id, user.employeeId],
    );
    if (!rows[0]) throw new NotFoundException('Notification not found');
    return rows[0] as NotificationRow;
  }

  markRead(user: AuthedUser, id: string) {
    return this.updateOwn(user, id, 'read_at = COALESCE(read_at, now())', 'deleted_at IS NULL');
  }

  markUnread(user: AuthedUser, id: string) {
    return this.updateOwn(user, id, 'read_at = NULL', 'deleted_at IS NULL');
  }

  async markAllRead(user: AuthedUser): Promise<{ count: number }> {
    const rows = await this.db.platformQuery(
      `UPDATE notifications SET read_at = now()
        WHERE recipient_employee_id = $1 AND read_at IS NULL AND deleted_at IS NULL
        RETURNING id`,
      [user.employeeId],
    );
    return { count: rows.length };
  }

  // Delete/restore are record mutations (the page collects a delete
  // reason), so they audit in-transaction like every other soft
  // delete/restore (full-audit Lane C). Mark read/unread stays
  // unaudited inbox housekeeping.
  private async deleteRestoreOwn(user: AuthedUser, id: string, action: 'delete' | 'restore') {
    return this.db.withTransaction(async (client) => {
      const res = await client.query(
        `UPDATE notifications SET deleted_at = ${action === 'delete' ? 'now()' : 'NULL'}
          WHERE id = $1 AND recipient_employee_id = $2
            AND deleted_at IS ${action === 'delete' ? 'NULL' : 'NOT NULL'}
          RETURNING *`,
        [id, user.employeeId],
      );
      if (!res.rows[0]) throw new NotFoundException('Notification not found');
      const row = res.rows[0] as NotificationRow;
      await this.audit?.log(client, {
        companyId: row.company_id, branchId: row.branch_id,
        employeeId: user.employeeId, sessionId: user.sessionId, deviceId: user.deviceId,
        entityTable: 'notifications', entityId: id, action,
        newValue: row.title,
      });
      return row;
    });
  }

  remove(user: AuthedUser, id: string) {
    return this.deleteRestoreOwn(user, id, 'delete');
  }

  restore(user: AuthedUser, id: string) {
    return this.deleteRestoreOwn(user, id, 'restore');
  }
}
