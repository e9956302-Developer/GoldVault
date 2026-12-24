'use client';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useCompanyPages, sectionVisible } from '@/components/use-company-pages';
import { useShortcutKeys, focusSearchField } from '@/components/shortcut-keys';
import { WaitState } from '@/components/vault-wheel';
import {
  NO_BRANCH_MESSAGE, isManagementAccount, preferredBranchId, type MeBranchInfo,
} from '@/lib/assigned-branch';

export { NO_BRANCH_MESSAGE };

// Shared pieces for the separate report pages (owner, 15 Dec 2026 —
// plan goldvault-report-pages-plan.md). Split from the old combined
// /reports page: same API responses, same figures, nothing invented.
// Every figure is read-only — corrections happen in the transaction
// modules, never here. Positive party balances mean the party owes
// the shop (receivable).

export interface Branch { id: string; name: string; code: string; is_opened: boolean }
export interface PartyOpt { id: string; party_code?: string | null; name: string; mobile: string | null }

export interface CounterBalanceRow {
  counter_id: string | null; counter_name: string | null;
  branch_id: string | null; branch_name: string | null;
  gold_balance: string; amount_balance: string;
}
export interface ReportCounter {
  id: string; branch_id: string; name: string; branch_name: string;
}
export interface BalanceRow {
  id: string; party_code?: string | null; name: string; mobile: string | null;
  is_customer: boolean; is_vendor: boolean; is_refiner: boolean; is_bullion_dealer: boolean;
  gold_balance: string; amount_balance: string;
  counters?: CounterBalanceRow[];
  counter_gold_balance?: string | null;
  counter_amount_balance?: string | null;
}
export interface LedgerEntry {
  id: string; entity_table: string; entity_id: string; document_no: string | null;
  doc_date: string; d_gold: string; d_amount: string; running_gold: string; running_amount: string;
  visit_id?: string | null; visit_no?: string | null;
}
export interface LedgerResult {
  party: { id: string; party_code?: string | null; name: string }; from: string; to: string;
  opening: { gold: string; amount: string }; closing: { gold: string; amount: string };
  entries: LedgerEntry[];
}
export interface StockResult {
  branchId: string;
  counterId?: string | null;
  stock: {
    product_id: string; product_name: string; qty: string; weight: string;
    branch_qty?: string; branch_weight?: string;
    counter_breakdown?: { counter_id: string | null; counter_name: string | null; qty: string; weight: string }[];
  }[];
  inTransit: { product_id: string; product_name: string; qty: string; weight: string }[];
}
export interface CashResult {
  branchId: string;
  counters: {
    session_id: string; counter_name: string; opened_at: string;
    opening_gold: string; opening_cash: string; movements_gold: string; movements_cash: string;
    expected_gold: string; expected_cash: string;
  }[];
  totals: { expectedGold: string; expectedCash: string };
}
export interface DailyResult {
  branchId: string; date: string;
  families: { family: string; n: string; amount_delta?: string; gold_delta?: string }[];
}
export interface ExpenseResult {
  detail: any[];
  summary: { expense_type_name: string | null; n: string; total_amount: string; total_gold: string }[];
}
export interface TemplateRow {
  id: string; company_id: string | null; doc_type: string; name: string;
  html_body: string; css: string; paper_size: string; is_active: boolean;
  created_at: string; updated_at: string;
  branch_id?: string | null; branch_name?: string | null; created_by?: string | null;
  delete_reason?: string | null;
}

export const VOUCHER_TYPES: { value: string; label: string }[] = [
  { value: 'gold_cast', label: 'Gold Cast' },
  { value: 'gold_cast_jewellery', label: 'Wholesale' },
  { value: 'jewellery_order', label: 'Jewellery Order' },
  { value: 'jewellery_receive', label: 'Jewellery Receive' },
  { value: 'gold_cash', label: 'Gold / Cash' },
  { value: 'old_gold_purchase', label: 'Old Gold Purchase' },
  { value: 'ready_made_sale', label: 'Ready-made Sale' },
  { value: 'repair_job', label: 'Repair Job' },
  { value: 'workshop_job', label: 'Workshop Job' },
  { value: 'workshop_return', label: 'Workshop Return' },
  { value: 'melting', label: 'Melting & Refining' },
  { value: 'payslip', label: 'Payslip (doc id = payroll line id)' },
];
export const voucherLabel = (v: string) => VOUCHER_TYPES.find((t) => t.value === v)?.label ?? v;

export const selectStyle: React.CSSProperties = { padding: '0.55rem 0.7rem', border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)', width: '100%', background: 'var(--gv-surface)', color: 'var(--gv-ink)', fontSize: '1rem' };
export const badgeStyle: React.CSSProperties = { display: 'inline-block', fontSize: '0.8rem', padding: '0.1rem 0.55rem', border: '1px solid var(--gv-line)', borderRadius: '999px', whiteSpace: 'nowrap' };
export const filterGrid: React.CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(13rem, 100%), 1fr))', gap: '0 1rem', alignItems: 'end' };

export function fmtDate(s: string | null | undefined): string {
  if (!s) return '—';
  const d = new Date(`${String(s).slice(0, 10)}T00:00:00`);
  return Number.isNaN(d.getTime()) ? String(s).slice(0, 10) : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}
export function fmtDateTime(s: string | null | undefined): string {
  if (!s) return '—';
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? String(s) : d.toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}
export function fmtGold(v: string | number | null | undefined): string {
  if (v === null || v === undefined) return '—';
  return Number(v).toLocaleString('en-PK', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
}
export function fmtGold4(v: string | number | null | undefined): string {
  if (v === null || v === undefined) return '—';
  return Number(v).toLocaleString('en-PK', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
}
export function fmtRs(v: string | number | null | undefined): string {
  if (v === null || v === undefined) return '—';
  return Number(v).toLocaleString('en-PK', { minimumFractionDigits: 0, maximumFractionDigits: 0 });
}
export function fmtQty(v: string | number | null | undefined): string {
  if (v === null || v === undefined) return '—';
  return Number(v).toLocaleString('en-PK', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
}
export function today(): string { return new Date().toLocaleDateString('en-CA'); }
export function monthStart(): string { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`; }
export function docNo(r: any): string { return r.company_doc_no ?? '—'; }
export function statusLabel(s: string): string { return String(s ?? '').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()); }
/** Gold + cash pair as one summary-card figure. */
export function fmtPair(gold: number, cash: number): string {
  return `${fmtGold(gold)} g · Rs ${fmtRs(cash)}`;
}

/**
 * Branch list from the company profile. Single-branch employee (owner
 * ruling, 16 Dec 2026): branch staff are fixed to their one branch —
 * branchId is that branch and pages show it as a label, never a
 * picker. Company Admin (Owner) keeps branch selection for reporting
 * across branches (first branch preselected, as before).
 */
export function useBranches(onError: (err: any) => void) {
  const [branches, setBranches] = useState<Branch[]>([]);
  const [branchId, setBranchId] = useState('');
  const [isManagement, setIsManagement] = useState<boolean | null>(null);
  const [fixedBranchId, setFixedBranchId] = useState('');
  const [noBranch, setNoBranch] = useState(false);
  useEffect(() => {
    let alive = true;
    Promise.all([
      api<{ branches: Branch[] }>('/company/profile'),
      api<MeBranchInfo>('/auth/me').catch(() => null),
    ])
      .then(([profile, me]) => {
        if (!alive) return;
        setBranches(profile.branches);
        const management = isManagementAccount(me);
        const fixed = preferredBranchId(me, profile.branches);
        setIsManagement(management);
        setFixedBranchId(management ? '' : fixed);
        setNoBranch(!management && me != null && !fixed);
        if (fixed) setBranchId((v) => v || fixed);
      })
      .catch((err) => { if (alive) onError(err); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return { branches, branchId, setBranchId, isManagement, fixedBranchId, noBranch };
}

export function BranchOptions({ branches, includeAll }: { branches: Branch[]; includeAll?: boolean }) {
  return (
    <>
      {includeAll && <option value="">All branches</option>}
      {branches.map((b) => <option key={b.id} value={b.id}>{b.name} ({b.code})</option>)}
    </>
  );
}

/** Error/notice state shared by every report page. */
export function useReportMessages() {
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const fail = useCallback((err: any) => { setError(err?.message ?? String(err)); setNotice(''); }, []);
  const note = useCallback((msg: string) => { setNotice(msg); setError(''); }, []);
  return { error, notice, fail, note };
}

export function ReportMessages({ error, notice }: { error: string; notice: string }) {
  return (
    <>
      {error && <p className="gv-error">{error}</p>}
      {notice && <p data-gv-success style={{ color: 'var(--gv-accent)', margin: '0.5rem 0' }}>{notice}</p>}
    </>
  );
}

/**
 * Page-grant gate for one report page: same page keys and package cut
 * as the old combined page. The shell route guard (Lane B) refuses
 * typed URLs; this keeps the page itself from rendering or fetching
 * without the grant.
 */
export function useReportGrant(pageKey: string): { ready: boolean; granted: boolean } {
  const pages = useCompanyPages();
  return { ready: pages.ready, granted: sectionVisible(pages, pageKey) };
}

export function ReportGate({ ready, granted, children }: { ready: boolean; granted: boolean; children: React.ReactNode }) {
  if (!ready) return <WaitState size="md" />;
  if (!granted) return <p className="gv-muted">Access not granted.</p>;
  return <>{children}</>;
}

function clearSearchFields() {
  const els = Array.from(document.querySelectorAll<HTMLInputElement>('[data-hotkey="search"]'))
    .filter((el) => el.offsetParent !== null || el.getClientRects().length > 0);
  const el = els.find((e) => e.value) ?? els[els.length - 1];
  if (!el || !el.value) return;
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
  setter?.call(el, '');
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.focus();
}

/**
 * Shortcut keys for a report page (owner scheme, 15 Dec 2026): view
 * pages have no F2 New/Save except Print Templates with its form open;
 * F8 focuses the list search and Esc clears it, printed in the shell
 * guide line only while a search field is actually on the page;
 * Enter moves to the next filter field (filters carry
 * data-enter-chain).
 */
export function useReportShortcuts(opts: { hasSearch: boolean; onSave?: () => void; saveEnabled?: boolean }) {
  useShortcutKeys({
    onSave: opts.onSave,
    saveEnabled: opts.saveEnabled,
    onSearch: opts.hasSearch ? () => { focusSearchField(); } : undefined,
    onClear: opts.hasSearch ? clearSearchFields : undefined,
    enterChain: true,
    enterLastField: 'none',
  });
}
