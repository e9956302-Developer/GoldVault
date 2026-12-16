import { readFileSync } from 'fs';
import { join } from 'path';

// Migration 0051 grants Customer Visits to existing Manager/Cashier
// roles by name (owner, 16 Dec 2026). SQL is compile/test-verified
// only (no local Postgres), so assert the grant shape directly.
describe('0051 grant visits to Manager/Cashier', () => {
  const sql = readFileSync(
    join(__dirname, '../../../../db/migrations/0051_grant_visits_manager_cashier.sql'),
    'utf8',
  );
  const seed = readFileSync(
    join(__dirname, '../../../../db/seeds/0003_role_templates.sql'),
    'utf8',
  );

  it('grants Manager the full visit set, idempotently', () => {
    for (const k of ['visits.view', 'visits.add', 'visits.edit', 'visits.close', 'visits.reopen', 'visits.print', 'visits.export']) {
      expect(sql).toContain(`'${k}'`);
    }
    expect(sql).toContain("lower(r.name) = 'manager'");
    expect(sql).toContain('ON CONFLICT DO NOTHING');
  });

  it('grants Cashier view/add/close/print', () => {
    expect(sql).toContain("lower(r.name) = 'cashier'");
    expect(sql).toContain("ARRAY['visits.view','visits.add','visits.close','visits.print']");
  });

  it('never touches individual employee rights (revokes respected)', () => {
    expect(sql).not.toContain('employee_rights');
    expect(sql).not.toMatch(/DELETE|UPDATE/i);
  });

  it('role templates already carry visits for new companies', () => {
    expect(seed).toContain("'visits.view','visits.add','visits.edit','visits.close','visits.reopen','visits.print','visits.export'");
    expect(seed).toContain("'visits.view','visits.add'");
  });
});
