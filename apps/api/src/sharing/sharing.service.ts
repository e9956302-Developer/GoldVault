import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { AuditService } from '../audit/audit.service';
import { StorageService } from '../attachments/storage.service';
import { AuthedUser } from '../auth/auth.types';
import { requireRight } from '../auth/rights';
import { planFlagEnabled } from '../subscriptions/plan-flags';
import { allocateProductSku } from '../products/product-sku';

/**
 * Product Picture Sharing (spec section 9.10). A design card is a product
 * plus its photos and design details — never prices, never stock.
 * Cross-company visibility requires ALL of: the owner's cross-company
 * switch on, the item flagged, the owner's share-out grant in force, and
 * the viewer's receive-in grant in force. Imports create an independent
 * copy in the importing company, with source attribution kept.
 *
 * Tenant isolation: RLS is ENABLEd, not FORCEd, and the app connects as
 * table owner, so every query carries its own explicit company gate. The
 * ONLY intentional cross-company reads are the shared-library ones below
 * (VISIBILITY_SQL + the source company's photos for a visible card);
 * publish/unpublish/recategorise act on the caller's own products only,
 * and an import writes only into the caller's company. Platform grant /
 * activity reads are SaaS-admin-only (requirePlatform).
 */
const VISIBILITY_SQL = `
  SELECT p.id, p.company_id, p.name, p.category, p.waste, p.impurity, p.div_factor, p.mul_factor, p.per_gram_lab,
         c.name AS source_company_name, c.share_watermark,
         (SELECT a.id FROM attachments a WHERE a.entity_table = 'products' AND a.entity_id = p.id
            AND a.company_id = p.company_id
            AND a.kind = 'photo' AND a.deleted_at IS NULL ORDER BY a.created_at LIMIT 1) AS photo_attachment_id
    FROM products p
    JOIN companies c ON c.id = p.company_id
    LEFT JOIN sharing_grants gout ON gout.company_id = p.company_id
    LEFT JOIN sharing_grants gin ON gin.company_id = $1
   WHERE p.deleted_at IS NULL
     AND (
       (p.company_id = $1 AND p.share_within = true)
       OR (p.company_id <> $1 AND p.share_cross = true AND c.share_cross_company = true
           AND COALESCE(gout.can_share_out, false) = true
           AND COALESCE(gin.can_receive_in, false) = true)
     )`;

@Injectable()
export class SharingService {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
    private readonly storage: StorageService,
  ) {}

  private auditCtx(user: AuthedUser, table: string) {
    return {
      companyId: user.companyId, employeeId: user.employeeId, sessionId: user.sessionId,
      deviceId: user.deviceId, entityTable: table,
    };
  }

  async companySettings(user: AuthedUser) {
    const rows = await this.db.platformQuery(
      'SELECT share_within_company, share_cross_company, share_watermark FROM companies WHERE id = $1', [user.companyId]);
    return rows[0];
  }

  async updateCompanySettings(user: AuthedUser, dto: { shareWithinCompany?: boolean; shareCrossCompany?: boolean; shareWatermark?: boolean }) {
    requireRight(user, 'sharing.manage');
    // REQ-148: cross-company sharing is an Enterprise plan flag, on top of
    // the platform grants the visibility query already requires.
    if (dto.shareCrossCompany === true && !(await planFlagEnabled(this.db, user.companyId, 'cross_company_sharing'))) {
      throw new BadRequestException('Design-card sharing with other companies is available on the Enterprise package.');
    }
    // Audit (full-audit Lane C): sharing switches change what other
    // companies can see, so the change and its audit entry commit
    // together — this was a silent platformQuery write before.
    await this.db.withTransaction(async (client) => {
      const before = await client.query(
        'SELECT share_within_company, share_cross_company, share_watermark FROM companies WHERE id = $1 FOR UPDATE',
        [user.companyId]);
      await client.query(
        `UPDATE companies SET share_within_company = COALESCE($2, share_within_company),
                share_cross_company = COALESCE($3, share_cross_company),
                share_watermark = COALESCE($4, share_watermark)
          WHERE id = $1`,
        [user.companyId, dto.shareWithinCompany ?? null, dto.shareCrossCompany ?? null, dto.shareWatermark ?? null]);
      const after = await client.query(
        'SELECT share_within_company, share_cross_company, share_watermark FROM companies WHERE id = $1',
        [user.companyId]);
      await this.audit.logDiff(client, {
        ...this.auditCtx(user, 'companies'), entityId: user.companyId,
      }, before.rows[0] ?? {}, after.rows[0] ?? {},
      ['share_within_company', 'share_cross_company', 'share_watermark']);
    });
    return this.companySettings(user);
  }

  /** Flag/unflag one of the company's own products as a shared design card. */
  async flag(user: AuthedUser, dto: { productId: string; scope: 'within' | 'cross'; shared: boolean; category?: string }) {
    requireRight(user, 'sharing.share');
    if (dto.scope === 'cross' && dto.shared && !(await planFlagEnabled(this.db, user.companyId, 'cross_company_sharing'))) {
      throw new BadRequestException('Design-card sharing with other companies is available on the Enterprise package.');
    }
    return this.db.withTenant(user.companyId, async (client) => {
      const col = dto.scope === 'cross' ? 'share_cross' : 'share_within';
      const res = await client.query(
        `UPDATE products SET ${col} = $1, category = COALESCE($2, category)
          WHERE id = $3 AND company_id = $4 AND deleted_at IS NULL RETURNING id, name`,
        [dto.shared, dto.category ?? null, dto.productId, user.companyId]);
      if (!res.rows[0]) throw new NotFoundException('Product not found');
      await this.audit.log(client, {
        ...this.auditCtx(user, 'products'), entityId: dto.productId,
        action: dto.shared ? 'share' : 'unshare', newValue: `${dto.scope}: ${res.rows[0].name}`,
      });
      return { id: dto.productId, scope: dto.scope, shared: dto.shared };
    });
  }

  /** The shared library as this company may see it. */
  async library(user: AuthedUser, category?: string) {
    const rows = await this.db.platformQuery(VISIBILITY_SQL, [user.companyId]);
    return category ? rows.filter((r: any) => r.category === category) : rows;
  }

  /** Stream a visible design card's photo (cross-company safe path). */
  async libraryPhoto(user: AuthedUser, productId: string) {
    const rows = await this.db.platformQuery(
      `${VISIBILITY_SQL} AND p.id = $2`, [user.companyId, productId]);
    const card: any = rows[0];
    if (!card) throw new NotFoundException('Design card not visible');
    if (!card.photo_attachment_id) throw new NotFoundException('This design card has no photo');
    const att = await this.db.platformQuery(
      `SELECT storage_key, file_name, mime_type FROM attachments
        WHERE id = $1 AND company_id = $2 AND entity_table = 'products' AND entity_id = $3 AND deleted_at IS NULL`,
      [card.photo_attachment_id, card.company_id, productId]);
    if (!att[0]) throw new NotFoundException('This design card has no photo');
    const data = await this.storage.get(att[0].storage_key);
    return { data, fileName: att[0].file_name, mimeType: att[0].mime_type, watermark: card.share_watermark ? card.source_company_name : null };
  }

  /** Import a design card: an independent copy in my own catalogue. */
  async importCard(user: AuthedUser, productId: string) {
    requireRight(user, 'sharing.share');
    const rows = await this.db.platformQuery(`${VISIBILITY_SQL} AND p.id = $2`, [user.companyId, productId]);
    const card: any = rows[0];
    if (!card) throw new NotFoundException('Design card not visible to your company');
    if (card.company_id === user.companyId) throw new BadRequestException('This design is already yours');
    const photos = await this.db.platformQuery(
      `SELECT storage_key, file_name, mime_type, caption FROM attachments
        WHERE entity_table = 'products' AND entity_id = $1 AND company_id = $2
          AND kind = 'photo' AND deleted_at IS NULL ORDER BY created_at`,
      [productId, card.company_id]);
    const copied: { storageKey: string; sizeBytes: number }[] = [];
    for (const ph of photos) copied.push(await this.storage.copyToCompany(ph.storage_key, user.companyId));
    return this.db.withTenant(user.companyId, async (client) => {
      // Imported copy gets the next auto SKU in the importer's branch.
      const { homeBranchId, skuNo, sku } = await allocateProductSku(client, user.companyId, user.branchId);
      const res = await client.query(
        `INSERT INTO products (company_id, name, sku, sku_no, home_branch_id, waste, impurity, div_factor, mul_factor, per_gram_lab, category, source_company_name, imported_from_product_id, is_active)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,true) RETURNING id`,
        [user.companyId, card.name, sku, skuNo, homeBranchId, card.waste, card.impurity, card.div_factor ?? 96, card.mul_factor, card.per_gram_lab, card.category,
         card.source_company_name, productId]);
      const newId = res.rows[0].id;
      for (let i = 0; i < photos.length; i++) {
        await client.query(
          `INSERT INTO attachments (company_id, entity_table, entity_id, kind, file_name, mime_type, size_bytes, storage_key, caption, uploaded_by)
           VALUES ($1,'products',$2,'photo',$3,$4,$5,$6,$7,$8)`,
          [user.companyId, newId, photos[i].file_name, photos[i].mime_type, copied[i].sizeBytes,
           copied[i].storageKey, photos[i].caption ?? `Design shared by ${card.source_company_name}`, user.employeeId]);
      }
      await this.audit.log(client, {
        ...this.auditCtx(user, 'products'), entityId: newId, action: 'import',
        newValue: `Design "${card.name}" imported from ${card.source_company_name}`,
      });
      return { id: newId, source: card.source_company_name, sku, sku_no: skuNo, home_branch_id: homeBranchId };
    });
  }

  // ---------------- Platform grants (SaaS admin only) ----------------
  private requirePlatform(user: AuthedUser) {
    if (!user.isPlatform) throw new ForbiddenException('Platform admin only');
  }

  async listGrants(user: AuthedUser) {
    this.requirePlatform(user);
    return this.db.platformQuery(
      `SELECT c.id AS company_id, c.name AS company_name,
              COALESCE(g.can_share_out, false) AS can_share_out,
              COALESCE(g.can_receive_in, false) AS can_receive_in, g.updated_at
         FROM companies c LEFT JOIN sharing_grants g ON g.company_id = c.id
        ORDER BY c.name`);
  }

  async setGrant(user: AuthedUser, dto: { companyId: string; canShareOut: boolean; canReceiveIn: boolean }) {
    this.requirePlatform(user);
    // Cross-company sharing is an Enterprise-plan feature (REQ-147): the
    // platform grant is necessary but not sufficient — the company's plan
    // must also carry the cross_company_sharing flag (the company-side
    // toggle is gated the same way, REQ-143). Turning a grant OFF is
    // always allowed.
    if ((dto.canShareOut || dto.canReceiveIn) && !(await planFlagEnabled(this.db, dto.companyId, 'cross_company_sharing'))) {
      throw new BadRequestException('Design-card sharing with other companies is available on the Enterprise package.');
    }
    const target = await this.db.platformQuery('SELECT id FROM companies WHERE id = $1', [dto.companyId]);
    if (!target[0]) throw new NotFoundException('Company not found');
    // Audit (full-audit Lane C): a platform grant opens cross-company
    // visibility, so it is logged against the target company in the
    // same transaction as the grant write.
    await this.db.withTransaction(async (client) => {
      await client.query(
        `INSERT INTO sharing_grants (company_id, can_share_out, can_receive_in, updated_by)
         VALUES ($1,$2,$3,$4)
         ON CONFLICT (company_id) DO UPDATE SET can_share_out = EXCLUDED.can_share_out,
           can_receive_in = EXCLUDED.can_receive_in, updated_by = EXCLUDED.updated_by, updated_at = now()`,
        [dto.companyId, dto.canShareOut, dto.canReceiveIn, user.employeeId]);
      await this.audit.log(client, {
        companyId: dto.companyId, employeeId: user.employeeId, sessionId: user.sessionId,
        deviceId: user.deviceId, entityTable: 'sharing_grants', entityId: dto.companyId,
        action: 'edit',
        newValue: `can_share_out=${dto.canShareOut} can_receive_in=${dto.canReceiveIn}`,
      });
    });
    return { companyId: dto.companyId, canShareOut: dto.canShareOut, canReceiveIn: dto.canReceiveIn };
  }

  /** Platform-level sharing activity: counts only, never business data. */
  async activity(user: AuthedUser) {
    this.requirePlatform(user);
    const shared = await this.db.platformQuery(
      `SELECT c.name AS company_name, COUNT(*) FILTER (WHERE p.share_within) AS shared_within,
              COUNT(*) FILTER (WHERE p.share_cross) AS shared_cross
         FROM products p JOIN companies c ON c.id = p.company_id
        WHERE p.deleted_at IS NULL GROUP BY c.name ORDER BY c.name`);
    const imports = await this.db.platformQuery(
      `SELECT source_company_name, COUNT(*) AS imports FROM products
        WHERE imported_from_product_id IS NOT NULL AND deleted_at IS NULL
        GROUP BY source_company_name ORDER BY imports DESC`);
    return { shared, imports };
  }
}
