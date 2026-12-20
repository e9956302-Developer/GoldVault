'use client';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { NO_BRANCH_MESSAGE, preferredBranchId, type MeBranchInfo } from '@/lib/assigned-branch';
import { useBranchGoldRatePrefill } from '@/lib/branch-gold-rate';
import { useRecordPager, RecordPagerBar } from '@/components/record-pager';
import { ListExportButtons } from '@/components/list-export-buttons';
import { usePageShortcuts } from '@/components/use-page-shortcuts';
import { ShortcutStrip, type StripKey } from '@/components/shortcut-strip';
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
import { numericFieldErrors } from '@/lib/numeric';
import { VaultWheel, WaitState } from '@/components/vault-wheel';
import { usePartyBalance } from '@/components/use-party-balance';

// Melting & Refining (spec section 9.6) + Return (section 5A) — ML / MLR.
// The workshop pattern applied to a refiner party: issuing a job takes the
// material out of branch stock and puts its PURE content on the refiner's
// gold balance. Receipts come back over time and POST IMMEDIATELY as their
// own ML documents — there is no receipt draft. Loss = issued pure -
// returned pure - charges taken in gold. Closing a job with a loss above
// zero needs an authorised decision (waive / leave_owed / charge_cash) —
// never automatic. A job with receipts can no longer be Returned (MLR):
// the receipts already posted movements a Return cannot invert exactly,
// so it is closed with a loss decision instead.
// Pure content preview mirrors posting/melting.formula.ts:
//   Pure = Round(Gross * Purity / 96, 4)   (half-even, server decides).

interface Branch { id: string; name: string; code: string; is_opened: boolean }
interface PartyOpt { id: string; name: string; mobile: string | null }
interface ProductOpt { id: string; name: string; sku: string | null }

interface JobRow {
  id: string;
  branch_id: string;
  party_id: string;
  refiner_name: string;
  return_product_id: string | null;
  company_doc_no: string | null; branch_serial_no: string | null;
  doc_date: string;
  expected_return_date: string | null;
  charge_basis: string | null;
  narration: string | null;
  total_gross_weight: string;
  total_issued_pure: string;
  status: string;
  is_return: boolean;
  original_document_id: string | null;
  close_decision: string | null;
  close_gold_rate: string | null;
  close_loss: string | null;
  returned_pure: string;
  charges_gold_total: string;
  current_loss: string;
  deleted_at?: string | null; delete_reason?: string | null;
}
interface IssueLineRow {
  id: string; product_id: string; product_name: string; product_sku: string | null;
  qty: string; gross_weight: string; purity: string; pure_weight: string;
}
interface ReceiptRow {
  id: string; product_id: string; product_name: string;
  company_doc_no: string | null; branch_serial_no: string | null;
  receipt_date: string; pure_weight: string;
  charges_gold: string; charges_cash: string; narration: string | null;
}
interface JobDetail extends JobRow {
  return_product_name: string | null;
  lines: IssueLineRow[];
  receipts: ReceiptRow[];
  receipt_totals: { returned_pure: string; charges_gold: string; charges_cash: string };
}

interface EditLine {
  key: number; productId: string; qty: string; grossWeight: string; purity: string;
  /** True when this line came from a saved melting record (loaded via
   *  Edit). Deleting a saved line needs the maths puzzle; a line only
   *  added in this unsaved session needs a plain confirm (Gold Cast
   *  standard, owner 17 Dec 2026). */
  saved?: boolean;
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
  const fl = Math.floor(x);
  const diff = x - fl;
  const r = diff > 0.5 ? fl + 1 : diff < 0.5 ? fl : (fl % 2 === 0 ? fl : fl + 1);
  return r / f;
}
/** Pure content of one issue line — preview of the server formula. */
function purePreview(gross: string, purity: string): number | null {
  const g = parseNum(gross); const p = parseNum(purity);
  if (g === null || p === null || Number.isNaN(g) || Number.isNaN(p)) return null;
  return roundHalfEven((g * p) / 96, 4);
}

interface MathsPuzzle { a: number; b: number; op: '+' | '−' | '×'; answer: number }
/** Random maths puzzle guarding deletion of a saved line (Gold Cast). */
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
function balanceColor(v: number): string {
  if (v > 0) return 'var(--gv-danger)';
  if (v < 0) return 'var(--gv-ok)';
  return 'var(--gv-ink)';
}

const STATUS_LABEL: Record<string, string> = {
  draft: 'Draft', open: 'Open (issued)', partially_received: 'Partially received', closed: 'Closed',
};
const DECISION_LABEL: Record<string, string> = {
  waive: 'Waived', leave_owed: 'Left owed', charge_cash: 'Charged in cash', returned: 'Returned (MLR)',
};

let lineKey = 0;
const newLine = (): EditLine => ({ key: ++lineKey, productId: '', qty: '', grossWeight: '', purity: '' });

export default function MeltingPage() {
  const { markPickerInvalid, pickerError, pickerErrorKeys } = usePickerInvalid();
  const [branches, setBranches] = useState<Branch[]>([]);
  const [parties, setParties] = useState<PartyOpt[]>([]);
  const [products, setProducts] = useState<ProductOpt[]>([]);
  const [jobs, setJobs] = useState<JobRow[] | null>(null);
  const [deletedJobs, setDeletedJobs] = useState<JobRow[] | null>(null);
  const [branchFilter, setBranchFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [showDeleted, setShowDeleted] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  // form state
  const [tab, setTab] = useState<RecordTabKey>('create');
  const [panelOpen, setPanelOpen] = useState(true);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editBranchId, setEditBranchId] = useState('');
  const [fBranchId, setFBranchId] = useState('');
  const [fPartyId, setFPartyId] = useState('');
  const [fReturnProductId, setFReturnProductId] = useState('');
  const [fDate, setFDate] = useState(today());
  const [fExpectedDate, setFExpectedDate] = useState('');
  const [fChargeBasis, setFChargeBasis] = useState('');
  const [fNarration, setFNarration] = useState('');
  const [lines, setLines] = useState<EditLine[]>([newLine()]);

  // view / action state
  const [view, setView] = useState<JobDetail | null>(null);
  const [detailsId, setDetailsId] = useState<string | null>(null);
  const [issueConfirm, setIssueConfirm] = useState<JobRow | null>(null);
  const [returnFor, setReturnFor] = useState<JobRow | null>(null);
  const [returnDate, setReturnDate] = useState(today());
  const [returnNarration, setReturnNarration] = useState('');
  const [deletingId, setDeletingId] = useState<string | null>(null);
  // Line delete guard (Gold Cast standard): unsaved line -> confirm
  // prompt; saved-record line -> random maths puzzle, correct answer only.
  const [lineDelete, setLineDelete] = useState<{ index: number; puzzle: MathsPuzzle | null } | null>(null);
  const [puzzleAnswer, setPuzzleAnswer] = useState('');
  const [puzzleError, setPuzzleError] = useState('');
  const [deleteReason, setDeleteReason] = useState('');
  const [restoreConfirm, setRestoreConfirm] = useState<JobRow | null>(null);

  // receipt entry state (inside the view panel)
  const [rDate, setRDate] = useState(today());
  const [rProductId, setRProductId] = useState('');
  const [rPureWeight, setRPureWeight] = useState('');
  const [rChargesGold, setRChargesGold] = useState('');
  const [rChargesCash, setRChargesCash] = useState('');
  const [rNarration, setRNarration] = useState('');

  // close state (inside the view panel)
  const [closeOpen, setCloseOpen] = useState(false);
  const [closeDecision, setCloseDecision] = useState<'waive' | 'leave_owed' | 'charge_cash'>('waive');
  const [closeGoldRate, setCloseGoldRate] = useState('');
  // Latest branch gold rate prefilled when the close panel opens, editable.
  const closeRatePrefill = useBranchGoldRatePrefill({
    branchId: view?.branch_id ?? fBranchId,
    enabled: closeOpen,
    value: closeGoldRate,
    setValue: setCloseGoldRate,
  });

  const fail = useCallback((msg: string) => { setNotice(''); setError(msg); }, []);
  const notify = useCallback((msg: string) => { setError(''); setNotice(msg); }, []);

  const loadJobs = useCallback(async () => {
    try {
      const params = new URLSearchParams();
      if (branchFilter) params.set('branchId', branchFilter);
      if (statusFilter) params.set('status', statusFilter);
      const qs = params.toString();
      setJobs(await api<JobRow[]>(`/melting${qs ? `?${qs}` : ''}`));
    } catch (err: any) { fail(err.message); }
  }, [branchFilter, statusFilter, fail]);
  const loadDeleted = useCallback(async () => {
    try { setDeletedJobs(await api<JobRow[]>('/melting?deleted=1')); } catch (err: any) { fail(err.message); }
  }, [fail]);

  useEffect(() => { loadJobs(); }, [loadJobs]);
  useEffect(() => { if (showDeleted) loadDeleted(); }, [showDeleted, loadDeleted]);

  useEffect(() => {
    (async () => {
      try {
        const profile = await api<{ branches: Branch[] }>('/company/profile');
        setBranches(profile.branches);
        // Default to the resolved/primary ASSIGNED branch, not simply
        // the first company branch (Manager assigned elsewhere).
        const me = await api<MeBranchInfo>('/auth/me').catch(() => null);
        const preferred = preferredBranchId(me, profile.branches);
        if (preferred) { setFBranchId((cur) => cur || preferred); setBranchFilter((cur) => cur || preferred); }
      } catch (err: any) { fail(err.message); }
      try { setParties(await api<PartyOpt[]>('/parties?picker=1&limit=200')); } catch (err: any) { (/Missing right/.test(err.message ?? '') ? undefined : fail(err.message)); }
      try { setProducts(await api<ProductOpt[]>('/products?picker=1&limit=200')); } catch (err: any) { (/Missing right/.test(err.message ?? '') ? undefined : fail(err.message)); }
    })();
  }, [fail]);

  const reload = useCallback(async () => {
    await loadJobs();
    if (showDeleted) await loadDeleted();
    try { setParties(await api<PartyOpt[]>('/parties?picker=1&limit=200')); } catch { /* keep stale picker */ }
  }, [loadJobs, loadDeleted, showDeleted]);

  const refreshView = useCallback(async (id: string) => {
    try { setView(await api<JobDetail>(`/melting/${id}`)); } catch (err: any) { fail(err.message); }
  }, [fail]);

  const jobText = useCallback((j: JobRow) => [
    j.company_doc_no ?? '', j.branch_serial_no ?? '', fmtDate(j.doc_date), j.refiner_name,
    j.total_issued_pure, j.returned_pure, j.current_loss, STATUS_LABEL[j.status] ?? j.status,
    j.close_decision ? (DECISION_LABEL[j.close_decision] ?? j.close_decision) : '',
    j.is_return ? 'Return' : '', j.narration ?? '', j.delete_reason ?? '',
  ].join(' '), []);
  const shownJobs = showDeleted ? deletedJobs : jobs;
  const jobsPager = useRecordPager(shownJobs ?? [], jobText);

  const linePreviews = useMemo(() => lines.map((l) => purePreview(l.grossWeight, l.purity)), [lines]);
  const formTotals = useMemo(() => ({
    gross: lines.reduce((s, l) => s + (parseNum(l.grossWeight) ?? 0), 0),
    pure: linePreviews.reduce((s: number, p) => s + (p ?? 0), 0),
  }), [lines, linePreviews]);

  // Refiner balance panel (Gold Cast standard): always visible, zeros
  // before a refiner is chosen. Expected gold adds this job's issued
  // pure content (it posts to the refiner's gold balance on issue);
  // the amount balance does not move at issue.
  const partyBalance = usePartyBalance(fPartyId);
  const balanceView = useMemo(() => {
    if (!fPartyId || !partyBalance) return null;
    const curGold = Number(partyBalance.gold_balance);
    const curAmount = Number(partyBalance.amount_balance);
    return {
      curGold, curAmount,
      updGold: roundHalfEven(curGold + formTotals.pure, 3),
      updAmount: curAmount,
    };
  }, [fPartyId, partyBalance, formTotals]);

  function resetForm() {
    setEditingId(null); setEditBranchId('');
    setFPartyId(''); setFReturnProductId('');
    setFDate(today()); setFExpectedDate(''); setFChargeBasis(''); setFNarration('');
    setLines([newLine()]);
  }
  function openCreate() {
    resetForm(); setPanelOpen(true); setTab('create');
    setView(null); setIssueConfirm(null); setReturnFor(null);
  }
  async function openEdit(job: JobRow) {
    setDetailsId(null);
    fail(''); setNotice('');
    try {
      const d = await api<JobDetail>(`/melting/${job.id}`);
      setEditingId(d.id); setEditBranchId(d.branch_id);
      setFPartyId(d.party_id); setFReturnProductId(d.return_product_id ?? '');
      setFDate(String(d.doc_date).slice(0, 10));
      setFExpectedDate(d.expected_return_date ? String(d.expected_return_date).slice(0, 10) : '');
      setFChargeBasis(d.charge_basis ?? ''); setFNarration(d.narration ?? '');
      setLines(d.lines.map((l) => ({ key: ++lineKey, productId: l.product_id, qty: String(l.qty), grossWeight: String(l.gross_weight), purity: String(l.purity), saved: true })));
      setPanelOpen(true); setView(null); setIssueConfirm(null); setReturnFor(null);
      setTab('create');
    } catch (err: any) { fail(err.message); }
  }
  async function toggleDetails(job: JobRow) {
    setDetailsId(job.id);
    if (showDeleted) return;
    fail('');
    try {
      const d = await api<JobDetail>(`/melting/${job.id}`);
      setView(d);
      setIssueConfirm(null); setReturnFor(null);
      setCloseOpen(false); setCloseDecision('waive'); setCloseGoldRate('');
      closeRatePrefill.resetPrefill();
      setRDate(today()); setRProductId(d.return_product_id ?? '');
      setRPureWeight(''); setRChargesGold(''); setRChargesCash(''); setRNarration('');
    } catch (err: any) { fail(err.message); }
  }
  function openReturn(job: JobRow) {
    setReturnFor(job); setReturnDate(today()); setReturnNarration('');
    setDetailsId(null);
    setIssueConfirm(null);
  }

  function validateForm(): Record<string, unknown> | null {
    { const numErrs = numericFieldErrors(); if (numErrs.length) { fail(numErrs.join(' ')); return null; } }
    if (pickerErrorKeys(['form:refiner', 'form:returnProduct', ...lines.map((l) => `form:line-${l.key}`)])) { fail('A search field has typed text that is not selected from the list. Select it from the list, or clear it, before saving.'); return null; }
    if (!editingId && !fBranchId) { fail(NO_BRANCH_MESSAGE); return null; }
    if (!fPartyId) { fail('Choose the refiner.'); return null; }
    if (!fDate) { fail('Choose the issue date.'); return null; }
    if (fDate > today()) { fail('The issue date cannot be in the future.'); return null; }
    const complete = lines.filter((l) => l.productId);
    if (complete.length === 0) { fail('Add at least one issue line with a product.'); return null; }
    for (const l of complete) {
      const g = parseNum(l.grossWeight); const p = parseNum(l.purity); const q = parseNum(l.qty);
      if (g === null || Number.isNaN(g) || g <= 0) { fail('Every issue line needs a gross weight above zero.'); return null; }
      if (p === null || Number.isNaN(p) || p <= 0 || p > 96) { fail('Purity is entered on the 96 scale (e.g. 88 for 22k) and must be above zero and at most 96.'); return null; }
      if (q !== null && Number.isNaN(q)) { fail('Quantities must be numbers.'); return null; }
      if (q !== null && q < 0) { fail('Quantities cannot be negative.'); return null; }
      if (q !== null && !Number.isInteger(q)) { fail('Quantities must be whole numbers.'); return null; }
    }
    const body: Record<string, unknown> = {
      partyId: fPartyId,
      returnProductId: fReturnProductId || undefined,
      docDate: fDate,
      expectedReturnDate: fExpectedDate || undefined,
      chargeBasis: fChargeBasis.trim() || undefined,
      narration: fNarration.trim() || undefined,
      lines: complete.map((l) => ({
        productId: l.productId,
        qty: l.qty.trim() === '' ? undefined : String(parseNum(l.qty) ?? 0),
        grossWeight: String(parseNum(l.grossWeight) ?? 0),
        purity: String(parseNum(l.purity) ?? 0),
      })),
    };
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
        await api(`/melting/${editingId}`, { method: 'PATCH', body: JSON.stringify(body) });
        notify('Draft updated.');
      } else {
        await api('/melting', { method: 'POST', body: JSON.stringify(body) });
        notify('Draft created. Nothing has moved yet — the material leaves stock when the job is issued.');
      }
      setPanelOpen(false); setEditingId(null); setTab('existing');
      await reload();
    } catch (err: any) { fail(err.message); } finally { setBusy(false); }
  }

  async function doIssue() {
    if (!issueConfirm) return;
    setBusy(true); fail(''); setNotice('');
    try {
      const r = await api<any>(`/melting/${issueConfirm.id}/post`, { method: 'POST', body: '{}' });
      setIssueConfirm(null);
      setDetailsId(null);
      notify(`Job issued — Company document no. ${r.companyDocNo ?? ''} · Branch serial ${r.branchSerialNo ?? ''}. ${fmtGold4(issueConfirm.total_issued_pure)} g pure is now on ${issueConfirm.refiner_name}'s balance.`);
      await reload();
      if (view && view.id === issueConfirm.id) await refreshView(issueConfirm.id);
    } catch (err: any) { fail(err.message); setIssueConfirm(null); await reload(); }
    finally { setBusy(false); }
  }

  async function doReceipt(e: React.FormEvent) {
    e.preventDefault();
    if (!view) return;
    { const numErrs = numericFieldErrors(); if (numErrs.length) { fail(numErrs.join(' ')); return; } }
    if (pickerError('receipt:')) { fail('A search field has typed text that is not selected from the list. Select it from the list, or clear it, before saving.'); return; }
    const pure = parseNum(rPureWeight);
    if (!rDate) { fail('Choose the receipt date.'); return; }
    if (rDate > today()) { fail('The receipt date cannot be in the future.'); return; }
    if (pure === null || Number.isNaN(pure) || pure <= 0) { fail('Enter the pure weight received (above zero).'); return; }
    const cg = parseNum(rChargesGold); const cc = parseNum(rChargesCash);
    if ((cg !== null && Number.isNaN(cg)) || (cc !== null && Number.isNaN(cc))) { fail('Charges must be numbers.'); return; }
    if ((cg ?? 0) < 0 || (cc ?? 0) < 0) { fail('Charges cannot be negative.'); return; }
    setBusy(true); fail(''); setNotice('');
    try {
      const r = await api<any>(`/melting/${view.id}/receipts`, {
        method: 'POST',
        body: JSON.stringify({
          receiptDate: rDate,
          productId: rProductId || undefined,
          pureWeight: String(pure),
          chargesGold: String(cg ?? 0),
          chargesCash: String(cc ?? 0),
          narration: rNarration.trim() || undefined,
        }),
      });
      notify(`Receipt posted — Company document no. ${r.companyDocNo ?? ''} · Branch serial ${r.branchSerialNo ?? ''}. The job's remaining loss is now ${fmtGold4(r.jobLoss ?? '0')} g.`);
      setRPureWeight(''); setRChargesGold(''); setRChargesCash(''); setRNarration('');
      await reload();
      await refreshView(view.id);
    } catch (err: any) { fail(err.message); }
    finally { setBusy(false); }
  }

  async function doClose() {
    if (!view) return;
    { const numErrs = numericFieldErrors(); if (numErrs.length) { fail(numErrs.join(' ')); return; } }
    const loss = Number(view.current_loss);
    if (loss > 0 && closeDecision === 'charge_cash') {
      const rate = parseNum(closeGoldRate);
      if (rate === null || Number.isNaN(rate) || rate <= 0) { fail('Charging the loss in cash needs the gold rate (Rs per gram).'); return; }
    }
    setBusy(true); fail(''); setNotice('');
    try {
      const r = await api<any>(`/melting/${view.id}/close`, {
        method: 'POST',
        body: JSON.stringify({
          decision: loss > 0 ? closeDecision : 'waive',
          goldRate: loss > 0 && closeDecision === 'charge_cash' ? String(parseNum(closeGoldRate) ?? 0) : undefined,
        }),
      });
      setCloseOpen(false);
      notify(`Job closed — loss ${fmtGold4(r.loss ?? '0')} g, decision: ${DECISION_LABEL[r.decision as string] ?? r.decision}.`);
      await reload();
      await refreshView(view.id);
    } catch (err: any) { fail(err.message); }
    finally { setBusy(false); }
  }

  async function doReturn() {
    if (!returnFor) return;
    if (!returnDate) { fail('Choose the return date.'); return; }
    if (returnDate > today()) { fail('The return date cannot be in the future.'); return; }
    setBusy(true); fail(''); setNotice('');
    try {
      const r = await api<any>(`/melting/${returnFor.id}/return`, {
        method: 'POST',
        body: JSON.stringify({ docDate: returnDate, narration: returnNarration.trim() || undefined }),
      });
      const returnedId = returnFor.id;
      setReturnFor(null);
      notify(`Return posted — Company document no. ${r.companyDocNo ?? ''} · Branch serial ${r.branchSerialNo ?? ''}. The issued material is back in stock and the refiner's balance is reversed.`);
      await reload();
      if (view && view.id === returnedId) await refreshView(returnedId);
    } catch (err: any) { fail(err.message); }
    finally { setBusy(false); }
  }

  async function doDelete(id: string) {
    if (deleteReason.trim().length < 1) { fail('A delete reason is required.'); return; }
    setBusy(true); fail('');
    try {
      await api(`/melting/${id}`, { method: 'DELETE', body: JSON.stringify({ reason: deleteReason.trim() }) });
      setDeletingId(null); setDeleteReason('');
      setDetailsId(null);
      notify('Draft deleted (it can be restored from the deleted view).');
      if (editingId === id) { setPanelOpen(false); setEditingId(null); }
      await reload();
    } catch (err: any) { fail(err.message); } finally { setBusy(false); }
  }
  async function restore(id: string) {
    setBusy(true); fail(''); setNotice('');
    try {
      await api(`/melting/${id}/restore`, { method: 'POST', body: '{}' });
      setRestoreConfirm(null);
      setDetailsId(null);
      notify('Job restored.');
      await reload();
    } catch (err: any) { fail(err.message); setRestoreConfirm(null); } finally { setBusy(false); }
  }

  const viewIsOpen = view && (view.status === 'open' || view.status === 'partially_received');
  const viewLoss = view ? Number(view.current_loss) : 0;

  // ---------- keyboard scheme (REQ-139, shared hook + strip) ----------
  const refinerRef = useRef<HTMLElement | null>(null);
  const dateRef = useRef<HTMLElement | null>(null);
  const expectedRef = useRef<HTMLElement | null>(null);
  const returnProductRef = useRef<HTMLElement | null>(null);
  const chargeRef = useRef<HTMLElement | null>(null);
  const narrationRef = useRef<HTMLElement | null>(null);
  const rowRefs = useRef<{ product: HTMLElement | null; qty: HTMLElement | null; gross: HTMLElement | null; purity: HTMLElement | null }[]>([]);

  function enterTo(next: React.RefObject<HTMLElement | null>) {
    return (e: React.KeyboardEvent) => {
      if (e.key === 'Enter') { e.preventDefault(); next.current?.focus(); }
    };
  }
  const rowRef = (i: number, cell: 'product' | 'qty' | 'gross' | 'purity') => (el: HTMLElement | null) => {
    const row = rowRefs.current[i] ?? { product: null, qty: null, gross: null, purity: null };
    row[cell] = el;
    rowRefs.current[i] = row;
  };
  const focusRow = (i: number, cell: 'product' | 'qty' | 'gross' | 'purity') => { rowRefs.current[i]?.[cell]?.focus(); };
  function enterToRow(i: number, cell: 'product' | 'qty' | 'gross' | 'purity') {
    return (e: React.KeyboardEvent) => {
      if (e.key === 'Enter') { e.preventDefault(); focusRow(i, cell); }
    };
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
    setLines((ls) => ls.filter((_, j) => j !== lineDelete.index));
    setLineDelete(null); setPuzzleAnswer(''); setPuzzleError('');
  }
  // Esc Clear line: clears the last line row. A saved-record line is
  // never cleared this way — deleting it needs the maths puzzle.
  function clearLastLine() {
    setLines((ls) => {
      const last = ls[ls.length - 1];
      if (!last || last.saved) return ls;
      const next = [...ls];
      next[next.length - 1] = { ...newLine(), key: last.key };
      return next;
    });
    focusRow(lines.length - 1, 'product');
  }
  const addLineAndFocus = () => {
    const idx = lines.length;
    setLines((ls) => [...ls, newLine()]);
    setTimeout(() => focusRow(idx, 'product'), 50);
  };

  const formOpen = panelOpen && tab === 'create';
  usePageShortcuts({
    // F2 saves the draft exactly as the form's Save button does — but only in
    // the plain create/edit context. While the issue confirmation pop-up is
    // open, F2 (and Ctrl+Enter) confirms the issue, as F2 did when the shell
    // handler clicked the inline panel's data-hotkey="post" button; the
    // pop-up's Confirm button carries no data-hotkey, so there is no double
    // fire. With a return/view panel open, F2 does nothing, as before.
    onSave: issueConfirm
      ? () => { void doIssue(); }
      : formOpen && !returnFor && !view
        ? () => { void saveDraft({ preventDefault: () => undefined } as unknown as React.FormEvent); }
        : undefined,
    saveEnabled: !busy,
    // Gold Cast scheme: F4 Refiner, F8 Product (first line-entry field),
    // Esc Clear line, Enter Next field. No F9: no paid settlement here.
    onF4: formOpen && !lineDelete ? () => { refinerRef.current?.focus(); } : undefined,
    onF8: formOpen && !lineDelete ? () => { focusRow(0, 'product'); } : undefined,
    onEsc: formOpen && !lineDelete ? clearLastLine : undefined,
  });

  // Existing-tab keys (owner scheme): F2 New / F8 Search / Esc Clear
  // search. Gated off while a view/return/delete/details/confirm panel
  // is open, so F2-new never abandons that entry.
  useExistingShortcuts({
    active: tab === 'existing' && !view && !returnFor && !deletingId && !detailsId && !issueConfirm && !restoreConfirm,
    onNew: () => changeTab('create'),
  });

  function changeTab(next: RecordTabKey) {
    // A closed form panel (after save/cancel) reopens blank on the Create
    // tab; an open one (mid-entry or mid-edit) is preserved as-is.
    if (next === 'create' && !panelOpen) openCreate();
    setTab(next);
    if (next === 'create') setTimeout(() => refinerRef.current?.focus(), 60);
  }
  // The record's action set (Details excluded), rendered identically
  // in the table row and in the Details pop-up footer.
  function jobActions(j: JobRow) {
    return (
      <>
        {!showDeleted && <PrintButton docType="melting" id={j.id} />}
        {!showDeleted && j.status === 'draft' && !j.is_return && (
          <>
            <ActionButton action="edit" onClick={() => void openEdit(j)}>
              Edit
            </ActionButton>
            <ActionButton action="post" disabled={busy} onClick={() => { setIssueConfirm(j); setReturnFor(null); }}>
              Issue
            </ActionButton>
            <ActionButton action="delete" pageKey="melting_refining" onClick={() => { setDeletingId(j.id); setDeleteReason(''); }}>
              Delete
            </ActionButton>
          </>
        )}
        {!showDeleted && (j.status === 'open' || j.status === 'partially_received') && !j.is_return && (
          <ActionButton action="return" onClick={() => openReturn(j)}>
            Return
          </ActionButton>
        )}
        {showDeleted && (
          <ActionButton action="restore" disabled={busy} onClick={() => setRestoreConfirm(j)}>
            Restore
          </ActionButton>
        )}
      </>
    );
  }

  const detailsJob = detailsId ? (shownJobs ?? []).find((j) => j.id === detailsId) ?? null : null;

  const existingCount = showDeleted ? deletedJobs?.length : jobs?.length;

  const mlStripKeys: StripKey[] = [
    { kbd: 'F2', label: 'Save Record' },
    { kbd: 'F4', label: 'Refiner' },
    { kbd: 'F8', label: 'Product' },
    { kbd: 'Esc', label: 'Clear line' },
    { kbd: 'Enter', label: 'Next field' },
  ];

  return (
    <div>
      {error && <p className="gv-error">{error}</p>}
      {notice && <p style={{ color: 'var(--gv-accent)' }}>{notice}</p>}

      <RecordTabs
        createLabel="Create New Melting & Refining"
        existingLabel={`Existing Melting & Refining${existingCount !== undefined ? ` (${existingCount})` : ''}`}
        active={tab}
        onChange={changeTab}
      />
      {tab === 'create' && panelOpen && <ShortcutStrip bold separator=" || " keys={mlStripKeys} />}

      {/* ================= CREATE TAB ================= */}
      <div style={{ display: tab === 'create' ? undefined : 'none' }}>

      {/* ---------- create / edit panel ---------- */}
      {panelOpen && (
        <form noValidate onSubmit={saveDraft} className="gv-card" style={{ padding: '1.25rem', marginBottom: '1.25rem' }}>
          <h3 className="gv-visually-hidden">{editingId ? 'Edit draft melting job' : 'New Melting Job'}</h3>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(16rem, 100%), 1fr))', gap: '0 1rem' }}>
            <div className="gv-field">
              <label>Refiner (party)</label>
              <div ref={(el) => { refinerRef.current = el?.querySelector('input') ?? null; }} onKeyDown={enterTo(dateRef)}>
                <SearchSelect
                  ariaLabel="Refiner"
                  placeholder="Select refiner…"
                  emptyText="No refiner found"
                  value={fPartyId}
                  options={parties.map((p) => ({ id: p.id, label: p.mobile ? `${p.name} - ${p.mobile}` : p.name, searchText: `${p.name} ${p.mobile ?? ''}` }))}
                  onChange={(id) => setFPartyId(id)}
                  onInvalidChange={markPickerInvalid('form:refiner')}
                />
              </div>
            </div>
            <div className="gv-field">
              <label>Issue date</label>
              <input type="date" required ref={(el) => { dateRef.current = el; }} value={fDate} onChange={(e) => setFDate(e.target.value)} onKeyDown={enterTo(expectedRef)} />
            </div>
            <div className="gv-field">
              <label>Expected return date (optional)</label>
              <input type="date" ref={(el) => { expectedRef.current = el; }} value={fExpectedDate} onChange={(e) => setFExpectedDate(e.target.value)} onKeyDown={enterTo(returnProductRef)} />
            </div>
            <div className="gv-field">
              <label>Refined gold comes back as (default receipt product)</label>
              <div ref={(el) => { returnProductRef.current = el?.querySelector('input') ?? null; }} onKeyDown={enterTo(chargeRef)}>
                <SearchSelect
                  ariaLabel="Refined gold comes back as"
                  placeholder="Decide at receipt time"
                  emptyText="No product found"
                  value={fReturnProductId}
                  options={products.map((p) => ({ id: p.id, label: p.sku ? `${p.sku} - ${p.name}` : p.name, searchText: `${p.sku ?? ''} ${p.name}` }))}
                  onChange={(id) => setFReturnProductId(id)}
                  onInvalidChange={markPickerInvalid('form:returnProduct')}
                />
              </div>
            </div>
            <div className="gv-field">
              <label>Charge basis (as agreed with the refiner)</label>
              <input ref={(el) => { chargeRef.current = el; }} value={fChargeBasis} onChange={(e) => setFChargeBasis(e.target.value)} onKeyDown={enterTo(narrationRef)} placeholder="e.g. Rs 150 per gram, or a lump sum" />
            </div>
            <div className="gv-field">
              <label>Narration</label>
              <input ref={(el) => { narrationRef.current = el; }} value={fNarration} onChange={(e) => setFNarration(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); focusRow(0, 'product'); } }} placeholder="Optional note on this job" />
            </div>
          </div>

          {(() => { const bv = balanceView ?? { curGold: 0, curAmount: 0, updGold: 0, updAmount: 0 }; return (
            <div className="gv-gc-balcompact" aria-live="polite">
              <div><strong>Balance</strong><span style={{ color: balanceColor(bv.curGold) }}>{fmtGold(bv.curGold)} g</span><span aria-hidden="true">|</span><span style={{ color: balanceColor(bv.curAmount) }}>{fmtRs(bv.curAmount)} PKR</span></div>
              <div><strong>Expected</strong><span style={{ color: balanceColor(bv.updGold) }}>{fmtGold(bv.updGold)} g</span><span aria-hidden="true">|</span><span style={{ color: balanceColor(bv.updAmount) }}>{fmtRs(bv.updAmount)} PKR</span></div>
            </div>
          ); })()}

          <h4 style={{ marginBottom: '0.5rem' }}>Material issued</h4>
          <div style={{ overflowX: 'auto' }}>
            <div className="gv-table-wrap">
            <table className="gv-table">
              <thead>
                <tr><th>Product</th><th className="gv-num">Qty</th><th className="gv-num">Gross weight (g)</th><th className="gv-num">Purity (of 96)</th><th className="gv-num">Pure content (g)</th><th></th></tr>
                <tr className="gv-gc-cart-totals">
                  <th></th>
                  <th></th>
                  <th className="gv-num" aria-label={`Total Gross ${fmtGold(formTotals.gross)} g`}>{fmtGold(formTotals.gross)} g</th>
                  <th></th>
                  <th className="gv-num" aria-label={`Total Pure ${fmtGold4(formTotals.pure)} g`}>{fmtGold4(formTotals.pure)} g</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {lines.map((l, i) => (
                  <tr key={l.key}>
                    <td>
                      <div className="gv-field" style={{ marginBottom: 0 }} ref={(el) => rowRef(i, 'product')(el?.querySelector('input') ?? null)} onKeyDown={enterToRow(i, 'qty')}>
                        <SearchSelect
                          ariaLabel="Product"
                          placeholder="Select product…"
                          emptyText="No product found"
                          value={l.productId}
                          options={products.map((p) => ({ id: p.id, label: p.sku ? `${p.sku} - ${p.name}` : p.name, searchText: `${p.sku ?? ''} ${p.name}` }))}
                          onChange={(id) => setLines((ls) => ls.map((x, j) => j === i ? { ...x, productId: id } : x))}
                          onInvalidChange={markPickerInvalid(`form:line-${l.key}`)}
                        />
                      </div>
                    </td>
                    <td><NumericInput kind="qty" label="Quantity" ref={rowRef(i, 'qty')} value={l.qty} onChange={(e) => setLines((ls) => ls.map((x, j) => j === i ? { ...x, qty: e.target.value } : x))} onKeyDown={enterToRow(i, 'gross')} style={inputStyle} placeholder="0.000" /></td>
                    <td><NumericInput kind="weight" label="Gross weight (g)" ref={rowRef(i, 'gross')} value={l.grossWeight} onChange={(e) => setLines((ls) => ls.map((x, j) => j === i ? { ...x, grossWeight: e.target.value } : x))} onKeyDown={enterToRow(i, 'purity')} style={inputStyle} placeholder="0.000" /></td>
                    <td><NumericInput kind="purity96" label="Purity (of 96)" ref={rowRef(i, 'purity')} value={l.purity} onChange={(e) => setLines((ls) => ls.map((x, j) => j === i ? { ...x, purity: e.target.value } : x))} onKeyDown={(e) => { if (e.key !== 'Enter') return; e.preventDefault(); if (i < lines.length - 1) focusRow(i + 1, 'product'); else addLineAndFocus(); }} style={inputStyle} placeholder="e.g. 88" /></td>
                    <td className="gv-num"><div className="gv-gc-netfield" aria-label="Pure content (g)" style={{ height: '2.25rem', minHeight: '2.25rem', boxSizing: 'border-box', paddingBlock: '0.35rem' }}>{linePreviews[i] === null ? '—' : fmtGold4(linePreviews[i]!)}</div></td>
                    <td>
                      <ActionButton action="delete" disabled={lines.length === 1} onClick={() => requestRemoveLine(i)}>Delete</ActionButton>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td><span className="gv-gc-entry2" style={{ display: 'inline-flex' }}><span className="gv-gc-add-field"><ActionButton action="add" noSaveConfirm onClick={() => setLines((ls) => [...ls, newLine()])}>Add</ActionButton></span></span></td>
                  <td colSpan={5}></td>
                </tr>
              </tfoot>
            </table>
            </div>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginTop: '0.5rem' }}>
            <button className="gv-btn" type="submit" disabled={busy} style={{ width: 'auto' }}>
              {busy ? <><VaultWheel size="sm" /> Saving…</> : editingId ? 'Save changes' : 'Create draft'}
            </button>
            <button type="button" className="gv-btn-secondary" onClick={() => { setPanelOpen(false); setEditingId(null); setTab('existing'); }}>Cancel</button>
          </div>
        </form>
      )}

      </div>

      {/* ---------- line delete guard (Gold Cast standard) ---------- */}
      {lineDelete && lines[lineDelete.index] && (() => {
        const l = lines[lineDelete.index];
        const prod = products.find((pr) => pr.id === l.productId);
        const pure = linePreviews[lineDelete.index];
        const lineText = <><strong>{prod?.name ?? 'this line'}</strong>{l.grossWeight ? <> — Gross <strong>{fmtGold(l.grossWeight)} g</strong></> : null}{pure !== null && pure !== undefined ? <>, Pure <strong>{fmtGold4(pure)} g</strong></> : null}</>;
        return (
          <ConfirmDialog
            title={lineDelete.puzzle ? 'Saved line — solve to delete' : 'Delete this line?'}
            onCancel={() => { setLineDelete(null); setPuzzleAnswer(''); setPuzzleError(''); }}
          >
            {lineDelete.puzzle ? (
              <>
                <p style={{ margin: '0 0 0.7rem' }}>This line is from the saved record: {lineText}. Solve the maths puzzle to delete it.</p>
                <div className="gv-field" style={{ marginBottom: '0.5rem' }}>
                  <label htmlFor="gv-ml-puzzle">What is {lineDelete.puzzle.a} {lineDelete.puzzle.op} {lineDelete.puzzle.b}?</label>
                  <input
                    id="gv-ml-puzzle"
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
              <p style={{ margin: '0 0 0.9rem' }}>Delete {lineText}? This record is not saved yet.</p>
            )}
            <div className="gv-dialog-actions">
              <ActionButton action="cancel" onClick={() => { setLineDelete(null); setPuzzleAnswer(''); setPuzzleError(''); }}>Cancel</ActionButton>
              <ActionButton action="delete" onClick={confirmRemoveLine}>Delete</ActionButton>
            </div>
          </ConfirmDialog>
        );
      })()}

      {/* ================= EXISTING TAB ================= */}
      <div style={{ display: tab === 'existing' ? undefined : 'none' }}>
        <EmployeeGuide mode="existing" />
        {(() => {
          const rows = jobs ?? [];
          const t = new Date().toLocaleDateString('en-CA'); const m = t.slice(0, 7);
          const live = rows.filter((r) => r.status !== 'draft');
          const isToday = (r: any) => String(r.doc_date).slice(0, 10) === t;
          const sum = (list: any[], f: (r: any) => number) => list.reduce((a, r) => a + (Number(f(r)) || 0), 0);
          return <SummaryStrip loading={jobs === null} items={[
            { label: 'At refiner', value: rows.filter((r) => r.status === 'open' || r.status === 'partially_received').length, tone: 'dispatch' },
            { label: 'Overdue', value: rows.filter((r) => (r.status === 'open' || r.status === 'partially_received') && r.expected_return_date && String(r.expected_return_date).slice(0, 10) < t).length, tone: 'suspend' },
            { label: 'Issued today', value: `${fmtGold(sum(live.filter(isToday), (r) => r.total_issued_pure))} g` },
            { label: 'Drafts pending', value: rows.filter((r) => r.status === 'draft').length, tone: 'edit', onClick: () => setStatusFilter('draft') },
            { label: 'This month', value: live.filter((r) => String(r.doc_date).slice(0, 7) === m).length },
            ...(showDeleted && deletedJobs?.length ? [{ label: 'Deleted', value: deletedJobs.length, tone: 'delete' as const }] : []),
          ]} />;
        })()}
      <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap', marginBottom: '1rem' }}>
        <h3 className="gv-visually-hidden">{showDeleted ? 'Deleted melting jobs' : 'Existing melting jobs'}</h3>
        <span style={{ flex: 1 }} />
        {!showDeleted && (
          <>
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} style={{ ...selectStyle, width: 'auto' }} aria-label="Status filter">
              <option value="">All statuses</option>
              <option value="draft">Draft</option>
              <option value="open">Open (issued)</option>
              <option value="partially_received">Partially received</option>
              <option value="closed">Closed</option>
            </select>
          </>
        )}
        <ShowDeletedToggle
          showDeleted={showDeleted}
          noun="jobs"
          onToggle={() => { setShowDeleted((value) => !value); setDetailsId(null); setDeletingId(null); setIssueConfirm(null); setReturnFor(null); }}
        />
        {!showDeleted && (
          <button className="gv-btn" style={{ width: 'auto' }} onClick={openCreate}>New melting job</button>
        )}
      </div>

      {shownJobs === null && <ListLoading />}
      {shownJobs !== null && shownJobs.length === 0 && (
        <ListEmpty>{showDeleted ? 'No deleted melting jobs.' : 'No melting jobs match these filters yet — create the first one in the Create tab.'}</ListEmpty>
      )}
      {shownJobs !== null && shownJobs.length > 0 && (
        <>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem 0.75rem', alignItems: 'center' }}>
            <div style={{ flex: '1 1 16rem', minWidth: 0 }}>
              <RecordPagerBar pager={jobsPager} noun="jobs" />
            </div>
            <ListExportButtons
              title={showDeleted ? 'Deleted melting jobs' : 'Existing melting jobs'}
              pageKey="melting_refining"
              rows={jobsPager.filteredRows}
              criteria={[
                jobsPager.query.trim() && `Search: "${jobsPager.query.trim()}"`,
                !showDeleted && branchFilter && `Branch: ${branches.find((b) => b.id === branchFilter)?.name ?? branchFilter}`,
                !showDeleted && statusFilter && `Status: ${STATUS_LABEL[statusFilter] ?? statusFilter}`,
                showDeleted && 'Deleted records',
              ].filter(Boolean).join(' · ') || undefined}
              columns={[
                { header: 'Document', value: (j) => j.company_doc_no ?? 'Draft', width: 18 },
                { header: 'Branch Serial', value: (j) => j.branch_serial_no, width: 16 },
                { header: 'Date', value: (j) => j.doc_date, kind: 'date', width: 13 },
                { header: 'Refiner', value: (j) => j.refiner_name, width: 26 },
                { header: 'Status', value: (j) => showDeleted ? 'Deleted' : j.is_return ? 'Return' : (STATUS_LABEL[j.status] ?? j.status), width: 20 },
                { header: 'Close decision', value: (j) => !showDeleted && j.status === 'closed' && j.close_decision ? (DECISION_LABEL[j.close_decision] ?? j.close_decision) : null, width: 20 },
                { header: 'Issued pure (g)', value: (j) => j.total_issued_pure, kind: 'gold', total: true, width: 17 },
                { header: 'Returned (g)', value: (j) => j.returned_pure, kind: 'gold', total: true, width: 16 },
                { header: 'Loss now (g)', value: (j) => j.status === 'draft' ? null : j.current_loss, kind: 'gold', total: true, width: 16 },
              ]}
            />
          </div>
          <div className="gv-table-wrap">
            <table className="gv-table" style={{ width: '100%' }}>
              <thead>
                <tr><th>Document</th><th>Refiner</th><th>Status</th><th className="gv-num">Issued pure (g)</th><th className="gv-num">Returned (g)</th><th className="gv-num">Loss now (g)</th><th>Action</th></tr>
              </thead>
              <tbody>
                {jobsPager.pageRows.map((j) => (
                  <Fragment key={j.id}>
                    <tr>
                      <td>
                        <strong>{j.company_doc_no ?? 'Draft'}</strong>
                        <br />
                        <span className="gv-muted">{[j.branch_serial_no, fmtDate(j.doc_date)].filter(Boolean).join(' · ')}</span>
                        {j.is_return && <><br /><span className="gv-muted">Return (MLR)</span></>}
                      </td>
                      <td><strong>{j.refiner_name}</strong></td>
                      <td>
                        {showDeleted
                          ? <DeletedBadge />
                          : j.is_return
                            ? <ToneBadge tone="muted">Return</ToneBadge>
                            : <ToneBadge tone={j.status === 'closed' ? 'ok' : 'muted'}>{STATUS_LABEL[j.status] ?? j.status}</ToneBadge>}
                        {!showDeleted && j.status === 'closed' && j.close_decision && (
                          <><br /><span className="gv-muted">{DECISION_LABEL[j.close_decision] ?? j.close_decision}</span></>
                        )}
                      </td>
                      <td className="gv-num">{fmtGold4(j.total_issued_pure)}</td>
                      <td className="gv-num">{fmtGold4(j.returned_pure)}</td>
                      <td className="gv-num">{j.status === 'draft' ? '—' : fmtGold4(j.current_loss)}</td>
                      <td>
                        {deletingId === j.id ? (
                          <InlineDeleteConfirm
                            impact={`Delete this draft — issued pure ${fmtGold4(j.total_issued_pure)} g to ${j.refiner_name}. Nothing has been issued, so no stock or balances change.`}
                            reason={deleteReason}
                            onReasonChange={setDeleteReason}
                            onConfirm={() => void doDelete(j.id)}
                            onCancel={() => setDeletingId(null)}
                            busy={busy}
                            reasonLabel="Delete reason"
                          />
                        ) : (
                          <ActionStack>
                            <ActionButton action="details" onClick={() => void toggleDetails(j)}>
                              Details
                            </ActionButton>
                            {jobActions(j)}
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

      {detailsJob && (
        <DetailsDialog
          wide
          title={detailsJob.company_doc_no ?? 'Draft'}
          badge={showDeleted
            ? <DeletedBadge />
            : detailsJob.is_return
              ? <ToneBadge tone="muted">Return</ToneBadge>
              : <ToneBadge tone={detailsJob.status === 'closed' ? 'ok' : 'muted'}>{STATUS_LABEL[detailsJob.status] ?? detailsJob.status}</ToneBadge>}
          onClose={() => setDetailsId(null)}
          actions={jobActions(detailsJob)}
        >
                        {showDeleted ? (
                          <div style={{ display: 'flex', gap: '0.5rem 1.25rem', flexWrap: 'wrap' }}>
                            <span><span className="gv-muted">Refiner: </span>{detailsJob.refiner_name}</span>
                            <span><span className="gv-muted">Date: </span>{fmtDate(detailsJob.doc_date)}</span>
                            <span><span className="gv-muted">Issued pure: </span>{fmtGold4(detailsJob.total_issued_pure)} g</span>
                            {detailsJob.delete_reason && <span><span className="gv-muted">Delete reason: </span>{detailsJob.delete_reason}</span>}
                          </div>
                        ) : view && view.id === detailsJob.id ? (
                          <>
<p className="gv-muted" style={{ margin: '0.35rem 0' }}>
            {view.status === 'draft'
              ? 'Draft — numbers are assigned when the job is issued.'
              : <>Company document no. {view.company_doc_no ?? '—'} · Branch serial {view.branch_serial_no ?? '—'}</>}
            {view.expected_return_date && <> · Expected back by {fmtDate(view.expected_return_date)}</>}
            {view.return_product_name && <> · Returns as: {view.return_product_name}</>}
            {view.charge_basis && <> · Charge basis: {view.charge_basis}</>}
          </p>

          <h5 style={{ marginBottom: '0.5rem' }}>Material issued</h5>
          <div style={{ overflowX: 'auto' }}>
            <div className="gv-table-wrap">
            <table className="gv-table">
              <thead><tr><th>Product</th><th className="gv-num">Qty</th><th className="gv-num">Gross (g)</th><th className="gv-num">Purity (of 96)</th><th className="gv-num">Pure (g)</th></tr></thead>
              <tbody>
                {view.lines.map((l) => (
                  <tr key={l.id}>
                    <td>{l.product_name}{l.product_sku ? ` (${l.product_sku})` : ''}</td>
                    <td className="gv-num">{fmtGold(l.qty)}</td>
                    <td className="gv-num">{fmtGold(l.gross_weight)}</td>
                    <td className="gv-num">{fmtGold(l.purity)}</td>
                    <td className="gv-num">{fmtGold4(l.pure_weight)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td><strong>Total</strong></td>
                  <td></td>
                  <td className="gv-num"><strong>{fmtGold(view.total_gross_weight)}</strong></td>
                  <td></td>
                  <td className="gv-num"><strong>{fmtGold4(view.total_issued_pure)}</strong></td>
                </tr>
              </tfoot>
            </table>
            </div>
          </div>

          <h5 style={{ marginBottom: '0.5rem' }}>Receipts</h5>
          {view.receipts.length === 0 && <p className="gv-muted">Nothing has come back on this job yet.</p>}
          {view.receipts.length > 0 && (
            <div style={{ overflowX: 'auto' }}>
              <div className="gv-table-wrap">
              <table className="gv-table">
                <thead><tr><th>Number</th><th>Date</th><th>Product</th><th className="gv-num">Pure received (g)</th><th className="gv-num">Charges — gold (g)</th><th className="gv-num">Charges — cash (Rs)</th></tr></thead>
                <tbody>
                  {view.receipts.map((r) => (
                    <tr key={r.id}>
                      <td>{r.company_doc_no ?? '—'}<br /><span className="gv-muted">{r.branch_serial_no ?? ''}</span></td>
                      <td>{fmtDate(r.receipt_date)}</td>
                      <td>{r.product_name}</td>
                      <td className="gv-num">{fmtGold4(r.pure_weight)}</td>
                      <td className="gv-num">{fmtGold4(r.charges_gold)}</td>
                      <td className="gv-num">{fmtRs(r.charges_cash)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td colSpan={3}><strong>Total returned</strong></td>
                    <td className="gv-num"><strong>{fmtGold4(view.receipt_totals.returned_pure)}</strong></td>
                    <td className="gv-num"><strong>{fmtGold4(view.receipt_totals.charges_gold)}</strong></td>
                    <td className="gv-num"><strong>{fmtRs(view.receipt_totals.charges_cash)}</strong></td>
                  </tr>
                </tfoot>
              </table>
              </div>
            </div>
          )}

          {view.status !== 'draft' && (
            <p style={{ borderLeft: '0.25rem solid var(--gv-accent)', padding: '0.5rem 0.75rem', background: 'var(--gv-bg)', marginTop: '1rem' }}>
              <strong>{view.status === 'closed' ? 'Final loss' : 'Loss so far'}: {fmtGold4(view.current_loss)} g</strong>{' '}
              <span className="gv-muted">
                (issued pure {fmtGold4(view.total_issued_pure)} g − returned {fmtGold4(view.receipt_totals.returned_pure)} g − charges in gold {fmtGold4(view.receipt_totals.charges_gold)} g)
              </span>
              {view.status === 'closed' && view.close_decision && (
                <> · Decision: <strong>{DECISION_LABEL[view.close_decision] ?? view.close_decision}</strong>
                  {view.close_decision === 'charge_cash' && view.close_gold_rate && <> at Rs {fmtRs(view.close_gold_rate)} per gram</>}
                </>
              )}
            </p>
          )}
          {view.narration && <p style={{ margin: '0.5rem 0 0' }}>Narration: {view.narration}</p>}

          {/* receipt entry */}
          {viewIsOpen && !view.is_return && (
            <form noValidate onSubmit={doReceipt} style={{ border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)', padding: '1rem', marginTop: '1rem' }}>
              <h5 style={{ marginTop: 0 }}>Record a receipt</h5>
              <p className="gv-muted" style={{ margin: '0.25rem 0' }}>
                A receipt <strong>posts immediately</strong> — it cannot be saved as a draft or edited afterwards.
              </p>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(16rem, 100%), 1fr))', gap: '0 1rem', marginTop: '0.5rem' }}>
                <div className="gv-field">
                  <label>Receipt date</label>
                  <input type="date" value={rDate} onChange={(e) => setRDate(e.target.value)} />
                </div>
                <div className="gv-field">
                  <label>Received as (product)</label>
                  <div onKeyDown={pickerEnterNext}>
                    <SearchSelect
                      ariaLabel="Received as"
                      placeholder="Select product…"
                      emptyText="No product found"
                      value={rProductId}
                      options={products.map((p) => ({ id: p.id, label: p.sku ? `${p.sku} - ${p.name}` : p.name, searchText: `${p.sku ?? ''} ${p.name}` }))}
                      onChange={(id) => setRProductId(id)}
                      onInvalidChange={markPickerInvalid('receipt:product')}
                    />
                  </div>
                </div>
                <div className="gv-field">
                  <label>Pure weight received (g)</label>
                  <NumericInput kind="weight" label="Pure weight received (g)" value={rPureWeight} onChange={(e) => setRPureWeight(e.target.value)} placeholder="0.000" />
                  <span className="gv-muted" style={{ fontSize: '0.85rem' }}>Enter the pure weight as weighed — no purity conversion.</span>
                </div>
                <div className="gv-field">
                  <label>Charges taken in gold (g)</label>
                  <NumericInput kind="gold" label="Charges taken in gold (g)" value={rChargesGold} onChange={(e) => setRChargesGold(e.target.value)} placeholder="0.000" />
                </div>
                <div className="gv-field">
                  <label>Charges in cash (Rs)</label>
                  <NumericInput kind="amount" label="Charges in cash (Rs)" value={rChargesCash} onChange={(e) => setRChargesCash(e.target.value)} placeholder="0" />
                </div>
                <div className="gv-field">
                  <label>Narration</label>
                  <input value={rNarration} onChange={(e) => setRNarration(e.target.value)} placeholder="Optional note on this receipt" />
                </div>
              </div>
              <button className="gv-btn" type="submit" disabled={busy} style={{ width: 'auto' }}>
                {busy ? <><VaultWheel size="sm" /> Posting receipt…</> : 'Post receipt now'}
              </button>
            </form>
          )}

          {/* close panel */}
          {viewIsOpen && !view.is_return && (
            <div style={{ border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)', padding: '1rem', marginTop: '1rem' }}>
              {!closeOpen ? (
                <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                  <button className="gv-btn-secondary" onClick={() => setCloseOpen(true)}>Close this job</button>
                  {view.receipts.length === 0 ? (
                    <button className="gv-btn-secondary" onClick={() => openReturn(view)}>Create Return (MLR)</button>
                  ) : (
                    <span className="gv-muted" style={{ fontSize: '0.85rem', alignSelf: 'center' }}>
                      Return is no longer available — this job has receipts, so it closes with a loss decision instead.
                    </span>
                  )}
                </div>
              ) : (
                <>
                  <h5 style={{ marginTop: 0 }}>Close this job?</h5>
                  {viewLoss > 0 ? (
                    <>
                      <p style={{ margin: '0.25rem 0' }}>
                        The job still has a loss of <strong>{fmtGold4(view.current_loss)} g</strong> of pure gold
                        unaccounted for. Closing needs a decision about that loss:
                      </p>
                      <div style={{ display: 'grid', gap: '0.5rem', margin: '0.75rem 0' }}>
                        <label style={{ display: 'flex', gap: '0.5rem', alignItems: 'start', cursor: 'pointer' }}>
                          <input type="radio" name="close-decision" checked={closeDecision === 'waive'} onChange={() => setCloseDecision('waive')} style={{ marginTop: '0.25rem' }} />
                          <span><strong>Waive the loss</strong> — the refiner&apos;s gold balance is reduced by {fmtGold4(view.current_loss)} g and nothing more is owed.</span>
                        </label>
                        <label style={{ display: 'flex', gap: '0.5rem', alignItems: 'start', cursor: 'pointer' }}>
                          <input type="radio" name="close-decision" checked={closeDecision === 'leave_owed'} onChange={() => setCloseDecision('leave_owed')} style={{ marginTop: '0.25rem' }} />
                          <span><strong>Leave it owed</strong> — the {fmtGold4(view.current_loss)} g stays on the refiner&apos;s gold balance.</span>
                        </label>
                        <label style={{ display: 'flex', gap: '0.5rem', alignItems: 'start', cursor: 'pointer' }}>
                          <input type="radio" name="close-decision" checked={closeDecision === 'charge_cash'} onChange={() => setCloseDecision('charge_cash')} style={{ marginTop: '0.25rem' }} />
                          <span><strong>Charge it in cash</strong> — the gold balance is cleared and the refiner owes the loss in rupees, at the gold rate below.</span>
                        </label>
                      </div>
                      {closeDecision === 'charge_cash' && (
                        <div className="gv-field" style={{ maxWidth: '20rem' }}>
                          <label>Gold rate (Rs per gram)</label>
                          <NumericInput kind="rate" label="Gold rate (Rs per gram)" value={closeGoldRate} onChange={(e) => { setCloseGoldRate(e.target.value); closeRatePrefill.markEdited(); }} placeholder="0" />
                          {(parseNum(closeGoldRate) ?? 0) > 0 && (
                            <span className="gv-muted" style={{ fontSize: '0.85rem' }}>
                              Cash charge: Rs {fmtRs(viewLoss * (parseNum(closeGoldRate) ?? 0))} ({fmtGold4(view.current_loss)} g × rate).
                            </span>
                          )}
                        </div>
                      )}
                    </>
                  ) : (
                    <p style={{ margin: '0.25rem 0' }}>
                      The loss is <strong>{fmtGold4(view.current_loss)} g</strong> — the job closes with no decision needed.
                    </p>
                  )}
                  <p className="gv-muted" style={{ margin: '0.25rem 0' }}>
                    Closing ends the job: no further receipts can be recorded against it.
                  </p>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginTop: '0.75rem' }}>
                    <button className="gv-btn" style={{ width: 'auto' }} disabled={busy} onClick={doClose}>{busy ? <><VaultWheel size="sm" /> Closing…</> : 'Confirm close'}</button>
                    <button className="gv-btn-secondary" disabled={busy} onClick={() => setCloseOpen(false)}>Cancel</button>
                  </div>
                </>
              )}
            </div>
          )}
                          </>
                        ) : (
                          <WaitState size="md" />
                        )}
        </DetailsDialog>
      )}

      {/* ---------- issue confirmation (pop-up, rule 14) ---------- */}
      {issueConfirm && (
        <ConfirmAction
          title={`Issue this job to ${issueConfirm.refiner_name}?`}
          impact={(
            <>
              Date: <strong>{fmtDate(issueConfirm.doc_date)}</strong> · Gross issued: <strong>{fmtGold(issueConfirm.total_gross_weight)} g</strong> ·{' '}
              Pure content: <strong>{fmtGold4(issueConfirm.total_issued_pure)} g</strong>
              <span className="gv-muted" style={{ display: 'block', marginTop: '0.25rem' }}>
                Issuing cannot be undone — the job then runs through receipts and a closing decision.
              </span>
            </>
          )}
          confirmLabel="Confirm issue"
          busyLabel="Issuing…"
          onConfirm={() => void doIssue()}
          onCancel={() => setIssueConfirm(null)}
          busy={busy}
        />
      )}

      {/* ---------- restore confirmation (pop-up, rule 14) ---------- */}
      {restoreConfirm && (
        <ConfirmAction
          title="Restore this job?"
          impact={(
            <>
              Refiner: <strong>{restoreConfirm.refiner_name}</strong> · Date: <strong>{fmtDate(restoreConfirm.doc_date)}</strong> ·{' '}
              Issued pure: <strong>{fmtGold4(restoreConfirm.total_issued_pure)} g</strong>
            </>
          )}
          confirmLabel="Restore"
          busyLabel="Restoring…"
          onConfirm={() => void restore(restoreConfirm.id)}
          onCancel={() => setRestoreConfirm(null)}
          busy={busy}
        />
      )}

      {/* ---------- return panel ---------- */}
      {returnFor && (
        <div style={{ border: '1px solid var(--gv-accent)', borderRadius: 'var(--gv-radius)', padding: '1rem', marginTop: '1rem' }}>
          <h4 style={{ marginTop: 0 }}>Create the Return for {returnFor.company_doc_no ?? 'this job'}?</h4>
          <p style={{ margin: '0.25rem 0' }}>
            The Return (MLR) <strong>fully reverses</strong> the issue — issued pure content:{' '}
            {fmtGold4(returnFor.total_issued_pure)} g. The original job is closed as returned.
          </p>
          <p className="gv-muted" style={{ margin: '0.25rem 0' }}>
            A Return is only possible while the job has <strong>no receipts</strong> — after a receipt, the job
            must be closed with a loss decision instead.
          </p>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(16rem, 100%), 1fr))', gap: '0 1rem', marginTop: '0.5rem' }}>
            <div className="gv-field">
              <label>Return date</label>
              <input type="date" required value={returnDate} onChange={(e) => setReturnDate(e.target.value)} />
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
