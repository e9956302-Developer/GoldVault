'use client';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { NoCounterSessionText } from '@/components/no-counter-session';
import { adoptVisitFromQuery } from '@/components/visit-bar';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';
import { ListExportButtons } from '@/components/list-export-buttons';
import { usePageShortcuts } from '@/components/use-page-shortcuts';
import { ShortcutStrip } from '@/components/shortcut-strip';
import { EmployeeGuide, useExistingShortcuts } from '@/components/employee-shortcuts';
import { RecordTabs, type RecordTabKey } from '@/components/record-tabs';
import { SummaryStrip } from '@/components/summary-strip';
import { PrintButton } from '@/components/print-button';
import {
  ActionButton, ActionStack, ConfirmAction, ConfirmDialog, DeletedBadge, DetailsDialog,
  InlineDeleteConfirm, ListEmpty, ListLoading,
  ShowDeletedToggle, ToneBadge,
} from '@/components/record-actions';
import { NumericInput } from '@/components/numeric-input';
import { SearchSelect } from '@/components/search-select';
import { NoBranchGuidance, useAssignedBranch, NO_BRANCH_MESSAGE } from '@/components/branch-selector';
import { validBranchGoldRate } from '@/lib/branch-gold-rate';
import { numericFieldErrors } from '@/lib/numeric';
import { usePartyBalance } from '@/components/use-party-balance';
import { VaultWheel, WaitState } from '@/components/vault-wheel';

// Jewellery Order (spec section 4) + Jewellery Order Return (section 5A) —
// JO / JOR. Compact fast-entry rebuild (REQ-137): two tabs (Create New
// Jewellery Order / Existing Jewellery Orders); Create is two panels — left: party / date /
// gold-rate row (Div 1) and the order lines worked as a single entry row +
// cart (Div 2); right (sticky): the party's live updated balances, Total
// bill / Payable read-outs, Discount / Other charges / Amount received,
// Notes, the counter-session control and Save Transaction (save AND post
// in one action). The branch comes from the signed-in account; the gold rate
// prefills from the branch gold rate register.
// The ORDER chain is DISTINCT BY DESIGN (decision 8 — never unified with
// the other modules; note the divisor is 12, not the 11.664 tola). It mirrors
// posting/jewellery-order.formula.ts exactly:
//   Polish      = Round(ItemWt / 12 * PolishRate, 2)   [default rate: product Waste]
//   TotalWeight = Round(ItemWt + Polish, 2)
//   Labour      = Round(ItemWt / 12 * LabourRate, 0)   [default rate: product "Impurity"]
//   GoldPrice   = Round(TotalWeight * GoldRate, 0)
//   TotalAmount = GoldPrice + Labour
// Head: TotalBill = SUM(TotalAmount); Discount = Round(Pct/100 * TotalBill, 0);
//   Payable = Round(TotalBill + Other - Discount, 0); Remaining = Payable - Receive.
// Posting charges the party's CASH balance once by the remaining amount (no
// gold effect). There is deliberately NO document link to Jewellery Receive
// (desktop design) — settlement between Order and Receive flows through the
// balances only. Line descriptions are no longer entered on this screen
// (front-end only): a stored description loaded with a draft is carried
// through an edit untouched and still displays in the Existing tab's document view.
// Posted documents are never edited; correction is the paired Return (JOR),
// which posts the exact inverse of the original's recorded deltas.
// The per-line figures below are previews mirroring the server formula —
// the server computes the posted figures.

interface PartyOpt { id: string; name: string; mobile: string | null }
interface ProductOpt {
  id: string; name: string; sku: string | null;
  waste: string | null; impurity: string | null;
}
interface CounterRow { id: string; branch_id: string; name: string; open_session_id: string | null; opened_at: string | null; i_may_open?: boolean }

interface DocRow {
  id: string;
  party_id: string;
  party_name: string;
  company_doc_no: string | null;
  branch_serial_no: string | null;
  doc_date: string;
  status: string;
  total_bill: string;
  payable_amount: string;
  receive_amount: string;
  remaining_amount: string;
  is_return: boolean;
  original_document_id: string | null;
  line_count: string | number;
  deleted_at?: string | null;
  delete_reason?: string | null;
}
interface LineRow {
  id: string;
  product_id: string; product_name: string; product_sku: string | null;
  item_weight: string; polish_rate: string; polish: string; total_weight: string;
  gold_price: string; no_of_pieces: string;
  labour_rate: string; labour: string; total_amount: string;
  description: string | null;
}
interface DocDetail {
  id: string;
  branch_id: string;
  party_id: string;
  party_name: string;
  company_doc_no: string | null;
  branch_serial_no: string | null;
  doc_date: string;
  status: string;
  gold_rate: string | null;
  total_bill: string;
  other_amount: string;
  discount_percent: string;
  discount_amount: string;
  payable_amount: string;
  receive_amount: string;
  remaining_amount: string;
  comments: string | null;
  counter_session_id: string | null;
  posted_amount_delta: string | null;
  is_return: boolean;
  original_document_id: string | null;
  lines: LineRow[];
  totals: { item_weight: string; total_weight: string; total_amount: string };
}

interface MeInfo {
  employeeId: string; companyId: string; branchId: string | null; rights: string[]; roles: string[];
  // Assigned branches from /auth/me (a Manager may be assigned a branch
  // with no home branch); branch = home branch object fallback.
  assignedBranches?: { id: string; name: string; code?: string | null; isPrimary?: boolean }[];
  branch?: { id: string; name: string; code?: string | null } | null;
}
interface RateEntry {
  id: string; rate: string; effective_at: string; source: string;
  set_by_name: string | null; change?: string | null;
}

interface CartLine {
  productId: string;
  itemWeight: string;
  polishRate: string;
  labourRate: string;
  noOfPieces: string;
  description: string; // carried through draft edits only; never entered here
  /** True when this line came from a saved Jewellery Order record (loaded
   *  via Edit). Deleting a saved line from the cart needs the maths puzzle;
   *  a line only added in this unsaved session needs a plain confirm
   *  (owner, 17 Dec 2026). Preserved through cart Edit + re-Add. */
  saved?: boolean;
}
interface EntryState { productId: string; itemWeight: string; polishRate: string; labourRate: string; noOfPieces: string; saved?: boolean }
const EMPTY_ENTRY: EntryState = { productId: '', itemWeight: '', polishRate: '', labourRate: '', noOfPieces: '' };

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

interface LinePreview { polish: number; totalWeight: number; labour: number; goldPrice: number; totalAmount: number }

export default function JewelleryOrderPage() {
  const { markPickerInvalid, pickerError, pickerErrorKeys } = usePickerInvalid();
  const [me, setMe] = useState<MeInfo | null>(null);
  // Working branch from the ASSIGNED branches (not the home branch
  // alone): drives counter sessions, list query and save bodies.
  const { branchId, noBranch } = useAssignedBranch(me);
  const [parties, setParties] = useState<PartyOpt[]>([]);
  const [products, setProducts] = useState<ProductOpt[]>([]);
  const [counters, setCounters] = useState<CounterRow[]>([]);
  const [docs, setDocs] = useState<DocRow[] | null>(null);
  const [deletedDocs, setDeletedDocs] = useState<DocRow[] | null>(null);
  const [statusFilter, setStatusFilter] = useState('');
  const [showDeleted, setShowDeleted] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<RecordTabKey>('create');

  // create-form state (preserved across tab switches)
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editBranchId, setEditBranchId] = useState('');
  const [fPartyId, setFPartyId] = useState('');
  // Visit Add Entry deep link: prefill party + adopt active visit.
  useEffect(() => { const pid = adoptVisitFromQuery(); if (pid) { setFPartyId(pid); } }, []);
  const [fDate, setFDate] = useState(today());
  const [fGoldRate, setFGoldRate] = useState('');
  const [entry, setEntry] = useState<EntryState>({ ...EMPTY_ENTRY });
  const [cart, setCart] = useState<CartLine[]>([]);
  const [fDiscountPercent, setFDiscountPercent] = useState('');
  const [fOtherAmount, setFOtherAmount] = useState('');
  const [fReceiveAmount, setFReceiveAmount] = useState('');
  const [fComments, setFComments] = useState('');
  const [fSessionId, setFSessionId] = useState('');
  // branch gold rate register
  const [rateEntry, setRateEntry] = useState<RateEntry | null>(null);
  const [currentRate, setCurrentRate] = useState<RateEntry | null>(null);
  const [ratePristine, setRatePristine] = useState(true);

  // view / confirm state (History)
  const [view, setView] = useState<DocDetail | null>(null);
  const [detailsId, setDetailsId] = useState<string | null>(null);
  const [postConfirm, setPostConfirm] = useState<DocDetail | null>(null);
  const [restoring, setRestoring] = useState<DocRow | null>(null);
  const [returnFor, setReturnFor] = useState<DocDetail | null>(null);
  const [returnDate, setReturnDate] = useState(today());
  const [returnSessionId, setReturnSessionId] = useState('');
  const [returnNarration, setReturnNarration] = useState('');
  const [deletingId, setDeletingId] = useState<string | null>(null);
  // Cart-line delete guard (owner, 17 Dec 2026): unsaved line -> confirm
  // prompt; saved-record line -> random maths puzzle, correct answer only.
  const [cartDelete, setCartDelete] = useState<{ index: number; puzzle: MathsPuzzle | null } | null>(null);
  const [puzzleAnswer, setPuzzleAnswer] = useState('');
  const [puzzleError, setPuzzleError] = useState('');
  const [deleteReason, setDeleteReason] = useState('');

  const partyRef = useRef<HTMLInputElement>(null);
  const dateRef = useRef<HTMLInputElement>(null);
  const rateRef = useRef<HTMLInputElement>(null);
  const productRef = useRef<HTMLInputElement>(null);
  const itemWtRef = useRef<HTMLInputElement>(null);
  const polishRef = useRef<HTMLInputElement>(null);
  const labourRef = useRef<HTMLInputElement>(null);
  const piecesRef = useRef<HTMLInputElement>(null);
  const discountRef = useRef<HTMLInputElement>(null);
  const otherRef = useRef<HTMLInputElement>(null);
  const receiveRef = useRef<HTMLInputElement>(null);
  const commentsRef = useRef<HTMLInputElement>(null);
  const saveRef = useRef<HTMLButtonElement>(null);
  // Description of a cart line loaded into the entry row for editing — kept
  // invisible so an edit never drops a stored line description.
  const pendingDescription = useRef('');

  const fail = useCallback((msg: string) => { setNotice(''); setError(msg); }, []);
  const notify = useCallback((msg: string) => { setError(''); setNotice(msg); }, []);

  const loadDocs = useCallback(async () => {
    if (!branchId) return;
    try {
      const params = new URLSearchParams({ branchId });
      if (statusFilter) params.set('status', statusFilter);
      setDocs(await api<DocRow[]>(`/jewellery-order?${params.toString()}`));
    } catch (err: any) { fail(err.message); }
  }, [statusFilter, branchId, fail]);

  const loadDeleted = useCallback(async () => {
    if (!branchId) return;
    try {
      setDeletedDocs(await api<DocRow[]>(`/jewellery-order?deleted=1&branchId=${encodeURIComponent(branchId)}`));
    } catch (err: any) { fail(err.message); }
  }, [branchId, fail]);

  useEffect(() => { loadDocs(); }, [loadDocs]);
  useEffect(() => { if (showDeleted) loadDeleted(); }, [showDeleted, loadDeleted]);

  useEffect(() => {
    (async () => {
      try { setMe(await api<MeInfo>('/auth/me')); } catch (err: any) { fail(err.message); }
      try { setParties(await api<PartyOpt[]>('/parties?picker=1&limit=200')); } catch (err: any) { (/Missing right/.test(err.message ?? '') ? undefined : fail(err.message)); }
      try { setProducts(await api<ProductOpt[]>('/products?picker=1&limit=200')); } catch (err: any) { (/Missing right/.test(err.message ?? '') ? undefined : fail(err.message)); }
      try { setCounters(await api<CounterRow[]>('/counters?picker=1')); } catch (err: any) { (/Missing right/.test(err.message ?? '') ? undefined : fail(err.message)); }
    })();
  }, [fail]);

  const reload = useCallback(async () => {
    await loadDocs();
    if (showDeleted) await loadDeleted();
    try { setParties(await api<PartyOpt[]>('/parties?picker=1&limit=200')); } catch { /* keep stale picker on a refresh hiccup */ }
    try { setCounters(await api<CounterRow[]>('/counters?picker=1')); } catch { /* same */ }
  }, [loadDocs, loadDeleted, showDeleted]);

  const partyById = useMemo(() => new Map(parties.map((p) => [p.id, p])), [parties]);
  const shownDocs = showDeleted ? deletedDocs : docs;
  const docsPager = useRecordPager(shownDocs ?? []);
  const productById = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const selectedParty = fPartyId ? partyById.get(fPartyId) : undefined;
  const partyBalance = usePartyBalance(fPartyId);

  const openSessionsFor = useCallback((branchId: string) =>
    counters.filter((c) => c.branch_id === branchId && c.open_session_id), [counters]);
  const effectiveBranchId = editingId ? (editBranchId || branchId) : branchId;
  const effectiveSessions = effectiveBranchId ? openSessionsFor(effectiveBranchId) : [];

  // ---------- line previews (mirror the server chain) ----------
  /** Effective line value: the typed value, else the product default the server will use. */
  const eff = useCallback((raw: string, fallback: string | null | undefined): number | null => {
    const v = parseNum(raw);
    if (v !== null) return v;
    if (raw.trim() !== '') return Number.NaN;
    const d = fallback == null ? null : parseNum(String(fallback));
    return d ?? 0;
  }, []);

  const previewFor = useCallback((l: { productId: string; itemWeight: string; polishRate: string; labourRate: string }): LinePreview | null => {
    const prod = l.productId ? productById.get(l.productId) : undefined;
    if (!prod) return null;
    const itemWt = parseNum(l.itemWeight);
    if (itemWt === null || Number.isNaN(itemWt)) return null;
    const polishRate = eff(l.polishRate, prod.waste);
    const labourRate = eff(l.labourRate, prod.impurity);
    const goldRate = parseNum(fGoldRate) ?? 0;
    if (polishRate === null || labourRate === null || [polishRate, labourRate, goldRate].some(Number.isNaN)) return null;
    // The order chain (decision 8 — divisor 12, NOT the tola):
    const perTwelve = itemWt / 12;
    const polish = roundHalfEven(perTwelve * polishRate, 2);
    const totalWeight = roundHalfEven(itemWt + polish, 2);
    const labour = roundHalfEven(perTwelve * labourRate, 0);
    const goldPrice = roundHalfEven(totalWeight * goldRate, 0);
    const totalAmount = goldPrice + labour;
    return { polish, totalWeight, labour, goldPrice, totalAmount };
  }, [productById, eff, fGoldRate]);

  const cartPreviews = useMemo(() => cart.map(previewFor), [cart, previewFor]);
  const entryPreview = useMemo(() => previewFor(entry), [entry, previewFor]);

  const totals = useMemo(() => {
    let itemWeight = 0; let totalBill = 0;
    cart.forEach((l, i) => {
      const w = parseNum(l.itemWeight);
      if (w !== null && !Number.isNaN(w)) itemWeight += w;
      const p = cartPreviews[i];
      if (p) totalBill += p.totalAmount;
    });
    return { itemWeight, totalBill };
  }, [cart, cartPreviews]);

  /** Head preview: the desktop head math over the cart previews. */
  const headPreview = useMemo(() => {
    if (cart.length === 0) return null;
    let totalBill = 0;
    for (let i = 0; i < cart.length; i++) {
      const p = cartPreviews[i];
      if (!p) return null;
      totalBill += p.totalAmount;
    }
    const other = parseNum(fOtherAmount);
    const pct = parseNum(fDiscountPercent);
    const receive = parseNum(fReceiveAmount);
    if ([other, pct, receive].some((v) => v !== null && Number.isNaN(v))) return null;
    const discount = roundHalfEven((totalBill * (pct ?? 0)) / 100, 0);
    const payable = roundHalfEven(totalBill + (other ?? 0) - discount, 0);
    const remaining = payable - (receive ?? 0);
    return { totalBill, discount, payable, remaining };
  }, [cart, cartPreviews, fOtherAmount, fDiscountPercent, fReceiveAmount]);

  // ---------- balances ----------
  const balanceView = useMemo(() => {
    if (!selectedParty || !partyBalance) return null;
    const curGold = Number(partyBalance.gold_balance);
    const curAmount = Number(partyBalance.amount_balance);
    // An order never moves gold; the amount balance rises once by Remaining
    // (Payable − Received), over cart + the un-added entry line, as in Gold Cast.
    const other = parseNum(fOtherAmount);
    const pct = parseNum(fDiscountPercent);
    const receive = parseNum(fReceiveAmount);
    const valid = cartPreviews.every((cp) => cp !== null)
      && [other, pct, receive].every((v) => v === null || !Number.isNaN(v));
    const totalBill = totals.totalBill + (entryPreview ? entryPreview.totalAmount : 0);
    const remaining = valid && (cart.length > 0 || entryPreview)
      ? roundHalfEven(totalBill + (other ?? 0) - roundHalfEven((totalBill * (pct ?? 0)) / 100, 0), 0) - (receive ?? 0)
      : 0;
    const updAmount = roundHalfEven(curAmount + remaining, 2);
    return { curGold, curAmount, updGold: curGold, updAmount };
  }, [selectedParty, partyBalance, totals, cart, cartPreviews, entryPreview, fOtherAmount, fDiscountPercent, fReceiveAmount]);

  function balanceColor(v: number): string {
    if (v > 0) return 'var(--gv-danger)';
    if (v < 0) return 'var(--gv-ok)';
    return 'var(--gv-ink)';
  }

  // ---------- branch gold rate register ----------
  const canSetRate = !!me && (me.rights.includes('*') || me.rights.includes('gold_rate.set'));
  // Owner ruling: prefill is the LATEST branch rate, not date-effective;
  // the date argument is kept for call-site shape and ignored.
  const resolveRateForDate = useCallback(async (_dateStr: string, applyPrefill: boolean) => {
    try {
      const entry = validBranchGoldRate(await api<RateEntry | null>(`/gold-rates/current?branchId=${encodeURIComponent(effectiveBranchId)}`));
      setRateEntry(entry);
      if (applyPrefill) setFGoldRate(entry ? String(entry.rate) : '');
    } catch { /* register read is best-effort; the field stays editable */ }
  }, [effectiveBranchId]);
  const resolveCurrentRate = useCallback(async () => {
    try {
      setCurrentRate(validBranchGoldRate(await api<RateEntry | null>(`/gold-rates/current?branchId=${encodeURIComponent(effectiveBranchId)}`)));
    } catch { /* same */ }
  }, [effectiveBranchId]);
  useEffect(() => {
    if (!effectiveBranchId) return;
    void resolveCurrentRate();
    void resolveRateForDate(fDate, ratePristine && !editingId);
    // Branch switch only: date/pristine changes are handled by onDateChange.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectiveBranchId, resolveCurrentRate, resolveRateForDate]);

  function onDateChange(v: string) {
    setFDate(v);
    if (ratePristine && !editingId && v) void resolveRateForDate(v, true);
  }

  async function setAsBranchRate() {
    const v = parseNum(fGoldRate);
    if (v === null || Number.isNaN(v) || v <= 0) { fail('Gold rate must be greater than 0 to set it as the branch rate.'); rateRef.current?.focus(); return; }
    setBusy(true);
    try {
      const entry = await api<RateEntry>('/gold-rates', { method: 'POST', body: JSON.stringify({ branchId: effectiveBranchId, rate: String(v), source: 'form' }) });
      setCurrentRate(entry);
      setRateEntry(entry);
      notify('Branch rate updated');
      void resolveCurrentRate();
    } catch (err: any) { fail(err.message); } finally { setBusy(false); }
  }

  const typedRateDiffers = (() => {
    const v = parseNum(fGoldRate);
    if (v === null || Number.isNaN(v)) return false;
    if (!currentRate) return v > 0;
    return Math.abs(v - Number(currentRate.rate)) > 0.0001;
  })();

  // ---------- cart ----------
  function chooseEntryProduct(productId: string) {
    const prod = productById.get(productId);
    setEntry((cur) => {
      // Owner ruling (17 Dec 2026): re-selecting the SAME product (Enter or
      // click after a cart Edit pushed the line back up) must not reload the
      // product defaults over factors the operator already changed — net
      // keeps calculating with the changed values. Defaults load only when
      // the product itself actually changes.
      if (productId !== '' && productId === cur.productId) return cur;
      return {
        ...cur,
        productId,
        polishRate: prod?.waste ?? '',
        labourRate: prod?.impurity ?? '',
      };
    });
  }

  function addToCart(): boolean {
    if (pickerErrorKeys(['form:product'])) { fail('Product: select the product from the list.'); productRef.current?.focus(); return false; }
    const prod = entry.productId ? productById.get(entry.productId) : undefined;
    if (!prod) { fail('Product: choose a product for the order line.'); productRef.current?.focus(); return false; }
    const itemWt = parseNum(entry.itemWeight);
    if (itemWt === null || Number.isNaN(itemWt)) { fail('Item weight: enter the item weight.'); itemWtRef.current?.focus(); return false; }
    if (itemWt <= 0) { fail('Item weight must be greater than 0'); itemWtRef.current?.focus(); return false; }
    const polish = eff(entry.polishRate, prod.waste);
    if (polish === null || Number.isNaN(polish) || polish < 0) { fail('Polish rate must be a number 0 or greater.'); polishRef.current?.focus(); return false; }
    const labour = eff(entry.labourRate, prod.impurity);
    if (labour === null || Number.isNaN(labour) || labour < 0) { fail('Labour rate must be a number 0 or greater.'); labourRef.current?.focus(); return false; }
    const pieces = parseNum(entry.noOfPieces);
    if (pieces !== null && (Number.isNaN(pieces) || !Number.isInteger(pieces) || pieces < 1)) {
      fail('Pieces must be a whole number, at least 1.'); piecesRef.current?.focus(); return false;
    }
    fail('');
    setCart((cur) => [...cur, {
      productId: entry.productId,
      itemWeight: entry.itemWeight.trim(),
      polishRate: entry.polishRate.trim(),
      labourRate: entry.labourRate.trim(),
      noOfPieces: entry.noOfPieces.trim(),
      description: pendingDescription.current,
      saved: entry.saved === true,
    }]);
    pendingDescription.current = '';
    setEntry({ ...EMPTY_ENTRY });
    productRef.current?.focus();
    return true;
  }

  function editCartLine(i: number) {
    const l = cart[i];
    setCart((cur) => cur.filter((_, idx) => idx !== i));
    setEntry({
      productId: l.productId, itemWeight: l.itemWeight, polishRate: l.polishRate,
      labourRate: l.labourRate, noOfPieces: l.noOfPieces, saved: l.saved === true,
    });
    // A stored description rides along invisibly so an edit never drops it.
    pendingDescription.current = l.description;
    productRef.current?.focus();
  }

  function requestRemoveCartLine(i: number) {
    setPuzzleAnswer(''); setPuzzleError('');
    setCartDelete({ index: i, puzzle: cart[i]?.saved ? newMathsPuzzle() : null });
  }

  function confirmRemoveCartLine() {
    if (!cartDelete) return;
    if (cartDelete.puzzle) {
      const given = Number(puzzleAnswer.trim());
      if (puzzleAnswer.trim() === '' || !Number.isInteger(given) || given !== cartDelete.puzzle.answer) {
        // Wrong answer: line stays, fresh puzzle so it cannot be brute-forced.
        setPuzzleError('Wrong answer — line not deleted. Solve the new puzzle.');
        setPuzzleAnswer('');
        setCartDelete({ ...cartDelete, puzzle: newMathsPuzzle() });
        return;
      }
    }
    setCart((cur) => cur.filter((_, idx) => idx !== cartDelete.index));
    setCartDelete(null); setPuzzleAnswer(''); setPuzzleError('');
  }

  // ---------- form lifecycle ----------
  function resetForm() {
    setEditingId(null); setEditBranchId('');
    setFPartyId(''); setFDate(today());
    setEntry({ ...EMPTY_ENTRY }); setCart([]);
    pendingDescription.current = '';
    setFDiscountPercent(''); setFOtherAmount(''); setFReceiveAmount('');
    setFComments('');
    setRatePristine(true);
    void resolveRateForDate(today(), true);
    void resolveCurrentRate();
  }

  async function openEdit(doc: DocRow) {
    setDetailsId(null);
    fail(''); setNotice('');
    try {
      const d = await api<DocDetail>(`/jewellery-order/${doc.id}`);
      setEditingId(d.id); setEditBranchId(d.branch_id);
      setRatePristine(false);
      setFPartyId(d.party_id); setFDate(String(d.doc_date).slice(0, 10));
      setFGoldRate(d.gold_rate != null ? String(d.gold_rate) : '');
      setFOtherAmount(String(d.other_amount)); setFDiscountPercent(String(d.discount_percent)); setFReceiveAmount(String(d.receive_amount));
      setFComments(d.comments ?? ''); setFSessionId(d.counter_session_id ?? '');
      setCart(d.lines.map((l) => ({
        productId: l.product_id,
        itemWeight: String(l.item_weight),
        polishRate: String(l.polish_rate),
        labourRate: String(l.labour_rate),
        noOfPieces: String(l.no_of_pieces),
        description: l.description ?? '',
        saved: true,
      })));
      setEntry({ ...EMPTY_ENTRY });
      pendingDescription.current = '';
      setView(null); setPostConfirm(null); setReturnFor(null);
      setTab('create');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      setTimeout(() => partyRef.current?.focus(), 60);
    } catch (err: any) { fail(err.message); }
  }

  function validateForSave(focus = true): Record<string, unknown> | null {
    if (!effectiveBranchId) { fail(NO_BRANCH_MESSAGE); return null; }
    { const numErrs = numericFieldErrors(); if (numErrs.length) { fail(numErrs.join(' ')); return null; } }
    if (pickerError('form:')) { fail('A search field has typed text that is not selected from the list. Select it from the list, or clear it, before saving.'); return null; }
    const bad = (msg: string, el?: HTMLElement | null) => {
      fail(msg);
      if (focus && el) el.focus();
      return null;
    };
    if (!fPartyId) return bad('Party: choose the party.', partyRef.current);
    if (!fDate) return bad('Date: choose the document date.', dateRef.current);
    if (fDate > today()) return bad('The document date cannot be in the future.', dateRef.current);
    const other = parseNum(fOtherAmount);
    if (other !== null && Number.isNaN(other)) return bad('Other charges is not a number.', otherRef.current);
    if (other !== null && other < 0) return bad('Other charges cannot be negative.', otherRef.current);
    const receive = parseNum(fReceiveAmount);
    if (receive !== null && Number.isNaN(receive)) return bad('Amount received is not a number.', receiveRef.current);
    if (receive !== null && receive < 0) return bad('Amount received cannot be negative.', receiveRef.current);
    const disc = parseNum(fDiscountPercent);
    if (disc !== null && Number.isNaN(disc)) return bad('Discount (%) is not a number.', discountRef.current);
    if (disc !== null && (disc < 0 || disc > 100)) return bad('Discount % must be between 0 and 100.', discountRef.current);
    const headerRate = parseNum(fGoldRate);
    if (headerRate === null || Number.isNaN(headerRate)) return bad('Enter the rate (Rs/g) for the document — every line is priced at this one rate.', rateRef.current);
    if (headerRate <= 0) return bad('Gold rate must be greater than 0.', rateRef.current);
    if (cart.length === 0) return bad('Add at least one order line to the cart.', productRef.current);
    const outLines = cart.map((l) => {
      const out: Record<string, unknown> = { productId: l.productId, itemWeight: l.itemWeight };
      if (l.polishRate !== '') out.polishRate = l.polishRate;
      if (l.labourRate !== '') out.labourRate = l.labourRate;
      if (l.noOfPieces !== '') out.noOfPieces = l.noOfPieces;
      if (l.description.trim() !== '') out.description = l.description.trim();
      return out;
    });
    const body: Record<string, unknown> = {
      branchId: effectiveBranchId,
      partyId: fPartyId,
      docDate: fDate,
      goldRate: fGoldRate.trim(),
      lines: outLines,
    };
    if (fOtherAmount.trim() !== '') body.otherAmount = fOtherAmount.trim();
    if (fDiscountPercent.trim() !== '') body.discountPercent = fDiscountPercent.trim();
    if (fReceiveAmount.trim() !== '') body.receiveAmount = fReceiveAmount.trim();
    if (fComments.trim() !== '') body.comments = fComments.trim();
    if (fSessionId) body.counterSessionId = fSessionId;
    return body;
  }

  async function saveTransaction() {
    const body = validateForSave();
    if (!body) return;
    setBusy(true); fail(''); setNotice('');
    let createdId: string | null = editingId;
    try {
      if (editingId) {
        await api(`/jewellery-order/${editingId}`, { method: 'PATCH', body: JSON.stringify(body) });
      } else {
        const created = await api<{ id: string }>('/jewellery-order', { method: 'POST', body: JSON.stringify(body) });
        createdId = created.id;
      }
    } catch (err: any) { fail(err.message); setBusy(false); return; }
    try {
      const r = await api<any>(`/jewellery-order/${createdId}/post`, { method: 'POST', body: '{}' });
      const companyNo = r.companyDocNo ?? r.company_doc_no ?? '';
      const serialNo = r.branchSerialNo ?? r.branch_serial_no ?? '';
      resetForm();
      setTab('create');
      notify(`Posted — Company document no. ${companyNo} · Branch serial ${serialNo}`);
      await reload();
      partyRef.current?.focus();
    } catch (err: any) {
      // The document exists as a draft — never claim it posted.
      setTab('existing');
      fail(`${err.message} — the order was saved as a draft and not posted.`);
      await reload();
    } finally { setBusy(false); }
  }

  async function saveDraft() {
    const body = validateForSave();
    if (!body) return;
    setBusy(true); fail(''); setNotice('');
    try {
      if (editingId) {
        await api(`/jewellery-order/${editingId}`, { method: 'PATCH', body: JSON.stringify(body) });
        notify('Draft updated — its lines and head totals were recomputed by the server.');
      } else {
        await api('/jewellery-order', { method: 'POST', body: JSON.stringify(body) });
        notify('Draft created. It has no document number yet — numbers are assigned when it is posted.');
      }
      setEditingId(null); setEditBranchId('');
      setTab('existing');
      await reload();
    } catch (err: any) { fail(err.message); } finally { setBusy(false); }
  }

  function cancelEdit() {
    resetForm();
    setTab('existing');
  }

  // ---------- history actions ----------
  async function toggleDetails(doc: DocRow) {
    setDetailsId(doc.id);
    if (showDeleted) return;
    fail('');
    try {
      setView(await api<DocDetail>(`/jewellery-order/${doc.id}`));
      setPostConfirm(null); setReturnFor(null);
    } catch (err: any) { fail(err.message); }
  }

  async function openPostConfirm(doc: DocRow) {
    fail(''); setNotice('');
    try {
      setPostConfirm(await api<DocDetail>(`/jewellery-order/${doc.id}`));
      setReturnFor(null);
    } catch (err: any) { fail(err.message); }
  }

  async function openReturn(doc: DocRow) {
    fail(''); setNotice('');
    try {
      const d = await api<DocDetail>(`/jewellery-order/${doc.id}`);
      setReturnFor(d);
      setReturnDate(today());
      setReturnSessionId('');
      setReturnNarration('');
      setDetailsId(null); setPostConfirm(null);
    } catch (err: any) { fail(err.message); }
  }

  async function doPost() {
    if (!postConfirm) return;
    setBusy(true); fail(''); setNotice('');
    try {
      const r = await api<any>(`/jewellery-order/${postConfirm.id}/post`, { method: 'POST', body: '{}' });
      const companyNo = r.companyDocNo ?? r.company_doc_no ?? '';
      const serialNo = r.branchSerialNo ?? r.branch_serial_no ?? '';
      setPostConfirm(null);
      setDetailsId(null);
      notify(`Posted — Company document no. ${companyNo} · Branch serial ${serialNo}.`);
      await reload();
    } catch (err: any) { fail(err.message); setPostConfirm(null); await reload(); }
    finally { setBusy(false); }
  }

  async function doReturn() {
    if (!returnFor) return;
    if (returnSessions.length > 0 && pickerError('return:')) { fail('A search field has typed text that is not selected from the list. Select it from the list, or clear it, before saving.'); return; }
    if (!returnDate) { fail('Choose the return date.'); return; }
    setBusy(true); fail(''); setNotice('');
    try {
      const r = await api<any>(`/jewellery-order/${returnFor.id}/return`, {
        method: 'POST',
        body: JSON.stringify({
          branchId: returnFor.branch_id,
          docDate: returnDate,
          counterSessionId: returnSessionId || undefined,
          narration: returnNarration.trim() || undefined,
        }),
      });
      const companyNo = r.companyDocNo ?? r.company_doc_no ?? '';
      const serialNo = r.branchSerialNo ?? r.branch_serial_no ?? '';
      setReturnFor(null);
      setDetailsId(null);
      notify(`Return posted — Company document no. ${companyNo} · Branch serial ${serialNo}. The original document is fully reversed.`);
      await reload();
    } catch (err: any) { fail(err.message); }
    finally { setBusy(false); }
  }

  async function doDelete(id: string) {
    if (deleteReason.trim().length < 1) { fail('A delete reason is required.'); return; }
    setBusy(true); fail('');
    try {
      await api(`/jewellery-order/${id}`, { method: 'DELETE', body: JSON.stringify({ reason: deleteReason.trim() }) });
      setDeletingId(null); setDeleteReason('');
      setDetailsId(null);
      notify('Draft deleted (it can be restored from the deleted view).');
      if (editingId === id) { resetForm(); }
      await reload();
    } catch (err: any) { fail(err.message); } finally { setBusy(false); }
  }

  async function restore(id: string) {
    setRestoring(null);
    setBusy(true); fail(''); setNotice('');
    try {
      await api(`/jewellery-order/${id}/restore`, { method: 'POST', body: '{}' });
      setDetailsId(null);
      notify('Document restored.');
      await reload();
    } catch (err: any) { fail(err.message); } finally { setBusy(false); }
  }

  // The record's action set (Details excluded), rendered identically
  // in the table row and in the Details pop-up footer.
  function docActions(d: DocRow) {
    return (
      <>
        {!showDeleted && <PrintButton docType="jewellery_order" id={d.id} />}
        {!showDeleted && d.status === 'draft' && !d.is_return && (
          <>
            <ActionButton action="edit" onClick={() => openEdit(d)}>
              Edit
            </ActionButton>
            <ActionButton action="post" disabled={busy} onClick={() => void openPostConfirm(d)}>
              Post
            </ActionButton>
            <ActionButton action="delete" pageKey="jewellery_order" onClick={() => { setDeletingId(d.id); setDeleteReason(''); }}>
              Delete
            </ActionButton>
          </>
        )}
        {!showDeleted && d.status === 'posted' && !d.is_return && (
          <ActionButton action="return" onClick={() => void openReturn(d)}>
            Return
          </ActionButton>
        )}
        {showDeleted && (
          <ActionButton action="restore" disabled={busy} onClick={() => setRestoring(d)}>
            Restore
          </ActionButton>
        )}
      </>
    );
  }

  const detailsDoc = detailsId ? (shownDocs ?? []).find((d) => d.id === detailsId) ?? null : null;

  const returnSessions = returnFor ? openSessionsFor(returnFor.branch_id) : [];

  // ---------- keyboard scheme ----------
  function enterTo(next: React.RefObject<HTMLElement | null>) {
    return (e: React.KeyboardEvent) => {
      if (e.key === 'Enter') { e.preventDefault(); next.current?.focus(); }
    };
  }

  // Owner shortcut scheme for this page (17 Dec 2026), printed bold
  // left-aligned under the tabs: F2 Save Record, F4 Party, F8 Product,
  // F9 Received Amount, Esc Clear line, Enter Next field (field chains).
  usePageShortcuts({
    onSave: tab === 'create' ? () => { void saveTransaction(); } : undefined,
    onF4: tab === 'create' ? () => { partyRef.current?.focus(); partyRef.current?.select(); } : undefined,
    onF8: tab === 'create' ? () => { productRef.current?.focus(); productRef.current?.select(); } : undefined,
    onF9: tab === 'create' ? () => { receiveRef.current?.focus(); receiveRef.current?.select(); } : undefined,
    onEsc: tab === 'create' ? () => { setEntry({ ...EMPTY_ENTRY }); pendingDescription.current = ''; productRef.current?.focus(); } : undefined,
  });

  // Existing-tab keys (owner scheme): F2 New, F8 Search, Esc Clear search.
  // Inactive while the inline Return panel is open; modal pop-ups stand aside in the helper.
  useExistingShortcuts({
    active: tab === 'existing' && !noBranch && !returnFor,
    onNew: () => { setTab('create'); setTimeout(() => partyRef.current?.focus(), 60); },
  });

  return (
    <div>
      <RecordTabs
        createLabel="Create New Jewellery Order"
        existingLabel={`Existing Jewellery Orders${docs ? ` (${docs.length})` : ''}`}
        active={tab}
        onChange={(next) => { setTab(next); if (next === 'create') setTimeout(() => partyRef.current?.focus(), 60); }}
      />
      {tab === 'create' && !noBranch && (
        <ShortcutStrip bold separator=" || " keys={[
          { kbd: 'F2', label: 'Save Record' },
          { kbd: 'F4', label: 'Party' },
          { kbd: 'F8', label: 'Product' },
          { kbd: 'F9', label: 'Received Amount' },
          { kbd: 'Esc', label: 'Clear line' },
          { kbd: 'Enter', label: 'Next field' },
        ]} />
      )}
      {tab === 'existing' && !noBranch && <EmployeeGuide mode="existing" />}
      {error && <p className="gv-error">{error}</p>}
      {notice && <p data-gv-success style={{ color: 'var(--gv-accent)' }}>{notice}</p>}
      {noBranch && <NoBranchGuidance />}

      {/* ================= CREATE TAB ================= */}
      {!noBranch && (
      <div style={{ display: tab === 'create' ? undefined : 'none' }}>
        <div className="gv-gc-wrap">
          {/* ---------- left panel: two separate divs ---------- */}
          <div className="gv-gc-left">
            <div className="gv-gc-card">
            <div className="gv-gc-hrow">
              <div className="gv-field" style={{ flex: '1 1 min(15rem, 100%)', minWidth: 'min(13rem, 100%)' }}>
                <label>Party</label>
                <div ref={(el) => { partyRef.current = el?.querySelector('input') ?? null; }} onKeyDown={enterTo(dateRef)}>
                  <SearchSelect
                    ariaLabel="Party"
                    placeholder="Select party…"
                    emptyText="No party found"
                    value={fPartyId}
                    options={parties.map((p) => ({ id: p.id, label: p.mobile ? `${p.name} - ${p.mobile}` : p.name, searchText: `${p.name} ${p.mobile ?? ''}` }))}
                    onChange={(id) => setFPartyId(id)}
                    onInvalidChange={markPickerInvalid('form:party')}
                  />
                </div>
              </div>
              <div className="gv-field" style={{ flex: '0 1 9.5rem', minWidth: 'min(8.5rem, 100%)' }}>
                <label>Date</label>
                <input ref={dateRef} type="date" value={fDate} onChange={(e) => onDateChange(e.target.value)}
                  onKeyDown={enterTo(rateRef)} />
              </div>
              <div className="gv-field" style={{ flex: '0 1 8rem', minWidth: 'min(7rem, 100%)' }}>
                <label>Rate (Rs/g)</label>
                <NumericInput kind="rate" label="Rate (Rs/g)" ref={rateRef} value={fGoldRate}
                  onChange={(e) => { setFGoldRate(e.target.value); setRatePristine(false); }}
                  onKeyDown={enterTo(productRef)} placeholder="0" />
                {!currentRate && !rateEntry ? (
                  <div className="gv-gc-since">No gold rate set for your branch yet.</div>
                ) : canSetRate && typedRateDiffers ? (
                  <div className="gv-gc-since">
                    <button type="button" className="gv-gc-textbtn" disabled={busy} onClick={() => void setAsBranchRate()}>Set as branch rate</button>
                  </div>
                ) : null}
              </div>
            </div>
            </div>
            <div className="gv-gc-card">

            {/* ---------- line entry row: one row ---------- */}
            <div className="gv-gc-entry-scroll" style={{ overflowX: 'auto' }}>
            <div className="gv-gc-entry2"
              onKeyDown={(e) => {
                if (e.key === 'Escape') { e.preventDefault(); setEntry({ ...EMPTY_ENTRY }); pendingDescription.current = ''; productRef.current?.focus(); }
              }}>
              <div className="gv-field gv-gc-f-prod">
                <label>Product</label>
                <div ref={(el) => { productRef.current = el?.querySelector('input') ?? null; }} onKeyDown={enterTo(itemWtRef)}>
                  <SearchSelect
                    ariaLabel="Product"
                    placeholder="Select product…"
                    emptyText="No product found"
                    value={entry.productId}
                    options={products.map((pr) => ({ id: pr.id, label: pr.sku ? `${pr.sku} - ${pr.name}` : pr.name, searchText: `${pr.sku ?? ''} ${pr.name}` }))}
                    onChange={(id) => chooseEntryProduct(id)}
                    onInvalidChange={markPickerInvalid('form:product')}
                  />
                </div>
              </div>
              <div className="gv-field gv-gc-f-narrow">
                <label>Item (g)</label>
                <NumericInput kind="weight" label="Item (g)" ref={itemWtRef} value={entry.itemWeight}
                  onChange={(e) => setEntry((cur) => ({ ...cur, itemWeight: e.target.value }))}
                  onKeyDown={enterTo(polishRef)} placeholder="0.000" />
              </div>
              <div className="gv-field gv-gc-f-narrow">
                <label>Polish/12g</label>
                <NumericInput kind="waste" label="Polish/12g" ref={polishRef} value={entry.polishRate}
                  onChange={(e) => setEntry((cur) => ({ ...cur, polishRate: e.target.value }))}
                  onKeyDown={enterTo(labourRef)} placeholder="Product default" />
              </div>
              <div className="gv-field gv-gc-f-narrow">
                <label>Labour (Rs/12g)</label>
                <NumericInput kind="amount" label="Labour (Rs/12g)" ref={labourRef} value={entry.labourRate}
                  onChange={(e) => setEntry((cur) => ({ ...cur, labourRate: e.target.value }))}
                  onKeyDown={enterTo(piecesRef)} placeholder="Product default" />
              </div>
              <div className="gv-field gv-gc-f-narrow">
                <label>Pieces</label>
                <NumericInput kind="count" label="Pieces" ref={piecesRef} value={entry.noOfPieces}
                  onChange={(e) => setEntry((cur) => ({ ...cur, noOfPieces: e.target.value }))}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addToCart(); } }}
                  placeholder="0" />
              </div>
              <div className="gv-field gv-gc-f-narrow">
                <label>Total (Rs)</label>
                <div className="gv-gc-netfield" aria-label="Total (Rs)">{entryPreview ? fmtRs(entryPreview.totalAmount) : '—'}</div>
              </div>
              <div className="gv-field gv-gc-add-field" style={{ flex: '0 0 auto', minWidth: 'auto' }}>
                <label>&nbsp;</label>
                <ActionButton action="add" noSaveConfirm onClick={() => addToCart()}>Add</ActionButton>
              </div>
            </div>
            </div>

            {/* ---------- cart ---------- */}
            {cart.length === 0 ? (
              <p className="gv-muted" style={{ margin: '0.5rem 0 0' }}>No lines yet</p>
            ) : (
              <div className="gv-table-wrap" style={{ marginTop: '0.5rem' }}>
                <table className="gv-table">
                  <thead>
                    <tr><th>Product</th><th className="gv-num">Item (g)</th><th className="gv-num">Polish rate</th><th className="gv-num">Labour rate</th><th className="gv-num">Pieces</th><th className="gv-num">Total (Rs)</th><th></th></tr>
                    <tr className="gv-gc-cart-totals">
                      <th></th>
                      <th className="gv-num" aria-label={`Total Item Wt ${fmtGold(totals.itemWeight)} g`}>{fmtGold(totals.itemWeight)} g</th>
                      <th></th>
                      <th></th>
                      <th></th>
                      <th className="gv-num" aria-label={`Total Bill Rs ${fmtRs(totals.totalBill)}`}>Rs {fmtRs(totals.totalBill)}</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {cart.map((l, i) => {
                      const p = cartPreviews[i];
                      const prod = productById.get(l.productId);
                      return (
                        <tr key={i}>
                          <td>{prod?.name ?? l.productId}{prod?.sku ? <span className="gv-muted"> — {prod.sku}</span> : ''}</td>
                          <td className="gv-num">{fmtGold(l.itemWeight)}</td>
                          <td className="gv-num">{l.polishRate !== '' ? l.polishRate : (prod?.waste ?? '0')}</td>
                          <td className="gv-num">{l.labourRate !== '' ? l.labourRate : (prod?.impurity ?? '0')}</td>
                          <td className="gv-num">{l.noOfPieces !== '' ? l.noOfPieces : '—'}</td>
                          <td className="gv-num">{p ? fmtRs(p.totalAmount) : '—'}</td>
                          <td style={{ whiteSpace: 'nowrap' }}>
                            <ActionButton action="edit" noEditFocus onClick={() => editCartLine(i)}>Edit</ActionButton>{' '}
                            <ActionButton action="delete" onClick={() => requestRemoveCartLine(i)}>Delete</ActionButton>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {cart.length === 0 && (
              <div className="gv-gc-totals">
                <span>Total item: {fmtGold(totals.itemWeight)} g</span>
                <span>Bill: Rs {fmtRs(totals.totalBill)}</span>
              </div>
            )}
            </div>
          </div>

          {/* ---------- right panel ---------- */}
          <div className="gv-gc-right">
            <div className="gv-gc-settle" style={{ padding: '0.75rem 1rem', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(9rem, 100%), 1fr))', gap: '0 0.75rem' }}>
              {(() => { const bv = balanceView ?? { curGold: 0, curAmount: 0, updGold: 0, updAmount: 0 }; return (
                <div className="gv-gc-balcompact" aria-live="polite">
                  <div><strong>Balance</strong><span style={{ color: balanceColor(bv.curGold) }}>{fmtGold(bv.curGold)} g</span><span aria-hidden="true">|</span><span style={{ color: balanceColor(bv.curAmount) }}>{fmtRs(bv.curAmount)} PKR</span></div>
                  <div><strong>Expected</strong><span style={{ color: balanceColor(bv.updGold) }}>{fmtGold(bv.updGold)} g</span><span aria-hidden="true">|</span><span style={{ color: balanceColor(bv.updAmount) }}>{fmtRs(bv.updAmount)} PKR</span></div>
                </div>
              ); })()}
              <div className="gv-field" style={{ marginBottom: '0.5rem' }}>
                <label>Bill (Rs)</label>
                <div className="gv-gc-netfield" aria-label="Bill (Rs)">{headPreview ? fmtRs(headPreview.totalBill) : '—'}</div>
              </div>
              <div className="gv-field" style={{ marginBottom: '0.5rem' }}>
                <label>Payable (Rs)</label>
                <div className="gv-gc-netfield" aria-label="Payable">{headPreview ? fmtRs(headPreview.payable) : '—'}</div>
              </div>
              <div className="gv-field" style={{ marginBottom: '0.5rem' }}>
                <label>Discount (%)</label>
                <NumericInput kind="percent" label="Discount (%)" ref={discountRef} value={fDiscountPercent} onChange={(e) => setFDiscountPercent(e.target.value)}
                  onKeyDown={enterTo(otherRef)} placeholder="0" />
              </div>
              <div className="gv-field" style={{ marginBottom: '0.5rem' }}>
                <label>Other (Rs)</label>
                <NumericInput kind="amount" label="Other (Rs)" ref={otherRef} value={fOtherAmount} onChange={(e) => setFOtherAmount(e.target.value)}
                  onKeyDown={enterTo(receiveRef)} placeholder="0" />
              </div>
              <div className="gv-field gv-gc-paid-row" style={{ marginBottom: '0.5rem', gridColumn: '1 / -1' }}>
                <label>Received Amount (Rs)</label>
                <NumericInput kind="amount" label="Received Amount (Rs)" aria-label="Received Amount (Rs)" ref={receiveRef} value={fReceiveAmount} onChange={(e) => setFReceiveAmount(e.target.value)}
                  onKeyDown={enterTo(commentsRef)} placeholder="0" />
              </div>
              <div className="gv-field" style={{ marginBottom: '0.5rem' }}>
                <label>Notes</label>
                <input ref={commentsRef} value={fComments} onChange={(e) => setFComments(e.target.value)}
                  onKeyDown={enterTo(saveRef)} placeholder="Optional note on this order" />
              </div>
              {effectiveSessions.length > 0 ? (
                <div className="gv-field" style={{ marginBottom: 0, gridColumn: '1 / -1' }}>
                  <label>Counter</label>
                  <div onKeyDown={pickerEnterNext}>
                    <SearchSelect
                      ariaLabel="Counter"
                      placeholder="No counter movement"
                      emptyText="No counter found"
                      value={fSessionId}
                      options={effectiveSessions.map((c) => ({ id: c.open_session_id!, label: `${c.name} — open since ${c.opened_at ? fmtDate(c.opened_at) : ''}`, searchText: c.name }))}
                      onChange={(id) => setFSessionId(id)}
                      onInvalidChange={markPickerInvalid('form:session')}
                    />
                  </div>
                </div>
              ) : (
                <p className="gv-gc-warnline" style={{ marginBottom: 0, gridColumn: '1 / -1' }}>
                  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" style={{ flex: '0 0 auto' }}><path d="M8 1.5 15 14H1Z" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round"/><path d="M8 6v3.4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round"/><circle cx="8" cy="11.8" r="0.9" fill="currentColor"/></svg>
                  <NoCounterSessionText counters={counters} branchId={effectiveBranchId} onOpened={async (sid) => { await reload(); setFSessionId(sid); }} />
                </p>
              )}
            </div>

            <div className="gv-gc-savebox">
              <button ref={saveRef} type="button" className="gv-btn" disabled={busy} onClick={() => void saveTransaction()}>
                {busy ? <><VaultWheel size="sm" /> Saving…</> : 'Save Transaction'}
              </button>
              <button type="button" disabled={busy} onClick={() => void saveDraft()}
                style={{ display: 'block', margin: '0.6rem auto 0', background: 'none', border: 0, color: 'var(--gv-accent-strong)', font: 'inherit', fontWeight: 600, cursor: 'pointer', textDecoration: 'underline' }}>
                {editingId ? 'Save changes' : 'Save as draft'}
              </button>
              {editingId && (
                <button type="button" disabled={busy} onClick={cancelEdit}
                  style={{ display: 'block', margin: '0.35rem auto 0', background: 'none', border: 0, color: 'var(--gv-muted)', font: 'inherit', cursor: 'pointer' }}>
                  Cancel edit
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
      )}

      {/* ---------- cart-line delete guard (owner, 17 Dec 2026) ---------- */}
      {cartDelete && cart[cartDelete.index] && (() => {
        const l = cart[cartDelete.index];
        const prod = productById.get(l.productId);
        const p = cartPreviews[cartDelete.index];
        const lineText = <><strong>{prod?.name ?? l.productId}</strong> — Item <strong>{fmtGold(l.itemWeight)} g</strong>{p ? <>, Total <strong>Rs {fmtRs(p.totalAmount)}</strong></> : null}</>;
        return (
          <ConfirmDialog
            title={cartDelete.puzzle ? 'Saved line — solve to delete' : 'Delete this order line?'}
            onCancel={() => { setCartDelete(null); setPuzzleAnswer(''); setPuzzleError(''); }}
          >
            {cartDelete.puzzle ? (
              <>
                <p style={{ margin: '0 0 0.7rem' }}>This line is from the saved record: {lineText}. Solve the maths puzzle to delete it from the cart.</p>
                <div className="gv-field" style={{ marginBottom: '0.5rem' }}>
                  <label htmlFor="gv-jo-puzzle">What is {cartDelete.puzzle.a} {cartDelete.puzzle.op} {cartDelete.puzzle.b}?</label>
                  <input
                    id="gv-jo-puzzle"
                    aria-label="Maths puzzle answer"
                    inputMode="numeric"
                    autoComplete="off"
                    value={puzzleAnswer}
                    onChange={(e) => { setPuzzleAnswer(e.target.value); setPuzzleError(''); }}
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); confirmRemoveCartLine(); } }}
                    placeholder="Answer"
                  />
                </div>
                {puzzleError && <p className="gv-error" role="alert" style={{ margin: '0 0 0.5rem' }}>{puzzleError}</p>}
              </>
            ) : (
              <p style={{ margin: '0 0 0.9rem' }}>Delete {lineText} from the cart? This record is not saved yet.</p>
            )}
            <div className="gv-dialog-actions">
              <ActionButton action="cancel" onClick={() => { setCartDelete(null); setPuzzleAnswer(''); setPuzzleError(''); }}>Cancel</ActionButton>
              <ActionButton action="delete" onClick={confirmRemoveCartLine}>Delete</ActionButton>
            </div>
          </ConfirmDialog>
        );
      })()}

      {/* ================= EXISTING TAB ================= */}
      <div style={{ display: tab === 'existing' && !noBranch ? undefined : 'none' }}>
        {(() => {
          const rows = docs ?? [];
          const t = new Date().toLocaleDateString('en-CA'); const m = t.slice(0, 7);
          const live = rows.filter((r) => r.status !== 'draft');
          const isToday = (r: any) => String(r.doc_date).slice(0, 10) === t;
          const sum = (list: any[], f: (r: any) => number) => list.reduce((a, r) => a + (Number(f(r)) || 0), 0);
          return <SummaryStrip loading={docs === null} items={[
            { label: 'Today orders', value: live.filter(isToday).length },
            { label: 'Today bill', value: `Rs ${fmtRs(sum(live.filter(isToday), (r) => r.total_bill))}` },
            { label: 'Remaining', value: `Rs ${fmtRs(sum(live, (r) => r.remaining_amount))}`, tone: 'pay' },
            { label: 'Drafts pending', value: rows.filter((r) => r.status === 'draft').length, tone: 'edit', onClick: () => setStatusFilter('draft') },
            { label: 'This month', value: live.filter((r) => String(r.doc_date).slice(0, 7) === m).length },
            ...(showDeleted && deletedDocs?.length ? [{ label: 'Deleted', value: deletedDocs.length, tone: 'delete' as const }] : []),
          ]} />;
        })()}
        <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap', marginBottom: '0.5rem' }}>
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
            noun="documents"
            onToggle={() => { setShowDeleted((value) => !value); setDetailsId(null); setDeletingId(null); setPostConfirm(null); setReturnFor(null); }}
          />
        </div>

        {shownDocs === null && <ListLoading />}
        {shownDocs !== null && shownDocs.length === 0 && (
          <ListEmpty>{showDeleted ? 'No deleted Jewellery Order documents.' : 'No Jewellery Order documents match this filter yet.'}</ListEmpty>
        )}
        {shownDocs !== null && shownDocs.length > 0 && (
          <>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem 0.75rem', alignItems: 'center' }}>
              <div style={{ flex: '1 1 16rem', minWidth: 0 }}>
                <RecordPagerBar pager={docsPager} noun="documents" />
              </div>
              <ListExportButtons
                title={showDeleted ? 'Deleted Jewellery Order documents' : 'Existing Jewellery Order documents'}
                pageKey="jewellery_order"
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
                  { header: 'Party', value: (d) => d.party_name, width: 26 },
                  { header: 'Status', value: (d) => showDeleted ? 'Deleted' : d.is_return ? 'Return' : d.status === 'posted' ? 'Posted' : 'Draft', width: 13 },
                  { header: 'Bill (Rs)', value: (d) => d.total_bill, kind: 'money', total: true, width: 16 },
                  { header: 'Remaining (Rs)', value: (d) => d.remaining_amount, kind: 'money', total: true, width: 17 },
                ]}
              />
            </div>
            <div className="gv-table-wrap">
              <table className="gv-table" style={{ width: '100%' }}>
                <thead>
                  <tr><th>Document</th><th>Party</th><th>Status</th><th className="gv-num">Bill (Rs)</th><th className="gv-num">Remaining (Rs)</th><th>Action</th></tr>
                </thead>
                <tbody>
                  {docsPager.pageRows.map((d) => (
                    <Fragment key={d.id}>
                      <tr>
                        <td>
                          <strong>{d.company_doc_no ?? 'Draft'}</strong>
                          <br />
                          <span className="gv-muted">{[d.branch_serial_no, fmtDate(d.doc_date)].filter(Boolean).join(' · ')}</span>
                          {d.is_return && <><br /><span className="gv-muted">Return (JOR)</span></>}
                        </td>
                        <td><strong>{d.party_name}</strong></td>
                        <td>
                          {showDeleted
                            ? <DeletedBadge />
                            : d.is_return
                              ? <ToneBadge tone="muted">Return</ToneBadge>
                              : d.status === 'posted'
                                ? <ToneBadge tone="ok">Posted</ToneBadge>
                                : <ToneBadge tone="muted">Draft</ToneBadge>}
                        </td>
                        <td className="gv-num">{fmtRs(d.total_bill)}</td>
                        <td className="gv-num">{fmtRs(d.remaining_amount)}</td>
                        <td>
                          {deletingId === d.id ? (
                            <InlineDeleteConfirm
                              impact={`Delete this draft — ${d.line_count} line(s), bill Rs ${fmtRs(d.total_bill)}. Nothing has posted, so no balances change.`}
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
                              <span><span className="gv-muted">Party: </span>{detailsDoc.party_name}</span>
                              <span><span className="gv-muted">Date: </span>{fmtDate(detailsDoc.doc_date)}</span>
                              <span><span className="gv-muted">Lines: </span>{detailsDoc.line_count}</span>
                              {detailsDoc.delete_reason && <span><span className="gv-muted">Delete reason: </span>{detailsDoc.delete_reason}</span>}
                            </div>
                          ) : view && view.id === detailsDoc.id ? (
                            <>
<p className="gv-muted" style={{ margin: '0.35rem 0' }}>
              Party: <strong style={{ color: 'var(--gv-ink)' }}>{view.party_name}</strong> ·{' '}
              {view.status === 'posted'
                ? <>Company document no. {view.company_doc_no ?? '—'} · Branch serial {view.branch_serial_no ?? '—'}</>
                : 'Draft — numbers are assigned on posting.'}
              {view.is_return && <> · Return of the original document</>}
              {view.gold_rate != null && <> · Gold rate: <strong style={{ color: 'var(--gv-ink)' }}>Rs {fmtRs(view.gold_rate)} /g</strong></>}
            </p>
            <div className="gv-table-wrap">
              <table className="gv-table">
                <thead>
                  <tr><th>Product</th><th className="gv-num">Item (g)</th><th className="gv-num">Polish rate</th><th className="gv-num">Polish (g)</th><th className="gv-num">Total wt (g)</th><th className="gv-num">Pieces</th><th className="gv-num">Labour rate</th><th className="gv-num">Labour (Rs)</th><th className="gv-num">Gold price (Rs)</th><th className="gv-num">Total (Rs)</th></tr>
                </thead>
                <tbody>
                  {view.lines.map((l) => (
                    <tr key={l.id}>
                      <td>{l.product_name}{l.product_sku ? <span className="gv-muted"> — {l.product_sku}</span> : ''}{l.description ? <><br /><span className="gv-muted" style={{ fontSize: '0.85rem' }}>{l.description}</span></> : ''}</td>
                      <td className="gv-num">{fmtGold(l.item_weight)}</td>
                      <td className="gv-num">{fmtGold4(l.polish_rate)}</td>
                      <td className="gv-num">{fmtGold(l.polish)}</td>
                      <td className="gv-num">{fmtGold(l.total_weight)}</td>
                      <td className="gv-num">{l.no_of_pieces}</td>
                      <td className="gv-num">{fmtGold4(l.labour_rate)}</td>
                      <td className="gv-num">{fmtRs(l.labour)}</td>
                      <td className="gv-num">{fmtRs(l.gold_price)}</td>
                      <td className="gv-num">{fmtRs(l.total_amount)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td><strong>Totals</strong></td>
                    <td className="gv-num"><strong>{fmtGold(view.totals.item_weight)}</strong></td>
                    <td></td><td></td>
                    <td className="gv-num"><strong>{fmtGold(view.totals.total_weight)}</strong></td>
                    <td></td><td></td><td></td><td></td>
                    <td className="gv-num"><strong>{fmtRs(view.totals.total_amount)}</strong></td>
                  </tr>
                </tfoot>
              </table>
            </div>
            <p style={{ margin: '0.5rem 0 0' }}>
              Bill — Total: Rs {fmtRs(view.total_bill)} · Discount: {fmtGold4(view.discount_percent)}% (Rs {fmtRs(view.discount_amount)}) ·
              Other charges: Rs {fmtRs(view.other_amount)} · Payable: Rs {fmtRs(view.payable_amount)} ·
              Received: Rs {fmtRs(view.receive_amount)} · Remaining: Rs {fmtRs(view.remaining_amount)}.
            </p>
            {view.status === 'posted' && view.posted_amount_delta !== null && (
              <p style={{ margin: '0.5rem 0 0' }}>
                Posted effect on the party&apos;s balance — Cash: Rs {fmtRs(view.posted_amount_delta)}.
              </p>
            )}
            {view.comments && <p style={{ margin: '0.5rem 0 0' }}>Notes: {view.comments}</p>}
                            </>
                          ) : (
                            <WaitState size="md" />
                          )}
          </DetailsDialog>
        )}

        {/* ---------- post confirmation ---------- */}
        {postConfirm && (
          <ConfirmDialog title="Post this Jewellery Order?" onCancel={() => setPostConfirm(null)}>
            <p style={{ margin: '0.25rem 0' }}>
              Party: <strong>{postConfirm.party_name}</strong> · Date: <strong>{fmtDate(postConfirm.doc_date)}</strong> ·{' '}
              Bill: <strong>Rs {fmtRs(postConfirm.total_bill)}</strong>
              {Number(postConfirm.discount_amount) !== 0 && <> · Discount: <strong>Rs {fmtRs(postConfirm.discount_amount)}</strong> ({fmtGold4(postConfirm.discount_percent)}%)</>}
              {Number(postConfirm.other_amount) !== 0 && <> · Other charges: <strong>Rs {fmtRs(postConfirm.other_amount)}</strong></>} ·{' '}
              Payable: <strong>Rs {fmtRs(postConfirm.payable_amount)}</strong> · Received: <strong>Rs {fmtRs(postConfirm.receive_amount)}</strong> ·{' '}
              Remaining charged to the customer: <strong>Rs {fmtRs(postConfirm.remaining_amount)}</strong>
            </p>
            <p className="gv-muted" style={{ margin: '0.25rem 0' }}>
              Posting cannot be undone — a mistake is corrected with the paired Return (JOR).
            </p>
            <div className="gv-dialog-actions" style={{ marginTop: '0.9rem' }}>
              <button data-hotkey="post" className="gv-btn" style={{ width: 'auto' }} disabled={busy} onClick={doPost}>{busy ? <><VaultWheel size="sm" /> Posting…</> : 'Confirm post'}</button>
              <button className="gv-btn-secondary" disabled={busy} onClick={() => setPostConfirm(null)}>Cancel</button>
            </div>
          </ConfirmDialog>
        )}
        {/* ---------- restore confirmation (pop-up, rule 14) ---------- */}
        {restoring && (
          <ConfirmAction
            title="Restore this document?"
            impact={`Restore the deleted draft for ${restoring.party_name} dated ${fmtDate(restoring.doc_date)} — payable Rs ${fmtRs(restoring.payable_amount)}, ${restoring.line_count} line(s). It returns to the Existing list as a draft; no balances change.`}
            confirmLabel="Restore"
            busyLabel="Restoring…"
            busy={busy}
            onConfirm={() => void restore(restoring.id)}
            onCancel={() => setRestoring(null)}
          />
        )}

        {/* ---------- return panel ---------- */}
        {returnFor && (
          <div style={{ border: '1px solid var(--gv-accent)', borderRadius: 'var(--gv-radius)', padding: '0.75rem 1rem', marginTop: '0.75rem' }}>
            <h4 style={{ margin: '0 0 0.25rem' }}>Create the Return for {returnFor.company_doc_no ?? 'this document'}?</h4>
            <p style={{ margin: '0.25rem 0' }}>
              The Return (JOR) <strong>fully reverses</strong> this Jewellery Order — recorded effect
              {returnFor.posted_amount_delta !== null && <> (cash Rs {fmtRs(returnFor.posted_amount_delta)})</>}
              . The original stays posted.
            </p>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(12rem, 100%), 1fr))', gap: '0 0.75rem', marginTop: '0.5rem' }}>
              <div className="gv-field">
                <label>Return date</label>
                <input type="date" required value={returnDate} onChange={(e) => setReturnDate(e.target.value)} />
              </div>
              <div className="gv-field">
                <label>Counter</label>
                {returnSessions.length > 0 ? (
                  <div onKeyDown={pickerEnterNext}>
                    <SearchSelect
                      ariaLabel="Counter"
                      placeholder="No counter movement"
                      emptyText="No counter found"
                      value={returnSessionId}
                      options={returnSessions.map((c) => ({ id: c.open_session_id!, label: `${c.name} — open since ${c.opened_at ? fmtDate(c.opened_at) : ''}`, searchText: c.name }))}
                      onChange={(id) => setReturnSessionId(id)}
                      onInvalidChange={markPickerInvalid('return:session')}
                    />
                  </div>
                ) : (
                  <>
                    <select value="" disabled style={selectStyle}><option value="">No open session</option></select>
                    <span className="gv-muted" style={{ fontSize: '0.85rem' }}>
                      <NoCounterSessionText counters={counters} branchId={returnFor?.branch_id} onOpened={async (sid) => { await reload(); setReturnSessionId(sid); }} />
                    </span>
                  </>
                )}
              </div>
              <div className="gv-field">
                <label>Notes</label>
                <input value={returnNarration} onChange={(e) => setReturnNarration(e.target.value)} placeholder={`Blank = "Return of ${returnFor.company_doc_no ?? ''}"`} />
              </div>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginTop: '0.75rem' }}>
              <button className="gv-btn" style={{ width: 'auto' }} disabled={busy} onClick={doReturn}>{busy ? <><VaultWheel size="sm" /> Posting return…</> : 'Post the Return'}</button>
              <button className="gv-btn-secondary" disabled={busy} onClick={() => setReturnFor(null)}>Cancel</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
