import { readFileSync } from 'fs';
import { join } from 'path';
import {
  actionForRoute, assertActionAccess, assertPanelAccess, canonicalRightKey,
  hasPickerOperationRight, hasRight, moduleForRight, RIGHT_MODULE,
} from '../auth/rights';
import { canOpenFavourite, favouritePage } from '../auth/favourites';
import { MODULE_PAGES } from '../modules/page-registry';
import { ReadyMadeSalesService } from './readymadesales.service';
import { AuthedUser } from '../auth/auth.types';

/**
 * Separate Stock Items (Tags) and Sales pages (owner, 17 Dec 2026).
 * Page keys + package module unchanged (ready_made_sales); rights
 * split sales.<action> / stock_items.<action>. A sales-only user
 * still picks/scans tags through the minimal picker; a stock-only
 * user cannot sell; revoking one page hides/refuses only that page;
 * Owner stays management-only on both. Migration 0070 SQL is
 * shape-asserted (no local Postgres).
 */
const root = join(__dirname, '../../../..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');

const SALES_FULL = ['sales.view', 'sales.add', 'sales.edit', 'sales.delete',
  'sales.restore', 'sales.print', 'sales.export', 'sales.return',
  'sales.post', 'sales.create', 'sales.approve_discount'];
const STOCK_FULL = ['stock_items.view', 'stock_items.add', 'stock_items.edit',
  'stock_items.delete', 'stock_items.restore', 'stock_items.print',
  'stock_items.export'];

function user(rights: string[], extra: Partial<AuthedUser> = {}): AuthedUser {
  return {
    employeeId: 'e1', companyId: 'c1', branchId: 'br1', sessionId: 's1',
    deviceId: null, isPlatform: false, roles: ['Manager'], rights,
    revokedRights: [], modules: ['ready_made_sales'], pages: [],
    totpPending: false, ...extra,
  } as AuthedUser;
}
const salesOnly = () => user(['sales.create', 'sales.post', 'sales.view']);
const stockOnly = () => user([...STOCK_FULL]);
const both = () => user([...SALES_FULL, ...STOCK_FULL]);
const owner = () => user(['*', ...SALES_FULL, ...STOCK_FULL], { roles: ['Owner'] });

describe('separate pages — canonical keys, module, registry', () => {
  it('matrix + legacy keys canonicalise to the enforcing page', () => {
    expect(canonicalRightKey('ready_made_sales.counter.view')).toBe('sales.view');
    expect(canonicalRightKey('ready_made_sales.counter.return')).toBe('sales.return');
    expect(canonicalRightKey('ready_made_sales.stock_items.add')).toBe('stock_items.add');
    expect(canonicalRightKey('ready_made_sales.stock_items.export')).toBe('stock_items.export');
    expect(canonicalRightKey('ready_made_sales.view')).toBe('sales.view');
    expect(canonicalRightKey('ready_made_sales.create')).toBe('sales.create');
    expect(canonicalRightKey('ready_made_sales.approve_discount')).toBe('sales.approve_discount');
    expect(canonicalRightKey('ready_made_sales.tag')).toBe('stock_items.add');
    expect(canonicalRightKey('ready_made_sales.stock_items.tag')).toBe('stock_items.add');
    expect(canonicalRightKey('sales.view')).toBe('sales.view');
    expect(canonicalRightKey('stock_items.view')).toBe('stock_items.view');
  });

  it('both pages ride the ONE ready_made_sales module (no widening)', () => {
    expect(RIGHT_MODULE.sales).toBe('ready_made_sales');
    expect(RIGHT_MODULE.stock_items).toBe('ready_made_sales');
    expect(moduleForRight('sales.create')).toBe('ready_made_sales');
    expect(moduleForRight('stock_items.add')).toBe('ready_made_sales');
    expect(moduleForRight('ready_made_sales.counter.view')).toBe('ready_made_sales');
    // Package ceiling: rights held but module not in package = refused.
    const noPkg = user([...SALES_FULL, ...STOCK_FULL], { modules: ['gold_cast'] });
    expect(hasRight(noPkg, 'sales.create')).toBe(false);
    expect(hasRight(noPkg, 'stock_items.add')).toBe(false);
    // Subscription guard routes both pages to the same module.
    const guard = read('apps/api/src/subscriptions/subscription.guard.ts');
    expect(guard).toContain("['/api/stock-items', 'ready_made_sales']");
    expect(guard).toContain("['/api/sales', 'ready_made_sales']");
    // Modules usable: either page's rights make the module usable.
    const modules = read('apps/api/src/modules/modules.service.ts');
    expect(modules).toContain("ready_made_sales: ['sales', 'stock_items']");
  });

  it('page keys unchanged, display names are Sales / Stock Items (Tags)', () => {
    expect(MODULE_PAGES.ready_made_sales).toEqual([
      { page_key: 'ready_made_sales.counter', display_name: 'Sales' },
      { page_key: 'ready_made_sales.stock_items', display_name: 'Stock Items (Tags)' },
    ]);
  });

  it('picker operation prefixes carry both new families', () => {
    expect(hasPickerOperationRight(salesOnly())).toBe(true);
    expect(hasPickerOperationRight(stockOnly())).toBe(true);
    expect(hasPickerOperationRight(user(['dashboard.view']))).toBe(false);
  });
});

describe('separate pages — route + print rights', () => {
  it('routes map to their own page actions', () => {
    expect(actionForRoute('GET', '/api/sales')).toBe('sales.view');
    expect(actionForRoute('POST', '/api/sales')).toBe('sales.add');
    expect(actionForRoute('PATCH', '/api/sales/x')).toBe('sales.edit');
    expect(actionForRoute('DELETE', '/api/sales/x')).toBe('sales.delete');
    expect(actionForRoute('POST', '/api/sales/x/post')).toBe('sales.post');
    expect(actionForRoute('POST', '/api/sales/x/return')).toBe('sales.return');
    expect(actionForRoute('POST', '/api/sales/x/restore')).toBe('sales.restore');
    expect(actionForRoute('GET', '/api/stock-items')).toBe('stock_items.view');
    expect(actionForRoute('POST', '/api/stock-items')).toBe('stock_items.add');
    expect(actionForRoute('PATCH', '/api/stock-items/x')).toBe('stock_items.edit');
    expect(actionForRoute('DELETE', '/api/stock-items/x')).toBe('stock_items.delete');
    expect(actionForRoute('POST', '/api/stock-items/x/restore')).toBe('stock_items.restore');
  });

  it('sale print doc needs sales.print in guard and printing service', () => {
    expect(actionForRoute('GET', '/api/print/voucher/ready_made_sale/x')).toBe('sales.print');
    expect(actionForRoute('GET', '/api/print/data/ready_made_sale/x')).toBe('sales.print');
    const printing = read('apps/api/src/printing/printing.service.ts');
    expect(printing).toContain("ready_made_sale: { right: 'sales.print'");
    expect(() => assertActionAccess(salesOnly(), 'GET', '/api/print/voucher/ready_made_sale/x')).not.toThrow();
    expect(() => assertActionAccess(stockOnly(), 'GET', '/api/print/voucher/ready_made_sale/x')).toThrow(/sales\.print/);
  });

  it('sales-only: picker + by-tag allowed, Stock Items page refused', () => {
    const u = salesOnly();
    expect(() => assertActionAccess(u, 'GET', '/api/stock-items?picker=1')).not.toThrow();
    expect(() => assertActionAccess(u, 'GET', '/api/stock-items/by-tag/TAG-1')).not.toThrow();
    expect(() => assertActionAccess(u, 'GET', '/api/stock-items')).toThrow(/stock_items\.view/);
    expect(() => assertActionAccess(u, 'GET', '/api/stock-items/x')).toThrow(/stock_items\.view/);
    expect(() => assertActionAccess(u, 'POST', '/api/stock-items')).toThrow(/stock_items\.add/);
    expect(() => assertActionAccess(u, 'GET', '/api/sales')).not.toThrow();
    expect(() => assertActionAccess(u, 'POST', '/api/sales')).not.toThrow();
    // sales.add alone (matrix tick) also opens the picker.
    expect(() => assertActionAccess(user(['sales.add']), 'GET', '/api/stock-items?picker=1')).not.toThrow();
  });

  it('stock-only: Stock Items allowed, every Sales route refused', () => {
    const u = stockOnly();
    expect(() => assertActionAccess(u, 'GET', '/api/stock-items')).not.toThrow();
    expect(() => assertActionAccess(u, 'POST', '/api/stock-items')).not.toThrow();
    expect(() => assertActionAccess(u, 'GET', '/api/sales')).toThrow(/sales\.view/);
    expect(() => assertActionAccess(u, 'POST', '/api/sales')).toThrow(/sales\.add/);
    expect(() => assertActionAccess(u, 'POST', '/api/sales/x/post')).toThrow(/sales\.post/);
    expect(() => assertActionAccess(u, 'POST', '/api/sales/x/return')).toThrow(/sales\.return/);
  });

  it('revoking one page refuses/hides only that page', () => {
    const noStock = user([...SALES_FULL, ...STOCK_FULL], { revokedRights: ['stock_items.view'] });
    expect(() => assertActionAccess(noStock, 'GET', '/api/stock-items')).toThrow(/stock_items\.view/);
    expect(() => assertActionAccess(noStock, 'GET', '/api/sales')).not.toThrow();
    expect(canOpenFavourite(noStock, '/stock-items')).toBe(false);
    expect(canOpenFavourite(noStock, '/sales')).toBe(true);
    const noSales = user([...SALES_FULL, ...STOCK_FULL], { revokedRights: ['sales.view'] });
    expect(() => assertActionAccess(noSales, 'GET', '/api/sales')).toThrow(/sales\.view/);
    expect(() => assertActionAccess(noSales, 'GET', '/api/stock-items')).not.toThrow();
    expect(canOpenFavourite(noSales, '/sales')).toBe(false);
    expect(canOpenFavourite(noSales, '/stock-items')).toBe(true);
  });

  it('favourites: both pages pinnable only with their own grant', () => {
    expect(favouritePage('/sales')).toMatchObject({ label: 'Sales', page_key: 'ready_made_sales.counter' });
    expect(favouritePage('/stock-items')).toMatchObject({ label: 'Stock Items (Tags)', page_key: 'ready_made_sales.stock_items' });
    expect(canOpenFavourite(salesOnly(), '/sales')).toBe(true);
    expect(canOpenFavourite(salesOnly(), '/stock-items')).toBe(false);
    expect(canOpenFavourite(stockOnly(), '/stock-items')).toBe(true);
    expect(canOpenFavourite(stockOnly(), '/sales')).toBe(false);
    expect(canOpenFavourite(owner(), '/sales')).toBe(false);
    expect(canOpenFavourite(owner(), '/stock-items')).toBe(false);
  });

  it('Owner management-only refused on both pages, picker included', () => {
    for (const [m, path] of [['GET', '/api/sales'], ['POST', '/api/sales'],
      ['GET', '/api/stock-items'], ['GET', '/api/stock-items?picker=1'],
      ['POST', '/api/stock-items']] as const) {
      expect(() => assertPanelAccess(owner(), m, path)).toThrow(/do not run operations/);
    }
    expect(hasRight(owner(), 'sales.create')).toBe(false);
    expect(hasRight(owner(), 'stock_items.add')).toBe(false);
  });
});

// ---- service separation over a fake DB ----
function harness() {
  const calls: { sql: string; params: any[] }[] = [];
  const item = {
    id: 'item1', company_id: 'c1', branch_id: 'br1', product_id: 'p1',
    tag_no: 'TAG-1', gross_weight: '10.000', net_weight: '9.500',
    purity: '88', labour: '500', stone_charges: '0', status: 'in_stock',
    product_name: 'Ring',
  };
  const client = {
    query: async (sql: string, params: any[] = []) => {
      const flat = sql.replace(/\s+/g, ' ');
      calls.push({ sql: flat, params });
      if (flat.includes('deleted_at IS NOT NULL') && flat.includes('ANY')) return { rows: [] };
      if (flat.includes('SELECT code FROM branches')) return { rows: [{ code: 'MB' }] };
      if (flat.includes('FROM products WHERE id')) return { rows: [{ id: 'p1' }] };
      if (flat.includes('branch_gold_rates')) return { rows: [] };
      if (flat.startsWith('INSERT INTO stock_items')) return { rows: [{ id: 'item1' }] };
      if (flat.startsWith('INSERT INTO sales_documents')) return { rows: [{ id: 'doc1' }] };
      if (flat.includes('FROM stock_items i')) return { rows: [item] };
      if (flat.includes('FROM stock_items WHERE id')) return { rows: [item] };
      if (flat.includes('FROM sales_documents d')) return { rows: [{ id: 'doc1', party_name: null }] };
      return { rows: [] };
    },
  };
  const db = { withTenant: jest.fn(async (_c: string, fn: any) => fn(client)) };
  const audit = { log: jest.fn(async () => undefined) };
  const numbering = { allocate: jest.fn(async () => ({ companyDocNo: 'TAG-1', branchSerialNo: '1' })) };
  const posting = {
    applyStockDelta: jest.fn(async () => undefined),
    applyPartyDelta: jest.fn(async () => undefined),
    applyCounterMovement: jest.fn(async () => undefined),
  };
  const svc = new ReadyMadeSalesService(db as any, audit as any, numbering as any, posting as any);
  return { svc, calls, posting };
}
const tagDto = { branchId: 'br1', productId: 'p1', grossWeight: '10', netWeight: '9.5', purity: '88', labour: '500', stoneCharges: '0' };
const saleDto = {
  branchId: 'br1', docDate: '2026-12-17', goldRate: '30000', receivedAmount: '0',
  lines: [{ stockItemId: 'item1', discount: '0' }],
};

describe('separate pages — service enforcement', () => {
  it('stock-only user can tag but cannot create/list sales', async () => {
    const { svc } = harness();
    await expect(svc.createTag(stockOnly(), { ...tagDto })).resolves.toMatchObject({ id: 'item1' });
    await expect(svc.create(stockOnly(), { ...saleDto })).rejects.toThrow(/sales\.create/);
    await expect(svc.list(stockOnly())).rejects.toThrow(/sales\.view/);
    await expect(svc.get(stockOnly(), 'doc1')).rejects.toThrow(/sales\.view/);
    await expect(svc.post(stockOnly(), 'doc1')).rejects.toThrow(/sales\.post/);
    await expect(svc.returnDocument(stockOnly(), 'doc1', { docDate: '2026-12-17' })).rejects.toThrow(/sales\.return/);
  });

  it('sales-only user sells and picks tags, but Stock Items page actions refuse', async () => {
    const { svc, calls } = harness();
    await expect(svc.create(salesOnly(), { ...saleDto })).resolves.toMatchObject({ id: 'doc1' });
    await expect(svc.list(salesOnly())).resolves.toBeDefined();
    // Picker: minimal columns, deleted never included.
    const picked = await svc.listItems(salesOnly(), undefined, 'in_stock', true, true);
    expect(picked).toHaveLength(1);
    const pickerSql = calls[calls.length - 1];
    expect(pickerSql.sql).not.toContain('i.*');
    expect(pickerSql.sql).toContain('i.tag_no');
    expect(pickerSql.params[2]).toBe(false);
    // By-tag scan: minimal columns for sales-only.
    await svc.getByTag(salesOnly(), 'TAG-1');
    expect(calls[calls.length - 1].sql).not.toContain('i.*');
    // Full page + mutations refuse without stock_items.*.
    await expect(svc.listItems(salesOnly())).rejects.toThrow(/stock_items\.view/);
    await expect(svc.getItem(salesOnly(), 'item1')).rejects.toThrow(/stock_items\.view/);
    await expect(svc.createTag(salesOnly(), { ...tagDto })).rejects.toThrow(/stock_items\.add/);
    await expect(svc.updateItem(salesOnly(), 'item1', { labour: '600' })).rejects.toThrow(/stock_items\.edit/);
    await expect(svc.deleteItem(salesOnly(), 'item1', 'wrong tag')).rejects.toThrow(/stock_items\.delete/);
    await expect(svc.restoreItem(salesOnly(), 'item1')).rejects.toThrow(/stock_items\.restore/);
  });

  it('stock view holder reads the full list/detail; edit needs stock_items.edit', async () => {
    const { svc, calls } = harness();
    await svc.listItems(stockOnly());
    expect(calls[calls.length - 1].sql).toContain('i.*');
    await expect(svc.getItem(stockOnly(), 'item1')).resolves.toMatchObject({ tag_no: 'TAG-1' });
    await expect(svc.updateItem(stockOnly(), 'item1', { labour: '600' })).resolves.toMatchObject({ id: 'item1' });
    const viewOnly = user(['stock_items.view']);
    await expect(svc.updateItem(viewOnly, 'item1', { labour: '600' })).rejects.toThrow(/stock_items\.edit/);
    await expect(svc.createTag(viewOnly, { ...tagDto })).rejects.toThrow(/stock_items\.add/);
  });

  it('sales draft edit/delete/restore need their own sales actions', async () => {
    const { svc } = harness();
    const createOnly = user(['sales.create']);
    // Legacy create implies edit (hasRight), never delete/restore.
    await expect(svc.delete(createOnly, 'doc1', 'mistake')).rejects.toThrow(/sales\.delete/);
    await expect(svc.restore(createOnly, 'doc1')).rejects.toThrow(/sales\.restore/);
    await expect(svc.delete(both(), 'doc1', 'mistake')).rejects.not.toThrow(/sales\.delete/);
  });

  it('Owner refused by the service on both pages', async () => {
    const { svc } = harness();
    await expect(svc.createTag(owner(), { ...tagDto })).rejects.toThrow(/do not run operations/);
    await expect(svc.create(owner(), { ...saleDto })).rejects.toThrow(/do not run operations/);
    await expect(svc.listItems(owner(), undefined, undefined, false, true)).rejects.toThrow(/do not run operations/);
    await expect(svc.list(owner())).rejects.toThrow(/do not run operations/);
  });

  it('service enforces no legacy ready_made_sales.* right', () => {
    const svc = read('apps/api/src/readymadesales/readymadesales.service.ts');
    expect(svc).not.toContain("'ready_made_sales.");
    for (const k of ['stock_items.add', 'stock_items.view', 'stock_items.edit',
      'stock_items.delete', 'stock_items.restore', 'sales.create', 'sales.post',
      'sales.return', 'sales.view', 'sales.edit', 'sales.delete', 'sales.restore',
      'sales.approve_discount']) {
      expect(svc).toContain(`'${k}'`);
    }
  });
});

describe('separate pages — migration 0070 + seed shape', () => {
  const sql = read('db/migrations/0070_stock_items_sales_separate.sql');

  it('translates every legacy spelling, revokes first, deletes legacy', () => {
    for (const frag of [
      "ARRAY['stock_items.add', 'stock_items.view']",
      "'sales.' || split_part(rr.right_key, '.', 3)",
      "'stock_items.' || split_part(rr.right_key, '.', 3)",
      "ARRAY['sales.create', 'stock_items.add']",
      "'ready_made_sales.return', 'ready_made_sales.post'",
      "'ready_made_sales.approve_discount'",
      '(view|add|edit|delete|restore|print|export|manage|use)',
      "DELETE FROM role_rights WHERE right_key ~ '^ready_made_sales",
      "DELETE FROM employee_rights WHERE right_key ~ '^ready_made_sales",
      "ON CONFLICT (employee_id, right_key) DO UPDATE SET effect = 'revoke'",
    ]) expect(sql).toContain(frag);
    expect(sql.indexOf("er.effect = 'revoke'")).toBeLessThan(sql.indexOf("er.effect = 'grant'"));
    // Module key untouched: no package/page grant rows are rewritten.
    expect(sql).not.toContain('plan_pages');
    expect(sql).not.toContain('company_pages');
    expect(sql).not.toContain('company_modules');
  });

  it('Manager full both sets; Cashier sales + stock view only', () => {
    for (const k of [...SALES_FULL, ...STOCK_FULL]) expect(sql).toContain(`'${k}'`);
    expect(sql).toContain("lower(r.name) = 'manager'");
    expect(sql).toContain("lower(r.name) = 'cashier'");
    expect(sql).toContain("rr.right_key <> 'stock_items.view'");
    expect(sql).toContain("'ready_made_sales.tag', 'ready_made_sales.create'");
    const seed = read('db/seeds/0003_role_templates.sql');
    expect(seed).not.toContain('ready_made_sales.');
    const managerSeg = seed.split('-- Manager')[1].split('-- Cashier')[0];
    for (const k of [...SALES_FULL, ...STOCK_FULL]) expect(managerSeg).toContain(`'${k}'`);
    const cashierSeg = seed.split('-- Cashier')[1].split('-- Technician')[0];
    expect(cashierSeg).toContain("'sales.create','sales.post','stock_items.view'");
    expect(cashierSeg).not.toContain('stock_items.add');
    expect(cashierSeg).not.toContain('sales.return');
  });

  it('Waqar individual grant: owner-authorised, exact keys only', () => {
    expect(sql).toContain('OWNER AUTHORISATION');
    expect(sql).toContain("e.full_name ILIKE '%waqar%'");
    expect(sql).toContain('e.deleted_at IS NULL');
    // Revokes removed only for sales.*/stock_items.* of Waqar rows…
    expect(sql).toContain("er.right_key ~ '^(sales|stock_items)\\.'");
    expect(sql).toContain("er.effect = 'revoke'");
    // …then full grants inserted as individual grants.
    expect(sql).toContain("SELECT e.id, k, 'grant', NULL");
    expect(sql).toContain("ON CONFLICT (employee_id, right_key) DO UPDATE SET effect = 'grant'");
  });
});
