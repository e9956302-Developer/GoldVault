import { readFileSync } from 'fs';
import { join } from 'path';
import { hasRight } from '../auth/rights';

// Counters missing from the Manager/Waqar side menu (owner,
// 17 Dec 2026). The shell menu gate needs a counters.* right and
// the Counters page/API need counters.view; the platform Manager
// template held them, but an existing company's customised Manager
// role can have lost them (same class as 0058/0061/0051).
// Migration 0071 grants by role name — Manager view/manage/verify,
// Cashier view only (assigned Cashier opens own session), Openings
// Manager sweep — plus Waqar's owner-authorised individual grant.
// SQL is compile/test-verified only (no local Postgres), so assert
// the grant shape directly.
describe('0071 grant Counters to Manager/Cashier/Waqar', () => {
  const sql = readFileSync(
    join(__dirname, '../../../../db/migrations/0071_grant_counters_manager_cashier_waqar.sql'),
    'utf8',
  );
  const seed = readFileSync(
    join(__dirname, '../../../../db/seeds/0003_role_templates.sql'),
    'utf8',
  );
  const body = sql.replace(/--.*$/gm, '');

  it('Manager gains counters view/manage/verify by name, idempotently', () => {
    expect(sql).toContain("'counters.view', 'counters.manage'");
    expect(sql).toContain("'counters.verify'");
    expect(sql).toContain("lower(r.name) = 'manager'");
    expect(sql).toContain('r.deleted_at IS NULL');
    expect(sql).toContain('ON CONFLICT DO NOTHING');
  });

  it('same-class sweep: Manager gains Openings by name', () => {
    expect(sql).toContain("'openings.view', 'openings.manage'");
    expect(sql).toContain("'openings.post'");
  });

  it('Cashier gains counters.view only; seed template aligned', () => {
    expect(sql).toContain("SELECT r.id, 'counters.view'");
    expect(sql).toContain("lower(r.name) = 'cashier'");
    // Seed: manage/verify Manager-only, view in both templates.
    expect(seed.match(/'counters\.manage'/g)).toHaveLength(1);
    expect(seed.match(/'counters\.verify'/g)).toHaveLength(1);
    expect(seed.match(/'counters\.view'/g)).toHaveLength(2);
  });

  it('Waqar individual grant replaces only his counters.* revokes', () => {
    expect(sql).toContain("e.full_name ILIKE '%waqar%'");
    expect(sql).toContain("er.right_key ~ '^counters\\.'");
    expect(sql).toContain('ON CONFLICT (employee_id, right_key) DO UPDATE SET effect = \'grant\'');
    // The only employee_rights DELETE is Waqar's counters.* revoke.
    expect(body.match(/DELETE FROM employee_rights/g)).toHaveLength(1);
  });

  it('seeded rights open the page; other revokes still win', () => {
    const base: any = { roles: ['Manager'], modules: [], revokedRights: [], isPlatform: false };
    const manager = { ...base, rights: ['counters.view', 'counters.manage', 'counters.verify'] };
    expect(hasRight(manager, 'counters.view')).toBe(true);
    expect(hasRight(manager, 'counters.manage')).toBe(true);
    expect(hasRight(manager, 'counters.verify')).toBe(true);
    const cashier = { ...base, roles: ['Cashier'], rights: ['counters.view'] };
    expect(hasRight(cashier, 'counters.view')).toBe(true);
    expect(hasRight(cashier, 'counters.manage')).toBe(false);
    expect(hasRight(cashier, 'counters.verify')).toBe(false);
    // A non-Waqar revoke of counters.view still hides/refuses.
    expect(hasRight({ ...manager, revokedRights: ['counters.view'] }, 'counters.view')).toBe(false);
    // Owner never operates counters.
    const owner = { ...base, roles: ['Owner'], rights: ['*', 'counters.view', 'counters.manage'] };
    expect(hasRight(owner, 'counters.view')).toBe(false);
  });
});
