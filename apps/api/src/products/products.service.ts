import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { AuditService } from '../audit/audit.service';
import { AuthedUser } from '../auth/auth.types';
import { requireRight } from '../auth/rights';
import { vNonNeg, vPositive, vText } from '../common/validate';

const EDITABLE = ['name', 'sku', 'waste', 'impurity', 'div_factor', 'mul_factor', 'per_gram_lab', 'labour_jeweller', 'is_scrap'];

/** Standard starter categories for a jewellery business (seeded on demand). */
export const STANDARD_CATEGORIES = [
  'Ring', 'Necklace', 'Bangle', 'Bracelet', 'Earrings', 'Set', 'Chain', 'Pendant', 'Anklet', 'Nose Pin', 'Other',
];

/**
 * Product master (desktop tbl_Product) and its categories. The calculation
 * columns keep the desktop meanings the Phase 0 audit verified: waste =
 * wastage per 10 g, impurity = purity factor used by Gold Cast, div_factor /
 * mul_factor drive the Gold Cast Jewellery net-weight formula, per_gram_lab
 * is the per-gram labour (spec decision 7: labour is per gram everywhere).
 * Stock is never edited here — it moves only through documents.
 *
 * Categories are a managed master (product_categories, migration 0023).
 * products.category_id is the link; products.category (text) is kept in sync
 * with the category name because the sharing/design library reads the text.
 * Tenant isolation: every query carries an explicit company_id predicate
 * (RLS is enabled, not FORCEd, and the app connects as table owner, so RLS
 * alone does not scope anything — see company-admin).
 */
@Injectable()
export class ProductsService {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
  ) {}

  private ctx(user: AuthedUser, entityTable = 'products') {
    return {
      companyId: user.companyId, employeeId: user.employeeId, sessionId: user.sessionId, deviceId: user.deviceId,
      entityTable,
    };
  }

  // ---------- products ----------

  async list(user: AuthedUser, search = '', limit = 100, offset = 0, categoryId = '', deleted = false) {
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT p.id, p.name, p.sku, p.waste, p.impurity, p.div_factor, p.mul_factor,
                p.per_gram_lab, p.labour_jeweller, p.is_scrap, p.category_id,
                p.share_within, p.share_cross,
                p.deleted_at, p.delete_reason,
                c.name AS category_name,
                COALESCE(SUM(s.qty), 0) AS stock_qty, COALESCE(SUM(s.weight), 0) AS stock_weight
           FROM products p
           LEFT JOIN product_categories c ON c.id = p.category_id AND c.company_id = p.company_id
           LEFT JOIN branch_stock s ON s.product_id = p.id AND s.company_id = p.company_id
          WHERE p.company_id = $6
            AND (CASE WHEN $5 THEN p.deleted_at IS NOT NULL ELSE p.deleted_at IS NULL END)
            AND ($1 = '' OR p.name ILIKE '%' || $1 || '%' OR p.sku ILIKE '%' || $1 || '%')
            AND ($4 = '' OR p.category_id = $4::uuid)
          GROUP BY p.id, c.name
          ORDER BY p.name
          LIMIT $2 OFFSET $3`,
        [search, limit, offset, categoryId, deleted, user.companyId],
      );
      return res.rows;
    });
  }

  /**
   * Whole-set summary for the Existing-tab strip (11 Dec 2026): the list
   * is capped, so counts and stock totals aggregate server-side over the
   * tenant. Stock sums branch_stock for live products only (the list's
   * per-row stock_qty/stock_weight definition); tagged_in_stock counts
   * live stock_items still in stock — the figure the strip could not
   * compute from loaded rows.
   */
  async summary(user: AuthedUser) {
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT (SELECT COUNT(*)::int FROM products WHERE company_id = $1 AND deleted_at IS NULL) AS products,
                (SELECT COUNT(*)::int FROM products WHERE company_id = $1 AND deleted_at IS NOT NULL) AS deleted,
                (SELECT COUNT(*)::int FROM product_categories WHERE company_id = $1 AND deleted_at IS NULL) AS categories,
                (SELECT COALESCE(SUM(s.qty), 0) FROM branch_stock s
                   JOIN products p ON p.id = s.product_id AND p.company_id = s.company_id AND p.deleted_at IS NULL
                  WHERE s.company_id = $1) AS stock_qty,
                (SELECT COALESCE(SUM(s.weight), 0) FROM branch_stock s
                   JOIN products p ON p.id = s.product_id AND p.company_id = s.company_id AND p.deleted_at IS NULL
                  WHERE s.company_id = $1) AS stock_weight,
                (SELECT COUNT(*)::int FROM stock_items
                  WHERE company_id = $1 AND deleted_at IS NULL AND status = 'in_stock') AS tagged_in_stock`,
        [user.companyId],
      );
      return res.rows[0];
    });
  }

  private async categoryName(client: any, companyId: string, categoryId: string | null | undefined): Promise<string | null> {
    if (!categoryId) return null;
    const res = await client.query(
      'SELECT name FROM product_categories WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL',
      [categoryId, companyId],
    );
    if (!res.rows[0]) throw new NotFoundException('Category not found');
    return res.rows[0].name as string;
  }

  /** REQ-125 master checks: name required/<=80; default factors sane when
   *  set (waste/impurity/mul/labour >= 0, div factor > 0 — it divides). */
  private validateProduct(dto: Record<string, any>, partial: boolean) {
    if (!partial || dto.name !== undefined) vText(dto.name, 'Name', { required: true, max: 80 });
    if (dto.waste !== undefined && dto.waste !== null) vNonNeg(dto.waste, 'Waste');
    if (dto.impurity !== undefined && dto.impurity !== null) vNonNeg(dto.impurity, 'Impurity');
    if (dto.mul_factor !== undefined && dto.mul_factor !== null) vNonNeg(dto.mul_factor, 'Mul factor');
    if (dto.div_factor !== undefined && dto.div_factor !== null) vPositive(dto.div_factor, 'Div factor');
    if (dto.per_gram_lab !== undefined && dto.per_gram_lab !== null) vNonNeg(dto.per_gram_lab, 'Labour per gram');
    if (dto.labour_jeweller !== undefined && dto.labour_jeweller !== null) vNonNeg(dto.labour_jeweller, 'Labour (jeweller)');
  }

  async create(user: AuthedUser, dto: Record<string, any>) {
    requireRight(user, 'products.manage');
    this.validateProduct(dto, false);
    return this.db.withTenant(user.companyId, async (client) => {
      const categoryName = await this.categoryName(client, user.companyId, dto.category_id);
      const res = await client.query(
        `INSERT INTO products (company_id, name, sku, waste, impurity, div_factor, mul_factor, per_gram_lab, labour_jeweller, is_scrap, category_id, category)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
        [
          user.companyId, dto.name, dto.sku ?? null, dto.waste ?? null, dto.impurity ?? null,
          dto.div_factor ?? null, dto.mul_factor ?? null, dto.per_gram_lab ?? null,
          dto.labour_jeweller ?? null, !!dto.is_scrap, dto.category_id ?? null, categoryName,
        ],
      );
      const id: string = res.rows[0].id;
      await this.audit.log(client, { ...this.ctx(user), entityId: id, action: 'create', newValue: dto.name });
      return { id };
    });
  }

  async update(user: AuthedUser, id: string, dto: Record<string, any>) {
    requireRight(user, 'products.manage');
    this.validateProduct(dto, true);
    return this.db.withTenant(user.companyId, async (client) => {
      const before = await client.query('SELECT * FROM products WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL', [id, user.companyId]);
      if (!before.rows[0]) throw new NotFoundException('Product not found');
      const fields = EDITABLE.filter((f) => dto[f] !== undefined);
      const sets: string[] = [];
      const values: any[] = [id];
      for (const f of fields) { values.push(dto[f]); sets.push(`${f} = $${values.length}`); }
      if (dto.category_id !== undefined) {
        const name = await this.categoryName(client, user.companyId, dto.category_id);
        values.push(dto.category_id ?? null); sets.push(`category_id = $${values.length}`);
        values.push(name); sets.push(`category = $${values.length}`);
      }
      if (sets.length === 0) return { ok: true, changed: [] };
      values.push(user.companyId);
      await client.query(`UPDATE products SET ${sets.join(', ')} WHERE id = $1 AND company_id = $${values.length}`, values);
      const after = await client.query('SELECT * FROM products WHERE id = $1 AND company_id = $2', [id, user.companyId]);
      const changed = [...fields, ...(dto.category_id !== undefined ? ['category_id'] : [])];
      await this.audit.logDiff(client, { ...this.ctx(user), entityId: id }, before.rows[0], after.rows[0], changed);
      return { ok: true, changed };
    });
  }

  async softDelete(user: AuthedUser, id: string, reason: string) {
    requireRight(user, 'products.manage');
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        'UPDATE products SET deleted_at = now(), deleted_by = $2, delete_reason = $3 WHERE id = $1 AND company_id = $4 AND deleted_at IS NULL RETURNING id',
        [id, user.employeeId, reason, user.companyId],
      );
      if (!res.rows[0]) throw new NotFoundException('Product not found');
      await this.audit.log(client, { ...this.ctx(user), entityId: id, action: 'delete', reason });
      return { ok: true };
    });
  }

  async restore(user: AuthedUser, id: string) {
    requireRight(user, 'products.manage');
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        'UPDATE products SET deleted_at = NULL, deleted_by = NULL, delete_reason = NULL WHERE id = $1 AND company_id = $2 AND deleted_at IS NOT NULL RETURNING id',
        [id, user.companyId],
      );
      if (!res.rows[0]) throw new NotFoundException('Deleted product not found');
      await this.audit.log(client, { ...this.ctx(user), entityId: id, action: 'restore' });
      return { ok: true };
    });
  }

  async history(user: AuthedUser, id: string) {
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT a.id, a.action, a.field_name, a.old_value, a.new_value, a.reason, a.created_at,
                e.full_name AS employee_name, d.label AS device_label, a.ip_address
           FROM audit_log a
           LEFT JOIN employees e ON e.id = a.employee_id AND e.company_id = a.company_id
           LEFT JOIN devices d ON d.id = a.device_id AND d.company_id = a.company_id
          WHERE a.entity_table = 'products' AND a.entity_id = $1 AND a.company_id = $2
          ORDER BY a.created_at, a.id`,
        [id, user.companyId],
      );
      return res.rows;
    });
  }

  // ---------- categories ----------

  async listCategories(user: AuthedUser, deleted = false) {
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT c.id, c.name, c.deleted_at, c.delete_reason, COUNT(p.id)::int AS product_count
           FROM product_categories c
           LEFT JOIN products p ON p.category_id = c.id AND p.company_id = c.company_id AND p.deleted_at IS NULL
          WHERE c.company_id = $2
            AND (CASE WHEN $1 THEN c.deleted_at IS NOT NULL ELSE c.deleted_at IS NULL END)
          GROUP BY c.id
          ORDER BY c.name`,
        [deleted, user.companyId],
      );
      return res.rows;
    });
  }

  async restoreCategory(user: AuthedUser, id: string) {
    requireRight(user, 'products.manage');
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        'UPDATE product_categories SET deleted_at = NULL, deleted_by = NULL, delete_reason = NULL WHERE id = $1 AND company_id = $2 AND deleted_at IS NOT NULL RETURNING id',
        [id, user.companyId],
      );
      if (!res.rows[0]) throw new NotFoundException('Deleted category not found');
      await this.audit.log(client, { ...this.ctx(user, 'product_categories'), entityId: id, action: 'restore' });
      return { ok: true };
    });
  }

  async createCategory(user: AuthedUser, name: string) {
    requireRight(user, 'products.manage');
    return this.db.withTenant(user.companyId, async (client) => {
      const trimmed = vText(name, 'Category name', { required: true, max: 80 });
      const dup = await client.query('SELECT id FROM product_categories WHERE company_id = $1 AND name = $2 AND deleted_at IS NULL', [user.companyId, trimmed]);
      if (dup.rows[0]) throw new ConflictException(`Category "${trimmed}" already exists`);
      const res = await client.query(
        'INSERT INTO product_categories (company_id, name) VALUES ($1,$2) RETURNING id',
        [user.companyId, trimmed],
      );
      await this.audit.log(client, { ...this.ctx(user, 'product_categories'), entityId: res.rows[0].id, action: 'create', newValue: trimmed });
      return { id: res.rows[0].id, name: trimmed };
    });
  }

  async renameCategory(user: AuthedUser, id: string, name: string) {
    requireRight(user, 'products.manage');
    return this.db.withTenant(user.companyId, async (client) => {
      const trimmed = vText(name, 'Category name', { required: true, max: 80 });
      const before = await client.query('SELECT * FROM product_categories WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL', [id, user.companyId]);
      if (!before.rows[0]) throw new NotFoundException('Category not found');
      const dup = await client.query('SELECT id FROM product_categories WHERE company_id = $1 AND name = $2 AND deleted_at IS NULL AND id <> $3', [user.companyId, trimmed, id]);
      if (dup.rows[0]) throw new ConflictException(`Category "${trimmed}" already exists`);
      await client.query('UPDATE product_categories SET name = $2 WHERE id = $1 AND company_id = $3', [id, trimmed, user.companyId]);
      // Keep the display text the sharing library reads in sync. Scoped to
      // this company so a foreign category id can never bulk-rewrite
      // another tenant's products.
      await client.query('UPDATE products SET category = $2 WHERE category_id = $1 AND company_id = $3', [id, trimmed, user.companyId]);
      const after = await client.query('SELECT * FROM product_categories WHERE id = $1 AND company_id = $2', [id, user.companyId]);
      await this.audit.logDiff(client, { ...this.ctx(user, 'product_categories'), entityId: id }, before.rows[0], after.rows[0], ['name']);
      return { ok: true };
    });
  }

  async deleteCategory(user: AuthedUser, id: string, reason: string) {
    requireRight(user, 'products.manage');
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        'UPDATE product_categories SET deleted_at = now(), deleted_by = $2, delete_reason = $3 WHERE id = $1 AND company_id = $4 AND deleted_at IS NULL RETURNING id',
        [id, user.employeeId, reason, user.companyId],
      );
      if (!res.rows[0]) throw new NotFoundException('Category not found');
      // Products in a deleted category become uncategorised (predictable, and
      // the products themselves are untouched).
      await client.query('UPDATE products SET category_id = NULL, category = NULL WHERE category_id = $1 AND company_id = $2', [id, user.companyId]);
      await this.audit.log(client, { ...this.ctx(user, 'product_categories'), entityId: id, action: 'delete', reason });
      return { ok: true };
    });
  }

  /** Idempotently add the standard jewellery category set for this company. */
  async seedStandardCategories(user: AuthedUser) {
    requireRight(user, 'products.manage');
    return this.db.withTenant(user.companyId, async (client) => {
      let added = 0;
      for (const name of STANDARD_CATEGORIES) {
        const res = await client.query(
          `INSERT INTO product_categories (company_id, name) VALUES ($1,$2)
           ON CONFLICT (company_id, name) WHERE deleted_at IS NULL DO NOTHING RETURNING id`,
          [user.companyId, name],
        );
        if (res.rows[0]) {
          added++;
          await this.audit.log(client, { ...this.ctx(user, 'product_categories'), entityId: res.rows[0].id, action: 'create', newValue: name });
        }
      }
      return { ok: true, added };
    });
  }
}
