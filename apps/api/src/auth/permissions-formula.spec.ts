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
    expect(actionForRoute('PATCH', '/api/sales/abc')).toBe('ready_made_sales.edit');
    expect(actionForRoute('GET', '/api/parties')).toBe('parties.view');
    expect(actionForRoute('GET', '/api/print/voucher/gold_cast/abc')).toBe('gold_cast.print');
  });
  it('cashier Add+Print on Sales but not Delete', () => {
    const cashier = user(['ready_made_sales.add', 'ready_made_sales.print', 'ready_made_sales.view']);
    expect(() => assertActionAccess(cashier, 'POST', '/api/sales')).not.toThrow();
    expect(() => assertActionAccess(cashier, 'DELETE', '/api/sales/abc')).toThrow(/ready_made_sales.delete/);
  });
  it('legacy .create keeps working; explicit delete revoke beats it', () => {
    expect(() => assertActionAccess(user(['gold_cast.create']), 'DELETE', '/api/gold-cast/abc')).toThrow(/gold_cast.delete/);
    const mgr = user(['gold_cast.create', 'gold_cast.delete'], { revokedRights: ['gold_cast.delete'] });
    expect(() => assertActionAccess(mgr, 'DELETE', '/api/gold-cast/abc')).toThrow(/gold_cast.delete/);
    expect(() => assertActionAccess(user(['gold_cast.manage']), 'DELETE', '/api/gold-cast/abc')).not.toThrow();
  });
});
