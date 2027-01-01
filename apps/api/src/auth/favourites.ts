import { AuthedUser } from './auth.types';
import { hasRight, isManagementOnlyAccount } from './rights';

/**
 * Sidebar favourites (owner plan 15 Dec 2026): an account pins up to 8
 * side-menu pages under Dashboard, per employee, server-side.
 *
 * A favourite is keyed by the menu href — the one identifier every menu
 * page has (registry page keys exist only for package pages; Masters,
 * Company and Admin pages have none). This registry mirrors the web
 * shell's navGroups + linkVisible rule so the API can grant-filter:
 * only a page the account can actually open may be pinned, and a
 * favourite whose grant is later revoked disappears from reads without
 * deleting the row (re-grant brings it back, in its old position).
 */

export const MAX_FAVOURITES = 8;

export interface FavouritePage {
  href: string;
  label: string;
  /** Package page-registry key, when the page has one. */
  page_key: string | null;
}

export const FAVOURITE_PAGES: FavouritePage[] = [
  { href: '/company', label: 'Dashboard', page_key: 'dashboard' },
  { href: '/parties', label: 'Parties', page_key: 'party_accounts' },
  { href: '/party-types', label: 'Party Types', page_key: 'party_accounts.types' },
  { href: '/products', label: 'Products', page_key: 'products.products' },
  { href: '/products/categories', label: 'Product Categories', page_key: 'products.categories' },
  { href: '/counters', label: 'Counters', page_key: null },
  { href: '/opening-balances', label: 'Opening Balances (OB)', page_key: null },
  { href: '/opening-stock', label: 'Opening Stock (OS)', page_key: null },
  { href: '/gold-cash/receive', label: 'Gold/Cash Receive', page_key: 'gold_cash.receive' },
  { href: '/gold-cash/payment', label: 'Gold/Cash Payment', page_key: 'gold_cash.payment' },
  { href: '/visits', label: 'Customer Visits', page_key: 'visits' },
  { href: '/gold-cast', label: 'Gold Cast', page_key: 'gold_cast' },
  { href: '/cast-calculator', label: 'Cast Calculator', page_key: 'gold_cast.cast_calculator' },
  { href: '/gold-cast-jewellery', label: 'Wholesale', page_key: 'gold_cast_jewellery' },
  { href: '/jewellery-order', label: 'Jewellery Order', page_key: 'jewellery_order' },
  { href: '/jewellery-receive', label: 'Jewellery Receive', page_key: 'jewellery_receive' },
  { href: '/old-gold-purchase', label: 'Old Gold Purchase', page_key: 'old_gold_purchase' },
  { href: '/sales', label: 'Sales', page_key: 'ready_made_sales.counter' },
  { href: '/stock-items', label: 'Stock Items (Tags)', page_key: 'ready_made_sales.stock_items' },
  { href: '/expenses', label: 'Expenses', page_key: 'expenses' },
  { href: '/gold-conversions', label: 'Gold Conversion', page_key: 'gold_conversion' },
  { href: '/stock-conversions', label: 'Stock Conversion', page_key: 'stock_conversion' },
  { href: '/transfers', label: 'Transfers', page_key: 'inter_branch_transfer' },
  { href: '/melting', label: 'Melting & Refining', page_key: 'melting_refining' },
  { href: '/repairs', label: 'Repair Jobs', page_key: 'repair_jobs' },
  { href: '/workshop', label: 'Workshop', page_key: 'workshop.job_cards' },
  { href: '/hr', label: 'HR & Payroll', page_key: 'hr_payroll.payroll' },
  { href: '/reports/party-balances', label: 'Party Balances', page_key: 'reports.party_balances' },
  { href: '/reports/party-ledger', label: 'Party Ledger', page_key: 'reports.party_ledger' },
  { href: '/reports/stock', label: 'Stock Report', page_key: 'reports.stock_report' },
  { href: '/reports/cash-in-hand', label: 'Cash in Hand', page_key: 'reports.cash_in_hand' },
  { href: '/reports/daily-summary', label: 'Daily Summary', page_key: 'reports.daily_summary' },
  { href: '/reports/registers', label: 'Registers', page_key: 'reports.registers' },
  { href: '/reports/print-templates', label: 'Print Templates', page_key: 'reports.print_templates' },
  { href: '/crm', label: 'CRM', page_key: 'crm_reminders.message_templates' },
  { href: '/sharing', label: 'Design Library', page_key: 'sharing' },
  { href: '/company/branches', label: 'Branches', page_key: null },
  { href: '/company/staff', label: 'Staff', page_key: null },
  { href: '/company/roles', label: 'Roles & Permissions', page_key: null },
  { href: '/company/subscription', label: 'Subscription', page_key: null },
  { href: '/company/sessions', label: 'Sessions', page_key: null },
  { href: '/company/audit-log', label: 'Audit Log', page_key: null },
  { href: '/company/branding', label: 'Profile & Branding', page_key: null },
  { href: '/admin', label: 'Dashboard', page_key: null },
  { href: '/admin/companies', label: 'Companies', page_key: null },
  { href: '/admin/branches', label: 'Branches', page_key: null },
  { href: '/admin/owner-accounts', label: 'Owner Accounts', page_key: null },
  { href: '/admin/plans', label: 'Plans', page_key: null },
  { href: '/admin/trial-requests', label: 'Trial Requests', page_key: null },
  { href: '/admin/payments', label: 'Payments', page_key: null },
  { href: '/admin/deleted', label: 'Deleted Records', page_key: null },
  { href: '/admin/accounts', label: 'SaaS Admin Accounts', page_key: null },
  { href: '/admin/login-logs', label: 'Login Logs', page_key: null },
];

const BY_HREF = new Map(FAVOURITE_PAGES.map((p) => [p.href, p]));
const BY_PAGE_KEY = new Map(
  FAVOURITE_PAGES.filter((p) => p.page_key).map((p) => [p.page_key as string, p]),
);

/** Resolve a client-supplied identifier (href, or page_key alias) to a
 *  known menu page; null when it is not a pinnable page at all. */
export function favouritePage(input: string | null | undefined): FavouritePage | null {
  if (!input) return null;
  const key = String(input).trim();
  // Legacy combined Gold/Cash pin (pre-split) resolves to Receive so an
  // existing favourite never disappears; new pins are per direction.
  if (key === '/gold-cash' || key === 'gold_cash') return BY_HREF.get('/gold-cash/receive') ?? null;
  // Legacy combined Openings pin (pre-split) resolves to Opening
  // Balances so an existing favourite never disappears; new pins are
  // per page (owner, 17 Dec 2026).
  if (key === '/openings' || key === 'openings') return BY_HREF.get('/opening-balances') ?? null;
  return BY_HREF.get(key) ?? BY_PAGE_KEY.get(key) ?? null;
}

const REPORT_PAGE_KEYS: Record<string, string> = Object.fromEntries(
  FAVOURITE_PAGES.filter((p) => p.href.startsWith('/reports/')).map((p) => [p.href, p.page_key as string]),
);

/** Pages an Owner (management-only) account may open — mirrors the web
 *  shell's MANAGEMENT_HREFS. */
const MANAGEMENT_HREFS = new Set([
  '/company', '/company/branches', '/company/staff', '/company/roles',
  '/company/subscription', '/company/sessions', '/company/audit-log',
  '/company/branding', '/hr',
  ...Object.keys(REPORT_PAGE_KEYS),
]);

const RIGHT_FAMILIES: Record<string, string[]> = {
  '/parties': ['parties'], '/counters': ['counters'],
  // Separate pages/grants (owner, 17 Dec 2026): revoking one page's
  // rights hides only that page's pin.
  '/opening-balances': ['opening_balances'], '/opening-stock': ['opening_stock'],
  '/gold-cash/receive': ['gold_cash.receive'], '/gold-cash/payment': ['gold_cash.payment'],
  '/visits': ['visits'], '/gold-cast': ['gold_cast'], '/cast-calculator': ['cast_calculator'],
  '/gold-cast-jewellery': ['gold_cast_jewellery'],
  '/jewellery-order': ['jewellery_order'], '/jewellery-receive': ['jewellery_receive'],
  '/old-gold-purchase': ['old_gold_purchase'],
  // Separate pages/grants (owner, 17 Dec 2026): revoking one page's
  // rights hides only that page's pin.
  '/sales': ['sales'], '/stock-items': ['stock_items'],
  '/expenses': ['expenses'], '/gold-conversions': ['gold_conversion'],
  '/stock-conversions': ['stock_conversion'],
  '/transfers': ['inter_branch_transfer', 'counter_transfer'],
  '/melting': ['melting_refining'], '/repairs': ['repair_jobs'],
  '/workshop': ['workshop'], '/hr': ['hr_payroll'],
  '/crm': ['crm'], '/sharing': ['sharing'],
};

const MODULES: Record<string, string[]> = {
  '/parties': ['party_accounts'], '/party-types': ['party_accounts'], '/products': ['products'],
  '/products/categories': ['products'], '/gold-cash/receive': ['gold_cash'],
  '/gold-cash/payment': ['gold_cash'],
  '/visits': ['visits', 'gold_cast', 'gold_cast_jewellery', 'gold_cash', 'jewellery_order', 'ready_made_sales'],
  '/gold-cast': ['gold_cast'], '/cast-calculator': ['gold_cast'], '/gold-cast-jewellery': ['gold_cast_jewellery'],
  '/jewellery-order': ['jewellery_order'], '/jewellery-receive': ['jewellery_receive'],
  '/old-gold-purchase': ['old_gold_purchase'], '/sales': ['ready_made_sales'],
  '/stock-items': ['ready_made_sales'],
  '/expenses': ['expenses'], '/gold-conversions': ['gold_conversion'],
  '/stock-conversions': ['stock_conversion'],
  '/transfers': ['inter_branch_transfer', 'counter_transfer'],
  '/melting': ['melting_refining'], '/repairs': ['repair_jobs'],
  '/workshop': ['workshop'], '/hr': ['hr_payroll'],
  '/crm': ['crm_reminders'], '/sharing': ['sharing'],
};

/**
 * Can this account open (and therefore pin) this menu page? Mirrors the
 * web shell's linkVisible: SaaS Admin sees Admin pages only; Dashboard
 * needs dashboard.view (revoke wins, Owner included); Owner is
 * management-only; report pages need their package page grant; Products
 * and Product Categories are separate grants; every other page needs a
 * right in its family inside the package module cut.
 */
export function canOpenFavourite(user: AuthedUser, rawHref: string): boolean {
  const href = favouritePage(rawHref)?.href ?? rawHref;
  const rights = user.rights ?? [];
  const hasFam = (...fams: string[]) =>
    rights.includes('*') || rights.some((k) => fams.some((f) => k === f || k.startsWith(`${f}.`)));

  if (user.isPlatform) return href.startsWith('/admin');
  if (href.startsWith('/admin')) return false;

  const dashboardGranted = !(user.revokedRights ?? []).includes('dashboard.view')
    && (rights.includes('dashboard.view') || rights.includes('*'));
  if (href === '/company') return dashboardGranted;

  const reportKey = REPORT_PAGE_KEYS[href];
  const reportVisible = (): boolean => {
    const pages = user.pages ?? [];
    if (pages.length > 0 && !pages.includes(reportKey)) return false;
    const mods = user.modules ?? [];
    if (mods.length > 0 && !mods.includes('reports')) return false;
    const revoked = user.revokedRights ?? [];
    if (revoked.includes(`${reportKey}.view`) || revoked.includes(`${reportKey}.use`)
      || revoked.includes('reports.view') || revoked.includes('reports.use')
      || revoked.includes('reports.manage')) return false;
    if (isManagementOnlyAccount(user) || rights.includes('*')) return true;
    const reportRights = rights.filter((k) => k.startsWith('reports.'));
    if (reportRights.length === 0) return rights.length > 0;
    return reportRights.some((k) =>
      k === reportKey || k.startsWith(`${reportKey}.`)
      || k === 'reports.view' || k === 'reports.use' || k === 'reports.manage'
      || (reportKey === 'reports.print_templates' && k.startsWith('reports.templates')));
  };

  if (isManagementOnlyAccount(user)) {
    if (!MANAGEMENT_HREFS.has(href)) return false;
    if (reportKey) return reportVisible();
    // HR stands with the Owner for Salary Setup only, inside the
    // package (shell mirrors this cut).
    if (href === '/hr') {
      const mods = user.modules ?? [];
      return mods.length === 0 || mods.includes('hr_payroll');
    }
    return true;
  }

  if (href.startsWith('/company/')) {
    if (href === '/company/sessions') return true;
    const revoked = user.revokedRights ?? [];
    const hasManage = !revoked.includes('company_admin.manage')
      && (rights.includes('company_admin.manage') || rights.includes('*'));
    if (href === '/company/audit-log') {
      return hasManage || (!revoked.includes('audit.view') && rights.includes('audit.view'));
    }
    return hasManage;
  }
  if (reportKey) return reportVisible();

  if (href === '/party-types') {
    if (!rights.some((k) => k.startsWith('parties.types.'))) return false;
  } else if (href === '/parties') {
    const party = rights.filter((k) => k.startsWith('parties.') && !k.startsWith('parties.types.'));
    if (party.length === 0 && !rights.includes('*')) return false;
  } else if (href === '/products/categories') {
    if (!rights.some((k) => k.startsWith('products.categories.'))) return false;
  } else if (href === '/products') {
    const prod = rights.filter((k) => k.startsWith('products.') && !k.startsWith('products.categories.'));
    if (prod.length === 0 && !rights.includes('*')) return false;
  } else if (href === '/gold-cash/receive' || href === '/gold-cash/payment') {
    const dir = href.endsWith('/receive') ? 'receive' : 'payment';
    const revoked = user.revokedRights ?? [];
    if (revoked.includes(`gold_cash.${dir}.use`) || revoked.includes(`gold_cash.${dir}.view`)) return false;
    const own = rights.some((k) => k.startsWith(`gold_cash.${dir}.`));
    const legacy = rights.some((k) => k.startsWith('gold_cash.')
      && !k.startsWith('gold_cash.receive.') && !k.startsWith('gold_cash.payment.'));
    if (!own && !legacy && !rights.includes('*')) return false;
  } else {
    const fams = RIGHT_FAMILIES[href];
    if (fams && !hasFam(...fams)) return false;
    if (!fams) return false; // known page with no family rule: refuse
  }

  // An explicit view revoke on Sales / Stock Items hides that page
  // (its list route refuses on the same revoke) even when sibling
  // action rights survive; the other page is untouched.
  if (href === '/sales' && (user.revokedRights ?? []).includes('sales.view')) return false;
  if (href === '/stock-items' && (user.revokedRights ?? []).includes('stock_items.view')) return false;
  if (href === '/opening-balances' && (user.revokedRights ?? []).includes('opening_balances.view')) return false;
  if (href === '/opening-stock' && (user.revokedRights ?? []).includes('opening_stock.view')) return false;

  const mods = user.modules ?? [];
  if (mods.length > 0) {
    const need = MODULES[href];
    if (need && !need.some((m) => mods.includes(m))) return false;
  }
  // Defence in depth: an explicit revoke of the page's view right hides
  // it even when a sibling right keeps the family alive.
  const page = BY_HREF.get(href);
  if (page?.page_key && (user.revokedRights ?? []).includes(`${page.page_key}.view`)
    && !hasRight(user, `${page.page_key}.view`)) {
    // Only when the revoke targets this exact page and no other right on
    // the same page survives — hasRight already accounts for derivation.
    const survivors = rights.filter((k) => k.startsWith(`${page.page_key}.`));
    if (survivors.length === 0) return false;
  }
  return true;
}
