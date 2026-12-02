import { Injectable, NotFoundException } from '@nestjs/common';
import { DbService } from '../db/db.service';
import { AuditService } from '../audit/audit.service';
import { AuthedUser } from '../auth/auth.types';
import { requireRight } from '../auth/rights';

const EDITABLE = ['name', 'sku', 'waste', 'impurity', 'div_factor', 'mul_factor', 'per_gram_lab', 'labour_jeweller', 'is_scrap', 'category'];

/**
 * Product master (desktop tbl_Product). The calculation columns keep the
 * desktop meanings the Phase 0 audit verified: waste = wastage per 10 g,
 * impurity = purity factor used by Gold Cast, div_factor / mul_factor drive
 * the Gold Cast Jewellery net-weight formula, per_gram_lab is the per-gram
 * labour (spec decision 7: labour is per gram everywhere). Stock is never
 * edited here — it moves only through documents via the posting path.
 */
@Injectable()
export class ProductsService {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
  ) {}

  private ctx(user: AuthedUser) {
    return {
      companyId: user.companyId, employeeId: user.employeeId, sessionId: user.sessionId, deviceId: user.deviceId,
      entityTable: 'products',
    };
  }

  async list(user: AuthedUser, search = '', limit = 100, offset = 0) {
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `SELECT p.id, p.name, p.sku, p.waste, p.impurity, p.div_factor, p.mul_factor,
                p.per_gram_lab, p.labour_jeweller, p.is_scrap, p.category,
                COALESCE(SUM(s.qty), 0) AS stock_qty, COALESCE(SUM(s.weight), 0) AS stock_weight
           FROM products p
           LEFT JOIN branch_stock s ON s.product_id = p.id
          WHERE p.deleted_at IS NULL AND ($1 = '' OR p.name ILIKE '%' || $1 || '%' OR p.sku ILIKE '%' || $1 || '%')
          GROUP BY p.id
          ORDER BY p.name
          LIMIT $2 OFFSET $3`,
        [search, limit, offset],
      );
      return res.rows;
    });
  }

  async create(user: AuthedUser, dto: Record<string, any>) {
    requireRight(user, 'products.manage');
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        `INSERT INTO products (company_id, name, sku, waste, impurity, div_factor, mul_factor, per_gram_lab, labour_jeweller, is_scrap, category)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
        [
          user.companyId, dto.name, dto.sku ?? null, dto.waste ?? null, dto.impurity ?? null,
          dto.div_factor ?? null, dto.mul_factor ?? null, dto.per_gram_lab ?? null,
          dto.labour_jeweller ?? null, !!dto.is_scrap, dto.category ?? null,
        ],
      );
      const id: string = res.rows[0].id;
      await this.audit.log(client, { ...this.ctx(user), entityId: id, action: 'create', newValue: dto.name });
      return { id };
    });
  }

  async update(user: AuthedUser, id: string, dto: Record<string, any>) {
    requireRight(user, 'products.manage');
    return this.db.withTenant(user.companyId, async (client) => {
      const before = await client.query('SELECT * FROM products WHERE id = $1 AND deleted_at IS NULL', [id]);
      if (!before.rows[0]) throw new NotFoundException('Product not found');
      const fields = EDITABLE.filter((f) => dto[f] !== undefined);
      if (fields.length === 0) return { ok: true, changed: [] };
      const sets = fields.map((f, i) => `${f} = $${i + 2}`).join(', ');
      await client.query(`UPDATE products SET ${sets} WHERE id = $1`, [id, ...fields.map((f) => dto[f])]);
      const after = await client.query('SELECT * FROM products WHERE id = $1', [id]);
      await this.audit.logDiff(client, { ...this.ctx(user), entityId: id }, before.rows[0], after.rows[0], fields);
      return { ok: true, changed: fields };
    });
  }

  async softDelete(user: AuthedUser, id: string, reason: string) {
    requireRight(user, 'products.manage');
    return this.db.withTenant(user.companyId, async (client) => {
      const res = await client.query(
        'UPDATE products SET deleted_at = now(), deleted_by = $2, delete_reason = $3 WHERE id = $1 AND deleted_at IS NULL RETURNING id',
        [id, user.employeeId, reason],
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
        'UPDATE products SET deleted_at = NULL, deleted_by = NULL, delete_reason = NULL WHERE id = $1 AND deleted_at IS NOT NULL RETURNING id',
        [id],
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
           LEFT JOIN employees e ON e.id = a.employee_id
           LEFT JOIN devices d ON d.id = a.device_id
          WHERE a.entity_table = 'products' AND a.entity_id = $1
          ORDER BY a.created_at, a.id`,
        [id],
      );
      return res.rows;
    });
  }
}
