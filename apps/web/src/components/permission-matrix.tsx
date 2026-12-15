'use client';
import { useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api';

// Action-based permissions matrix (owner, 15 Dec 2026): presented like
// SaaS Admin Plans page-grants — grouped bands by area, page rows,
// action tick columns, group Include/select-all, counts, search, only
// in-package pages. ONE component for role definition (tick = granted
// to the role) and individual permissions (cell cycles From role →
// Granted → Revoked, effective result + source in the cell title).
//
// Right key scheme (assumption stated for the API lane):
// `<page_key>.<action>` — e.g. gold_cast.add, gold_cast.delete,
// ready_made_sales.counter.print. Legacy `<module>.use` /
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

function actionsForPage(pageKey: string): PermissionAction[] {
  if (pageKey.startsWith('reports.')) return REPORT;
  if (pageKey.startsWith('crm_reminders.')) return SIMPLE;
  if (pageKey.startsWith('hr_payroll.')) return [...MASTER, 'approve'];
  if (['party_accounts', 'products.categories', 'products.products', 'ready_made_sales.stock_items', 'sharing', 'photos_attachments'].includes(pageKey)) return MASTER;
  return TXN;
}

// Same bands/order as SaaS Admin Plans page-grants.
const BANDS: { name: string; pageKeys: string[] }[] = [
  { name: 'Counter & Sales', pageKeys: ['ready_made_sales.counter', 'old_gold_purchase', 'gold_cash', 'counter_transfer'] },
  { name: 'Gold Work', pageKeys: ['gold_cast', 'gold_cast_jewellery', 'jewellery_order', 'jewellery_receive', 'gold_conversion', 'melting_refining'] },
  { name: 'Workshop & Repairs', pageKeys: ['workshop.job_cards', 'workshop.karigar_balances', 'workshop.charges', 'workshop.loss_entries', 'repair_jobs'] },
  { name: 'Parties & Stock', pageKeys: ['stock_conversion', 'inter_branch_transfer', 'products.categories', 'products.products', 'ready_made_sales.stock_items', 'party_accounts'] },
  { name: 'People', pageKeys: ['hr_payroll.salary_setup', 'hr_payroll.attendance', 'hr_payroll.advances', 'hr_payroll.bonuses', 'hr_payroll.payroll'] },
  { name: 'Reports & Printing', pageKeys: ['reports.party_balances', 'reports.party_ledger', 'reports.stock_report', 'reports.cash_in_hand', 'reports.daily_summary', 'reports.registers', 'reports.print_voucher', 'reports.print_templates'] },
  { name: 'CRM Reminders', pageKeys: ['crm_reminders.message_templates', 'crm_reminders.balance_followups', 'crm_reminders.occasions', 'crm_reminders.ready_for_collection', 'crm_reminders.owner_summary'] },
  { name: 'Business', pageKeys: ['expenses', 'photos_attachments', 'sharing', 'crm_reminders.message_log'] },
];

export interface MatrixPage { page_key: string; display_name: string; module_key: string }

export function grantedPages(modules: MatrixModule[]): MatrixPage[] {
  const pages: MatrixPage[] = [];
  for (const m of modules) {
    if (!m.granted_to_company) continue;
    const list = m.pages?.length ? m.pages.filter((p) => p.granted_to_company) : [{ page_key: m.module_key, display_name: m.display_name, granted_to_company: true }];
    for (const p of list) pages.push({ page_key: p.page_key, display_name: p.display_name, module_key: m.module_key });
  }
  return pages;
}

const keyOf = (page: MatrixPage, action: string) =>
  action === 'use' || action === 'manage' ? `${page.module_key}.${action}` : `${page.page_key}.${action}`;

type Props =
  | { mode: 'role'; modules: MatrixModule[]; rights: string[]; onChange: (rights: string[]) => void }
  | {
      mode: 'individual'; modules: MatrixModule[];
      roleRights: Map<string, string[]>; // right key -> role names granting it
      overrides: { right_key: string; effect: string }[];
      onChange: (overrides: { right_key: string; effect: string }[]) => void;
    };

export function PermissionMatrix(props: Props) {
  const [query, setQuery] = useState('');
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
  const roleHas = (key: string) => props.mode === 'role' && props.rights.includes(key);
  const roleToggle = (page: MatrixPage, action: PermissionAction) => {
    if (props.mode !== 'role') return;
    const key = keyOf(page, action);
    let next = props.rights.includes(key) ? props.rights.filter((x) => x !== key) : [...props.rights, key];
    if (!props.rights.includes(key) && action !== 'use') {
      const useKey = `${page.module_key}.use`;
      if (!next.includes(useKey)) next = [...next, useKey];
    }
    if (props.rights.includes(key) && action === 'use') {
      next = next.filter((x) => x !== `${page.module_key}.manage`);
    }
    props.onChange(next);
  };
  const bandKeys = (bandPages: MatrixPage[]) =>
    [...new Set(bandPages.flatMap((p) => actionsForPage(p.page_key).map((a) => keyOf(p, a))))];
  const bandAllOn = (bandPages: MatrixPage[]) =>
    props.mode === 'role' && bandKeys(bandPages).every((k) => props.rights.includes(k));
  const bandToggleAll = (bandPages: MatrixPage[]) => {
    if (props.mode !== 'role') return;
    const keys = bandKeys(bandPages);
    props.onChange(bandAllOn(bandPages)
      ? props.rights.filter((x) => !keys.includes(x))
      : [...props.rights, ...keys.filter((k) => !props.rights.includes(k))]);
  };
  const bandCount = (bandPages: MatrixPage[]) => {
    const keys = bandKeys(bandPages);
    const on = props.mode === 'role'
      ? keys.filter((k) => props.rights.includes(k)).length
      : keys.filter((k) => effective(k).allowed).length;
    return `${on}/${keys.length}`;
  };

  // --- individual mode helpers ---
  const overrideOf = (key: string) =>
    props.mode === 'individual' ? props.overrides.find((o) => o.right_key === key)?.effect : undefined;
  const effective = (key: string): { allowed: boolean; source: string } => {
    if (props.mode !== 'individual') return { allowed: roleHas(key), source: '' };
    const ov = overrideOf(key);
    if (ov === 'revoke') return { allowed: false, source: 'Revoked individually' };
    if (ov === 'grant') return { allowed: true, source: 'Granted individually' };
    const holders = props.roleRights.get(key) ?? [];
    if (holders.length) return { allowed: true, source: `Role: ${holders.join(', ')}` };
    return { allowed: false, source: 'Not allowed' };
  };
  const cycle = (page: MatrixPage, action: PermissionAction) => {
    if (props.mode !== 'individual') return;
    const key = keyOf(page, action);
    const cur = overrideOf(key);
    const nextState = cur === undefined ? 'grant' : cur === 'grant' ? 'revoke' : undefined;
    const rest = props.overrides.filter((o) => o.right_key !== key);
    props.onChange(nextState ? [...rest, { right_key: key, effect: nextState }] : rest);
  };

  if (pages.length === 0) return <p className="gv-muted">No modules are in this company&apos;s package yet.</p>;

  return (
    <div>
      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center', marginBottom: '0.5rem' }}>
        <input
          aria-label="Search permissions"
          placeholder="Search pages…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          style={{ padding: '0.4rem', border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)', flex: '1 1 14rem' }}
        />
        {props.mode === 'individual' && (
          <span className="gv-muted">○ From role · ✓ Granted · ✕ Revoked — click a cell to change</span>
        )}
      </div>
      {visibleBands.map((band) => (
        <div key={band.name} style={{ marginBottom: '1rem' }}>
          <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', flexWrap: 'wrap', padding: '0.35rem 0.5rem', background: 'var(--gv-surface-muted, var(--gv-line))', borderRadius: 'var(--gv-radius)' }}>
            <strong>{band.name}</strong>
            <span className="gv-muted">{bandCount(band.pages)}</span>
            <span style={{ flex: 1 }} />
            {props.mode === 'role' && (
              <label style={{ display: 'flex', gap: '0.35rem', alignItems: 'center', cursor: 'pointer' }}>
                <input type="checkbox" checked={bandAllOn(band.pages)} onChange={() => bandToggleAll(band.pages)} /> Include all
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
                {band.pages.map((page) => (
                  <tr key={page.page_key}>
                    <td>{page.display_name}</td>
                    {PERMISSION_ACTIONS.map((action) => {
                      const applicable = actionsForPage(page.page_key).includes(action);
                      if (!applicable) return <td key={action} style={{ textAlign: 'center' }}><span className="gv-muted">—</span></td>;
                      const key = keyOf(page, action);
                      if (props.mode === 'role') {
                        return (
                          <td key={action} style={{ textAlign: 'center' }}>
                            <input
                              type="checkbox"
                              aria-label={`${page.display_name} ${ACTION_LABEL[action]}`}
                              checked={roleHas(key)}
                              onChange={() => roleToggle(page, action)}
                            />
                          </td>
                        );
                      }
                      const ov = overrideOf(key);
                      const eff = effective(key);
                      const symbol = ov === 'grant' ? '✓' : ov === 'revoke' ? '✕' : '○';
                      const stateLabel = ov === 'grant' ? 'Granted' : ov === 'revoke' ? 'Revoked' : 'From role';
                      return (
                        <td key={action} style={{ textAlign: 'center' }}>
                          <button
                            type="button"
                            aria-label={`${page.display_name} ${ACTION_LABEL[action]}: ${stateLabel}, ${eff.allowed ? 'Allowed' : 'Not allowed'} (${eff.source})`}
                            title={`${stateLabel} — ${eff.allowed ? 'Allowed' : 'Not allowed'} (${eff.source})`}
                            onClick={() => cycle(page, action)}
                            style={{
                              minWidth: '2rem', padding: '0.2rem 0.4rem', cursor: 'pointer',
                              border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)',
                              background: ov === 'grant' ? 'var(--gv-accent)' : ov === 'revoke' ? '#b3261e' : 'transparent',
                              color: ov ? '#fff' : eff.allowed ? 'var(--gv-accent)' : 'var(--gv-muted)',
                              fontWeight: eff.allowed ? 700 : 400,
                            }}
                          >
                            {symbol}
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
let rightsCache: Promise<string[] | null> | null = null;
export function useMyRights(): string[] | null {
  const [rights, setRights] = useState<string[] | null>(null);
  useEffect(() => {
    if (!rightsCache) {
      rightsCache = api<{ rights?: string[] }>('/auth/me').then((me) => me.rights ?? []).catch(() => null);
    }
    let alive = true;
    rightsCache.then((r) => { if (alive) setRights(r); });
    return () => { alive = false; };
  }, []);
  return rights;
}

export function hasActionRight(rights: string[] | null, pageKey: string, action: string): boolean {
  if (!rights) return true; // unknown yet — API still enforces
  if (rights.includes('*')) return true;
  const moduleKey = pageKey.split('.')[0];
  if (rights.includes(`${pageKey}.${action}`) || rights.includes(`${moduleKey}.${action}`)) return true;
  // Legacy salary right (pre action-based permissions): hr_payroll.salary
  // grants every Salary Setup action, mirroring the API's
  // requireSalaryAction — existing roles keep their buttons.
  if (pageKey === 'hr_payroll.salary_setup' && rights.includes('hr_payroll.salary')) return true;
  const hasAnyActionRight = rights.some((r) =>
    (r.startsWith(`${pageKey}.`) || r.startsWith(`${moduleKey}.`)) &&
    PERMISSION_ACTIONS.includes(r.split('.').pop() as PermissionAction) &&
    !r.endsWith('.use') && !r.endsWith('.manage'));
  if (!hasAnyActionRight) return rights.includes(`${moduleKey}.use`) || rights.includes(`${moduleKey}.manage`) || rights.length === 0;
  return false;
}
