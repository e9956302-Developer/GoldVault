import {
  ALL_PAGE_KEYS,
  MODULE_PAGES,
  allPagesForModules,
  deriveModules,
  fullyIncludedModules,
  moduleForPage,
} from './page-registry';

// The 24 registry modules, exactly as seeded (db/seeds/0001_platform_seed.sql
// + migrations 0037/0044/0049). If a module is added to the registry, it must gain a
// page entry here too — this test is the tripwire.
const REGISTRY_MODULES = [
  'dashboard',
  'gold_cast', 'gold_cast_jewellery', 'jewellery_order', 'jewellery_receive',
  'gold_cash', 'visits', 'expenses', 'gold_conversion', 'stock_conversion', 'hr_payroll',
  'workshop', 'old_gold_purchase', 'ready_made_sales', 'inter_branch_transfer',
  'party_accounts', 'counter_transfer', 'melting_refining', 'repair_jobs',
  'photos_attachments', 'crm_reminders', 'reports', 'products', 'sharing',
];

describe('page registry', () => {
  it('covers exactly the 24 registry modules, each with at least one page', () => {
    expect(Object.keys(MODULE_PAGES).sort()).toEqual([...REGISTRY_MODULES].sort());
    for (const key of REGISTRY_MODULES) {
      expect(MODULE_PAGES[key].length).toBeGreaterThan(0);
    }
  });

  it('has unique page keys and every page maps back to its module', () => {
    expect(new Set(ALL_PAGE_KEYS).size).toBe(ALL_PAGE_KEYS.length);
    for (const [moduleKey, pages] of Object.entries(MODULE_PAGES)) {
      for (const page of pages) {
        expect(moduleForPage(page.page_key)).toBe(moduleKey);
      }
    }
  });

  it('derives module grants: at least one page granted grants the module', () => {
    expect(deriveModules(['hr_payroll.payroll'])).toEqual(['hr_payroll']);
    expect(deriveModules(['gold_cast', 'reports.registers'])).toEqual(['gold_cast', 'reports']);
    // Gold/Cash split (owner, 16 Dec 2026): two pages, one module.
    expect(MODULE_PAGES.gold_cash.map((p) => p.page_key))
      .toEqual(['gold_cash.receive', 'gold_cash.payment']);
    expect(deriveModules(['gold_cash.receive'])).toEqual(['gold_cash']);
    expect(fullyIncludedModules(['gold_cash.receive'])).not.toContain('gold_cash');
    expect(allPagesForModules(['gold_cash']))
      .toEqual(['gold_cash.receive', 'gold_cash.payment']);
    expect(deriveModules([])).toEqual([]);
  });

  it('counts a module fully included only when every page is granted', () => {
    const hrAll = allPagesForModules(['hr_payroll']);
    expect(fullyIncludedModules(hrAll)).toEqual(['hr_payroll']);
    expect(fullyIncludedModules(hrAll.slice(1))).toEqual([]);
    // Cast Calculator (owner, 1 Jan 2027): Gold Cast module has two
    // pages; the Gold Cast page alone is a partial inclusion.
    expect(fullyIncludedModules(['gold_cast'])).toEqual([]);
    expect(fullyIncludedModules(['gold_cast', 'gold_cast.cast_calculator']))
      .toEqual(['gold_cast']);
  });

  it('reproduces the two Basic options at page level (owner matrix, 5 Dec 2026)', () => {
    const common = ['dashboard', 'ready_made_sales', 'old_gold_purchase', 'jewellery_receive', 'party_accounts', 'reports', 'expenses', 'counter_transfer'];
    const option1 = allPagesForModules([...common, 'gold_cash', 'gold_cast', 'products']);
    const option2 = allPagesForModules([...common, 'gold_cash', 'gold_cast_jewellery', 'jewellery_order', 'products']);
    // Option 1: Gold Cast in, Gold Cast Jewellery + Jewellery Order out.
    expect(option1).toContain('gold_cast');
    expect(option1).not.toContain('gold_cast_jewellery');
    expect(option1).not.toContain('jewellery_order');
    // Option 2: the exact reverse.
    expect(option2).not.toContain('gold_cast');
    expect(option2).toContain('gold_cast_jewellery');
    expect(option2).toContain('jewellery_order');
    // Both fully include the common modules and Products.
    for (const pages of [option1, option2]) {
      expect(fullyIncludedModules(pages)).toEqual(expect.arrayContaining([...common, 'gold_cash', 'products']));
    }
  });
});
