import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { AuditService } from '../audit/audit.service';
import { AuthedUser } from '../auth/auth.types';
import { ModulesService } from '../modules/modules.service';
import { NotificationsService, NotificationRow } from '../notifications/notifications.service';
import { normalizeEmail, normalizePkMobile, normalizePkPhone } from '../common/validate';

export interface TrialRequestDto {
  fullName: string;
  shopName: string;
  email: string;
  phone: string;
  whatsapp: string;
  city?: string;
  address?: string;
  branchesWanted?: number;
  notes?: string;
}

const STATUSES = ['new', 'contacted', 'converted', 'dismissed'] as const;

/**
 * Trial requests (REQ-128): public landing-page form -> SaaS admin list ->
 * one-click conversion into a trial company via the SB1 onboarding
 * (ModulesService.createCompany with a plan; the plan's trial_days set the
 * trial length). The converted company is an ordinary company from then on:
 * buying a subscription is the normal renewal/plan flow.
 */
@Injectable()
export class TrialRequestsService {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
    private readonly modules: ModulesService,
    private readonly notifications: NotificationsService,
  ) {}

  private requirePlatform(user: AuthedUser) {
    if (!user.isPlatform) throw new ForbiddenException('SaaS admin only');
  }

  /** Public create — no account needed. Validates every field server-side. */
  async create(dto: TrialRequestDto) {
    const fullName = (dto.fullName ?? '').trim();
    const shopName = (dto.shopName ?? '').trim();
    const email = normalizeEmail(dto.email ?? '');
    const phone = normalizePkPhone(dto.phone ?? '');
    const whatsapp = normalizePkMobile(dto.whatsapp ?? '');
    if (fullName.length < 2) throw new BadRequestException('fullName: enter your full name');
    if (shopName.length < 2) throw new BadRequestException('shopName: enter your shop or company name');
    if (!email) throw new BadRequestException('Email must be a valid email address, e.g. name@example.com');
    if (!phone) throw new BadRequestException('Phone must be a mobile like 0300-1234567 or a landline like 042-3578123');
    if (!whatsapp) throw new BadRequestException('WhatsApp must be a mobile number in the form 0300-1234567');
    if (dto.branchesWanted !== undefined && dto.branchesWanted !== null) {
      if (!Number.isInteger(dto.branchesWanted) || dto.branchesWanted < 1 || dto.branchesWanted > 1000) {
        throw new BadRequestException('branchesWanted: must be a whole number between 1 and 1000');
      }
    }
    const city = (dto.city ?? '').trim() || null;
    let noteRows: NotificationRow[] = [];
    const created = await this.db.withTransaction(async (client) => {
      const res = await client.query(
        `INSERT INTO trial_requests (full_name, shop_name, email, phone, whatsapp, city, address, branches_wanted, notes)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id, created_at`,
        [
          fullName, shopName, email, phone, whatsapp,
          city,
          (dto.address ?? '').trim() || null,
          dto.branchesWanted ?? null,
          (dto.notes ?? '').trim() || null,
        ],
      );
      const row = res.rows[0];
      // Audit (full-audit Lane C): every trial-request mutation is
      // logged in its own transaction; only convert was before.
      await this.audit.log(client, {
        companyId: null, entityTable: 'trial_requests', entityId: row.id,
        action: 'create', newValue: `${shopName} (${email})`,
      });
      noteRows = await this.notifications.notify(client, 'trial_request_received', {
        title: 'Trial request received',
        body: [shopName, city, dto.branchesWanted ? `${dto.branchesWanted} branch(es)` : null]
          .filter(Boolean).join(' · '),
        linkPath: '/admin/trial-requests',
        entityTable: 'trial_requests',
        entityId: row.id,
      });
      return { id: row.id, createdAt: row.created_at };
    });
    await this.notifications.emit(noteRows);
    return created;
  }

  async list(user: AuthedUser, status?: string, includeDeleted = false) {
    this.requirePlatform(user);
    if (status && !(STATUSES as readonly string[]).includes(status)) {
      throw new BadRequestException(`status: must be one of ${STATUSES.join(', ')}`);
    }
    return this.db.platformQuery(
      `SELECT tr.id, tr.full_name, tr.shop_name, tr.email, tr.phone, tr.whatsapp, tr.city, tr.address,
              tr.branches_wanted, tr.notes, tr.status, tr.converted_company_id, tr.created_at, tr.updated_at,
              tr.deleted_at, c.name AS converted_company_name
         FROM trial_requests tr
         LEFT JOIN companies c ON c.id = tr.converted_company_id
        WHERE ($1::text IS NULL OR tr.status = $1)
          AND ($2::boolean OR tr.deleted_at IS NULL)
        ORDER BY tr.created_at DESC`,
      [status ?? null, includeDeleted],
    );
  }

  /**
   * Status counts for the strip (11 Dec 2026), replacing the page's
   * separate unfiltered fetch. Live rows only, matching the list's
   * default (includeDeleted=false) view.
   */
  async summary(user: AuthedUser) {
    this.requirePlatform(user);
    const rows = await this.db.platformQuery(
      `SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE status = 'new')::int AS new,
              COUNT(*) FILTER (WHERE status = 'contacted')::int AS contacted,
              COUNT(*) FILTER (WHERE status = 'converted')::int AS converted,
              COUNT(*) FILTER (WHERE status = 'dismissed')::int AS dismissed,
              (SELECT COUNT(*)::int FROM trial_requests WHERE deleted_at IS NOT NULL) AS deleted
         FROM trial_requests
        WHERE deleted_at IS NULL`,
    );
    return rows[0] ?? { total: 0, new: 0, contacted: 0, converted: 0, dismissed: 0, deleted: 0 };
  }

  async updateStatus(user: AuthedUser, id: string, dto: { status?: string; notes?: string }) {
    this.requirePlatform(user);
    if (dto.status && !(STATUSES as readonly string[]).includes(dto.status)) {
      throw new BadRequestException(`status: must be one of ${STATUSES.join(', ')}`);
    }
    return this.db.withTransaction(async (client) => {
      const before = await client.query(
        'SELECT status, notes FROM trial_requests WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [id]);
      if (!before.rows[0]) throw new NotFoundException('Trial request not found');
      const res = await client.query(
        `UPDATE trial_requests
            SET status = COALESCE($2, status), notes = COALESCE($3, notes), updated_at = now()
          WHERE id = $1 AND deleted_at IS NULL
          RETURNING id, status, notes`,
        [id, dto.status ?? null, dto.notes ?? null],
      );
      await this.audit.logDiff(client, {
        companyId: null, employeeId: user.employeeId, sessionId: user.sessionId,
        deviceId: user.deviceId, entityTable: 'trial_requests', entityId: id,
      }, before.rows[0], res.rows[0], ['status', 'notes']);
      return { id: res.rows[0].id, status: res.rows[0].status };
    });
  }

  async remove(user: AuthedUser, id: string, reason: string) {
    this.requirePlatform(user);
    if (!reason || reason.trim().length < 3) throw new BadRequestException('reason: give a reason (min 3 characters)');
    return this.db.withTransaction(async (client) => {
      const res = await client.query(
        `UPDATE trial_requests SET deleted_at = now(), deleted_by = $2, delete_reason = $3, updated_at = now()
          WHERE id = $1 AND deleted_at IS NULL RETURNING id`,
        [id, user.employeeId, reason.trim()],
      );
      if (!res.rows[0]) throw new NotFoundException('Trial request not found');
      await this.audit.log(client, {
        companyId: null, employeeId: user.employeeId, sessionId: user.sessionId,
        deviceId: user.deviceId, entityTable: 'trial_requests', entityId: id,
        action: 'delete', reason: reason.trim(),
      });
      return { id, deleted: true };
    });
  }

  async restore(user: AuthedUser, id: string) {
    this.requirePlatform(user);
    return this.db.withTransaction(async (client) => {
      const res = await client.query(
        `UPDATE trial_requests SET deleted_at = NULL, deleted_by = NULL, delete_reason = NULL, updated_at = now()
          WHERE id = $1 AND deleted_at IS NOT NULL RETURNING id`,
        [id],
      );
      if (!res.rows[0]) throw new NotFoundException('Deleted trial request not found');
      await this.audit.log(client, {
        companyId: null, employeeId: user.employeeId, sessionId: user.sessionId,
        deviceId: user.deviceId, entityTable: 'trial_requests', entityId: id,
        action: 'restore',
      });
      return { id, restored: true };
    });
  }

  /**
   * Convert a request into a trial company. Reuses the SB1 onboarding
   * (company + first branch + Owner login + plan modules/subscription in one
   * transaction); the chosen plan's trial_days set the trial length. The
   * request keeps a link to the company it became.
   */
  async convert(
    user: AuthedUser,
    id: string,
    dto: { planId: string; branchName?: string; branchCode?: string; adminPassword: string },
  ) {
    this.requirePlatform(user);
    const found = await this.db.platformQuery(
      'SELECT * FROM trial_requests WHERE id = $1 AND deleted_at IS NULL',
      [id],
    );
    const req = found[0];
    if (!req) throw new NotFoundException('Trial request not found');
    if (req.status === 'converted') {
      throw new BadRequestException('This request has already been converted into a company');
    }
    if (!dto.planId) throw new BadRequestException('planId: choose the plan the trial runs on');
    if (!dto.adminPassword || dto.adminPassword.length < 8) {
      throw new BadRequestException('adminPassword: the Owner password must be at least 8 characters');
    }
    const branchName = (dto.branchName ?? '').trim() || 'Main Branch';
    const branchCode = (dto.branchCode ?? '').trim() || this.defaultBranchCode(req.shop_name);
    const created = await this.modules.createCompany(user, {
      name: req.shop_name,
      branchName,
      branchCode,
      adminName: req.full_name,
      adminEmail: req.email,
      adminPassword: dto.adminPassword,
      planId: dto.planId,
    });
    await this.db.platformQuery(
      `UPDATE trial_requests SET status = 'converted', converted_company_id = $2, updated_at = now() WHERE id = $1`,
      [id, created.companyId],
    );
    await this.db.withTransaction(async (client) => {
      await this.audit.log(client, {
        companyId: created.companyId as string, employeeId: user.employeeId,
        entityTable: 'trial_requests', entityId: id, action: 'convert',
        newValue: `company ${created.companyId}`,
      });
    });
    return { ...created, requestId: id };
  }

  private defaultBranchCode(shopName: string) {
    const letters = shopName.replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase() || 'MAIN';
    return `${letters}-01`;
  }
}
