'use client';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ContactInput } from '@/components/contact-input';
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

// Old Gold Purchase (spec section 9.1) + Return (section 5A) — OP / OPR.
// Compact fast-entry design (REQ-137): two tabs (Create New / Existing,
// RecordTabs, owner rule 10 Dec 2026; opens on Create); Create is two panels — left: Div 1 (seller,
// date, gold rate) and Div 2 (purchase lines worked as a single entry row +
// cart); right (sticky): the seller's live updated balances, settlement and
// Save Transaction (save AND post in one action). The branch comes from the
// signed-in account — there is no branch selector. The gold rate is prefilled
// from the per-branch gold rate register and never writes back to it on save.
// The shop buys old gold from a seller (an existing party, or a walk-in who
// becomes a party at create time — CNIC mandatory at or above the company's
// purchase threshold, enforced by the server exactly as before). Each line
// runs the desktop chain (posting/old-gold-purchase.formula.ts):
//   Net = Gross - deduction (by weight, or by % of gross);
//   Pure = Round(Net * Purity / 96, 4); Amount = Round(Pure * Rate, 2).
// The purchased gold enters branch stock under the single "Old Gold / Scrap"
// product at GROSS weight. Cash paid now settles part of the price; the
// unpaid remainder becomes a balance the SHOP owes the seller (party amount
// delta = Paid - Total payable; the seller's gold balance never moves).
// Posted documents are never edited; correction is the paired Return (OPR).

interface PartyOpt { id: string; name: string; mobile: string | null }
interface CounterRow { id: string; branch_id: string; name: string; open_session_id: string | null; opened_at: string | null; i_may_open?: boolean }

interface DocRow {
  id: string;
  branch_id: string;
  party_id: string;
  party_name: string;
  seller_name: string | null;
  seller_cnic: string | null;
  seller_phone: string | null;
  company_doc_no: string | null;
  branch_serial_no: string | null;
  doc_date: string;
  status: string;
  gold_rate: string | null;
  total_amount: string;
  paid_amount: string;
  is_return: boolean;
  original_document_id: string | null;
  line_count: string | number;
  total_pure_weight: string;
  total_gross_weight?: string;
  deleted_at?: string | null;
  delete_reason?: string | null;
}
interface LineRow {
  id: string;
  description: string | null;
  gross_weight: string;
  purity: string;
  deduction_mode: 'weight' | 'percent';
  deduction_value: string;
  net_weight: string;
  pure_weight: string;
  amount: string;
}
interface DocDetail extends DocRow {
  counter_session_id: string | null;
  narration: string | null;
  posted_amount_delta: string | null;
  lines: LineRow[];
  totals: { gross_weight: string; net_weight: string; pure_weight: string; amount: string };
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

interface EditLine {
  description: string;
  grossWeight: string;
  purity: string;
  deductionMode: 'weight' | 'percent';
  deductionValue: string;
  /** True when this line came from a saved Old Gold Purchase record (loaded
   *  via Edit). Deleting a saved line from the cart needs the maths puzzle;
   *  a line only added in this unsaved session needs a plain confirm
   *  (owner, 17 Dec 2026). Preserved through cart Edit + re-Add. */
  saved?: boolean;
}
const EMPTY_LINE: EditLine = { description: '', grossWeight: '', purity: '', deductionMode: 'weight', deductionValue: '' };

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

interface LinePreview { deduction: number; net: number; pure: number | null; amount: number | null }

export default function OldGoldPurchasePage() {
  const { markPickerInvalid, pickerError, pickerErrorKeys } = usePickerInvalid();
  const [me, setMe] = useState<MeInfo | null>(null);
  // Working branch from the ASSIGNED branches (not the home branch
  // alone): drives counter sessions, list query and save bodies.
  const { branchId, noBranch } = useAssignedBranch(me);
  const [cnicThreshold, setCnicThreshold] = useState<string | null>(null);
  const [parties, setParties] = useState<PartyOpt[]>([]);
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
  const [sellerMode, setSellerMode] = useState<'party' | 'walkin'>('party');
  const [fPartyId, setFPartyId] = useState('');
  // Visit Add Entry deep link: prefill party + adopt active visit.
  useEffect(() => { const pid = adoptVisitFromQuery(); if (pid) { setFPartyId(pid); setSellerMode('party'); } }, []);
  const [walkName, setWalkName] = useState('');
  const [walkPhone, setWalkPhone] = useState('');
  const [walkCnic, setWalkCnic] = useState('');
  // edit-only: the seller snapshot captured on the document
  const [snapName, setSnapName] = useState('');
  const [snapCnic, setSnapCnic] = useState('');
  const [snapPhone, setSnapPhone] = useState('');
  const [fDate, setFDate] = useState(today());
  const [fGoldRate, setFGoldRate] = useState('');
  const [entry, setEntry] = useState<EditLine>({ ...EMPTY_LINE });
  const [cart, setCart] = useState<EditLine[]>([]);
  const [fPaidAmount, setFPaidAmount] = useState('');
  const [fSessionId, setFSessionId] = useState('');
  const [fNarration, setFNarration] = useState('');
  // branch gold rate register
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

  const sellerRef = useRef<HTMLInputElement>(null);
  const walkNameRef = useRef<HTMLInputElement>(null);
  const walkPhoneRef = useRef<HTMLInputElement>(null);
  const walkCnicRef = useRef<HTMLInputElement>(null);
  const snapNameRef = useRef<HTMLInputElement>(null);
  const snapCnicRef = useRef<HTMLInputElement>(null);
  const snapPhoneRef = useRef<HTMLInputElement>(null);
  const dateRef = useRef<HTMLInputElement>(null);
  const rateRef = useRef<HTMLInputElement>(null);
  const descRef = useRef<HTMLInputElement>(null);
  const grossRef = useRef<HTMLInputElement>(null);
  const dedModeRef = useRef<HTMLButtonElement>(null);
  const dedValRef = useRef<HTMLInputElement>(null);
  const purityRef = useRef<HTMLInputElement>(null);
  const paidRef = useRef<HTMLInputElement>(null);
  const narrationRef = useRef<HTMLInputElement>(null);
  const saveRef = useRef<HTMLButtonElement>(null);

  const fail = useCallback((msg: string) => { setNotice(''); setError(msg); }, []);
  const notify = useCallback((msg: string) => { setError(''); setNotice(msg); }, []);

  const loadDocs = useCallback(async () => {
    if (!branchId) return;
    try {
      const params = new URLSearchParams({ branchId });
      if (statusFilter) params.set('status', statusFilter);
      setDocs(await api<DocRow[]>(`/old-gold-purchase?${params.toString()}`));
    } catch (err: any) { fail(err.message); }
  }, [statusFilter, branchId, fail]);

  const loadDeleted = useCallback(async () => {
    if (!branchId) return;
    try {
      setDeletedDocs(await api<DocRow[]>(`/old-gold-purchase?deleted=1&branchId=${encodeURIComponent(branchId)}`));
    } catch (err: any) { fail(err.message); }
  }, [branchId, fail]);

  useEffect(() => { loadDocs(); }, [loadDocs]);
  useEffect(() => { if (showDeleted) loadDeleted(); }, [showDeleted, loadDeleted]);

  useEffect(() => {
    (async () => {
      try { setMe(await api<MeInfo>('/auth/me')); } catch (err: any) { fail(err.message); }
      try {
        const profile = await api<{ company?: { cnic_threshold?: string } }>('/company/profile');
        if (profile.company?.cnic_threshold) setCnicThreshold(profile.company.cnic_threshold);
      } catch (err: any) { fail(err.message); }
      try { setParties(await api<PartyOpt[]>('/parties?picker=1&limit=200')); } catch (err: any) { (/Missing right/.test(err.message ?? '') ? undefined : fail(err.message)); }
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
  const selectedParty = fPartyId ? partyById.get(fPartyId) : undefined;
  const partyBalance = usePartyBalance(fPartyId);

  const openSessionsFor = useCallback((branchId: string) =>
    counters.filter((c) => c.branch_id === branchId && c.open_session_id), [counters]);
  const effectiveBranchId = editingId ? (editBranchId || branchId) : branchId;
  const effectiveSessions = effectiveBranchId ? openSessionsFor(effectiveBranchId) : [];

  // ---------- line previews (mirror the server chain) ----------
  const previewFor = useCallback((l: EditLine): LinePreview | null => {
    const gross = parseNum(l.grossWeight);
    const dedVal = parseNum(l.deductionValue);
    if (gross === null || Number.isNaN(gross)) return null;
    if (dedVal !== null && Number.isNaN(dedVal)) return null;
    const dv = dedVal ?? 0;
    const deduction = l.deductionMode === 'percent' ? (gross * dv) / 100 : dv;
    const net = roundHalfEven(gross - deduction, 4);
    const purity = parseNum(l.purity);
    const rate = parseNum(fGoldRate);
    let pure: number | null = null;
    let amount: number | null = null;
    if (purity !== null && !Number.isNaN(purity) && rate !== null && !Number.isNaN(rate)) {
      pure = roundHalfEven((net * purity) / 96, 4);
      amount = roundHalfEven(pure * rate, 2);
    }
    return { deduction, net, pure, amount };
  }, [fGoldRate]);

  const cartPreviews = useMemo(() => cart.map(previewFor), [cart, previewFor]);
  const entryPreview = useMemo(() => previewFor(entry), [entry, previewFor]);
  const totals = useMemo(() => {
    let gross = 0; let pure = 0; let amount = 0;
    cart.forEach((l, i) => {
      const g = parseNum(l.grossWeight);
      if (g !== null && !Number.isNaN(g)) gross += g;
      const p = cartPreviews[i];
      if (p?.pure != null) pure += p.pure;
      if (p?.amount != null) amount += p.amount;
    });
    return { gross, pure, amount };
  }, [cart, cartPreviews]);

  const paidNum = parseNum(fPaidAmount);

  // ---------- balances ----------
  const balanceView = useMemo(() => {
    if ((sellerMode !== 'party' && !editingId) || !selectedParty || !partyBalance) return null;
    const curGold = Number(partyBalance.gold_balance);
    const curAmount = Number(partyBalance.amount_balance);
    const paid = paidNum !== null && !Number.isNaN(paidNum) ? paidNum : 0;
    const entryAmount = entryPreview?.amount ?? 0;
    const updAmount = roundHalfEven(curAmount + paid - totals.amount - entryAmount, 2);
    return { curGold, curAmount, updGold: curGold, updAmount };
  }, [sellerMode, editingId, selectedParty, partyBalance, paidNum, totals, entryPreview]);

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
  function addToCart(): boolean {
    const gross = parseNum(entry.grossWeight);
    if (gross === null || Number.isNaN(gross)) { fail('Gross weight: enter the gross weight.'); grossRef.current?.focus(); return false; }
    if (gross <= 0) { fail('Gross weight must be greater than 0.'); grossRef.current?.focus(); return false; }
    const ded = parseNum(entry.deductionValue);
    if (ded !== null && Number.isNaN(ded)) { fail('Deduction value is not a number.'); dedValRef.current?.focus(); return false; }
    if (ded !== null && ded < 0) { fail('Deduction cannot be negative.'); dedValRef.current?.focus(); return false; }
    if (ded !== null && entry.deductionMode === 'percent' && ded > 100) { fail('A percentage deduction must be between 0 and 100.'); dedValRef.current?.focus(); return false; }
    if (ded !== null && entry.deductionMode === 'weight' && ded > gross) { fail('Deduction weight cannot be more than the gross weight.'); dedValRef.current?.focus(); return false; }
    const purity = parseNum(entry.purity);
    if (purity === null || Number.isNaN(purity)) { fail('Purity: enter the purity (out of 96).'); purityRef.current?.focus(); return false; }
    if (purity <= 0 || purity > 96) { fail('Purity must be greater than 0 and cannot be more than 96.'); purityRef.current?.focus(); return false; }
    fail('');
    setCart((cur) => [...cur, {
      description: entry.description,
      grossWeight: entry.grossWeight.trim(),
      purity: entry.purity.trim(),
      deductionMode: entry.deductionMode,
      deductionValue: entry.deductionValue.trim(),
      saved: entry.saved === true,
    }]);
    setEntry({ ...EMPTY_LINE });
    descRef.current?.focus();
    return true;
  }

  function editCartLine(i: number) {
    const l = cart[i];
    setCart((cur) => cur.filter((_, idx) => idx !== i));
    setEntry({ ...l });
    descRef.current?.focus();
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
    setSellerMode('party'); setFPartyId('');
    setWalkName(''); setWalkPhone(''); setWalkCnic('');
    setSnapName(''); setSnapCnic(''); setSnapPhone('');
    setFDate(today());
    setEntry({ ...EMPTY_LINE }); setCart([]);
    setFPaidAmount(''); setFNarration('');
    setRatePristine(true);
    void resolveRateForDate(today(), true);
    void resolveCurrentRate();
  }

  async function openEdit(doc: DocRow) {
    setDetailsId(null);
    fail(''); setNotice('');
    try {
      const d = await api<DocDetail>(`/old-gold-purchase/${doc.id}`);
      setEditingId(d.id); setEditBranchId(d.branch_id);
      setRatePristine(false);
      // The seller (party) of a draft is fixed — the snapshot name/CNIC/phone
      // captured on the document can still be corrected below. The party id is
      // held only so the balances div can show that seller's balances.
      setFPartyId(d.party_id);
      setSnapName(d.seller_name ?? ''); setSnapCnic(d.seller_cnic ?? ''); setSnapPhone(d.seller_phone ?? '');
      setFDate(String(d.doc_date).slice(0, 10));
      setFGoldRate(d.gold_rate != null ? String(d.gold_rate) : '');
      setFPaidAmount(String(d.paid_amount));
      setFSessionId(d.counter_session_id ?? ''); setFNarration(d.narration ?? '');
      setCart(d.lines.map((l) => ({
        description: l.description ?? '',
        grossWeight: String(l.gross_weight),
        purity: String(l.purity),
        deductionMode: l.deduction_mode,
        deductionValue: String(l.deduction_value),
        saved: true,
      })));
      setEntry({ ...EMPTY_LINE });
      setView(null); setPostConfirm(null); setReturnFor(null);
      setTab('create');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      setTimeout(() => snapNameRef.current?.focus(), 60);
    } catch (err: any) { fail(err.message); }
  }

  function validateForSave(focus = true): Record<string, unknown> | null {
    if (!effectiveBranchId) { fail(NO_BRANCH_MESSAGE); return null; }
    { const numErrs = numericFieldErrors(); if (numErrs.length) { fail(numErrs.join(' ')); return null; } }
    if (pickerErrorKeys([...(!editingId && sellerMode === 'party' ? ['form:seller'] : []), 'form:session'])) { fail('A search field has typed text that is not selected from the list. Select it from the list, or clear it, before saving.'); return null; }
    const bad = (msg: string, el?: HTMLElement | null) => {
      fail(msg);
      if (focus && el) el.focus();
      return null;
    };
    if (!editingId) {
      if (sellerMode === 'party' && !fPartyId) return bad('Seller: choose the seller, or switch to Walk-in.', sellerRef.current);
      if (sellerMode === 'walkin' && walkName.trim() === '') return bad('Walk-in name: enter the walk-in seller\u2019s name.', walkNameRef.current);
    }
    if (!fDate) return bad('Date: choose the document date.', dateRef.current);
    if (fDate > today()) return bad('The document date cannot be in the future.', dateRef.current);
    if (cart.length === 0) return bad('Add at least one purchase line to the cart.', descRef.current);
    const paid = parseNum(fPaidAmount);
    if (paid !== null && Number.isNaN(paid)) return bad('Paid Amount is not a number.', paidRef.current);
    if (paid !== null && paid < 0) return bad('Paid Amount cannot be negative.', paidRef.current);
    const headerRate = parseNum(fGoldRate);
    if (headerRate !== null && Number.isNaN(headerRate)) return bad('Gold rate is not a number.', rateRef.current);
    if (headerRate !== null && headerRate <= 0) return bad('Gold rate must be greater than 0.', rateRef.current);
    if (!editingId && (headerRate === null || headerRate === 0)) return bad('Gold rate: enter the rate (Rs/g) for the document — every line is priced at this one rate.', rateRef.current);
    const sellerCnic = !editingId && sellerMode === 'walkin' ? walkCnic : editingId ? snapCnic : '';
    const sellerPhone = !editingId && sellerMode === 'walkin' ? walkPhone : editingId ? snapPhone : '';
    if (sellerCnic.trim() !== '' && !/^\d{13}$/.test(sellerCnic.trim()) && !/^\d{5}-\d{7}-\d$/.test(sellerCnic.trim())) {
      return bad('The seller\u2019s CNIC must be 13 digits or in the form 35202-1234567-1.', editingId ? snapCnicRef.current : walkCnicRef.current);
    }
    if (sellerPhone.trim() !== '' && !/^\+?\d{10,15}$/.test(sellerPhone.replace(/[\s-]/g, ''))) {
      return bad('The seller\u2019s mobile must be 10 to 15 digits.', editingId ? snapPhoneRef.current : walkPhoneRef.current);
    }
    const outLines = cart.map((l) => {
      const ded = parseNum(l.deductionValue);
      const out: Record<string, unknown> = {
        grossWeight: l.grossWeight,
        purity: l.purity,
        deductionMode: l.deductionMode,
        deductionValue: String(ded ?? 0),
      };
      if (l.description.trim() !== '') out.description = l.description.trim();
      return out;
    });
    const body: Record<string, unknown> = {
      branchId: effectiveBranchId,
      docDate: fDate,
      goldRate: fGoldRate.trim() || undefined,
      paidAmount: String(paid ?? 0),
      counterSessionId: fSessionId || undefined,
      narration: fNarration.trim() || undefined,
      lines: outLines,
    };
    if (!editingId) {
      if (sellerMode === 'party') {
        body.partyId = fPartyId;
      } else {
        const walkIn: Record<string, unknown> = { name: walkName.trim() };
        if (walkPhone.trim() !== '') walkIn.phone = walkPhone.trim();
        if (walkCnic.trim() !== '') walkIn.cnic = walkCnic.trim();
        body.walkIn = walkIn;
      }
    } else {
      // Keep the draft's seller; only the captured snapshot can be corrected.
      body.sellerName = snapName.trim() || undefined;
      body.sellerCnic = snapCnic.trim() || undefined;
      body.sellerPhone = snapPhone.trim() || undefined;
    }
    return body;
  }

  async function saveTransaction() {
    const body = validateForSave();
    if (!body) return;
    setBusy(true); fail(''); setNotice('');
    let createdId: string | null = editingId;
    try {
      if (editingId) {
        await api(`/old-gold-purchase/${editingId}`, { method: 'PATCH', body: JSON.stringify(body) });
      } else {
        const created = await api<{ id: string }>('/old-gold-purchase', { method: 'POST', body: JSON.stringify(body) });
        createdId = created.id;
      }
    } catch (err: any) { fail(err.message); setBusy(false); return; }
    try {
      const r = await api<any>(`/old-gold-purchase/${createdId}/post`, { method: 'POST', body: '{}' });
      const companyNo = r.companyDocNo ?? r.company_doc_no ?? '';
      const serialNo = r.branchSerialNo ?? r.branch_serial_no ?? '';
      resetForm();
      setTab('create');
      notify(`Posted — Company document no. ${companyNo} · Branch serial ${serialNo}`);
      await reload();
      sellerRef.current?.focus();
    } catch (err: any) {
      // The document exists as a draft — never claim it posted.
      setTab('existing');
      fail(`${err.message} — the purchase was saved as a draft and not posted.`);
      await reload();
    } finally { setBusy(false); }
  }

  async function saveDraft() {
    const body = validateForSave();
    if (!body) return;
    setBusy(true); fail(''); setNotice('');
    try {
      if (editingId) {
        await api(`/old-gold-purchase/${editingId}`, { method: 'PATCH', body: JSON.stringify(body) });
        notify('Draft updated — its lines were recomputed by the server.');
      } else {
        await api('/old-gold-purchase', { method: 'POST', body: JSON.stringify(body) });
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

  // ---------- existing-tab actions ----------
  async function toggleDetails(doc: DocRow) {
    setDetailsId(doc.id);
    if (showDeleted) return;
    fail('');
    try {
      setView(await api<DocDetail>(`/old-gold-purchase/${doc.id}`));
      setPostConfirm(null); setReturnFor(null);
    } catch (err: any) { fail(err.message); }
  }

  async function openPostConfirm(doc: DocRow) {
    fail(''); setNotice('');
    try {
      setPostConfirm(await api<DocDetail>(`/old-gold-purchase/${doc.id}`));
      setReturnFor(null);
    } catch (err: any) { fail(err.message); }
  }

  async function openReturn(doc: DocRow) {
    fail(''); setNotice('');
    try {
      const d = await api<DocDetail>(`/old-gold-purchase/${doc.id}`);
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
      const r = await api<any>(`/old-gold-purchase/${postConfirm.id}/post`, { method: 'POST', body: '{}' });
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
      const r = await api<any>(`/old-gold-purchase/${returnFor.id}/return`, {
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
      await api(`/old-gold-purchase/${id}`, { method: 'DELETE', body: JSON.stringify({ reason: deleteReason.trim() }) });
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
      await api(`/old-gold-purchase/${id}/restore`, { method: 'POST', body: '{}' });
      setDetailsId(null);
      notify('Document restored.');
      await reload();
    } catch (err: any) { fail(err.message); } finally { setBusy(false); }
  }

  const sellerLabel = (d: DocRow) => d.seller_name ?? d.party_name;

  // The record's action set (Details excluded), rendered identically
  // in the table row and in the Details pop-up footer.
  function docActions(d: DocRow) {
    return (
      <>
        {!showDeleted && <PrintButton docType="old_gold_purchase" id={d.id} />}
        {!showDeleted && d.status === 'draft' && !d.is_return && (
          <>
            <ActionButton action="edit" onClick={() => openEdit(d)}>
              Edit
            </ActionButton>
            <ActionButton action="post" disabled={busy} onClick={() => void openPostConfirm(d)}>
              Post
            </ActionButton>
            <ActionButton action="delete" pageKey="old_gold_purchase" onClick={() => { setDeletingId(d.id); setDeleteReason(''); }}>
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
  // left-aligned under the tabs: F2 Save Record, F4 Party (the seller
  // field in whichever mode is showing), F8 Description (this form's
  // first line field — it has no Product picker), F9 Paid Amount,
  // Esc Clear line, Enter Next field (field chains).
  usePageShortcuts({
    onSave: tab === 'create' ? () => { void saveTransaction(); } : undefined,
    onF4: tab === 'create' ? () => {
      const el = editingId ? snapNameRef.current : sellerMode === 'party' ? sellerRef.current : walkNameRef.current;
      el?.focus(); el?.select();
    } : undefined,
    onF8: tab === 'create' ? () => { descRef.current?.focus(); descRef.current?.select(); } : undefined,
    onF9: tab === 'create' ? () => { paidRef.current?.focus(); paidRef.current?.select(); } : undefined,
    onEsc: tab === 'create' ? () => { setEntry({ ...EMPTY_LINE }); descRef.current?.focus(); } : undefined,
  });

  // Existing-tab keys (owner scheme): F2 New, F8 Search, Esc Clear search.
  // Inactive while the inline Return panel is open; modal pop-ups stand aside in the helper.
  useExistingShortcuts({
    active: tab === 'existing' && !noBranch && !returnFor,
    onNew: () => setTab('create'),
  });
  const cnicHint = cnicThreshold
    ? `CNIC is required when the purchase total reaches Rs ${fmtRs(cnicThreshold)}.`
    : 'CNIC is required for larger purchases (company threshold).';

  return (
    <div>
      <RecordTabs
        createLabel="Create New Old Gold Purchase"
        existingLabel={`Existing Old Gold Purchases${docs ? ` (${docs.length})` : ''}`}
        active={tab}
        onChange={setTab}
      />
      {tab === 'create' && !noBranch && (
        <ShortcutStrip bold separator=" || " keys={[
          { kbd: 'F2', label: 'Save Record' },
          { kbd: 'F4', label: 'Party' },
          { kbd: 'F8', label: 'Description' },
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
              {!editingId ? (
                <div className="gv-field" style={{ flex: '1 1 min(15rem, 100%)', minWidth: 'min(13rem, 100%)' }}>
                  <label>Seller</label>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem', marginBottom: '0.5rem' }}>
                    <button type="button" className={sellerMode === 'party' ? 'gv-btn' : 'gv-btn-secondary'} style={{ width: 'auto' }} onClick={() => setSellerMode('party')}>Existing party</button>
                    <button type="button" className={sellerMode === 'walkin' ? 'gv-btn' : 'gv-btn-secondary'} style={{ width: 'auto' }} onClick={() => setSellerMode('walkin')}>Walk-in</button>
                  </div>
                  {sellerMode === 'party' ? (
                    <>
                      <div ref={(el) => { sellerRef.current = el?.querySelector('input') ?? null; }} onKeyDown={enterTo(dateRef)}>
                        <SearchSelect
                          ariaLabel="Seller"
                          placeholder="Select party…"
                          emptyText="No party found"
                          value={fPartyId}
                          options={parties.map((p) => ({ id: p.id, label: p.mobile ? `${p.name} - ${p.mobile}` : p.name, searchText: `${p.name} ${p.mobile ?? ''}` }))}
                          onChange={(id) => setFPartyId(id)}
                          onInvalidChange={markPickerInvalid('form:seller')}
                        />
                      </div>
                    </>
                  ) : (
                    <input ref={walkNameRef} data-autofocus value={walkName} onChange={(e) => setWalkName(e.target.value)}
                      onKeyDown={enterTo(walkPhoneRef)} placeholder="Walk-in name" />
                  )}
                </div>
              ) : (
                <div className="gv-field" style={{ flex: '1 1 min(15rem, 100%)', minWidth: 'min(13rem, 100%)' }}>
                  <label>Seller name</label>
                  <input ref={snapNameRef} value={snapName} onChange={(e) => setSnapName(e.target.value)}
                    onKeyDown={enterTo(snapCnicRef)} />
                </div>
              )}
              <div className="gv-field" style={{ flex: '0 1 9.5rem', minWidth: 'min(8.5rem, 100%)' }}>
                <label>Date</label>
                <input ref={dateRef} type="date" value={fDate} onChange={(e) => onDateChange(e.target.value)}
                  onKeyDown={enterTo(rateRef)} />
              </div>
              <div className="gv-field" style={{ flex: '0 1 8rem', minWidth: 'min(7rem, 100%)' }}>
                <label>Rate (Rs/g)</label>
                <NumericInput kind="rate" label="Rate (Rs/g)" ref={rateRef} value={fGoldRate}
                  onChange={(e) => { setFGoldRate(e.target.value); setRatePristine(false); }}
                  onKeyDown={enterTo(descRef)} placeholder="0" />
                {!currentRate && !rateEntry ? (
                  <div className="gv-gc-since">No gold rate set for your branch yet.</div>
                ) : canSetRate && typedRateDiffers ? (
                  <div className="gv-gc-since">
                    <button type="button" className="gv-gc-textbtn" disabled={busy} onClick={() => void setAsBranchRate()}>Set as branch rate</button>
                  </div>
                ) : null}
              </div>
            </div>
            {!editingId && sellerMode === 'walkin' && (
              <div className="gv-gc-hrow" style={{ marginTop: '0.25rem' }}>
                <div className="gv-field" style={{ flex: '1 1 min(11rem, 100%)', minWidth: 'min(10rem, 100%)' }}>
                  <label>Phone</label>
                  <ContactInput kind="phone" label="Phone" ref={walkPhoneRef} value={walkPhone} onChange={(e) => setWalkPhone(e.target.value)}
                    onKeyDown={enterTo(walkCnicRef)} />
                </div>
                <div className="gv-field" style={{ flex: '1 1 min(13rem, 100%)', minWidth: 'min(11rem, 100%)' }}>
                  <label>CNIC</label>
                  <ContactInput kind="cnic" label="CNIC" ref={walkCnicRef} value={walkCnic} onChange={(e) => setWalkCnic(e.target.value)}
                    onKeyDown={enterTo(dateRef)} />
                  <span className="gv-muted" style={{ fontSize: '0.85rem' }}>{cnicHint}</span>
                </div>
              </div>
            )}
            {editingId && (
              <div className="gv-gc-hrow" style={{ marginTop: '0.25rem' }}>
                <div className="gv-field" style={{ flex: '1 1 min(13rem, 100%)', minWidth: 'min(11rem, 100%)' }}>
                  <label>CNIC</label>
                  <ContactInput kind="cnic" label="CNIC" ref={snapCnicRef} value={snapCnic} onChange={(e) => setSnapCnic(e.target.value)}
                    onKeyDown={enterTo(snapPhoneRef)} />
                  <span className="gv-muted" style={{ fontSize: '0.85rem' }}>{cnicHint}</span>
                </div>
                <div className="gv-field" style={{ flex: '1 1 min(11rem, 100%)', minWidth: 'min(10rem, 100%)' }}>
                  <label>Phone</label>
                  <ContactInput kind="phone" label="Phone" ref={snapPhoneRef} value={snapPhone} onChange={(e) => setSnapPhone(e.target.value)}
                    onKeyDown={enterTo(dateRef)} />
                </div>
              </div>
            )}
            </div>
            <div className="gv-gc-card">

            {/* ---------- line entry row: one row, Description first ---------- */}
            <div className="gv-gc-entry-scroll" style={{ overflowX: 'auto' }}>
            <div className="gv-gc-entry2"
              onKeyDown={(e) => {
                if (e.key === 'Escape') { e.preventDefault(); setEntry({ ...EMPTY_LINE }); descRef.current?.focus(); }
              }}>
              <div className="gv-field gv-gc-f-prod" style={{ flex: '1 1 8rem', minWidth: 'min(8rem, 100%)' }}>
                <label>Description</label>
                <input ref={descRef} value={entry.description}
                  onChange={(e) => setEntry((cur) => ({ ...cur, description: e.target.value }))}
                  onKeyDown={enterTo(grossRef)} placeholder="e.g. Bangle, worn" />
              </div>
              <div className="gv-field gv-gc-f-narrow">
                <label>Gross (g)</label>
                <NumericInput kind="weight" label="Gross (g)" ref={grossRef} data-hotkey="search" value={entry.grossWeight}
                  onChange={(e) => setEntry((cur) => ({ ...cur, grossWeight: e.target.value }))}
                  onKeyDown={enterTo(dedModeRef)} placeholder="0.000" />
              </div>
              <div className="gv-field gv-gc-f-narrow">
                <label>Ded. mode</label>
                <div style={{ display: 'inline-flex', gap: '0.25rem', background: 'var(--gv-surface-2)', border: '1px solid var(--gv-line)', borderRadius: '999px', padding: '0.2rem' }}>
                  <button ref={dedModeRef} type="button" aria-pressed={entry.deductionMode === 'percent'}
                    onClick={() => setEntry((cur) => ({ ...cur, deductionMode: 'percent' }))}
                    onKeyDown={enterTo(dedValRef)}
                    style={{ padding: '0.35rem 0.8rem', border: 0, borderRadius: '999px', background: entry.deductionMode === 'percent' ? 'var(--gv-accent)' : 'transparent', color: entry.deductionMode === 'percent' ? 'var(--gv-accent-ink)' : 'var(--gv-muted)', font: 'inherit', fontWeight: 600, cursor: 'pointer' }}>%</button>
                  <button type="button" aria-pressed={entry.deductionMode === 'weight'}
                    onClick={() => setEntry((cur) => ({ ...cur, deductionMode: 'weight' }))}
                    onKeyDown={enterTo(dedValRef)}
                    style={{ padding: '0.35rem 0.8rem', border: 0, borderRadius: '999px', background: entry.deductionMode === 'weight' ? 'var(--gv-accent)' : 'transparent', color: entry.deductionMode === 'weight' ? 'var(--gv-accent-ink)' : 'var(--gv-muted)', font: 'inherit', fontWeight: 600, cursor: 'pointer' }}>g</button>
                </div>
              </div>
              <div className="gv-field gv-gc-f-narrow">
                <label>{entry.deductionMode === 'percent' ? 'Deduction (%)' : 'Deduction (g)'}</label>
                <NumericInput kind={entry.deductionMode === 'percent' ? 'percent' : 'weight'} label="Deduction" ref={dedValRef} value={entry.deductionValue}
                  onChange={(e) => setEntry((cur) => ({ ...cur, deductionValue: e.target.value }))}
                  onKeyDown={enterTo(purityRef)} placeholder="0" />
              </div>
              <div className="gv-field gv-gc-f-narrow">
                <label>Purity (of 96)</label>
                <NumericInput kind="purity96" label="Purity (of 96)" ref={purityRef} value={entry.purity}
                  onChange={(e) => setEntry((cur) => ({ ...cur, purity: e.target.value }))}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addToCart(); } }}
                  placeholder="e.g. 88 for 22k" />
              </div>
              <div className="gv-field gv-gc-f-narrow">
                <label>Pure (g)</label>
                <div className="gv-gc-netfield" aria-label="Pure (g)">{entryPreview?.pure != null ? fmtGold4(entryPreview.pure) : '—'}</div>
              </div>
              <div className="gv-field gv-gc-f-narrow">
                <label>Amount (Rs)</label>
                <div className="gv-gc-netfield" aria-label="Amount">{entryPreview?.amount != null ? fmtRs(entryPreview.amount) : '—'}</div>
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
                    <tr><th>Description</th><th className="gv-num">Gross (g)</th><th className="gv-num">Deduction</th><th className="gv-num">Purity</th><th className="gv-num">Net (g)</th><th className="gv-num">Pure (g)</th><th className="gv-num">Amount (Rs)</th><th></th></tr>
                    <tr className="gv-gc-cart-totals">
                      <th></th>
                      <th className="gv-num" aria-label={`Total Gross Wt ${fmtGold(totals.gross)} g`}>{fmtGold(totals.gross)} g</th>
                      <th></th>
                      <th></th>
                      <th></th>
                      <th className="gv-num" aria-label={`Total Pure Wt ${fmtGold4(totals.pure)} g`}>{fmtGold4(totals.pure)} g</th>
                      <th className="gv-num" aria-label={`Total Amount Rs ${fmtRs(totals.amount)}`}>Rs {fmtRs(totals.amount)}</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {cart.map((l, i) => {
                      const p = cartPreviews[i];
                      return (
                        <tr key={i}>
                          <td>{l.description.trim() !== '' ? l.description : <span className="gv-muted">—</span>}</td>
                          <td className="gv-num">{fmtGold(l.grossWeight)}</td>
                          <td className="gv-num">{l.deductionMode === 'percent' ? `${l.deductionValue || '0'} %` : `${fmtGold(l.deductionValue || '0')} g`}</td>
                          <td className="gv-num">{l.purity}</td>
                          <td className="gv-num">{p ? fmtGold4(p.net) : '—'}</td>
                          <td className="gv-num">{p?.pure != null ? fmtGold4(p.pure) : '—'}</td>
                          <td className="gv-num">{p?.amount != null ? fmtRs(p.amount) : '—'}</td>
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
                <span>Total gross: {fmtGold(totals.gross)} g</span>
                <span>Total pure: {fmtGold4(totals.pure)} g</span>
                <span>Total: Rs {fmtRs(totals.amount)}</span>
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
                <label>Payable (Rs)</label>
                <div className="gv-gc-netfield" aria-label="Payable (Rs)">{fmtRs(totals.amount)}</div>
              </div>
              <div className="gv-field gv-gc-paid-row" style={{ marginBottom: '0.5rem', gridColumn: '1 / -1' }}>
                <label>Paid Amount (Rs)</label>
                <NumericInput kind="amount" label="Paid Amount (Rs)" aria-label="Paid Amount (Rs)" ref={paidRef} data-hotkey="received" value={fPaidAmount} onChange={(e) => setFPaidAmount(e.target.value)}
                  onKeyDown={enterTo(narrationRef)} placeholder="0" />
              </div>
              <div className="gv-field" style={{ marginBottom: '0.5rem' }}>
                <label>Notes</label>
                <input ref={narrationRef} value={fNarration} onChange={(e) => setFNarration(e.target.value)}
                  onKeyDown={enterTo(saveRef)} placeholder="Optional note on this document" />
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
        const p = cartPreviews[cartDelete.index];
        const lineText = <><strong>{l.description.trim() !== '' ? l.description : 'Old gold line'}</strong> — Gross <strong>{fmtGold(l.grossWeight)} g</strong>{p?.pure != null ? <>, Pure <strong>{fmtGold4(p.pure)} g</strong></> : null}{p?.amount != null ? <>, Amount <strong>Rs {fmtRs(p.amount)}</strong></> : null}</>;
        return (
          <ConfirmDialog
            title={cartDelete.puzzle ? 'Saved line — solve to delete' : 'Delete this purchase line?'}
            onCancel={() => { setCartDelete(null); setPuzzleAnswer(''); setPuzzleError(''); }}
          >
            {cartDelete.puzzle ? (
              <>
                <p style={{ margin: '0 0 0.7rem' }}>This line is from the saved record: {lineText}. Solve the maths puzzle to delete it from the cart.</p>
                <div className="gv-field" style={{ marginBottom: '0.5rem' }}>
                  <label htmlFor="gv-ogp-puzzle">What is {cartDelete.puzzle.a} {cartDelete.puzzle.op} {cartDelete.puzzle.b}?</label>
                  <input
                    id="gv-ogp-puzzle"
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
            { label: 'Today purchases', value: live.filter(isToday).length },
            { label: 'Today gold', value: `${fmtGold(sum(live.filter(isToday), (r) => r.total_pure_weight))} g` },
            { label: 'Today amount', value: `Rs ${fmtRs(sum(live.filter(isToday), (r) => r.total_amount))}` },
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
          <ListEmpty>{showDeleted ? 'No deleted Old Gold Purchase documents.' : 'No Old Gold Purchase documents match this filter yet.'}</ListEmpty>
        )}
        {shownDocs !== null && shownDocs.length > 0 && (
          <>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem 0.75rem', alignItems: 'center' }}>
              <div style={{ flex: '1 1 16rem', minWidth: 0 }}>
                <RecordPagerBar pager={docsPager} noun="documents" />
              </div>
              <ListExportButtons
                title={showDeleted ? 'Deleted Old Gold Purchase documents' : 'Existing Old Gold Purchase documents'}
                pageKey="old_gold_purchase"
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
                  { header: 'Seller', value: (d) => sellerLabel(d), width: 26 },
                  { header: 'Seller detail', value: (d) => d.seller_name ? `Walk-in${d.seller_cnic ? ` · ${d.seller_cnic}` : ''}` : null, width: 24 },
                  { header: 'Status', value: (d) => showDeleted ? 'Deleted' : d.is_return ? 'Return' : d.status === 'posted' ? 'Posted' : 'Draft', width: 13 },
                  { header: 'Total (Rs)', value: (d) => d.total_amount, kind: 'money', total: true, width: 16 },
                  { header: 'Paid (Rs)', value: (d) => d.paid_amount, kind: 'money', total: true, width: 16 },
                ]}
              />
            </div>
            <div className="gv-table-wrap">
              <table className="gv-table" style={{ width: '100%' }}>
                <thead>
                  <tr><th>Document</th><th>Seller</th><th>Status</th><th className="gv-num">Total (Rs)</th><th className="gv-num">Paid (Rs)</th><th>Action</th></tr>
                </thead>
                <tbody>
                  {docsPager.pageRows.map((d) => (
                    <Fragment key={d.id}>
                      <tr>
                        <td>
                          <strong>{d.company_doc_no ?? 'Draft'}</strong>
                          <br />
                          <span className="gv-muted">{[d.branch_serial_no, fmtDate(d.doc_date)].filter(Boolean).join(' · ')}</span>
                          {d.is_return && <><br /><span className="gv-muted">Return (OPR)</span></>}
                        </td>
                        <td><strong>{sellerLabel(d)}</strong>{d.seller_name ? <><br /><span className="gv-muted">Walk-in{d.seller_cnic ? ` · ${d.seller_cnic}` : ''}</span></> : null}</td>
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
                        <td className="gv-num">{fmtRs(d.paid_amount)}</td>
                        <td>
                          {deletingId === d.id ? (
                            <InlineDeleteConfirm
                              impact={`Delete this draft — ${d.line_count} line(s), total Rs ${fmtRs(d.total_amount)}. Nothing has posted, so no balances change.`}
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
                              <span><span className="gv-muted">Seller: </span>{sellerLabel(detailsDoc)}</span>
                              <span><span className="gv-muted">Date: </span>{fmtDate(detailsDoc.doc_date)}</span>
                              <span><span className="gv-muted">Lines: </span>{detailsDoc.line_count}</span>
                              {detailsDoc.delete_reason && <span><span className="gv-muted">Delete reason: </span>{detailsDoc.delete_reason}</span>}
                            </div>
                          ) : view && view.id === detailsDoc.id ? (
                            <>
<p className="gv-muted" style={{ margin: '0.35rem 0' }}>
              Seller: <strong style={{ color: 'var(--gv-ink)' }}>{sellerLabel(view)}</strong>
              {view.seller_cnic && <> · CNIC {view.seller_cnic}</>}
              {view.seller_phone && <> · {view.seller_phone}</>} ·{' '}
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
                  <tr><th>Description</th><th className="gv-num">Gross (g)</th><th>Deduction</th><th className="gv-num">Net (g)</th><th className="gv-num">Purity /96</th><th className="gv-num">Pure (g)</th><th className="gv-num">Amount (Rs)</th></tr>
                </thead>
                <tbody>
                  {view.lines.map((l) => (
                    <tr key={l.id}>
                      <td>{l.description ?? <span className="gv-muted">—</span>}</td>
                      <td className="gv-num">{fmtGold(l.gross_weight)}</td>
                      <td>{l.deduction_mode === 'percent' ? `${fmtGold4(l.deduction_value)}% of gross` : `${fmtGold(l.deduction_value)} g`}</td>
                      <td className="gv-num">{fmtGold4(l.net_weight)}</td>
                      <td className="gv-num">{fmtGold4(l.purity)}</td>
                      <td className="gv-num">{fmtGold4(l.pure_weight)}</td>
                      <td className="gv-num">{fmtRs(l.amount)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td><strong>Totals</strong></td>
                    <td className="gv-num"><strong>{fmtGold(view.totals.gross_weight)}</strong></td>
                    <td></td>
                    <td className="gv-num"><strong>{fmtGold4(view.totals.net_weight)}</strong></td>
                    <td></td>
                    <td className="gv-num"><strong>{fmtGold4(view.totals.pure_weight)}</strong></td>
                    <td className="gv-num"><strong>{fmtRs(view.totals.amount)}</strong></td>
                  </tr>
                </tfoot>
              </table>
              </div>
            </div>
            <p style={{ margin: '0.5rem 0 0' }}>
              Paid to the seller: Rs {fmtRs(view.paid_amount)} ·{' '}
              {Number(view.total_amount) - Number(view.paid_amount) > 0
                ? <>Balance owed to the seller: <strong>Rs {fmtRs(Number(view.total_amount) - Number(view.paid_amount))}</strong>.</>
                : 'No balance remains on this purchase.'}
            </p>
            {view.status === 'posted' && view.posted_amount_delta !== null && (
              <p style={{ margin: '0.5rem 0 0' }}>
                Posted effect on the seller&apos;s cash balance: Rs {fmtRs(view.posted_amount_delta)}.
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
        {postConfirm && (
          <ConfirmDialog title="Post this Old Gold Purchase?" onCancel={() => setPostConfirm(null)}>
            <p style={{ margin: '0.25rem 0' }}>
              Seller: <strong>{sellerLabel(postConfirm)}</strong> · Date: <strong>{fmtDate(postConfirm.doc_date)}</strong> ·{' '}
              Gross: <strong>{fmtGold(postConfirm.totals.gross_weight)} g</strong> · Pure: <strong>{fmtGold4(postConfirm.totals.pure_weight)} g</strong> ·{' '}
              Price: <strong>Rs {fmtRs(postConfirm.totals.amount)}</strong> · Paid Amount: <strong>Rs {fmtRs(postConfirm.paid_amount)}</strong>
              {Number(postConfirm.totals.amount) - Number(postConfirm.paid_amount) > 0 && (
                <> · Balance the shop will owe the seller: <strong>Rs {fmtRs(Number(postConfirm.totals.amount) - Number(postConfirm.paid_amount))}</strong></>
              )}
            </p>
            <p className="gv-muted" style={{ margin: '0.25rem 0' }}>
              Posting cannot be undone — a mistake is corrected with the paired Return (OPR).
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
            impact={`Restore the deleted draft for ${sellerLabel(restoring)} dated ${fmtDate(restoring.doc_date)} — pure ${fmtGold(restoring.total_pure_weight)} g, price Rs ${fmtRs(restoring.total_amount)}. It returns to the Existing list as a draft; no balances change.`}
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
              The Return (OPR) <strong>fully reverses</strong> this purchase — recorded effect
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
