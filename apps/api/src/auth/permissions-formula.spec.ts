import { computeEffectiveRights, hasRight } from './rights';
import { AuthedUser } from './auth.types';

function user(rights: string[], extra: Partial<AuthedUser> = {}): AuthedUser {
  return {
    employeeId: 'e1', companyId: 'c1', branchId: null, sessionId: 's1', deviceId: null,
    isPlatform: false, roles: ['Manager'], rights, modules: [], pages: [], totpPending: false, ...extra,
  };
}

describe('role + individual permissions formula (owner plan 15 Dec 2026)', () => {
  it('role grant: assigning role permissions gives exactly those', () => {
    const { rights } = computeEffectiveRights(['gold_cast.create', 'parties.manage'], []);
    expect(rights.sort()).toEqual(['gold_cast.create', 'parties.manage']);
  });
  it('individual grant beyond role adds only that right', () => {
    const { rights } = computeEffectiveRights(['gold_cast.create'], [{ right_key: 'expenses.create', effect: 'grant' }]);
    expect(rights).toContain('expenses.create');
    expect(rights).toContain('gold_cast.create');
  });
  it('revoke wins over role and over grant', () => {
    const { rights, revokedRights } = computeEffectiveRights(
      ['gold_cast.create', 'expenses.create'],
      [{ right_key: 'gold_cast.create', effect: 'revoke' }, { right_key: 'expenses.create', effect: 'grant' }, { right_key: 'expenses.create', effect: 'revoke' }],
    );
    expect(rights).not.toContain('gold_cast.create');
    expect(rights).not.toContain('expenses.create');
    expect(revokedRights).toContain('gold_cast.create');
  });
  it('revoke wins over Owner * for that management right; operations still refused', () => {
    const owner = user(['*'], { roles: ['Owner'], revokedRights: ['reports.templates'] });
    expect(hasRight(owner, 'reports.templates')).toBe(false);
    expect(hasRight(owner, 'company_admin.manage')).toBe(true);
    expect(hasRight(owner, 'gold_cast.create')).toBe(false);
  });
  it('Manage implies Use (D3), unless manage itself revoked', () => {
    expect(hasRight(user(['products.manage']), 'products.create')).toBe(true);
    expect(hasRight(user(['products.manage'], { revokedRights: ['products.manage'] }), 'products.create')).toBe(false);
    expect(hasRight(user(['products.create']), 'products.manage')).toBe(false);
  });
  it('package ceiling still gates an individually granted right at use time', () => {
    const { rights } = computeEffectiveRights([], [{ right_key: 'gold_cast_jewellery.create', effect: 'grant' }]);
    expect(hasRight(user(rights, { modules: ['gold_cast'] }), 'gold_cast_jewellery.create')).toBe(false);
    expect(hasRight(user(rights, { modules: ['gold_cast_jewellery'] }), 'gold_cast_jewellery.create')).toBe(true);
  });
});

import { actionForRoute, assertActionAccess } from './rights';
describe('action-based permissions per page (owner amendment)', () => {
  it('maps routes to actions', () => {
    expect(actionForRoute('DELETE', '/api/gold-cast/abc')).toBe('gold_cast.delete');
    expect(actionForRoute('POST', '/api/gold-cast/abc/post')).toBe('gold_cast.post');
    expect(actionForRoute('POST', '/api/gold-cast/abc/return')).toBe('gold_cast.return');
    expect(actionForRoute('POST', '/api/gold-cast/abc/restore')).toBe('gold_cast.restore');
    expect(actionForRoute('PATCH', '/api/sales/abc')).toBe('sales.edit');
    expect(actionForRoute('PATCH', '/api/stock-items/abc')).toBe('stock_items.edit');
    expect(actionForRoute('GET', '/api/parties')).toBe('parties.view');
    expect(actionForRoute('GET', '/api/print/voucher/gold_cast/abc')).toBe('gold_cast.print');
  });
  it('cashier Add+Print on Sales but not Delete', () => {
    const cashier = user(['sales.add', 'sales.print', 'sales.view']);
    expect(() => assertActionAccess(cashier, 'POST', '/api/sales')).not.toThrow();
    expect(() => assertActionAccess(cashier, 'DELETE', '/api/sales/abc')).toThrow(/sales\.delete/);
  });
  it('legacy .create keeps working; explicit delete revoke beats it', () => {
    expect(() => assertActionAccess(user(['gold_cast.create']), 'DELETE', '/api/gold-cast/abc')).toThrow(/gold_cast.delete/);
    const mgr = user(['gold_cast.create', 'gold_cast.delete'], { revokedRights: ['gold_cast.delete'] });
    expect(() => assertActionAccess(mgr, 'DELETE', '/api/gold-cast/abc')).toThrow(/gold_cast.delete/);
    expect(() => assertActionAccess(user(['gold_cast.manage']), 'DELETE', '/api/gold-cast/abc')).not.toThrow();
  });
});

import { expandPermissionStatus } from './rights';
describe('actual-status expansion (owner, 15 Dec 2026)', () => {
  const byKey = (r: ReturnType<typeof expandPermissionStatus>) => new Map(r.permissions.map((p) => [p.right_key, p]));
  it('role only: legacy .create expands to actions, not delete', () => {
    const r = expandPermissionStatus([{ right_key: 'gold_cast.create', role_name: 'Manager' }], []);
    const m = byKey(r);
    for (const a of ['add','edit','view','post','print','return']) {
      expect(m.get(`gold_cast.${a}`)).toMatchObject({ allowed: true, source: 'Role: Manager', derived_from: 'gold_cast.create' });
    }
    expect(m.has('gold_cast.delete')).toBe(false);
    expect(r.counts.pages_with_access).toBe(1);
  });
  it('legacy .manage expands to use/create/every action; .use implies view', () => {
    const r = expandPermissionStatus(
      [{ right_key: 'products.manage', role_name: 'Manager' }, { right_key: 'expenses.use', role_name: 'Cashier' }], []);
    const m = byKey(r);
    expect(m.get('products.delete')?.allowed).toBe(true);
    expect(m.get('products.use')?.allowed).toBe(true);
    expect(m.get('expenses.view')).toMatchObject({ allowed: true, derived_from: 'expenses.use' });
    expect(r.counts.pages_with_access).toBe(2);
  });
  it('individual grant beyond role shows Granted individually + counts', () => {
    const r = expandPermissionStatus(
      [{ right_key: 'gold_cast.add', role_name: 'Cashier' }],
      [{ right_key: 'gold_cast.print', effect: 'grant' }]);
    expect(byKey(r).get('gold_cast.print')).toMatchObject({ allowed: true, source: 'Granted individually', state: 'granted' });
    expect(r.counts.granted_individually).toBe(1);
    expect(r.expanded_effective_rights).toContain('gold_cast.view');
  });
  it('revoke wins over role, grant and legacy derivation', () => {
    const r = expandPermissionStatus(
      [{ right_key: 'gold_cast.manage', role_name: 'Manager' }],
      [{ right_key: 'gold_cast.delete', effect: 'revoke' }, { right_key: 'gold_cast.print', effect: 'grant' }, { right_key: 'gold_cast.print', effect: 'revoke' }]);
    const m = byKey(r);
    expect(m.get('gold_cast.delete')).toMatchObject({ allowed: false, source: 'Revoked individually', state: 'revoked' });
    expect(m.get('gold_cast.print')?.allowed).toBe(false);
    expect(m.get('gold_cast.add')?.allowed).toBe(true);
    expect(r.counts.revoked_individually).toBe(2);
    expect(r.expanded_effective_rights).not.toContain('gold_cast.delete');
  });
  it('revoking the legacy source removes its derivations', () => {
    const r = expandPermissionStatus(
      [{ right_key: 'gold_cast.create', role_name: 'Manager' }],
      [{ right_key: 'gold_cast.create', effect: 'revoke' }]);
    expect(r.expanded_effective_rights).toEqual([]);
    expect(r.counts.allowed).toBe(0);
  });
});
