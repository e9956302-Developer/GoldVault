import { readFileSync } from 'fs';
import { join } from 'path';
import { hasRight } from '../auth/rights';

// Party Types missing from the Manager side menu (owner,
// 16 Dec 2026): migration 0059 seeded parties.types.* only to roles
// holding the legacy parties.manage literal, so a Manager on newer
// action keys missed it and the menu gate (needs a parties.types.*
// right) hid the page. Migration 0061 grants by role name —
// Manager view+manage, Cashier view — revokes untouched, plus the
// same-class Product Categories Manager seed (0045 had the same
// legacy-literal pattern). SQL is compile/test-verified only (no
// local Postgres), so assert the grant shape directly.
describe('0061 grant Party Types to Manager/Cashier by role name', () => {
  const sql = readFileSync(
    join(__dirname, '../../../../db/migrations/0061_grant_party_types_manager_cashier.sql'),
    'utf8',
  );
  const seed = readFileSync(
    join(__dirname, '../../../../db/seeds/0003_role_templates.sql'),
    'utf8',
  );
  const body = sql.replace(/--.*$/gm, '');

  it('Manager gains parties.types.view + manage by name, idempotently', () => {
    expect(sql).toContain("ARRAY['parties.types.view', 'parties.types.manage']");
    expect(sql).toContain("lower(r.name) = 'manager'");
    expect(sql).toContain('r.deleted_at IS NULL');
    expect(sql).toContain('ON CONFLICT DO NOTHING');
    // Not gated on the legacy literal that caused the bug.
    expect(body).not.toContain("right_key = 'parties.manage'");
  });

  it('Cashier gains view only; template aligned, live companies untouched', () => {
    expect(sql).toContain("SELECT r.id, 'parties.types.view'");
    expect(sql).toContain("lower(r.name) = 'cashier'");
    // The only DELETE is the platform-template alignment.
    expect(body.match(/DELETE/g)).toHaveLength(1);
    expect(sql).toContain('r.company_id IS NULL');
    // Seed: Manager keeps manage, Cashier template is view-only.
    expect(seed.match(/'parties\.types\.manage'/g)).toHaveLength(1);
    expect(seed.match(/'parties\.types\.view'/g)).toHaveLength(2);
  });

  it('same-class sweep: Manager gains Product Categories by name', () => {
    expect(sql).toContain("'products.categories.view'");
    expect(sql).toContain("'products.categories.manage'");
  });

  it('never touches individual employee rights (revokes respected)', () => {
    expect(body).not.toContain('employee_rights');
  });

  it('seeded rights open the page; a revoke still wins', () => {
    const base: any = { roles: ['Manager'], modules: ['party_accounts'], revokedRights: [], isPlatform: false };
    const manager = { ...base, rights: ['parties.view', 'parties.types.view', 'parties.types.manage'] };
    expect(hasRight(manager, 'parties.types.view')).toBe(true);
    expect(hasRight(manager, 'parties.types.add')).toBe(true);
    const cashier = { ...base, roles: ['Cashier'], rights: ['parties.view', 'parties.types.view'] };
    expect(hasRight(cashier, 'parties.types.view')).toBe(true);
    expect(hasRight(cashier, 'parties.types.add')).toBe(false);
    expect(hasRight(
      { ...manager, revokedRights: ['parties.types.view', 'parties.types.manage'] },
      'parties.types.view',
    )).toBe(false);
  });
});
