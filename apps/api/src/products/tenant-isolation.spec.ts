import { ProductsService } from './products.service';

/**
 * Tenant isolation (Lane C1): RLS is ENABLEd, not FORCEd, and the app
 * connects as table owner, so only explicit company_id predicates isolate
 * tenants (see company-admin/staff-company-scope.spec.ts). These tests pin
 * the company predicate on product/category reads and writes, the category
 * FK check on create/update, and the bulk product rewrites that follow a
 * category rename/delete.
 */

const owner: any = {
  employeeId: 'owner-1', companyId: 'co-1', branchId: 'br-1',
  sessionId: 's1', deviceId: null, isPlatform: false, roles: ['Manager'],
  rights: ['gold_cast.create','gold_cast.post','gold_cast.return','gold_cast_jewellery.create','gold_cast_jewellery.post','gold_cast_jewellery.return','jewellery_order.create','jewellery_order.post','jewellery_order.return','jewellery_receive.create','jewellery_receive.post','jewellery_receive.return','old_gold_purchase.create','old_gold_purchase.post','old_gold_purchase.return','gold_cash.create','gold_cash.post','gold_cash.return','sales.create','sales.post','sales.return','sales.view','sales.print','stock_items.view','stock_items.add','stock_items.edit','stock_items.delete','stock_items.restore','sales.edit','sales.delete','sales.restore','sales.export','stock_items.print','stock_items.export','expenses.create','gold_conversion.create','gold_conversion.post','gold_conversion.return','stock_conversion.create','stock_conversion.post','stock_conversion.return','inter_branch_transfer.create','inter_branch_transfer.dispatch','inter_branch_transfer.receive','inter_branch_transfer.return','counter_transfer.create','counter_transfer.post','melting_refining.create','melting_refining.post','melting_refining.receive','melting_refining.return','melting_refining.close','repair_jobs.create','repair_jobs.status','repair_jobs.deliver','repair_jobs.return','workshop.create','workshop.post','workshop.return','workshop.close','workshop.charge_loss','parties.manage','products.manage','products.categories.manage','counters.manage','counters.verify','opening_balances.view','opening_balances.add','opening_balances.edit','opening_balances.delete','opening_balances.restore','opening_balances.print','opening_balances.export','opening_balances.post','opening_stock.view','opening_stock.add','opening_stock.edit','opening_stock.delete','opening_stock.restore','opening_stock.print','opening_stock.export','opening_stock.post','crm.manage','crm.send','sharing.manage','sharing.share','attachments.upload','hr_payroll.salary','hr_payroll.attendance','hr_payroll.advance','hr_payroll.bonus','hr_payroll.prepare','hr_payroll.finalise','hr_payroll.override','reports.templates','gold_rate.view','gold_rate.set','company_admin.manage','audit.view','dashboard.view'], modules: [], pages: [], totpPending: false,
};

function fakeDb(handler: (sql: string, params: any[]) => any[] = () => []) {
  const calls: { sql: string; params: any[] }[] = [];
  const run = async (sql: string, params: any[] = []) => {
    const flat = sql.replace(/\s+/g, ' ');
    // Deleted-reference guard queries: masters in these fakes are live.
    if (flat.includes('AS name FROM') && flat.includes('deleted_at IS NOT NULL')) return { rows: [], rowCount: 0 };
    if (flat.includes('AS ref_id FROM')) return { rows: [], rowCount: 0 };
    if (flat.startsWith('SELECT c.id FROM counter_sessions s JOIN cash_counters')) return { rows: [], rowCount: 0 };
    calls.push({ sql: flat, params });
    const rows = handler(flat, params);
    return { rows, rowCount: rows.length };
  };
  return {
    calls,
    withTenant: jest.fn(async (_companyId: string, fn: any) => fn({ query: run })),
  };
}

function service(db: any) {
  return new ProductsService(db as any, { log: jest.fn(), logDiff: jest.fn() } as any);
}

describe('products tenant isolation', () => {
  it('list is company-scoped, category/stock joined within the same company', async () => {
    const db = fakeDb();
    await service(db).list(owner);
    expect(db.calls[0].sql).toContain('p.company_id = $6');
    expect(db.calls[0].sql).toContain('c.company_id = p.company_id');
    expect(db.calls[0].sql).toContain('s.company_id = p.company_id');
    expect(db.calls[0].params).toContain('co-1');
  });

  it('summary scopes every subquery to the caller company', async () => {
    const db = fakeDb(() => [{ products: 0 }]);
    await service(db).summary(owner);
    const sql = db.calls[0].sql;
    expect(sql).toContain('FROM products WHERE company_id = $1 AND deleted_at IS NULL');
    expect(sql).toContain('FROM products WHERE company_id = $1 AND deleted_at IS NOT NULL');
    expect(sql).toContain('FROM product_categories WHERE company_id = $1');
    expect(sql).toContain('WHERE s.company_id = $1');
    expect(sql).toContain('FROM stock_items WHERE company_id = $1');
    expect(db.calls[0].params).toEqual(['co-1']);
  });

  it('category list is company-scoped with same-company product counts', async () => {
    const db = fakeDb();
    await service(db).listCategories(owner);
    expect(db.calls[0].sql).toContain('c.company_id = $2');
    expect(db.calls[0].sql).toContain('p.company_id = c.company_id');
    expect(db.calls[0].params).toContain('co-1');
  });

  it('by-id product mutations are company-gated (foreign product = not found)', async () => {
    const db = fakeDb();
    const svc = service(db);
    await expect(svc.update(owner, 'foreign-product', { name: 'X' })).rejects.toThrow('Product not found');
    await expect(svc.softDelete(owner, 'foreign-product', 'reason')).rejects.toThrow('Product not found');
    await expect(svc.restore(owner, 'foreign-product')).rejects.toThrow('Deleted product not found');
    await expect(svc.restoreCategory(owner, 'foreign-cat')).rejects.toThrow('Deleted category not found');
    await expect(svc.renameCategory(owner, 'foreign-cat', 'Ring')).rejects.toThrow('Category not found');
    await expect(svc.deleteCategory(owner, 'foreign-cat', 'reason')).rejects.toThrow('Category not found');
    for (const call of db.calls) {
      expect(call.sql).toContain('company_id =');
      expect(call.params).toContain('co-1');
    }
    // The bulk category rewrites must never run for a foreign category.
    expect(db.calls.some((c) => c.sql.startsWith('UPDATE products SET category'))).toBe(false);
  });

  it('create refuses a category from another company', async () => {
    const db = fakeDb(); // category lookup finds nothing in co-1
    await expect(service(db).create(owner, { name: 'Ring', category_id: 'foreign-cat' }))
      .rejects.toThrow('Category not found');
    expect(db.calls[0].sql).toContain('FROM product_categories WHERE id = $1 AND company_id = $2');
    expect(db.calls[0].params).toEqual(['foreign-cat', 'co-1']);
    expect(db.calls.some((c) => c.sql.includes('INSERT INTO products'))).toBe(false);
  });

  it('category duplicate check is within the caller company only', async () => {
    const db = fakeDb((sql) => (sql.includes('INSERT INTO product_categories') ? [{ id: 'c1' }] : []));
    await service(db).createCategory(owner, 'Ring');
    const dup = db.calls.find((c) => c.sql.includes('lower(name) = lower($2)'))!;
    expect(dup.sql).toContain('WHERE company_id = $1');
    // No code sent: suggested RG1 is allocated, then checked/inserted.
    expect(dup.params).toEqual(['co-1', 'Ring', 'RG1']);
    const insert = db.calls.find((c) => c.sql.includes('INSERT INTO product_categories'))!;
    expect(insert.params).toEqual(['co-1', 'Ring', 'RG1']);
  });

  it('category rename bulk-rewrites only caller-company products', async () => {
    const db = fakeDb((sql) =>
      sql.includes('SELECT * FROM product_categories') ? [{ id: 'c1', name: 'Ring' }] : []);
    await service(db).renameCategory(owner, 'c1', 'Band');
    const bulk = db.calls.find((c) => c.sql.startsWith('UPDATE products SET category ='))!;
    expect(bulk.sql).toContain('WHERE category_id = $1 AND company_id = $3');
    expect(bulk.params).toEqual(['c1', 'Band', 'co-1']);
    for (const call of db.calls) expect(call.params).toContain('co-1');
  });

  it('category delete is company-scoped and guard-counted (separate page, 15 Dec 2026)', async () => {
    const db = fakeDb((sql) => {
      if (sql.includes('SELECT name FROM product_categories')) return [{ name: 'Ring' }];
      if (sql.includes('COUNT(*)')) return [{ n: 0 }];
      if (sql.startsWith('UPDATE product_categories')) return [{ id: 'c1' }];
      return [];
    });
    await service(db).deleteCategory(owner, 'c1', 'reason');
    for (const call of db.calls) {
      expect(call.sql).toContain('company_id =');
      expect(call.params).toContain('co-1');
    }
    // No bulk uncategorise: the guard refuses while products remain.
    expect(db.calls.some((c) => c.sql.startsWith('UPDATE products SET category_id = NULL'))).toBe(false);
  });

  it('history is company-scoped', async () => {
    const db = fakeDb();
    await service(db).history(owner, 'foreign-product');
    expect(db.calls[0].sql).toContain('a.company_id = $2');
    expect(db.calls[0].params).toEqual(['foreign-product', 'co-1']);
  });
});
