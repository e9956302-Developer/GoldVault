import { ForbiddenException } from '@nestjs/common';
import { AuthedUser } from './auth.types';

/** Right-prefix → module key. A right whose prefix maps to a module is
 *  refused when the company's package does not grant that module — build
 *  rule 7 (access = company grant INTERSECT role right), enforced at the
 *  one place every service already calls. Prefixes not in this map are
 *  foundation rights (counters, opening_balances, opening_stock,
 *  company_admin, dashboard, gold_rate) and are never module-gated —
 *  Opening Balances (OB) and Opening Stock (OS) stay foundation pages
 *  exactly as the combined Openings page was (owner, 17 Dec 2026):
 *  separate rights, no package widening. A company with NO module rows is
 *  a legacy/grandfathered company and is not gated (SB2 posture). */
export const RIGHT_MODULE: Record<string, string> = {
  gold_cash: 'gold_cash',
  gold_cast: 'gold_cast',
  // Cast Calculator (owner plan, 1 Jan 2027): its own grantable
  // right family inside the Gold Cast package module — no separate
  // package or price, and no package widening.
  cast_calculator: 'gold_cast',
  gold_cast_jewellery: 'gold_cast_jewellery',
  jewellery_order: 'jewellery_order',
  jewellery_receive: 'jewellery_receive',
  expenses: 'expenses',
  gold_expense: 'expenses', // legacy alias; canonical rights are expenses.* (audit 16 Dec 2026)
  gold_conversion: 'gold_conversion',
  stock_conversion: 'stock_conversion',
  hr_payroll: 'hr_payroll',
  workshop: 'workshop',
  old_gold_purchase: 'old_gold_purchase',
  // Sales + Stock Items (Tags) are separate pages/rights (owner,
  // 17 Dec 2026) inside the ONE ready_made_sales package module —
  // no package widening. Legacy ready_made_sales.* keys canonicalise
  // to sales.*/stock_items.* (below); the alias stays for any stored
  // row a pre-0070 database still holds.
  ready_made_sales: 'ready_made_sales',
  sales: 'ready_made_sales',
  stock_items: 'ready_made_sales',
  inter_branch_transfer: 'inter_branch_transfer',
  counter_transfer: 'counter_transfer',
  melting_refining: 'melting_refining',
  repair_jobs: 'repair_jobs',
  parties: 'party_accounts',
  products: 'products',
  crm: 'crm_reminders',
  attachments: 'photos_attachments',
  reports: 'reports',
  sharing: 'sharing',
  visits: 'visits',
};

/** Per-branch packages (Batch 3): the company Owner account's home
 *  branch is just the first branch, so package resolution for Owner-role
 *  accounts uses the UNION of all branch packages (company_modules /
 *  company_pages, kept in sync on every assign/change) and one branch
 *  expiring never blocks the owner. Branch staff stay home-branch gated. */
export function isOwner(user: AuthedUser): boolean {
  return (user.roles ?? []).includes('Owner');
}


/** Canonical right key (FULL AUDIT, 16 Dec 2026). The permission
 *  matrix once wrote registry page keys (party_accounts.edit,
 *  crm_reminders.*.add, workshop.job_cards.add, hr_payroll.advances
 *  .add, gold_expense.create…) that no service enforces and that
 *  slipped the package cut (their prefixes are not in RIGHT_MODULE).
 *  Writes are normalised to the API's own keys; migration 0064
 *  translates rows already stored. */
export function canonicalRightKey(key: string): string {
  const rules: [RegExp, string][] = [
    [/^party_accounts\.types\./, 'parties.types.'],
    [/^party_accounts\./, 'parties.'],
    [/^products\.products\./, 'products.'],
    // Separate Sales / Stock Items pages (owner, 17 Dec 2026): the
    // matrix page keys and every legacy combined key land on the
    // page that enforces them. ready_made_sales.tag was the tagging
    // verb -> stock_items.add (view is implied by any stock_items.*
    // right in hasRight). A combined ready_made_sales.<action> write
    // canonicalises to the Sales page; migration 0070 expands rows
    // already stored to BOTH pages where the combined grant applied.
    [/^(ready_made_sales\.(counter\.|stock_items\.)?|stock_items\.)tag$/, 'stock_items.add'],
    [/^ready_made_sales\.counter\./, 'sales.'],
    [/^ready_made_sales\.stock_items\./, 'stock_items.'],
    [/^ready_made_sales\./, 'sales.'],
    // Separate Opening Balances / Opening Stock pages (owner,
    // 17 Dec 2026): nested spellings land on their own page; a
    // combined openings.<action> write canonicalises to Opening
    // Balances here, and expandCanonicalRightKeys below expands it
    // to BOTH pages on the write paths (migration 0072 expands rows
    // already stored). opening_balance.* is the print doc-type
    // spelling of the OB page.
    [/^openings\.balance\./, 'opening_balances.'],
    [/^openings\.stock\./, 'opening_stock.'],
    [/^opening_balance\./, 'opening_balances.'],
    [/^openings\./, 'opening_balances.'],
    [/^openings$/, 'opening_balances.view'],
    [/^workshop\.(job_cards|karigar_balances|charges|loss_entries)\./, 'workshop.'],
    [/^crm_reminders\.[a-z_]+\./, 'crm.'],
    [/^photos_attachments\..*/, 'attachments.upload'],
    [/^gold_expense\./, 'expenses.'],
    [/^hr_payroll\.advances\..*/, 'hr_payroll.advance'],
    [/^hr_payroll\.bonuses\..*/, 'hr_payroll.bonus'],
    [/^hr_payroll\.attendance\..*/, 'hr_payroll.attendance'],
    [/^hr_payroll\.payroll\.post$/, 'hr_payroll.finalise'],
    [/^hr_payroll\.payroll\.approve$/, 'hr_payroll.override'],
    [/^hr_payroll\.payroll\..*/, 'hr_payroll.prepare'],
  ];
  for (const [re, to] of rules) if (re.test(key)) return key.replace(re, to);
  return key;
}

/** Every canonical key a stored/written right expands to. Only the
 *  legacy combined Openings family expands: openings.<action> (and
 *  bare openings) granted BOTH opening documents, so it becomes
 *  opening_balances.<action> + opening_stock.<action> — access
 *  preserved, never widened beyond the two pages it already opened.
 *  Nested openings.balance./openings.stock. spellings stay single.
 *  Used on the rights write paths, in computeEffectiveRights and in
 *  expandPermissionStatus so a legacy row that slips past migration
 *  0072 still grants/revokes both pages and counts stay truthful. */
export function expandCanonicalRightKeys(key: string): string[] {
  if (key === 'openings') return ['opening_balances.view', 'opening_stock.view'];
  const m = /^openings\.([a-z_]+)$/.exec(key);
  if (m) return [`opening_balances.${m[1]}`, `opening_stock.${m[1]}`];
  return [canonicalRightKey(key)];
}

export function moduleForRight(right: string): string | null {
  const prefix = canonicalRightKey(right).split('.')[0];
  return RIGHT_MODULE[prefix] ?? null;
}

/** Company Admin = management only (owner, 14/15 Dec 2026; plan
 *  goldvault-company-admin-management-only-plan.md). Management rights:
 *  company_admin, audit, dashboard, gold_rate (D1), reports (D3 — incl.
 *  stock status + receivable/payable view/export), and hr_payroll.salary
 *  only (D2 salary setup). Every other right is an OPERATION right:
 *  transactions, masters create/edit, counters, opening balances/stock, CRM, sharing,
 *  attachments, attendance/advances/bonus/payroll processing. */
export function isManagementRight(right: string): boolean {
  // Salary Setup incl. action rights hr_payroll.salary_setup.<action>
  // (Add/Edit/Delete/Print ticked separately, owner 15 Dec 2026).
  if (right === 'hr_payroll.salary' || right.startsWith('hr_payroll.salary_setup')) return true;
  // Customer Visits + Counters (owner, 16 Dec 2026): no transaction
  // pages in the Owner portal at all — visits.view/print/export and
  // every counters.* right are operations, like every transaction.
  const prefix = right.split('.')[0];
  return ['company_admin', 'audit', 'dashboard', 'gold_rate', 'reports'].includes(prefix);
}
export function isOperationRight(right: string): boolean {
  return right !== '*' && !isManagementRight(right);
}
/** An Owner (Company Admin) account never operates — even if it also
 *  holds an employee role or explicit operation rights; operations need
 *  a separate employee account. SaaS Admin (platform) is exempt: its
 *  surface is already requirePlatform-gated. */
export function isManagementOnlyAccount(user: AuthedUser): boolean {
  return !user.isPlatform && isOwner(user);
}

/** Access = company grant INTERSECT role right (build rule 7). '*' = all
 *  MANAGEMENT rights within the user's own company scope (D4) — it never
 *  grants an operation right to a non-platform account. The MODULE gate
 *  applies even to '*' holders. It disengages only when the company has
 *  no module rows at all — the platform company and legacy/grandfathered
 *  companies (SB2 posture). */
/** Effective permissions (owner plan 15 Dec 2026):
 *  (any role grants OR individually granted) AND NOT individually
 *  revoked — revoke wins over role, grant and '*'. */
export function computeEffectiveRights(
  roleRights: string[],
  overrides: { right_key: string; effect: string }[],
): { rights: string[]; revokedRights: string[] } {
  const revoked = [...new Set(overrides.filter((o) => o.effect === 'revoke')
    .flatMap((o) => expandCanonicalRightKeys(o.right_key)))];
  const rights = [...new Set([
    ...roleRights.flatMap((k) => expandCanonicalRightKeys(k)),
    ...overrides.filter((o) => o.effect === 'grant')
      .flatMap((o) => expandCanonicalRightKeys(o.right_key)),
  ])].filter((k) => k === '*' || !revoked.includes(k));
  return { rights, revokedRights: revoked };
}

export const PERMISSION_ACTIONS = ['add','edit','delete','print','view','post','return','restore','approve','export'] as const;
const CREATE_IMPLIES = ['add','edit','view','post','print','return'];

export interface PermissionStatusEntry {
  right_key: string; allowed: boolean; source: string;
  state: 'role' | 'granted' | 'revoked'; derived_from?: string;
}

/** Actual-status expansion for the Employee Permissions screen (owner,
 *  15 Dec 2026): mirrors hasRight exactly — .manage implies use/create
 *  and every action, .create implies add/edit/view/post/print/return,
 *  any held right implies .view — so nothing the employee can actually
 *  do looks unticked. Revoke wins over role, grant and derivation. */
export function expandPermissionStatus(
  roleRights: { right_key: string; role_name: string }[],
  overrides: { right_key: string; effect: string }[],
): {
  permissions: PermissionStatusEntry[];
  expanded_effective_rights: string[];
  counts: { allowed: number; granted_individually: number; revoked_individually: number; pages_with_access: number };
} {
  const revoked = new Set(overrides.filter((o) => o.effect === 'revoke')
    .flatMap((o) => expandCanonicalRightKeys(o.right_key)));
  const entries = new Map<string, PermissionStatusEntry>();
  const put = (e: PermissionStatusEntry) => {
    const prev = entries.get(e.right_key);
    // Direct grant/role beats derived; revoked always wins (applied last).
    if (!prev || (prev.derived_from && !e.derived_from)) entries.set(e.right_key, e);
  };
  const expand = (key: string, source: string, state: 'role' | 'granted') => {
    if (revoked.has(key)) return;
    put({ right_key: key, allowed: true, source, state });
    if (key === '*') return;
    const dot = key.lastIndexOf('.');
    if (dot < 0) return;
    const page = key.slice(0, dot); const suffix = key.slice(dot + 1);
    const derived: string[] = [];
    if (suffix === 'manage') derived.push(`${page}.use`, `${page}.create`, ...PERMISSION_ACTIONS.map((a) => `${page}.${a}`));
    else if (suffix === 'create') derived.push(...CREATE_IMPLIES.map((a) => `${page}.${a}`));
    if (!derived.includes(`${page}.view`)) derived.push(`${page}.view`);
    for (const d of derived) {
      if (d !== key && !revoked.has(d)) put({ right_key: d, allowed: true, source, state, derived_from: key });
    }
  };
  for (const r of roleRights) {
    for (const k of expandCanonicalRightKeys(r.right_key)) expand(k, `Role: ${r.role_name}`, 'role');
  }
  for (const o of overrides.filter((x) => x.effect === 'grant')) {
    for (const k of expandCanonicalRightKeys(o.right_key)) expand(k, 'Granted individually', 'granted');
  }
  for (const key of revoked) {
    entries.set(key, { right_key: key, allowed: false, source: 'Revoked individually', state: 'revoked' });
  }
  const permissions = [...entries.values()].sort((a, b) => a.right_key.localeCompare(b.right_key));
  const allowedEntries = permissions.filter((p) => p.allowed);
  const pageOf = (key: string) => {
    const dot = key.lastIndexOf('.');
    if (dot < 0) return key;
    const suffix = key.slice(dot + 1);
    return [...PERMISSION_ACTIONS, 'use', 'manage', 'create'].includes(suffix) ? key.slice(0, dot) : key;
  };
  return {
    permissions,
    expanded_effective_rights: allowedEntries.map((p) => p.right_key),
    counts: {
      allowed: allowedEntries.length,
      granted_individually: new Set(overrides.filter((o) => o.effect === 'grant')
        .flatMap((o) => expandCanonicalRightKeys(o.right_key))
        .filter((k) => !revoked.has(k))).size,
      revoked_individually: revoked.size,
      pages_with_access: new Set(allowedEntries.filter((p) => p.right_key !== '*').map((p) => pageOf(p.right_key))).size,
    },
  };
}

export function hasRight(user: AuthedUser, right: string): boolean {
  if (right === '*') return user.rights.includes('*');
  if ((user.revokedRights ?? []).includes(right)) return false;
  if (isOperationRight(right) && isManagementOnlyAccount(user)) return false;
  // Page key = everything before the last dot, so nested pages
  // (products.categories.add, hr_payroll.salary_setup.add) resolve
  // against their own page, not the module prefix.
  const dot = right.lastIndexOf('.');
  const prefix = dot < 0 ? right : right.slice(0, dot);
  const suffix = dot < 0 ? '' : right.slice(dot + 1);
  // Manage implies Use (D3): x.manage also grants x.create/.view/.use.
  const manageImplies = ['create', 'view', 'use'].includes(suffix)
    && user.rights.includes(`${prefix}.manage`)
    && !(user.revokedRights ?? []).includes(`${prefix}.manage`);
  // Action-based permissions (owner, 15 Dec 2026): <page>.add/edit/
  // delete/print/view/post/return/restore/approve/export ticked
  // separately. Legacy coarse rights keep working: .create implies
  // add/edit/view/post/print/return; .manage implies every action.
  // An explicit action revoke (checked above) beats both.
  const ACTIONS = ['add','edit','delete','print','view','post','return','restore','approve','export'];
  const legacyImplies = ACTIONS.includes(suffix) && (
    (user.rights.includes(`${prefix}.manage`) && !(user.revokedRights ?? []).includes(`${prefix}.manage`))
    || (['add','edit','view','post','print','return'].includes(suffix)
        && user.rights.includes(`${prefix}.create`)
        && !(user.revokedRights ?? []).includes(`${prefix}.create`))
  );
  // Matrix Add == service Create (audit 16 Dec 2026): the matrix
  // ticks <page>.add, services require <page>.create — a custom role
  // ticked Add was refused at save. The two spellings are one grant.
  // Likewise <page>.manage implies the page's legacy verbs
  // (dispatch/receive/deliver/status/tag/close/verify/send/share…)
  // exactly as it implies every action column; a revoke of the verb
  // itself (checked above) or of .manage still wins.
  const verbImplies = suffix !== 'manage' && suffix !== 'use' && (
    (suffix === 'create' && user.rights.includes(`${prefix}.add`)
      && !(user.revokedRights ?? []).includes(`${prefix}.add`))
    || (user.rights.includes(`${prefix}.manage`)
      && !(user.revokedRights ?? []).includes(`${prefix}.manage`))
  );
  // Any right on the SAME page implies view; a nested page's right
  // (products.categories.add) does not imply the parent page's view
  // (products.view) and vice versa — separate pages, separate grants
  // (owner, 15 Dec 2026).
  const viewImplies = suffix === 'view'
    && user.rights.some((k) => k.startsWith(`${prefix}.`)
      && !k.slice(prefix.length + 1).includes('.')
      && !(user.revokedRights ?? []).includes(k));
  const granted = user.rights.includes(right) || manageImplies || legacyImplies || verbImplies || viewImplies
    || (user.rights.includes('*') && (isManagementRight(right) || user.isPlatform));
  if (!granted) return false;
  const mod = moduleForRight(right);
  if (mod && user.modules && user.modules.length > 0 && !user.modules.includes(mod)) return false;
  return true;
}
export function requireRight(user: AuthedUser, right: string): void {
  if (isOperationRight(right) && isManagementOnlyAccount(user)) {
    throw new ForbiddenException('Company Admin accounts manage the company and do not run operations. Use an employee account for operations.');
  }
  if (!hasRight(user, right)) {
    const mod = moduleForRight(right);
    const held = user.rights.includes(right)
      || (user.rights.includes('*') && (isManagementRight(right) || user.isPlatform));
    if (held && mod && user.modules && user.modules.length > 0 && !user.modules.includes(mod)) {
      throw new ForbiddenException(`The ${mod} module is not in your company's package`);
    }
    throw new ForbiddenException(`Missing right: ${right}`);
  }
}

/** Route-level panel gate, run by AuthGuard on every authenticated
 *  request so read endpoints without a requireRight call are covered too.
 *  Management routes refuse plain employees without an explicit grant
 *  (company_admin.manage; audit.view for the audit log; dashboard.view
 *  for the dashboard). Operation routes refuse Owner accounts outright.
 *  Shared routes (auth, modules list, company profile, notifications,
 *  market rates) stay open to both panels; admin/* stays requirePlatform
 *  in its services. Reports, party/product VIEWING (receivable/payable +
 *  stock status, D3), gold rates (D1) and salary setup (D2) stand with
 *  the Owner; their mutations remain operations. */
const OPERATION_PREFIXES = [
  'gold-cast', 'cast-calculator', 'gold-cast-jewellery', 'jewellery-order', 'jewellery-receive',
  'old-gold-purchase', 'gold-cash', 'sales', 'stock-items', 'expenses',
  'expense-types', 'gold-expenses', 'gold-conversions', 'stock-conversions',
  'transfers', 'counter-transfers', 'melting', 'repairs', 'workshop',
  'counters', 'openings', 'opening-balances', 'opening-stock', 'sharing', 'payroll', 'visits',
];
const SHARED_PREFIXES = ['auth', 'modules', 'notifications', 'market', 'health', 'trial-requests'];

export function assertPanelAccess(user: AuthedUser, method: string, rawPath: string): void {
  const path = rawPath.replace(/^\/api\//, '').replace(/^\//, '').split('?')[0];
  // Cast Calculator is an employee operation page (owner plan,
  // 1 Jan 2027): hidden from SaaS Admin as well as from the
  // management-only Owner account (refused as an operation below).
  if (user.isPlatform && (path === 'cast-calculator' || path.startsWith('cast-calculator/'))) {
    throw new ForbiddenException('Cast Calculator is an employee operation page and is not available to SaaS Admin.');
  }
  if (user.isPlatform) return;
  const verb = (method || 'GET').toUpperCase();
  const owner = isManagementOnlyAccount(user);
  const hasManage = hasRight(user, 'company_admin.manage');
  const refuseOperation = () => {
    throw new ForbiddenException('Company Admin accounts manage the company and do not run operations. Use an employee account for operations.');
  };
  const refuseManagement = () => {
    throw new ForbiddenException('Company management is not assigned to your account.');
  };

  if (SHARED_PREFIXES.some((p) => path === p || path.startsWith(`${p}/`))) return;
  if (path === 'company/profile') return;
  // Company logo read: every signed-in user of the company sees the icon
  // beside the company name on the side menu (owner, 15 Dec 2026).
  // Upload/remove stay on the management surface below.
  if (path === 'company/logo' && verb === 'GET') return;
  if (path.startsWith('admin/')) return; // requirePlatform in services

  // Management surface.
  if (path.startsWith('company/')) {
    if (path === 'company/audit-log') {
      if (!owner && !hasRight(user, 'audit.view') && !hasManage) refuseManagement();
      return;
    }
    if (!owner && !hasManage) refuseManagement();
    return;
  }
  if (path.startsWith('dashboard')) {
    // Dashboard is a separate grantable page (owner, 15 Dec 2026):
    // dashboard.view alone decides — company_admin.manage no longer
    // substitutes (migration 0044 seeds dashboard.view to existing
    // company_admin holders so nobody loses it at deploy). Owner '*'
    // grants it as a management right; an individual revoke wins
    // even over '*', exactly like every other page.
    if (!hasRight(user, 'dashboard.view')) refuseManagement();
    return;
  }
  if (path.startsWith('print/templates')) {
    if (!owner && !hasManage) refuseManagement();
    return;
  }
  if (/^hr\/employees\/[^/]+\/salary$/.test(path) || path.startsWith('hr/salary/') || path === 'hr/salary') {
    // Salary Setup (D2) stands with the Owner; an employee needs an
    // explicit salary action right / legacy hr_payroll.salary grant —
    // the service enforces the per-action right, this gate only keeps
    // ungranted employees out of the management surface.
    const salaryGranted = hasManage || hasRight(user, 'hr_payroll.salary')
      || (user.rights ?? []).some((k) => k.startsWith('hr_payroll.salary_setup.')
        && !(user.revokedRights ?? []).includes(k));
    if (!owner && !salaryGranted) refuseManagement();
    return;
  }
  if (path === 'gold-rates' && verb !== 'GET') {
    // D1: setting the branch gold rate is a management decision.
    if (!owner && !hasManage) refuseManagement();
    return;
  }

  // Standing with the Owner (view/export): reports incl. stock status
  // and receivable/payable details (D3), gold-rate viewing (D1),
  // party/product viewing, CRM owner summary. Mutations below refuse.
  if (path.startsWith('reports/') || path === 'reports') return;
  if (path.startsWith('gold-rates')) return;
  if (path === 'crm/owner-summary' && verb === 'GET') return;
  if (['parties', 'party-types', 'products', 'product-categories'].some((p) => path === p || path.startsWith(`${p}/`))) {
    if (owner && verb !== 'GET') refuseOperation();
    return;
  }
  // Attachments: Owner reaches subscription payment/invoice proofs only;
  // the entity check itself lives in AttachmentsService.
  if (path.startsWith('attachments')) return;
  if (path.startsWith('print/')) { // transaction voucher/data print = operations
    // Visit Summary print included (owner, 16 Dec 2026): Customer
    // Visits is not in the Owner portal in any form.
    if (owner) refuseOperation();
    return;
  }
  if (path.startsWith('hr/') || path.startsWith('crm/')) {
    if (owner) refuseOperation();
    return;
  }
  // Staff counter assignment (Lane D, 24 Dec 2026) is staff
  // management from the Staff form: Company Admin may read
  // assignments/options and assign an employee's one counter.
  // Operating a counter (open/close/verify/list sessions) stays an
  // operation the Owner account is refused below.
  if (owner && hasManage && (
    (verb === 'GET' && (path === 'counters/assignments' || path === 'counters/assignment-options'))
    || (verb === 'POST' && /^counters\/[^/]+\/assign$/.test(path))
  )) return;
  if (OPERATION_PREFIXES.some((p) => path === p || path.startsWith(`${p}/`))) {
    if (owner) refuseOperation();
    return;
  }
  // Unknown route: fail closed for the management-only account.
  if (owner) refuseOperation();
}

/** Route -> action right enforcement, run by AuthGuard per request.
 *  Only mapped operation families; management/shared/platform routes
 *  keep their existing gates. Action derived from method + suffix. */
const ROUTE_RIGHT_PREFIX: Record<string, string> = {
  'gold-cast': 'gold_cast', 'cast-calculator': 'cast_calculator',
  'gold-cast-jewellery': 'gold_cast_jewellery',
  'jewellery-order': 'jewellery_order', 'jewellery-receive': 'jewellery_receive',
  'old-gold-purchase': 'old_gold_purchase',
  // 'gold-cash' deliberately unmapped: Receive/Payment are separate
  // grants (owner, 16 Dec 2026) and direction lives in the document
  // kind / request body, so GoldCashService enforces
  // gold_cash.<kind>.<action> per document (list/get included).
  // Separate pages, separate grants (owner, 17 Dec 2026): Sales
  // routes need sales.<action>, Stock Items routes stock_items.
  // <action>. The one bridge is the tag picker a sale needs
  // (assertActionAccess below): sales.create/add may read the
  // minimal picker, never the Stock Items page itself.
  sales: 'sales',
  'stock-items': 'stock_items',
  expenses: 'expenses', 'gold-expenses': 'expenses', 'expense-types': 'expenses',
  'gold-conversions': 'gold_conversion', 'stock-conversions': 'stock_conversion',
  transfers: 'inter_branch_transfer', 'counter-transfers': 'counter_transfer',
  melting: 'melting_refining', repairs: 'repair_jobs', workshop: 'workshop',
  parties: 'parties', products: 'products',
  // Party Types are a separate page (owner, 16 Dec 2026): writes need
  // parties.types.<action>, not parties rights.
  'party-types': 'parties.types',
  // Categories are a separate page (owner, 15 Dec 2026): writes need
  // products.categories.<action>, not products rights.
  'product-categories': 'products.categories',
  counters: 'counters', sharing: 'sharing',
  // Opening Balances / Opening Stock are separate pages/grants
  // (owner, 17 Dec 2026) over the one openings API family:
  // openings/balance/* needs opening_balances.<action>,
  // openings/stock/* needs opening_stock.<action> (actionForRoute
  // below). The web-route spellings map the same way.
  'opening-balances': 'opening_balances', 'opening-stock': 'opening_stock',
  crm: 'crm', // attachments gated in service (attachments.upload)
};
export function actionForRoute(method: string, rawPath: string): string | null {
  const path = rawPath.replace(/^\/api\//, '').replace(/^\//, '').split('?')[0];
  const verb = (method || 'GET').toUpperCase();
  if (path.startsWith('print/voucher/') || path.startsWith('print/data/')) {
    const doc = path.split('/')[2] ?? '';
    // Gold/Cash print direction is on the document; PrintingService
    // enforces gold_cash.<kind>.print after loading it.
    if (doc === 'gold_cash') return null;
    // Doc types whose name is not the right prefix (audit 16 Dec
    // 2026): without this map the guard demanded e.g. melting.print /
    // ready_made_sale.print, which no role holds, so the visible
    // Print button always failed. Mirrors PrintingService rights.
    const DOC_RIGHT: Record<string, string> = {
      ready_made_sale: 'sales.print',
      repair_job: 'repair_jobs.print',
      workshop_job: 'workshop.print',
      workshop_return: 'workshop.print',
      melting: 'melting_refining.print',
      expense: 'expenses.print',
      gold_expense: 'expenses.print',
      payslip: 'hr_payroll.prepare',
      visit_summary: 'visits.print',
      opening_balance: 'opening_balances.print',
      opening_stock: 'opening_stock.print',
    };
    if (DOC_RIGHT[doc]) return DOC_RIGHT[doc];
    return doc ? `${doc}.print` : null;
  }
  // Sharing (audit 16 Dec 2026): the service rights are sharing.share
  // (flag/import/grants) and sharing.manage (settings) — the generic
  // POST -> sharing.add demanded a right no template holds, so the
  // Manager's visible Flag/Import buttons always failed.
  if (path.startsWith('sharing/') && verb === 'POST') {
    if (path === 'sharing/settings') return 'sharing.manage';
    if (['sharing/flag', 'sharing/import', 'sharing/grants'].includes(path)) return 'sharing.share';
  }
  const head = path.split('/')[0];
  // Openings family: the document type in the second segment picks
  // the page grant — balance docs never ride the stock grant and
  // vice versa. A bare/unknown openings route fails closed on the
  // balances grant rather than opening either page.
  const prefix = head === 'openings'
    ? (path.split('/')[1] === 'stock' ? 'opening_stock' : 'opening_balances')
    : ROUTE_RIGHT_PREFIX[head];
  if (!prefix) return null;
  // Cast Calculator export is a GET of the filtered set, gated by
  // its own export right, not by view (owner plan, 1 Jan 2027).
  if (verb === 'GET' && path === 'cast-calculator/export') return 'cast_calculator.export';
  if (verb === 'GET') return `${prefix}.view`;
  if (verb === 'DELETE') return `${prefix}.delete`;
  if (verb === 'PATCH' || verb === 'PUT') return `${prefix}.edit`;
  if (verb === 'POST') {
    if (/\/(post|issue|dispatch|deliver|close|receive|finalise|finalize)$/.test(path)) return `${prefix}.post`;
    if (/\/return$/.test(path)) return `${prefix}.return`;
    if (/\/restore$/.test(path)) return `${prefix}.restore`;
    if (/\/(approve|verify)$/.test(path)) return `${prefix}.approve`;
    if (/\/export$/.test(path)) return `${prefix}.export`;
    if (/\/print$/.test(path)) return `${prefix}.print`;
    return `${prefix}.add`;
  }
  return null;
}
/** Transaction families whose grant makes master pickers usable
 *  (owner plan 16 Dec 2026): a transaction grant must work on its own. */
export const PICKER_OPERATION_PREFIXES = [
  'gold_cast','gold_cast_jewellery','jewellery_order','jewellery_receive',
  'gold_cash','old_gold_purchase','sales','stock_items','expenses','gold_expense',
  'gold_conversion','stock_conversion','inter_branch_transfer','counter_transfer',
  'melting_refining','repair_jobs','workshop','visits','opening_balances','opening_stock',
];
export function hasPickerOperationRight(user: AuthedUser): boolean {
  if (user.isPlatform) return true;
  if (isManagementOnlyAccount(user)) return false;
  return (user.rights ?? []).some((k) => {
    if (k === '*' || (user.revokedRights ?? []).includes(k)) return false;
    if (!PICKER_OPERATION_PREFIXES.includes(k.split('.')[0])) return false;
    if (isManagementRight(k)) return false;
    if (['visits.view', 'visits.print', 'visits.export'].includes(k)) return false; // view-only visits do not qualify
    const mod = moduleForRight(k);
    if (mod && user.modules && user.modules.length > 0 && !user.modules.includes(mod)) return false;
    return true;
  });
}
export function canUsePicker(user: AuthedUser, masterViewRight: string): boolean {
  return user.isPlatform || isManagementOnlyAccount(user)
    || hasRight(user, masterViewRight) || hasPickerOperationRight(user);
}


/** Report page read gate (audit 16 Dec 2026). Reports had NO server
 *  right check: any employee could read every report by typed API
 *  URL, and an individual revoke of reports.<page>.view was ignored
 *  (the menu even re-showed the page, since the revoked key leaves
 *  the effective list). Rule, preserving the 15 Dec legacy posture:
 *  package ceiling first; an explicit revoke wins; an employee
 *  holding ANY reports.* right needs that page's right (or the
 *  family view/use/manage); an employee holding none keeps the
 *  legacy access the Manager/Cashier templates rely on. Owner '*'
 *  stands with reports (D3). */
export const REPORT_ROUTE_PAGES: Record<string, string> = {
  'party-balances': 'reports.party_balances',
  'party-ledger': 'reports.party_ledger',
  stock: 'reports.stock_report',
  'cash-in-hand': 'reports.cash_in_hand',
  daily: 'reports.daily_summary',
  'old-gold-register': 'reports.registers',
  'sales-register': 'reports.registers',
  transfers: 'reports.registers',
  melting: 'reports.registers',
  repairs: 'reports.registers',
  expenses: 'reports.registers',
};
export function canViewReportPage(user: AuthedUser, pageKey: string): boolean {
  if (user.isPlatform) return true;
  const mods = user.modules ?? [];
  if (mods.length > 0 && !mods.includes('reports')) return false;
  const revoked = user.revokedRights ?? [];
  if (revoked.includes(`${pageKey}.view`) || revoked.includes(`${pageKey}.use`)
    || revoked.includes('reports.view') || revoked.includes('reports.use')
    || revoked.includes('reports.manage')) return false;
  if (isManagementOnlyAccount(user) || (user.rights ?? []).includes('*')) return true;
  const reportRights = (user.rights ?? []).filter((k) => k.startsWith('reports.'));
  if (reportRights.length === 0) return (user.rights ?? []).length > 0;
  return reportRights.some((k) =>
    k === pageKey || k.startsWith(`${pageKey}.`)
    || k === 'reports.view' || k === 'reports.use' || k === 'reports.manage'
    || (pageKey === 'reports.print_templates' && k.startsWith('reports.templates')));
}

export function assertActionAccess(user: AuthedUser, method: string, rawPath: string): void {
  if (user.isPlatform) return;
  const reportPath = rawPath.replace(/^\/api\//, '').replace(/^\//, '').split('?')[0];
  if ((method || 'GET').toUpperCase() === 'GET' && reportPath.startsWith('reports/')) {
    const pageKey = REPORT_ROUTE_PAGES[reportPath.split('/')[1] ?? ''];
    if (pageKey && !canViewReportPage(user, pageKey)) {
      throw new ForbiddenException(`Missing right: ${pageKey}.view`);
    }
    if (pageKey) return;
  }
  const right = actionForRoute(method, rawPath);
  if (!right) return;
  // Owner viewing parties/products (D3) and reports stay allowed;
  // panel gate already refused Owner operations.
  if (isManagementOnlyAccount(user)) return;
  // Category picker: reading the category list for the product form /
  // filter needs only products access — it does not grant category
  // management (writes above stay products.categories.<action>).
  // The deleted-categories view is management, service-enforced.
  // Suggested category code (2 letters + digit) is part of the
  // create/edit form: categories view/add/edit holders only — the
  // products.view picker exception below does not extend to it.
  if (right === 'products.categories.view'
    && rawPath.replace(/^\/api\//, '').replace(/^\//, '').split('?')[0] === 'product-categories/suggested-code') {
    if (hasRight(user, 'products.categories.view')
      || hasRight(user, 'products.categories.add')
      || hasRight(user, 'products.categories.edit')) return;
    throw new ForbiddenException('Missing right: products.categories.view');
  }
  if (right === 'products.categories.view' && hasRight(user, 'products.view')) return;
  // Party Types picker: the live type list loads the party form, so
  // parties.view / parties.manage alone may read it — that does not
  // grant Party Types management, and the deleted list stays
  // parties.types.view (service-enforced too).
  const [typesPath, typesQuery = ''] = rawPath.replace(/^\/api\//, '').replace(/^\//, '').split('?');
  if (right === 'parties.types.view' && typesPath === 'party-types'
    && !/(^|&)deleted=(1|true)(&|$)/.test(typesQuery)
    && (hasRight(user, 'parties.view') || hasRight(user, 'parties.manage'))) return;
  // Stock Items picker for a sale (owner, 17 Dec 2026): a sales-only
  // user (sales.create/add, no stock_items.*) must still pick/scan a
  // tag to sell it. GET list in picker mode and the by-tag lookup are
  // allowed on the Sales grant; the service returns minimal fields
  // there. The full Stock Items list/detail stay stock_items.view,
  // and a stock-only user gains no Sales route from this.
  const [stockPath, stockQuery = ''] = rawPath.replace(/^\/api\//, '').replace(/^\//, '').split('?');
  if ((method || 'GET').toUpperCase() === 'GET'
      && ((stockPath === 'stock-items' && /(^|&)picker=1(&|$)/.test(stockQuery))
          || /^stock-items\/by-tag\//.test(stockPath))
      && (hasRight(user, 'stock_items.view') || hasRight(user, 'sales.create') || hasRight(user, 'sales.add'))) return;
  // Picker mode (owner plan 16 Dec 2026): dropdown fields only, usable
  // with any transaction right; full lists stay behind master View.
  const [pathOnly, query = ''] = rawPath.replace(/^\/api\//, '').replace(/^\//, '').split('?');
  const pickerHeads: Record<string,string> = { parties:'parties.view', counters:'counters.view', products:'products.view' };
  const head = pathOnly.split('/')[0];
  if ((method||'GET').toUpperCase() === 'GET' && pickerHeads[head]
      && (pathOnly === head && /(^|&)picker=1(&|$)/.test(query)
          || (head === 'parties' && /^parties\/[^/]+\/balance$/.test(pathOnly)))
      && canUsePicker(user, pickerHeads[head])) return;
  if (!hasRight(user, right)) {
    throw new ForbiddenException(`Missing right: ${right}`);
  }
}
