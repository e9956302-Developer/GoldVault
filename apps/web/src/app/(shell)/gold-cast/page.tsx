'use client';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { NoCounterSessionText } from '@/components/no-counter-session';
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
import { usePageShortcuts } from '@/components/use-page-shortcuts';
import { ShortcutStrip } from '@/components/shortcut-strip';
import { EmployeeGuide, useExistingShortcuts } from '@/components/employee-shortcuts';
import { NumericInput } from '@/components/numeric-input';
import { SearchSelect } from '@/components/search-select';
import { NoBranchGuidance, useAssignedBranch, NO_BRANCH_MESSAGE } from '@/components/branch-selector';
import { numericFieldErrors } from '@/lib/numeric';
import { rateFieldValue } from '@/lib/branch-gold-rate';
import { usePartyBalance } from '@/components/use-party-balance';
import { VaultWheel, WaitState } from '@/components/vault-wheel';

// Gold Cast (spec section 4) + Gold Cast Return (section 5A) — GC / GCR.
// Fast data-entry rebuild (REQ-135, owner decision 26, 4 Dec 2026): two tabs
// (Create New Gold Cast / Existing Gold Cast); Create is two panels — left: party /
// date / gold-rate row and the cast lines worked as a single entry row + cart;
// right (sticky): the party's live updated balances, settlement and Save
// Transaction (save AND post in one action).
// Line chain (posting/gold-cast.formula.ts, server recomputes everything):
//   Waste = Round(CastWt/10 * WastePerTen, 3); TotWt = Round(CastWt + Waste, 3);
//   NetWt = Round(TotWt * (96 - ImpurityFactor) / 96, 3); Impurity = TotWt - NetWt.
//   (Owner ruling 16 Dec 2026: Impurity factor is true impurity out of 96.)
// Gold Cast charges NO labour and never moves the party's amount balance.
// Amount received converts to gold at the header rate: converted =
// Round(Amount / Rate, 3); Gold received displays physical + converted; only
// the physical portion moves the counter. Posted documents are never edited;
// correction is the paired Return (GCR), which inverts the stored deltas.

interface Branch { id: string; name: string; code: string; is_opened: boolean }
interface PartyOpt { id: string; name: string; mobile: string | null }
interface ProductOpt {
  id: string; name: string; sku: string | null;
  waste: string | null; impurity: string | null; per_gram_lab: string | null;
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
  receive_gold: string; receive_amount: string; converted_gold: string;
  is_return: boolean;
  original_document_id: string | null;
  line_count: string | number;
  total_net_weight: string;
  total_cast_weight?: string;
  deleted_at?: string | null;
  delete_reason?: string | null;
}
interface LineRow {
  id: string;
  product_id: string; product_name: string; product_sku: string | null;
  cast_weight: string; waste_per_ten: string; waste: string; tot_weight: string;
  purity_factor: string; impurity_weight: string; net_weight: string;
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
  receive_gold: string; receive_amount: string; converted_gold: string;
  counter_session_id: string | null;
  narration: string | null;
  posted_gold_delta: string | null;
  posted_amount_delta: string | null;
  is_return: boolean;
  original_document_id: string | null;
  lines: LineRow[];
  totals: { cast_weight: string; net_weight: string };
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

// API null (no rate) arrives as {} through the JSON client — only an
// entry with a real positive rate counts; else clear empty state.
function validRate(e: RateEntry | null | undefined): RateEntry | null {
  if (!e) return null;
  const n = Number((e as RateEntry).rate);
  // Stored numeric(18,2): "33500.00" must enter the field as "33500".
  return Number.isFinite(n) && n > 0 ? { ...e, rate: rateFieldValue(e.rate) } : null;
}

interface CartLine {
  productId: string;
  castWeight: string;
  wastePerTen: string;
  impurityFactor: string;
  /** True when this line came from a saved Gold Cast record (loaded via
   *  Edit). Deleting a saved line from the cart needs the maths puzzle;
   *  a line only added in this unsaved session needs a plain confirm
   *  (owner, 17 Dec 2026). Preserved through cart Edit + re-Add. */
  saved?: boolean;
}
interface EntryState { productId: string; castWeight: string; wastePerTen: string; impurityFactor: string; saved?: boolean }
const EMPTY_ENTRY: EntryState = { productId: '', castWeight: '', wastePerTen: '', impurityFactor: '' };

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
  const n = Number(v); return Number.isFinite(n) ? n.toLocaleString('en-PK', { minimumFractionDigits: 0, maximumFractionDigits: 0 }) : '—';
}
function fmtRs0(v: number): string {
  return Math.round(v).toLocaleString('en-PK', { maximumFractionDigits: 0 });
}
function fmt3(v: number): string {
  const r = Math.round(v * 1000) / 1000;
  return String(r);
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
/** Half-up rounding for the Gold Cast chain (owner example: 10.0625 -> 10.063). */
function roundHalfUp(v: number, dp: number): number {
  const f = 10 ** dp;
  return Math.floor(v * f + 0.5) / f;
}

interface LinePreview { waste: number; tot: number; net: number; impurity: number }

export default function GoldCastPage() {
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
  const [fAmount, setFAmount] = useState('');
  const [physical, setPhysical] = useState(0);       // operator's physical gold portion (g)
  const [goldText, setGoldText] = useState('');       // Gold received field text
  const [goldEditing, setGoldEditing] = useState(false);
  const [fSessionId, setFSessionId] = useState('');
  const [fNarration, setFNarration] = useState('');
  // branch gold rate register (REQ-136)
  const [rateEntry, setRateEntry] = useState<RateEntry | null>(null);
  const [currentRate, setCurrentRate] = useState<RateEntry | null>(null);
  const [ratePristine, setRatePristine] = useState(true);

  // view / confirm state (Existing tab)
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
  const castRef = useRef<HTMLInputElement>(null);
  const wasteRef = useRef<HTMLInputElement>(null);
  const impurityRef = useRef<HTMLInputElement>(null);
  const amountRef = useRef<HTMLInputElement>(null);
  const goldRef = useRef<HTMLInputElement>(null);
  const descRef = useRef<HTMLInputElement>(null);
  const saveRef = useRef<HTMLButtonElement>(null);

  const fail = useCallback((msg: string) => { setNotice(''); setError(msg); }, []);
  const notify = useCallback((msg: string) => { setError(''); setNotice(msg); }, []);

  const loadDocs = useCallback(async () => {
    if (!branchId) return;
    try {
      const params = new URLSearchParams({ branchId });
      if (statusFilter) params.set('status', statusFilter);
      setDocs(await api<DocRow[]>(`/gold-cast?${params.toString()}`));
    } catch (err: any) { fail(err.message); }
  }, [statusFilter, branchId, fail]);

  const loadDeleted = useCallback(async () => {
    if (!branchId) return;
    try {
      setDeletedDocs(await api<DocRow[]>(`/gold-cast?deleted=1&branchId=${encodeURIComponent(branchId)}`));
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
  const eff = useCallback((raw: string, fallback: string | null | undefined): number | null => {
    const v = parseNum(raw);
    if (v !== null) return v;
    if (raw.trim() !== '') return Number.NaN;
    const d = fallback == null ? null : parseNum(String(fallback));
    return d ?? 0;
  }, []);

  const previewFor = useCallback((l: CartLine): LinePreview | null => {
    const prod = l.productId ? productById.get(l.productId) : undefined;
    if (!prod) return null;
    const cast = parseNum(l.castWeight);
    if (cast === null || Number.isNaN(cast)) return null;
    const wpt = eff(l.wastePerTen, prod.waste);
    const impFactor = eff(l.impurityFactor, prod.impurity);
    if (wpt === null || impFactor === null || Number.isNaN(wpt) || Number.isNaN(impFactor)) return null;
    const waste = roundHalfUp((cast / 10) * wpt, 3);
    const tot = roundHalfUp(cast + waste, 3);
    const net = roundHalfUp((tot * (96 - impFactor)) / 96, 3);
    const impurity = roundHalfUp(tot - net, 3);
    return { waste, tot, net, impurity };
  }, [productById, eff]);

  const cartPreviews = useMemo(() => cart.map(previewFor), [cart, previewFor]);
  const entryPreview = useMemo(() => previewFor(entry), [entry, previewFor]);
  const totals = useMemo(() => {
    let cast = 0; let net = 0;
    cart.forEach((l, i) => {
      const c = parseNum(l.castWeight);
      if (c !== null && !Number.isNaN(c)) cast += c;
      const p = cartPreviews[i];
      if (p) net += p.net;
    });
    return { cast, net };
  }, [cart, cartPreviews]);

  // ---------- cash-to-gold conversion (Part 4) ----------
  const rateNum = parseNum(fGoldRate);
  const amountNum = parseNum(fAmount);
  const converted = useMemo(() => {
    if (amountNum === null || Number.isNaN(amountNum) || amountNum <= 0) return 0;
    if (rateNum === null || Number.isNaN(rateNum) || rateNum <= 0) return 0;
    return roundHalfEven(amountNum / rateNum, 3);
  }, [amountNum, rateNum]);
  const goldTotal = roundHalfEven(physical + converted, 3);
  const conversionBlocked = amountNum !== null && !Number.isNaN(amountNum) && amountNum > 0
    && (rateNum === null || Number.isNaN(rateNum) || rateNum <= 0);

  // Keep the Gold received display in sync with physical + converted whenever
  // the operator is not typing in that field.
  useEffect(() => {
    if (!goldEditing) setGoldText(goldTotal === 0 ? '' : fmt3(goldTotal));
  }, [goldTotal, goldEditing]);

  function onGoldChange(v: string) {
    setGoldText(v);
    const pv = parseNum(v);
    if (pv === null) { setPhysical(0); return; }
    if (Number.isNaN(pv) || pv < 0) return;
    if (pv < converted) {
      // Manual override wins: a total below the converted portion clears the
      // Amount, the conversion disappears, the typed value is physical.
      setFAmount('');
      setPhysical(pv);
    } else {
      // The typed figure is the operator's physical gold; the converted
      // portion is added on top by the recompute (display follows).
      setPhysical(pv);
    }
  }

  // ---------- balances ----------
  const balanceView = useMemo(() => {
    if (!selectedParty || !partyBalance) return null;
    const curGold = Number(partyBalance.gold_balance);
    const curAmount = Number(partyBalance.amount_balance);
    const entryNet = entryPreview ? entryPreview.net : 0;
    const updGold = roundHalfEven(curGold + totals.net + entryNet - goldTotal, 3);
    return { curGold, curAmount, updGold, updAmount: curAmount };
  }, [selectedParty, partyBalance, totals, goldTotal, entryPreview]);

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
      const entry = validRate(await api<RateEntry | null>(`/gold-rates/current?branchId=${encodeURIComponent(effectiveBranchId)}`));
      setRateEntry(entry);
      if (applyPrefill) setFGoldRate(entry ? String(entry.rate) : '');
    } catch { /* register read is best-effort; the field stays editable */ }
  }, [effectiveBranchId]);
  const resolveCurrentRate = useCallback(async () => {
    try {
      setCurrentRate(validRate(await api<RateEntry | null>(`/gold-rates/current?branchId=${encodeURIComponent(effectiveBranchId)}`)));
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
        wastePerTen: prod?.waste ?? '',
        impurityFactor: prod?.impurity ?? '',
      };
    });
  }

  function addToCart(): boolean {
    if (pickerErrorKeys(['form:product'])) { fail('Product: select the product from the list.'); productRef.current?.focus(); return false; }
    const prod = entry.productId ? productById.get(entry.productId) : undefined;
    if (!prod) { fail('Product: choose a product for the cast line.'); productRef.current?.focus(); return false; }
    const cast = parseNum(entry.castWeight);
    if (cast === null || Number.isNaN(cast) || cast <= 0) {
      fail(cast !== null && !Number.isNaN(cast) && cast <= 0 ? 'Cast weight must be greater than 0' : 'Cast weight: enter the cast weight.');
      castRef.current?.focus(); return false;
    }
    const wpt = eff(entry.wastePerTen, prod.waste);
    if (wpt === null || Number.isNaN(wpt) || wpt < 0) { fail('Waste (per 10 g) must be a number 0 or greater.'); wasteRef.current?.focus(); return false; }
    const impFactor = eff(entry.impurityFactor, prod.impurity);
    if (impFactor === null || Number.isNaN(impFactor) || impFactor < 0 || impFactor > 96 || !Number.isInteger(impFactor)) { fail('Impurity factor must be a whole number from 0 to 96.'); impurityRef.current?.focus(); return false; }
    fail('');
    setCart((cur) => [{
      productId: entry.productId,
      castWeight: entry.castWeight.trim(),
      wastePerTen: entry.wastePerTen.trim(),
      impurityFactor: entry.impurityFactor.trim(),
      saved: entry.saved === true,
    }, ...cur]);
    setEntry({ ...EMPTY_ENTRY });
    requestAnimationFrame(() => { productRef.current?.focus(); productRef.current?.select(); });
    return true;
  }

  function editCartLine(i: number) {
    const l = cart[i];
    setCart((cur) => cur.filter((_, idx) => idx !== i));
    setEntry({ productId: l.productId, castWeight: l.castWeight, wastePerTen: l.wastePerTen, impurityFactor: l.impurityFactor, saved: l.saved === true });
    requestAnimationFrame(() => { productRef.current?.focus(); productRef.current?.select(); });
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
    setFAmount(''); setPhysical(0); setGoldText(''); setGoldEditing(false);
    setFNarration('');
    setRatePristine(true);
    void resolveRateForDate(today(), true);
    void resolveCurrentRate();
  }

  async function openEdit(doc: DocRow) {
    setDetailsId(null);
    fail(''); setNotice('');
    try {
      const d = await api<DocDetail>(`/gold-cast/${doc.id}`);
      setEditingId(d.id); setEditBranchId(d.branch_id);
      setRatePristine(false);
      setFPartyId(d.party_id); setFDate(String(d.doc_date).slice(0, 10));
      setFGoldRate(d.gold_rate != null ? String(d.gold_rate) : '');
      setCart(d.lines.map((l) => ({
        productId: l.product_id,
        castWeight: String(l.cast_weight),
        wastePerTen: String(l.waste_per_ten),
        impurityFactor: String(l.purity_factor),
        saved: true,
      })));
      setEntry({ ...EMPTY_ENTRY });
      setFAmount(Number(d.receive_amount) !== 0 ? String(d.receive_amount) : '');
      const conv = Number(d.converted_gold ?? 0);
      setPhysical(Math.max(0, roundHalfEven(Number(d.receive_gold) - conv, 3)));
      setGoldText('');
      setFSessionId(d.counter_session_id ?? ''); setFNarration(d.narration ?? '');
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
    if (!fDate) return bad('Order date: choose the date.', dateRef.current);
    if (fDate > today()) return bad('Order date cannot be in the future.', dateRef.current);
    if (cart.length === 0) return bad('Add at least one cast line to the cart.', productRef.current);
    if (rateNum !== null && Number.isNaN(rateNum)) return bad('Gold rate is not a number.', rateRef.current);
    if (rateNum !== null && rateNum < 0) return bad('Gold rate cannot be negative.', rateRef.current);
    if (amountNum !== null && Number.isNaN(amountNum)) return bad('Amount received is not a number.', amountRef.current);
    if (amountNum !== null && amountNum < 0) return bad('Amount received cannot be negative.', amountRef.current);
    const goldTyped = parseNum(goldText);
    if (goldTyped !== null && Number.isNaN(goldTyped)) return bad('Gold received is not a number.', goldRef.current);
    if (goldTyped !== null && goldTyped < 0) return bad('Gold received cannot be negative.', goldRef.current);
    if (conversionBlocked) return bad('Enter the gold rate to convert the cash amount', rateRef.current);
    const outLines = cart.map((l) => {
      const out: Record<string, unknown> = { productId: l.productId, castWeight: l.castWeight };
      if (l.wastePerTen !== '') out.wastePerTen = l.wastePerTen;
      if (l.impurityFactor !== '') out.impurityFactor = l.impurityFactor;
      return out;
    });
    const body: Record<string, unknown> = {
      branchId: effectiveBranchId,
      partyId: fPartyId,
      docDate: fDate,
      goldRate: fGoldRate.trim() || undefined,
      receiveGold: fmt3(goldTotal),
      receiveAmount: String(amountNum ?? 0),
      convertedGold: fmt3(converted),
      counterSessionId: fSessionId || undefined,
      narration: fNarration.trim() || undefined,
      lines: outLines,
    };
    return body;
  }

  async function saveTransaction() {
    const body = validateForSave();
    if (!body) return;
    setBusy(true); fail(''); setNotice('');
    let createdId: string | null = editingId;
    try {
      if (editingId) {
        await api(`/gold-cast/${editingId}`, { method: 'PATCH', body: JSON.stringify(body) });
      } else {
        const created = await api<{ id: string }>('/gold-cast', { method: 'POST', body: JSON.stringify(body) });
        createdId = created.id;
      }
    } catch (err: any) { fail(err.message); setBusy(false); return; }
    try {
      const r = await api<any>(`/gold-cast/${createdId}/post`, { method: 'POST', body: '{}' });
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
        await api(`/gold-cast/${editingId}`, { method: 'PATCH', body: JSON.stringify(body) });
        notify('Draft updated — its lines were recomputed by the server.');
      } else {
        await api('/gold-cast', { method: 'POST', body: JSON.stringify(body) });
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
      setView(await api<DocDetail>(`/gold-cast/${doc.id}`));
      setPostConfirm(null); setReturnFor(null);
    } catch (err: any) { fail(err.message); }
  }

  async function openPostConfirm(doc: DocRow) {
    fail(''); setNotice('');
    try {
      setPostConfirm(await api<DocDetail>(`/gold-cast/${doc.id}`));
      setReturnFor(null);
    } catch (err: any) { fail(err.message); }
  }

  async function openReturn(doc: DocRow) {
    fail(''); setNotice('');
    try {
      const d = await api<DocDetail>(`/gold-cast/${doc.id}`);
      setReturnFor(d);
      setReturnDate(today());
      setReturnSessionId('');
      setReturnNarration('');
      setDetailsId(null);
      setPostConfirm(null);
    } catch (err: any) { fail(err.message); }
  }

  async function doPost() {
    if (!postConfirm) return;
    setBusy(true); fail(''); setNotice('');
    try {
      const r = await api<any>(`/gold-cast/${postConfirm.id}/post`, { method: 'POST', body: '{}' });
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
      const r = await api<any>(`/gold-cast/${returnFor.id}/return`, {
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
      await api(`/gold-cast/${id}`, { method: 'DELETE', body: JSON.stringify({ reason: deleteReason.trim() }) });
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
      await api(`/gold-cast/${id}/restore`, { method: 'POST', body: '{}' });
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
        {!showDeleted && <PrintButton docType="gold_cast" id={d.id} />}
    {!showDeleted && d.status === 'draft' && !d.is_return && (
      <>
        <ActionButton action="edit" onClick={() => openEdit(d)}>
      
          Edit
        </ActionButton>
        <ActionButton action="post" disabled={busy} onClick={() => void openPostConfirm(d)}>
      
          Post
        </ActionButton>
        <ActionButton action="delete" pageKey="gold_cast" onClick={() => { setDeletingId(d.id); setDeleteReason(''); }}>
      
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
  // F9 Paid Amount, Esc Clear line, Enter Next field (field chains).
  usePageShortcuts({
    onSave: tab === 'create' ? () => { void saveTransaction(); } : undefined,
    onF4: tab === 'create' ? () => { partyRef.current?.focus(); partyRef.current?.select(); } : undefined,
    onF8: tab === 'create' ? () => { productRef.current?.focus(); productRef.current?.select(); } : undefined,
    onF9: tab === 'create' ? () => { amountRef.current?.focus(); amountRef.current?.select(); } : undefined,
    onEsc: tab === 'create' ? () => { setEntry({ ...EMPTY_ENTRY }); productRef.current?.focus(); } : undefined,
  });

  function changeTab(next: RecordTabKey) {
    setTab(next);
    if (next === 'create') setTimeout(() => partyRef.current?.focus(), 60);
  }

  // Existing-tab keys (owner scheme): F2 New, F8 Search, Esc Clear search.
  // Inactive while the inline Return panel is open; modal pop-ups stand aside in the helper.
  useExistingShortcuts({
    active: tab === 'existing' && !noBranch && !returnFor,
    onNew: () => changeTab('create'),
  });
  const existingCount = showDeleted ? deletedDocs?.length : docs?.length;

  return (
    <div>
      {error && <p className="gv-error">{error}</p>}
      {notice && <p data-gv-success style={{ color: 'var(--gv-accent)' }}>{notice}</p>}
      {noBranch && <NoBranchGuidance />}

      <RecordTabs
        createLabel="Create New Gold Cast"
        existingLabel={`Existing Gold Cast${existingCount !== undefined ? ` (${existingCount})` : ''}`}
        active={tab}
        onChange={changeTab}
      />
      {tab === 'create' && !noBranch && (
        <ShortcutStrip bold separator=" || " keys={[
          { kbd: 'F2', label: 'Save Record' },
          { kbd: 'F4', label: 'Party' },
          { kbd: 'F8', label: 'Product' },
          { kbd: 'F9', label: 'Paid Amount' },
          { kbd: 'Esc', label: 'Clear line' },
          { kbd: 'Enter', label: 'Next field' },
        ]} />
      )}
      {tab === 'existing' && !noBranch && <EmployeeGuide mode="existing" />}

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

            {/* ---------- line entry row: five fields, one row ---------- */}
            <div className="gv-gc-entry-scroll">
            <div className="gv-gc-entry2"
              onKeyDown={(e) => {
                if (e.key === 'Escape') { e.preventDefault(); setEntry({ ...EMPTY_ENTRY }); productRef.current?.focus(); }
              }}>
              <div className="gv-field gv-gc-f-prod">
                <label>Product</label>
                <div ref={(el) => { productRef.current = el?.querySelector('input') ?? null; }} onKeyDown={enterTo(castRef)}>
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
                <label>Cast (g)</label>
                <NumericInput kind="weight" label="Cast (g)" ref={castRef} value={entry.castWeight}
                  onChange={(e) => setEntry((cur) => ({ ...cur, castWeight: e.target.value }))}
                  onKeyDown={enterTo(wasteRef)} placeholder="0.000" />
              </div>
              <div className="gv-field gv-gc-f-narrow">
                <label>Waste/10g</label>
                <NumericInput kind="waste" label="Waste/10g" ref={wasteRef} value={entry.wastePerTen}
                  onChange={(e) => setEntry((cur) => ({ ...cur, wastePerTen: e.target.value }))}
                  onKeyDown={enterTo(impurityRef)} placeholder="Product default" />
              </div>
              <div className="gv-field gv-gc-f-narrow">
                <label>Impurity</label>
                <NumericInput kind="integerFactorOrZero" maxValue={96} label="Impurity" ref={impurityRef} value={entry.impurityFactor}
                  onChange={(e) => setEntry((cur) => ({ ...cur, impurityFactor: e.target.value }))}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addToCart(); } }}
                  placeholder="Product default" />
              </div>
              <div className="gv-field gv-gc-f-narrow">
                <label>Net (g)</label>
                <div className="gv-gc-netfield" aria-label="Net (g)">{entryPreview ? fmtGold4(entryPreview.net) : '—'}</div>
              </div>
              <div className="gv-field gv-gc-add-field" style={{ flex: '0 0 auto', minWidth: 'auto' }}>
                <label>&nbsp;</label>
                <ActionButton action="add" noSaveConfirm onClick={() => addToCart()}>Add</ActionButton>
              </div>
            </div>
            </div>

            {/* ---------- cart ---------- */}
            {cart.length === 0 ? (
              <p className="gv-muted" style={{ margin: '1rem 0 0' }}>No cast lines yet</p>
            ) : (
              <div className="gv-table-wrap" style={{ marginTop: '0.75rem' }}>
                <table className="gv-table">
                  <thead>
                    <tr><th>Product</th><th className="gv-num">Cast (g)</th><th className="gv-num">Waste/10g</th><th className="gv-num">Impurity</th><th className="gv-num">Net (g)</th><th></th></tr>
                    <tr className="gv-gc-cart-totals">
                      <th></th>
                      <th className="gv-num" aria-label={`Total Cast Wt ${fmtGold(totals.cast)} g`}>{fmtGold(totals.cast)} g</th>
                      <th></th>
                      <th></th>
                      <th className="gv-num" aria-label={`Total Net Wt ${fmtGold4(totals.net)} g`}>{fmtGold4(totals.net)} g</th>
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
                          <td className="gv-num">{fmtGold(l.castWeight)}</td>
                          <td className="gv-num">{l.wastePerTen !== '' ? l.wastePerTen : (prod?.waste ?? '0')}</td>
                          <td className="gv-num">{l.impurityFactor !== '' ? l.impurityFactor : (prod?.impurity ?? '0')}</td>
                          <td className="gv-num">{p ? fmtGold4(p.net) : '—'}</td>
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
                <span>Total Cast: {fmtGold(totals.cast)} g</span>
                <span>Total Net: {fmtGold4(totals.net)} g</span>
              </div>
            )}
            </div>
          </div>

          {/* ---------- right panel ---------- */}
          <div className="gv-gc-right">
            <div className="gv-gc-settle">
              {(() => { const bv = balanceView ?? { curGold: 0, curAmount: 0, updGold: 0, updAmount: 0 }; return (
                <div className="gv-gc-balcompact" aria-live="polite">
                  <div><strong>Balance</strong><span style={{ color: balanceColor(bv.curGold) }}>{fmtGold(bv.curGold)} g</span><span aria-hidden="true">|</span><span style={{ color: balanceColor(bv.curAmount) }}>{fmtRs(bv.curAmount)} PKR</span></div>
                  <div><strong>Expected</strong><span style={{ color: balanceColor(bv.updGold) }}>{fmtGold(bv.updGold)} g</span><span aria-hidden="true">|</span><span style={{ color: balanceColor(bv.updAmount) }}>{fmtRs(bv.updAmount)} PKR</span></div>
                </div>
              ); })()}
              <div className="gv-field gv-gc-paid-row">
                <label>Paid Amount (Rs)</label>
                <NumericInput kind="amount" label="Paid Amount (Rs)" aria-label="Paid Amount (Rs)" ref={amountRef} value={fAmount} onChange={(e) => setFAmount(e.target.value)}
                  onKeyDown={enterTo(goldRef)} placeholder="0" />
              </div>
              <div className="gv-field gv-gc-paid-row">
                <label>Paid Gold (g)</label>
                <NumericInput kind="gold" label="Paid Gold (g)" aria-label="Paid Gold (g)" ref={goldRef} value={goldText}
                  onChange={(e) => onGoldChange(e.target.value)}
                  onFocus={() => setGoldEditing(true)}
                  onBlur={() => setGoldEditing(false)}
                  onKeyDown={enterTo(descRef)} placeholder="0.000" />
                {conversionBlocked ? (
                  <span className="gv-error" style={{ fontSize: '0.9rem' }}>Enter the gold rate to convert the cash amount</span>
                ) : converted > 0 ? (
                  <span className="gv-muted" style={{ fontSize: '0.9rem' }}>
                    Includes Rs {fmtRs0(amountNum ?? 0)} from cash ÷ rate = {fmt3(converted)} g
                  </span>
                ) : null}
              </div>
              <div className="gv-field">
                <label>Notes</label>
                <input ref={descRef} value={fNarration} onChange={(e) => setFNarration(e.target.value)}
                  onKeyDown={enterTo(saveRef)} />
              </div>
              {effectiveSessions.length > 0 ? (
                <div className="gv-field" style={{ marginBottom: 0 }}>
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
                <p className="gv-gc-warnline" style={{ marginBottom: 0 }}>
                  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" style={{ flex: '0 0 auto' }}><path d="M8 1.5 15 14H1Z" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round"/><path d="M8 6v3.4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round"/><circle cx="8" cy="11.8" r="0.9" fill="currentColor"/></svg>
                  <NoCounterSessionText counters={counters} branchId={effectiveBranchId} onOpened={async (sid) => { await reload(); setFSessionId(sid); }} />
                </p>
              )}
            </div>

            <div className="gv-gc-savebox">
              <button ref={saveRef} type="button" className="gv-btn" disabled={busy} onClick={() => void saveTransaction()}>
                {busy ? <><VaultWheel size="sm" /> Saving…</> : 'Save'}
              </button>
              <button type="button" disabled={busy} onClick={() => void saveDraft()}
                style={{ display: 'block', margin: '0.6rem auto 0', background: 'none', border: 0, color: 'var(--gv-accent-strong)', font: 'inherit', fontWeight: 600, cursor: 'pointer', textDecoration: 'underline' }}>
                {editingId ? 'Save Draft' : 'Draft'}
              </button>
              {editingId && (
                <button type="button" disabled={busy} onClick={cancelEdit}
                  style={{ display: 'block', margin: '0.35rem auto 0', background: 'none', border: 0, color: 'var(--gv-muted)', font: 'inherit', cursor: 'pointer' }}>
                  Cancel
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
        const lineText = <><strong>{prod?.name ?? l.productId}</strong> — Cast <strong>{fmtGold(l.castWeight)} g</strong>{p ? <>, Net <strong>{fmtGold4(p.net)} g</strong></> : null}</>;
        return (
          <ConfirmDialog
            title={cartDelete.puzzle ? 'Saved line — solve to delete' : 'Delete this cast line?'}
            onCancel={() => { setCartDelete(null); setPuzzleAnswer(''); setPuzzleError(''); }}
          >
            {cartDelete.puzzle ? (
              <>
                <p style={{ margin: '0 0 0.7rem' }}>This line is from the saved record: {lineText}. Solve the maths puzzle to delete it from the cart.</p>
                <div className="gv-field" style={{ marginBottom: '0.5rem' }}>
                  <label htmlFor="gv-gc-puzzle">What is {cartDelete.puzzle.a} {cartDelete.puzzle.op} {cartDelete.puzzle.b}?</label>
                  <input
                    id="gv-gc-puzzle"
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
            { label: 'Today documents', value: live.filter(isToday).length },
            { label: 'Today gold', value: `${fmtGold(sum(live.filter(isToday), (r) => r.total_net_weight))} g` },
            { label: 'Today amount', value: `Rs ${fmtRs(sum(live.filter(isToday), (r) => r.receive_amount))}` },
            { label: 'Drafts pending', value: rows.filter((r) => r.status === 'draft').length, tone: 'edit', onClick: () => setStatusFilter('draft') },
            { label: 'This month', value: live.filter((r) => String(r.doc_date).slice(0, 7) === m).length },
            ...(showDeleted && deletedDocs?.length ? [{ label: 'Deleted', value: deletedDocs.length, tone: 'delete' as const }] : []),
          ]} />;
        })()}
        <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap', marginBottom: '1rem' }}>
          <h3 className="gv-visually-hidden">{showDeleted ? 'Deleted Gold Cast documents' : 'Existing Gold Cast documents'}</h3>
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
          <ListEmpty>{showDeleted ? 'No deleted Gold Cast documents.' : 'No Gold Cast documents match this filter yet.'}</ListEmpty>
        )}
        {shownDocs !== null && shownDocs.length > 0 && (
          <>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem 0.75rem', alignItems: 'center' }}>
              <div style={{ flex: '1 1 16rem', minWidth: 0 }}>
                <RecordPagerBar pager={docsPager} noun="documents" />
              </div>
              <ListExportButtons
                title={showDeleted ? 'Deleted Gold Cast documents' : 'Existing Gold Cast documents'}
                pageKey="gold_cast"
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
                  { header: 'Net (g)', value: (d) => d.total_net_weight, kind: 'gold', total: true, width: 15 },
                  { header: 'Gold credited (g)', value: (d) => Number(d.receive_gold) + Number(d.converted_gold), kind: 'gold', total: true, width: 18 },
                ]}
              />
            </div>
            <div className="gv-table-wrap">
              <table className="gv-table" style={{ width: '100%' }}>
                <thead>
                  <tr><th>Document</th><th>Party</th><th>Status</th><th className="gv-num">Net (g)</th><th className="gv-num">Gold credited (g)</th><th>Action</th></tr>
                </thead>
                <tbody>
                  {docsPager.pageRows.map((d) => (
                    <Fragment key={d.id}>
                      <tr>
                        <td>
                          <strong>{d.company_doc_no ?? 'Draft'}</strong>
                          <br />
                          <span className="gv-muted">{[d.branch_serial_no, fmtDate(d.doc_date)].filter(Boolean).join(' · ')}</span>
                          {d.is_return && <><br /><span className="gv-muted">Return (GCR)</span></>}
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
                        <td className="gv-num">{fmtGold(d.total_net_weight)}</td>
                        <td className="gv-num">{fmtGold(Number(d.receive_gold) + Number(d.converted_gold))}</td>
                        <td>
                          {deletingId === d.id ? (
                            <InlineDeleteConfirm
                              impact={`Delete this draft — ${d.line_count} line(s), net ${fmtGold(d.total_net_weight)} g. Nothing has posted, so no balances change.`}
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
              <tr><th>Product</th><th className="gv-num">Cast (g)</th><th className="gv-num">Waste /10 g</th><th className="gv-num">Waste (g)</th><th className="gv-num">Total (g)</th><th className="gv-num">Impurity factor</th><th className="gv-num">Impurity (g)</th><th className="gv-num">Net (g)</th></tr>
            </thead>
            <tbody>
              {view.lines.map((l) => (
                <tr key={l.id}>
                  <td>{l.product_name}{l.product_sku ? <span className="gv-muted"> — {l.product_sku}</span> : ''}</td>
                  <td className="gv-num">{fmtGold(l.cast_weight)}</td>
                  <td className="gv-num">{fmtGold4(l.waste_per_ten)}</td>
                  <td className="gv-num">{fmtGold4(l.waste)}</td>
                  <td className="gv-num">{fmtGold4(l.tot_weight)}</td>
                  <td className="gv-num">{fmtRs0(Number(l.purity_factor))}</td>
                  <td className="gv-num">{fmtGold4(l.impurity_weight)}</td>
                  <td className="gv-num">{fmtGold4(l.net_weight)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td><strong>Totals</strong></td>
                <td className="gv-num"><strong>{fmtGold(view.totals.cast_weight)}</strong></td>
                <td></td><td></td><td></td><td></td><td></td>
                <td className="gv-num"><strong>{fmtGold4(view.totals.net_weight)}</strong></td>
              </tr>
            </tfoot>
                          </table>
                        </div>
                        <p style={{ margin: '0.5rem 0 0' }}>
                          Settlement received — Gold: {fmtGold(view.receive_gold)} g
                          {Number(view.converted_gold) > 0 && <> (of which converted from cash: {fmtGold(view.converted_gold)} g)</>}
                          {' '}· Cash: Rs {fmtRs(view.receive_amount)}.
                        </p>
                        {view.status === 'posted' && view.posted_gold_delta !== null && (
                          <p style={{ margin: '0.5rem 0 0' }}>
            Posted effect on the party&apos;s balance — Gold: {fmtGold(view.posted_gold_delta)} g · Cash: Rs {fmtRs(view.posted_amount_delta ?? '0')}.
                          </p>
                        )}
                        {view.narration && <p style={{ margin: '0.5rem 0 0' }}>Narration: {view.narration}</p>}
                        </>
                      ) : (
                        <WaitState size="md" />
                      )}
          </DetailsDialog>
        )}

        {/* ---------- post confirmation ---------- */}
        {postConfirm && (
          <ConfirmDialog title="Post this Gold Cast document?" onCancel={() => setPostConfirm(null)}>
            <p style={{ margin: '0.25rem 0' }}>
              Party: <strong>{postConfirm.party_name}</strong> · Date: <strong>{fmtDate(postConfirm.doc_date)}</strong> ·{' '}
              Cast: <strong>{fmtGold(postConfirm.totals.cast_weight)} g</strong> · Net pure: <strong>{fmtGold4(postConfirm.totals.net_weight)} g</strong> ·{' '}
              Settlement received: <strong>{fmtGold(postConfirm.receive_gold)} g gold</strong>
              {Number(postConfirm.converted_gold) > 0 && <> (of which converted from cash: <strong>{fmtGold(postConfirm.converted_gold)} g</strong>)</>}
              {Number(postConfirm.receive_amount) !== 0 && <> · Cash: <strong>Rs {fmtRs(postConfirm.receive_amount)}</strong></>}
            </p>
            <p className="gv-muted" style={{ margin: '0.25rem 0' }}>
              Posting cannot be undone — a mistake is corrected with the paired Return (GCR).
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
            impact={`Restore the deleted draft for ${restoring.party_name} dated ${fmtDate(restoring.doc_date)} — net ${fmtGold(restoring.total_net_weight)} g, ${restoring.line_count} line(s). It returns to the Existing list as a draft; no balances change.`}
            confirmLabel="Restore"
            busyLabel="Restoring…"
            busy={busy}
            onConfirm={() => void restore(restoring.id)}
            onCancel={() => setRestoring(null)}
          />
        )}

        {/* ---------- return panel ---------- */}
        {returnFor && (
          <div style={{ border: '1px solid var(--gv-accent)', borderRadius: 'var(--gv-radius)', padding: '1rem', marginTop: '1rem' }}>
            <h4 style={{ marginTop: 0 }}>Create the Return for {returnFor.company_doc_no ?? 'this document'}?</h4>
            <p style={{ margin: '0.25rem 0' }}>
              The Return (GCR) <strong>fully reverses</strong> this Gold Cast — recorded effect
              {returnFor.posted_gold_delta !== null && <> (gold {fmtGold(returnFor.posted_gold_delta)} g · cash Rs {fmtRs(returnFor.posted_amount_delta ?? '0')})</>}
              . The original stays posted.
            </p>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(16rem, 100%), 1fr))', gap: '0 1rem', marginTop: '0.5rem' }}>
              <div className="gv-field">
                <label>Return date</label>
                <input type="date" required value={returnDate} onChange={(e) => setReturnDate(e.target.value)} />
              </div>
              <div className="gv-field">
                <label>Counter session (reverses the physical settlement)</label>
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
                <label>Narration</label>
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
