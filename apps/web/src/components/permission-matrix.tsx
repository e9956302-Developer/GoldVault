'use client';
import { useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api';
import { SummaryStrip } from './summary-strip';

// Action-based permissions matrix (owner, 15 Dec 2026): presented like
// SaaS Admin Plans page-grants — grouped bands by area, page rows,
// action tick columns, group Include/select-all, counts, search, only
// in-package pages. ONE component for role definition (tick = granted
// to the role) and individual permissions (cell cycles From role →
// Granted → Revoked, effective result + source in the cell title).
//
// Right key scheme (assumption stated for the API lane):
// `<page_key>.<action>` — e.g. gold_cast.add, gold_cast.delete,
// sales.print, stock_items.delete (Sales and Stock Items (Tags) are
// separate pages/rights since 17 Dec 2026; their plan page keys stay
// ready_made_sales.counter / .stock_items). Legacy `<module>.use` /
// `<module>.manage` remain as the first two columns; Manage implies
// Use, and ticking any action also ticks Use for that page's module.

export interface MatrixModule {
  module_key: string;
  display_name: string;
  granted_to_company: boolean;
  pages?: { page_key: string; display_name: string; granted_to_company: boolean }[];
}

export const PERMISSION_ACTIONS = [
  'use', 'manage', 'view', 'add', 'edit', 'delete', 'print', 'post', 'return', 'restore', 'approve', 'export',
] as const;
export type PermissionAction = (typeof PERMISSION_ACTIONS)[number];
const ACTION_LABEL: Record<string, string> = {
  use: 'Use', manage: 'Manage', view: 'View', add: 'Add', edit: 'Edit', delete: 'Delete',
  print: 'Print', post: 'Post', return: 'Return', restore: 'Restore', approve: 'Approve', export: 'Export',
};

const TXN: PermissionAction[] = ['use', 'manage', 'view', 'add', 'edit', 'delete', 'print', 'post', 'return', 'restore'];
const MASTER: PermissionAction[] = ['use', 'manage', 'view', 'add', 'edit', 'delete', 'restore'];
const REPORT: PermissionAction[] = ['use', 'view', 'print', 'export'];
const SIMPLE: PermissionAction[] = ['use', 'manage', 'view', 'add', 'edit', 'delete'];
// Opening Balances / Opening Stock (owner, 17 Dec 2026): separate
// pages, each with view/add/edit/delete/restore/print/export/post
// (plus the legacy use/manage columns every foundation page carries).
const OPENING: PermissionAction[] = ['use', 'manage', 'view', 'add', 'edit', 'delete', 'restore', 'print', 'export', 'post'];

// Canonical right prefix per registry page (FULL AUDIT, 16 Dec 2026).
// The matrix used to write page-key rights (party_accounts.edit,
// products.products.add, crm_reminders.*.add, workshop.job_cards.*)
// that the API never enforces (parties.edit, products.add, crm.*,
// workshop.*), so a custom role ticked here gained nothing and the
// menu stayed hidden. Every cell now writes the API's own key;
// sub-pages sharing one API family mirror the same keys, and the
// band counts dedupe distinct keys so granted never exceeds total.
export const PAGE_RIGHT_PREFIX: Record<string, string> = {
  party_accounts: 'parties',
  'party_accounts.types': 'parties.types',
  'parties.types': 'parties.types',
  'products.products': 'products',
  'ready_made_sales.counter': 'sales',
  'ready_made_sales.stock_items': 'stock_items',
  'workshop.job_cards': 'workshop',
  'workshop.karigar_balances': 'workshop',
  'workshop.charges': 'workshop',
  'workshop.loss_entries': 'workshop',
  'crm_reminders.message_templates': 'crm',
  'crm_reminders.balance_followups': 'crm',
  'crm_reminders.occasions': 'crm',
  'crm_reminders.ready_for_collection': 'crm',
  'crm_reminders.owner_summary': 'crm',
  'crm_reminders.message_log': 'crm',
  photos_attachments: 'attachments',
  // Cast Calculator registry page sits under the gold_cast module
  // (gold_cast.cast_calculator); its rights are cast_calculator.*.
  'gold_cast.cast_calculator': 'cast_calculator',
};
// Legacy single-right pages: every applicable cell is that one right
// (mirrored), except Payroll whose columns map to prepare/finalise/
// override. Gold Rate Edit is gold_rate.set; Photos is upload.
const KEY_OVERRIDES: Record<string, Record<string, string>> = {
  'hr_payroll.attendance': { use: 'hr_payroll.attendance', view: 'hr_payroll.attendance', add: 'hr_payroll.attendance', edit: 'hr_payroll.attendance' },
  'hr_payroll.advances': { use: 'hr_payroll.advance', view: 'hr_payroll.advance', add: 'hr_payroll.advance', edit: 'hr_payroll.advance', delete: 'hr_payroll.advance', restore: 'hr_payroll.advance' },
  'hr_payroll.bonuses': { use: 'hr_payroll.bonus', view: 'hr_payroll.bonus', add: 'hr_payroll.bonus', edit: 'hr_payroll.bonus', delete: 'hr_payroll.bonus', restore: 'hr_payroll.bonus' },
  'hr_payroll.payroll': { use: 'hr_payroll.prepare', view: 'hr_payroll.prepare', add: 'hr_payroll.prepare', edit: 'hr_payroll.prepare', print: 'hr_payroll.prepare', post: 'hr_payroll.finalise', approve: 'hr_payroll.override' },
  photos_attachments: { use: 'attachments.upload', view: 'attachments.upload', add: 'attachments.upload', edit: 'attachments.upload', delete: 'attachments.upload', restore: 'attachments.upload' },
  gold_rate: { view: 'gold_rate.view', edit: 'gold_rate.set' },
  sharing: { add: 'sharing.share', edit: 'sharing.share' },
  crm_reminders: { post: 'crm.send' },
};

function actionsForPage(pageKey: string): PermissionAction[] {
  // Dashboard (owner, 15 Dec 2026): its own grantable page, Use/View
  // only — both cells are the one dashboard.view grant (see keyOf).
  if (pageKey === 'dashboard') return ['use', 'view'];
  if (pageKey === 'visits') return ['use', 'manage', 'view', 'add', 'edit', 'delete', 'print', 'restore', 'export'];
  // Cast Calculator (owner, 1 Jan 2027): its own grantable family
  // under Gold Work — view/add/edit/delete/restore/print/export, no
  // Post/Return (a saved calculation posts nothing).
  if (pageKey === 'cast_calculator' || pageKey === 'gold_cast.cast_calculator') return ['use', 'manage', 'view', 'add', 'edit', 'delete', 'print', 'restore', 'export'];
  // Foundation pages (audit): not package modules, but Manager holds
  // them and a custom role must be able to grant/revoke them too.
  if (pageKey === 'counters') return MASTER;
  if (pageKey === 'opening_balances' || pageKey === 'opening_stock') return OPENING;
  if (pageKey === 'company_admin') return ['view', 'manage'];
  if (pageKey === 'audit') return ['view'];
  if (pageKey === 'gold_rate') return ['view', 'edit'];
  if (pageKey.startsWith('reports.')) return REPORT;
  if (pageKey.startsWith('crm_reminders.')) return [...SIMPLE, 'post'];
  if (pageKey === 'hr_payroll.salary_setup') return [...MASTER, 'approve'];
  if (pageKey === 'hr_payroll.attendance') return ['use', 'view', 'add', 'edit'];
  if (pageKey === 'hr_payroll.advances' || pageKey === 'hr_payroll.bonuses') return MASTER;
  if (pageKey === 'hr_payroll.payroll') return ['use', 'view', 'add', 'edit', 'print', 'post', 'approve'];
  // Sales: transaction actions + Export. Stock Items (Tags): master
  // actions + Print/Export (no Post/Return — tagging is immediate,
  // a sold tag's correction is the sale's Return).
  if (pageKey === 'ready_made_sales.counter') return [...TXN, 'export'];
  if (pageKey === 'ready_made_sales.stock_items') return [...MASTER, 'print', 'export'];
  if (['party_accounts', 'party_accounts.types', 'parties.types', 'products.categories', 'products.products', 'sharing', 'photos_attachments'].includes(pageKey)) return MASTER;
  return TXN;
}

// Same bands/order as SaaS Admin Plans page-grants.
const BANDS: { name: string; pageKeys: string[] }[] = [
  { name: 'Overview', pageKeys: ['dashboard'] },
  { name: 'Counter & Sales', pageKeys: ['visits', 'ready_made_sales.counter', 'old_gold_purchase', 'gold_cash.receive', 'gold_cash.payment', 'counter_transfer'] },
  { name: 'Gold Work', pageKeys: ['gold_cast', 'cast_calculator', 'gold_cast_jewellery', 'jewellery_order', 'jewellery_receive', 'gold_conversion', 'melting_refining'] },
  { name: 'Workshop & Repairs', pageKeys: ['workshop.job_cards', 'workshop.karigar_balances', 'workshop.charges', 'workshop.loss_entries', 'repair_jobs'] },
  { name: 'Parties & Stock', pageKeys: ['stock_conversion', 'inter_branch_transfer', 'products.categories', 'products.products', 'ready_made_sales.stock_items', 'party_accounts', 'party_accounts.types'] },
  { name: 'People', pageKeys: ['hr_payroll.salary_setup', 'hr_payroll.attendance', 'hr_payroll.advances', 'hr_payroll.bonuses', 'hr_payroll.payroll'] },
  { name: 'Reports & Printing', pageKeys: ['reports.party_balances', 'reports.party_ledger', 'reports.stock_report', 'reports.cash_in_hand', 'reports.daily_summary', 'reports.registers', 'reports.print_voucher', 'reports.print_templates'] },
  { name: 'CRM Reminders', pageKeys: ['crm_reminders.message_templates', 'crm_reminders.balance_followups', 'crm_reminders.occasions', 'crm_reminders.ready_for_collection', 'crm_reminders.owner_summary', 'crm_reminders.message_log'] },
  { name: 'Business', pageKeys: ['expenses', 'photos_attachments', 'sharing'] },
  { name: 'Company & Masters', pageKeys: ['counters', 'opening_balances', 'opening_stock', 'company_admin', 'audit', 'gold_rate'] },
];

export interface MatrixPage { page_key: string; display_name: string; module_key: string }

export function grantedPages(modules: MatrixModule[]): MatrixPage[] {
  const pages: MatrixPage[] = [];
  for (const m of modules) {
    if (!m.granted_to_company) continue;
    const list = m.pages?.length ? m.pages.filter((p) => p.granted_to_company) : [{ page_key: m.module_key, display_name: m.display_name, granted_to_company: true }];
    for (const p of list) {
      // Gold/Cash Receive and Payment are separate pages (owner,
      // 16 Dec 2026): a legacy combined gold_cash registry page
      // expands into the two direction rows until the registry split
      // lands; split pages are labelled by direction.
      if (p.page_key === 'gold_cash' && !list.some((x) => x.page_key.startsWith('gold_cash.'))) {
        pages.push(
          { page_key: 'gold_cash.receive', display_name: 'Gold/Cash Receive', module_key: m.module_key },
          { page_key: 'gold_cash.payment', display_name: 'Gold/Cash Payment', module_key: m.module_key },
        );
        continue;
      }
      if (p.page_key === 'gold_cash') continue; // split pages present — drop legacy row
      // Opening Balances and Opening Stock are separate pages (owner,
      // 17 Dec 2026): a legacy combined openings registry page expands
      // into the two rows until the registry split lands; split pages
      // are labelled by type. Never both — counts stay truthful.
      if (p.page_key === 'openings' && !list.some((x) => x.page_key === 'opening_balances' || x.page_key === 'opening_stock')) {
        pages.push(
          { page_key: 'opening_balances', display_name: 'Opening Balances (OB)', module_key: m.module_key },
          { page_key: 'opening_stock', display_name: 'Opening Stock (OS)', module_key: m.module_key },
        );
        continue;
      }
      if (p.page_key === 'openings') continue; // split pages present — drop legacy row
      pages.push({
        // Normalise the Cast Calculator registry page to its rights
        // family key so the Gold Work band and cell keys agree.
        page_key: p.page_key === 'gold_cast.cast_calculator' ? 'cast_calculator' : p.page_key,
        // Products and Product Categories are separate pages (owner,
        // 15 Dec 2026) — label the categories row by its page name.
        display_name: p.page_key === 'ready_made_sales.counter' ? 'Sales'
          : p.page_key === 'ready_made_sales.stock_items' ? 'Stock Items (Tags)'
          : p.page_key === 'products.categories' ? 'Product Categories'
          : (p.page_key === 'parties.types' || p.page_key === 'party_accounts.types') ? 'Party Types'
          : p.page_key === 'gold_cash.receive' ? 'Gold/Cash Receive'
          : p.page_key === 'gold_cash.payment' ? 'Gold/Cash Payment'
          : p.page_key === 'opening_balances' ? 'Opening Balances (OB)'
          : p.page_key === 'opening_stock' ? 'Opening Stock (OS)'
          : p.page_key === 'gold_cast.cast_calculator' ? 'Cast Calculator'
          : p.display_name,
        module_key: m.module_key,
      });
    }
  }
  // Party Types is a separate page under the party_accounts module
  // (like Product Categories under products): if the registry response
  // carries no parties.types page yet, the row still appears wherever
  // party_accounts is granted so it can be granted/revoked — the
  // rights it writes (parties.types.*) are the ones the API enforces.
  if (modules.some((m) => m.module_key === 'party_accounts' && m.granted_to_company)
    && !pages.some((p) => p.page_key === 'parties.types' || p.page_key === 'party_accounts.types')) {
    pages.push({ page_key: 'parties.types', display_name: 'Party Types', module_key: 'party_accounts' });
  }
  // Cast Calculator is included wherever the Gold Cast module is
  // included (owner, 1 Jan 2027): if the registry response carries no
  // cast_calculator page yet, the row still appears under Gold Work
  // so its rights can be granted/revoked — the keys it writes
  // (cast_calculator.*) are the ones the API enforces.
  if (modules.some((m) => m.module_key === 'gold_cast' && m.granted_to_company)
    && !pages.some((p) => p.page_key === 'cast_calculator')) {
    pages.push({ page_key: 'cast_calculator', display_name: 'Cast Calculator', module_key: 'gold_cast' });
  }
  // Dashboard is in every package (owner, 15 Dec 2026): if the registry
  // response carries no dashboard page yet, the row still appears so it
  // can be granted/revoked — the right it writes (dashboard.view) is
  // the one the API has always enforced. Only once modules have loaded,
  // so no lone Dashboard row flashes during load.
  if (modules.length > 0 && !pages.some((p) => p.page_key === 'dashboard')) {
    pages.unshift({ page_key: 'dashboard', display_name: 'Dashboard', module_key: 'dashboard' });
  }
  // Customer Visits is in every package like Dashboard; older company
  // page grants may lack the row, so it still appears for granting.
  if (modules.length > 0 && !pages.some((p) => p.page_key === 'visits')) {
    pages.push({ page_key: 'visits', display_name: 'Customer Visits', module_key: 'visits' });
  }
  // Foundation rights (audit 16 Dec 2026): counters/opening
  // balances/opening stock/company admin/audit/gold rate are not
  // package modules, so no registry row ever offered them — a custom
  // role could never be granted what the Manager template holds.
  // Always grantable, never package-cut.
  if (modules.length > 0) {
    for (const [page_key, display_name] of [
      ['counters', 'Counters'],
      ['opening_balances', 'Opening Balances (OB)'],
      ['opening_stock', 'Opening Stock (OS)'],
      ['company_admin', 'Company Admin'], ['audit', 'Audit Log'],
      ['gold_rate', 'Gold Rate'],
    ] as const) {
      if (!pages.some((p) => p.page_key === page_key)) {
        pages.push({ page_key, display_name, module_key: page_key });
      }
    }
  }
  return pages;
}

// Pages whose Use/Manage are their own grant, not the shared module
// one — Products/Product Categories (15 Dec 2026), Party Types and
// Gold/Cash Receive/Payment (16 Dec 2026) are granted separately, so
// ticking one page's Use must not grant the other.
const OWN_USE_MANAGE = new Set(['products.products', 'products.categories', 'parties.types', 'party_accounts.types', 'party_accounts', 'gold_cash.receive', 'gold_cash.payment', 'ready_made_sales.counter', 'ready_made_sales.stock_items', 'opening_balances', 'opening_stock', 'cast_calculator']);
const MODULE_RIGHT_PREFIX: Record<string, string> = {
  party_accounts: 'parties', crm_reminders: 'crm', photos_attachments: 'attachments',
};
const keyOf = (page: MatrixPage, action: string): string => {
  // Dashboard Use and View are the single dashboard.view grant.
  if (page.page_key === 'dashboard') return 'dashboard.view';
  const override = KEY_OVERRIDES[page.page_key]?.[action]
    ?? (page.page_key.startsWith('crm_reminders.') ? KEY_OVERRIDES.crm_reminders[action] : undefined);
  if (override) return override;
  const prefix = PAGE_RIGHT_PREFIX[page.page_key] ?? page.page_key;
  if ((action === 'use' || action === 'manage') && !OWN_USE_MANAGE.has(page.page_key)) {
    return `${MODULE_RIGHT_PREFIX[page.module_key] ?? page.module_key}.${action}`;
  }
  return `${prefix}.${action}`;
};

export interface ServerPermissionStatus {
  right_key: string;
  allowed: boolean;
  source: string;
  state: string; // role | granted | revoked (API may add more)
}

// --- Truthful counts (owner check, 24 Dec 2026) ---------------------
// One definition everywhere a "Permissions allowed" number is shown:
// distinct right keys the GRID can display (in-package pages plus the
// always-grantable foundation rows), effectively allowed after
// role/grant/revoke and the API's own implications (.manage => every
// action, .create => add/edit/view/post/print/return, any right on a
// page => its .view, '*' => management rights only). The API's
// counts.allowed counts every expanded stored right instead — legacy
// .create keys, non-grid verbs (workshop.charge_loss), rights outside
// the package — so Details (287) disagreed with the grid (293), the
// Manager role's 298 stored rights with its 279 grid permissions, and
// the Owner's '*' lit no cell at all. Stored-right counts are now
// labelled as stored; allowed counts come from here.
export function canonicalMatrixKey(key: string): string {
  const rules: [RegExp, string][] = [
    [/^party_accounts\.types\./, 'parties.types.'],
    [/^party_accounts\./, 'parties.'],
    [/^products\.products\./, 'products.'],
    [/^(ready_made_sales\.(counter\.|stock_items\.)?|stock_items\.)tag$/, 'stock_items.add'],
    [/^ready_made_sales\.counter\./, 'sales.'],
    [/^ready_made_sales\.stock_items\./, 'stock_items.'],
    [/^ready_made_sales\./, 'sales.'],
    [/^openings\.balance\./, 'opening_balances.'],
    [/^openings\.stock\./, 'opening_stock.'],
    [/^opening_balance\./, 'opening_balances.'],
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
/** Legacy combined Openings expands to both pages, as the API does. */
export function expandMatrixKeys(key: string): string[] {
  if (key === 'openings') return ['opening_balances.view', 'opening_stock.view'];
  const m = /^openings\.([a-z_]+)$/.exec(key);
  if (m) return [`opening_balances.${m[1]}`, `opening_stock.${m[1]}`];
  return [canonicalMatrixKey(key)];
}
/** Mirror of the API's isManagementRight: '*' grants these only. */
export function isManagementMatrixRight(key: string): boolean {
  if (key === 'hr_payroll.salary' || key.startsWith('hr_payroll.salary_setup')) return true;
  return ['company_admin', 'audit', 'dashboard', 'gold_rate', 'reports'].includes(key.split('.')[0]);
}
export function matrixRightKeys(modules: MatrixModule[]): string[] {
  return [...new Set(grantedPages(modules).flatMap((pg) =>
    actionsForPage(pg.page_key).map((a) => keyOf(pg, a))))];
}
const CREATE_IMPLIES_ACTIONS = ['add', 'edit', 'view', 'post', 'print', 'return'];
/** Why a grid key is allowed from a set of held rights, or null.
 *  Mirrors hasRight: exact, same-page .manage (every action incl.
 *  use), same-page .create, any same-page right => .view, and '*'
 *  for management rights only. Revokes are applied by the caller. */
export function derivedFromRight(key: string, held: Set<string>): string | null {
  if (held.has('*') && isManagementMatrixRight(key)) return '*';
  const dot = key.lastIndexOf('.');
  if (dot < 0) return null;
  const page = key.slice(0, dot); const action = key.slice(dot + 1);
  if (action !== 'manage' && held.has(`${page}.manage`)) return `${page}.manage`;
  if (CREATE_IMPLIES_ACTIONS.includes(action) && held.has(`${page}.create`)) return `${page}.create`;
  if (action === 'view') {
    for (const k of held) {
      if (k.startsWith(`${page}.`) && !k.slice(page.length + 1).includes('.')) return k;
    }
  }
  return null;
}
/** Distinct grid keys effectively allowed from held rights. */
export function effectiveMatrixKeys(
  modules: MatrixModule[], heldRights: string[], revokedRights: string[] = [],
): Set<string> {
  const held = new Set(heldRights.flatMap(expandMatrixKeys));
  const revoked = new Set(revokedRights.flatMap(expandMatrixKeys));
  return new Set(matrixRightKeys(modules).filter((k) =>
    !revoked.has(k) && (held.has(k) || derivedFromRight(k, held) !== null)));
}
/** Grid count from the server's per-right status (Details/save
 *  notice): allowed server keys that are grid keys, plus the
 *  management grid keys '*' grants. Same number the grid shows. */
export function serverMatrixAllowedCount(
  modules: MatrixModule[], permissions: ServerPermissionStatus[],
): number {
  const grid = new Set(matrixRightKeys(modules));
  const allowed = new Set<string>();
  for (const p of permissions) {
    for (const k of expandMatrixKeys(p.right_key)) {
      if (k === '*') {
        if (p.allowed) for (const g of grid) if (isManagementMatrixRight(g)) allowed.add(g);
      } else if (p.allowed && grid.has(k)) allowed.add(k);
      else if (!p.allowed) allowed.delete(k);
    }
  }
  return allowed.size;
}

type Props =
  | { mode: 'role'; modules: MatrixModule[]; rights: string[]; onChange: (rights: string[]) => void }
  | {
      mode: 'individual'; modules: MatrixModule[];
      roleRights: Map<string, string[]>; // right key -> role names granting it
      overrides: { right_key: string; effect: string }[];
      onChange: (overrides: { right_key: string; effect: string }[]) => void;
      /** Server truth from GET /company/staff/:id/permissions. */
      serverPermissions?: ServerPermissionStatus[];
      /** Overrides as last loaded/saved — differing cells are marked Changed. */
      baselineOverrides?: { right_key: string; effect: string }[];
      employeeName?: string;
      roleNames?: string[];
    };

export function PermissionMatrix(props: Props) {
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'allowed' | 'revoked' | 'changed'>('all');
  const pages = useMemo(() => grantedPages(props.modules), [props.modules]);
  const byKey = useMemo(() => new Map(pages.map((p) => [p.page_key, p])), [pages]);
  const bands = useMemo(() => {
    const mapped = new Set(BANDS.flatMap((b) => b.pageKeys));
    const leftover = pages.filter((p) => !mapped.has(p.page_key)).map((p) => p.page_key);
    return BANDS.map((b) => ({
      name: b.name,
      pages: [...b.pageKeys, ...(b.name === 'Business' ? leftover : [])]
        .map((k) => byKey.get(k)).filter((p): p is MatrixPage => !!p),
    })).filter((b) => b.pages.length > 0);
  }, [pages, byKey]);

  const q = query.trim().toLowerCase();
  const visibleBands = bands
    .map((b) => ({ ...b, pages: q ? b.pages.filter((p) => p.display_name.toLowerCase().includes(q) || b.name.toLowerCase().includes(q)) : b.pages }))
    .filter((b) => b.pages.length > 0);

  // --- role mode helpers ---
  const roleHeld = props.mode === 'role' ? new Set(props.rights.flatMap(expandMatrixKeys)) : new Set<string>();
  /** Checked in role mode = effectively allowed (exact, derived from
   *  .manage/.create/.view implication, or '*' management). A cell
   *  allowed only by derivation is shown checked but disabled — it is
   *  unticked by removing the deriving right, never by writing a
   *  redundant exact key the count would then double-read. */
  const roleCell = (key: string): { checked: boolean; derivedFrom: string | null } => {
    if (props.mode !== 'role') return { checked: false, derivedFrom: null };
    const derived = derivedFromRight(key, roleHeld);
    return { checked: roleHeld.has(key) || derived !== null, derivedFrom: derived };
  };
  const roleToggle = (page: MatrixPage, action: PermissionAction) => {
    if (props.mode !== 'role') return;
    const key = keyOf(page, action);
    let next = props.rights.includes(key) ? props.rights.filter((x) => x !== key) : [...props.rights, key];
    if (!props.rights.includes(key) && action !== 'use' && page.page_key !== 'dashboard'
      && actionsForPage(page.page_key).includes('use')) {
      const useKey = keyOf(page, 'use');
      if (useKey !== key && !next.includes(useKey)) next = [...next, useKey];
    }
    if (props.rights.includes(key) && action === 'use') {
      next = next.filter((x) => x !== keyOf(page, 'manage'));
    }
    props.onChange(next);
  };
  const bandKeys = (bandPages: MatrixPage[]) =>
    [...new Set(bandPages.flatMap((p) => actionsForPage(p.page_key).map((a) => keyOf(p, a))))];
  const bandAllOn = (bandPages: MatrixPage[]) =>
    props.mode === 'role' && bandKeys(bandPages).every((k) => roleCell(k).checked);
  const bandToggleAll = (bandPages: MatrixPage[]) => {
    if (props.mode !== 'role' || roleHeld.has('*')) return;
    const keys = bandKeys(bandPages);
    props.onChange(bandAllOn(bandPages)
      ? props.rights.filter((x) => !keys.includes(x))
      : [...props.rights, ...keys.filter((k) => !props.rights.includes(k))]);
  };
  // Section counts partition the distinct grid keys: a key shared by
  // pages in two sections is counted in the FIRST section only, so
  // the section numerators always sum to the header "Permissions
  // allowed" and the denominators to its total (Waqar header 283 vs
  // sections 287, 24 Dec 2026 — Message Log sat in Business while its
  // crm.* keys counted again under CRM Reminders; it now sits with
  // its module). Counts use the full bands, never the search view.
  const bandCountKeys = (() => {
    const seen = new Set<string>();
    const byBand = new Map<string, string[]>();
    for (const band of bands) {
      const keys = bandKeys(band.pages).filter((k) => !seen.has(k));
      keys.forEach((k) => seen.add(k));
      byBand.set(band.name, keys);
    }
    return byBand;
  })();
  const bandCount = (bandName: string) => {
    const keys = bandCountKeys.get(bandName) ?? [];
    // Count distinct effectively-allowed grid keys in BOTH modes:
    // cells sharing one key (Dashboard Use/View, shared module
    // Use/Manage) must not push the numerator past the deduped total
    // ("25 of 24" class, 16 Dec 2026), and derived/'*' cells count
    // exactly as they display (24 Dec 2026).
    const on = props.mode === 'role'
      ? keys.filter((k) => roleCell(k).checked).length
      : keys.filter((k) => effective(k).allowed).length;
    return `${on}/${keys.length}`;
  };

  // --- individual mode helpers ---
  const overrideOf = (key: string) =>
    props.mode === 'individual'
      ? props.overrides.find((o) => expandMatrixKeys(o.right_key).includes(key))?.effect
      : undefined;
  const isChanged = (key: string) => {
    if (props.mode !== 'individual' || !props.baselineOverrides) return false;
    return overrideOf(key) !== props.baselineOverrides
      .find((o) => expandMatrixKeys(o.right_key).includes(key))?.effect;
  };
  const overridesUnchanged = props.mode === 'individual' && !!props.baselineOverrides
    && JSON.stringify(props.overrides.map((o) => `${canonicalMatrixKey(o.right_key)}:${o.effect}`).sort())
      === JSON.stringify(props.baselineOverrides.map((o) => `${canonicalMatrixKey(o.right_key)}:${o.effect}`).sort());
  // Held rights by canonical key -> source label, for derivation when
  // the server status is stale (roles ticked differently, overrides
  // edited): role rights + individual grants, revokes removed.
  const heldSources = new Map<string, string>();
  if (props.mode === 'individual') {
    for (const [k, holders] of props.roleRights) {
      for (const ck of expandMatrixKeys(k)) heldSources.set(ck, `Role: ${holders.join(', ')}`);
    }
    for (const o of props.overrides) {
      for (const ck of expandMatrixKeys(o.right_key)) {
        if (o.effect === 'grant') heldSources.set(ck, 'Granted individually');
        else heldSources.delete(ck);
      }
    }
  }
  const effective = (key: string): { allowed: boolean; source: string } => {
    if (props.mode !== 'individual') return { allowed: roleCell(key).checked, source: '' };
    const ov = overrideOf(key);
    if (ov === 'revoke') return { allowed: false, source: 'Revoked individually' };
    if (ov === 'grant') return { allowed: true, source: 'Granted individually' };
    // Server truth, exact key only, while nothing has been edited:
    // deriving beyond it invented view rights across module prefixes
    // the API never grants (grid 293 vs server 287, 24 Dec 2026).
    // '*' expands to management grid keys, as hasRight enforces.
    if (props.serverPermissions && overridesUnchanged) {
      const exact = props.serverPermissions.find((x) => expandMatrixKeys(x.right_key).includes(key));
      if (exact) return { allowed: exact.allowed, source: exact.source };
      const star = props.serverPermissions.find((x) => x.right_key === '*' && x.allowed);
      if (star && isManagementMatrixRight(key)) return { allowed: true, source: 'All rights (*) — management' };
      return { allowed: false, source: 'Not allowed' };
    }
    const exactSource = heldSources.get(key);
    if (exactSource) return { allowed: true, source: exactSource };
    const derived = derivedFromRight(key, new Set(heldSources.keys()));
    if (derived === '*') return { allowed: true, source: 'All rights (*) — management' };
    if (derived) return { allowed: true, source: heldSources.get(derived) ?? 'Role' };
    return { allowed: false, source: 'Not allowed' };
  };
  const cycle = (page: MatrixPage, action: PermissionAction) => {
    if (props.mode !== 'individual') return;
    const key = keyOf(page, action);
    const cur = overrideOf(key);
    // First click flips the effective state: an allowed cell (role,
    // derived or '*') is revoked, a denied cell is granted; clicking
    // an override removes it, back to the role/'*' result.
    const nextState = cur !== undefined ? undefined : effective(key).allowed ? 'revoke' : 'grant';
    const rest = props.overrides.filter((o) => !expandMatrixKeys(o.right_key).includes(key));
    props.onChange(nextState ? [...rest, { right_key: key, effect: nextState }] : rest);
  };

  if (pages.length === 0) return <p className="gv-muted">No modules are in this company&apos;s package yet.</p>;

  return (
    <div>
      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center', marginBottom: '0.5rem' }}>
        <input
          type="search"
          aria-label="Search permissions"
          placeholder="Search pages…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          style={{ padding: '0.4rem', border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)', flex: '1 1 14rem' }}
        />
        {props.mode === 'individual' && (
          <span className="gv-muted">✓ Allowed · ✕ Revoked · — Not allowed — click a cell to change</span>
        )}
      </div>
      {props.mode === 'individual' && (() => {
        const allKeys = [...new Set(pages.flatMap((pg) => actionsForPage(pg.page_key).map((a) => keyOf(pg, a))))];
        const allowedCount = allKeys.filter((k) => effective(k).allowed).length;
        const pagesWithAccess = pages.filter((pg) => actionsForPage(pg.page_key).some((a) => effective(keyOf(pg, a)).allowed)).length;
        return (
          <>
            <SummaryStrip items={[
              { label: 'Employee', value: props.employeeName ?? '—' },
              { label: 'Roles', value: (props.roleNames ?? []).join(', ') || 'None' },
              { label: 'Permissions allowed', value: allowedCount, tone: 'activate' },
              { label: 'Granted individually', value: new Set(props.overrides.filter((o) => o.effect === 'grant').flatMap((o) => expandMatrixKeys(o.right_key))).size, tone: 'permissions' },
              { label: 'Revoked individually', value: new Set(props.overrides.filter((o) => o.effect === 'revoke').flatMap((o) => expandMatrixKeys(o.right_key))).size, tone: 'delete' },
              { label: 'Pages with access', value: pagesWithAccess },
            ]} />
            <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', margin: '0.5rem 0' }} role="group" aria-label="Permission status filter">
              {([['all', 'All'], ['allowed', 'Allowed only'], ['revoked', 'Revoked only'], ['changed', 'Changed']] as const).map(([v, label]) => (
                <button key={v} type="button" className={statusFilter === v ? 'gv-btn' : 'gv-btn-secondary'}
                  style={{ width: 'auto' }} aria-pressed={statusFilter === v} onClick={() => setStatusFilter(v)}>{label}</button>
              ))}
            </div>
          </>
        );
      })()}
      {visibleBands.map((band) => (
        <div key={band.name} style={{ marginBottom: '1rem' }}>
          <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', flexWrap: 'wrap', padding: '0.35rem 0.5rem', background: 'var(--gv-surface-muted, var(--gv-line))', borderRadius: 'var(--gv-radius)' }}>
            <strong>{band.name}</strong>
            <span className="gv-muted">{bandCount(band.name)}</span>
            <span style={{ flex: 1 }} />
            {props.mode === 'role' && (
              <label style={{ display: 'flex', gap: '0.35rem', alignItems: 'center', cursor: 'pointer' }}>
                <input type="checkbox" checked={bandAllOn(band.pages)} disabled={roleHeld.has('*')} onChange={() => bandToggleAll(band.pages)} /> Include all
              </label>
            )}
          </div>
          <div className="gv-table-wrap">
            <table className="gv-table" style={{ width: '100%' }}>
              <thead>
                <tr>
                  <th>Page</th>
                  {PERMISSION_ACTIONS.map((a) => <th key={a} style={{ textAlign: 'center' }}>{ACTION_LABEL[a]}</th>)}
                </tr>
              </thead>
              <tbody>
                {band.pages.filter((page) => {
              if (props.mode !== 'individual' || statusFilter === 'all') return true;
              return actionsForPage(page.page_key).some((a) => {
                const k = keyOf(page, a);
                if (statusFilter === 'allowed') return effective(k).allowed;
                if (statusFilter === 'revoked') return overrideOf(k) === 'revoke';
                return isChanged(k);
              });
            }).map((page) => (
                  <tr key={page.page_key}>
                    <td>{page.display_name}</td>
                    {PERMISSION_ACTIONS.map((action) => {
                      const applicable = actionsForPage(page.page_key).includes(action);
                      if (!applicable) return <td key={action} style={{ textAlign: 'center' }}><span className="gv-muted">—</span></td>;
                      const key = keyOf(page, action);
                      if (props.mode === 'role') {
                        const cell = roleCell(key);
                        const derivedOnly = cell.checked && cell.derivedFrom !== null;
                        return (
                          <td key={action} style={{ textAlign: 'center' }}>
                            <input
                              type="checkbox"
                              aria-label={`${page.display_name} ${ACTION_LABEL[action]}${derivedOnly ? ` (allowed by ${cell.derivedFrom === '*' ? 'all rights (*) — management' : cell.derivedFrom})` : ''}`}
                              title={derivedOnly
                                ? cell.derivedFrom === '*'
                                  ? 'Allowed by * (all rights) — management only'
                                  : `Allowed by ${cell.derivedFrom}`
                                : undefined}
                              checked={cell.checked}
                              disabled={derivedOnly || roleHeld.has('*')}
                              onChange={() => roleToggle(page, action)}
                            />
                          </td>
                        );
                      }
                      const ov = overrideOf(key);
                      const eff = effective(key);
                      const changed = isChanged(key);
                      const stateLabel = ov === 'grant' ? 'Granted' : ov === 'revoke' ? 'Revoked' : 'From role';
                      const statusText = ov === 'revoke' ? '✕ Revoked' : eff.allowed ? '✓ Allowed' : '— Not allowed';
                      return (
                        <td key={action} style={{ textAlign: 'center' }}>
                          <button
                            type="button"
                            aria-label={`${page.display_name} ${ACTION_LABEL[action]}: ${stateLabel}, ${eff.allowed ? 'Allowed' : 'Not allowed'} (${eff.source})${changed ? ', Changed' : ''}`}
                            title={`${stateLabel} — ${eff.allowed ? 'Allowed' : 'Not allowed'} (${eff.source})`}
                            onClick={() => cycle(page, action)}
                            style={{
                              minWidth: '4.75rem', padding: '0.25rem 0.35rem', cursor: 'pointer',
                              border: changed ? '2px dashed #b26a00' : '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)',
                              background: ov === 'grant' ? 'var(--gv-accent)' : ov === 'revoke' ? '#b3261e' : eff.allowed ? 'color-mix(in srgb, var(--gv-accent) 14%, transparent)' : 'transparent',
                              color: ov === 'grant' ? 'var(--gv-accent-ink)' : ov === 'revoke' ? '#fff' : eff.allowed ? 'var(--gv-accent-strong)' : 'var(--gv-muted)',
                              fontWeight: eff.allowed || ov === 'revoke' ? 700 : 400,
                              fontSize: '0.72rem', lineHeight: 1.25, whiteSpace: 'normal',
                            }}
                          >
                            {statusText}
                            {(eff.allowed || ov === 'revoke') && eff.source && eff.source !== 'Not allowed' && (
                              <span style={{ display: 'block', fontWeight: 400, fontSize: '0.65rem' }}>{eff.source}</span>
                            )}
                            {changed && <span style={{ display: 'block', fontWeight: 700, fontSize: '0.65rem' }}>Changed</span>}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ))}
      {visibleBands.length === 0 && <p className="gv-muted">No pages match.</p>}
    </div>
  );
}

// --- Action-button visibility -------------------------------------------
// Buttons for an action are hidden when the account does not hold that
// action permission for the page. Legacy accounts holding only
// `<module>.use`/`.manage` (no action rights at all for the module)
// keep seeing buttons — action rights narrow, they do not break
// existing roles. Owner `*` sees everything management-side.
let rightsCache: Promise<{ rights: string[]; revoked: string[]; roles: string[] } | null> | null = null;
function loadMyRights() {
  if (!rightsCache) {
    rightsCache = api<{ rights?: string[]; revokedRights?: string[]; roles?: string[] }>('/auth/me')
      .then((me) => ({ rights: me.rights ?? [], revoked: me.revokedRights ?? [], roles: me.roles ?? [] }))
      .catch(() => null);
  }
  return rightsCache;
}
export function useMyRights(): string[] | null {
  const [rights, setRights] = useState<string[] | null>(null);
  useEffect(() => {
    let alive = true;
    loadMyRights().then((r) => { if (alive) setRights(r?.rights ?? null); });
    return () => { alive = false; };
  }, []);
  return rights;
}
/** Individual revokes (revoke wins over role, grant and '*'): button
 *  visibility must hide a revoked action even for a '*' holder. */
export function useMyRevokedRights(): string[] {
  const [revoked, setRevoked] = useState<string[]>([]);
  useEffect(() => {
    let alive = true;
    loadMyRights().then((r) => { if (alive) setRevoked(r?.revoked ?? []); });
    return () => { alive = false; };
  }, []);
  return revoked;
}
/** Role names of the signed-in account (null until loaded) — e.g. to
 *  keep operation links out of the Owner (Company Admin) portal. */
export function useMyRoles(): string[] | null {
  const [roles, setRoles] = useState<string[] | null>(null);
  useEffect(() => {
    let alive = true;
    loadMyRights().then((r) => { if (alive) setRoles(r?.roles ?? null); });
    return () => { alive = false; };
  }, []);
  return roles;
}

/** True when this page's action is individually revoked (revoke wins
 * over role, grant and '*'), resolving the page's right prefix the
 * same way hasActionRight does. */
export function isActionRevoked(pageKey: string, action: string, revoked: string[] = []): boolean {
  const prefix = PAGE_RIGHT_PREFIX[pageKey] ?? pageKey;
  return revoked.includes(`${prefix}.${action}`);
}

export function hasActionRight(
  rights: string[] | null, pageKey: string, action: string, revoked: string[] = [],
): boolean {
  if (!rights) return true; // unknown yet — API still enforces
  // Page keys that differ from their right prefix: one canonical map
  // shared with the matrix cells above (audit 16 Dec 2026), plus the
  // HR legacy pages whose buttons ride single rights.
  const prefix = PAGE_RIGHT_PREFIX[pageKey] ?? pageKey;
  // Button verbs that map onto a permission action (Rename = PATCH).
  const permAction = action === 'rename' ? 'edit' : action;
  // Revoke wins over everything, '*' included (API hasRight parity).
  if (revoked.includes(`${prefix}.${permAction}`)) return false;
  if (rights.includes('*')) return true;
  // Legacy single-right pages: the button rides that right.
  const legacy = KEY_OVERRIDES[pageKey]?.[permAction];
  if (legacy && rights.includes(legacy) && !revoked.includes(legacy)) return true;
  if (pageKey.startsWith('hr_payroll.') && pageKey !== 'hr_payroll.salary_setup'
    && rights.includes('hr_payroll.manage')) return true;
  if (rights.includes(`${prefix}.${permAction}`)) return true;
  // Mirror API implications (rights.ts hasRight): .manage implies
  // every action; .create implies add/edit/view/post/print/return.
  // A seeded .view must not hide buttons the API would allow.
  if (rights.includes(`${prefix}.manage`) && !revoked.includes(`${prefix}.manage`)) return true;
  if (['add', 'edit', 'view', 'post', 'print', 'return'].includes(permAction)
    && rights.includes(`${prefix}.create`) && !revoked.includes(`${prefix}.create`)) return true;
  if (permAction === 'view' && rights.some((r) => r.startsWith(`${prefix}.`)
    && !r.slice(prefix.length + 1).includes('.'))) return true;
  // Legacy salary right (pre action-based permissions): hr_payroll.salary
  // grants every Salary Setup action, mirroring the API's
  // requireSalaryAction — existing roles keep their buttons.
  if (pageKey === 'hr_payroll.salary_setup' && rights.includes('hr_payroll.salary')) return true;
  const hasAnyActionRight = rights.some((r) =>
    r.startsWith(`${prefix}.`) &&
    !r.slice(prefix.length + 1).includes('.') &&
    PERMISSION_ACTIONS.includes(r.split('.').pop() as PermissionAction));
  if (!hasAnyActionRight) return rights.includes(`${prefix}.use`) || rights.includes(`${prefix}.manage`) || rights.length === 0;
  return false;
}
