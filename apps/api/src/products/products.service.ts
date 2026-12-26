import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { AuditService } from '../audit/audit.service';
import { AuthedUser } from '../auth/auth.types';
import { canUsePicker, hasRight, isManagementOnlyAccount, requireRight } from '../auth/rights';
import { vAmount, vFactor, vImpurityFactor, vText, vWholeFactor } from '../common/validate';
import { allocateProductSku } from './product-sku';
import { branchScopeForList } from '../auth/branch-resolution';
import { assertReferencesLive, ref } from '../posting/deleted-reference.guard';
import { resolveCounterChoice } from '../counters/counter-binding';
import {
  STANDARD_CATEGORY_CODES, categoryFamilyLetters, isReplaceableStandardCode,
  oldSuggestedCategoryCode, suggestCategoryCode,
} from './category-code';

export { STANDARD_CATEGORY_CODES };

// sku is system-assigned (auto 1, 2, 3 per home branch, migration
// 0052) and immutable — never in EDITABLE, ignored if sent.
// labour_jeweller removed (owner, 16 Dec 2026): column retained for
// history, no longer entered, returned or used in any calculation.
const EDITABLE = ['name', 'waste', 'impurity', 'div_factor', 'mul_factor', 'per_gram_lab', 'is_scrap'];

/** Standard starter categories for a jewellery business (seeded on
 *  demand), each with its fixed 2-letters+digit code (owner,
 *  16 Dec 2026; migration 0053 recodes existing blank/old codes). */
export const STANDARD_CATEGORIES = STANDARD_CATEGORY_CODES.map((c) => c.name);

/**
 * Product master (desktop tbl_Product) and its categories. The calculation
 * columns keep the desktop meanings the Phase 0 audit verified: waste =
 * wastage per 10 g, impurity = true impurity factor out of 96 used by Gold Cast, div_factor /
 * mul_factor drive the Gold Cast Jewellery net-weight formula, per_gram_lab
 * is the per-gram labour (spec decision 7: labour is per gram everywhere).
 * Stock is never edited here — it moves only through documents.
 * Counter-wise inventory (24 Dec 2026, migration 0079): the
 * product master is shared by every counter; qty/weight live per
 * counter (counter_stock) with branch_stock as the branch total.
 * List/summary/inventory return the counter + branch breakdown
 * alongside the company total (stock_qty/stock_weight).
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

  async list(user: AuthedUser, search = '', limit = 100, offset = 0, categoryId = '', deleted = false, picker = false) {
    if (picker) {
      if (!canUsePicker(user, 'products.view')) throw new ForbiddenException('Missing right: products.view');
      return this.db.withTenant(user.companyId, async (client) => {
        const res = await client.query(
          `SELECT p.id, p.name, p.sku, p.sku_no, p.home_branch_id, p.category_id, p.mul_factor, p.div_factor, p.per_gram_lab, p.waste, p.impurity
             FROM products p
            WHERE p.company_id=$5 AND p.deleted_at IS NULL
              AND ($1='' OR p.name ILIKE '%'||$1||'%' OR p.sku LIKE $1||'%')
              AND ($4='' OR p.category_id=$4::uuid)
            ORDER BY p.name LIMIT $2 OFFSET $3`,
          [search, limit, offset, categoryId, user.companyId]);
        return res.rows;
      });
    }
    if (!user.isPlatform && !isManagementOnlyAccount(user) && !hasRight(user, 'products.view')) throw new ForbiddenException('Missing right: products.view');
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT p.id, p.name, p.sku, p.sku_no, p.home_branch_id, hb.name AS home_branch_name, hb.code AS home_branch_code, p.waste, p.impurity, p.div_factor, p.mul_factor,
                p.per_gram_lab, p.is_scrap, p.category_id,
                p.share_within, p.share_cross,
                p.deleted_at, p.delete_reason,
                c.name AS category_name,
                COALESCE(SUM(s.qty), 0) AS stock_qty, COALESCE(SUM(s.weight), 0) AS stock_weight,
                (SELECT COALESCE(jsonb_agg(x ORDER BY x.branch_name), '[]'::jsonb) FROM (
                   SELECT bs.branch_id, b.name AS branch_name, bs.qty, bs.weight
                     FROM branch_stock bs
                     JOIN branches b ON b.id = bs.branch_id AND b.company_id = bs.company_id
                    WHERE bs.company_id = p.company_id AND bs.product_id = p.id) x) AS branch_breakdown,
                (SELECT COALESCE(jsonb_agg(x ORDER BY x.branch_name, x.counter_name NULLS LAST), '[]'::jsonb) FROM (
                   SELECT cs.branch_id, b.name AS branch_name, cs.counter_id,
                          c2.name AS counter_name, cs.qty, cs.weight
                     FROM counter_stock cs
                     JOIN branches b ON b.id = cs.branch_id AND b.company_id = cs.company_id
                     LEFT JOIN cash_counters c2 ON c2.id = cs.counter_id AND c2.company_id = cs.company_id
                    WHERE cs.company_id = p.company_id AND cs.product_id = p.id) x) AS counter_breakdown
           FROM products p
           LEFT JOIN product_categories c ON c.id = p.category_id AND c.company_id = p.company_id
           LEFT JOIN branches hb ON hb.id = p.home_branch_id AND hb.company_id = p.company_id
           LEFT JOIN branch_stock s ON s.product_id = p.id AND s.company_id = p.company_id
          WHERE p.company_id = $6
            AND (CASE WHEN $5 THEN p.deleted_at IS NOT NULL ELSE p.deleted_at IS NULL END)
            AND ($1 = '' OR p.name ILIKE '%' || $1 || '%' OR p.sku LIKE $1 || '%')
            AND ($4 = '' OR p.category_id = $4::uuid)
          GROUP BY p.id, c.name, hb.name, hb.code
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
                  WHERE company_id = $1 AND deleted_at IS NULL AND status = 'in_stock') AS tagged_in_stock,
                (SELECT COALESCE(jsonb_agg(x ORDER BY x.branch_name), '[]'::jsonb) FROM (
                   SELECT bs.branch_id, b.name AS branch_name,
                          COALESCE(SUM(bs.qty),0) AS qty, COALESCE(SUM(bs.weight),0) AS weight
                     FROM branch_stock bs
                     JOIN branches b ON b.id = bs.branch_id AND b.company_id = bs.company_id
                     JOIN products p ON p.id = bs.product_id AND p.company_id = bs.company_id AND p.deleted_at IS NULL
                    WHERE bs.company_id = $1
                    GROUP BY bs.branch_id, b.name) x) AS branch_breakdown,
                (SELECT COALESCE(jsonb_agg(x ORDER BY x.branch_name, x.counter_name NULLS LAST), '[]'::jsonb) FROM (
                   SELECT cs.branch_id, b.name AS branch_name, cs.counter_id,
                          c.name AS counter_name,
                          COALESCE(SUM(cs.qty),0) AS qty, COALESCE(SUM(cs.weight),0) AS weight
                     FROM counter_stock cs
                     JOIN branches b ON b.id = cs.branch_id AND b.company_id = cs.company_id
                     LEFT JOIN cash_counters c ON c.id = cs.counter_id AND c.company_id = cs.company_id
                     JOIN products p ON p.id = cs.product_id AND p.company_id = cs.company_id AND p.deleted_at IS NULL
                    WHERE cs.company_id = $1
                    GROUP BY cs.branch_id, b.name, cs.counter_id, c.name) x) AS counter_breakdown`,
        [user.companyId],
      );
      return res.rows[0];
    });
  }

  /**
   * Counter-wise inventory (migration 0079): one row per
   * product x branch x counter (counter_id NULL = unassigned
   * bucket), with branch totals and the company total — branch
   * total = sum of its counters, company = sum of branches.
   * Branch staff are scoped to their single branch. Counter
   * choice (hide-counter-options plan): Manager/Owner/SaaS keep
   * ?counterId=; a plain bound employee naming another counter
   * is refused and naming none is forced to their assigned
   * counter, so rows carry only their own counter's stock
   * (branch/company totals stay labelled totals). The effective
   * counterId is returned for the page to show, not choose.
   */
  async inventory(
    user: AuthedUser,
    filter: { branchId?: string; counterId?: string; productId?: string } = {},
  ) {
    if (!user.isPlatform && !isManagementOnlyAccount(user)
      && !hasRight(user, 'products.view') && !hasRight(user, 'stock_items.view')) {
      throw new ForbiddenException('Missing right: products.view');
    }
    const branchId = branchScopeForList(user, filter.branchId);
    return this.db.withTenant(user.companyId, async (client) => {
      const choice = await resolveCounterChoice(client, user, filter.counterId);
      const params = [user.companyId, branchId, choice.counterId, filter.productId || null];
      const rows = await client.query(
        `SELECT cs.product_id, p.name AS product_name, p.sku AS product_sku,
                cs.branch_id, b.name AS branch_name,
                cs.counter_id, c.name AS counter_name, cs.qty, cs.weight
           FROM counter_stock cs
           JOIN products p ON p.id = cs.product_id AND p.company_id = cs.company_id AND p.deleted_at IS NULL
           JOIN branches b ON b.id = cs.branch_id AND b.company_id = cs.company_id
           LEFT JOIN cash_counters c ON c.id = cs.counter_id AND c.company_id = cs.company_id
          WHERE cs.company_id = $1
            AND ($2::uuid IS NULL OR cs.branch_id = $2)
            AND ($3::uuid IS NULL OR cs.counter_id = $3)
            AND ($4::uuid IS NULL OR cs.product_id = $4)
          ORDER BY p.name, b.name, c.name NULLS LAST`,
        params,
      );
      const branchTotals = await client.query(
        `SELECT bs.branch_id, b.name AS branch_name, bs.product_id,
                p.name AS product_name, bs.qty, bs.weight
           FROM branch_stock bs
           JOIN products p ON p.id = bs.product_id AND p.company_id = bs.company_id AND p.deleted_at IS NULL
           JOIN branches b ON b.id = bs.branch_id AND b.company_id = bs.company_id
          WHERE bs.company_id = $1
            AND ($2::uuid IS NULL OR bs.branch_id = $2)
            AND ($4::uuid IS NULL OR bs.product_id = $4)
          ORDER BY p.name, b.name`,
        params,
      );
      const company = await client.query(
        `SELECT COALESCE(SUM(bs.qty),0) AS qty, COALESCE(SUM(bs.weight),0) AS weight
           FROM branch_stock bs
           JOIN products p ON p.id = bs.product_id AND p.company_id = bs.company_id AND p.deleted_at IS NULL
          WHERE bs.company_id = $1
            AND ($2::uuid IS NULL OR bs.branch_id = $2)
            AND ($4::uuid IS NULL OR bs.product_id = $4)`,
        params,
      );
      return {
        counterId: choice.counterId,
        rows: rows.rows,
        branchTotals: branchTotals.rows,
        companyTotal: company.rows[0],
      };
    });
  }

  private async categoryName(client: any, companyId: string, categoryId: string | null | undefined): Promise<string | null> {
    if (!categoryId) return null;
    await assertReferencesLive(client, companyId, [ref('category', categoryId)]);
    const res = await client.query(
      'SELECT name FROM product_categories WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL',
      [categoryId, companyId],
    );
    if (!res.rows[0]) throw new NotFoundException('Category not found');
    return res.rows[0].name as string;
  }

  /** Master checks: name required/<=80. Impurity factor (true impurity
   *  out of 96, whole number 0..96), div factor, multiplication factor
   *  and labour per gram are integers (owner, 16 Dec 2026); div factor
   *  defaults to 96 when blank and must be
   *  > 0 (it divides). Jeweller labour is gone — ignored if sent. */
  private validateProduct(dto: Record<string, any>, partial: boolean) {
    delete dto.labour_jeweller;
    if (!partial || dto.name !== undefined) vText(dto.name, 'Name', { required: true, max: 80 });
    // Blank optional numerics save as 0, div factor as 96 (owner bug
    // fix, 16 Dec 2026: blank Waste refused "must be a number"). On
    // create a missing field defaults; on edit only a field actually
    // sent blank is cleared to its default.
    const blank = (v: any) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
    const opt = (key: string, fallback: string) => {
      if (!partial && blank(dto[key])) dto[key] = fallback;
      else if (partial && key in dto && blank(dto[key])) dto[key] = fallback;
    };
    opt('waste', '0'); opt('impurity', '0'); opt('mul_factor', '0');
    opt('per_gram_lab', '0'); opt('div_factor', '96');
    if (!blank(dto.waste)) dto.waste = vFactor(dto.waste, 'Waste');
    if (!blank(dto.impurity)) dto.impurity = vImpurityFactor(dto.impurity, 'Impurity factor');
    if (!blank(dto.mul_factor)) dto.mul_factor = vWholeFactor(dto.mul_factor, 'Multiplication factor');
    if (!blank(dto.div_factor)) dto.div_factor = vWholeFactor(dto.div_factor, 'Div factor', { positive: true });
    if (!blank(dto.per_gram_lab)) dto.per_gram_lab = vAmount(dto.per_gram_lab, 'Labour per gram');
  }

  async create(user: AuthedUser, dto: Record<string, any>) {
    requireRight(user, 'products.manage');
    this.validateProduct(dto, false);
    return this.db.withTenant(user.companyId, async (client) => {
      const categoryName = await this.categoryName(client, user.companyId, dto.category_id);
      // SKU is auto-created for the creator's branch (1, 2, 3...);
      // any sku sent by the client is ignored.
      const { homeBranchId, skuNo, sku } = await allocateProductSku(client, user.companyId, user.branchId);
      const res = await client.query(
        `INSERT INTO products (company_id, name, sku, sku_no, home_branch_id, waste, impurity, div_factor, mul_factor, per_gram_lab, is_scrap, category_id, category)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
        [
          user.companyId, dto.name, sku, skuNo, homeBranchId, dto.waste ?? '0', dto.impurity ?? '0',
          dto.div_factor ?? '96', dto.mul_factor ?? '0', dto.per_gram_lab ?? '0',
          !!dto.is_scrap, dto.category_id ?? null, categoryName,
        ],
      );
      const id: string = res.rows[0].id;
      await this.audit.log(client, { ...this.ctx(user), entityId: id, action: 'create', newValue: `${dto.name} [SKU ${sku}]` });
      return { id, sku, sku_no: skuNo, home_branch_id: homeBranchId };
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
    // Separate Categories page (owner, 15 Dec 2026): the live list is
    // the product-form picker, readable with products access alone;
    // the deleted view is category management and needs the
    // categories grant. Owner viewing stands (management-only).
    if (!isManagementOnlyAccount(user)) {
      const allowed = deleted
        ? hasRight(user, 'products.categories.view')
        : hasRight(user, 'products.categories.view') || hasRight(user, 'products.view');
      if (!allowed) throw new ForbiddenException('Missing right: products.categories.view');
    }
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT c.id, c.name, c.code, c.deleted_at, c.delete_reason, COUNT(p.id)::int AS product_count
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
    requireRight(user, 'products.categories.restore');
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

  /**
   * Suggested code for a new/renamed category (owner, 16 Dec 2026):
   * 2 family letters + next free digit in the company (Bacha Ring ->
   * RG2 when RG1 is taken). excludeId lets an edit keep its own code
   * out of the taken set. Read-only; the create path re-derives under
   * an advisory lock when no code is sent, so a stale suggestion can
   * never duplicate.
   */
  async suggestedCategoryCode(user: AuthedUser, name: string, excludeId?: string | null) {
    if (!isManagementOnlyAccount(user)
      && !hasRight(user, 'products.categories.view')
      && !hasRight(user, 'products.categories.add')
      && !hasRight(user, 'products.categories.edit')) {
      throw new ForbiddenException('Missing right: products.categories.view');
    }
    const trimmed = vText(name, 'Category name', { required: true, max: 80 });
    return this.db.withTenant(user.companyId, async (client) => {
      const taken = await client.query(
        `SELECT code FROM product_categories
          WHERE company_id = $1 AND deleted_at IS NULL AND code IS NOT NULL AND code <> ''
            AND ($2::uuid IS NULL OR id <> $2::uuid)`,
        [user.companyId, excludeId || null],
      );
      return {
        name: trimmed,
        family: categoryFamilyLetters(trimmed),
        code: suggestCategoryCode(trimmed, taken.rows.map((r: any) => r.code)),
      };
    });
  }

  async createCategory(user: AuthedUser, name: string, code?: string | null) {
    requireRight(user, 'products.categories.add');
    return this.db.withTenant(user.companyId, async (client) => {
      const trimmed = vText(name, 'Category name', { required: true, max: 80 });
      // Serialise code allocation for this company (auto-suggested
      // digit + duplicate check must see a stable taken set).
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        `category-code:${user.companyId}`,
      ]);
      let cleanCode = code?.trim() ? vText(code.trim().toUpperCase(), 'Category code', { max: 20 }) : null;
      if (!cleanCode) {
        // No code sent: assign the suggested 2-letters+digit code.
        const taken = await client.query(
          `SELECT code FROM product_categories
            WHERE company_id = $1 AND deleted_at IS NULL AND code IS NOT NULL AND code <> ''`,
          [user.companyId],
        );
        cleanCode = suggestCategoryCode(trimmed, taken.rows.map((r: any) => r.code));
      }
      const dup = await client.query(
        `SELECT id FROM product_categories WHERE company_id = $1 AND deleted_at IS NULL
          AND (lower(name) = lower($2) OR ($3::text IS NOT NULL AND lower(code) = lower($3)))`,
        [user.companyId, trimmed, cleanCode],
      );
      if (dup.rows[0]) throw new ConflictException(`Category "${trimmed}" already exists`);
      const res = await client.query(
        'INSERT INTO product_categories (company_id, name, code) VALUES ($1,$2,$3) RETURNING id',
        [user.companyId, trimmed, cleanCode],
      );
      await this.audit.log(client, { ...this.ctx(user, 'product_categories'), entityId: res.rows[0].id, action: 'create', newValue: `${trimmed} [${cleanCode}]` });
      return { id: res.rows[0].id, name: trimmed, code: cleanCode };
    });
  }

  async renameCategory(user: AuthedUser, id: string, name: string, code?: string | null) {
    requireRight(user, 'products.categories.edit');
    return this.db.withTenant(user.companyId, async (client) => {
      const trimmed = vText(name, 'Category name', { required: true, max: 80 });
      const before = await client.query('SELECT * FROM product_categories WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL', [id, user.companyId]);
      if (!before.rows[0]) throw new NotFoundException('Category not found');
      const cleanCode = code === undefined ? undefined
        : code?.trim() ? vText(code.trim().toUpperCase(), 'Category code', { max: 20 }) : null;
      const dup = await client.query(
        `SELECT id FROM product_categories WHERE company_id = $1 AND deleted_at IS NULL AND id <> $3
          AND (lower(name) = lower($2) OR ($4::text IS NOT NULL AND lower(code) = lower($4)))`,
        [user.companyId, trimmed, id, cleanCode ?? null],
      );
      if (dup.rows[0]) throw new ConflictException(`Category "${trimmed}" already exists`);
      await client.query(
        'UPDATE product_categories SET name = $2, code = CASE WHEN $4::boolean THEN $5 ELSE code END WHERE id = $1 AND company_id = $3',
        [id, trimmed, user.companyId, cleanCode !== undefined, cleanCode ?? null],
      );
      // Keep the display text the sharing library reads in sync. Scoped to
      // this company so a foreign category id can never bulk-rewrite
      // another tenant's products.
      await client.query('UPDATE products SET category = $2 WHERE category_id = $1 AND company_id = $3', [id, trimmed, user.companyId]);
      const after = await client.query('SELECT * FROM product_categories WHERE id = $1 AND company_id = $2', [id, user.companyId]);
      await this.audit.logDiff(client, { ...this.ctx(user, 'product_categories'), entityId: id }, before.rows[0], after.rows[0], ['name', 'code']);
      return { ok: true };
    });
  }

  async deleteCategory(user: AuthedUser, id: string, reason: string) {
    requireRight(user, 'products.categories.delete');
    return this.db.withTenant(user.companyId, async (client) => {
      const existing = await client.query(
        'SELECT name FROM product_categories WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL',
        [id, user.companyId],
      );
      if (!existing.rows[0]) throw new NotFoundException('Category not found');
      // Delete guard (owner plan, 15 Dec 2026): a category with live
      // products cannot be deleted until those products are moved.
      const inUse = await client.query(
        'SELECT COUNT(*)::int AS n FROM products WHERE category_id = $1 AND company_id = $2 AND deleted_at IS NULL',
        [id, user.companyId],
      );
      const count = Number(inUse.rows[0]?.n ?? 0);
      if (count > 0) {
        throw new ConflictException(
          `Category "${existing.rows[0].name}" has ${count} product(s). Move them to another category before deleting it.`,
        );
      }
      const res = await client.query(
        'UPDATE product_categories SET deleted_at = now(), deleted_by = $2, delete_reason = $3 WHERE id = $1 AND company_id = $4 AND deleted_at IS NULL RETURNING id',
        [id, user.employeeId, reason, user.companyId],
      );
      if (!res.rows[0]) throw new NotFoundException('Category not found');
      await this.audit.log(client, { ...this.ctx(user, 'product_categories'), entityId: id, action: 'delete', reason });
      return { ok: true };
    });
  }

  /**
   * Add Standard Categories — idempotent per branch (owner amendment,
   * 15 Dec 2026 plan §4). Categories are a company-wide master, so
   * "per branch" is enforced as: the branch context is validated
   * (branch in company, employee assigned unless company admin), an
   * advisory lock serialises concurrent/double clicks for that
   * company+branch, existing live names/codes are skipped, a
   * soft-deleted standard category is restored (never duplicated),
   * and only missing ones are created. Result reports created vs
   * restored vs already-existed counts with names. A different
   * branch clicking later gets the same guarantee — the set exists,
   * nothing duplicates.
   */
  async seedStandardCategories(user: AuthedUser, branchId?: string | null) {
    requireRight(user, 'products.categories.add');
    const branch = branchId || user.branchId || null;
    return this.db.withTenant(user.companyId, async (client) => {
      if (branch) {
        const found = await client.query(
          'SELECT id FROM branches WHERE id = $1 AND company_id = $2 AND deleted_at IS NULL',
          [branch, user.companyId],
        );
        if (!found.rows[0]) throw new NotFoundException('Branch not found');
        if (!hasRight(user, 'company_admin.manage')) {
          const assigned = await client.query(
            `SELECT 1 FROM employee_branches WHERE employee_id = $1 AND branch_id = $2
             UNION SELECT 1 FROM employees WHERE id = $1 AND branch_id = $2`,
            [user.employeeId, branch],
          );
          if (!assigned.rows[0]) throw new ForbiddenException('Branch is not assigned to your account');
        }
      }
      // Serialise double-clicks / concurrent adds for this branch.
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        `standard-categories:${user.companyId}:${branch ?? 'company'}`,
      ]);
      const createdNames: string[] = [];
      const restoredNames: string[] = [];
      const existingNames: string[] = [];
      for (const { name, code } of STANDARD_CATEGORY_CODES) {
        const live = await client.query(
          `SELECT id, name, code FROM product_categories WHERE company_id = $1 AND deleted_at IS NULL
            AND (lower(name) = lower($2) OR lower(code) = lower($3)) LIMIT 1`,
          [user.companyId, name, code],
        );
        if (live.rows[0]) {
          // Existing standard category still carrying a blank/old
          // auto code (e.g. RING) gets its fixed code when free —
          // same preservation rule as migration 0053: a custom code
          // is never overwritten, and a code held by another live
          // category is never taken.
          const row = live.rows[0];
          if (String(row.name).toLowerCase() === name.toLowerCase()
            && isReplaceableStandardCode(name, row.code)) {
            const holder = await client.query(
              `SELECT id FROM product_categories WHERE company_id = $1 AND deleted_at IS NULL
                AND lower(code) = lower($2) AND id <> $3 LIMIT 1`,
              [user.companyId, code, row.id],
            );
            if (!holder.rows[0]) {
              await client.query(
                'UPDATE product_categories SET code = $3 WHERE id = $1 AND company_id = $2',
                [row.id, user.companyId, code],
              );
            }
          }
          existingNames.push(name); continue;
        }
        const deleted = await client.query(
          `SELECT id FROM product_categories WHERE company_id = $1 AND deleted_at IS NOT NULL
            AND (lower(name) = lower($2) OR lower(code) = lower($3))
            ORDER BY deleted_at DESC LIMIT 1`,
          [user.companyId, name, code],
        );
        if (deleted.rows[0]) {
          await client.query(
            `UPDATE product_categories
                SET deleted_at = NULL, deleted_by = NULL, delete_reason = NULL,
                    code = CASE WHEN code IS NULL OR btrim(code) = ''
                                  OR upper(btrim(code)) = $4
                                THEN $3 ELSE code END
              WHERE id = $1 AND company_id = $2`,
            [deleted.rows[0].id, user.companyId, code, oldSuggestedCategoryCode(name)],
          );
          restoredNames.push(name);
          await this.audit.log(client, { ...this.ctx(user, 'product_categories'), entityId: deleted.rows[0].id, action: 'restore', newValue: name });
          continue;
        }
        const res = await client.query(
          `INSERT INTO product_categories (company_id, name, code) VALUES ($1,$2,$3)
           ON CONFLICT (company_id, name) WHERE deleted_at IS NULL DO NOTHING RETURNING id`,
          [user.companyId, name, code],
        );
        if (res.rows[0]) {
          createdNames.push(name);
          await this.audit.log(client, { ...this.ctx(user, 'product_categories'), entityId: res.rows[0].id, action: 'create', newValue: name });
        } else {
          existingNames.push(name); // lost a race — already there, no duplicate
        }
      }
      return {
        ok: true,
        branchId: branch,
        total: STANDARD_CATEGORIES.length,
        created: createdNames.length,
        restored: restoredNames.length,
        alreadyExisted: existingNames.length,
        // Back-compat for the current web notice.
        added: createdNames.length + restoredNames.length,
        createdNames, restoredNames, existingNames,
      };
    });
  }
}
