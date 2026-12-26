'use client';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { CounterSessionField, NoCounterSessionText } from '@/components/no-counter-session';
import { NO_BRANCH_MESSAGE, preferredBranchId, type MeBranchInfo } from '@/lib/assigned-branch';
import { useBranchGoldRatePrefill } from '@/lib/branch-gold-rate';
import { adoptVisitFromQuery } from '@/components/visit-bar';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';
import { ListExportButtons } from '@/components/list-export-buttons';
import { RecordTabs, type RecordTabKey } from '@/components/record-tabs';
import { SummaryStrip } from '@/components/summary-strip';
import { PrintButton } from '@/components/print-button';
import {
  ActionButton, ActionStack, ConfirmAction, ConfirmDialog, DeletedBadge, DetailsDialog,
  InlineDeleteConfirm, ListEmpty, ListLoading,
  ShowDeletedToggle, ToneBadge,
} from '@/components/record-actions';
import { formEnterChain, usePageShortcuts } from '@/components/use-page-shortcuts';
import { ShortcutStrip } from '@/components/shortcut-strip';
import { EmployeeGuide, useExistingShortcuts } from '@/components/employee-shortcuts';
import { useCompanyPages, sectionVisible } from '@/components/use-company-pages';
import { NumericInput } from '@/components/numeric-input';
import { SearchSelect } from '@/components/search-select';
import { numericFieldErrors } from '@/lib/numeric';
import { usePartyBalance } from '@/components/use-party-balance';
import { PartyBalancePanel } from '@/components/party-balance-panel';
import { VaultWheel, WaitState } from '@/components/vault-wheel';
import { partyOption } from '@/lib/party-option';

// Sales (spec section 9.2) + Return (section 5A) — SL / SLR, over
// TAGGED stock items — and Stock Items (Tags) tagging. Separate pages
// (owner, 17 Dec 2026): /sales renders only the Sales section under
// sales.* rights (plan page ready_made_sales.counter, display
// 'Sales'); /stock-items renders only Stock Items (Tags) under
// stock_items.* rights (plan page ready_made_sales.stock_items).
// One shared component with a mode prop so the tag/sale logic never
// diverges; each route loads only its own section's data (a
// sales-only account still looks tags up by number for the sale
// picker, but never loads the stock-items list, and vice versa).
// Tagging an item brings it into branch stock
// (qty 1 at its gross weight); a sale line is priced off the tag
// (posting/ready-made-sale.formula.ts):
//   PureWeight = Round(Net * Purity / 96, 4); GoldValue = Round(Pure * Rate, 2);
//   LineTotal  = GoldValue + Labour + Stones - Discount.
// A line discount above the company's limit (default 10% of the line's
// gold value + labour + stones) needs the discount-approval right at
// POSTING — the screen warns, the server decides. Posting marks the tags
// sold; a Return restores them under the SAME tag. A shortfall becomes a
// receivable on the customer's balance — so a walk-in sale must be paid
// in full. Posted documents are never edited; correction is the Return.

interface Branch { id: string; name: string; code: string; is_opened: boolean }
interface PartyOpt { id: string; party_code?: string | null; name: string; mobile: string | null }
interface ProductOpt { id: string; name: string; sku: string | null }
interface CounterRow { id: string; branch_id: string; name: string; open_session_id: string | null; opened_at: string | null; i_may_open?: boolean }

// Stock Items counter filter only (counter-bound employee, owner
// 24 Dec 2026): the assigned counter comes from /auth/me (API
// lane); spellings tolerated until the payload settles. Absent
// field = older payload, filter keeps its previous behaviour;
// null = known-unbound plain employee.
interface MeCounterInfo extends MeBranchInfo {
  revokedRights?: string[] | null;
  assignedCounter?: string | {
    id?: string | null; counterId?: string | null; counter_id?: string | null;
    name?: string | null; counterName?: string | null; counter_name?: string | null;
    mayUseAnyCounter?: boolean;
  } | null;
  mayUseAnyCounter?: boolean;
}
function ownCounterOf(me: MeCounterInfo | null): { id: string; name: string } | null {
  const c = me?.assignedCounter;
  if (!c) return null;
  if (typeof c === 'string') return { id: c, name: '' };
  const id = c.id ?? c.counterId ?? c.counter_id ?? '';
  return id ? { id, name: c.name ?? c.counterName ?? c.counter_name ?? '' } : null;
}
/** Manager-authorised for every counter (counters.manage, the API's
 *  mayUseAnyCounter verdict) or a '*' employee account. */
function mayUseAnyCounterOf(me: MeCounterInfo | null): boolean {
  if (!me) return false;
  if (me.mayUseAnyCounter || (typeof me.assignedCounter === 'object' && me.assignedCounter?.mayUseAnyCounter)) return true;
  const rights = me.rights ?? [];
  if (rights.includes('*')) return true;
  return rights.includes('counters.manage') && !(me.revokedRights ?? []).includes('counters.manage');
}

interface StockItem {
  id: string;
  branch_id: string;
  counter_id?: string | null;
  counter_name?: string | null;
  product_id: string;
  product_name: string;
  tag_no: string;
  gross_weight: string;
  net_weight: string;
  purity: string;
  labour: string;
  stone_charges: string;
  status: string;
  deleted_at?: string | null;
}

interface DocRow {
  id: string;
  branch_id: string;
  party_id: string | null;
  party_name: string | null;
  customer_name: string | null;
  company_doc_no: string | null;
  branch_serial_no: string | null;
  doc_date: string;
  status: string;
  gold_rate: string | null;
  total_amount: string;
  discount_total: string;
  received_amount: string;
  is_return: boolean;
  original_document_id: string | null;
  line_count: string | number;
  deleted_at?: string | null;
  delete_reason?: string | null;
}
interface SaleLineRow {
  id: string;
  stock_item_id: string;
  tag_no: string;
  product_name: string;
  net_weight: string;
  purity: string;
  pure_weight: string;
  gold_value: string;
  labour: string;
  stone_charges: string;
  discount: string;
  line_total: string;
}
interface DocDetail extends DocRow {
  counter_session_id: string | null;
  narration: string | null;
  posted_amount_delta: string | null;
  lines: SaleLineRow[];
  totals: { line_total: string; discount: string; pure_weight: string; gold_value: string };
}

interface EditLine {
  stockItemId: string;
  tagNo: string;
  productName: string;
  netWeight: string;
  purity: string;
  labour: string;
  stoneCharges: string;
  discount: string;
  /** True when this line came from a saved Sale record (loaded via
   *  Edit). Deleting a saved line needs the maths puzzle; a line only
   *  added in this unsaved session needs a plain confirm (Gold Cast
   *  standard, owner 17 Dec 2026). */
  saved?: boolean;
}

interface MathsPuzzle { a: number; b: number; op: '+' | '−' | '×'; answer: number }
/** Random maths puzzle guarding deletion of a saved cart line. */
function newMathsPuzzle(): MathsPuzzle {
  const ops = ['+', '−', '×'] as const;
  const op = ops[Math.floor(Math.random() * ops.length)];
  if (op === '×') {
    const a = 3 + Math.floor(Math.random() * 10); // 3–12
    const b = 3 + Math.floor(Math.random() * 7); // 3–9
    return { a, b, op, answer: a * b };
  }
  const a = 12 + Math.floor(Math.random() * 78); // 12–89
  const b = 7 + Math.floor(Math.random() * (op === '−' ? a - 6 : 78));
  return { a, b, op, answer: op === '+' ? a + b : a - b };
}

// SearchSelect invalid-text tracking (owner, 16 Dec 2026): typed text that
// was not selected from the list blocks saving. Keys are namespaced by
// form area (form:/return:/...) so a stale flag from a closed dialog can
// never block a different form; line pickers key by line key and are
// checked against the current lines only.
function usePickerInvalid() {
  const [pickerInvalid, setPickerInvalid] = useState<Record<string, boolean>>({});
  const markPickerInvalid = (key: string) => (invalid: boolean) =>
    setPickerInvalid((prev) => (prev[key] === invalid ? prev : { ...prev, [key]: invalid }));
  const pickerError = (prefix: string) =>
    Object.entries(pickerInvalid).some(([k, v]) => v && k.startsWith(prefix));
  const pickerErrorKeys = (keys: string[]) => keys.some((k) => pickerInvalid[k]);
  return { markPickerInvalid, pickerError, pickerErrorKeys };
}

/** Enter on a closed, valid SearchSelect with no page Enter chain of its
 *  own: move to the next field/button in DOM order (never submit). The
 *  component itself stopPropagation()s Enter while its list is open or
 *  the text is unselected, so this only fires for a settled value. */
function pickerEnterNext(e: React.KeyboardEvent) {
  if (e.key !== 'Enter') return;
  e.preventDefault();
  e.stopPropagation();
  const wrap = e.currentTarget as HTMLElement;
  const fields = Array.from(
    document.body.querySelectorAll<HTMLElement>(
      'input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled])',
    ),
  ).filter((el) => el.tabIndex >= 0 && el.offsetParent !== null);
  const cur = wrap.querySelector('input');
  const idx = cur ? fields.indexOf(cur) : -1;
  const next = fields[idx + 1];
  if (next) { next.focus(); if (next instanceof HTMLInputElement) next.select(); }
}

const selectStyle: React.CSSProperties = { padding: '0.55rem 0.7rem', border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)', width: '100%', background: 'var(--gv-surface)' };
const inputStyle: React.CSSProperties = { padding: '0.55rem 0.7rem', border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)', width: '100%', background: 'var(--gv-surface)' };

function fmtDate(s: string | null | undefined): string {
  if (!s) return '—';
  const d = new Date(`${String(s).slice(0, 10)}T00:00:00`);
  return Number.isNaN(d.getTime()) ? String(s).slice(0, 10) : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}
function fmtGold(v: string | number): string {
  return Number(v).toLocaleString('en-PK', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
}
function fmtGold4(v: string | number): string {
  return Number(v).toLocaleString('en-PK', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
}
function fmtRs(v: string | number): string {
  return Number(v).toLocaleString('en-PK', { minimumFractionDigits: 0, maximumFractionDigits: 0 });
}
function today(): string {
  return new Date().toLocaleDateString('en-CA');
}
function parseNum(v: string): number | null {
  const t = v.trim();
  if (t === '') return null;
  return Number(t);
}
/** .NET-style half-even rounding (dec.ts parity) for previews. */
function roundHalfEven(v: number, dp: number): number {
  const f = 10 ** dp;
  const x = v * f;
  const floor = Math.floor(x);
  const diff = x - floor;
  let r: number;
  if (diff > 0.5) r = floor + 1;
  else if (diff < 0.5) r = floor;
  else r = floor % 2 === 0 ? floor : floor + 1;
  return r / f;
}

interface LinePreview { pure: number; goldValue: number; lineTotal: number; discountPct: number | null }

export default function SalesStockItemsPage({ mode }: { mode: 'sales' | 'stock-items' }) {
  const isSales = mode === 'sales';
  const isStock = !isSales;
  const pageKey = isSales ? 'ready_made_sales.counter' : 'ready_made_sales.stock_items';
  const { markPickerInvalid, pickerError, pickerErrorKeys } = usePickerInvalid();
  const pages = useCompanyPages();
  const sectionOn = sectionVisible(pages, pageKey);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [discountLimit, setDiscountLimit] = useState(10);
  const [parties, setParties] = useState<PartyOpt[]>([]);
  const [products, setProducts] = useState<ProductOpt[]>([]);
  const [counters, setCounters] = useState<CounterRow[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  // ---- stock items state ----
  const [items, setItems] = useState<StockItem[] | null>(null);
  const [deletedItems, setDeletedItems] = useState<StockItem[] | null>(null);
  const [itemDeletingId, setItemDeletingId] = useState<string | null>(null);
  const [itemDeleteReason, setItemDeleteReason] = useState('');
  const [itemStatusFilter, setItemStatusFilter] = useState('');
  const [itemCounterFilter, setItemCounterFilter] = useState('');
  // Plain employee: counter filter hidden, own counter's items only
  // (read-only name); unbound reads "No counter assigned".
  // Manager/Owner keep the selector.
  const [ownCounter, setOwnCounter] = useState<{ id: string; name: string } | null>(null);
  const [plainCounter, setPlainCounter] = useState(false);
  const [showDeletedItems, setShowDeletedItems] = useState(false);
  const [itemTab, setItemTab] = useState<RecordTabKey>('existing');
  // Edit reuses the create form (same fields the PATCH accepts);
  // only an in-stock item can be edited — a sold item is corrected
  // by returning its sale (server enforces both).
  const [itemEditingId, setItemEditingId] = useState<string | null>(null);
  const [tBranchId, setTBranchId] = useState('');
  const [tProductId, setTProductId] = useState('');
  const [tTagNo, setTTagNo] = useState('');
  const [tGross, setTGross] = useState('');
  const [tNet, setTNet] = useState('');
  const [tPurity, setTPurity] = useState('');
  const [tLabour, setTLabour] = useState('');
  const [tStones, setTStones] = useState('');

  // ---- sales documents state ----
  const [docs, setDocs] = useState<DocRow[] | null>(null);
  const [deletedDocs, setDeletedDocs] = useState<DocRow[] | null>(null);
  const [statusFilter, setStatusFilter] = useState('');
  const [showDeleted, setShowDeleted] = useState(false);
  const [saleTab, setSaleTab] = useState<RecordTabKey>('create');

  // form state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editBranchId, setEditBranchId] = useState('');
  const [fBranchId, setFBranchId] = useState('');
  const [customerMode, setCustomerMode] = useState<'party' | 'walkin'>('party');
  const [fPartyId, setFPartyId] = useState('');
  // Visit Add Entry deep link (Sales only): prefill party + adopt visit.
  useEffect(() => {
    if (!isSales) return;
    const pid = adoptVisitFromQuery();
    if (pid) { setFPartyId(pid); setCustomerMode('party'); }
  }, [isSales]);
  // ?tab=create|existing deep link opens that tab on either page.
  // (Legacy /sales?section=stock… is redirected to /stock-items by
  // the shell before this page mounts.)
  useEffect(() => {
    const tab = new URLSearchParams(window.location.search).get('tab');
    if (tab !== 'create' && tab !== 'existing') return;
    if (isSales) setSaleTab(tab); else setItemTab(tab);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [fCustomerName, setFCustomerName] = useState('');
  const [fDate, setFDate] = useState(today());
  const [fReceivedAmount, setFReceivedAmount] = useState('');
  const [fSessionId, setFSessionId] = useState('');
  const [fNarration, setFNarration] = useState('');
  const [fGoldRate, setFGoldRate] = useState('');
  const [tagInput, setTagInput] = useState('');
  const [tagBusy, setTagBusy] = useState(false);
  const [lines, setLines] = useState<EditLine[]>([]);
  // Latest branch gold rate prefilled on the create form, editable.
  const goldRatePrefill = useBranchGoldRatePrefill({
    branchId: fBranchId,
    enabled: isSales,
    editing: !!editingId,
    value: fGoldRate,
    setValue: setFGoldRate,
  });

  // view / confirm state
  const [view, setView] = useState<DocDetail | null>(null);
  const [detailsId, setDetailsId] = useState<string | null>(null);
  const [itemDetailsId, setItemDetailsId] = useState<string | null>(null);
  const [postConfirm, setPostConfirm] = useState<DocDetail | null>(null);
  const [returnFor, setReturnFor] = useState<DocDetail | null>(null);
  const [returnDate, setReturnDate] = useState(today());
  const [returnSessionId, setReturnSessionId] = useState('');
  const [returnNarration, setReturnNarration] = useState('');
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteReason, setDeleteReason] = useState('');
  // Cart-line delete guard: unsaved line -> plain confirmation prompt;
  // saved-record line -> random maths puzzle, correct answer only.
  const [lineDelete, setLineDelete] = useState<{ index: number; puzzle: MathsPuzzle | null } | null>(null);
  const [puzzleAnswer, setPuzzleAnswer] = useState('');
  const [puzzleError, setPuzzleError] = useState('');
  // Rule 14 pop-up confirmations for the actions that used to run at once.
  const [itemRestoring, setItemRestoring] = useState<StockItem | null>(null);
  const [restoring, setRestoring] = useState<DocRow | null>(null);
  const [returnConfirm, setReturnConfirm] = useState(false);
  const closeItemRestoring = useCallback(() => setItemRestoring(null), []);
  const closeRestoring = useCallback(() => setRestoring(null), []);
  const closePostConfirm = useCallback(() => setPostConfirm(null), []);
  const closeReturnConfirm = useCallback(() => setReturnConfirm(false), []);

  const fail = useCallback((msg: string) => { setNotice(''); setError(msg); }, []);
  const notify = useCallback((msg: string) => { setError(''); setNotice(msg); }, []);

  const loadItems = useCallback(async () => {
    try {
      const qs = itemStatusFilter ? `?status=${encodeURIComponent(itemStatusFilter)}` : '';
      setItems(await api<StockItem[]>(`/stock-items${qs}`));
    } catch (err: any) { fail(err.message); }
  }, [itemStatusFilter, fail]);

  const loadDeletedItems = useCallback(async () => {
    try {
      setDeletedItems(await api<StockItem[]>('/stock-items?deleted=1'));
    } catch (err: any) { fail(err.message); }
  }, [fail]);

  const loadDocs = useCallback(async () => {
    try {
      const qs = statusFilter ? `?status=${encodeURIComponent(statusFilter)}` : '';
      setDocs(await api<DocRow[]>(`/sales${qs}`));
    } catch (err: any) { fail(err.message); }
  }, [statusFilter, fail]);

  const loadDeleted = useCallback(async () => {
    try {
      setDeletedDocs(await api<DocRow[]>('/sales?deleted=1'));
    } catch (err: any) { fail(err.message); }
  }, [fail]);

  // Each route loads only its own section's records.
  useEffect(() => { if (isStock) loadItems(); }, [isStock, loadItems]);
  useEffect(() => { if (isStock && showDeletedItems) loadDeletedItems(); }, [isStock, showDeletedItems, loadDeletedItems]);
  useEffect(() => { if (isSales) loadDocs(); }, [isSales, loadDocs]);
  useEffect(() => { if (isSales && showDeleted) loadDeleted(); }, [isSales, showDeleted, loadDeleted]);

  useEffect(() => {
    (async () => {
      try {
        const profile = await api<{ branches: Branch[]; company?: { sales_discount_limit_percent?: string } }>('/company/profile');
        setBranches(profile.branches);
        if (profile.company?.sales_discount_limit_percent) setDiscountLimit(Number(profile.company.sales_discount_limit_percent) || 10);
        // Default to the resolved/primary ASSIGNED branch, not simply
        // the first company branch (Manager assigned elsewhere).
        const me = await api<MeCounterInfo>('/auth/me').catch(() => null);
        setOwnCounter(ownCounterOf(me));
        setPlainCounter(!!me && 'assignedCounter' in me
          && !(me.roles ?? []).includes('Owner')
          && !(me.roles ?? []).includes('SaaS Admin')
          && !mayUseAnyCounterOf(me));
        const preferred = preferredBranchId(me, profile.branches);
        if (preferred) {
          setFBranchId((cur) => cur || preferred);
          setTBranchId((cur) => cur || preferred);
        }
      } catch (err: any) { fail(err.message); }
      if (isSales) {
        try { setParties(await api<PartyOpt[]>('/parties?picker=1&limit=200')); } catch (err: any) { (/Missing right/.test(err.message ?? '') ? undefined : fail(err.message)); }
        try { setCounters(await api<CounterRow[]>('/counters?picker=1')); } catch (err: any) { (/Missing right/.test(err.message ?? '') ? undefined : fail(err.message)); }
      }
      if (isStock) {
        try { setProducts(await api<ProductOpt[]>('/products?picker=1&limit=200')); } catch (err: any) { (/Missing right/.test(err.message ?? '') ? undefined : fail(err.message)); }
        // Counter filter options for Manager/Owner (plain employees
        // see only their own counter's name, read-only).
        try { setCounters(await api<CounterRow[]>('/counters?picker=1')); } catch (err: any) { (/Missing right/.test(err.message ?? '') ? undefined : fail(err.message)); }
      }
    })();
  }, [fail, isSales, isStock]);

  const reloadDocs = useCallback(async () => {
    await loadDocs();
    if (showDeleted) await loadDeleted();
    try { setParties(await api<PartyOpt[]>('/parties?picker=1&limit=200')); } catch { /* keep stale picker on a refresh hiccup */ }
    try { setCounters(await api<CounterRow[]>('/counters?picker=1')); } catch { /* same */ }
  }, [loadDocs, loadDeleted, showDeleted]);


  async function deleteItem(id: string) {
    if (!itemDeleteReason.trim()) { fail('A reason is required to delete a stock item.'); return; }
    setBusy(true);
    try {
      await api(`/stock-items/${id}`, { method: 'DELETE', body: JSON.stringify({ reason: itemDeleteReason.trim() }) });
      setItemDeletingId(null); setItemDeleteReason(''); setItemDetailsId(null);
      notify('Stock item deleted — its stock was reversed.');
      await loadItems(); if (showDeletedItems) await loadDeletedItems();
    } catch (err: any) { fail(err.message); } finally { setBusy(false); }
  }
  async function restoreItem(id: string) {
    setBusy(true);
    try {
      await api(`/stock-items/${id}/restore`, { method: 'POST', body: '{}' });
      setItemRestoring(null); setItemDetailsId(null);
      notify('Stock item restored — its stock is back in the branch.');
      await loadItems(); if (showDeletedItems) await loadDeletedItems();
    } catch (err: any) { setItemRestoring(null); fail(err.message); } finally { setBusy(false); }
  }

  const partyById = useMemo(() => new Map(parties.map((p) => [p.id, p])), [parties]);
  const branchById = useMemo(() => new Map(branches.map((b) => [b.id, b])), [branches]);
  const itemText = (i: StockItem) => [i.tag_no, i.product_name, branchById.get(i.branch_id)?.name ?? '', i.counter_name ?? '', i.status, i.gross_weight, i.net_weight, i.purity, i.labour, i.stone_charges].join(' ');
  const effectiveItemCounterFilter = plainCounter ? (ownCounter?.id ?? '') : itemCounterFilter;
  const shownItems = (showDeletedItems ? deletedItems : items)
    ?.filter((i) => !effectiveItemCounterFilter || (effectiveItemCounterFilter === 'unassigned' ? !i.counter_id : i.counter_id === effectiveItemCounterFilter)) ?? null;
  const itemsPager = useRecordPager(shownItems ?? [], itemText);
  const shownDocs = showDeleted ? deletedDocs : docs;
  const docsPager = useRecordPager(shownDocs ?? []);
  const selectedParty = fPartyId ? partyById.get(fPartyId) : undefined;
  const partyBalance = usePartyBalance(fPartyId, fSessionId);

  // Session picker (Lane D): a plain employee sees only their
  // assigned counter's session (i_may_open); a Manager sees all.
  const openSessionsFor = useCallback((branchId: string) =>
    counters.filter((c) => c.branch_id === branchId && c.open_session_id && c.i_may_open), [counters]);
  const effectiveBranchId = editingId ? editBranchId : fBranchId;
  const effectiveSessions = openSessionsFor(effectiveBranchId);

  const previewLine = useCallback((l: EditLine): LinePreview | null => {
    const net = parseNum(l.netWeight);
    const purity = parseNum(l.purity);
    const rate = parseNum(fGoldRate);
    const labour = parseNum(l.labour);
    const stones = parseNum(l.stoneCharges);
    const discount = parseNum(l.discount);
    if (net === null || purity === null || rate === null) return null;
    if ([net, purity, rate].some(Number.isNaN)) return null;
    if ([labour, stones, discount].some((v) => v !== null && Number.isNaN(v))) return null;
    const pure = roundHalfEven((net * purity) / 96, 4);
    const goldValue = roundHalfEven(pure * rate, 2);
    const lab = labour ?? 0; const st = stones ?? 0; const disc = discount ?? 0;
    const lineTotal = roundHalfEven(goldValue + lab + st - disc, 2);
    const base = goldValue + lab + st;
    const discountPct = base > 0 && disc > 0 ? (disc / base) * 100 : disc > 0 ? 100 : 0;
    return { pure, goldValue, lineTotal, discountPct };
  }, [fGoldRate]);

  const previews = useMemo(() => lines.map(previewLine), [lines, previewLine]);
  const totals = useMemo(() => {
    let goldValue = 0; let labour = 0; let stones = 0; let discount = 0; let total = 0; let complete = lines.length > 0;
    lines.forEach((l, i) => {
      labour += parseNum(l.labour) ?? 0;
      stones += parseNum(l.stoneCharges) ?? 0;
      discount += parseNum(l.discount) ?? 0;
      const p = previews[i];
      if (!p) { complete = false; return; }
      goldValue += p.goldValue; total += p.lineTotal;
    });
    return { goldValue, labour, stones, discount, total, complete };
  }, [lines, previews]);

  const anyBigDiscount = useMemo(() => previews.some((p) => p !== null && p.discountPct !== null && p.discountPct > discountLimit), [previews]);

  const receivedPreview = useMemo(() => {
    const received = parseNum(fReceivedAmount);
    if (received === null || Number.isNaN(received) || !totals.complete) return null;
    return { received, shortfall: totals.total - received };
  }, [fReceivedAmount, totals]);

  // Compact Balance / Expected panel (Gold Cast standard): always
  // visible above the settlement fields, zeros with no customer (or a
  // walk-in); Expected adds the unpaid shortfall to the amount balance
  // (a sale never moves the gold balance).
  const hasCustomerBalance = customerMode === 'party' && !!selectedParty && !!partyBalance;
  const balanceView = {
    curGold: hasCustomerBalance ? Number(partyBalance!.gold_balance) : 0,
    curAmount: hasCustomerBalance ? Number(partyBalance!.amount_balance) : 0,
    updGold: hasCustomerBalance ? Number(partyBalance!.gold_balance) : 0,
    updAmount: (hasCustomerBalance ? Number(partyBalance!.amount_balance) : 0)
      + (hasCustomerBalance && totals.complete ? Math.max(totals.total - (parseNum(fReceivedAmount) ?? 0), 0) : 0),
  };
  function balanceColor(v: number): string {
    if (v > 0) return 'var(--gv-danger)';
    if (v < 0) return 'var(--gv-ok)';
    return 'var(--gv-ink)';
  }

  // ---------------- stock item tagging ----------------
  async function saveTag(e: React.FormEvent) {
    e.preventDefault();
    { const numErrs = numericFieldErrors(); if (numErrs.length) { fail(numErrs.join(' ')); return; } }
    if (pickerError('tag:')) { fail('A search field has typed text that is not selected from the list. Select it from the list, or clear it, before saving.'); return; }
    e.preventDefault();
    if (!itemEditingId && !tBranchId) { fail(NO_BRANCH_MESSAGE); return; }
    if (!tProductId) { fail(itemEditingId ? 'Choose the product for the tag.' : 'Choose the product for the new tag.'); return; }
    const gross = parseNum(tGross); const net = parseNum(tNet); const purity = parseNum(tPurity);
    const labour = parseNum(tLabour); const stones = parseNum(tStones);
    if (gross === null || Number.isNaN(gross)) { fail('Enter the tag\u2019s gross weight.'); return; }
    if (net === null || Number.isNaN(net)) { fail('Enter the tag\u2019s net weight.'); return; }
    if (purity === null || Number.isNaN(purity)) { fail('Enter the tag\u2019s purity (out of 96).'); return; }
    if ((labour !== null && Number.isNaN(labour)) || (stones !== null && Number.isNaN(stones))) { fail('The tag\u2019s labour / stone charges are not numbers.'); return; }
    if (gross <= 0) { fail('The tag\u2019s gross weight must be greater than 0.'); return; }
    if (net <= 0) { fail('The tag\u2019s net weight must be greater than 0.'); return; }
    if (net > gross) { fail('The tag\u2019s net weight cannot be more than its gross weight.'); return; }
    if (purity <= 0 || purity > 96) { fail('The tag\u2019s purity must be greater than 0 and cannot be more than 96.'); return; }
    if ((labour ?? 0) < 0 || (stones ?? 0) < 0) { fail('The tag\u2019s labour / stone charges cannot be negative.'); return; }
    setBusy(true); fail(''); setNotice('');
    try {
      const body: Record<string, unknown> = {
        productId: tProductId,
        grossWeight: String(gross), netWeight: String(net), purity: String(purity),
        labour: String(labour ?? 0), stoneCharges: String(stones ?? 0),
      };
      if (tTagNo.trim() !== '') body.tagNo = tTagNo.trim();
      if (itemEditingId) {
        // No branchId: the form has no branch field, so the item
        // stays in its own branch (the PATCH keeps it when omitted).
        const r = await api<{ id: string; tagNo: string }>(`/stock-items/${itemEditingId}`, { method: 'PATCH', body: JSON.stringify(body) });
        notify(`Tag ${r.tagNo} updated.`);
        setItemEditingId(null);
        setTProductId(''); setTTagNo(''); setTGross(''); setTNet(''); setTPurity(''); setTLabour(''); setTStones('');
        setItemTab('existing');
      } else {
        body.branchId = tBranchId;
        const r = await api<{ id: string; tagNo: string }>(`/stock-items`, { method: 'POST', body: JSON.stringify(body) });
        notify(`Tagged ${r.tagNo} — the item is in stock, and one piece at its gross weight was added to the branch stock.`);
        setTTagNo(''); setTGross(''); setTNet(''); setTPurity(''); setTLabour(''); setTStones('');
      }
      await loadItems();
    } catch (err: any) { fail(err.message); } finally { setBusy(false); }
  }

  // ---------------- sales form ----------------
  function resetForm() {
    setEditingId(null); setEditBranchId('');
    setCustomerMode('party'); setFPartyId(''); setFCustomerName('');
    setFDate(today()); setFGoldRate(''); goldRatePrefill.resetPrefill();
    setFReceivedAmount(''); setFSessionId(''); setFNarration('');
    setTagInput(''); setLines([]);
    setLineDelete(null); setPuzzleAnswer(''); setPuzzleError('');
  }

  function openCreate() {
    resetForm();
    setSaleTab('create');
    setView(null); setPostConfirm(null); setReturnFor(null);
    setTimeout(() => tagRef.current?.focus(), 60);
  }

  async function openEdit(doc: DocRow) {
    setDetailsId(null);
    fail(''); setNotice('');
    try {
      const d = await api<DocDetail>(`/sales/${doc.id}`);
      setEditingId(d.id); setEditBranchId(d.branch_id);
      if (d.party_id) { setCustomerMode('party'); setFPartyId(d.party_id); setFCustomerName(''); }
      else { setCustomerMode('walkin'); setFPartyId(''); setFCustomerName(d.customer_name ?? ''); }
      setFDate(String(d.doc_date).slice(0, 10));
      setFGoldRate(d.gold_rate != null ? String(d.gold_rate) : '');
      goldRatePrefill.markEdited();
      setFReceivedAmount(String(d.received_amount));
      setFSessionId(d.counter_session_id ?? ''); setFNarration(d.narration ?? '');
      setTagInput('');
      setLines(d.lines.map((l) => ({
        stockItemId: l.stock_item_id,
        tagNo: l.tag_no,
        productName: l.product_name,
        netWeight: String(l.net_weight),
        purity: String(l.purity),
        labour: String(l.labour),
        stoneCharges: String(l.stone_charges),
        discount: String(l.discount),
        saved: true,
      })));
      setSaleTab('create'); setView(null); setPostConfirm(null); setReturnFor(null);
      setTimeout(() => tagRef.current?.focus(), 60);
    } catch (err: any) { fail(err.message); }
  }

  async function toggleDetails(doc: DocRow) {
    setDetailsId(doc.id);
    if (showDeleted) return;
    fail('');
    try {
      setView(await api<DocDetail>(`/sales/${doc.id}`));
      setPostConfirm(null); setReturnFor(null);
    } catch (err: any) { fail(err.message); }
  }

  async function openPostConfirm(doc: DocRow) {
    fail(''); setNotice('');
    try {
      setPostConfirm(await api<DocDetail>(`/sales/${doc.id}`));
      setReturnFor(null);
    } catch (err: any) { fail(err.message); }
  }

  async function openReturn(doc: DocRow) {
    fail(''); setNotice('');
    try {
      const d = await api<DocDetail>(`/sales/${doc.id}`);
      setReturnFor(d);
      setReturnDate(today());
      setReturnSessionId('');
      setReturnNarration('');
      setDetailsId(null);
      setView(null); setPostConfirm(null);
    } catch (err: any) { fail(err.message); }
  }

  async function addTag(e?: React.FormEvent) {
    if (e) e.preventDefault();
    const tag = tagInput.trim();
    if (tag === '') { fail('Type or scan a tag number first.'); return; }
    if (!effectiveBranchId) { fail(NO_BRANCH_MESSAGE); return; }
    if (lines.some((l) => l.tagNo.toLowerCase() === tag.toLowerCase())) { fail(`Tag ${tag} is already on this sale.`); return; }
    setTagBusy(true); fail('');
    try {
      const item = await api<StockItem>(`/stock-items/by-tag/${encodeURIComponent(tag)}`);
      if (item.status !== 'in_stock') { fail(`Tag ${item.tag_no} is not in stock (status: ${item.status}).`); return; }
      if (item.branch_id !== effectiveBranchId) { fail(`Tag ${item.tag_no} belongs to another branch.`); return; }
      setLines((cur) => [...cur, {
        stockItemId: item.id,
        tagNo: item.tag_no,
        productName: item.product_name,
        netWeight: String(item.net_weight),
        purity: String(item.purity),
        labour: String(item.labour),
        stoneCharges: String(item.stone_charges),
        discount: '',
      }]);
      setTagInput('');
    } catch (err: any) { fail(err.message); } finally { setTagBusy(false); }
  }

  function setLine(i: number, patch: Partial<EditLine>) {
    setLines((cur) => cur.map((l, idx) => (idx === i ? { ...l, ...patch } : l)));
  }

  function requestRemoveLine(i: number) {
    setPuzzleAnswer(''); setPuzzleError('');
    setLineDelete({ index: i, puzzle: lines[i]?.saved ? newMathsPuzzle() : null });
  }

  function confirmRemoveLine() {
    if (!lineDelete) return;
    if (lineDelete.puzzle) {
      const given = Number(puzzleAnswer.trim());
      if (puzzleAnswer.trim() === '' || !Number.isInteger(given) || given !== lineDelete.puzzle.answer) {
        // Wrong answer: line stays, fresh puzzle so it cannot be brute-forced.
        setPuzzleError('Wrong answer — line not deleted. Solve the new puzzle.');
        setPuzzleAnswer('');
        setLineDelete({ ...lineDelete, puzzle: newMathsPuzzle() });
        return;
      }
    }
    setLines((cur) => cur.filter((_, idx) => idx !== lineDelete.index));
    setLineDelete(null); setPuzzleAnswer(''); setPuzzleError('');
  }

  function validateForm(): Record<string, unknown> | null {
    { const numErrs = numericFieldErrors(); if (numErrs.length) { fail(numErrs.join(' ')); return null; } }
    if (pickerErrorKeys([...(customerMode === 'party' ? ['form:party'] : []), ...(effectiveSessions.length > 0 ? ['form:session'] : [])])) { fail('A search field has typed text that is not selected from the list. Select it from the list, or clear it, before saving.'); return null; }
    if (!editingId && !fBranchId) { fail(NO_BRANCH_MESSAGE); return null; }
    if (!fDate) { fail('Choose the document date.'); return null; }
    if (fDate > today()) { fail('The document date cannot be in the future.'); return null; }
    if (customerMode === 'party' && !fPartyId) { fail('Choose the customer, or switch to Walk-in.'); return null; }
    if (customerMode === 'walkin' && fCustomerName.trim() === '') { fail('Enter the walk-in customer\u2019s name.'); return null; }
    const received = parseNum(fReceivedAmount);
    if (received !== null && Number.isNaN(received)) { fail('The received amount is not a number.'); return null; }
    if (received !== null && received < 0) { fail('The received amount cannot be negative.'); return null; }
    const headerRate = parseNum(fGoldRate);
    if (headerRate !== null && Number.isNaN(headerRate)) { fail('The gold rate is not a number.'); return null; }
    if (headerRate !== null && headerRate <= 0) { fail('The gold rate must be greater than 0.'); return null; }
    if (!editingId && (headerRate === null || headerRate === 0)) { fail('Enter the gold rate (Rs per gram) for the document — every tag is priced at this one rate.'); return null; }
    if (lines.length === 0) { fail('Add at least one tag to the sale.'); return null; }
    const outLines: Record<string, unknown>[] = [];
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      const discount = parseNum(l.discount);
      if (discount !== null && Number.isNaN(discount)) { fail(`Tag ${l.tagNo}: the discount is not a number.`); return null; }
      if (discount !== null && discount < 0) { fail(`Tag ${l.tagNo}: the discount cannot be negative.`); return null; }
      const p = previews[i];
      if (p && (discount ?? 0) > 0) {
        const cap = p.goldValue + (parseNum(l.labour) ?? 0) + (parseNum(l.stoneCharges) ?? 0);
        if ((discount ?? 0) > cap + 0.005) { fail(`Tag ${l.tagNo}: the discount cannot be more than the tag's gold value + labour + stones (Rs ${fmtRs(cap)}).`); return null; }
      }
      const out: Record<string, unknown> = { stockItemId: l.stockItemId };
      if ((discount ?? 0) !== 0) out.discount = String(discount);
      outLines.push(out);
    }
    const body: Record<string, unknown> = {
      docDate: fDate,
      goldRate: fGoldRate.trim() || undefined,
      receivedAmount: String(received ?? 0),
      counterSessionId: fSessionId || undefined,
      narration: fNarration.trim() || undefined,
      lines: outLines,
    };
    if (customerMode === 'party') { body.partyId = fPartyId; }
    else body.customerName = fCustomerName.trim();
    if (!editingId) body.branchId = fBranchId;
    return body;
  }

  async function saveDraft(e: React.FormEvent) {
    e.preventDefault();
    const body = validateForm();
    if (!body) return;
    setBusy(true); fail(''); setNotice('');
    try {
      if (editingId) {
        await api(`/sales/${editingId}`, { method: 'PATCH', body: JSON.stringify(body) });
        notify('Draft updated — its lines were repriced by the server from the tags.');
      } else {
        await api('/sales', { method: 'POST', body: JSON.stringify(body) });
        notify('Draft created. It has no document number yet — numbers are assigned when it is posted.');
      }
      setEditingId(null); setSaleTab('existing');
      await reloadDocs();
    } catch (err: any) { fail(err.message); } finally { setBusy(false); }
  }

  async function doPost() {
    if (!postConfirm) return;
    setBusy(true); fail(''); setNotice('');
    try {
      const r = await api<any>(`/sales/${postConfirm.id}/post`, { method: 'POST', body: '{}' });
      const companyNo = r.companyDocNo ?? r.company_doc_no ?? '';
      const serialNo = r.branchSerialNo ?? r.branch_serial_no ?? '';
      setPostConfirm(null);
      setDetailsId(null);
      notify(`Posted — Company document no. ${companyNo} · Branch serial ${serialNo}. The tags are now sold.`);
      await reloadDocs();
    } catch (err: any) { fail(err.message); setPostConfirm(null); await reloadDocs(); }
    finally { setBusy(false); }
  }

  async function doReturn() {
    if (!returnFor) return;
    if (returnSessions.length > 0 && pickerError('return:')) { fail('A search field has typed text that is not selected from the list. Select it from the list, or clear it, before saving.'); return; }
    if (!returnDate) { fail('Choose the return date.'); return; }
    setBusy(true); fail(''); setNotice('');
    try {
      const r = await api<any>(`/sales/${returnFor.id}/return`, {
        method: 'POST',
        body: JSON.stringify({
          docDate: returnDate,
          counterSessionId: returnSessionId || undefined,
          narration: returnNarration.trim() || undefined,
        }),
      });
      const companyNo = r.companyDocNo ?? r.company_doc_no ?? '';
      const serialNo = r.branchSerialNo ?? r.branch_serial_no ?? '';
      setReturnConfirm(false);
      setReturnFor(null);
      notify(`Return posted — Company document no. ${companyNo} · Branch serial ${serialNo}. The items are back in stock under the same tags.`);
      await reloadDocs();
    } catch (err: any) { setReturnConfirm(false); fail(err.message); }
    finally { setBusy(false); }
  }

  async function doDelete(id: string) {
    if (deleteReason.trim().length < 1) { fail('A delete reason is required.'); return; }
    setBusy(true); fail('');
    try {
      await api(`/sales/${id}`, { method: 'DELETE', body: JSON.stringify({ reason: deleteReason.trim() }) });
      setDeletingId(null); setDeleteReason(''); setDetailsId(null);
      notify('Draft deleted (it can be restored from the deleted view).');
      if (editingId === id) setEditingId(null);
      await reloadDocs();
    } catch (err: any) { fail(err.message); } finally { setBusy(false); }
  }

  async function restore(id: string) {
    setBusy(true); fail(''); setNotice('');
    try {
      await api(`/sales/${id}/restore`, { method: 'POST', body: '{}' });
      setRestoring(null); setDetailsId(null);
      notify('Document restored.');
      await reloadDocs();
    } catch (err: any) { setRestoring(null); fail(err.message); } finally { setBusy(false); }
  }

  const customerLabel = (d: DocRow) => d.party_name ?? d.customer_name ?? '—';
  const returnSessions = returnFor ? openSessionsFor(returnFor.branch_id) : [];

  // Each record's action set (Details excluded), rendered identically
  // in the table row and in the Details pop-up footer.
  function itemActions(i: StockItem) {
    return (
      <>
        {!showDeletedItems && i.status === 'in_stock' && (
          <>
            <ActionButton action="edit" pageKey="stock_items" disabled={busy} onClick={() => openItemEdit(i)}>
              Edit
            </ActionButton>
            <ActionButton action="delete" pageKey="stock_items" disabled={busy} onClick={() => { setItemDeletingId(i.id); setItemDeleteReason(''); }}>
              Delete
            </ActionButton>
          </>
        )}
        {showDeletedItems && (
          <ActionButton action="restore" pageKey="stock_items" disabled={busy} onClick={() => setItemRestoring(i)}>
            Restore
          </ActionButton>
        )}
      </>
    );
  }

  function docActions(d: DocRow) {
    return (
      <>
        {!showDeleted && <PrintButton docType="ready_made_sale" id={d.id} pageKey="sales" />}
        {!showDeleted && d.status === 'draft' && !d.is_return && (
          <>
            <ActionButton action="edit" pageKey="sales" onClick={() => void openEdit(d)}>
              Edit
            </ActionButton>
            <ActionButton action="post" pageKey="sales" disabled={busy} onClick={() => void openPostConfirm(d)}>
              Post
            </ActionButton>
            <ActionButton action="delete" pageKey="sales" onClick={() => { setDeletingId(d.id); setDeleteReason(''); }}>
              Delete
            </ActionButton>
          </>
        )}
        {!showDeleted && d.status === 'posted' && !d.is_return && (
          <ActionButton action="return" pageKey="sales" onClick={() => void openReturn(d)}>
            Return
          </ActionButton>
        )}
        {showDeleted && (
          <ActionButton action="restore" pageKey="sales" disabled={busy} onClick={() => setRestoring(d)}>
            Restore
          </ActionButton>
        )}
      </>
    );
  }

  const detailsItem = itemDetailsId ? (shownItems ?? []).find((i) => i.id === itemDetailsId) ?? null : null;
  const detailsDoc = detailsId ? (shownDocs ?? []).find((d) => d.id === detailsId) ?? null : null;


  // ---------- keyboard scheme (REQ-139, shared hook + strip) ----------
  const customerRef = useRef<HTMLElement | null>(null);
  const dateRef = useRef<HTMLElement | null>(null);
  const sessionRef = useRef<HTMLElement | null>(null);
  const receivedRef = useRef<HTMLInputElement>(null);
  const rateRef = useRef<HTMLElement | null>(null);
  const narrationRef = useRef<HTMLElement | null>(null);
  const tagRef = useRef<HTMLInputElement>(null);
  const discountRef = useRef<HTMLInputElement | null>(null);

  function enterTo(next: React.RefObject<HTMLElement | null>, fallback?: React.RefObject<HTMLElement | null>) {
    return (e: React.KeyboardEvent) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      const el = next.current as (HTMLElement & { disabled?: boolean }) | null;
      if (el && !el.disabled) el.focus();
      else fallback?.current?.focus();
    };
  }

  function changeSaleTab(next: RecordTabKey) {
    setSaleTab(next);
    if (next === 'create') setTimeout(() => tagRef.current?.focus(), 60);
  }
  // Existing-tab keys (owner scheme): F2 New, F8 Search, Esc Clear
  // search — each page for its own Existing tab. Sales stands aside
  // while the inline Return panel is open; modal pop-ups stand aside
  // in the helper.
  useExistingShortcuts({
    active: isSales && saleTab === 'existing' && sectionOn && !returnFor,
    onNew: () => changeSaleTab('create'),
  });
  const clearTagForm = () => {
    setTProductId(''); setTTagNo(''); setTGross(''); setTNet('');
    setTPurity(''); setTLabour(''); setTStones('');
  };
  function openItemEdit(i: StockItem) {
    setItemDetailsId(null); setItemDeletingId(null);
    fail(''); setNotice('');
    setItemEditingId(i.id);
    setTProductId(i.product_id); setTTagNo(i.tag_no);
    setTGross(String(i.gross_weight)); setTNet(String(i.net_weight));
    setTPurity(String(i.purity)); setTLabour(String(i.labour)); setTStones(String(i.stone_charges));
    setItemTab('create');
    setTimeout(() => productRef.current?.focus(), 60);
  }
  // Cancel (button or Esc while editing) drops the edit and returns
  // to Existing; in plain create, Cancel keeps the typed fields.
  function cancelTagForm() {
    if (itemEditingId) { setItemEditingId(null); clearTagForm(); }
    setItemTab('existing');
  }
  useExistingShortcuts({
    active: isStock && itemTab === 'existing' && sectionOn,
    // F2 = New: never land in a half-finished edit.
    onNew: () => { setItemEditingId(null); clearTagForm(); setItemTab('create'); },
  });

  const formOpen = isSales && saleTab === 'create' && sectionOn;
  const stockFormOpen = isStock && itemTab === 'create' && sectionOn;
  const productRef = useRef<HTMLElement | null>(null);
  usePageShortcuts({
    // F2 saves exactly as the form's Save button does (through the
    // save-confirmation pop-up) — Sales only in the plain create/edit
    // context: when a post/return/view panel is open, F2 keeps its
    // previous meaning (the shell handler clicks Confirm post).
    onSave: formOpen && !postConfirm && !returnFor && !view
      ? () => { void saveDraft({ preventDefault: () => undefined } as unknown as React.FormEvent); }
      : stockFormOpen
        ? () => { void saveTag({ preventDefault: () => undefined } as unknown as React.FormEvent); }
        : undefined,
    saveEnabled: !busy,
    onF8: formOpen
      ? () => { tagRef.current?.focus(); tagRef.current?.select(); }
      : stockFormOpen
        ? () => { productRef.current?.focus(); }
        : undefined,
    onF4: formOpen ? () => { const el = customerRef.current as HTMLInputElement | null; el?.focus(); el?.select?.(); } : undefined,
    onF9: formOpen ? () => { discountRef.current?.focus(); discountRef.current?.select(); } : undefined,
    onF10: formOpen ? () => { receivedRef.current?.focus(); receivedRef.current?.select(); } : undefined,
    // Esc clears the entry being typed; header and cart stay (Sales),
    // the tag form fields clear (Stock Items create) — while editing
    // a tag, Esc cancels the edit back to Existing.
    onEsc: formOpen ? () => { setTagInput(''); tagRef.current?.focus(); } : stockFormOpen ? (itemEditingId ? cancelTagForm : clearTagForm) : undefined,
  });

  return (
    <div>
      {error && <p className="gv-error">{error}</p>}
      {notice && <p data-gv-success style={{ color: 'var(--gv-accent)' }}>{notice}</p>}

      {/* ================= STOCK ITEMS (TAGS) — /stock-items only ================= */}
      {isStock && sectionOn && (<>
      <h2 className="gv-visually-hidden">Stock Items (Tags)</h2>
      <RecordTabs
        createLabel={itemEditingId ? 'Edit Stock Item' : 'Create New Stock Item'}
        existingLabel={`Existing Stock Items (Tags)${(showDeletedItems ? deletedItems : items) ? ` (${(showDeletedItems ? deletedItems : items)!.length})` : ''}`}
        active={itemTab}
        onChange={setItemTab}
      />
      <EmployeeGuide mode={itemTab === 'create' ? 'create' : 'existing'} saveLabel={itemEditingId ? 'Save changes' : 'Tag item'} f8Label="Product" />
      <div style={{ display: itemTab === 'create' ? undefined : 'none' }}>
        <form noValidate onSubmit={saveTag} onKeyDown={formEnterChain} data-enter-chain className="gv-card" style={{ padding: '1rem', marginBottom: '1rem' }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(16rem, 100%), 1fr))', gap: '0 1rem' }}>
            <div className="gv-field">
              <label>Product</label>
              <div ref={(el) => { productRef.current = el?.querySelector('input') ?? null; }} onKeyDown={pickerEnterNext}>
                <SearchSelect
                  ariaLabel="Product"
                  placeholder="Select product…"
                  emptyText="No product found"
                  value={tProductId}
                  options={products.map((p) => ({ id: p.id, label: p.sku ? `${p.sku} - ${p.name}` : p.name, searchText: `${p.sku ?? ''} ${p.name}` }))}
                  onChange={(id) => setTProductId(id)}
                  onInvalidChange={markPickerInvalid('tag:product')}
                />
              </div>
            </div>
            <div className="gv-field">
              <label>Tag number</label>
              <input value={tTagNo} onChange={(e) => setTTagNo(e.target.value)} placeholder={itemEditingId ? 'Blank keeps the current tag' : 'Blank = assigned automatically'} />
            </div>
            <div className="gv-field">
              <label>Gross weight (g)</label>
              <NumericInput kind="weight" label="Gross weight (g)" value={tGross} onChange={(e) => setTGross(e.target.value)} placeholder="0.000" />
            </div>
            <div className="gv-field">
              <label>Net weight (g)</label>
              <NumericInput kind="weight" label="Net weight (g)" value={tNet} onChange={(e) => setTNet(e.target.value)} placeholder="0.000" />
            </div>
            <div className="gv-field">
              <label>Purity (of 96)</label>
              <NumericInput kind="purity96" label="Purity (of 96)" value={tPurity} onChange={(e) => setTPurity(e.target.value)} placeholder="e.g. 88 for 22k" />
            </div>
            <div className="gv-field">
              <label>Labour (Rs)</label>
              <NumericInput kind="amount" label="Labour (Rs)" value={tLabour} onChange={(e) => setTLabour(e.target.value)} placeholder="0" />
            </div>
            <div className="gv-field">
              <label>Stone charges (Rs)</label>
              <NumericInput kind="amount" label="Stone charges (Rs)" value={tStones} onChange={(e) => setTStones(e.target.value)} placeholder="0" />
            </div>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginTop: '0.5rem' }}>
            <button className="gv-btn" type="submit" disabled={busy} style={{ width: 'auto' }}>{busy ? <><VaultWheel size="sm" /> {itemEditingId ? 'Saving…' : 'Tagging…'}</> : itemEditingId ? 'Save changes' : 'Tag item'}</button>
            <button type="button" className="gv-btn-secondary" onClick={cancelTagForm}>Cancel</button>
          </div>
        </form>
      </div>

      <div style={{ display: itemTab === 'existing' ? undefined : 'none' }}>
        {(() => {
          const rows = (items ?? []).filter((i) => !plainCounter || !ownCounter || i.counter_id === ownCounter.id);
          const t = new Date().toLocaleDateString('en-CA'); const m = t.slice(0, 7);
          const live = rows.filter((r) => r.status !== 'draft');
          const isToday = (r: any) => String(r.doc_date).slice(0, 10) === t;
          const sum = (list: any[], f: (r: any) => number) => list.reduce((a, r) => a + (Number(f(r)) || 0), 0);
          return <SummaryStrip loading={items === null} items={[
            { label: 'Tagged items', value: rows.length },
            { label: 'In stock', value: rows.filter((r) => r.status === 'in_stock').length, tone: 'receive', onClick: () => setItemStatusFilter('in_stock') },
            { label: 'Sold', value: rows.filter((r) => r.status === 'sold').length, tone: 'deliver', onClick: () => setItemStatusFilter('sold') },
            { label: 'Stock gold', value: `${fmtGold(sum(rows.filter((r) => r.status === 'in_stock'), (r) => r.net_weight))} g` },
            ...(showDeletedItems && deletedItems?.length ? [{ label: 'Deleted', value: deletedItems.length, tone: 'delete' as const }] : []),
          ]} />;
        })()}
      <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap', marginBottom: '1rem' }}>
        <h3 className="gv-visually-hidden">{showDeletedItems ? 'Deleted stock items (tags)' : 'Existing stock items (tags)'}</h3>
        <span style={{ flex: 1 }} />
        {!showDeletedItems && (
          <select value={itemStatusFilter} onChange={(e) => setItemStatusFilter(e.target.value)} style={{ ...selectStyle, width: 'auto' }} aria-label="Status filter">
            <option value="">All items</option>
            <option value="in_stock">In stock</option>
            <option value="sold">Sold</option>
          </select>
        )}
        {!showDeletedItems && (plainCounter ? (
          <span
            aria-label={ownCounter ? `Counter: ${ownCounter.name || counters.find((c) => c.id === ownCounter.id)?.name || 'Assigned counter'}` : 'No counter assigned'}
            style={{ ...selectStyle, width: 'auto', display: 'inline-flex', alignItems: 'center' }}
          >
            {ownCounter
              ? (ownCounter.name || counters.find((c) => c.id === ownCounter.id)?.name || 'Assigned counter')
              : 'No counter assigned'}
          </span>
        ) : (
          <select value={itemCounterFilter} onChange={(e) => setItemCounterFilter(e.target.value)} style={{ ...selectStyle, width: 'auto' }} aria-label="Counter filter">
            <option value="">All counters</option>
            {counters.filter((c) => c.branch_id === effectiveBranchId).map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
            <option value="unassigned">Unassigned</option>
          </select>
        ))}
        <ShowDeletedToggle
          showDeleted={showDeletedItems}
          noun="tags"
          onToggle={() => { setShowDeletedItems((value) => !value); setItemDetailsId(null); setItemDeletingId(null); setItemRestoring(null); }}
        />
      </div>

      {shownItems === null && <ListLoading />}
      {shownItems !== null && shownItems.length === 0 && (
        <ListEmpty>{showDeletedItems ? 'No deleted stock items.' : 'No stock items match this filter yet — tag the first one in the Create tab.'}</ListEmpty>
      )}
      {shownItems !== null && shownItems.length > 0 && (
        <>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem 0.75rem', alignItems: 'center' }}>
            <div style={{ flex: '1 1 16rem', minWidth: 0 }}>
              <RecordPagerBar pager={itemsPager} noun="items" />
            </div>
            <ListExportButtons
              title={showDeletedItems ? 'Deleted stock items (tags)' : 'Existing stock items (tags)'}
              pageKey="stock_items"
              rows={itemsPager.filteredRows}
              criteria={[
                itemsPager.query.trim() && `Search: "${itemsPager.query.trim()}"`,
                !showDeletedItems && itemStatusFilter && `Status: ${itemStatusFilter === 'sold' ? 'Sold' : 'In stock'}`,
                !showDeletedItems && effectiveItemCounterFilter && `Counter: ${effectiveItemCounterFilter === 'unassigned' ? 'Unassigned' : counters.find((c) => c.id === effectiveItemCounterFilter)?.name || ownCounter?.name || ''}`,
                !showDeletedItems && plainCounter && !ownCounter && 'No counter assigned',
                showDeletedItems && 'Deleted records',
              ].filter(Boolean).join(' · ') || undefined}
              columns={[
                { header: 'Tag', value: (i) => i.tag_no, width: 18 },
                { header: 'Product', value: (i) => i.product_name, width: 28 },
                { header: 'Branch', value: (i) => branchById.get(i.branch_id)?.name ?? null, width: 22 },
                { header: 'Counter', value: (i) => i.counter_name ?? 'Unassigned', width: 20 },
                { header: 'Status', value: (i) => showDeletedItems ? 'Deleted' : i.status === 'sold' ? 'Sold' : 'In stock', width: 13 },
                { header: 'Net (g)', value: (i) => i.net_weight, kind: 'gold', total: true, width: 15 },
                { header: 'Labour (Rs)', value: (i) => i.labour, kind: 'money', total: true, width: 16 },
              ]}
            />
          </div>
          <div className="gv-table-wrap">
            <table className="gv-table" style={{ width: '100%' }}>
              <thead>
                <tr><th>Tag</th><th>Branch</th><th>Counter</th><th>Status</th><th className="gv-num">Net (g)</th><th className="gv-num">Labour (Rs)</th><th>Action</th></tr>
              </thead>
              <tbody>
                {itemsPager.pageRows.map((i) => (
                  <Fragment key={i.id}>
                    <tr>
                      <td>
                        <strong>{i.tag_no}</strong>
                        <br />
                        <span className="gv-muted">{i.product_name}</span>
                      </td>
                      <td>{branchById.get(i.branch_id)?.name ?? '—'}</td>
                      <td>{i.counter_name ?? 'Unassigned'}</td>
                      <td>
                        {showDeletedItems
                          ? <DeletedBadge />
                          : <ToneBadge tone={i.status === 'sold' ? 'muted' : 'ok'}>{i.status === 'sold' ? 'Sold' : 'In stock'}</ToneBadge>}
                      </td>
                      <td className="gv-num">{fmtGold(i.net_weight)}</td>
                      <td className="gv-num">{fmtRs(i.labour)}</td>
                      <td>
                        {itemDeletingId === i.id ? (
                          <InlineDeleteConfirm
                            impact={`Delete tag ${i.tag_no} — ${i.product_name}, net ${fmtGold(i.net_weight)} g. Its stock is reversed out of the branch.`}
                            reason={itemDeleteReason}
                            onReasonChange={setItemDeleteReason}
                            onConfirm={() => void deleteItem(i.id)}
                            onCancel={() => setItemDeletingId(null)}
                            busy={busy}
                            reasonLabel="Delete reason"
                          />
                        ) : (
                          <ActionStack>
                            <ActionButton action="details" onClick={() => setItemDetailsId(i.id)}>
                              Details
                            </ActionButton>
                            {itemActions(i)}
                          </ActionStack>
                        )}
                      </td>
                    </tr>
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {detailsItem && (
        <DetailsDialog
          title={detailsItem.tag_no}
          badge={showDeletedItems
            ? <DeletedBadge />
            : <ToneBadge tone={detailsItem.status === 'sold' ? 'muted' : 'ok'}>{detailsItem.status === 'sold' ? 'Sold' : 'In stock'}</ToneBadge>}
          onClose={() => setItemDetailsId(null)}
          actions={itemActions(detailsItem)}
        >
                        <div style={{ display: 'flex', gap: '0.5rem 1.25rem', flexWrap: 'wrap' }}>
                          <span><span className="gv-muted">Product: </span>{detailsItem.product_name}</span>
                          <span><span className="gv-muted">Branch: </span>{branchById.get(detailsItem.branch_id)?.name ?? '—'}</span>
                          <span><span className="gv-muted">Counter: </span>{detailsItem.counter_name ?? 'Unassigned'}</span>
                          <span><span className="gv-muted">Gross: </span>{fmtGold(detailsItem.gross_weight)} g</span>
                          <span><span className="gv-muted">Net: </span>{fmtGold(detailsItem.net_weight)} g</span>
                          <span><span className="gv-muted">Purity: </span>{fmtGold4(detailsItem.purity)} /96</span>
                          <span><span className="gv-muted">Labour: </span>Rs {fmtRs(detailsItem.labour)}</span>
                          <span><span className="gv-muted">Stones: </span>Rs {fmtRs(detailsItem.stone_charges)}</span>
                        </div>
                      
        </DetailsDialog>
      )}
      </div>
      </>)}

      {/* ================= SALES — /sales only ================= */}
      {isSales && sectionOn && (<>
      <h2 className="gv-visually-hidden">Sales</h2>
      <RecordTabs
        createLabel="Create New Sale"
        existingLabel={`Existing Sales${(showDeleted ? deletedDocs : docs) ? ` (${(showDeleted ? deletedDocs : docs)!.length})` : ''}`}
        active={saleTab}
        onChange={changeSaleTab}
      />
      {saleTab === 'create' && (
        <ShortcutStrip bold separator=" || " keys={[
          { kbd: 'F2', label: 'Save Record' },
          { kbd: 'F4', label: 'Customer' },
          { kbd: 'F8', label: 'Tag' },
          ...(lines.length > 0 ? [{ kbd: 'F9', label: 'Discount' }] : []),
          { kbd: 'F10', label: 'Received Amount' },
          { kbd: 'Esc', label: 'Clear line' },
          { kbd: 'Enter', label: 'Next field' },
        ]} />
      )}
      {saleTab === 'existing' && <EmployeeGuide mode="existing" />}

      {/* ---------- create / edit panel ---------- */}
      <div style={{ display: saleTab === 'create' ? undefined : 'none' }}>
        <form noValidate onSubmit={saveDraft} className="gv-card" style={{ padding: '1rem', marginBottom: '1rem' }}>
          <h3 className="gv-visually-hidden">{editingId ? 'Edit draft — Ready-made Sale (SL)' : 'New Ready-made Sale (SL)'}</h3>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(16rem, 100%), 1fr))', gap: '0 1rem' }}>
            <div className="gv-field">
              <label>Customer</label>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem', marginBottom: '0.5rem' }}>
                <button type="button" className={customerMode === 'party' ? 'gv-btn' : 'gv-btn-secondary'} style={{ width: 'auto' }} onClick={() => setCustomerMode('party')}>Existing customer</button>
                <button type="button" className={customerMode === 'walkin' ? 'gv-btn' : 'gv-btn-secondary'} style={{ width: 'auto' }} onClick={() => setCustomerMode('walkin')}>Walk-in</button>
              </div>
              {customerMode === 'party' ? (
                <>
                  <div ref={(el) => { customerRef.current = el?.querySelector('input') ?? null; }} onKeyDown={enterTo(dateRef)}>
                    <SearchSelect
                      ariaLabel="Customer"
                      placeholder="Select party…"
                      emptyText="No party found"
                      value={fPartyId}
                      options={parties.map(partyOption)}
                      onChange={(id) => setFPartyId(id)}
                      onInvalidChange={markPickerInvalid('form:party')}
                    />
                  </div>
                </>
              ) : (
                <>
                  <input ref={(el) => { customerRef.current = el; }} value={fCustomerName} onChange={(e) => setFCustomerName(e.target.value)} onKeyDown={enterTo(dateRef)} placeholder="Customer name (printed on the voucher)" />
                  <span className="gv-muted" style={{ fontSize: '0.85rem' }}>Walk-in — the sale must be paid in full at posting.</span>
                </>
              )}
            </div>
            <div className="gv-field">
              <label>Date</label>
              <input type="date" required ref={(el) => { dateRef.current = el; }} value={fDate} onChange={(e) => setFDate(e.target.value)} onKeyDown={enterTo(sessionRef, receivedRef)} />
            </div>
            <div className="gv-field">
              <label>Counter session (cash received)</label>
              {effectiveSessions.length > 0 ? (
                <div ref={(el) => { sessionRef.current = el?.querySelector('input') ?? null; }} onKeyDown={enterTo(receivedRef)}>
                  <CounterSessionField
                    sessions={effectiveSessions}
                    ariaLabel="Counter session"
                    placeholder="No counter movement"
                    emptyText="No counter found"
                    value={fSessionId}
                    onChange={(id) => setFSessionId(id)}
                    onInvalidChange={markPickerInvalid('form:session')}
                    formatOpenedAt={fmtDate}
                  />
                </div>
              ) : (
                <>
                  <select value="" disabled style={selectStyle}><option value="">No open session</option></select>
                  <span className="gv-muted" style={{ fontSize: '0.85rem' }}>
                    <NoCounterSessionText counters={counters} branchId={effectiveBranchId} onOpened={async (sid) => { await reloadDocs(); setFSessionId(sid); }} />
                  </span>
                </>
              )}
            </div>
          </div>

          <PartyBalancePanel balance={partyBalance} curGold={balanceView.curGold} curAmount={balanceView.curAmount} updGold={balanceView.updGold} updAmount={balanceView.updAmount} />

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(16rem, 100%), 1fr))', gap: '0 1rem' }}>
            <div className="gv-field gv-gc-paid-row">
              <label style={{ flex: '0 0 9.5rem' }}>Received Amount (Rs)</label>
              <NumericInput kind="amount" label="Received Amount (Rs)" aria-label="Received Amount (Rs)" ref={receivedRef} data-hotkey="received" value={fReceivedAmount} onChange={(e) => setFReceivedAmount(e.target.value)} onKeyDown={enterTo(rateRef)} placeholder="0" />
            </div>
            <div className="gv-field">
              <label>Gold rate (Rs per gram)</label>
              <NumericInput kind="rate" label="Gold rate (Rs per gram)" ref={(el) => { rateRef.current = el; }} value={fGoldRate} onChange={(e) => { setFGoldRate(e.target.value); goldRatePrefill.markEdited(); }} onKeyDown={enterTo(narrationRef)} placeholder="0" />
            </div>
            <div className="gv-field">
              <label>Narration</label>
              <input ref={(el) => { narrationRef.current = el; }} value={fNarration} onChange={(e) => setFNarration(e.target.value)} onKeyDown={enterTo(tagRef)} placeholder="Optional note on this document" />
            </div>
          </div>

          {/* ---------- tag lookup + line editor ---------- */}
          <h4 style={{ marginBottom: '0.5rem' }}>Sold items — by tag</h4>
          <div className="gv-gc-entry-scroll" style={{ marginBottom: '0.75rem' }}>
          <div className="gv-gc-entry2" style={{ minWidth: 0 }}>
            <div className="gv-field gv-gc-f-prod">
              <label>Tag number</label>
              <input
                ref={tagRef}
                data-hotkey="search"
                value={tagInput}
                onChange={(e) => setTagInput(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addTag(); } }}
                placeholder="Type or scan the tag, then Add"
              />
            </div>
            <div className="gv-field gv-gc-add-field" style={{ flex: '0 0 auto', minWidth: 'auto' }}>
              <label>&nbsp;</label>
              <ActionButton action="add" noSaveConfirm disabled={tagBusy} onClick={() => addTag()}>
                {tagBusy ? <><VaultWheel size="sm" /> Looking up…</> : 'Add tag'}
              </ActionButton>
            </div>
          </div>
          </div>
          {lines.length === 0 ? (
            <p className="gv-muted">No tags added yet — a sale needs at least one in-stock tag from this branch.</p>
          ) : (
            <div className="gv-table-wrap">
              <table className="gv-table">
                <thead>
                  <tr><th>Tag</th><th className="gv-num">Net (g)</th><th className="gv-num">Purity /96</th><th className="gv-num">Pure (g)</th><th className="gv-num">Gold value (Rs)</th><th className="gv-num">Labour (Rs)</th><th className="gv-num">Stones (Rs)</th><th className="gv-num">Discount (Rs)</th><th className="gv-num">Line total (Rs)</th><th></th></tr>
                  <tr className="gv-gc-cart-totals">
                    <th></th>
                    <th className="gv-num" aria-label={`Total Net ${fmtGold(lines.reduce((a, l) => a + (parseNum(l.netWeight) ?? 0), 0))} g`}>{fmtGold(lines.reduce((a, l) => a + (parseNum(l.netWeight) ?? 0), 0))} g</th>
                    <th></th>
                    <th className="gv-num" aria-label={`Total Pure ${fmtGold4(previews.reduce((a, p) => a + (p ? p.pure : 0), 0))} g`}>{fmtGold4(previews.reduce((a, p) => a + (p ? p.pure : 0), 0))} g</th>
                    <th className="gv-num" aria-label={`Total Gold value Rs ${fmtRs(totals.goldValue)}`}>{fmtRs(totals.goldValue)}</th>
                    <th className="gv-num" aria-label={`Total Labour Rs ${fmtRs(totals.labour)}`}>{fmtRs(totals.labour)}</th>
                    <th className="gv-num" aria-label={`Total Stones Rs ${fmtRs(totals.stones)}`}>{fmtRs(totals.stones)}</th>
                    <th className="gv-num" aria-label={`Total Discount Rs ${fmtRs(totals.discount)}`}>{fmtRs(totals.discount)}</th>
                    <th className="gv-num" aria-label={`Total Rs ${fmtRs(totals.total)}`}>{fmtRs(totals.total)}</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((l, i) => {
                    const p = previews[i];
                    return (
                      <Fragment key={l.stockItemId}>
                        <tr>
                          <td><strong>{l.tagNo}</strong><br /><span className="gv-muted">{l.productName}</span></td>
                          <td className="gv-num">{fmtGold(l.netWeight)}</td>
                          <td className="gv-num">{fmtGold4(l.purity)}</td>
                          <td className="gv-num">{p ? fmtGold4(p.pure) : '—'}</td>
                          <td className="gv-num">{p ? fmtRs(p.goldValue) : '—'}</td>
                          <td className="gv-num">{fmtRs(l.labour)}</td>
                          <td className="gv-num">{fmtRs(l.stoneCharges)}</td>
                          <td className="gv-num">
                            <NumericInput kind="amount" label="Discount (Rs)" aria-label="Discount (Rs)" ref={i === 0 ? (el) => { discountRef.current = el; } : undefined} data-hotkey="discount" value={l.discount} onChange={(e) => setLine(i, { discount: e.target.value })} onKeyDown={enterTo(receivedRef)} placeholder="0" style={{ ...inputStyle, width: '6rem', minWidth: '5.5rem', minHeight: '2.25rem', padding: '0.35rem 0.6rem', textAlign: 'right' }} />
                          </td>
                          <td className="gv-num">{p ? fmtRs(p.lineTotal) : '—'}</td>
                          <td style={{ whiteSpace: 'nowrap' }}>
                            <ActionButton action="delete" onClick={() => requestRemoveLine(i)}>Delete</ActionButton>
                          </td>
                        </tr>
                        {p && p.discountPct !== null && p.discountPct > discountLimit && (
                          <tr>
                            <td colSpan={10}>
                              <p className="gv-error" style={{ margin: 0 }}>
                                Tag {l.tagNo}: this discount is {p.discountPct.toFixed(1)}% of the line — above the company limit of {discountLimit}%. Posting
                                needs the discount-approval right.
                              </p>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {(receivedPreview || anyBigDiscount) && (
            <p style={{ borderLeft: '0.25rem solid var(--gv-accent)', padding: '0.5rem 0.75rem', background: 'var(--gv-bg)', marginTop: '1rem' }}>
              {receivedPreview && (
                <>Received: Rs {fmtRs(receivedPreview.received)} ·{' '}
                {receivedPreview.shortfall > 0
                  ? customerMode === 'party'
                    ? <>Shortfall of <strong>Rs {fmtRs(receivedPreview.shortfall)}</strong> becomes a receivable on the customer&apos;s balance.</>
                    : <><strong>Shortfall of Rs {fmtRs(receivedPreview.shortfall)}</strong> — a walk-in sale must be paid in full; posting will be refused.</>
                  : receivedPreview.shortfall < 0
                    ? <>That is Rs {fmtRs(-receivedPreview.shortfall)} MORE than the total — check the received amount.</>
                    : <>Paid in full.</>}
                </>
              )}
              {anyBigDiscount && <> At least one line&apos;s discount is above the company limit of {discountLimit}% — posting needs discount approval.</>}
            </p>
          )}

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginTop: '0.5rem' }}>
            <button className="gv-btn" type="submit" disabled={busy} style={{ width: 'auto' }}>
              {busy ? <><VaultWheel size="sm" /> Saving…</> : editingId ? 'Save changes' : 'Create draft'}
            </button>
            <button type="button" className="gv-btn-secondary" onClick={() => { setEditingId(null); setSaleTab('existing'); }}>Cancel</button>
          </div>
        </form>

        {/* ---------- cart-line delete guard (Gold Cast standard) ---------- */}
        {lineDelete && lines[lineDelete.index] && (() => {
          const l = lines[lineDelete.index];
          const p = previews[lineDelete.index];
          const lineText = <><strong>Tag {l.tagNo}</strong> — {l.productName}{p ? <>, Line total <strong>Rs {fmtRs(p.lineTotal)}</strong></> : null}</>;
          return (
            <ConfirmDialog
              title={lineDelete.puzzle ? 'Saved line — solve to delete' : 'Delete this sale line?'}
              onCancel={() => { setLineDelete(null); setPuzzleAnswer(''); setPuzzleError(''); }}
            >
              {lineDelete.puzzle ? (
                <>
                  <p style={{ margin: '0 0 0.7rem' }}>This line is from the saved record: {lineText}. Solve the maths puzzle to delete it from the cart.</p>
                  <div className="gv-field" style={{ marginBottom: '0.5rem' }}>
                    <label htmlFor="gv-sales-puzzle">What is {lineDelete.puzzle.a} {lineDelete.puzzle.op} {lineDelete.puzzle.b}?</label>
                    <input
                      id="gv-sales-puzzle"
                      aria-label="Maths puzzle answer"
                      inputMode="numeric"
                      autoComplete="off"
                      value={puzzleAnswer}
                      onChange={(e) => { setPuzzleAnswer(e.target.value); setPuzzleError(''); }}
                      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); confirmRemoveLine(); } }}
                      placeholder="Answer"
                    />
                  </div>
                  {puzzleError && <p className="gv-error" role="alert" style={{ margin: '0 0 0.5rem' }}>{puzzleError}</p>}
                </>
              ) : (
                <p style={{ margin: '0 0 0.9rem' }}>Delete {lineText} from the cart? This record is not saved yet.</p>
              )}
              <div className="gv-dialog-actions">
                <ActionButton action="cancel" onClick={() => { setLineDelete(null); setPuzzleAnswer(''); setPuzzleError(''); }}>Cancel</ActionButton>
                <ActionButton action="delete" onClick={confirmRemoveLine}>Delete</ActionButton>
              </div>
            </ConfirmDialog>
          );
        })()}
      </div>

      <div style={{ display: saleTab === 'existing' ? undefined : 'none' }}>
        {(() => {
          const rows = docs ?? [];
          const t = new Date().toLocaleDateString('en-CA'); const m = t.slice(0, 7);
          const live = rows.filter((r) => r.status !== 'draft');
          const isToday = (r: any) => String(r.doc_date).slice(0, 10) === t;
          const sum = (list: any[], f: (r: any) => number) => list.reduce((a, r) => a + (Number(f(r)) || 0), 0);
          return <SummaryStrip loading={docs === null} items={[
            { label: 'Today sales', value: live.filter(isToday).length },
            { label: 'Today amount', value: `Rs ${fmtRs(sum(live.filter(isToday), (r) => r.total_amount))}` },
            { label: 'Drafts pending', value: rows.filter((r) => r.status === 'draft').length, tone: 'edit', onClick: () => setStatusFilter('draft') },
            { label: 'This month', value: live.filter((r) => String(r.doc_date).slice(0, 7) === m).length },
            ...(showDeleted && deletedDocs?.length ? [{ label: 'Deleted', value: deletedDocs.length, tone: 'delete' as const }] : []),
          ]} />;
        })()}
      <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap', marginBottom: '1rem' }}>
        <h3 className="gv-visually-hidden">{showDeleted ? 'Deleted sales' : 'Existing sales'}</h3>
        <span style={{ flex: 1 }} />
        {!showDeleted && (
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} style={{ ...selectStyle, width: 'auto' }} aria-label="Status filter">
            <option value="">All statuses</option>
            <option value="draft">Draft</option>
            <option value="posted">Posted</option>
          </select>
        )}
        <ShowDeletedToggle
          showDeleted={showDeleted}
          noun="sales"
          onToggle={() => { setShowDeleted((value) => !value); setDetailsId(null); setDeletingId(null); setPostConfirm(null); setReturnFor(null); setReturnConfirm(false); setRestoring(null); }}
        />
        {!showDeleted && (
          <button className="gv-btn" style={{ width: 'auto' }} onClick={openCreate}>New Sale</button>
        )}
      </div>

      {shownDocs === null && <ListLoading />}
      {shownDocs !== null && shownDocs.length === 0 && (
        <ListEmpty>{showDeleted ? 'No deleted sales.' : 'No sales match this filter yet — create the first one in the Create tab.'}</ListEmpty>
      )}
      {shownDocs !== null && shownDocs.length > 0 && (
        <>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem 0.75rem', alignItems: 'center' }}>
            <div style={{ flex: '1 1 16rem', minWidth: 0 }}>
              <RecordPagerBar pager={docsPager} noun="documents" />
            </div>
            <ListExportButtons
              title={showDeleted ? 'Deleted sales' : 'Existing sales'}
              pageKey="sales"
              rows={docsPager.filteredRows}
              criteria={[
                docsPager.query.trim() && `Search: "${docsPager.query.trim()}"`,
                !showDeleted && statusFilter && `Status: ${statusFilter === 'draft' ? 'Draft' : 'Posted'}`,
                showDeleted && 'Deleted records',
              ].filter(Boolean).join(' · ') || undefined}
              columns={[
                { header: 'Document', value: (d) => d.company_doc_no ?? 'Draft', width: 18 },
                { header: 'Branch Serial', value: (d) => d.branch_serial_no, width: 16 },
                { header: 'Date', value: (d) => d.doc_date, kind: 'date', width: 13 },
                { header: 'Customer', value: (d) => customerLabel(d), width: 26 },
                { header: 'Customer type', value: (d) => d.party_id ? null : 'Walk-in', width: 15 },
                { header: 'Status', value: (d) => showDeleted ? 'Deleted' : d.is_return ? 'Return' : d.status === 'posted' ? 'Posted' : 'Draft', width: 13 },
                { header: 'Total (Rs)', value: (d) => d.total_amount, kind: 'money', total: true, width: 16 },
                { header: 'Received (Rs)', value: (d) => d.received_amount, kind: 'money', total: true, width: 17 },
              ]}
            />
          </div>
          <div className="gv-table-wrap">
            <table className="gv-table" style={{ width: '100%' }}>
              <thead>
                <tr><th>Document</th><th>Customer</th><th>Status</th><th className="gv-num">Total (Rs)</th><th className="gv-num">Received (Rs)</th><th>Action</th></tr>
              </thead>
              <tbody>
                {docsPager.pageRows.map((d) => (
                  <Fragment key={d.id}>
                    <tr>
                      <td>
                        <strong>{d.company_doc_no ?? 'Draft'}</strong>
                        <br />
                        <span className="gv-muted">{[d.branch_serial_no, fmtDate(d.doc_date)].filter(Boolean).join(' · ')}</span>
                        {d.is_return && <><br /><span className="gv-muted">Return (SLR)</span></>}
                      </td>
                      <td>
                        <strong>{customerLabel(d)}</strong>
                        {!d.party_id && <><br /><span className="gv-muted">Walk-in</span></>}
                      </td>
                      <td>
                        {showDeleted
                          ? <DeletedBadge />
                          : d.is_return
                            ? <ToneBadge tone="muted">Return</ToneBadge>
                            : d.status === 'posted'
                              ? <ToneBadge tone="ok">Posted</ToneBadge>
                              : <ToneBadge tone="muted">Draft</ToneBadge>}
                      </td>
                      <td className="gv-num">{fmtRs(d.total_amount)}</td>
                      <td className="gv-num">{fmtRs(d.received_amount)}</td>
                      <td>
                        {deletingId === d.id ? (
                          <InlineDeleteConfirm
                            impact={`Delete this draft — ${d.line_count} item(s), total Rs ${fmtRs(d.total_amount)}. Nothing has posted, so no tags are marked sold and no balances change.`}
                            reason={deleteReason}
                            onReasonChange={setDeleteReason}
                            onConfirm={() => void doDelete(d.id)}
                            onCancel={() => setDeletingId(null)}
                            busy={busy}
                            reasonLabel="Delete reason"
                          />
                        ) : (
                          <ActionStack>
                            <ActionButton action="details" onClick={() => void toggleDetails(d)}>
                              Details
                            </ActionButton>
                            {docActions(d)}
                          </ActionStack>
                        )}
                      </td>
                    </tr>
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}


      {detailsDoc && (
        <DetailsDialog
          wide
          title={detailsDoc.company_doc_no ?? 'Draft'}
          badge={showDeleted
            ? <DeletedBadge />
            : detailsDoc.is_return
              ? <ToneBadge tone="muted">Return</ToneBadge>
              : detailsDoc.status === 'posted'
                ? <ToneBadge tone="ok">Posted</ToneBadge>
                : <ToneBadge tone="muted">Draft</ToneBadge>}
          onClose={() => setDetailsId(null)}
          actions={docActions(detailsDoc)}
        >
                        {showDeleted ? (
                          <div style={{ display: 'flex', gap: '0.5rem 1.25rem', flexWrap: 'wrap' }}>
                            <span><span className="gv-muted">Customer: </span>{customerLabel(detailsDoc)}</span>
                            <span><span className="gv-muted">Date: </span>{fmtDate(detailsDoc.doc_date)}</span>
                            <span><span className="gv-muted">Items: </span>{detailsDoc.line_count}</span>
                            <span><span className="gv-muted">Total: </span>Rs {fmtRs(detailsDoc.total_amount)}</span>
                            {detailsDoc.delete_reason && <span><span className="gv-muted">Delete reason: </span>{detailsDoc.delete_reason}</span>}
                          </div>
                        ) : view && view.id === detailsDoc.id ? (
                          <>
<p className="gv-muted" style={{ margin: '0.35rem 0' }}>
            Customer: <strong style={{ color: 'var(--gv-ink)' }}>{customerLabel(view)}</strong> ·{' '}
            {view.status === 'posted'
              ? <>Company document no. {view.company_doc_no ?? '—'} · Branch serial {view.branch_serial_no ?? '—'}</>
              : 'Draft — numbers are assigned on posting.'}
            {view.is_return && <> · Return of the original document</>}
            {view.gold_rate != null && <> · Gold rate: <strong style={{ color: 'var(--gv-ink)' }}>Rs {fmtRs(view.gold_rate)} /g</strong></>}
          </p>
          <div style={{ overflowX: 'auto' }}>
            <div className="gv-table-wrap">
            <table className="gv-table">
              <thead>
                <tr><th>Tag</th><th>Product</th><th className="gv-num">Net (g)</th><th className="gv-num">Purity /96</th><th className="gv-num">Pure (g)</th><th className="gv-num">Gold value (Rs)</th><th className="gv-num">Labour (Rs)</th><th className="gv-num">Stones (Rs)</th><th className="gv-num">Discount (Rs)</th><th className="gv-num">Line total (Rs)</th></tr>
              </thead>
              <tbody>
                {view.lines.map((l) => (
                  <tr key={l.id}>
                    <td><strong>{l.tag_no}</strong></td>
                    <td>{l.product_name}</td>
                    <td className="gv-num">{fmtGold(l.net_weight)}</td>
                    <td className="gv-num">{fmtGold4(l.purity)}</td>
                    <td className="gv-num">{fmtGold4(l.pure_weight)}</td>
                    <td className="gv-num">{fmtRs(l.gold_value)}</td>
                    <td className="gv-num">{fmtRs(l.labour)}</td>
                    <td className="gv-num">{fmtRs(l.stone_charges)}</td>
                    <td className="gv-num">{fmtRs(l.discount)}</td>
                    <td className="gv-num">{fmtRs(l.line_total)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={4}><strong>Totals</strong></td>
                  <td className="gv-num"><strong>{fmtGold4(view.totals.pure_weight)}</strong></td>
                  <td className="gv-num"><strong>{fmtRs(view.totals.gold_value)}</strong></td>
                  <td></td><td></td>
                  <td className="gv-num"><strong>{fmtRs(view.totals.discount)}</strong></td>
                  <td className="gv-num"><strong>{fmtRs(view.totals.line_total)}</strong></td>
                </tr>
              </tfoot>
            </table>
            </div>
          </div>
          <p style={{ margin: '0.5rem 0 0' }}>
            Total: Rs {fmtRs(view.total_amount)} · Received: Rs {fmtRs(view.received_amount)} ·{' '}
            {Number(view.total_amount) - Number(view.received_amount) > 0
              ? <>Receivable on the customer: <strong>Rs {fmtRs(Number(view.total_amount) - Number(view.received_amount))}</strong>.</>
              : 'Paid in full.'}
          </p>
          {view.status === 'posted' && view.posted_amount_delta !== null && (
            <p style={{ margin: '0.5rem 0 0' }}>
              Posted effect on the customer&apos;s cash balance: Rs {fmtRs(view.posted_amount_delta)}.
            </p>
          )}
          {view.narration && <p style={{ margin: '0.5rem 0 0' }}>Narration: {view.narration}</p>}
                          </>
                        ) : (
                          <WaitState size="md" />
                        )}
                      
        </DetailsDialog>
      )}

      {/* ---------- post confirmation (rule 14 pop-up; the Confirm post
          button keeps data-hotkey="post" so F2 still clicks it) ---------- */}
      {postConfirm && (
        <ConfirmDialog title="Post this Sale?" onCancel={closePostConfirm}>
          <p style={{ margin: '0 0 0.5rem' }}>
            Customer: <strong>{customerLabel(postConfirm)}</strong> · Date: <strong>{fmtDate(postConfirm.doc_date)}</strong> ·{' '}
            Items: <strong>{postConfirm.lines.map((l) => l.tag_no).join(', ')}</strong> ·{' '}
            Gold value: <strong>Rs {fmtRs(postConfirm.totals.gold_value)}</strong> · Discount: <strong>Rs {fmtRs(postConfirm.totals.discount)}</strong> ·{' '}
            Total: <strong>Rs {fmtRs(postConfirm.total_amount)}</strong> · Received: <strong>Rs {fmtRs(postConfirm.received_amount)}</strong>
            {Number(postConfirm.total_amount) - Number(postConfirm.received_amount) > 0 && (
              <> · Receivable on the customer: <strong>Rs {fmtRs(Number(postConfirm.total_amount) - Number(postConfirm.received_amount))}</strong></>
            )}
          </p>
          <p className="gv-muted" style={{ margin: '0 0 0.9rem' }}>
            Posting cannot be undone — a mistake is corrected with the paired Return (SLR).
          </p>
          <div className="gv-dialog-actions">
            <ActionButton action="cancel" disabled={busy} onClick={closePostConfirm}>Cancel</ActionButton>
            <button data-hotkey="post" className="gv-btn" style={{ width: 'auto' }} disabled={busy} onClick={doPost}>{busy ? <><VaultWheel size="sm" /> Posting…</> : 'Confirm post'}</button>
          </div>
        </ConfirmDialog>
      )}

      {/* ---------- return panel ---------- */}
      {returnFor && (
        <div style={{ border: '1px solid var(--gv-accent)', borderRadius: 'var(--gv-radius)', padding: '1rem', marginTop: '1rem' }}>
          <h4 style={{ marginTop: 0 }}>Create the Return for {returnFor.company_doc_no ?? 'this document'}?</h4>
          <p style={{ margin: '0.25rem 0' }}>
            The Return (SLR) <strong>fully reverses</strong> this sale — recorded effect
            {returnFor.posted_amount_delta !== null && <> (cash Rs {fmtRs(returnFor.posted_amount_delta)})</>}
            . The items come back <strong>under their same tags</strong>
            {' '}({returnFor.lines.map((l) => l.tag_no).join(', ')}). The original stays posted.
          </p>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(16rem, 100%), 1fr))', gap: '0 1rem', marginTop: '0.5rem' }}>
            <div className="gv-field">
              <label>Return date</label>
              <input type="date" required value={returnDate} onChange={(e) => setReturnDate(e.target.value)} />
            </div>
            <div className="gv-field">
              <label>Counter session (hands the received cash back)</label>
              {returnSessions.length > 0 ? (
                <div onKeyDown={pickerEnterNext}>
                  <CounterSessionField
                    sessions={returnSessions}
                    ariaLabel="Counter session"
                    placeholder="No counter movement"
                    emptyText="No counter found"
                    value={returnSessionId}
                    onChange={(id) => setReturnSessionId(id)}
                    onInvalidChange={markPickerInvalid('return:session')}
                    formatOpenedAt={fmtDate}
                  />
                </div>
              ) : (
                <>
                  <select value="" disabled style={selectStyle}><option value="">No open session</option></select>
                  <span className="gv-muted" style={{ fontSize: '0.85rem' }}>
                    <NoCounterSessionText counters={counters} branchId={returnFor?.branch_id} onOpened={async (sid) => { await reloadDocs(); setReturnSessionId(sid); }} />
                  </span>
                </>
              )}
            </div>
            <div className="gv-field">
              <label>Narration</label>
              <input value={returnNarration} onChange={(e) => setReturnNarration(e.target.value)} placeholder={`Blank = "Return of ${returnFor.company_doc_no ?? ''}"`} />
            </div>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginTop: '0.75rem' }}>
            <button className="gv-btn" style={{ width: 'auto' }} disabled={busy} onClick={() => { if (!returnDate) { fail('Choose the return date.'); return; } setReturnConfirm(true); }}>{busy ? <><VaultWheel size="sm" /> Posting return…</> : 'Confirm — post the Return'}</button>
            <button className="gv-btn-secondary" disabled={busy} onClick={() => setReturnFor(null)}>Cancel</button>
          </div>
        </div>
      )}
      </div>
      </>)}

      {/* ---------- rule 14 pop-up confirmations ---------- */}
      {itemRestoring && (
        <ConfirmAction
          title="Restore tagged stock item?"
          impact={`Restore tag ${itemRestoring.tag_no} — ${itemRestoring.product_name}, net ${fmtGold(itemRestoring.net_weight)} g, gross ${fmtGold(itemRestoring.gross_weight)} g, labour Rs ${fmtRs(itemRestoring.labour)}. Its stock is back in the branch.`}
          confirmLabel="Restore"
          busyLabel="Restoring…"
          busy={busy}
          onConfirm={() => void restoreItem(itemRestoring.id)}
          onCancel={closeItemRestoring}
        />
      )}
      {restoring && (
        <ConfirmAction
          title="Restore sale?"
          impact={`Restore ${restoring.company_doc_no ?? 'this draft'} — ${customerLabel(restoring)}, ${fmtDate(restoring.doc_date)}, ${restoring.line_count} item(s), total Rs ${fmtRs(restoring.total_amount)}, received Rs ${fmtRs(restoring.received_amount)}.`}
          confirmLabel="Restore"
          busyLabel="Restoring…"
          busy={busy}
          onConfirm={() => void restore(restoring.id)}
          onCancel={closeRestoring}
        />
      )}
      {returnFor && returnConfirm && (
        <ConfirmAction
          title={`Post the Return for ${returnFor.company_doc_no ?? 'this document'}?`}
          impact={<>
            The Return (SLR) fully reverses this sale — customer <strong>{customerLabel(returnFor)}</strong>,{' '}
            total <strong>Rs {fmtRs(returnFor.total_amount)}</strong>, received <strong>Rs {fmtRs(returnFor.received_amount)}</strong>
            {returnFor.posted_amount_delta !== null && <>, recorded cash effect <strong>Rs {fmtRs(returnFor.posted_amount_delta)}</strong></>},{' '}
            tags <strong>{returnFor.lines.map((l) => l.tag_no).join(', ')}</strong>.{' '}
            Return date: <strong>{fmtDate(returnDate)}</strong> · Counter session:{' '}
            <strong>{returnSessions.find((c) => c.open_session_id === returnSessionId)?.name ?? 'No counter movement'}</strong>
            {returnNarration.trim() !== '' && <> · Narration: <strong>{returnNarration.trim()}</strong></>}.
          </>}
          confirmLabel="Confirm — post the Return"
          busyLabel="Posting return…"
          busy={busy}
          onConfirm={() => void doReturn()}
          onCancel={closeReturnConfirm}
        />
      )}
    </div>
  );
}
