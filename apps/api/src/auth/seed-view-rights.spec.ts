import { readFileSync } from 'fs';
import { join } from 'path';
import { hasRight } from './rights';

// Migration 0058 seeds page .view rights where the stronger
// .manage/.create right already exists (owner, 16 Dec 2026 —
// Waqar/Manager had no Parties in the side menu). SQL is
// compile/test-verified only (no local Postgres), so assert the
// grant shape directly, plus the no-widening invariant in rights.ts.
describe('0058 seed view rights from manage/create', () => {
  const sql = readFileSync(
    join(__dirname, '../../../../db/migrations/0058_seed_view_rights_from_manage.sql'),
    'utf8',
  );
  const seed = readFileSync(
    join(__dirname, '../../../../db/seeds/0003_role_templates.sql'),
    'utf8',
  );

  it('grants parties.view to Manager and Cashier roles by name, idempotently', () => {
    expect(sql).toContain("'parties.view'");
    expect(sql).toContain("lower(r.name) IN ('manager', 'cashier')");
    expect(sql).toContain('ON CONFLICT DO NOTHING');
  });

  it('seeds <page>.view from any held <page>.manage/<page>.create', () => {
    expect(sql).toContain("regexp_replace(rr.right_key, '\\.(manage|create)$', '.view')");
    expect(sql).toContain("rr.right_key ~ '\\.(manage|create)$'");
  });

  it('never touches individual employee rights (revokes respected)', () => {
    const body = sql.replace(/--.*$/gm, '');
    expect(body).not.toContain('employee_rights');
    expect(body).not.toMatch(/DELETE|UPDATE/i);
  });

  it('role templates carry the master view rights for new companies', () => {
    for (const k of ['parties.view', 'products.view', 'products.categories.view', 'counters.view', 'opening_balances.view', 'opening_stock.view', 'crm.view', 'company_admin.view']) {
      expect(seed).toContain(`'${k}'`);
    }
  });

  it('widens nothing: .manage/.create already implied .view in the API', () => {
    const base: any = { roles: ['Manager'], modules: [], revokedRights: [], isPlatform: false };
    expect(hasRight({ ...base, rights: ['parties.manage'] }, 'parties.view')).toBe(true);
    expect(hasRight({ ...base, rights: ['gold_cast.create'] }, 'gold_cast.view')).toBe(true);
    // An individual revoke of the view right still wins after seeding.
    expect(hasRight(
      { ...base, rights: ['parties.manage', 'parties.view'], revokedRights: ['parties.view'] },
      'parties.view',
    )).toBe(false);
  });
});
