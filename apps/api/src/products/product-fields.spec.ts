import { readFileSync } from 'fs';
import { join } from 'path';
import { ProductsService } from './products.service';

/**
 * Product field rules (owner, 16 Dec 2026): impurity factor, div
 * factor (default 96), multiplication factor and labour per gram are
 * integers; jeweller labour removed (ignored if sent, never stored
 * or returned). SQL compile/test-verified only (no local Postgres).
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
const createDb = () => fakeDb((sql) => {
  if (sql.includes('FROM branches')) return [{ id: 'br-1' }];
  if (sql.includes('INSERT INTO doc_counters')) return [{ last_no: 1 }];
  if (sql.startsWith('INSERT INTO products')) return [{ id: 'p1' }];
  return [];
});

describe('product integer factors + div default 96', () => {
  it('create defaults div factor to 96 and ignores jeweller labour', async () => {
    const db = createDb();
    await svc(db).create(user, { name: 'Ring', impurity: '4', mul_factor: '4', per_gram_lab: '250', labour_jeweller: '999' });
    const insert = db.calls.find((c) => c.sql.startsWith('INSERT INTO products'))!;
    expect(insert.sql).not.toContain('labour_jeweller');
    // company, name, sku, sku_no, branch, waste, impurity, div, mul, labour/g
    expect(insert.params.slice(5, 10)).toEqual(['0', '4', '96', '4', '250']);
    expect(insert.params).not.toContain('999');
  });

  it('changed div factor is saved as the new integer; blank edit resets to 96', async () => {
    const db = createDb();
    await svc(db).create(user, { name: 'Ring', div_factor: '88' });
    const insert = db.calls.find((c) => c.sql.startsWith('INSERT INTO products'))!;
    expect(insert.params[7]).toBe('88');

    const editDb = fakeDb((sql) => (sql.startsWith('SELECT * FROM products') ? [{ id: 'p1', div_factor: '88' }] : []));
    const out = await svc(editDb).update(user, 'p1', { div_factor: '' as any, labour_jeweller: '5' });
    expect(out.changed).toEqual(['div_factor']);
    const update = editDb.calls.find((c) => c.sql.startsWith('UPDATE products SET'))!;
    expect(update.params).toContain('96');
    expect(update.sql).not.toContain('labour_jeweller');
  });

  it('blank waste/optional numerics save 0, div 96; .500 waste saves 0.500', async () => {
    const db = createDb();
    await svc(db).create(user, { name: 'Ring', waste: '', impurity: ' ', mul_factor: null, per_gram_lab: undefined, div_factor: '' });
    let insert = db.calls.find((c) => c.sql.startsWith('INSERT INTO products'))!;
    expect(insert.params.slice(5, 10)).toEqual(['0', '0', '96', '0', '0']);

    const db2 = createDb();
    await svc(db2).create(user, { name: 'Ring', waste: '.500' });
    insert = db2.calls.find((c) => c.sql.startsWith('INSERT INTO products'))!;
    expect(insert.params[5]).toBe('0.500');

    const editDb = fakeDb((sql) => (sql.startsWith('SELECT * FROM products') ? [{ id: 'p1', waste: '1.250' }] : []));
    await svc(editDb).update(user, 'p1', { waste: '' as any });
    const update = editDb.calls.find((c) => c.sql.startsWith('UPDATE products SET'))!;
    expect(update.params).toContain('0');
  });

  it('decimal impurity/div/multiplication/labour-per-gram refused by name', async () => {
    await expect(svc(createDb()).create(user, { name: 'Ring', impurity: '4.5' }))
      .rejects.toThrow('Impurity factor must be a whole number');
    await expect(svc(createDb()).create(user, { name: 'Ring', div_factor: '96.5' }))
      .rejects.toThrow('Div factor must be a whole number');
    await expect(svc(createDb()).create(user, { name: 'Ring', mul_factor: '1.5' }))
      .rejects.toThrow('Multiplication factor must be a whole number');
    await expect(svc(createDb()).create(user, { name: 'Ring', per_gram_lab: '10.50' }))
      .rejects.toThrow('Labour per gram must be a whole number (no paisa)');
    await expect(svc(createDb()).create(user, { name: 'Ring', div_factor: '0' }))
      .rejects.toThrow('Div factor must be greater than 0');
    // True impurity out of 96 (owner, 16 Dec 2026): above 96 refused.
    await expect(svc(createDb()).create(user, { name: 'Ring', impurity: '97' }))
      .rejects.toThrow('Impurity factor cannot be more than 96');
  });

  it('list and picker no longer return jeweller labour', async () => {
    const db = fakeDb(() => []);
    await svc(db).list(user);
    await svc(db).list(user, '', 100, 0, '', false, true);
    for (const c of db.calls) expect(c.sql).not.toContain('labour_jeweller');
  });

  it('migration 0057 rounds to integer, div blank/zero -> 96, default 96', () => {
    const sql = readFileSync(join(__dirname, '../../../../db/migrations/0057_product_integer_factors.sql'), 'utf8');
    for (const col of ['impurity', 'div_factor', 'mul_factor', 'per_gram_lab', 'purity_factor']) {
      expect(sql).toContain(col);
    }
    expect(sql).toContain('round(%I, 0)');
    expect(sql).toContain('TYPE numeric(%s,0)');
    expect(sql).toContain('UPDATE products SET div_factor = 96 WHERE div_factor IS NULL OR div_factor = 0');
    expect(sql).toContain('ALTER TABLE products ALTER COLUMN div_factor SET DEFAULT 96');
    expect(sql).toContain('numeric_rule_migration_log');
  });
});
