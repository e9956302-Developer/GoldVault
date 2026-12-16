import { readFileSync } from 'fs';
import { join } from 'path';
import { hasRight } from '../auth/rights';

// Manager editing a party: "Missing right: parties.edit" (owner,
// 16 Dec 2026). Existing Manager/Cashier roles on action keys held
// parties.view only. Migration 0063 grants parties.add/edit by role
// name, revokes untouched; masters manage/create holders get the
// explicit action keys their legacy right already implies.
describe('0063 grant parties.add/edit to Manager/Cashier', () => {
  const sql = readFileSync(
    join(__dirname, '../../../../db/migrations/0063_grant_parties_add_edit_manager_cashier.sql'),
    'utf8',
  );
  const seed = readFileSync(
    join(__dirname, '../../../../db/seeds/0003_role_templates.sql'),
    'utf8',
  );
  const body = sql.replace(/--.*$/gm, '');

  it('grants add/edit by role name, idempotently, revokes untouched', () => {
    expect(sql).toContain("ARRAY['parties.add', 'parties.edit']");
    expect(sql).toContain("lower(r.name) IN ('manager', 'cashier')");
    expect(sql).toContain('ON CONFLICT DO NOTHING');
    expect(body).not.toContain('employee_rights');
    expect(seed.match(/'parties\.add'/g)).toHaveLength(2);
    expect(seed.match(/'parties\.edit'/g)).toHaveLength(2);
  });

  it('masters sweep makes manage/create-implied actions explicit', () => {
    for (const k of ['parties.manage', 'parties.types.manage', 'products.manage',
      'products.categories.manage', 'counters.manage', 'openings.manage']) {
      expect(sql).toContain(`'${k}'`);
    }
    expect(sql).toContain("ARRAY['add', 'edit', 'delete', 'restore']");
  });

  it('seeded Manager can add/edit; revoke still wins', () => {
    const base: any = { roles: ['Manager'], modules: ['party_accounts'], revokedRights: [], isPlatform: false };
    const manager = { ...base, rights: ['parties.view', 'parties.add', 'parties.edit'] };
    expect(hasRight(manager, 'parties.add')).toBe(true);
    expect(hasRight(manager, 'parties.edit')).toBe(true);
    expect(hasRight(manager, 'parties.delete')).toBe(false);
    expect(hasRight({ ...manager, revokedRights: ['parties.edit'] }, 'parties.edit')).toBe(false);
  });
});
