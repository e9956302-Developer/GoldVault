import { assertDashboardAccess } from './dashboard.service';
import { assertPanelAccess, expandPermissionStatus, hasRight } from '../auth/rights';
import { AuthedUser } from '../auth/auth.types';

// Dashboard as a separate grantable page (owner, 15 Dec 2026):
// dashboard.view alone decides — grant by role or individually,
// revoke wins over role, grant and '*'; company_admin.manage no
// longer substitutes (migration 0044 seeds existing holders);
// Owner '*' keeps it as a management right; SaaS Admin unchanged;
// foundation page, never module-gated (in every package).
function user(rights: string[], extra: Partial<AuthedUser> = {}): AuthedUser {
  return {
    employeeId: 'e1', companyId: 'c1', branchId: null, sessionId: 's1', deviceId: null,
    isPlatform: false, roles: [], rights, modules: [], pages: [], totpPending: false,
    ...extra,
  };
}

describe('dashboard page grant', () => {
  it('role grant dashboard.view opens the endpoint and the panel gate', () => {
    const manager = user(['dashboard.view'], { roles: ['Manager'] });
    expect(() => assertDashboardAccess(manager)).not.toThrow();
    expect(() => assertPanelAccess(manager, 'GET', '/api/dashboard/branch')).not.toThrow();
  });

  it('no dashboard right is refused, company_admin.manage alone no longer substitutes', () => {
    expect(() => assertDashboardAccess(user([]))).toThrow(/not assigned/);
    const grantedManager = user(['company_admin.manage'], { roles: ['Manager'] });
    expect(() => assertDashboardAccess(grantedManager)).toThrow(/not assigned/);
    expect(() => assertPanelAccess(grantedManager, 'GET', '/api/dashboard/branch')).toThrow(/not assigned/);
    // Management surface itself still opens for that account.
    expect(() => assertPanelAccess(grantedManager, 'GET', '/api/company/staff')).not.toThrow();
  });

  it('individual grant opens it; individual revoke wins over role grant and over Owner *', () => {
    const granted = user(['dashboard.view'], { roles: ['Cashier'] });
    expect(() => assertDashboardAccess(granted)).not.toThrow();
    const revoked = user(['dashboard.view'], { roles: ['Manager'], revokedRights: ['dashboard.view'] });
    expect(() => assertDashboardAccess(revoked)).toThrow(/not assigned/);
    expect(() => assertPanelAccess(revoked, 'GET', '/api/dashboard/branch')).toThrow(/not assigned/);
    const revokedOwner = user(['*'], { roles: ['Owner'], revokedRights: ['dashboard.view'] });
    expect(() => assertDashboardAccess(revokedOwner)).toThrow(/not assigned/);
  });

  it('Owner * keeps Dashboard as management; SaaS Admin unchanged', () => {
    expect(() => assertDashboardAccess(user(['*'], { roles: ['Owner'] }))).not.toThrow();
    expect(() => assertPanelAccess(user(['*'], { roles: ['Owner'] }), 'GET', '/api/dashboard/branch')).not.toThrow();
    const platform = user(['*'], { roles: ['SaaS Admin'], isPlatform: true });
    expect(() => assertDashboardAccess(platform)).not.toThrow();
    expect(() => assertPanelAccess(platform, 'GET', '/api/dashboard/branch')).not.toThrow();
  });

  it('legacy dashboard.use / dashboard.manage imply view; foundation page is never module-gated', () => {
    expect(hasRight(user(['dashboard.use'], { modules: ['gold_cast'] }), 'dashboard.view')).toBe(true);
    expect(hasRight(user(['dashboard.manage'], { modules: ['gold_cast'] }), 'dashboard.view')).toBe(true);
    // In every package: a package without a dashboard module row
    // (pre-0044 snapshot) never gates the right away.
    expect(hasRight(user(['dashboard.view'], { modules: ['gold_cast', 'gold_cash'] }), 'dashboard.view')).toBe(true);
  });

  it('actual-status expansion shows Dashboard allowed/revoked with source', () => {
    const { permissions } = expandPermissionStatus(
      [{ right_key: 'dashboard.view', role_name: 'Manager' }],
      [{ right_key: 'dashboard.view', effect: 'revoke' }],
    );
    expect(permissions).toContainEqual(
      expect.objectContaining({ right_key: 'dashboard.view', allowed: false, source: 'Revoked individually' }),
    );
    const granted = expandPermissionStatus([], [{ right_key: 'dashboard.view', effect: 'grant' }]);
    expect(granted.permissions).toContainEqual(
      expect.objectContaining({ right_key: 'dashboard.view', allowed: true, source: 'Granted individually' }),
    );
  });
});
