import { readFileSync } from 'fs';
import { join } from 'path';
import { ProductsService } from './products.service';

/**
 * Auto product SKU (owner, 16 Dec 2026): 1, 2, 3 per home branch,
 * unique in branch, never reused, immutable. SQL is compile/test-
 * verified only (no local Postgres), so allocation shape + migration
 * backfill are asserted directly.
 */
const user: any = {
  employeeId: 'e1', companyId: 'co-1', branchId: 'br-1', sessionId: 's1',
  deviceId: null, isPlatform: false, roles: ['Manager'],
  rights: ['products.manage', 'products.view'], modules: [], pages: [], totpPending: false,
};

function fakeDb(handler: (sql: string, params: any[]) => any[] = () => []) {
  const calls: { sql: string; params: any[] }[] = [];
  const run = async (sql: string, params: any[] = []) => {
    const flat = sql.replace(/\s+/g, ' ');
    calls.push({ sql: flat, params });
    return { rows: handler(flat, params), rowCount: 1 };
  };
  return { calls, withTenant: jest.fn(async (_c: string, fn: any) => fn({ query: run })) };
}
const svc = (db: any) => new ProductsService(db as any, { log: jest.fn(), logDiff: jest.fn() } as any);

describe('product SKU auto', () => {
  it('create assigns next branch SKU atomically and ignores a sent sku', async () => {
    const db = fakeDb((sql) => {
      if (sql.includes('FROM branches')) return [{ id: 'br-1' }];
      if (sql.includes('INSERT INTO doc_counters')) return [{ last_no: 3 }];
      if (sql.startsWith('INSERT INTO products')) return [{ id: 'p1' }];
      return [];
    });
    const out = await svc(db).create(user, { name: 'Ring', sku: '999' });
    expect(out).toEqual({ id: 'p1', sku: '3', sku_no: 3, home_branch_id: 'br-1' });
    const counter = db.calls.find((c) => c.sql.includes('INSERT INTO doc_counters'))!;
    expect(counter.sql).toContain("'SKU', 0");
    expect(counter.sql).toContain('ON CONFLICT (company_id, branch_id, doc_type, year)');
    expect(counter.sql).toContain('GREATEST(doc_counters.last_no + 1, EXCLUDED.last_no)');
    expect(counter.params).toEqual(['co-1', 'br-1']);
    const insert = db.calls.find((c) => c.sql.startsWith('INSERT INTO products'))!;
    expect(insert.sql).toContain('sku, sku_no, home_branch_id');
    expect(insert.params.slice(0, 5)).toEqual(['co-1', 'Ring', '3', 3, 'br-1']);
    expect(insert.params).not.toContain('999');
  });

  it('home branch falls back to main branch, refuses when company has no branch', async () => {
    const db = fakeDb((sql) => {
      if (sql.includes('FROM branches')) return [{ id: 'br-main' }];
      if (sql.includes('INSERT INTO doc_counters')) return [{ last_no: 1 }];
      if (sql.startsWith('INSERT INTO products')) return [{ id: 'p1' }];
      return [];
    });
    const out = await svc(db).create({ ...user, branchId: null }, { name: 'Ring' });
    expect(out.home_branch_id).toBe('br-main');
    expect(db.calls[0].sql).toContain('ORDER BY (id = $2::uuid) DESC, created_at, id');

    const noBranch = fakeDb(() => []);
    await expect(svc(noBranch).create(user, { name: 'Ring' }))
      .rejects.toThrow('Create a branch before adding products');
    expect(noBranch.calls.some((c) => c.sql.includes('INSERT INTO products'))).toBe(false);
  });

  it('update cannot change sku (immutable), other fields still edit', async () => {
    const db = fakeDb((sql) => (sql.startsWith('SELECT * FROM products')
      ? [{ id: 'p1', name: 'Ring', sku: '3' }] : []));
    const out = await svc(db).update(user, 'p1', { name: 'Band', sku: '99' });
    expect(out.changed).toEqual(['name']);
    const update = db.calls.find((c) => c.sql.startsWith('UPDATE products SET'))!;
    expect(update.sql).not.toContain('sku =');
    expect(update.params).not.toContain('99');
  });

  it('list and picker expose sku_no/home branch and search SKU by prefix', async () => {
    const db = fakeDb();
    await svc(db).list(user, '12');
    expect(db.calls[0].sql).toContain('p.sku_no, p.home_branch_id');
    expect(db.calls[0].sql).toContain('home_branch_name');
    expect(db.calls[0].sql).toContain("p.sku LIKE $1 || '%'");
    const pickerDb = fakeDb();
    await svc(pickerDb).list(user, '12', 100, 0, '', false, true);
    expect(pickerDb.calls[0].sql).toContain('p.sku_no, p.home_branch_id');
    expect(pickerDb.calls[0].sql).toContain("p.sku LIKE $1||'%'");
    expect(pickerDb.calls[0].sql).toContain('p.deleted_at IS NULL');
  });

  it('migration 0052 backfills, seeds counters and enforces branch uniqueness', () => {
    const sql = readFileSync(
      join(__dirname, '../../../../db/migrations/0052_product_sku_auto.sql'), 'utf8');
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS home_branch_id');
    expect(sql).toContain('ADD COLUMN IF NOT EXISTS sku_no bigint');
    // numeric kept (first occurrence), rest renumbered in creation order
    expect(sql).toContain("sku ~ '^\\s*[0-9]{1,18}\\s*$'");
    expect(sql).toContain('ROW_NUMBER() OVER (PARTITION BY company_id, home_branch_id');
    expect(sql).toContain('ORDER BY p.created_at, p.id');
    // counter seeded at max, unique incl. deleted (never reuse)
    expect(sql).toContain("SELECT company_id, home_branch_id, 'SKU', 0, MAX(sku_no)");
    expect(sql).toContain('CREATE UNIQUE INDEX IF NOT EXISTS products_company_home_branch_sku_no_key');
    expect(sql).toContain('ON products (company_id, home_branch_id, sku_no)');
    expect(sql).not.toContain('deleted_at IS NULL) WHERE');
    expect(sql).toContain('CHECK (sku_no IS NULL OR sku = sku_no::text)');
  });
});
