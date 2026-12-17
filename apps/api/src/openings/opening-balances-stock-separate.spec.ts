import { readFileSync } from 'fs';
import { join } from 'path';
import {
  actionForRoute, assertActionAccess, assertPanelAccess, canonicalRightKey,
  computeEffectiveRights, expandCanonicalRightKeys, expandPermissionStatus,
  hasPickerOperationRight, hasRight, isManagementRight, moduleForRight,
  RIGHT_MODULE,
} from '../auth/rights';
import { canOpenFavourite, favouritePage } from '../auth/favourites';
import { MODULE_PAGES } from '../modules/page-registry';
import { OpeningsService } from './openings.service';
import { AuthedUser } from '../auth/auth.types';

/**
 * Separate Opening Balances (OB) and Opening Stock (OS) pages
 * (owner, 17 Dec 2026). Web routes /opening-balances and
 * /opening-stock; rights opening_balances.<action> /
 * opening_stock.<action>. Both stay foundation pages — no package
 * module, no registry row, no widening. Legacy openings.* expands
 * to both pages (migration 0072 + rights.ts); revoking one page
 * hides/refuses only that page; Owner stays management-only
 * (reports view as before, no OB/OS posting). Migration 0072 SQL
 * is shape-asserted (no local Postgres).
 */
const root = join(__dirname, '../../../..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');

const ACTIONS = ['view', 'add', 'edit', 'delete', 'restore', 'print', 'export', 'post'];
const OB_FULL = ACTIONS.map((a) => `opening_balances.${a}`);
const OS_FULL = ACTIONS.map((a) => `opening_stock.${a}`);

function user(rights: string[], extra: Partial<AuthedUser> = {}): AuthedUser {
  return {
    employeeId: 'e1', companyId: 'c1', branchId: 'br1', sessionId: 's1',
    deviceId: null, isPlatform: false, roles: ['Manager'], rights,
    revokedRights: [], modules: [], pages: [], totpPending: false, ...extra,
  } as AuthedUser;
}
const obOnly = () => user([...OB_FULL]);
const osOnly = () => user([...OS_FULL]);
const both = () => user([...OB_FULL, ...OS_FULL]);
const owner = () => user(['*', ...OB_FULL, ...OS_FULL], { roles: ['Owner'] });

describe('separate OB/OS — canonical keys, foundation, registry', () => {
  it('nested + doc-type spellings canonicalise to their own page', () => {
    expect(canonicalRightKey('openings.balance.view')).toBe('opening_balances.view');
    expect(canonicalRightKey('openings.balance.post')).toBe('opening_balances.post');
    expect(canonicalRightKey('openings.stock.add')).toBe('opening_stock.add');
    expect(canonicalRightKey('opening_balance.print')).toBe('opening_balances.print');
    expect(canonicalRightKey('opening_balances.view')).toBe('opening_balances.view');
    expect(canonicalRightKey('opening_stock.view')).toBe('opening_stock.view');
  });

  it('combined legacy openings.<action> expands to BOTH pages', () => {
    expect(expandCanonicalRightKeys('openings.view'))
      .toEqual(['opening_balances.view', 'opening_stock.view']);
    expect(expandCanonicalRightKeys('openings.manage'))
      .toEqual(['opening_balances.manage', 'opening_stock.manage']);
    expect(expandCanonicalRightKeys('openings.post'))
      .toEqual(['opening_balances.post', 'opening_stock.post']);
    expect(expandCanonicalRightKeys('openings'))
      .toEqual(['opening_balances.view', 'opening_stock.view']);
    expect(expandCanonicalRightKeys('openings.balance.view')).toEqual(['opening_balances.view']);
    expect(expandCanonicalRightKeys('opening_stock.add')).toEqual(['opening_stock.add']);
    expect(expandCanonicalRightKeys('gold_cast.create')).toEqual(['gold_cast.create']);
  });

  it('foundation: no package module, no registry row, operation rights', () => {
    expect(RIGHT_MODULE.opening_balances).toBeUndefined();
    expect(RIGHT_MODULE.opening_stock).toBeUndefined();
    expect(moduleForRight('opening_balances.post')).toBeNull();
    expect(moduleForRight('opening_stock.post')).toBeNull();
    expect(moduleForRight('openings.post')).toBeNull();
    const pageKeys = Object.values(MODULE_PAGES).flatMap((ps) => ps.map((p) => p.page_key));
    expect(pageKeys.some((k) => k.startsWith('opening'))).toBe(false);
    // Package cut cannot refuse them, whatever the package holds.
    const noPkg = user([...OB_FULL, ...OS_FULL], { modules: ['gold_cast'] });
    expect(hasRight(noPkg, 'opening_balances.post')).toBe(true);
    expect(hasRight(noPkg, 'opening_stock.post')).toBe(true);
    for (const k of [...OB_FULL, ...OS_FULL]) expect(isManagementRight(k)).toBe(false);
    expect(hasPickerOperationRight(obOnly())).toBe(true);
    expect(hasPickerOperationRight(osOnly())).toBe(true);
  });

  it('legacy rows preserved in effective rights; legacy revoke hits both', () => {
    const legacy = computeEffectiveRights(['openings.view', 'openings.manage', 'openings.post'], []);
    for (const k of ['opening_balances.view', 'opening_stock.view',
      'opening_balances.manage', 'opening_stock.manage',
      'opening_balances.post', 'opening_stock.post']) {
      expect(legacy.rights).toContain(k);
    }
    expect(legacy.rights.some((k) => k.startsWith('openings.'))).toBe(false);
    const revoked = computeEffectiveRights(
      ['openings.manage'],
      [{ right_key: 'openings.view', effect: 'revoke' }]);
    expect(revoked.revokedRights).toEqual(
      expect.arrayContaining(['opening_balances.view', 'opening_stock.view']));
    const u = user(revoked.rights, { revokedRights: revoked.revokedRights });
    expect(hasRight(u, 'opening_balances.view')).toBe(false);
    expect(hasRight(u, 'opening_stock.view')).toBe(false);
    // New-key revoke of one page leaves the other standing.
    const one = computeEffectiveRights([...OB_FULL, ...OS_FULL],
      [{ right_key: 'opening_stock.view', effect: 'revoke' }]);
    const u2 = user(one.rights, { revokedRights: one.revokedRights });
    expect(hasRight(u2, 'opening_balances.view')).toBe(true);
    expect(hasRight(u2, 'opening_stock.view')).toBe(false);
  });

  it('permission status/counts truthful across the split', () => {
    const st = expandPermissionStatus(
      [{ right_key: 'openings.manage', role_name: 'Manager' }],
      [{ right_key: 'opening_stock.delete', effect: 'revoke' }]);
    const keys = st.permissions.map((p) => p.right_key);
    expect(keys.some((k) => k.startsWith('openings.'))).toBe(false);
    expect(st.expanded_effective_rights).toContain('opening_balances.delete');
    expect(st.expanded_effective_rights).not.toContain('opening_stock.delete');
    expect(st.counts.pages_with_access).toBe(2);
    expect(st.counts.allowed).toBe(st.expanded_effective_rights.length);
    expect(st.counts.revoked_individually).toBe(1);
    // Legacy individual grant counts as the two keys it becomes.
    const g = expandPermissionStatus([], [{ right_key: 'openings.post', effect: 'grant' }]);
    expect(g.counts.granted_individually).toBe(2);
    expect(g.expanded_effective_rights).toEqual(
      expect.arrayContaining(['opening_balances.post', 'opening_stock.post']));
  });
});

describe('separate OB/OS — route + print rights', () => {
  it('openings API family maps by document type; web spellings too', () => {
    expect(actionForRoute('GET', '/api/openings/balance')).toBe('opening_balances.view');
    expect(actionForRoute('POST', '/api/openings/balance')).toBe('opening_balances.add');
    expect(actionForRoute('PATCH', '/api/openings/balance/x')).toBe('opening_balances.edit');
    expect(actionForRoute('DELETE', '/api/openings/balance/x')).toBe('opening_balances.delete');
    expect(actionForRoute('POST', '/api/openings/balance/x/post')).toBe('opening_balances.post');
    expect(actionForRoute('POST', '/api/openings/balance/x/restore')).toBe('opening_balances.restore');
    expect(actionForRoute('GET', '/api/openings/stock')).toBe('opening_stock.view');
    expect(actionForRoute('POST', '/api/openings/stock')).toBe('opening_stock.add');
    expect(actionForRoute('PATCH', '/api/openings/stock/x')).toBe('opening_stock.edit');
    expect(actionForRoute('DELETE', '/api/openings/stock/x')).toBe('opening_stock.delete');
    expect(actionForRoute('POST', '/api/openings/stock/x/post')).toBe('opening_stock.post');
    expect(actionForRoute('POST', '/api/openings/stock/x/restore')).toBe('opening_stock.restore');
    expect(actionForRoute('GET', '/api/opening-balances')).toBe('opening_balances.view');
    expect(actionForRoute('GET', '/api/opening-stock')).toBe('opening_stock.view');
  });

  it('print doc types need their own page print right', () => {
    expect(actionForRoute('GET', '/api/print/voucher/opening_balance/x')).toBe('opening_balances.print');
    expect(actionForRoute('GET', '/api/print/data/opening_stock/x')).toBe('opening_stock.print');
    expect(() => assertActionAccess(obOnly(), 'GET', '/api/print/voucher/opening_balance/x')).not.toThrow();
    expect(() => assertActionAccess(obOnly(), 'GET', '/api/print/voucher/opening_stock/x')).toThrow(/opening_stock\.print/);
  });

  it('OB-only refused every OS route and vice versa', () => {
    for (const [m, path] of [['GET', '/api/openings/stock'], ['POST', '/api/openings/stock'],
      ['PATCH', '/api/openings/stock/x'], ['DELETE', '/api/openings/stock/x'],
      ['POST', '/api/openings/stock/x/post'], ['POST', '/api/openings/stock/x/restore']] as const) {
      expect(() => assertActionAccess(obOnly(), m, path)).toThrow(/opening_stock\./);
      expect(() => assertActionAccess(osOnly(), m, path)).not.toThrow();
    }
    for (const [m, path] of [['GET', '/api/openings/balance'], ['POST', '/api/openings/balance'],
      ['POST', '/api/openings/balance/x/post']] as const) {
      expect(() => assertActionAccess(osOnly(), m, path)).toThrow(/opening_balances\./);
      expect(() => assertActionAccess(obOnly(), m, path)).not.toThrow();
    }
  });

  it('revoking one page refuses/hides only that page', () => {
    const noOs = user([...OB_FULL, ...OS_FULL], { revokedRights: ['opening_stock.view'] });
    expect(() => assertActionAccess(noOs, 'GET', '/api/openings/stock')).toThrow(/opening_stock\.view/);
    expect(() => assertActionAccess(noOs, 'GET', '/api/openings/balance')).not.toThrow();
    expect(canOpenFavourite(noOs, '/opening-stock')).toBe(false);
    expect(canOpenFavourite(noOs, '/opening-balances')).toBe(true);
    const noOb = user([...OB_FULL, ...OS_FULL], { revokedRights: ['opening_balances.view'] });
    expect(() => assertActionAccess(noOb, 'GET', '/api/openings/balance')).toThrow(/opening_balances\.view/);
    expect(() => assertActionAccess(noOb, 'GET', '/api/openings/stock')).not.toThrow();
    expect(canOpenFavourite(noOb, '/opening-balances')).toBe(false);
    expect(canOpenFavourite(noOb, '/opening-stock')).toBe(true);
  });

  it('favourites: both pages pinnable only with their own grant; legacy pin resolves', () => {
    expect(favouritePage('/opening-balances')).toMatchObject({ label: 'Opening Balances (OB)' });
    expect(favouritePage('/opening-stock')).toMatchObject({ label: 'Opening Stock (OS)' });
    expect(favouritePage('/openings')?.href).toBe('/opening-balances');
    expect(canOpenFavourite(obOnly(), '/opening-balances')).toBe(true);
    expect(canOpenFavourite(obOnly(), '/opening-stock')).toBe(false);
    expect(canOpenFavourite(osOnly(), '/opening-stock')).toBe(true);
    expect(canOpenFavourite(osOnly(), '/opening-balances')).toBe(false);
    expect(canOpenFavourite(both(), '/opening-balances')).toBe(true);
    expect(canOpenFavourite(both(), '/opening-stock')).toBe(true);
    expect(canOpenFavourite(owner(), '/opening-balances')).toBe(false);
    expect(canOpenFavourite(owner(), '/opening-stock')).toBe(false);
  });

  it('Owner management-only: OB/OS refused, reports view stands, no posting', () => {
    for (const [m, path] of [['GET', '/api/openings/balance'], ['POST', '/api/openings/balance'],
      ['POST', '/api/openings/balance/x/post'], ['GET', '/api/openings/stock'],
      ['POST', '/api/openings/stock/x/post']] as const) {
      expect(() => assertPanelAccess(owner(), m, path)).toThrow(/do not run operations/);
    }
    expect(() => assertPanelAccess(owner(), 'GET', '/api/reports/party-balances')).not.toThrow();
    expect(() => assertPanelAccess(owner(), 'GET', '/api/reports/stock')).not.toThrow();
    expect(hasRight(owner(), 'opening_balances.post')).toBe(false);
    expect(hasRight(owner(), 'opening_stock.post')).toBe(false);
    expect(hasRight(owner(), 'opening_balances.view')).toBe(false);
  });
});

// ---- service separation over a fake DB ----
function harness() {
  const client = {
    query: async (sql: string, params: any[] = []) => {
      const flat = sql.replace(/\s+/g, ' ');
      if (flat.includes('AS name FROM') && flat.includes('deleted_at IS NOT NULL')) return { rows: [] };
      if (flat.includes('AS ref_id FROM')) return { rows: [] };
      if (flat.includes('FROM branches WHERE id')) return { rows: [{ id: 'br1', code: '01', is_opened: false }] };
      if (/FROM (parties|products) WHERE company_id/.test(flat)) {
        return { rows: (params[1] as string[]).map((id) => ({ id })) };
      }
      if (flat.startsWith('INSERT INTO opening_')) return { rows: [{ id: 'doc1' }] };
      return { rows: [] };
    },
  };
  const db = { withTenant: jest.fn(async (_c: string, fn: any) => fn(client)) };
  const audit = { log: jest.fn(async () => undefined) };
  const numbering = { allocate: jest.fn(async () => ({ companyDocNo: 'OB-1', branchSerialNo: '1' })) };
  const posting = {
    applyPartyDelta: jest.fn(async () => undefined),
    applyStockDelta: jest.fn(async () => undefined),
  };
  const svc = new OpeningsService(db as any, audit as any, numbering as any, posting as any);
  return { svc };
}
const balDto = { branchId: 'br1', asOfDate: '2026-12-17', lines: [{ partyId: 'p1', gold: '1', amount: '0' }] };
const stkDto = { branchId: 'br1', asOfDate: '2026-12-17', lines: [{ productId: 'pr1', qty: '1', weight: '1' }] };

describe('separate OB/OS — service enforcement', () => {
  it('OB-only creates/lists OB; every OS action refuses', async () => {
    const { svc } = harness();
    await expect(svc.createBalanceDoc(obOnly(), { ...balDto })).resolves.toMatchObject({ id: 'doc1' });
    await expect(svc.listBalanceDocs(obOnly())).resolves.toBeDefined();
    await expect(svc.createStockDoc(obOnly(), { ...stkDto })).rejects.toThrow(/opening_stock\.add/);
    await expect(svc.listStockDocs(obOnly())).rejects.toThrow(/opening_stock\.view/);
    await expect(svc.getStockDoc(obOnly(), 'x')).rejects.toThrow(/opening_stock\.view/);
    await expect(svc.updateStockDoc(obOnly(), 'x', { asOfDate: '2026-12-17', lines: [] }))
      .rejects.toThrow(/opening_stock\.edit/);
    await expect(svc.deleteStockDoc(obOnly(), 'x', 'r')).rejects.toThrow(/opening_stock\.delete/);
    await expect(svc.restoreStockDoc(obOnly(), 'x')).rejects.toThrow(/opening_stock\.restore/);
    await expect(svc.postStockDoc(obOnly(), 'x')).rejects.toThrow(/opening_stock\.post/);
  });

  it('OS-only creates/lists OS; every OB action refuses', async () => {
    const { svc } = harness();
    await expect(svc.createStockDoc(osOnly(), { ...stkDto })).resolves.toMatchObject({ id: 'doc1' });
    await expect(svc.listStockDocs(osOnly())).resolves.toBeDefined();
    await expect(svc.createBalanceDoc(osOnly(), { ...balDto })).rejects.toThrow(/opening_balances\.add/);
    await expect(svc.listBalanceDocs(osOnly())).rejects.toThrow(/opening_balances\.view/);
    await expect(svc.getBalanceDoc(osOnly(), 'x')).rejects.toThrow(/opening_balances\.view/);
    await expect(svc.updateBalanceDoc(osOnly(), 'x', { asOfDate: '2026-12-17', lines: [] }))
      .rejects.toThrow(/opening_balances\.edit/);
    await expect(svc.deleteBalanceDoc(osOnly(), 'x', 'r')).rejects.toThrow(/opening_balances\.delete/);
    await expect(svc.restoreBalanceDoc(osOnly(), 'x')).rejects.toThrow(/opening_balances\.restore/);
    await expect(svc.postBalanceDoc(osOnly(), 'x')).rejects.toThrow(/opening_balances\.post/);
  });

  it('legacy manage holder (translated) still works on both; view-only cannot write', async () => {
    const { svc } = harness();
    const legacy = user(['opening_balances.manage', 'opening_stock.manage',
      'opening_balances.post', 'opening_stock.post']);
    await expect(svc.createBalanceDoc(legacy, { ...balDto })).resolves.toMatchObject({ id: 'doc1' });
    await expect(svc.createStockDoc(legacy, { ...stkDto })).resolves.toMatchObject({ id: 'doc1' });
    const viewOnly = user(['opening_balances.view', 'opening_stock.view']);
    await expect(svc.createBalanceDoc(viewOnly, { ...balDto })).rejects.toThrow(/opening_balances\.add/);
    await expect(svc.postStockDoc(viewOnly, 'x')).rejects.toThrow(/opening_stock\.post/);
  });

  it('Owner refused by the service on both pages', async () => {
    const { svc } = harness();
    await expect(svc.createBalanceDoc(owner(), { ...balDto })).rejects.toThrow(/do not run operations/);
    await expect(svc.createStockDoc(owner(), { ...stkDto })).rejects.toThrow(/do not run operations/);
    await expect(svc.listBalanceDocs(owner())).rejects.toThrow(/do not run operations/);
    await expect(svc.postBalanceDoc(owner(), 'x')).rejects.toThrow(/do not run operations/);
  });

  it('service + party-opening enforce no legacy openings.* right', () => {
    const svc = read('apps/api/src/openings/openings.service.ts');
    expect(svc).not.toContain("'openings.");
    for (const k of ['opening_balances.add', 'opening_balances.view',
      'opening_balances.edit', 'opening_balances.post',
      'opening_stock.add', 'opening_stock.view',
      'opening_stock.edit', 'opening_stock.post']) {
      expect(svc).toContain(`'${k}'`);
    }
    expect(svc).toContain('`${page}.delete`');
    expect(svc).toContain('`${page}.restore`');
    const parties = read('apps/api/src/parties/parties.service.ts');
    expect(parties).toContain("requireRight(user, 'opening_balances.post')");
    expect(parties).not.toContain("'openings.post'");
  });
});

describe('separate OB/OS — migration 0072 + seed shape', () => {
  const sql = read('db/migrations/0072_opening_balances_stock_separate.sql');

  it('translates every legacy spelling, revokes first, deletes legacy', () => {
    for (const frag of [
      "'opening_balances.' || split_part(rr.right_key, '.', 3)",
      "'opening_stock.' || split_part(rr.right_key, '.', 3)",
      "ARRAY['opening_balances.view', 'opening_stock.view']",
      "ARRAY['opening_balances.' || split_part(rr.right_key, '.', 2),",
      "'opening_stock.' || split_part(rr.right_key, '.', 2)]",
      "DELETE FROM role_rights WHERE right_key ~ '^(openings|opening_balance)",
      "DELETE FROM employee_rights WHERE right_key ~ '^(openings|opening_balance)",
      "ON CONFLICT (employee_id, right_key) DO UPDATE SET effect = 'revoke'",
      'ON CONFLICT DO NOTHING',
    ]) expect(sql).toContain(frag);
    expect(sql.indexOf("er.effect = 'revoke'")).toBeLessThan(sql.indexOf("er.effect = 'grant'"));
    // Foundation: no package/page grant rows are rewritten.
    expect(sql).not.toContain('plan_pages');
    expect(sql).not.toContain('company_pages');
    expect(sql).not.toContain('company_modules');
    expect(sql).not.toContain('module_registry');
  });

  it('Manager seeded both full; Cashier gains nothing; seed aligned', () => {
    for (const k of [...OB_FULL, ...OS_FULL]) expect(sql).toContain(`'${k}'`);
    expect(sql).toContain("lower(r.name) = 'manager'");
    expect(sql).not.toContain("lower(r.name) = 'cashier'");
    const seed = read('db/seeds/0003_role_templates.sql');
    expect(seed).not.toContain("'openings.");
    const managerSeg = seed.split('-- Manager')[1].split('-- Cashier')[0];
    for (const k of [...OB_FULL, ...OS_FULL]) expect(managerSeg).toContain(`'${k}'`);
    const cashierSeg = seed.split('-- Cashier')[1].split('-- Technician')[0];
    expect(cashierSeg).not.toContain('opening_balances.');
    expect(cashierSeg).not.toContain('opening_stock.');
  });

  it('Waqar individual grant: owner-authorised, exact keys only', () => {
    expect(sql).toContain('OWNER AUTHORISATION');
    expect(sql).toContain("e.full_name ILIKE '%waqar%'");
    expect(sql).toContain('e.deleted_at IS NULL');
    expect(sql).toContain("er.right_key ~ '^(opening_balances|opening_stock)\\.'");
    expect(sql).toContain("er.effect = 'revoke'");
    expect(sql).toContain("SELECT e.id, k, 'grant', NULL");
    expect(sql).toContain("ON CONFLICT (employee_id, right_key) DO UPDATE SET effect = 'grant'");
  });
});
