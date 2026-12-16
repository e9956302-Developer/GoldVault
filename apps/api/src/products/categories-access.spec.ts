import { ProductsService, STANDARD_CATEGORIES } from './products.service';
import { actionForRoute, assertActionAccess, hasRight } from '../auth/rights';
import { AuthedUser } from '../auth/auth.types';

// Product Categories as a separate page/grant (owner, 15 Dec 2026):
// writes need products.categories.<action>; products rights alone no
// longer manage categories (migration 0045 seeds existing holders);
// the picker list stays readable with products access; delete is
// guarded by the live product count.
function user(rights: string[], extra: Partial<AuthedUser> = {}): AuthedUser {
  return {
    employeeId: 'e1', companyId: 'c1', branchId: null, sessionId: 's1', deviceId: null,
    isPlatform: false, roles: ['Manager'], rights, modules: [], pages: [], totpPending: false,
    ...extra,
  };
}
function fakeDb(handler: (sql: string) => any[] = () => []) {
  const calls: string[] = [];
  const run = async (sql: string) => {
    const flat = sql.replace(/\s+/g, ' ');
    calls.push(flat);
    const rows = handler(flat);
    return { rows, rowCount: rows.length };
  };
  return { calls, withTenant: jest.fn(async (_c: string, fn: any) => fn({ query: run })) };
}
const svc = (db: any) => new ProductsService(db as any, { log: jest.fn(), logDiff: jest.fn() } as any);

describe('product categories separate grant', () => {
  it('route actions map to products.categories.*', () => {
    expect(actionForRoute('POST', '/api/product-categories')).toBe('products.categories.add');
    expect(actionForRoute('PATCH', '/api/product-categories/abc')).toBe('products.categories.edit');
    expect(actionForRoute('DELETE', '/api/product-categories/abc')).toBe('products.categories.delete');
    expect(actionForRoute('POST', '/api/product-categories/abc/restore')).toBe('products.categories.restore');
    expect(actionForRoute('GET', '/api/product-categories')).toBe('products.categories.view');
  });

  it('products.manage alone no longer manages categories; categories.manage does', async () => {
    const productsOnly = user(['products.manage']);
    expect(hasRight(productsOnly, 'products.categories.add')).toBe(false);
    expect(() => assertActionAccess(productsOnly, 'POST', '/api/product-categories')).toThrow(/products\.categories\.add/);
    await expect(svc(fakeDb()).createCategory(productsOnly, 'Ring')).rejects.toThrow(/products\.categories\.add/);
    await expect(svc(fakeDb()).deleteCategory(productsOnly, 'c1', 'reason')).rejects.toThrow(/products\.categories\.delete/);

    const catManager = user(['products.categories.manage']);
    expect(hasRight(catManager, 'products.categories.add')).toBe(true);
    expect(hasRight(catManager, 'products.categories.delete')).toBe(true);
    expect(hasRight(catManager, 'products.categories.restore')).toBe(true);
    // ...and does not leak into the Products page grant.
    expect(hasRight(catManager, 'products.view')).toBe(false);
    expect(hasRight(catManager, 'products.add')).toBe(false);
  });

  it('action ticks are separate: add without delete, revoke wins', async () => {
    const adder = user(['products.categories.add', 'products.categories.view']);
    const db = fakeDb((sql) => (sql.includes('INSERT INTO product_categories') ? [{ id: 'c1' }] : []));
    // No code sent: server assigns the suggested 2-letters+digit code.
    await expect(svc(db).createCategory(adder, 'Ring')).resolves.toEqual({ id: 'c1', name: 'Ring', code: 'RG1' });
    await expect(svc(fakeDb()).deleteCategory(adder, 'c1', 'reason')).rejects.toThrow(/products\.categories\.delete/);
    const revoked = user(['products.categories.manage'], { revokedRights: ['products.categories.delete'] });
    expect(hasRight(revoked, 'products.categories.delete')).toBe(false);
    expect(hasRight(revoked, 'products.categories.add')).toBe(true);
  });

  it('picker read works with products access; deleted view needs categories grant', async () => {
    const picker = user(['products.create']);
    expect(() => assertActionAccess(picker, 'GET', '/api/product-categories')).not.toThrow();
    await expect(svc(fakeDb()).listCategories(picker)).resolves.toEqual([]);
    await expect(svc(fakeDb()).listCategories(picker, true)).rejects.toThrow(/products\.categories\.view/);
    const catViewer = user(['products.categories.view']);
    await expect(svc(fakeDb()).listCategories(catViewer, true)).resolves.toEqual([]);
    await expect(svc(fakeDb()).listCategories(user([]))).rejects.toThrow(/products\.categories\.view/);
  });

  it('delete guard: category with live products refused with count', async () => {
    const db = fakeDb((sql) => {
      if (sql.includes('SELECT name FROM product_categories')) return [{ name: 'Ring' }];
      if (sql.includes('COUNT(*)')) return [{ n: 3 }];
      return [];
    });
    await expect(svc(db).deleteCategory(user(['products.categories.manage']), 'c1', 'cleanup'))
      .rejects.toThrow(/"Ring" has 3 product\(s\)\. Move them/);
    expect(db.calls.some((c) => c.startsWith('UPDATE product_categories SET deleted_at'))).toBe(false);
  });

  it('delete succeeds when empty; Owner operations refused, viewing stands', async () => {
    const db = fakeDb((sql) => {
      if (sql.includes('SELECT name FROM product_categories')) return [{ name: 'Ring' }];
      if (sql.includes('COUNT(*)')) return [{ n: 0 }];
      if (sql.startsWith('UPDATE product_categories')) return [{ id: 'c1' }];
      return [];
    });
    await expect(svc(db).deleteCategory(user(['products.categories.delete']), 'c1', 'cleanup'))
      .resolves.toEqual({ ok: true });
    const owner = user(['*'], { roles: ['Owner'] });
    await expect(svc(fakeDb()).createCategory(owner, 'Ring')).rejects.toThrow(/do not run operations/);
    await expect(svc(fakeDb()).listCategories(owner)).resolves.toEqual([]);
  });
});

describe('add standard categories idempotent per branch', () => {
  // Stateful fake: rows keyed by lower(name); advisory lock recorded.
  function statefulDb(seed: { name: string; code?: string; deleted?: boolean }[] = []) {
    const rows = seed.map((r, i) => ({ id: `id-${i}`, code: null as string | null, deleted: false, ...r }));
    const calls: string[] = [];
    const run = async (sql: string, params: any[] = []) => {
      const flat = sql.replace(/\s+/g, ' ');
      calls.push(flat);
      if (flat.includes('FROM branches')) return { rows: [{ id: params[0] }], rowCount: 1 };
      if (flat.includes('employee_branches')) return { rows: [{ '?column?': 1 }], rowCount: 1 };
      if (flat.includes('pg_advisory_xact_lock')) return { rows: [{}], rowCount: 1 };
      const match = (r: any) => r.name.toLowerCase() === String(params[1]).toLowerCase()
        || (r.code && r.code.toLowerCase() === String(params[2]).toLowerCase());
      if (flat.includes('deleted_at IS NULL') && flat.startsWith('SELECT id')) {
        const found = rows.filter((r) => !r.deleted && match(r));
        return { rows: found, rowCount: found.length };
      }
      if (flat.includes('deleted_at IS NOT NULL') && flat.startsWith('SELECT id FROM product_categories')) {
        const found = rows.filter((r) => r.deleted && match(r));
        return { rows: found, rowCount: found.length };
      }
      if (flat.startsWith('UPDATE product_categories')) {
        const row = rows.find((r) => r.id === params[0]);
        if (row) { row.deleted = false; row.code = row.code || params[2]; }
        return { rows: row ? [row] : [], rowCount: row ? 1 : 0 };
      }
      if (flat.startsWith('INSERT INTO product_categories')) {
        if (rows.some((r) => !r.deleted && r.name === params[1])) return { rows: [], rowCount: 0 };
        const row = { id: `id-${rows.length}`, name: params[1], code: params[2], deleted: false };
        rows.push(row);
        return { rows: [row], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    };
    return { rows, calls, withTenant: jest.fn(async (_c: string, fn: any) => fn({ query: run })) };
  }
  const manager = user(['products.categories.add', 'company_admin.manage'], { branchId: 'b1' });

  it('double-click: first creates all, second creates none and reports existed', async () => {
    const db = statefulDb();
    const first: any = await svc(db).seedStandardCategories(manager, 'b1');
    expect(first.created).toBe(STANDARD_CATEGORIES.length);
    expect(first.alreadyExisted).toBe(0);
    const second: any = await svc(db).seedStandardCategories(manager, 'b1');
    expect(second.created).toBe(0);
    expect(second.restored).toBe(0);
    expect(second.alreadyExisted).toBe(STANDARD_CATEGORIES.length);
    expect(second.added).toBe(0);
    expect(db.rows).toHaveLength(STANDARD_CATEGORIES.length); // no duplicates
    expect(db.calls.filter((c) => c.includes('pg_advisory_xact_lock'))).toHaveLength(2);
  });

  it('skips existing by name or code, creates only missing, restores soft-deleted', async () => {
    const db = statefulDb([
      { name: 'Ring', code: 'RING' },
      { name: 'Custom Chain', code: 'CH1' }, // code match skips Chain
      { name: 'Bangle', code: 'BANGLE', deleted: true },
    ]);
    const res: any = await svc(db).seedStandardCategories(manager, 'b1');
    expect(res.existingNames).toEqual(expect.arrayContaining(['Ring', 'Chain']));
    expect(res.restoredNames).toEqual(['Bangle']);
    expect(res.created).toBe(STANDARD_CATEGORIES.length - 3);
    expect(db.rows.filter((r) => r.name === 'Bangle')).toHaveLength(1); // restored, not duplicated
    expect(db.rows.find((r) => r.name === 'Bangle')!.deleted).toBe(false);
    const again: any = await svc(db).seedStandardCategories(manager, 'b2');
    expect(again.created).toBe(0);
    expect(again.alreadyExisted).toBe(STANDARD_CATEGORIES.length);
  });

  it('unassigned branch refused for plain employee; products-only holder cannot seed', async () => {
    const db = statefulDb();
    // employee_branches lookup returns a row in this fake, so use a
    // db whose assignment check finds nothing:
    const noAssign = {
      withTenant: jest.fn(async (_c: string, fn: any) => fn({
        query: async (sql: string) => ({ rows: sql.includes('FROM branches') ? [{ id: 'b9' }] : [], rowCount: 0 }),
      })),
    };
    await expect(svc(noAssign).seedStandardCategories(
      user(['products.categories.add'], { branchId: 'b1' }), 'b9',
    )).rejects.toThrow(/not assigned/);
    await expect(svc(db).seedStandardCategories(user(['products.manage']), 'b1'))
      .rejects.toThrow(/products\.categories\.add/);
  });
});
