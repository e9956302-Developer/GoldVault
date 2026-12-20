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

// Jewellery Receive (spec section 4) + Jewellery Receive Return (section 5A,
// decision 11) — JR / JRR. Finished jewellery comes back from the karigar /
// customer: each line runs the RECEIVE chain, which is its OWN design
// (decision 8 — never unified with the Order chain). It mirrors
// posting/jewellery-receive.formula.ts exactly:
//   NetWt = CastWt * (96 - Mul) / Div  +  CastWt / 11.664 * Labour / GoldRate
// The second term converts the line's labour amount into GOLD at the gold
// rate and adds it to the net weight (labour charged in gold); the tola here
// is 11.664 g. Net weight is stored at 4dp half-even — there is NO
// roundedDecimalUp bump in this chain. Because the chain uses the header
// gold rate, the entry-row and cart previews recompute live when the Gold
// rate field changes.
// Posting (settlement in the header, decision 12) — this page PAYS OUT:
//   Gold balance   += -SUM(NetWt) + Paid_Gold
//   Amount balance += -Paid_Labour        [Paid_Amount NEVER moves the balance —
//                                          it is recorded and moves the counter only]
// Stock comes IN per line (pieces + cast weight). The sale_return flag is a
// record-only marker with NO posting effect, and order_ref is free text for
// reference only — there is deliberately NO document link to Jewellery Order
// (desktop design); settlement flows through the balances only.
// Compact fast-entry layout (REQ-137): two tabs (Create New Jewellery
// Receive / Existing Jewellery Receive); Create is two panels — left: Div 1 (party / date / gold rate /
// order reference / sale return) and Div 2 (the receive lines worked as a
// single entry row + cart); right (sticky): the party's live updated
// balances, settlement and Save Transaction (save AND post in one action).
// The branch comes from the signed-in account — there is no branch selector.
// The gold rate prefills from the per-branch gold rate register. Line
// descriptions are no longer entered on this screen (the stored column is
// untouched; descriptions already stored still display in History's view,
// and a draft's stored descriptions are carried through an edit unchanged).
// Posted documents are never edited; correction is the paired Return (JRR),
// which posts the exact inverse of the original's recorded deltas.
// The per-line figures below are previews mirroring the server formula —
// the server computes the posted figures.

interface PartyOpt { id: string; name: string; mobile: string | null }
interface ProductOpt {
  id: string; name: string; sku: string | null;
  mul_factor: string | null; div_factor: string | null;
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
  sale_return: boolean;
  order_ref: string | null;
  paid_gold: string;
  paid_amount: string;
  paid_labour: string;
  is_return: boolean;
  original_document_id: string | null;
  line_count: string | number;
  total_net_weight: string;
  deleted_at?: string | null;
  delete_reason?: string | null;
}
interface LineRow {
  id: string;
  product_id: string; product_name: string; product_sku: string | null;
  cast_weight: string; no_of_pieces: string;
  mul_factor: string; div_factor: string;
  labour_amount: string; net_weight: string;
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
  sale_return: boolean;
  order_ref: string | null;
  paid_gold: string;
  paid_amount: string;
  paid_labour: string;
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

interface CartLine {
  productId: string;
  castWeight: string;
  noOfPieces: string;
  mulFactor: string;
  divFactor: string;
  labourAmount: string;
  // Carried through (never entered or shown) when a draft's stored line
  // descriptions are loaded for editing, so an edit does not drop them.
  description?: string;
  /** True when this line came from a saved Jewellery Receive record
   *  (loaded via Edit). Deleting a saved line from the cart needs the
   *  maths puzzle; a line only added in this unsaved session needs a
   *  plain confirm (owner, 17 Dec 2026, Gold Cast standard). Preserved
   *  through cart Edit + re-Add. */
  saved?: boolean;
}
interface EntryState {
  productId: string;
  castWeight: string;
  noOfPieces: string;
  mulFactor: string;
  divFactor: string;
  labourAmount: string;
  description?: string;
  saved?: boolean;
}
const EMPTY_ENTRY: EntryState = { productId: '', castWeight: '', noOfPieces: '', mulFactor: '', divFactor: '', labourAmount: '' };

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

interface LinePreview { base: number; labourInGold: number; net: number }

export default function JewelleryReceivePage() {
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
  const [fOrderRef, setFOrderRef] = useState('');
  const [fSaleReturn, setFSaleReturn] = useState(false);
  const [entry, setEntry] = useState<EntryState>({ ...EMPTY_ENTRY });
  const [cart, setCart] = useState<CartLine[]>([]);
  const [fPaidGold, setFPaidGold] = useState('');
  const [fPaidLabour, setFPaidLabour] = useState('');
  const [fPaidAmount, setFPaidAmount] = useState('');
  const [fNarration, setFNarration] = useState('');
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
  // Cart-line delete guard (Gold Cast standard): unsaved line -> confirm
  // prompt; saved-record line -> random maths puzzle, correct answer only.
  const [cartDelete, setCartDelete] = useState<{ index: number; puzzle: MathsPuzzle | null } | null>(null);
  const [puzzleAnswer, setPuzzleAnswer] = useState('');
  const [puzzleError, setPuzzleError] = useState('');
  const [deleteReason, setDeleteReason] = useState('');

  const partyRef = useRef<HTMLInputElement>(null);
  const dateRef = useRef<HTMLInputElement>(null);
  const rateRef = useRef<HTMLInputElement>(null);
  const orderRefRef = useRef<HTMLInputElement>(null);
  const productRef = useRef<HTMLInputElement>(null);
  const castRef = useRef<HTMLInputElement>(null);
  const piecesRef = useRef<HTMLInputElement>(null);
  const labourRef = useRef<HTMLInputElement>(null);
  const paidGoldRef = useRef<HTMLInputElement>(null);
  const paidLabourRef = useRef<HTMLInputElement>(null);
  const paidAmountRef = useRef<HTMLInputElement>(null);
  const descRef = useRef<HTMLInputElement>(null);
  const saveRef = useRef<HTMLButtonElement>(null);

  const fail = useCallback((msg: string) => { setNotice(''); setError(msg); }, []);
  const notify = useCallback((msg: string) => { setError(''); setNotice(msg); }, []);

  const loadDocs = useCallback(async () => {
    if (!branchId) return;
    try {
      const params = new URLSearchParams({ branchId });
      if (statusFilter) params.set('status', statusFilter);
      setDocs(await api<DocRow[]>(`/jewellery-receive?${params.toString()}`));
    } catch (err: any) { fail(err.message); }
  }, [statusFilter, branchId, fail]);

  const loadDeleted = useCallback(async () => {
    if (!branchId) return;
    try {
      setDeletedDocs(await api<DocRow[]>(`/jewellery-receive?deleted=1&branchId=${encodeURIComponent(branchId)}`));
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

  const previewFor = useCallback((l: EntryState | CartLine): LinePreview | null => {
    const prod = l.productId ? productById.get(l.productId) : undefined;
    if (!prod) return null;
    const cast = parseNum(l.castWeight);
    if (cast === null || Number.isNaN(cast)) return null;
    const mul = eff(l.mulFactor, prod.mul_factor);
    const div = eff(l.divFactor, prod.div_factor);
    const labour = parseNum(l.labourAmount) ?? 0;
    const rate = parseNum(fGoldRate) ?? 0;
    if (mul === null || div === null || [mul, div, labour, rate].some(Number.isNaN)) return null;
    if (div === 0) return null;
    // The receive chain (decision 8 — its own design; tola = 11.664 g):
    const base = (cast * (96 - mul)) / div;
    let labourInGold: number;
    if (rate === 0) {
      if (labour !== 0) return null; // labour cannot be converted to gold without a rate
      labourInGold = 0;
    } else {
      labourInGold = (cast / 11.664) * labour / rate;
    }
    const net = roundHalfEven(base + labourInGold, 4);
    return { base, labourInGold, net };
  }, [productById, eff, fGoldRate]);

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

  // ---------- balances ----------
  /** Posting-effect preview: gold -= net, then += paid gold (3dp, as posted);
   *  amount -= paid labour only. Paid amount never appears. */
  const balanceView = useMemo(() => {
    if (!selectedParty || !partyBalance) return null;
    const curGold = Number(partyBalance.gold_balance);
    const curAmount = Number(partyBalance.amount_balance);
    const pg = parseNum(fPaidGold);
    const pl = parseNum(fPaidLabour);
    const entryNet = entryPreview ? entryPreview.net : 0;
    const dGold = roundHalfEven(-totals.net - entryNet + (pg !== null && !Number.isNaN(pg) ? pg : 0), 3);
    const dAmount = -(pl !== null && !Number.isNaN(pl) ? pl : 0);
    return { curGold, curAmount, updGold: curGold + dGold, updAmount: curAmount + dAmount };
  }, [selectedParty, partyBalance, totals, entryPreview, fPaidGold, fPaidLabour]);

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
      // Owner ruling (18 Dec 2026): Multiplication and Div factors are not
      // entered here — they calculate automatically from the Product. The
      // entry therefore carries blank factors for a new line (preview and
      // server resolve them from Product). A saved line loaded for edit
      // carries its stored factors; re-selecting the SAME product keeps
      // those stored values, while changing the product clears them so the
      // new Product's factors apply.
      if (productId !== '' && productId === cur.productId) return cur;
      return {
        ...cur,
        productId,
        mulFactor: '',
        divFactor: '',
      };
    });
  }

  /** Validates one line's raw values with the form's existing rules; on
   *  failure names the field and focuses it. Returns true when valid. */
  function validateLineValues(l: EntryState, focusEl: (field: string) => void): boolean {
    const prod = l.productId ? productById.get(l.productId) : undefined;
    if (!prod) { fail('Product: choose the product for the receive line.'); focusEl('product'); return false; }
    const cast = parseNum(l.castWeight);
    if (cast === null) { fail('Cast weight: enter the cast weight.'); focusEl('cast'); return false; }
    if (Number.isNaN(cast)) { fail('Cast weight: the cast weight value is not a number.'); focusEl('cast'); return false; }
    if (cast <= 0) { fail('Cast weight must be greater than 0.'); focusEl('cast'); return false; }
    const pieces = parseNum(l.noOfPieces);
    if (pieces !== null && Number.isNaN(pieces)) { fail('Pieces: the pieces value is not a number.'); focusEl('pieces'); return false; }
    if (pieces !== null && (!Number.isInteger(pieces) || pieces < 1)) { fail('Pieces: the pieces must be a whole number, at least 1.'); focusEl('pieces'); return false; }
    const mul = eff(l.mulFactor, prod.mul_factor);
    if (mul !== null && Number.isNaN(mul)) { fail('Product multiplication factor is not a number.'); focusEl('mul'); return false; }
    if (mul !== null && mul < 0) { fail('Product multiplication factor cannot be negative.'); focusEl('mul'); return false; }
    const divTyped = parseNum(l.divFactor);
    if (divTyped !== null && Number.isNaN(divTyped)) { fail('Product div factor is not a number.'); focusEl('div'); return false; }
    const divEff = eff(l.divFactor, prod.div_factor);
    if (divEff === null || Number.isNaN(divEff) || divEff <= 0) { fail('Product div factor must be greater than zero — the net weight divides by it.'); focusEl('div'); return false; }
    const labourRaw = parseNum(l.labourAmount);
    if (labourRaw !== null && Number.isNaN(labourRaw)) { fail('Labour: the labour amount value is not a number.'); focusEl('labour'); return false; }
    if (labourRaw !== null && labourRaw < 0) { fail('Labour: the labour amount cannot be negative.'); focusEl('labour'); return false; }
    const labour = labourRaw ?? 0;
    const rate = parseNum(fGoldRate) ?? 0;
    if (labour !== 0 && rate === 0) { fail('Gold rate: this line carries labour — enter the rate (Rs/g) for the document: line labour is converted into gold at that one rate.'); focusEl('rate'); return false; }
    return true;
  }

  function addToCart(): boolean {
    if (pickerErrorKeys(['form:product'])) { fail('Product: select the product from the list.'); productRef.current?.focus(); return false; }
    const focusEl = (field: string) => {
      if (field === 'product') productRef.current?.focus();
      else if (field === 'cast') castRef.current?.focus();
      else if (field === 'pieces') piecesRef.current?.focus();
      else if (field === 'mul' || field === 'div') productRef.current?.focus();
      else if (field === 'labour') labourRef.current?.focus();
      else if (field === 'rate') rateRef.current?.focus();
    };
    if (!validateLineValues(entry, focusEl)) return false;
    fail('');
    setCart((cur) => [...cur, {
      productId: entry.productId,
      castWeight: entry.castWeight.trim(),
      noOfPieces: entry.noOfPieces.trim(),
      mulFactor: entry.mulFactor.trim(),
      divFactor: entry.divFactor.trim(),
      labourAmount: entry.labourAmount.trim(),
      description: entry.description,
      saved: entry.saved === true,
    }]);
    setEntry({ ...EMPTY_ENTRY });
    productRef.current?.focus();
    return true;
  }

  function editCartLine(i: number) {
    const l = cart[i];
    setCart((cur) => cur.filter((_, idx) => idx !== i));
    setEntry({
      productId: l.productId, castWeight: l.castWeight, noOfPieces: l.noOfPieces,
      mulFactor: l.mulFactor, divFactor: l.divFactor, labourAmount: l.labourAmount,
      description: l.description, saved: l.saved === true,
    });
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
    setFOrderRef(''); setFSaleReturn(false);
    setEntry({ ...EMPTY_ENTRY }); setCart([]);
    setFPaidGold(''); setFPaidLabour(''); setFPaidAmount('');
    setFNarration('');
    setRatePristine(true);
    void resolveRateForDate(today(), true);
    void resolveCurrentRate();
  }

  async function openEdit(doc: DocRow) {
    setDetailsId(null);
    fail(''); setNotice('');
    try {
      const d = await api<DocDetail>(`/jewellery-receive/${doc.id}`);
      setEditingId(d.id); setEditBranchId(d.branch_id);
      setRatePristine(false);
      setFPartyId(d.party_id); setFDate(String(d.doc_date).slice(0, 10));
      setFGoldRate(d.gold_rate != null ? String(d.gold_rate) : '');
      setFPaidGold(String(d.paid_gold)); setFPaidLabour(String(d.paid_labour)); setFPaidAmount(String(d.paid_amount));
      setFSaleReturn(!!d.sale_return); setFOrderRef(d.order_ref ?? ''); setFNarration(d.narration ?? '');
      setFSessionId(d.counter_session_id ?? '');
      setCart(d.lines.map((l) => ({
        productId: l.product_id,
        castWeight: String(l.cast_weight),
        noOfPieces: String(l.no_of_pieces),
        mulFactor: String(l.mul_factor),
        divFactor: String(l.div_factor),
        labourAmount: String(l.labour_amount),
        description: l.description ?? undefined,
        saved: true,
      })));
      setEntry({ ...EMPTY_ENTRY });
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
    if (!fPartyId) return bad('Choose the party.', partyRef.current);
    if (!fDate) return bad('Choose the document date.', dateRef.current);
    if (fDate > today()) return bad('The document date cannot be in the future.', dateRef.current);
    for (const [label, raw] of [['gold rate', fGoldRate], ['paid gold', fPaidGold], ['paid labour', fPaidLabour], ['paid amount', fPaidAmount]] as const) {
      const v = parseNum(raw);
      if (v !== null && Number.isNaN(v)) return bad(`The ${label} value is not a number.`,
        label === 'gold rate' ? rateRef.current : label === 'paid gold' ? paidGoldRef.current : label === 'paid labour' ? paidLabourRef.current : paidAmountRef.current);
    }
    for (const [label, raw] of [['paid gold', fPaidGold], ['paid labour', fPaidLabour], ['paid amount', fPaidAmount]] as const) {
      const v = parseNum(raw);
      if (v !== null && v < 0) return bad(`The ${label} value cannot be negative.`,
        label === 'paid gold' ? paidGoldRef.current : label === 'paid labour' ? paidLabourRef.current : paidAmountRef.current);
    }
    const headerRateV = parseNum(fGoldRate);
    if (headerRateV !== null && headerRateV < 0) return bad('The gold rate cannot be negative.', rateRef.current);
    if (cart.length === 0) return bad('Add at least one receive line to the cart.', productRef.current);
    for (const l of cart) {
      let field = '';
      const ok = validateLineValues(l, (f) => { field = f; });
      if (!ok) {
        // validateLineValues already set the message; move focus sensibly.
        if (focus) {
          if (field === 'rate') rateRef.current?.focus();
          else productRef.current?.focus();
        }
        return null;
      }
    }
    const outLines = cart.map((l) => {
      const cast = parseNum(l.castWeight);
      const out: Record<string, unknown> = { productId: l.productId, castWeight: String(cast) };
      if (l.noOfPieces.trim() !== '') out.noOfPieces = l.noOfPieces.trim();
      if (l.mulFactor.trim() !== '') out.mulFactor = l.mulFactor.trim();
      if (l.divFactor.trim() !== '') out.divFactor = l.divFactor.trim();
      if (l.labourAmount.trim() !== '') out.labourAmount = l.labourAmount.trim();
      if (l.description && l.description.trim() !== '') out.description = l.description.trim();
      return out;
    });
    const body: Record<string, unknown> = {
      branchId: effectiveBranchId,
      partyId: fPartyId,
      docDate: fDate,
      saleReturn: fSaleReturn,
      lines: outLines,
    };
    if (fGoldRate.trim() !== '') body.goldRate = fGoldRate.trim();
    if (fOrderRef.trim() !== '') body.orderRef = fOrderRef.trim();
    if (fPaidGold.trim() !== '') body.paidGold = fPaidGold.trim();
    if (fPaidLabour.trim() !== '') body.paidLabour = fPaidLabour.trim();
    if (fPaidAmount.trim() !== '') body.paidAmount = fPaidAmount.trim();
    if (fNarration.trim() !== '') body.narration = fNarration.trim();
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
        await api(`/jewellery-receive/${editingId}`, { method: 'PATCH', body: JSON.stringify(body) });
      } else {
        const created = await api<{ id: string }>('/jewellery-receive', { method: 'POST', body: JSON.stringify(body) });
        createdId = created.id;
      }
    } catch (err: any) { fail(err.message); setBusy(false); return; }
    try {
      const r = await api<any>(`/jewellery-receive/${createdId}/post`, { method: 'POST', body: '{}' });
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
      fail(`${err.message} — the document was saved as a draft and not posted.`);
      await reload();
    } finally { setBusy(false); }
  }

  async function saveDraft() {
    const body = validateForSave();
    if (!body) return;
    setBusy(true); fail(''); setNotice('');
    try {
      if (editingId) {
        await api(`/jewellery-receive/${editingId}`, { method: 'PATCH', body: JSON.stringify(body) });
        notify('Draft updated — its lines were recomputed by the server.');
      } else {
        await api('/jewellery-receive', { method: 'POST', body: JSON.stringify(body) });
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
      setView(await api<DocDetail>(`/jewellery-receive/${doc.id}`));
      setPostConfirm(null); setReturnFor(null);
    } catch (err: any) { fail(err.message); }
  }

  async function openPostConfirm(doc: DocRow) {
    fail(''); setNotice('');
    try {
      setPostConfirm(await api<DocDetail>(`/jewellery-receive/${doc.id}`));
      setReturnFor(null);
    } catch (err: any) { fail(err.message); }
  }

  async function openReturn(doc: DocRow) {
    fail(''); setNotice('');
    try {
      const d = await api<DocDetail>(`/jewellery-receive/${doc.id}`);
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
      const r = await api<any>(`/jewellery-receive/${postConfirm.id}/post`, { method: 'POST', body: '{}' });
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
      const r = await api<any>(`/jewellery-receive/${returnFor.id}/return`, {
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
      await api(`/jewellery-receive/${id}`, { method: 'DELETE', body: JSON.stringify({ reason: deleteReason.trim() }) });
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
      await api(`/jewellery-receive/${id}/restore`, { method: 'POST', body: '{}' });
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
        {!showDeleted && <PrintButton docType="jewellery_receive" id={d.id} />}
        {!showDeleted && d.status === 'draft' && !d.is_return && (
          <>
            <ActionButton action="edit" onClick={() => openEdit(d)}>
              Edit
            </ActionButton>
            <ActionButton action="post" disabled={busy} onClick={() => void openPostConfirm(d)}>
              Post
            </ActionButton>
            <ActionButton action="delete" pageKey="jewellery_receive" onClick={() => { setDeletingId(d.id); setDeleteReason(''); }}>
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
  const postConfirmEffect = postConfirm ? {
    dGold: roundHalfEven(-Number(postConfirm.totals.net_weight) + Number(postConfirm.paid_gold), 3),
    dAmount: -Number(postConfirm.paid_labour),
  } : null;


  // ---------- keyboard scheme ----------
  function enterTo(next: React.RefObject<HTMLElement | null>) {
    return (e: React.KeyboardEvent) => {
      if (e.key === 'Enter') { e.preventDefault(); next.current?.focus(); }
    };
  }

  // Owner shortcut scheme (Gold Cast standard), printed bold left-aligned
  // under the tabs: F2 Save Record, F4 Party, F8 Product,
  // F9 Paid Amount, Esc Clear line, Enter Next field (field chains).
  usePageShortcuts({
    onSave: tab === 'create' ? () => { void saveTransaction(); } : undefined,
    onF4: tab === 'create' ? () => { partyRef.current?.focus(); partyRef.current?.select(); } : undefined,
    onF8: tab === 'create' ? () => { productRef.current?.focus(); productRef.current?.select(); } : undefined,
    onF9: tab === 'create' ? () => { paidAmountRef.current?.focus(); paidAmountRef.current?.select(); } : undefined,
    onEsc: tab === 'create' ? () => { setEntry({ ...EMPTY_ENTRY }); productRef.current?.focus(); } : undefined,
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
        createLabel="Create New Jewellery Receive"
        existingLabel={`Existing Jewellery Receive${docs ? ` (${docs.length})` : ''}`}
        active={tab}
        onChange={(next) => { setTab(next); if (next === 'create') setTimeout(() => partyRef.current?.focus(), 60); }}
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
                  onKeyDown={enterTo(orderRefRef)} placeholder="0" />
                {!currentRate && !rateEntry ? (
                  <div className="gv-gc-since">No gold rate set for your branch yet.</div>
                ) : canSetRate && typedRateDiffers ? (
                  <div className="gv-gc-since">
                    <button type="button" className="gv-gc-textbtn" disabled={busy} onClick={() => void setAsBranchRate()}>Set as branch rate</button>
                  </div>
                ) : null}
              </div>
              <div className="gv-field" style={{ flex: '1 1 min(11rem, 100%)', minWidth: 'min(9rem, 100%)' }}>
                <label>Order ref</label>
                <input ref={orderRefRef} value={fOrderRef} onChange={(e) => setFOrderRef(e.target.value)}
                  onKeyDown={enterTo(productRef)} />
              </div>
              <div className="gv-field" style={{ flex: '0 1 7.5rem', minWidth: 'min(7rem, 100%)' }}>
                <label style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', cursor: 'pointer', marginTop: '1.55rem' }}>
                  <input type="checkbox" checked={fSaleReturn} onChange={(e) => setFSaleReturn(e.target.checked)} /> Sale return
                </label>
              </div>
            </div>
            </div>
            <div className="gv-gc-card">

            {/* ---------- line entry row: one row ---------- */}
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
                  onKeyDown={enterTo(piecesRef)} placeholder="0.000" />
              </div>
              <div className="gv-field gv-gc-f-narrow">
                <label>Pieces</label>
                <NumericInput kind="count" label="Pieces" ref={piecesRef} value={entry.noOfPieces}
                  onChange={(e) => setEntry((cur) => ({ ...cur, noOfPieces: e.target.value }))}
                  onKeyDown={enterTo(labourRef)} placeholder="0" />
              </div>
              <div className="gv-field gv-gc-f-narrow">
                <label>Labour (Rs)</label>
                <NumericInput kind="amount" label="Labour (Rs)" ref={labourRef} value={entry.labourAmount}
                  onChange={(e) => setEntry((cur) => ({ ...cur, labourAmount: e.target.value }))}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addToCart(); } }}
                  placeholder="0" />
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
              <p className="gv-muted" style={{ margin: '0.5rem 0 0' }}>No lines yet</p>
            ) : (
              <div className="gv-table-wrap" style={{ marginTop: '0.5rem' }}>
                <table className="gv-table">
                  <thead>
                    <tr><th>Product</th><th className="gv-num">Cast (g)</th><th className="gv-num">Pieces</th><th className="gv-num">Mul</th><th className="gv-num">Div</th><th className="gv-num">Labour (Rs)</th><th className="gv-num">Net (g)</th><th></th></tr>
                    <tr className="gv-gc-cart-totals">
                      <th></th>
                      <th className="gv-num" aria-label={`Total Cast Wt ${fmtGold(totals.cast)} g`}>{fmtGold(totals.cast)} g</th>
                      <th></th>
                      <th></th>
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
                          <td className="gv-num">{l.noOfPieces !== '' ? l.noOfPieces : '—'}</td>
                          <td className="gv-num">{l.mulFactor !== '' ? l.mulFactor : (prod?.mul_factor ?? '0')}</td>
                          <td className="gv-num">{l.divFactor !== '' ? l.divFactor : (prod?.div_factor ?? '0')}</td>
                          <td className="gv-num">{fmtRs(l.labourAmount === '' ? 0 : l.labourAmount)}</td>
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
              <div className="gv-gc-totals" style={{ marginTop: '0.5rem', paddingTop: '0.5rem', gap: '0.5rem 1.5rem' }}>
                <span>Total cast: {fmtGold(totals.cast)} g</span>
                <span>Total net: {fmtGold4(totals.net)} g</span>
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
                <NumericInput kind="amount" label="Paid Amount (Rs)" aria-label="Paid Amount (Rs)" ref={paidAmountRef} value={fPaidAmount} onChange={(e) => setFPaidAmount(e.target.value)}
                  onKeyDown={enterTo(paidGoldRef)} placeholder="0" />
              </div>
              <div className="gv-field gv-gc-paid-row">
                <label>Paid Gold (g)</label>
                <NumericInput kind="gold" label="Paid Gold (g)" aria-label="Paid Gold (g)" ref={paidGoldRef} value={fPaidGold} onChange={(e) => setFPaidGold(e.target.value)}
                  onKeyDown={enterTo(paidLabourRef)} placeholder="0.000" />
              </div>
              <div className="gv-field gv-gc-paid-row">
                <label>Paid Labour (Rs)</label>
                <NumericInput kind="amount" label="Paid Labour (Rs)" aria-label="Paid Labour (Rs)" ref={paidLabourRef} value={fPaidLabour} onChange={(e) => setFPaidLabour(e.target.value)}
                  onKeyDown={enterTo(descRef)} placeholder="0" />
              </div>
              <div className="gv-field" style={{ marginBottom: '0.5rem' }}>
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

      {/* ---------- cart-line delete guard (Gold Cast standard) ---------- */}
      {cartDelete && cart[cartDelete.index] && (() => {
        const l = cart[cartDelete.index];
        const prod = productById.get(l.productId);
        const p = cartPreviews[cartDelete.index];
        const lineText = <><strong>{prod?.name ?? l.productId}</strong> — Cast <strong>{fmtGold(l.castWeight)} g</strong>{p ? <>, Net <strong>{fmtGold4(p.net)} g</strong></> : null}</>;
        return (
          <ConfirmDialog
            title={cartDelete.puzzle ? 'Saved line — solve to delete' : 'Delete this receive line?'}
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
            { label: 'Today amount', value: `Rs ${fmtRs(sum(live.filter(isToday), (r) => r.paid_amount))}` },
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
          <ListEmpty>{showDeleted ? 'No deleted Jewellery Receive documents.' : 'No Jewellery Receive documents match this filter yet.'}</ListEmpty>
        )}
        {shownDocs !== null && shownDocs.length > 0 && (
          <>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem 0.75rem', alignItems: 'center' }}>
              <div style={{ flex: '1 1 16rem', minWidth: 0 }}>
                <RecordPagerBar pager={docsPager} noun="documents" />
              </div>
              <ListExportButtons
                title={showDeleted ? 'Deleted Jewellery Receive documents' : 'Existing Jewellery Receive documents'}
                pageKey="jewellery_receive"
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
                  { header: 'Gold paid (g)', value: (d) => d.paid_gold, kind: 'gold', total: true, width: 16 },
                ]}
              />
            </div>
            <div className="gv-table-wrap">
              <table className="gv-table" style={{ width: '100%' }}>
                <thead>
                  <tr><th>Document</th><th>Party</th><th>Status</th><th className="gv-num">Net (g)</th><th className="gv-num">Gold paid (g)</th><th>Action</th></tr>
                </thead>
                <tbody>
                  {docsPager.pageRows.map((d) => (
                    <Fragment key={d.id}>
                      <tr>
                        <td>
                          <strong>{d.company_doc_no ?? 'Draft'}</strong>
                          <br />
                          <span className="gv-muted">{[d.branch_serial_no, fmtDate(d.doc_date)].filter(Boolean).join(' · ')}</span>
                          {d.is_return && <><br /><span className="gv-muted">Return (JRR)</span></>}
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
                        <td className="gv-num">{fmtGold(d.paid_gold)}</td>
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
              {view.sale_return && <> · Sale return (record only)</>}
              {view.order_ref && <> · Order ref: {view.order_ref}</>}
              {view.gold_rate != null && <> · Gold rate: <strong style={{ color: 'var(--gv-ink)' }}>Rs {fmtRs(view.gold_rate)} /g</strong></>}
            </p>
            <div className="gv-table-wrap">
              <table className="gv-table">
                <thead>
                  <tr><th>Product</th><th className="gv-num">Cast (g)</th><th className="gv-num">Pieces</th><th className="gv-num">Mul</th><th className="gv-num">Div</th><th className="gv-num">Labour (Rs)</th><th className="gv-num">Net (g)</th></tr>
                </thead>
                <tbody>
                  {view.lines.map((l) => (
                    <tr key={l.id}>
                      <td>{l.product_name}{l.product_sku ? <span className="gv-muted"> — {l.product_sku}</span> : ''}{l.description ? <><br /><span className="gv-muted" style={{ fontSize: '0.85rem' }}>{l.description}</span></> : ''}</td>
                      <td className="gv-num">{fmtGold(l.cast_weight)}</td>
                      <td className="gv-num">{l.no_of_pieces}</td>
                      <td className="gv-num">{fmtGold4(l.mul_factor)}</td>
                      <td className="gv-num">{fmtGold4(l.div_factor)}</td>
                      <td className="gv-num">{fmtRs(l.labour_amount)}</td>
                      <td className="gv-num">{fmtGold4(l.net_weight)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td><strong>Totals</strong></td>
                    <td className="gv-num"><strong>{fmtGold(view.totals.cast_weight)}</strong></td>
                    <td></td><td></td><td></td><td></td>
                    <td className="gv-num"><strong>{fmtGold4(view.totals.net_weight)}</strong></td>
                  </tr>
                </tfoot>
              </table>
            </div>
            <p style={{ margin: '0.5rem 0 0' }}>
              Settlement paid — Gold: {fmtGold(view.paid_gold)} g · Labour: Rs {fmtRs(view.paid_labour)} · Amount: Rs {fmtRs(view.paid_amount)} (recorded; does not change the balance).
            </p>
            {view.status === 'posted' && view.posted_gold_delta !== null && (
              <p style={{ margin: '0.5rem 0 0' }}>
                Posted effect on the party&apos;s balance — Gold: {fmtGold(view.posted_gold_delta)} g · Cash: Rs {fmtRs(view.posted_amount_delta ?? '0')}.
              </p>
            )}
            {view.narration && <p style={{ margin: '0.5rem 0 0' }}>Notes: {view.narration}</p>}
                            </>
                          ) : (
                            <WaitState size="md" />
                          )}
          </DetailsDialog>
        )}

        {/* ---------- post confirmation ---------- */}
        {postConfirm && postConfirmEffect && (
          <ConfirmDialog title="Post this Jewellery Receive?" onCancel={() => setPostConfirm(null)}>
            <p style={{ margin: '0.25rem 0' }}>
              Party: <strong>{postConfirm.party_name}</strong> · Date: <strong>{fmtDate(postConfirm.doc_date)}</strong> ·{' '}
              Cast: <strong>{fmtGold(postConfirm.totals.cast_weight)} g</strong> · Net weight: <strong>{fmtGold4(postConfirm.totals.net_weight)} g</strong> ·{' '}
              Paid with it: <strong>{fmtGold(postConfirm.paid_gold)} g gold · Rs {fmtRs(postConfirm.paid_labour)} labour</strong>
              {Number(postConfirm.paid_amount) !== 0 && <> · Rs {fmtRs(postConfirm.paid_amount)} amount (recorded, counter only)</>}
            </p>
            <p className="gv-muted" style={{ margin: '0.25rem 0' }}>
              Balance effect: gold {postConfirmEffect.dGold >= 0 ? '+' : ''}{fmtGold(postConfirmEffect.dGold)} g · cash
              {postConfirmEffect.dAmount >= 0 ? ' +' : ' '}Rs {fmtRs(postConfirmEffect.dAmount)}. Posting cannot be undone — a mistake is corrected with the paired Return (JRR).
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
          <div style={{ border: '1px solid var(--gv-accent)', borderRadius: 'var(--gv-radius)', padding: '0.75rem 1rem', marginTop: '0.75rem' }}>
            <h4 style={{ margin: '0 0 0.25rem' }}>Create the Return for {returnFor.company_doc_no ?? 'this document'}?</h4>
            <p style={{ margin: '0.25rem 0' }}>
              The Return (JRR) <strong>fully reverses</strong> this Jewellery Receive — recorded effect
              {returnFor.posted_gold_delta !== null && <> (gold {fmtGold(returnFor.posted_gold_delta)} g · cash Rs {fmtRs(returnFor.posted_amount_delta ?? '0')})</>}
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
