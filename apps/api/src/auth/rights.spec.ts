import { assertPanelAccess, hasRight, isManagementRight, requireRight } from './rights';
import { AuthedUser } from './auth.types';

function user(rights: string[], modules: string[]): AuthedUser {
  return {
    employeeId: 'e1', companyId: 'c1', branchId: null, sessionId: 's1', deviceId: null,
    isPlatform: false, roles: [], rights, modules, pages: [], totpPending: false,
  };
}

describe('requireRight — package (module) gate (REQ-147)', () => {
  it('allows a right whose module is in the package', () => {
    expect(() => requireRight(user(['gold_cast.create'], ['gold_cast']), 'gold_cast.create')).not.toThrow();
  });
  it('refuses a right whose module is NOT in the package (Basic Option 1 vs GCJ)', () => {
    expect(() => requireRight(
      user(['gold_cast_jewellery.create'], ['gold_cast', 'gold_cash']),
      'gold_cast_jewellery.create',
    )).toThrow(/not in your company's package/);
  });
  it('gates even the Owner (*) by the package; * is management-only (D4)', () => {
    expect(hasRight(user(['*'], ['gold_cast']), 'gold_cast_jewellery.create')).toBe(false);
    // '*' never grants an operation right to a non-platform account.
    expect(hasRight(user(['*'], ['gold_cast']), 'gold_cast.create')).toBe(false);
    expect(hasRight(user(['*'], ['reports']), 'reports.templates')).toBe(true);
    expect(hasRight(user(['*'], []), 'company_admin.manage')).toBe(true);
  });
  it('does not gate legacy companies with no module rows, nor the platform company', () => {
    expect(hasRight(user(['gold_cast_jewellery.create'], []), 'gold_cast_jewellery.create')).toBe(true);
    expect(hasRight(user(['*'], []), 'gold_cast_jewellery.create')).toBe(false); // D4 management-only
  });
  it('aliases: crm -> crm_reminders, parties -> party_accounts, products -> products', () => {
    expect(hasRight(user(['crm.manage'], ['gold_cast']), 'crm.manage')).toBe(false);
    expect(hasRight(user(['crm.manage'], ['crm_reminders']), 'crm.manage')).toBe(true);
    expect(hasRight(user(['parties.manage'], ['party_accounts']), 'parties.manage')).toBe(true);
    expect(hasRight(user(['products.manage'], ['gold_cast']), 'products.manage')).toBe(false);
    expect(hasRight(user(['products.manage'], ['products']), 'products.manage')).toBe(true);
  });
  it('foundation rights are never module-gated', () => {
    expect(hasRight(user(['counters.manage'], ['gold_cast']), 'counters.manage')).toBe(true);
    expect(hasRight(user(['company_admin.manage'], ['gold_cast']), 'company_admin.manage')).toBe(true);
    expect(hasRight(user(['gold_rate.set'], ['gold_cast']), 'gold_rate.set')).toBe(true);
  });
  it('still refuses a missing right outright', () => {
    expect(() => requireRight(user([], ['gold_cast']), 'gold_cast.create')).toThrow(/Missing right/);
  });
});

describe('Company Admin = management only (owner 14/15 Dec 2026)', () => {
  const owner: AuthedUser = { ...user(['*'], []), roles: ['Owner'] };
  const ownerAlsoManager: AuthedUser = { ...user(['*', 'gold_cast.create'], []), roles: ['Owner', 'Manager'] };
  const employee: AuthedUser = { ...user(['gold_cast.create', 'parties.manage'], []), roles: ['Manager'] };
  const plain: AuthedUser = { ...user([], []), roles: ['Cashier'] };
  const grantedManager: AuthedUser = { ...user(['company_admin.manage'], []), roles: ['Manager'] };
  const platform: AuthedUser = { ...user(['*'], []), roles: ['SaaS Admin'], isPlatform: true };

  it('classifies management vs operation rights (D1-D3)', () => {
    for (const r of ['company_admin.manage', 'audit.view', 'dashboard.view', 'gold_rate.set', 'gold_rate.view', 'reports.templates', 'hr_payroll.salary']) {
      expect(isManagementRight(r)).toBe(true);
    }
    for (const r of ['gold_cast.create', 'parties.manage', 'products.manage', 'counters.verify', 'opening_balances.post', 'opening_stock.post', 'crm.send', 'sharing.share', 'attachments.upload', 'hr_payroll.attendance', 'hr_payroll.advance', 'hr_payroll.prepare', 'hr_payroll.finalise']) {
      expect(isManagementRight(r)).toBe(false);
    }
  });

  it('Owner * grants management + reports, never operations', () => {
    expect(() => requireRight(owner, 'company_admin.manage')).not.toThrow();
    expect(() => requireRight(owner, 'gold_rate.set')).not.toThrow();
    expect(() => requireRight(owner, 'reports.templates')).not.toThrow();
    expect(() => requireRight(owner, 'hr_payroll.salary')).not.toThrow();
    expect(() => requireRight(owner, 'gold_cast.create')).toThrow(/do not run operations/);
    expect(() => requireRight(owner, 'parties.manage')).toThrow(/do not run operations/);
    expect(() => requireRight(owner, 'hr_payroll.prepare')).toThrow(/do not run operations/);
  });

  it('Owner with an employee role too still cannot operate; employee can', () => {
    expect(() => requireRight(ownerAlsoManager, 'gold_cast.create')).toThrow(/do not run operations/);
    expect(() => requireRight(employee, 'gold_cast.create')).not.toThrow();
    expect(() => requireRight(platform, 'gold_cast.create')).not.toThrow();
  });

  it('route gate: Owner refused operations, allowed management/reports/views', () => {
    for (const [m, path] of [
      ['GET', '/api/gold-cast'], ['POST', '/api/gold-cast'], ['GET', '/api/sales'],
      ['GET', '/api/counters/sessions'], ['GET', '/api/counters'], ['POST', '/api/counters/ctr-1/open'],
      ['POST', '/api/openings/balance'],
      ['GET', '/api/payroll'], ['POST', '/api/hr/attendance'], ['GET', '/api/hr/advances'],
      ['POST', '/api/crm/send'], ['GET', '/api/sharing/library'],
      ['GET', '/api/print/voucher/gold_cast/abc'], ['POST', '/api/parties'],
      ['PATCH', '/api/products/abc'], ['DELETE', '/api/product-categories/abc'],
    ] as const) {
      expect(() => assertPanelAccess(owner, m, path)).toThrow(/do not run operations/);
    }
    for (const [m, path] of [
      ['GET', '/api/company/staff'], ['POST', '/api/company/roles'],
      ['GET', '/api/company/subscription'], ['GET', '/api/company/invoices'],
      ['POST', '/api/company/payments'], ['PATCH', '/api/company/theme'],
      ['GET', '/api/company/audit-log'], ['GET', '/api/dashboard/branch'],
      ['GET', '/api/reports/party-balances'], ['GET', '/api/reports/party-ledger/abc'],
      ['GET', '/api/reports/stock'], ['GET', '/api/parties'], ['GET', '/api/parties/summary'],
      ['GET', '/api/products'], ['GET', '/api/products/summary'],
      ['GET', '/api/gold-rates/current'], ['POST', '/api/gold-rates'],
      ['POST', '/api/hr/employees/abc/salary'], ['GET', '/api/print/templates'],
      ['GET', '/api/crm/owner-summary'], ['GET', '/api/notifications'], ['GET', '/api/modules'],
      // Staff counter assignment is staff management (Lane D).
      ['GET', '/api/counters/assignments'], ['GET', '/api/counters/assignment-options'],
      ['POST', '/api/counters/ctr-1/assign'],
    ] as const) {
      expect(() => assertPanelAccess(owner, m, path)).not.toThrow();
    }
  });

  it('route gate: plain employee refused management, allowed operations; explicit grant opens management', () => {
    for (const [m, path] of [
      ['GET', '/api/company/staff'], ['POST', '/api/company/roles'],
      ['GET', '/api/company/subscription'], ['GET', '/api/company/audit-log'],
      ['PATCH', '/api/company/theme'], ['POST', '/api/gold-rates'],
      ['POST', '/api/hr/employees/abc/salary'], ['GET', '/api/print/templates'],
      ['GET', '/api/dashboard/branch'],
    ] as const) {
      expect(() => assertPanelAccess(plain, m, path)).toThrow(/not assigned/);
    }
    expect(() => assertPanelAccess(employee, 'POST', '/api/gold-cast')).not.toThrow();
    expect(() => assertPanelAccess(employee, 'GET', '/api/reports/stock')).not.toThrow();
    expect(() => assertPanelAccess(grantedManager, 'GET', '/api/company/staff')).not.toThrow();
    expect(() => assertPanelAccess(grantedManager, 'POST', '/api/gold-rates')).not.toThrow();
    const auditor: AuthedUser = { ...user(['audit.view'], []), roles: ['Manager'] };
    expect(() => assertPanelAccess(auditor, 'GET', '/api/company/audit-log')).not.toThrow();
    expect(() => assertPanelAccess(auditor, 'GET', '/api/company/staff')).toThrow(/not assigned/);
  });
});
