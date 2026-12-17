import { readFileSync } from 'fs';
import { join } from 'path';
import {
  actionForRoute, assertActionAccess, assertPanelAccess, canViewReportPage,
  canonicalRightKey, hasRight, moduleForRight,
} from './rights';
import { canOpenFavourite } from './favourites';
import { MODULE_PAGES } from '../modules/page-registry';
import { AuthedUser } from './auth.types';

/**
 * FULL AUDIT Lane A — rights matrix (owner, 16 Dec 2026).
 * Automated cross-check: role templates (seed 0003) x API route
 * rights x web menu/matrix extraction. Every visible menu/button
 * for Manager/Cashier must be API-allowed; every API right must be
 * grantable from the matrix under its canonical key; revokes win;
 * package ceiling holds. SQL is compile-verified only (no local
 * Postgres), so migration 0064's shape is asserted directly.
 */
const root = join(__dirname, '../../../..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');

function templateRights(role: string): string[] {
  const seed = read('db/seeds/0003_role_templates.sql');
  const seg = seed.split(`-- ${role}`)[1].split('INSERT INTO role_rights')[1].split('AS k')[0];
  return [...new Set([...seg.matchAll(/'([a-z0-9_.]+)'/g)].map((m) => m[1]))];
}
const ALL_MODULES = Object.keys(MODULE_PAGES);
function user(rights: string[], extra: Partial<AuthedUser> = {}): AuthedUser {
  return {
    employeeId: 'e1', companyId: 'c1', branchId: null, sessionId: 's1', deviceId: null,
    isPlatform: false, roles: [], rights, revokedRights: [],
    modules: ALL_MODULES, pages: [], totpPending: false, ...extra,
  } as AuthedUser;
}
const manager = () => user(templateRights('Manager'), { roles: ['Manager'] });
const cashier = () => user(templateRights('Cashier'), { roles: ['Cashier'] });
const owner = () => user(['*'], { roles: ['Owner'] });

describe('rights matrix — template buttons are API-allowed', () => {
  it('print doc types resolve to rights the templates actually hold', () => {
    // Visible Print button => API allowed, for every voucher family.
    const docs: [string, AuthedUser][] = [
      ['gold_cast', manager()], ['gold_cast_jewellery', manager()],
      ['jewellery_order', manager()], ['jewellery_receive', manager()],
      ['old_gold_purchase', manager()], ['ready_made_sale', cashier()],
      ['repair_job', cashier()], ['workshop_job', manager()],
      ['workshop_return', manager()], ['melting', manager()],
      ['expense', cashier()], ['gold_expense', cashier()],
      ['gold_conversion', manager()], ['stock_conversion', manager()],
      ['inter_branch_transfer', manager()], ['counter_transfer', cashier()],
      ['payslip', manager()], ['visit_summary', manager()],
    ];
    for (const [doc, u] of docs) {
      const right = actionForRoute('GET', `/api/print/voucher/${doc}/x`);
      expect(right).toBeTruthy();
      expect(hasRight(u, right as string)).toBe(true);
    }
  });

  it('gold expenses ride the Expenses grant Manager/Cashier hold', () => {
    for (const u of [manager(), cashier()]) {
      expect(() => assertActionAccess(u, 'GET', '/api/gold-expenses')).not.toThrow();
      expect(() => assertActionAccess(u, 'POST', '/api/gold-expenses')).not.toThrow();
      expect(hasRight(u, 'expenses.create')).toBe(true);
    }
    const svc = read('apps/api/src/expenses/expenses.service.ts');
    expect(svc).not.toContain("'gold_expense.create'");
    expect(svc).not.toContain("'gold_expense.post'");
  });

  it('sharing Flag/Import ride sharing.share; settings stay manage', () => {
    expect(actionForRoute('POST', '/api/sharing/flag')).toBe('sharing.share');
    expect(actionForRoute('POST', '/api/sharing/import')).toBe('sharing.share');
    expect(actionForRoute('POST', '/api/sharing/settings')).toBe('sharing.manage');
    expect(() => assertActionAccess(manager(), 'POST', '/api/sharing/flag')).not.toThrow();
    expect(() => assertActionAccess(manager(), 'POST', '/api/sharing/settings')).toThrow(/sharing\.manage/);
  });

  it('Stock Items is its own grant: Cashier views tags, cannot tag; picker rides Sales', () => {
    expect(cashier().rights.some((k) => k.startsWith('products.'))).toBe(false);
    expect(() => assertActionAccess(cashier(), 'GET', '/api/stock-items')).not.toThrow();
    expect(() => assertActionAccess(cashier(), 'GET', '/api/stock-items?picker=1')).not.toThrow();
    expect(() => assertActionAccess(cashier(), 'POST', '/api/stock-items')).toThrow(/stock_items\.add/);
    expect(hasRight(cashier(), 'stock_items.view')).toBe(true);
    expect(hasRight(cashier(), 'stock_items.add')).toBe(false);
    expect(hasRight(manager(), 'stock_items.add')).toBe(true);
    expect(hasRight(manager(), 'sales.return')).toBe(true);
  });

  it('Owner has no Counters/Customer Visits anywhere (owner, 16 Dec 2026)', () => {
    // Menu/favourite mirror + typed URL share MANAGEMENT_HREFS.
    expect(canOpenFavourite(owner(), '/counters')).toBe(false);
    expect(canOpenFavourite(owner(), '/visits')).toBe(false);
    const layout = read('apps/web/src/app/(shell)/layout.tsx');
    const mgmt = layout.split('MANAGEMENT_HREFS')[1].split(']);')[0];
    expect(mgmt).not.toContain("'/visits'");
    expect(mgmt).not.toContain("'/counters'");
    // API: every verb refused, print/export included.
    for (const [m, path] of [
      ['GET', '/api/counters'], ['GET', '/api/counters?picker=1'],
      ['POST', '/api/counters/abc/open'], ['GET', '/api/visits'],
      ['GET', '/api/visits/export'], ['GET', '/api/visits/abc/print-summary'],
      ['POST', '/api/visits'], ['GET', '/api/print/voucher/visit_summary/x'],
      ['GET', '/api/print/data/visit_summary/x'],
    ] as const) {
      expect(() => assertPanelAccess(owner(), m, path)).toThrow(/do not run operations/);
    }
    for (const r of ['counters.view', 'counters.manage', 'visits.view', 'visits.print', 'visits.export']) {
      expect(hasRight(owner(), r)).toBe(false);
    }
    // Even an Owner also holding Manager + explicit rights cannot.
    const both = user(['*', 'counters.manage', 'visits.view'], { roles: ['Owner', 'Manager'] });
    expect(canOpenFavourite(both, '/counters')).toBe(false);
    expect(canOpenFavourite(both, '/visits')).toBe(false);
    expect(() => assertPanelAccess(both, 'GET', '/api/visits')).toThrow(/do not run operations/);
    // Employee/manager unchanged.
    expect(canOpenFavourite(manager(), '/counters')).toBe(true);
    expect(canOpenFavourite(manager(), '/visits')).toBe(true);
    expect(() => assertPanelAccess(manager(), 'GET', '/api/visits')).not.toThrow();
    expect(() => assertPanelAccess(manager(), 'GET', '/api/counters')).not.toThrow();
  });
});

describe('rights matrix — matrix Add/Create and Manage verbs', () => {
  it('a custom role ticked Add can save (service requires .create)', () => {
    const u = user(['gold_cast.add', 'gold_cast.post']);
    expect(hasRight(u, 'gold_cast.create')).toBe(true);
    const revoked = user(['gold_cast.add'], { revokedRights: ['gold_cast.create'] });
    expect(hasRight(revoked, 'gold_cast.create')).toBe(false);
  });
  it('manage implies legacy verbs; verb/manage revokes still win', () => {
    const u = user(['workshop.manage', 'inter_branch_transfer.manage', 'stock_items.manage']);
    expect(hasRight(u, 'workshop.close')).toBe(true);
    expect(hasRight(u, 'inter_branch_transfer.dispatch')).toBe(true);
    expect(hasRight(u, 'stock_items.add')).toBe(true);
    const r1 = user(['workshop.manage'], { revokedRights: ['workshop.close'] });
    expect(hasRight(r1, 'workshop.close')).toBe(false);
    const r2 = user(['workshop.manage'], { revokedRights: ['workshop.manage'] });
    expect(hasRight(r2, 'workshop.close')).toBe(false);
    // Manage on a nested page does not leak to the parent page.
    const nested = user(['products.categories.manage']);
    expect(hasRight(nested, 'products.manage')).toBe(false);
  });
});

describe('rights matrix — reports gate (revoke wins, ceiling, legacy)', () => {
  it('legacy template holders (no reports.* rights) keep report reads', () => {
    expect(canViewReportPage(manager(), 'reports.party_balances')).toBe(true);
    expect(canViewReportPage(cashier(), 'reports.stock_report')).toBe(true);
    expect(() => assertActionAccess(manager(), 'GET', '/api/reports/party-balances')).not.toThrow();
  });
  it('an individual report revoke wins over legacy access and over *', () => {
    const u = user([...templateRights('Manager')], { revokedRights: ['reports.party_balances.view'] });
    expect(canViewReportPage(u, 'reports.party_balances')).toBe(false);
    expect(() => assertActionAccess(u, 'GET', '/api/reports/party-balances')).toThrow(/Missing right/);
    const o = user(['*'], { roles: ['Owner'], revokedRights: ['reports.stock_report.view'] });
    expect(canViewReportPage(o, 'reports.stock_report')).toBe(false);
  });
  it('holding some reports rights narrows to those pages; package ceiling applies', () => {
    const u = user(['reports.party_balances.view']);
    expect(canViewReportPage(u, 'reports.party_balances')).toBe(true);
    expect(canViewReportPage(u, 'reports.stock_report')).toBe(false);
    const noPkg = user(['reports.party_balances.view'], { modules: ['gold_cast'] });
    expect(canViewReportPage(noPkg, 'reports.party_balances')).toBe(false);
    const noRights = user([]);
    expect(canViewReportPage(noRights, 'reports.party_balances')).toBe(false);
  });
});

describe('rights matrix — canonical keys and package ceiling', () => {
  it('page-key aliases canonicalise to the enforced keys', () => {
    expect(canonicalRightKey('party_accounts.edit')).toBe('parties.edit');
    expect(canonicalRightKey('party_accounts.types.add')).toBe('parties.types.add');
    expect(canonicalRightKey('products.products.add')).toBe('products.add');
    expect(canonicalRightKey('ready_made_sales.counter.print')).toBe('sales.print');
    expect(canonicalRightKey('ready_made_sales.stock_items.print')).toBe('stock_items.print');
    expect(canonicalRightKey('ready_made_sales.tag')).toBe('stock_items.add');
    expect(canonicalRightKey('workshop.job_cards.add')).toBe('workshop.add');
    expect(canonicalRightKey('crm_reminders.message_templates.add')).toBe('crm.add');
    expect(canonicalRightKey('photos_attachments.add')).toBe('attachments.upload');
    expect(canonicalRightKey('gold_expense.create')).toBe('expenses.create');
    expect(canonicalRightKey('hr_payroll.advances.add')).toBe('hr_payroll.advance');
    expect(canonicalRightKey('hr_payroll.payroll.post')).toBe('hr_payroll.finalise');
    expect(canonicalRightKey('gold_cast.create')).toBe('gold_cast.create');
  });
  it('aliases cannot slip the package cut', () => {
    expect(moduleForRight('party_accounts.edit')).toBe('party_accounts');
    expect(moduleForRight('crm_reminders.message_templates.add')).toBe('crm_reminders');
    expect(moduleForRight('photos_attachments.add')).toBe('photos_attachments');
    expect(moduleForRight('gold_expense.create')).toBe('expenses');
    expect(moduleForRight('counters.manage')).toBeNull();
  });
  it('migration 0064 translates aliases, revokes first, idempotently shaped', () => {
    const sql = read('db/migrations/0064_canonical_right_keys.sql');
    for (const frag of ['party_accounts.types.', 'crm_reminders', 'gold_expense.',
      'hr_payroll.advances.', "effect = 'revoke'", 'ON CONFLICT DO NOTHING']) {
      expect(sql).toContain(frag);
    }
    // Revoke translation precedes grant translation.
    expect(sql.indexOf("er.effect = 'revoke'")).toBeLessThan(sql.indexOf("er.effect = 'grant'"));
  });
});

describe('rights matrix — web extraction invariants', () => {
  const matrix = read('apps/web/src/components/permission-matrix.tsx');
  const layout = read('apps/web/src/app/(shell)/layout.tsx');

  it('every registry page has a canonical matrix prefix or is its own prefix', () => {
    const prefixBlock = matrix.split('PAGE_RIGHT_PREFIX')[1].split('};')[0];
    const mapped = new Set([...prefixBlock.matchAll(/'?([a-z0-9_.]+)'?:/g)].map((m) => m[1]));
    // Pages whose page_key already IS the right prefix need no entry.
    const ownPrefix = new Set([
      'dashboard', 'gold_cast', 'gold_cast_jewellery', 'jewellery_order',
      'jewellery_receive', 'gold_cash.receive', 'gold_cash.payment', 'visits',
      'expenses', 'gold_conversion', 'stock_conversion', 'old_gold_purchase',
      'inter_branch_transfer', 'counter_transfer', 'melting_refining',
      'repair_jobs', 'sharing', 'products.categories',
      'hr_payroll.salary_setup',
    ]);
    for (const pages of Object.values(MODULE_PAGES)) {
      for (const p of pages) {
        const ok = mapped.has(p.page_key) || ownPrefix.has(p.page_key)
          || p.page_key.startsWith('reports.') || p.page_key.startsWith('hr_payroll.');
        expect({ page: p.page_key, ok }).toEqual({ page: p.page_key, ok: true });
      }
    }
  });

  it('matrix offers foundation rights and the visits row; counts dedupe keys', () => {
    for (const frag of ["['counters', 'Counters']",
      "['opening_balances', 'Opening Balances (OB)']",
      "['opening_stock', 'Opening Stock (OS)']",
      "['company_admin', 'Company Admin']", "['audit', 'Audit Log']",
      "['gold_rate', 'Gold Rate']", "page_key: 'visits'"]) {
      expect(matrix).toContain(frag);
    }
    // bandCount numerator and denominator derive from the same
    // deduped key list, so granted can never exceed total.
    expect(matrix).toContain('const bandKeys');
    expect(matrix).toContain('new Set(bandPages.flatMap');
    expect(matrix).toContain('`${on}/${keys.length}`');
  });

  it('menu gates mirror the API: audit.view, company_admin.manage, report revoke', () => {
    expect(layout).toContain("href === '/company/audit-log'");
    expect(layout).toContain("myRights.includes('audit.view')");
    expect(layout).toContain("myRights.includes('company_admin.manage')");
    expect(layout).not.toContain("hasFam('company_admin')");
    expect(layout).toContain('revoked.includes(`${page.pageKey}.view`)');
  });

  it('button visibility is revoke-aware and prefix-canonical', () => {
    expect(matrix).toContain('useMyRevokedRights');
    expect(matrix).toContain('revoked.includes(`${prefix}.${permAction}`)');
    expect(matrix).toContain('PAGE_RIGHT_PREFIX[pageKey]');
  });
});

describe('rights matrix — favourites mirror the menu', () => {
  it('audit.view alone can pin Audit Log; company_admin.view cannot pin Staff', () => {
    const auditor = user(['audit.view']);
    expect(canOpenFavourite(auditor, '/company/audit-log')).toBe(true);
    const viewer = user(['company_admin.view']);
    expect(canOpenFavourite(viewer, '/company/staff')).toBe(false);
    expect(canOpenFavourite(viewer, '/company/audit-log')).toBe(false);
    const mgr = user(['company_admin.manage']);
    expect(canOpenFavourite(mgr, '/company/staff')).toBe(true);
  });
  it('legacy gold_cash holder can pin both directions; revoke hides one', () => {
    const legacy = user(['gold_cash.create']);
    expect(canOpenFavourite(legacy, '/gold-cash/receive')).toBe(true);
    expect(canOpenFavourite(legacy, '/gold-cash/payment')).toBe(true);
    const revoked = user(['gold_cash.create'], { revokedRights: ['gold_cash.payment.view'] });
    expect(canOpenFavourite(revoked, '/gold-cash/payment')).toBe(false);
  });
  it('report revoke hides the favourite; Owner HR needs the module', () => {
    const u = user(['gold_cast.create'], {
      revokedRights: ['reports.stock_report.view'],
      pages: ['reports.stock_report'],
    });
    expect(canOpenFavourite(u, '/reports/stock')).toBe(false);
    const o = user(['*'], { roles: ['Owner'], modules: ['gold_cast'] });
    expect(canOpenFavourite(o, '/hr')).toBe(false);
    const o2 = user(['*'], { roles: ['Owner'], modules: ['hr_payroll'] });
    expect(canOpenFavourite(o2, '/hr')).toBe(true);
  });
  it('empty sections: a rightless employee opens no menu page but sessions', () => {
    const none = user([]);
    for (const href of ['/parties', '/gold-cast', '/company/staff', '/reports/stock', '/visits']) {
      expect(canOpenFavourite(none, href)).toBe(false);
    }
    expect(canOpenFavourite(none, '/company/sessions')).toBe(true);
  });
});
