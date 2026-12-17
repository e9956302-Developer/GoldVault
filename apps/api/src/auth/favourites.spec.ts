import { FavouritesService } from './favourites.service';
import { canOpenFavourite, favouritePage, MAX_FAVOURITES } from './favourites';

/**
 * Sidebar favourites (owner plan 15 Dec 2026): per-employee pin/unpin,
 * max 8, pin order, grant-filtered reads/pins (revoke hides), tenant +
 * account isolation on every query. In-memory fake DbService.
 */

interface Row {
  id: string; company_id: string; employee_id: string; href: string;
  sort_order: number; deleted_at: string | null; created_at: number;
}

function harness(seed: Partial<Row>[] = []) {
  let seq = 0;
  const rows: Row[] = seed.map((r) => ({
    id: `fav-${++seq}`, company_id: 'co-1', employee_id: 'emp-1',
    href: '/gold-cast', sort_order: seq, deleted_at: null, created_at: seq, ...r,
  }));
  const calls: { sql: string; params: any[] }[] = [];
  const client = {
    query: async (sql: string, params: any[] = []) => {
      const flat = sql.replace(/\s+/g, ' ');
      calls.push({ sql: flat, params });
      if (flat.includes('pg_advisory_xact_lock')) return { rows: [], rowCount: 1 };
      if (flat.startsWith('SELECT id, href, sort_order')) {
        const [companyId, employeeId] = params;
        return {
          rows: rows
            .filter((r) => r.company_id === companyId && r.employee_id === employeeId && !r.deleted_at)
            .sort((a, b) => a.sort_order - b.sort_order || a.created_at - b.created_at)
            .map((r) => ({ id: r.id, href: r.href, sort_order: r.sort_order, deleted_at: r.deleted_at })),
          rowCount: 0,
        };
      }
      if (flat.includes('SET deleted_at = NULL')) {
        const [companyId, employeeId, order, href] = params;
        const row = rows.filter((r) => r.company_id === companyId && r.employee_id === employeeId
          && r.href === href && r.deleted_at).pop();
        if (!row) return { rows: [], rowCount: 0 };
        row.deleted_at = null; row.sort_order = order;
        return { rows: [{ id: row.id }], rowCount: 1 };
      }
      if (flat.startsWith('INSERT INTO employee_favourites')) {
        const [company_id, employee_id, href, sort_order] = params;
        const row: Row = {
          id: `fav-${++seq}`, company_id, employee_id, href, sort_order,
          deleted_at: null, created_at: seq,
        };
        rows.push(row);
        return { rows: [{ id: row.id }], rowCount: 1 };
      }
      if (flat.includes("delete_reason = 'Favourite unpinned'")) {
        const [companyId, employeeId, , href] = params;
        const row = rows.find((r) => r.company_id === companyId && r.employee_id === employeeId
          && r.href === href && !r.deleted_at);
        if (!row) return { rows: [], rowCount: 0 };
        row.deleted_at = 'now';
        return { rows: [{ id: row.id }], rowCount: 1 };
      }
      if (flat.includes('SET sort_order')) {
        const [companyId, employeeId, order, href] = params;
        const row = rows.find((r) => r.company_id === companyId && r.employee_id === employeeId
          && r.href === href && !r.deleted_at);
        if (row) row.sort_order = order;
        return { rows: [], rowCount: row ? 1 : 0 };
      }
      return { rows: [], rowCount: 0 };
    },
  };
  const db = { withTenant: jest.fn(async (_c: string, fn: any) => fn(client)) };
  const audit = { log: jest.fn(async () => undefined) };
  const svc = new FavouritesService(db as any, audit as any);
  return { svc, rows, calls, audit, db };
}

const manager: any = {
  employeeId: 'emp-1', companyId: 'co-1', branchId: 'br-1', sessionId: 'ses-1',
  deviceId: null, isPlatform: false, roles: ['Manager'],
  rights: ['dashboard.view', 'gold_cast.create', 'gold_cash.receive.create','gold_cash.payment.create', 'parties.view',
    'expenses.create', 'sales.view', 'sales.create', 'stock_items.view', 'products.view',
    'products.categories.view', 'counters.view', 'opening_balances.view', 'opening_stock.view', 'company_admin.manage'],
  revokedRights: [], modules: [], pages: [], totpPending: false,
};

describe('favouritePage registry', () => {
  it('resolves href and page_key alias, refuses unknown', () => {
    expect(favouritePage('/gold-cast')?.label).toBe('Gold Cast');
    expect(favouritePage('gold_cast')?.href).toBe('/gold-cast');
    expect(favouritePage('/nope')).toBeNull();
    expect(favouritePage('')).toBeNull();
  });
});

describe('canOpenFavourite grant filtering', () => {
  it('dashboard needs dashboard.view; revoke wins over Owner *', () => {
    expect(canOpenFavourite(manager, '/company')).toBe(true);
    expect(canOpenFavourite({ ...manager, rights: [] }, '/company')).toBe(false);
    const owner: any = { ...manager, roles: ['Owner'], rights: ['*'], revokedRights: ['dashboard.view'] };
    expect(canOpenFavourite(owner, '/company')).toBe(false);
  });

  it('owner is management-only; employee needs family right + module', () => {
    const owner: any = { ...manager, roles: ['Owner'], rights: ['*'], revokedRights: [] };
    expect(canOpenFavourite(owner, '/gold-cast')).toBe(false);
    expect(canOpenFavourite(owner, '/company/staff')).toBe(true);
    expect(canOpenFavourite(owner, '/hr')).toBe(true);
    expect(canOpenFavourite(manager, '/gold-cast')).toBe(true);
    expect(canOpenFavourite({ ...manager, modules: ['gold_cash'] }, '/gold-cast')).toBe(false);
    expect(canOpenFavourite({ ...manager, rights: ['dashboard.view'] }, '/gold-cast')).toBe(false);
  });

  it('products and categories are separate grants', () => {
    const catOnly = { ...manager, rights: ['products.categories.view'] };
    expect(canOpenFavourite(catOnly, '/products/categories')).toBe(true);
    expect(canOpenFavourite(catOnly, '/products')).toBe(false);
    const prodOnly = { ...manager, rights: ['products.view'] };
    expect(canOpenFavourite(prodOnly, '/products')).toBe(true);
    expect(canOpenFavourite(prodOnly, '/products/categories')).toBe(false);
  });

  it('report pages need package page grant; admin pages platform only', () => {
    const rep = { ...manager, rights: ['reports.stock_report.view'], pages: ['reports.stock_report'], modules: ['reports'] };
    expect(canOpenFavourite(rep, '/reports/stock')).toBe(true);
    expect(canOpenFavourite({ ...rep, pages: ['reports.registers'] }, '/reports/stock')).toBe(false);
    expect(canOpenFavourite(manager, '/admin/companies')).toBe(false);
    const admin: any = { ...manager, isPlatform: true, roles: ['SaaS Admin'], rights: ['*'] };
    expect(canOpenFavourite(admin, '/admin/companies')).toBe(true);
    expect(canOpenFavourite(admin, '/gold-cast')).toBe(false);
  });
});

describe('pin / list / unpin', () => {
  it('pins in pin order, idempotent re-pin keeps order, audit-light', async () => {
    const { svc, audit } = harness();
    await svc.pin(manager, '/gold-cast');
    await svc.pin(manager, '/parties');
    const again = await svc.pin(manager, '/gold-cast');
    expect(again.favourites.map((f) => f.href)).toEqual(['/gold-cast', '/parties']);
    expect(again.count).toBe(2);
    expect(again.max).toBe(MAX_FAVOURITES);
    expect(again.favourites[0]).toMatchObject({ label: 'Gold Cast', page_key: 'gold_cast' });
    expect(audit.log).toHaveBeenCalledTimes(2); // no entry for idempotent re-pin
  });

  it('refuses unknown and ungranted pages', async () => {
    const { svc } = harness();
    await expect(svc.pin(manager, '/nope')).rejects.toThrow('Unknown page');
    await expect(svc.pin(manager, '/workshop')).rejects.toThrow('do not have access');
  });

  it('max 8 visible favourites', async () => {
    const hrefs = ['/company', '/gold-cast', '/gold-cash', '/parties', '/expenses',
      '/products', '/products/categories', '/counters'];
    const { svc } = harness(hrefs.map((href, i) => ({ href, sort_order: i + 1 })));
    await expect(svc.pin(manager, '/opening-balances')).rejects.toThrow('already have 8 favourites');
  });

  it('revoked grant hides favourite on read and frees the slot', async () => {
    const { svc, rows } = harness([{ href: '/gold-cast', sort_order: 1 }]);
    const revoked = { ...manager, rights: manager.rights.filter((r: string) => !r.startsWith('gold_cast')) };
    const list = await svc.list(revoked);
    expect(list.favourites).toEqual([]);
    expect(rows[0].deleted_at).toBeNull(); // row kept, re-grant restores it
    expect((await svc.list(manager)).favourites.map((f) => f.href)).toEqual(['/gold-cast']);
  });

  it('unpin soft-deletes, re-pin restores at end of order', async () => {
    const { svc, rows } = harness();
    await svc.pin(manager, '/gold-cast');
    await svc.pin(manager, '/parties');
    const after = await svc.unpin(manager, '/gold-cast');
    expect(after.favourites.map((f) => f.href)).toEqual(['/parties']);
    expect(rows.find((r) => r.href === '/gold-cast')?.deleted_at).toBeTruthy();
    const repinned = await svc.pin(manager, '/gold-cast');
    expect(repinned.favourites.map((f) => f.href)).toEqual(['/parties', '/gold-cast']);
    expect(rows.filter((r) => r.href === '/gold-cast')).toHaveLength(1); // restored, not duplicated
    const noop = await svc.unpin(manager, '/expenses'); // not pinned: idempotent
    expect(noop.count).toBe(2);
  });

  it('reorder must list exactly the visible set', async () => {
    const { svc } = harness();
    await svc.pin(manager, '/gold-cast');
    await svc.pin(manager, '/parties');
    const out = await svc.reorder(manager, ['/parties', '/gold-cast']);
    expect(out.favourites.map((f) => f.href)).toEqual(['/parties', '/gold-cast']);
    await expect(svc.reorder(manager, ['/parties'])).rejects.toThrow('exactly your current favourites');
    await expect(svc.reorder(manager, ['/parties', '/parties'])).rejects.toThrow('Duplicate');
  });
});

describe('tenant + account isolation', () => {
  it('never reads or changes another employee/company favourites', async () => {
    const { svc, rows, calls } = harness([
      { href: '/gold-cast', sort_order: 1 }, // own
      { href: '/parties', sort_order: 1, employee_id: 'emp-2' }, // same company, other person
      { href: '/expenses', sort_order: 1, company_id: 'co-2' }, // other tenant, same employee id
    ]);
    const list = await svc.list(manager);
    expect(list.favourites.map((f) => f.href)).toEqual(['/gold-cast']);
    await svc.unpin(manager, '/parties');
    await svc.unpin(manager, '/expenses');
    // Other rows untouched.
    expect(rows[1].deleted_at).toBeNull();
    expect(rows[2].deleted_at).toBeNull();
    // Every favourites query is company+employee scoped from the session.
    for (const c of calls.filter((x) => x.sql.includes('employee_favourites'))) {
      expect(c.sql).toContain('company_id');
      expect(c.sql).toContain('employee_id');
      expect(c.params).toContain('co-1');
      expect(c.params).toContain('emp-1');
    }
  });
});
