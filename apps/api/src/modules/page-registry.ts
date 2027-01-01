/**
 * The ONE page registry (owner, 9 Dec 2026 — page-level plan grants).
 *
 * A plan grants PAGES, not whole modules. This map is the single source
 * every consumer derives from: the SaaS Admin Plans form and Details view
 * render their module tiles from it (served through GET /modules), plan
 * create/edit validates page keys against it, subscription snapshots and
 * company grants store its keys, and the web shell's bundle pages show or
 * hide their sections by it.
 *
 * A single-page module's only page key IS the module key. A bundle
 * module's pages are `<module_key>.<slug>`. A module is FULLY included in
 * a plan when all of its pages are granted, PARTIALLY included when some
 * are, and its module-level grant (plan_modules / company_modules — the
 * API package gate, build rule 7) is derived as "granted when at least
 * one of its pages is granted".
 *
 * The SQL copies of this map (migration 0038 backfill, seed 0004 tail)
 * are generated from this file — never edit them by hand.
 */
export interface ModulePage {
  page_key: string;
  display_name: string;
}

export const MODULE_PAGES: Record<string, ModulePage[]> = {
  // Dashboard (owner, 15 Dec 2026): a separate grantable page so its
  // access can be granted/revoked per role and per person like any
  // other page. It is in EVERY plan/package (foundation — never
  // module-gated in rights.ts, force-included in plan/company grants),
  // so package availability is unchanged; only the dashboard.view
  // right decides who sees it.
  dashboard: [{ page_key: 'dashboard', display_name: 'Dashboard' }],
  // Cast Calculator (owner, 1 Jan 2027): a second page in the Gold
  // Cast module — included wherever Gold Cast is, rights
  // cast_calculator.<action> decide use.
  gold_cast: [
    { page_key: 'gold_cast', display_name: 'Gold Cast' },
    { page_key: 'gold_cast.cast_calculator', display_name: 'Cast Calculator' },
  ],
  gold_cast_jewellery: [{ page_key: 'gold_cast_jewellery', display_name: 'Wholesale' }],
  jewellery_order: [{ page_key: 'jewellery_order', display_name: 'Jewellery Order' }],
  jewellery_receive: [{ page_key: 'jewellery_receive', display_name: 'Jewellery Receive' }],
  // Gold/Cash Receive and Payment are separate pages/grants (owner,
  // 16 Dec 2026): one module, two pages — a plan granting the module
  // grants both pages; role/individual rights tick each direction.
  gold_cash: [
    { page_key: 'gold_cash.receive', display_name: 'Gold/Cash Receive' },
    { page_key: 'gold_cash.payment', display_name: 'Gold/Cash Payment' },
  ],
  // Customer Visits (owner, 16 Dec 2026): grouping layer over the
  // transaction families, in EVERY plan/package like Dashboard —
  // package availability unchanged; visits.* rights decide use.
  visits: [{ page_key: 'visits', display_name: 'Customer Visits' }],
  expenses: [{ page_key: 'expenses', display_name: 'Expenses' }],
  gold_conversion: [{ page_key: 'gold_conversion', display_name: 'Gold Conversion' }],
  stock_conversion: [{ page_key: 'stock_conversion', display_name: 'Stock Conversion' }],
  hr_payroll: [
    { page_key: 'hr_payroll.salary_setup', display_name: 'Salary Setup' },
    { page_key: 'hr_payroll.attendance', display_name: 'Attendance' },
    { page_key: 'hr_payroll.advances', display_name: 'Salary Advances' },
    { page_key: 'hr_payroll.bonuses', display_name: 'Bonuses' },
    { page_key: 'hr_payroll.payroll', display_name: 'Payroll' },
  ],
  workshop: [
    { page_key: 'workshop.job_cards', display_name: 'Job Cards' },
    { page_key: 'workshop.karigar_balances', display_name: 'Karigar Balances' },
    { page_key: 'workshop.charges', display_name: 'Workshop Charges' },
    { page_key: 'workshop.loss_entries', display_name: 'Loss Entries' },
  ],
  old_gold_purchase: [{ page_key: 'old_gold_purchase', display_name: 'Old Gold Purchase' }],
  // Separate Sales / Stock Items (Tags) pages (owner, 17 Dec 2026):
  // page keys and the module key are unchanged (no package
  // widening); rights split to sales.* / stock_items.*.
  ready_made_sales: [
    { page_key: 'ready_made_sales.counter', display_name: 'Sales' },
    { page_key: 'ready_made_sales.stock_items', display_name: 'Stock Items (Tags)' },
  ],
  inter_branch_transfer: [{ page_key: 'inter_branch_transfer', display_name: 'Transfers' }],
  // Party Types (owner, 16 Dec 2026): a separate page in Party
  // Accounts, like Categories under Products — rights
  // parties.types.<action>; the page key keeps the module prefix so
  // plan grants derive the party_accounts module.
  party_accounts: [
    { page_key: 'party_accounts', display_name: 'Parties' },
    { page_key: 'party_accounts.types', display_name: 'Party Types' },
  ],
  counter_transfer: [{ page_key: 'counter_transfer', display_name: 'Counter Transfer' }],
  melting_refining: [{ page_key: 'melting_refining', display_name: 'Melting & Refining' }],
  repair_jobs: [{ page_key: 'repair_jobs', display_name: 'Repair Jobs' }],
  photos_attachments: [{ page_key: 'photos_attachments', display_name: 'Photos & CNIC attachments in documents' }],
  crm_reminders: [
    { page_key: 'crm_reminders.message_templates', display_name: 'Message Templates' },
    { page_key: 'crm_reminders.balance_followups', display_name: 'Balance Follow-ups' },
    { page_key: 'crm_reminders.occasions', display_name: 'Birthdays & Anniversaries' },
    { page_key: 'crm_reminders.ready_for_collection', display_name: 'Ready for Collection' },
    { page_key: 'crm_reminders.owner_summary', display_name: 'Owner Daily Summary' },
    { page_key: 'crm_reminders.message_log', display_name: 'Message Log' },
  ],
  reports: [
    { page_key: 'reports.party_balances', display_name: 'Party Balances' },
    { page_key: 'reports.party_ledger', display_name: 'Party Ledger' },
    { page_key: 'reports.stock_report', display_name: 'Stock Report' },
    { page_key: 'reports.cash_in_hand', display_name: 'Cash in Hand' },
    { page_key: 'reports.daily_summary', display_name: 'Daily Summary' },
    { page_key: 'reports.registers', display_name: 'Registers' },
    { page_key: 'reports.print_voucher', display_name: 'Print Voucher' },
    { page_key: 'reports.print_templates', display_name: 'Print Templates' },
  ],
  products: [
    { page_key: 'products.categories', display_name: 'Categories' },
    { page_key: 'products.products', display_name: 'Products' },
  ],
  sharing: [{ page_key: 'sharing', display_name: 'Design Library' }],
};

/** Pages granted by every plan/package, whatever else it contains. */
export const ALWAYS_GRANTED_PAGE_KEYS: string[] = ['dashboard', 'visits'];

export const MODULE_KEYS_WITH_PAGES: string[] = Object.keys(MODULE_PAGES);

export const ALL_PAGE_KEYS: string[] = Object.values(MODULE_PAGES).flatMap((pages) => pages.map((p) => p.page_key));

export function pagesForModule(moduleKey: string): ModulePage[] {
  return MODULE_PAGES[moduleKey] ?? [];
}

export function allPagesForModules(moduleKeys: string[]): string[] {
  return moduleKeys.flatMap((key) => pagesForModule(key).map((p) => p.page_key));
}

/** The module a page key belongs to: the key itself for single-page
 *  modules, the prefix before the dot for bundle pages. */
export function moduleForPage(pageKey: string): string {
  const dot = pageKey.indexOf('.');
  return dot === -1 ? pageKey : pageKey.slice(0, dot);
}

/** Module-level grant derived from page grants: a module is granted when
 *  at least one of its pages is granted. */
export function deriveModules(pageKeys: string[]): string[] {
  return [...new Set(pageKeys.map(moduleForPage))];
}

/** Modules whose EVERY page is granted. */
export function fullyIncludedModules(pageKeys: string[]): string[] {
  const granted = new Set(pageKeys);
  return MODULE_KEYS_WITH_PAGES.filter((key) => pagesForModule(key).every((p) => granted.has(p.page_key)));
}

export function isKnownPageKey(pageKey: string): boolean {
  return ALL_PAGE_KEYS.includes(pageKey);
}
