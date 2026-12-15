import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { PoolClient } from 'pg';
import { DbService } from '../db/db.service';
import { AuditService } from '../audit/audit.service';
import { AuthedUser } from './auth.types';
import { MAX_FAVOURITES, canOpenFavourite, favouritePage } from './favourites';

export interface FavouriteEntry {
  href: string;
  label: string;
  page_key: string | null;
  sort_order: number;
}

export interface FavouritesResult {
  favourites: FavouriteEntry[];
  count: number;
  max: number;
}

interface Row { id: string; href: string; sort_order: number; deleted_at: string | null }

/**
 * Sidebar favourites (owner plan 15 Dec 2026): per-employee pinned menu
 * pages, max 8, pin order preserved, saved server-side. Every query is
 * scoped by BOTH company_id and employee_id from the session — no
 * endpoint takes a target account, so one tenant/account can never read
 * or change another's favourites. Reads and pins are grant-filtered
 * (canOpenFavourite): a revoked page disappears from the list without
 * deleting its row, and only currently-visible favourites count toward
 * the max, so a hidden favourite never blocks pinning a visible one.
 * Unpin soft-deletes; re-pin restores the row at the end of the order.
 * Audit-light: one append-only entry per pin/unpin/reorder.
 */
@Injectable()
export class FavouritesService {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
  ) {}

  private shape(rows: Row[], user: AuthedUser): FavouritesResult {
    const favourites = rows
      .filter((r) => !r.deleted_at && favouritePage(r.href) && canOpenFavourite(user, r.href))
      .slice(0, MAX_FAVOURITES)
      .map((r) => {
        const page = favouritePage(r.href)!;
        return { href: page.href, label: page.label, page_key: page.page_key, sort_order: r.sort_order };
      });
    return { favourites, count: favourites.length, max: MAX_FAVOURITES };
  }

  private async liveRows(client: PoolClient, user: AuthedUser): Promise<Row[]> {
    const res = await client.query(
      `SELECT id, href, sort_order, deleted_at FROM employee_favourites
        WHERE company_id = $1 AND employee_id = $2 AND deleted_at IS NULL
        ORDER BY sort_order ASC, created_at ASC`,
      [user.companyId, user.employeeId],
    );
    return res.rows as Row[];
  }

  async list(user: AuthedUser): Promise<FavouritesResult> {
    return this.db.withTenant(user.companyId, async (client) =>
      this.shape(await this.liveRows(client, user), user));
  }

  async pin(user: AuthedUser, input: string): Promise<FavouritesResult & { pinned: string }> {
    const page = favouritePage(input);
    if (!page) throw new BadRequestException(`Unknown page: ${input}`);
    if (!canOpenFavourite(user, page.href)) {
      throw new ForbiddenException(`You do not have access to ${page.label}, so it cannot be pinned.`);
    }
    return this.db.withTenant(user.companyId, async (client) => {
      // Serialise concurrent pins for this account so max/order hold.
      await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`,
        [`favourites:${user.employeeId}`]);
      const rows = await this.liveRows(client, user);
      if (rows.some((r) => r.href === page.href)) {
        return { ...this.shape(rows, user), pinned: page.href }; // idempotent
      }
      const visible = this.shape(rows, user).count;
      if (visible >= MAX_FAVOURITES) {
        throw new BadRequestException(
          `You already have ${MAX_FAVOURITES} favourites. Unpin one before pinning ${page.label}.`);
      }
      const nextOrder = rows.reduce((m, r) => Math.max(m, r.sort_order), 0) + 1;
      // Restore a soft-deleted row for this page if one exists, else insert.
      const restored = await client.query(
        `UPDATE employee_favourites
            SET deleted_at = NULL, deleted_by = NULL, delete_reason = NULL,
                sort_order = $3, updated_at = now()
          WHERE id = (SELECT id FROM employee_favourites
                       WHERE company_id = $1 AND employee_id = $2 AND href = $4
                         AND deleted_at IS NOT NULL
                       ORDER BY deleted_at DESC LIMIT 1)
          RETURNING id`,
        [user.companyId, user.employeeId, nextOrder, page.href],
      );
      let id = restored.rows[0]?.id as string | undefined;
      if (!id) {
        const inserted = await client.query(
          `INSERT INTO employee_favourites (company_id, employee_id, href, sort_order)
           VALUES ($1, $2, $3, $4) RETURNING id`,
          [user.companyId, user.employeeId, page.href, nextOrder],
        );
        id = inserted.rows[0].id;
      }
      await this.audit.log(client, {
        companyId: user.companyId, branchId: user.branchId, employeeId: user.employeeId,
        sessionId: user.sessionId, deviceId: user.deviceId,
        entityTable: 'employee_favourites', entityId: id,
        action: restored.rows[0] ? 'restore' : 'create',
        fieldName: 'href', newValue: page.href, reason: 'Favourite pinned',
      });
      return { ...this.shape(await this.liveRows(client, user), user), pinned: page.href };
    });
  }

  async unpin(user: AuthedUser, input: string): Promise<FavouritesResult & { unpinned: string }> {
    const page = favouritePage(input);
    if (!page) throw new BadRequestException(`Unknown page: ${input}`);
    return this.db.withTenant(user.companyId, async (client) => {
      await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`,
        [`favourites:${user.employeeId}`]);
      const res = await client.query(
        `UPDATE employee_favourites
            SET deleted_at = now(), deleted_by = $3,
                delete_reason = 'Favourite unpinned', updated_at = now()
          WHERE company_id = $1 AND employee_id = $2 AND href = $4
            AND deleted_at IS NULL
          RETURNING id`,
        [user.companyId, user.employeeId, user.employeeId, page.href],
      );
      if (res.rows[0]) {
        await this.audit.log(client, {
          companyId: user.companyId, branchId: user.branchId, employeeId: user.employeeId,
          sessionId: user.sessionId, deviceId: user.deviceId,
          entityTable: 'employee_favourites', entityId: res.rows[0].id,
          action: 'delete', fieldName: 'href', oldValue: page.href,
          reason: 'Favourite unpinned',
        });
      }
      // Idempotent: unpinning a page that is not pinned changes nothing.
      return { ...this.shape(await this.liveRows(client, user), user), unpinned: page.href };
    });
  }

  /** Reorder the account's live favourites. The submitted hrefs must be
   *  exactly the currently-visible set (any order); hidden/revoked rows
   *  keep their relative order after the visible ones. */
  async reorder(user: AuthedUser, inputs: string[]): Promise<FavouritesResult> {
    const pages = (inputs ?? []).map((i) => favouritePage(i));
    if (pages.some((p) => !p)) throw new BadRequestException('Unknown page in favourites order.');
    const hrefs = pages.map((p) => p!.href);
    if (new Set(hrefs).size !== hrefs.length) {
      throw new BadRequestException('Duplicate page in favourites order.');
    }
    return this.db.withTenant(user.companyId, async (client) => {
      await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`,
        [`favourites:${user.employeeId}`]);
      const rows = await this.liveRows(client, user);
      const visible = this.shape(rows, user).favourites.map((f) => f.href);
      if (hrefs.length !== visible.length || !hrefs.every((h) => visible.includes(h))) {
        throw new BadRequestException('Favourites order must list exactly your current favourites.');
      }
      const hidden = rows.filter((r) => !hrefs.includes(r.href)).map((r) => r.href);
      const ordered = [...hrefs, ...hidden];
      for (let i = 0; i < ordered.length; i++) {
        await client.query(
          `UPDATE employee_favourites SET sort_order = $3, updated_at = now()
            WHERE company_id = $1 AND employee_id = $2 AND href = $4 AND deleted_at IS NULL`,
          [user.companyId, user.employeeId, i + 1, ordered[i]],
        );
      }
      await this.audit.log(client, {
        companyId: user.companyId, branchId: user.branchId, employeeId: user.employeeId,
        sessionId: user.sessionId, deviceId: user.deviceId,
        entityTable: 'employee_favourites', action: 'edit',
        fieldName: 'sort_order', newValue: hrefs.join(','),
        reason: 'Favourites reordered',
      });
      return this.shape(await this.liveRows(client, user), user);
    });
  }
}
