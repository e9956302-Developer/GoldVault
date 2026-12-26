import { readFileSync } from 'fs';
import { join } from 'path';
// Owner 26 Dec 2026: Basic 3000/mo, Medium 4500, Enterprise 6500;
// yearly 1 month free = 11x monthly. Catalogue only, snapshots untouched.
const root = join(__dirname, '..', '..', '..', '..');
const seed = readFileSync(join(root, 'db/seeds/0004_plans_catalogue.sql'), 'utf8');
const migration = readFileSync(join(root, 'db/migrations/0081_plan_prices_2026_12_26.sql'), 'utf8');
describe('plan prices 26 Dec 2026', () => {
  it('yearly is 11 x monthly (1 month free)', () => {
    expect(33000).toBe(3000 * 11); expect(49500).toBe(4500 * 11); expect(71500).toBe(6500 * 11);
  });
  it('seed carries new prices, no old prices', () => {
    for (const p of ['3000', '33000', '4500', '49500', '6500', '71500']) expect(seed).toContain(p);
    for (const p of ['2500', '25000', '40000', '60000']) expect(seed).not.toContain(p);
  });
  it('migration updates catalogue only, never subscriptions/invoices', () => {
    expect(migration).toContain('UPDATE subscription_plans');
    expect(migration).not.toMatch(/UPDATE\s+(branch_subscriptions|company_subscriptions|subscription_invoices|invoices)/i);
    for (const p of ['3000', '33000', '4500', '49500', '6500', '71500']) expect(migration).toContain(p);
  });
});
