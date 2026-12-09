import { hasRight, requireRight } from './rights';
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
  it('gates even the Owner (*) by the package', () => {
    expect(hasRight(user(['*'], ['gold_cast']), 'gold_cast_jewellery.create')).toBe(false);
    expect(hasRight(user(['*'], ['gold_cast']), 'gold_cast.create')).toBe(true);
  });
  it('does not gate legacy companies with no module rows, nor the platform company', () => {
    expect(hasRight(user(['gold_cast_jewellery.create'], []), 'gold_cast_jewellery.create')).toBe(true);
    expect(hasRight(user(['*'], []), 'gold_cast_jewellery.create')).toBe(true);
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
