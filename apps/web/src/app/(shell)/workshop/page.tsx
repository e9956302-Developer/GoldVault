'use client';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { NO_BRANCH_MESSAGE, preferredBranchId, type MeBranchInfo } from '@/lib/assigned-branch';
import { useBranchGoldRatePrefill } from '@/lib/branch-gold-rate';
import { useRecordPager, RecordPagerBar } from '@/components/record-pager';
import { ListExportButtons } from '@/components/list-export-buttons';
import { formEnterChain, usePageShortcuts } from '@/components/use-page-shortcuts';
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
import { useCompanyPages, sectionVisible } from '@/components/use-company-pages';
import { NumericInput } from '@/components/numeric-input';
import { SearchSelect } from '@/components/search-select';
import { numericFieldErrors } from '@/lib/numeric';
import { VaultWheel, WaitState } from '@/components/vault-wheel';
import { usePartyBalance } from '@/components/use-party-balance';

// Jewellery Workshop (spec section 7) — job cards (WJ) and returns (WR).
// A job card issues gold/products to a karigar — an employee, or an outside
// worker kept as a party. Returns come back partially, in pieces, over any
// number of returns; the returned product may differ from what was issued.
// Figures: unaccounted = issued − returned − settled. Loss CRYSTALLISES only
// at a settlement, where an authorised person (the workshop.charge_loss
// right — the server enforces it) decides the split: waive / charge in gold
// / charge in cash. Charging is a decision, never automatic. A cash charge
// on an employee karigar becomes a pending workshop charge (deducted via
// payroll); on a party karigar it posts to the party's cash balance.
// Expected wastage uses the company setting (per_10g | percent + rate) on
// the server; the API does not expose that setting, so the screen shows the
// expected/excess figures the server recorded on each settlement instead.

interface Branch { id: string; name: string; code: string; is_opened: boolean }
interface PartyOpt { id: string; name: string; mobile: string | null }
interface ProductOpt { id: string; name: string; sku: string | null }
interface StaffOpt { id: string; full_name: string; is_active: boolean }

interface JobRow {
  id: string;
  branch_id: string;
  karigar_employee_id: string | null;
  karigar_party_id: string | null;
  karigar_employee_name: string | null;
  karigar_party_name: string | null;
  company_doc_no: string | null;
  branch_serial_no: string | null;
  doc_date: string;
  status: string;
  work_description: string | null;
  expected_return_date: string | null;
  linked_order_ref: string | null;
  total_issued: string;
  narration: string | null;
  returned_total?: string;
  settled_total?: string;
  is_overdue?: boolean;
  deleted_at?: string | null;
  delete_reason?: string | null;
}
interface IssueLineRow {
  id: string; product_id: string; product_name: string; product_sku: string | null;
  purity: string; qty: string; weight: string; source: string;
}
interface ReturnLineRow {
  id: string; product_id: string; product_name: string;
  kind: string; qty: string; weight: string;
}
interface ReturnRow {
  id: string;
  company_doc_no: string | null; branch_serial_no: string | null;
  return_date: string;
  total_returned: string; settled_loss: string;
  expected_loss: string | null; excess_loss: string | null;
  waived_loss: string; charged_gold: string;
  charged_cash_weight: string; charged_cash_amount: string; charge_gold_rate: string | null;
  decision_reason: string | null; narration: string | null;
  lines: ReturnLineRow[];
}
interface JobFigures { returned: string; settledLoss: string; chargedGold: string; excessRecorded: string; unsettled: string }
interface JobDetail extends JobRow {
  lines: IssueLineRow[];
  returns: ReturnRow[];
  figures: JobFigures;
}
interface KarigarBalanceRow {
  id: string; employee_id: string | null; party_id: string | null;
  employee_name: string | null; party_name: string | null; gold_balance: string;
}
interface ChargeRow {
  id: string; full_name: string; job_no: string | null;
  amount: string; gold_rate: string | null; status: string; created_at: string;
}
interface LossEntryRow {
  id: string; job_no: string | null; purity: string;
  loss_weight: string; excess_loss: string; decision: string; created_at: string;
}

interface EditLine {
  key: number; productId: string; purity: string; qty: string; weight: string; source: string;
  /** True when this line came from a saved job card (loaded via Edit).
   *  Deleting a saved line needs the maths puzzle; a line only added in
   *  this unsaved session needs a plain confirm (Gold Cast standard,
   *  owner 17 Dec 2026). Return lines are always new — plain confirm. */
  saved?: boolean;
}
interface RetLine { key: number; productId: string; kind: string; qty: string; weight: string }
interface SettleState { amount: string; waive: string; chargeGold: string; chargeCashWeight: string; goldRate: string; reason: string }
const EMPTY_SETTLE: SettleState = { amount: '', waive: '', chargeGold: '', chargeCashWeight: '', goldRate: '', reason: '' };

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
function fmtGold(v: string | number | null | undefined): string {
  if (v === null || v === undefined) return '—';
  return Number(v).toLocaleString('en-PK', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
}
function fmtQty(v: string | number): string {
  return Number(v).toLocaleString('en-PK', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
}
function fmtRs(v: string | number | null | undefined): string {
  if (v === null || v === undefined) return '—';
  return Number(v).toLocaleString('en-PK', { minimumFractionDigits: 0, maximumFractionDigits: 0 });
}
function today(): string { return new Date().toLocaleDateString('en-CA'); }
function parseNum(v: string): number | null {
  const t = v.trim();
  if (t === '') return null;
  return Number(t);
}

const JOB_STATUS: Record<string, string> = {
  draft: 'Draft', open: 'Open', partially_returned: 'Partly returned', completed: 'Completed', closed: 'Closed',
};
const DECISION_LABEL: Record<string, string> = {
  waive: 'Waived', charge_gold: 'Charged in gold', charge_cash: 'Charged in cash', split: 'Split decision',
};

let lineKey = 0;
const newIssueLine = (): EditLine => ({ key: ++lineKey, productId: '', purity: '96', qty: '', weight: '', source: 'stock' });
const newRetLine = (): RetLine => ({ key: ++lineKey, productId: '', kind: 'finished', qty: '', weight: '' });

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

export default function WorkshopPage() {
  const { markPickerInvalid, pickerError, pickerErrorKeys } = usePickerInvalid();
  const pages = useCompanyPages();
  const [branches, setBranches] = useState<Branch[]>([]);
  const [parties, setParties] = useState<PartyOpt[]>([]);
  const [products, setProducts] = useState<ProductOpt[]>([]);
  const [staff, setStaff] = useState<StaffOpt[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  // ---- job cards ----
  const [jobs, setJobs] = useState<JobRow[] | null>(null);
  const [deletedJobs, setDeletedJobs] = useState<JobRow[] | null>(null);
  const [statusFilter, setStatusFilter] = useState('');
  const [showDeleted, setShowDeleted] = useState(false);
  const [tab, setTab] = useState<RecordTabKey>('create');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [fBranchId, setFBranchId] = useState('');
  const [fKarigarType, setFKarigarType] = useState<'employee' | 'party'>('employee');
  const [fKarigarId, setFKarigarId] = useState('');
  const [fDate, setFDate] = useState(today());
  const [fWork, setFWork] = useState('');
  const [fExpected, setFExpected] = useState('');
  const [fOrderRef, setFOrderRef] = useState('');
  const [fNarration, setFNarration] = useState('');
  const [lines, setLines] = useState<EditLine[]>([newIssueLine()]);
  const karigarTypeRef = useRef<HTMLSelectElement>(null);
  const karigarRef = useRef<HTMLElement | null>(null);
  const jobFormRef = useRef<HTMLFormElement>(null);
  const [view, setView] = useState<JobDetail | null>(null);
  const [detailsId, setDetailsId] = useState<string | null>(null);
  const [postConfirm, setPostConfirm] = useState<JobRow | null>(null);
  const [restoring, setRestoring] = useState<JobRow | null>(null);
  // Rule 14: the final confirmatory step of the return/close panels
  // opens in the pop-up window; entry stays inline.
  const [returnConfirm, setReturnConfirm] = useState(false);
  const [closeConfirm, setCloseConfirm] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  // Line delete guard (Gold Cast standard): unsaved line -> confirm
  // prompt; saved-record issue line -> maths puzzle, correct answer only.
  const [lineDelete, setLineDelete] = useState<{ kind: 'issue' | 'return'; index: number; puzzle: MathsPuzzle | null } | null>(null);
  const [puzzleAnswer, setPuzzleAnswer] = useState('');
  const [puzzleError, setPuzzleError] = useState('');
  const [deleteReason, setDeleteReason] = useState('');

  // ---- return / close panels ----
  const [returnFor, setReturnFor] = useState<JobDetail | null>(null);
  const [retDate, setRetDate] = useState(today());
  const [retLines, setRetLines] = useState<RetLine[]>([newRetLine()]);
  const [retNarration, setRetNarration] = useState('');
  const [retSettleOn, setRetSettleOn] = useState(false);
  const [retSettle, setRetSettle] = useState<SettleState>({ ...EMPTY_SETTLE });
  const [closeFor, setCloseFor] = useState<JobDetail | null>(null);
  const [closeSettle, setCloseSettle] = useState<SettleState>({ ...EMPTY_SETTLE });
  // Latest branch gold rate prefilled in each settle panel, editable.
  const retRatePrefill = useBranchGoldRatePrefill({
    branchId: returnFor?.branch_id ?? fBranchId,
    enabled: !!returnFor && retSettleOn,
    value: retSettle.goldRate,
    setValue: (v) => setRetSettle((cur) => ({ ...cur, goldRate: v })),
  });
  const closeRatePrefill = useBranchGoldRatePrefill({
    branchId: closeFor?.branch_id ?? fBranchId,
    enabled: !!closeFor,
    value: closeSettle.goldRate,
    setValue: (v) => setCloseSettle((cur) => ({ ...cur, goldRate: v })),
  });

  // ---- balances / charges / loss entries ----
  const [balances, setBalances] = useState<KarigarBalanceRow[] | null>(null);
  const [charges, setCharges] = useState<ChargeRow[] | null>(null);
  const [lossEntries, setLossEntries] = useState<LossEntryRow[] | null>(null);

  const fail = useCallback((msg: string) => { setNotice(''); setError(msg); }, []);
  const notify = useCallback((msg: string) => { setError(''); setNotice(msg); }, []);

  const loadJobs = useCallback(async () => {
    try {
      const qs = statusFilter ? `?status=${encodeURIComponent(statusFilter)}` : '';
      setJobs(await api<JobRow[]>(`/workshop${qs}`));
    } catch (err: any) { fail(err.message); }
  }, [statusFilter, fail]);
  const loadDeleted = useCallback(async () => {
    try { setDeletedJobs(await api<JobRow[]>('/workshop?deleted=1')); } catch (err: any) { fail(err.message); }
  }, [fail]);
  const loadBalances = useCallback(async () => {
    try { setBalances(await api<KarigarBalanceRow[]>('/workshop/karigars')); } catch (err: any) { fail(err.message); }
  }, [fail]);
  const loadCharges = useCallback(async () => {
    try { setCharges(await api<ChargeRow[]>('/workshop/pending-charges')); } catch (err: any) { fail(err.message); }
  }, [fail]);
  const loadLoss = useCallback(async () => {
    try { setLossEntries(await api<LossEntryRow[]>('/workshop/loss-entries')); } catch (err: any) { fail(err.message); }
  }, [fail]);

  useEffect(() => { loadJobs(); }, [loadJobs]);
  useEffect(() => { if (showDeleted) loadDeleted(); }, [showDeleted, loadDeleted]);
  useEffect(() => { loadBalances(); loadCharges(); loadLoss(); }, [loadBalances, loadCharges, loadLoss]);

  useEffect(() => {
    (async () => {
      try {
        const profile = await api<{ branches: Branch[] }>('/company/profile');
        setBranches(profile.branches);
        // Default to the resolved/primary ASSIGNED branch, not simply
        // the first company branch (Manager assigned elsewhere).
        const me = await api<MeBranchInfo>('/auth/me').catch(() => null);
        const preferred = preferredBranchId(me, profile.branches);
        if (preferred) setFBranchId((cur) => cur || preferred);
      } catch (err: any) { fail(err.message); }
      try { setParties(await api<PartyOpt[]>('/parties?picker=1&limit=200')); } catch (err: any) { (/Missing right/.test(err.message ?? '') ? undefined : fail(err.message)); }
      try { setProducts(await api<ProductOpt[]>('/products?picker=1&limit=200')); } catch (err: any) { (/Missing right/.test(err.message ?? '') ? undefined : fail(err.message)); }
      try { setStaff(await api<StaffOpt[]>('/company/staff')); } catch (err: any) { fail(err.message); }
    })();
  }, [fail]);

  const reload = useCallback(async () => {
    await loadJobs(); await loadBalances(); await loadCharges(); await loadLoss();
    if (showDeleted) await loadDeleted();
  }, [loadJobs, loadBalances, loadCharges, loadLoss, loadDeleted, showDeleted]);

  const karigarName = useCallback((j: JobRow) => j.karigar_employee_name ?? j.karigar_party_name ?? '—', []);

  const jobText = useCallback((d: JobRow) => [
    d.company_doc_no ?? '', d.branch_serial_no ?? '', fmtDate(d.doc_date), karigarName(d),
    d.karigar_employee_id ? 'Employee' : 'Outside worker', d.work_description ?? '',
    d.total_issued, d.returned_total ?? '', d.settled_total ?? '', JOB_STATUS[d.status] ?? d.status,
    d.is_overdue ? 'Overdue' : '', d.linked_order_ref ?? '', d.narration ?? '', d.delete_reason ?? '',
  ].join(' '), [karigarName]);
  const shownJobs = showDeleted ? deletedJobs : jobs;
  const jobsPager = useRecordPager(shownJobs ?? [], jobText);
  const balancesPager = useRecordPager(balances ?? [], (b: KarigarBalanceRow) => [
    b.employee_name ?? '', b.party_name ?? '', b.employee_id ? 'Employee' : 'Outside worker', b.gold_balance,
  ].join(' '));
  const chargesPager = useRecordPager(charges ?? [], (c: ChargeRow) => [
    c.full_name, c.job_no ?? '', c.amount, c.gold_rate ?? '', c.status, fmtDate(c.created_at),
  ].join(' '));
  const lossPager = useRecordPager(lossEntries ?? [], (l: LossEntryRow) => [
    l.job_no ?? '', l.purity, l.loss_weight, l.excess_loss, DECISION_LABEL[l.decision] ?? l.decision, fmtDate(l.created_at),
  ].join(' '));
  const issuedTotal = useMemo(() => lines.reduce((s, l) => s + (parseNum(l.weight) ?? 0), 0), [lines]);
  // Karigar balance panel (Gold Cast standard): always visible, zeros
  // before a karigar is chosen. Current gold is the material balance
  // (gold with the karigar); Expected adds this job's issued weight.
  // The amount side is the party cash balance for an outside worker;
  // an employee karigar has no party amount balance, so it stays zero.
  const partyBalance = usePartyBalance(fKarigarType === 'party' ? fKarigarId : '');
  const balanceView = useMemo(() => {
    const row = fKarigarId
      ? (balances ?? []).find((b) => (fKarigarType === 'employee' ? b.employee_id === fKarigarId : b.party_id === fKarigarId))
      : undefined;
    const curGold = row ? Number(row.gold_balance) : 0;
    const curAmount = fKarigarType === 'party' && partyBalance ? Number(partyBalance.amount_balance) : 0;
    return { curGold, curAmount, updGold: curGold + issuedTotal, updAmount: curAmount };
  }, [balances, fKarigarId, fKarigarType, partyBalance, issuedTotal]);
  const retTotal = useMemo(() => retLines.reduce((s, l) => s + (parseNum(l.weight) ?? 0), 0), [retLines]);

  // Settlement helpers -------------------------------------------------
  function settleProblem(s: SettleState, maxAmount: number): string | null {
    const amount = parseNum(s.amount);
    if (amount === null || Number.isNaN(amount) || amount <= 0) return 'Enter the loss amount being settled (grams).';
    const waive = parseNum(s.waive) ?? 0; const cg = parseNum(s.chargeGold) ?? 0; const ccw = parseNum(s.chargeCashWeight) ?? 0;
    if ([waive, cg, ccw].some(Number.isNaN)) return 'The settlement split values must be numbers.';
    if (waive < 0 || cg < 0 || ccw < 0) return 'The settlement split parts cannot be negative.';
    if (Math.abs(waive + cg + ccw - amount) > 0.0005) {
      return `The three parts must add up to the settled amount: waive ${fmtGold(waive)} + gold ${fmtGold(cg)} + cash ${fmtGold(ccw)} = ${fmtGold(waive + cg + ccw)} g, not ${fmtGold(amount)} g.`;
    }
    if (amount > maxAmount + 0.0005) return `Cannot settle ${fmtGold(amount)} g — only ${fmtGold(maxAmount)} g is unaccounted.`;
    if (ccw > 0 && (parseNum(s.goldRate) === null || Number.isNaN(parseNum(s.goldRate)) || (parseNum(s.goldRate) ?? 0) <= 0)) {
      return 'A gold rate (above zero) is required when part of the loss is charged in cash.';
    }
    return null;
  }
  function settleBody(s: SettleState): Record<string, string> {
    const body: Record<string, string> = {
      amount: String(parseNum(s.amount) ?? 0),
      waive: String(parseNum(s.waive) ?? 0),
      chargeGold: String(parseNum(s.chargeGold) ?? 0),
      chargeCashWeight: String(parseNum(s.chargeCashWeight) ?? 0),
    };
    if (s.goldRate.trim() !== '') body.goldRate = s.goldRate.trim();
    if (s.reason.trim() !== '') body.reason = s.reason.trim();
    return body;
  }
  function settleInputs(s: SettleState, set: (v: SettleState) => void, amountReadOnly = false, onRateEdit?: () => void) {
    return (
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(13rem, 100%), 1fr))', gap: '0 1rem' }}>
        <div className="gv-field">
          <label>Loss settled (g)</label>
          <NumericInput kind="gold" label="Loss settled (g)" value={s.amount} readOnly={amountReadOnly} onChange={(e) => set({ ...s, amount: e.target.value })} placeholder="0.000" style={inputStyle} />
        </div>
        <div className="gv-field">
          <label>Waive (g)</label>
          <NumericInput kind="gold" label="Waive (g)" value={s.waive} onChange={(e) => set({ ...s, waive: e.target.value })} placeholder="0.000" style={inputStyle} />
        </div>
        <div className="gv-field">
          <label>Charge in gold (g)</label>
          <NumericInput kind="gold" label="Charge in gold (g)" value={s.chargeGold} onChange={(e) => set({ ...s, chargeGold: e.target.value })} placeholder="0.000" style={inputStyle} />
          <span className="gv-muted" style={{ fontSize: '0.85rem' }}>Goes back onto the karigar&apos;s material balance as gold he owes.</span>
        </div>
        <div className="gv-field">
          <label>Charge in cash (g of gold)</label>
          <NumericInput kind="gold" label="Charge in cash (g of gold)" value={s.chargeCashWeight} onChange={(e) => set({ ...s, chargeCashWeight: e.target.value })} placeholder="0.000" style={inputStyle} />
        </div>
        <div className="gv-field">
          <label>Gold rate (Rs/g) — for the cash charge</label>
          <NumericInput kind="rate" label="Gold rate (Rs/g) — for the cash charge" value={s.goldRate} onChange={(e) => { set({ ...s, goldRate: e.target.value }); onRateEdit?.(); }} placeholder="0" style={inputStyle} />
          {(parseNum(s.chargeCashWeight) ?? 0) > 0 && (parseNum(s.goldRate) ?? 0) > 0 && (
            <span className="gv-muted" style={{ fontSize: '0.85rem' }}>
              Cash charge = Rs {fmtRs((parseNum(s.chargeCashWeight) ?? 0) * (parseNum(s.goldRate) ?? 0))}.
            </span>
          )}
        </div>
        <div className="gv-field">
          <label>Decision reason</label>
          <input value={s.reason} onChange={(e) => set({ ...s, reason: e.target.value })} placeholder="Why this split was decided" style={inputStyle} />
        </div>
      </div>
    );
  }

  // Job form ------------------------------------------------------------
  function resetForm() {
    setEditingId(null);
    setFKarigarType('employee'); setFKarigarId('');
    setFDate(today()); setFWork(''); setFExpected(''); setFOrderRef(''); setFNarration('');
    setLines([newIssueLine()]);
  }
  async function openEdit(doc: JobRow) {
    setDetailsId(null);
    fail(''); setNotice('');
    try {
      const d = await api<JobDetail>(`/workshop/${doc.id}`);
      setEditingId(d.id);
      setFKarigarType(d.karigar_employee_id ? 'employee' : 'party');
      setFKarigarId(d.karigar_employee_id ?? d.karigar_party_id ?? '');
      setFDate(String(d.doc_date).slice(0, 10));
      setFWork(d.work_description ?? ''); setFExpected(d.expected_return_date ? String(d.expected_return_date).slice(0, 10) : '');
      setFOrderRef(d.linked_order_ref ?? ''); setFNarration(d.narration ?? '');
      setLines(d.lines.length > 0 ? d.lines.map((l) => ({
        key: ++lineKey, productId: l.product_id, purity: String(l.purity), qty: String(l.qty), weight: String(l.weight), source: l.source, saved: true,
      })) : [newIssueLine()]);
      setTab('create'); setView(null); setPostConfirm(null); setReturnFor(null); setCloseFor(null);
      setTimeout(() => karigarTypeRef.current?.focus(), 60);
    } catch (err: any) { fail(err.message); }
  }
  async function toggleDetails(doc: JobRow) {
    setDetailsId(doc.id);
    if (showDeleted) return;
    fail('');
    try {
      setView(await api<JobDetail>(`/workshop/${doc.id}`));
      setPostConfirm(null); setReturnFor(null); setCloseFor(null);
    } catch (err: any) { fail(err.message); }
  }
  async function openReturn(doc: JobRow) {
    fail(''); setNotice('');
    try {
      const d = await api<JobDetail>(`/workshop/${doc.id}`);
      setReturnFor(d);
      setRetDate(today()); setRetLines([newRetLine()]); setRetNarration('');
      setRetSettleOn(false); setRetSettle({ ...EMPTY_SETTLE });
      retRatePrefill.resetPrefill();
      setDetailsId(null);
      setView(null); setPostConfirm(null); setCloseFor(null); setReturnConfirm(false); setCloseConfirm(false);
    } catch (err: any) { fail(err.message); }
  }
  async function openClose(doc: JobRow) {
    fail(''); setNotice('');
    try {
      const d = await api<JobDetail>(`/workshop/${doc.id}`);
      setCloseFor(d);
      setCloseSettle({ ...EMPTY_SETTLE, amount: d.figures.unsettled });
      closeRatePrefill.resetPrefill();
      setDetailsId(null);
      setView(null); setPostConfirm(null); setReturnFor(null); setReturnConfirm(false); setCloseConfirm(false);
    } catch (err: any) { fail(err.message); }
  }

  function validateForm(): Record<string, unknown> | null {
    { const numErrs = numericFieldErrors(); if (numErrs.length) { fail(numErrs.join(' ')); return null; } }
    if (pickerErrorKeys(['form:karigar', ...lines.map((l) => `form:line-${l.key}`)])) { fail('A search field has typed text that is not selected from the list. Select it from the list, or clear it, before saving.'); return null; }
    if (!editingId && !fBranchId) { fail(NO_BRANCH_MESSAGE); return null; }
    if (!fKarigarId) { fail(fKarigarType === 'employee' ? 'Choose the karigar (employee).' : 'Choose the karigar (outside worker / party).'); return null; }
    if (!fDate) { fail('Choose the issue date.'); return null; }
    if (fDate > today()) { fail('The issue date cannot be in the future.'); return null; }
    const complete = lines.filter((l) => l.productId);
    if (complete.length === 0) { fail('Add at least one issued line with a product.'); return null; }
    for (let i = 0; i < complete.length; i++) {
      const l = complete[i];
      const w = parseNum(l.weight);
      if (w === null || Number.isNaN(w) || w <= 0) { fail(`Line ${i + 1}: enter the issued weight (above zero).`); return null; }
      const q = parseNum(l.qty); const p = parseNum(l.purity);
      if ((q !== null && Number.isNaN(q)) || (p !== null && Number.isNaN(p))) { fail(`Line ${i + 1}: quantity and purity must be numbers.`); return null; }
      if (p !== null && (p <= 0 || p > 96)) { fail(`Line ${i + 1}: purity must be greater than 0 and cannot be more than 96.`); return null; }
      if (q !== null && (q < 0 || !Number.isInteger(q))) { fail(`Line ${i + 1}: the quantity must be a whole number, 0 or more.`); return null; }
    }
    const body: Record<string, unknown> = {
      docDate: fDate,
      workDescription: fWork.trim() || undefined,
      expectedReturnDate: fExpected || undefined,
      linkedOrderRef: fOrderRef.trim() || undefined,
      narration: fNarration.trim() || undefined,
      lines: complete.map((l) => ({
        productId: l.productId,
        purity: l.purity.trim() !== '' ? l.purity.trim() : undefined,
        qty: String(parseNum(l.qty) ?? 0),
        weight: String(parseNum(l.weight) ?? 0),
        source: l.source,
      })),
    };
    if (fKarigarType === 'employee') body.karigarEmployeeId = fKarigarId; else body.karigarPartyId = fKarigarId;
    if (!editingId) body.branchId = fBranchId;
    return body;
  }

  async function saveDraft(e?: React.FormEvent) {
    e?.preventDefault();
    const body = validateForm();
    if (!body) return;
    setBusy(true); fail(''); setNotice('');
    try {
      if (editingId) {
        await api(`/workshop/${editingId}`, { method: 'PATCH', body: JSON.stringify(body) });
        notify('Draft job card updated.');
      } else {
        await api('/workshop', { method: 'POST', body: JSON.stringify(body) });
        notify('Draft job card created. It has no number yet — the WJ number is assigned when the material is issued (Post).');
      }
      resetForm(); setTab('existing');
      await reload();
    } catch (err: any) { fail(err.message); } finally { setBusy(false); }
  }

  async function doPost() {
    if (!postConfirm) return;
    setBusy(true); fail(''); setNotice('');
    try {
      const r = await api<any>(`/workshop/${postConfirm.id}/post`, { method: 'POST', body: '{}' });
      setPostConfirm(null); setDetailsId(null);
      notify(`Issued — Job card ${r.companyDocNo ?? ''} · Branch serial ${r.branchSerialNo ?? ''}. The material is now on ${karigarName(postConfirm)}'s balance and stock-sourced lines have left branch stock.`);
      await reload();
    } catch (err: any) { fail(err.message); setPostConfirm(null); await reload(); }
    finally { setBusy(false); }
  }

  async function doReturn() {
    { const numErrs = numericFieldErrors(); if (numErrs.length) { fail(numErrs.join(' ')); return; } }
    if (!returnFor) return;
    if (pickerErrorKeys(retLines.map((l) => `return:line-${l.key}`))) { fail('A search field has typed text that is not selected from the list. Select it from the list, or clear it, before saving.'); return; }
    if (!retDate) { fail('Choose the return date.'); return; }
    if (retDate > today()) { fail('The return date cannot be in the future.'); return; }
    const complete = retLines.filter((l) => l.productId);
    for (let i = 0; i < complete.length; i++) {
      const w = parseNum(complete[i].weight);
      if (w === null || Number.isNaN(w) || w <= 0) { fail(`Return line ${i + 1}: enter the returned weight.`); return; }
      const q = parseNum(complete[i].qty);
      if (q !== null && (Number.isNaN(q) || q < 0 || !Number.isInteger(q))) { fail(`Return line ${i + 1}: the quantity must be a whole number, 0 or more.`); return; }
    }
    const returnedNow = complete.reduce((s, l) => s + (parseNum(l.weight) ?? 0), 0);
    const unaccountedAfter = Number(returnFor.figures.unsettled) - returnedNow;
    if (unaccountedAfter < -0.0005) {
      fail(`This return brings back ${fmtGold(returnedNow)} g but only ${fmtGold(returnFor.figures.unsettled)} g is unaccounted on the job.`);
      return;
    }
    let settle: Record<string, string> | undefined;
    if (retSettleOn) {
      const problem = settleProblem(retSettle, Math.max(0, unaccountedAfter));
      if (problem) { fail(problem); return; }
      settle = settleBody(retSettle);
    }
    setBusy(true); fail(''); setNotice('');
    try {
      const r = await api<any>(`/workshop/${returnFor.id}/returns`, {
        method: 'POST',
        body: JSON.stringify({
          returnDate: retDate,
          lines: complete.map((l) => ({ productId: l.productId, kind: l.kind, qty: String(parseNum(l.qty) ?? 0), weight: String(parseNum(l.weight) ?? 0) })),
          settle,
          narration: retNarration.trim() || undefined,
        }),
      });
      setReturnFor(null);
      notify(`Return posted — ${r.companyDocNo ?? ''} · Branch serial ${r.branchSerialNo ?? ''}. Job status: ${JOB_STATUS[r.jobStatus] ?? r.jobStatus}. Unaccounted now: ${fmtGold(r.figures?.unsettled ?? '0')} g.`);
      await reload();
    } catch (err: any) { fail(err.message); }
    finally { setBusy(false); }
  }

  async function doClose() {
    if (!closeFor) return;
    const unsettled = Number(closeFor.figures.unsettled);
    const body: Record<string, unknown> = {};
    if (unsettled > 0) {
      const problem = settleProblem(closeSettle, unsettled);
      if (problem) { fail(problem); return; }
      if (Math.abs((parseNum(closeSettle.amount) ?? 0) - unsettled) > 0.0005) {
        fail(`To close, the whole unaccounted ${fmtGold(unsettled)} g must be settled as loss.`);
        return;
      }
      body.settle = settleBody(closeSettle);
    }
    setBusy(true); fail(''); setNotice('');
    try {
      await api(`/workshop/${closeFor.id}/close`, { method: 'POST', body: JSON.stringify(body) });
      setCloseFor(null);
      notify('Job closed.');
      await reload();
    } catch (err: any) { fail(err.message); }
    finally { setBusy(false); }
  }

  // Rule 14: validate exactly as doReturn/doClose will, then open the
  // pop-up confirmation; Confirm runs the unchanged handler.
  function confirmReturn() {
    if (!returnFor) return;
    if (!retDate) { fail('Choose the return date.'); return; }
    if (retDate > today()) { fail('The return date cannot be in the future.'); return; }
    const complete = retLines.filter((l) => l.productId);
    for (let i = 0; i < complete.length; i++) {
      const w = parseNum(complete[i].weight);
      if (w === null || Number.isNaN(w) || w <= 0) { fail(`Return line ${i + 1}: enter the returned weight.`); return; }
      const q = parseNum(complete[i].qty);
      if (q !== null && (Number.isNaN(q) || q < 0 || !Number.isInteger(q))) { fail(`Return line ${i + 1}: the quantity must be a whole number, 0 or more.`); return; }
    }
    const returnedNow = complete.reduce((s, l) => s + (parseNum(l.weight) ?? 0), 0);
    const unaccountedAfter = Number(returnFor.figures.unsettled) - returnedNow;
    if (unaccountedAfter < -0.0005) {
      fail(`This return brings back ${fmtGold(returnedNow)} g but only ${fmtGold(returnFor.figures.unsettled)} g is unaccounted on the job.`);
      return;
    }
    if (retSettleOn) {
      const problem = settleProblem(retSettle, Math.max(0, unaccountedAfter));
      if (problem) { fail(problem); return; }
    }
    setError('');
    setReturnConfirm(true);
  }

  function confirmClose() {
    { const numErrs = numericFieldErrors(); if (numErrs.length) { fail(numErrs.join(' ')); return; } }
    if (!closeFor) return;
    const unsettled = Number(closeFor.figures.unsettled);
    if (unsettled > 0) {
      const problem = settleProblem(closeSettle, unsettled);
      if (problem) { fail(problem); return; }
      if (Math.abs((parseNum(closeSettle.amount) ?? 0) - unsettled) > 0.0005) {
        fail(`To close, the whole unaccounted ${fmtGold(unsettled)} g must be settled as loss.`);
        return;
      }
    }
    setError('');
    setCloseConfirm(true);
  }

  async function doDelete(id: string) {
    if (deleteReason.trim().length < 1) { fail('A delete reason is required.'); return; }
    setBusy(true); fail('');
    try {
      await api(`/workshop/${id}`, { method: 'DELETE', body: JSON.stringify({ reason: deleteReason.trim() }) });
      setDeletingId(null); setDeleteReason(''); setDetailsId(null);
      notify('Draft job card deleted (it can be restored from the deleted view).');
      if (editingId === id) { resetForm(); }
      await reload();
    } catch (err: any) { fail(err.message); } finally { setBusy(false); }
  }
  async function restore(id: string) {
    setBusy(true); fail(''); setNotice('');
    try {
      await api(`/workshop/${id}/restore`, { method: 'POST', body: '{}' });
      setDetailsId(null);
      notify('Job card restored.');
      await reload();
    } catch (err: any) { fail(err.message); } finally { setBusy(false); }
  }

  // REQ-139 shortcuts for the job card entry form. While the issue (post)
  // confirmation is open nothing is registered here, so F2 keeps its
  // existing meaning there (the shell clicks the Confirm issue button via
  // data-hotkey="post"); the return/close panels are likewise untouched.
  const jobCardsVisible = sectionVisible(pages, 'workshop.job_cards');
  const jobFormActive = jobCardsVisible && tab === 'create' && !postConfirm && !returnFor && !closeFor;
  function clearLastLine() {
    // A saved-record line is never cleared this way — deleting it needs
    // the maths puzzle (Gold Cast standard).
    setLines((ls) => {
      const last = ls[ls.length - 1];
      if (!last || last.saved) return ls;
      const next = [...ls];
      next[next.length - 1] = { ...newIssueLine(), key: last.key };
      return next;
    });
  }
  function requestRemoveLine(kind: 'issue' | 'return', i: number) {
    setPuzzleAnswer(''); setPuzzleError('');
    const saved = kind === 'issue' && lines[i]?.saved === true;
    setLineDelete({ kind, index: i, puzzle: saved ? newMathsPuzzle() : null });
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
    if (lineDelete.kind === 'issue') setLines((ls) => ls.filter((_, j) => j !== lineDelete.index));
    else setRetLines((ls) => ls.filter((_, j) => j !== lineDelete.index));
    setLineDelete(null); setPuzzleAnswer(''); setPuzzleError('');
  }
  function lineSourceEnter(e: React.KeyboardEvent, isLast: boolean) {
    if (e.key !== 'Enter' || !isLast) return;
    e.preventDefault();
    e.stopPropagation();
    setLines((ls) => [...ls, newIssueLine()]);
    requestAnimationFrame(() => {
      const els = jobFormRef.current?.querySelectorAll<HTMLElement>('[data-issue-product] input');
      els?.[els.length - 1]?.focus();
    });
  }
  // Gold Cast scheme: F2 Save Record, F4 Karigar, F8 Karigar type
  // (first entry field), Esc Clear line, Enter Next field. No F9:
  // no paid settlement on the job card form.
  usePageShortcuts({
    onSave: jobFormActive && !lineDelete ? () => { void saveDraft(); } : undefined,
    saveEnabled: !busy,
    onF4: jobFormActive && !lineDelete ? () => { karigarRef.current?.focus(); } : undefined,
    onF8: jobFormActive && !lineDelete ? () => { karigarTypeRef.current?.focus(); } : undefined,
    onEsc: jobFormActive && !lineDelete ? clearLastLine : undefined,
  });

  // The record's action set (Details excluded), rendered identically
  // in the table row and in the Details pop-up footer.
  function jobActions(d: JobRow) {
    return (
      <>
        {!showDeleted && <PrintButton docType="workshop_job" id={d.id} />}
        {!showDeleted && d.status === 'draft' && (
          <>
            <ActionButton action="edit" onClick={() => void openEdit(d)}>
              Edit
            </ActionButton>
            <ActionButton action="post" disabled={busy} onClick={() => { setPostConfirm(d); setReturnFor(null); setCloseFor(null); }}>
              Issue (Post)
            </ActionButton>
            <ActionButton action="delete" pageKey="workshop.job_cards" onClick={() => { setDeletingId(d.id); setDeleteReason(''); }}>
              Delete
            </ActionButton>
          </>
        )}
        {!showDeleted && (d.status === 'open' || d.status === 'partially_returned') && (
          <>
            <ActionButton action="return" onClick={() => void openReturn(d)}>
              Add return
            </ActionButton>
            <ActionButton action="closeJob" onClick={() => void openClose(d)}>
              Close job
            </ActionButton>
          </>
        )}
        {showDeleted && (
          <ActionButton action="restore" disabled={busy} onClick={() => setRestoring(d)}>
            Restore
          </ActionButton>
        )}
      </>
    );
  }

  const detailsJob = detailsId ? (shownJobs ?? []).find((d) => d.id === detailsId) ?? null : null;

  const retUnaccountedAfter = returnFor ? Number(returnFor.figures.unsettled) - retTotal : 0;
  const existingJobCount = showDeleted ? deletedJobs?.length : jobs?.length;
  function changeJobTab(next: RecordTabKey) {
    setTab(next);
    if (next === 'create') setTimeout(() => karigarTypeRef.current?.focus(), 60);
  }

  // Existing-tab keys (owner scheme): F2 New / F8 Search / Esc Clear
  // search. Gated off while a return/close/details/confirm panel is
  // open, so F2-new never abandons that entry.
  useExistingShortcuts({
    active: jobCardsVisible && tab === 'existing' && !returnFor && !closeFor && !detailsId && !deletingId && !postConfirm && !restoring && !returnConfirm && !closeConfirm,
    onNew: () => changeJobTab('create'),
  });

  return (
    <div>
      {error && <p className="gv-error">{error}</p>}
      {notice && <p style={{ color: 'var(--gv-accent)' }}>{notice}</p>}

      {/* ================= JOB CARDS ================= */}
      {jobCardsVisible && (<>
      <h2>Job Cards (WJ)</h2>
      <RecordTabs
        createLabel="Create New Job Card"
        existingLabel={`Existing Job Cards${existingJobCount !== undefined ? ` (${existingJobCount})` : ''}`}
        active={tab}
        onChange={changeJobTab}
      />
      {jobFormActive && (
        <ShortcutStrip bold separator=" || " keys={[
          { kbd: 'F2', label: 'Save Record' },
          { kbd: 'F4', label: 'Karigar' },
          { kbd: 'F8', label: 'Karigar type' },
          { kbd: 'Esc', label: 'Clear line' },
          { kbd: 'Enter', label: 'Next field' },
        ]} />
      )}

      {/* ================= CREATE TAB ================= */}
      <div style={{ display: tab === 'create' ? undefined : 'none' }}>
      {(
        <form noValidate ref={jobFormRef} onSubmit={saveDraft} onKeyDown={formEnterChain} className="gv-card" style={{ padding: '1.25rem', marginBottom: '1.25rem' }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(16rem, 100%), 1fr))', gap: '0 1rem' }}>
            <div className="gv-field">
              <label>Karigar type</label>
              <select ref={karigarTypeRef} value={fKarigarType} onChange={(e) => { setFKarigarType(e.target.value as 'employee' | 'party'); setFKarigarId(''); }} style={selectStyle}>
                <option value="employee">Employee (in-house karigar)</option>
                <option value="party">Outside worker (party)</option>
              </select>
              <span className="gv-muted" style={{ fontSize: '0.85rem' }}>
                Cash loss charges: an employee&apos;s waits for payroll; a party&apos;s posts to his cash balance.
              </span>
            </div>
            <div className="gv-field">
              <label>Karigar</label>
              <div ref={(el) => { karigarRef.current = el?.querySelector('input') ?? null; }}>
              {fKarigarType === 'employee' ? (
                <SearchSelect
                  ariaLabel="Karigar"
                  placeholder="Select employee…"
                  emptyText="No employee found"
                  value={fKarigarId}
                  options={staff.filter((s) => s.is_active).map((s) => ({ id: s.id, label: s.full_name, searchText: s.full_name }))}
                  onChange={(id) => setFKarigarId(id)}
                  onInvalidChange={markPickerInvalid('form:karigar')}
                />
              ) : (
                <SearchSelect
                  ariaLabel="Karigar"
                  placeholder="Select party…"
                  emptyText="No party found"
                  value={fKarigarId}
                  options={parties.map((p) => ({ id: p.id, label: p.mobile ? `${p.name} - ${p.mobile}` : p.name, searchText: `${p.name} ${p.mobile ?? ''}` }))}
                  onChange={(id) => setFKarigarId(id)}
                  onInvalidChange={markPickerInvalid('form:karigar')}
                />
              )}
              </div>
            </div>
            <div className="gv-field">
              <label>Issue date</label>
              <input type="date" required value={fDate} onChange={(e) => setFDate(e.target.value)} />
            </div>
            <div className="gv-field">
              <label>Expected return date</label>
              <input type="date" value={fExpected} onChange={(e) => setFExpected(e.target.value)} />
            </div>
            <div className="gv-field">
              <label>Work description</label>
              <input value={fWork} onChange={(e) => setFWork(e.target.value)} placeholder="e.g. Make a ring from the cast piece" />
            </div>
            <div className="gv-field">
              <label>Linked order reference</label>
              <input value={fOrderRef} onChange={(e) => setFOrderRef(e.target.value)} placeholder="Optional — customer order this job belongs to" />
            </div>
            <div className="gv-field">
              <label>Narration</label>
              <input value={fNarration} onChange={(e) => setFNarration(e.target.value)} placeholder="Optional note on this job card" />
            </div>
          </div>

          <div className="gv-gc-balcompact" aria-live="polite">
            <div><strong>Balance</strong><span style={{ color: balanceColor(balanceView.curGold) }}>{fmtGold(balanceView.curGold)} g</span><span aria-hidden="true">|</span><span style={{ color: balanceColor(balanceView.curAmount) }}>{fmtRs(balanceView.curAmount)} PKR</span></div>
            <div><strong>Expected</strong><span style={{ color: balanceColor(balanceView.updGold) }}>{fmtGold(balanceView.updGold)} g</span><span aria-hidden="true">|</span><span style={{ color: balanceColor(balanceView.updAmount) }}>{fmtRs(balanceView.updAmount)} PKR</span></div>
          </div>

          <h4 style={{ marginBottom: '0.5rem' }}>Issued lines</h4>
          <div style={{ overflowX: 'auto' }}>
            <div className="gv-table-wrap">
            <table className="gv-table">
              <thead>
                <tr><th>Product</th><th className="gv-num">Purity (of 96)</th><th className="gv-num">Qty</th><th className="gv-num">Weight (g)</th><th>Source</th><th></th></tr>
                <tr className="gv-gc-cart-totals">
                  <th></th><th></th><th></th>
                  <th className="gv-num" aria-label={`Total Weight ${fmtGold(issuedTotal)} g`}>{fmtGold(issuedTotal)} g</th>
                  <th></th><th></th>
                </tr>
              </thead>
              <tbody>
                {lines.map((l, i) => (
                  <tr key={l.key}>
                    <td>
                      <div className="gv-field" style={{ marginBottom: 0 }} data-issue-product>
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
                    <td><NumericInput kind="purity96" label="Purity (of 96)" value={l.purity} onChange={(e) => setLines((ls) => ls.map((x, j) => j === i ? { ...x, purity: e.target.value } : x))} style={inputStyle} placeholder="96" /></td>
                    <td><NumericInput kind="qty" label="Quantity" value={l.qty} onChange={(e) => setLines((ls) => ls.map((x, j) => j === i ? { ...x, qty: e.target.value } : x))} style={inputStyle} placeholder="0.000" /></td>
                    <td><NumericInput kind="weight" label="Weight (g)" value={l.weight} onChange={(e) => setLines((ls) => ls.map((x, j) => j === i ? { ...x, weight: e.target.value } : x))} style={inputStyle} placeholder="0.000" /></td>
                    <td>
                      <select value={l.source} onKeyDown={(e) => lineSourceEnter(e, i === lines.length - 1)} onChange={(e) => setLines((ls) => ls.map((x, j) => j === i ? { ...x, source: e.target.value } : x))} style={selectStyle}>
                        <option value="stock">Branch stock</option>
                        <option value="customer">Customer material</option>
                      </select>
                    </td>
                    <td><ActionButton action="delete" disabled={lines.length === 1} onClick={() => requestRemoveLine('issue', i)}>Delete</ActionButton></td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td><span className="gv-gc-entry2" style={{ display: 'inline-flex' }}><span className="gv-gc-add-field"><ActionButton action="add" noSaveConfirm onClick={() => setLines((ls) => [...ls, newIssueLine()])}>Add</ActionButton></span></span></td>
                  <td colSpan={5} className="gv-muted">“Branch stock” lines leave stock on issue; “customer material” lines do not touch stock.</td>
                </tr>
              </tfoot>
            </table>
            </div>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginTop: '0.5rem' }}>
            <button className="gv-btn" type="submit" disabled={busy} style={{ width: 'auto' }}>
              {busy ? <><VaultWheel size="sm" /> Saving…</> : editingId ? 'Save changes' : 'Create draft'}
            </button>
            <button type="button" className="gv-btn-secondary" onClick={() => { resetForm(); setTab('existing'); }}>Cancel</button>
          </div>
        </form>
      )}
      </div>

      {/* ---------- line delete guard (Gold Cast standard) ---------- */}
      {lineDelete && (lineDelete.kind === 'issue' ? lines[lineDelete.index] : retLines[lineDelete.index]) && (() => {
        const l = lineDelete.kind === 'issue' ? lines[lineDelete.index] : retLines[lineDelete.index];
        const prod = products.find((pr) => pr.id === l.productId);
        const lineText = <><strong>{prod?.name ?? 'this line'}</strong>{l.weight ? <> — Weight <strong>{fmtGold(l.weight)} g</strong></> : null}</>;
        return (
          <ConfirmDialog
            title={lineDelete.puzzle ? 'Saved line — solve to delete' : 'Delete this line?'}
            onCancel={() => { setLineDelete(null); setPuzzleAnswer(''); setPuzzleError(''); }}
          >
            {lineDelete.puzzle ? (
              <>
                <p style={{ margin: '0 0 0.7rem' }}>This line is from the saved record: {lineText}. Solve the maths puzzle to delete it.</p>
                <div className="gv-field" style={{ marginBottom: '0.5rem' }}>
                  <label htmlFor="gv-ws-puzzle">What is {lineDelete.puzzle.a} {lineDelete.puzzle.op} {lineDelete.puzzle.b}?</label>
                  <input
                    id="gv-ws-puzzle"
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
            { label: 'In progress', value: rows.filter((r) => r.status === 'open' || r.status === 'partially_returned').length, tone: 'startWork' },
            { label: 'Overdue', value: rows.filter((r) => r.is_overdue).length, tone: 'suspend' },
            { label: 'Issued today', value: `${fmtGold(sum(live.filter(isToday), (r) => r.total_issued))} g` },
            { label: 'Drafts pending', value: rows.filter((r) => r.status === 'draft').length, tone: 'edit', onClick: () => setStatusFilter('draft') },
            { label: 'This month', value: live.filter((r) => String(r.doc_date).slice(0, 7) === m).length },
            ...(showDeleted && deletedJobs?.length ? [{ label: 'Deleted', value: deletedJobs.length, tone: 'delete' as const }] : []),
          ]} />;
        })()}
      <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap', marginBottom: '1rem' }}>
        <h3 className="gv-visually-hidden">{showDeleted ? 'Deleted job cards' : 'Existing job cards'}</h3>
        <span style={{ flex: 1 }} />
        {!showDeleted && (
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} style={{ ...selectStyle, width: 'auto' }} aria-label="Status filter">
            <option value="">All statuses</option>
            <option value="draft">Draft</option>
            <option value="open">Open</option>
            <option value="partially_returned">Partly returned</option>
            <option value="completed">Completed</option>
            <option value="closed">Closed</option>
          </select>
        )}
        <ShowDeletedToggle
          showDeleted={showDeleted}
          noun="job cards"
          onToggle={() => { setShowDeleted((value) => !value); setDetailsId(null); setDeletingId(null); setPostConfirm(null); setReturnFor(null); setCloseFor(null); }}
        />
      </div>

      {shownJobs === null && <ListLoading />}
      {shownJobs !== null && shownJobs.length === 0 && (
        <ListEmpty>{showDeleted ? 'No deleted job cards.' : 'No job cards match this filter yet.'}</ListEmpty>
      )}
      {shownJobs !== null && shownJobs.length > 0 && (
        <>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem 0.75rem', alignItems: 'center' }}>
            <div style={{ flex: '1 1 16rem', minWidth: 0 }}>
              <RecordPagerBar pager={jobsPager} noun="job cards" />
            </div>
            <ListExportButtons
              title={showDeleted ? 'Deleted job cards' : 'Existing job cards'}
              pageKey="workshop.job_cards"
              rows={jobsPager.filteredRows}
              criteria={[
                jobsPager.query.trim() && `Search: "${jobsPager.query.trim()}"`,
                !showDeleted && statusFilter && `Status: ${JOB_STATUS[statusFilter] ?? statusFilter}`,
                showDeleted && 'Deleted records',
              ].filter(Boolean).join(' · ') || undefined}
              columns={[
                { header: 'Document', value: (d) => d.company_doc_no ?? 'Draft', width: 18 },
                { header: 'Branch Serial', value: (d) => d.branch_serial_no, width: 16 },
                { header: 'Date', value: (d) => d.doc_date, kind: 'date', width: 13 },
                { header: 'Karigar', value: (d) => karigarName(d), width: 26 },
                { header: 'Type', value: (d) => d.karigar_employee_id ? 'Employee' : 'Outside worker', width: 16 },
                { header: 'Work description', value: (d) => d.work_description, width: 30 },
                { header: 'Status', value: (d) => showDeleted ? 'Deleted' : `${JOB_STATUS[d.status] ?? d.status}${d.is_overdue ? ' · Overdue' : ''}`, width: 24 },
                { header: 'Issued (g)', value: (d) => d.total_issued, kind: 'gold', total: true, width: 15 },
                { header: 'Returned (g)', value: (d) => d.returned_total ?? null, kind: 'gold', total: true, width: 16 },
                { header: 'Settled loss (g)', value: (d) => d.settled_total ?? null, kind: 'gold', total: true, width: 18 },
                { header: 'Unaccounted (g)', value: (d) => d.status === 'draft' ? null : Number(d.total_issued) - Number(d.returned_total ?? 0) - Number(d.settled_total ?? 0), kind: 'gold', total: true, width: 18 },
              ]}
            />
          </div>
          <div className="gv-table-wrap">
            <table className="gv-table" style={{ width: '100%' }}>
              <thead>
                <tr><th>Document</th><th>Karigar</th><th>Status</th><th className="gv-num">Issued (g)</th><th className="gv-num">Returned (g)</th><th className="gv-num">Settled loss (g)</th><th className="gv-num">Unaccounted (g)</th><th>Action</th></tr>
              </thead>
              <tbody>
                {jobsPager.pageRows.map((d) => {
                  const unaccounted = Number(d.total_issued) - Number(d.returned_total ?? 0) - Number(d.settled_total ?? 0);
                  return (
                    <Fragment key={d.id}>
                      <tr>
                        <td>
                          <strong>{d.company_doc_no ?? 'Draft'}</strong>
                          <br />
                          <span className="gv-muted">{[d.branch_serial_no, fmtDate(d.doc_date)].filter(Boolean).join(' · ')}</span>
                        </td>
                        <td>
                          <strong>{karigarName(d)}</strong>
                          <br />
                          <span className="gv-muted">{d.karigar_employee_id ? 'Employee' : 'Outside worker'}{d.work_description ? ` · ${d.work_description}` : ''}</span>
                        </td>
                        <td>
                          {showDeleted
                            ? <DeletedBadge />
                            : <ToneBadge tone={d.status === 'open' || d.status === 'completed' ? 'ok' : 'muted'}>{JOB_STATUS[d.status] ?? d.status}</ToneBadge>}
                          {d.is_overdue && !showDeleted && <><br /><ToneBadge tone="danger">Overdue — expected {fmtDate(d.expected_return_date)}</ToneBadge></>}
                        </td>
                        <td className="gv-num">{fmtGold(d.total_issued)}</td>
                        <td className="gv-num">{fmtGold(d.returned_total)}</td>
                        <td className="gv-num">{fmtGold(d.settled_total)}</td>
                        <td className="gv-num">{d.status === 'draft' ? '—' : fmtGold(unaccounted)}</td>
                        <td>
                          {deletingId === d.id ? (
                            <InlineDeleteConfirm
                              impact={`Delete this draft job card — issued ${fmtGold(d.total_issued)} g to ${karigarName(d)}. Nothing has been issued yet, so no balances change.`}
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
                              {jobActions(d)}
                            </ActionStack>
                          )}
                        </td>
                      </tr>
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}


      {detailsJob && (
        <DetailsDialog
          wide
          title={detailsJob.company_doc_no ?? 'Draft'}
          badge={<>
            {showDeleted
              ? <DeletedBadge />
              : <ToneBadge tone={detailsJob.status === 'open' || detailsJob.status === 'completed' ? 'ok' : 'muted'}>{JOB_STATUS[detailsJob.status] ?? detailsJob.status}</ToneBadge>}
            {detailsJob.is_overdue && !showDeleted && <ToneBadge tone="danger">Overdue — expected {fmtDate(detailsJob.expected_return_date)}</ToneBadge>}
          </>}
          onClose={() => setDetailsId(null)}
          actions={jobActions(detailsJob)}
        >
                          {showDeleted ? (
                            <div style={{ display: 'flex', gap: '0.5rem 1.25rem', flexWrap: 'wrap' }}>
                              <span><span className="gv-muted">Karigar: </span>{karigarName(detailsJob)}</span>
                              <span><span className="gv-muted">Date: </span>{fmtDate(detailsJob.doc_date)}</span>
                              <span><span className="gv-muted">Issued: </span>{fmtGold(detailsJob.total_issued)} g</span>
                              {detailsJob.delete_reason && <span><span className="gv-muted">Delete reason: </span>{detailsJob.delete_reason}</span>}
                            </div>
                          ) : view && view.id === detailsJob.id ? (
                            <>
<p className="gv-muted" style={{ margin: '0.35rem 0' }}>
            Issued {fmtDate(view.doc_date)}
            {view.expected_return_date && <> · Expected back {fmtDate(view.expected_return_date)}</>}
            {view.work_description && <> · Work: {view.work_description}</>}
            {view.linked_order_ref && <> · Order ref: {view.linked_order_ref}</>}
            {view.status !== 'draft' && <> · Company document no. {view.company_doc_no ?? '—'} · Branch serial {view.branch_serial_no ?? '—'}</>}
          </p>
          <div style={{ overflowX: 'auto' }}>
            <div className="gv-table-wrap">
            <table className="gv-table">
              <thead><tr><th>Issued product</th><th className="gv-num">Purity /96</th><th className="gv-num">Qty</th><th className="gv-num">Weight (g)</th><th>Source</th></tr></thead>
              <tbody>
                {view.lines.map((l) => (
                  <tr key={l.id}>
                    <td>{l.product_name}{l.product_sku ? <span className="gv-muted"> — {l.product_sku}</span> : ''}</td>
                    <td className="gv-num">{fmtGold(l.purity)}</td>
                    <td className="gv-num">{fmtQty(l.qty)}</td>
                    <td className="gv-num">{fmtGold(l.weight)}</td>
                    <td>{l.source === 'customer' ? 'Customer material' : 'Branch stock'}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr><td><strong>Total issued</strong></td><td></td><td></td><td className="gv-num"><strong>{fmtGold(view.total_issued)}</strong></td><td></td></tr>
              </tfoot>
            </table>
            </div>
          </div>

          <p style={{ borderLeft: '0.25rem solid var(--gv-accent)', padding: '0.5rem 0.75rem', background: 'var(--gv-bg)', marginTop: '1rem' }}>
            <strong>Figures</strong> — Issued: {fmtGold(view.total_issued)} g · Returned: {fmtGold(view.figures.returned)} g ·
            Settled loss: {fmtGold(view.figures.settledLoss)} g (of which charged back in gold: {fmtGold(view.figures.chargedGold)} g ·
            excess over expected wastage recorded: {fmtGold(view.figures.excessRecorded)} g) ·{' '}
            <strong>Unaccounted: {fmtGold(view.figures.unsettled)} g</strong>.
          </p>

          <h4 style={{ marginBottom: '0.5rem' }}>Returns (WR)</h4>
          {view.returns.length === 0 && <p className="gv-muted">No returns yet.</p>}
          {view.returns.map((r) => (
            <div key={r.id} style={{ border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)', padding: '0.75rem 1rem', marginBottom: '0.75rem' }}>
              <p style={{ margin: '0 0 0.35rem' }}>
                <strong>{r.company_doc_no ?? '—'}</strong> <span className="gv-muted">{r.branch_serial_no ?? ''}</span> · {fmtDate(r.return_date)} ·{' '}
                <PrintButton docType="workshop_return" id={r.id} /> ·
                Returned <strong>{fmtGold(r.total_returned)} g</strong>
                {Number(r.settled_loss) > 0 && (
                  <> · Settled loss <strong>{fmtGold(r.settled_loss)} g</strong> — waived {fmtGold(r.waived_loss)} g · charged in gold {fmtGold(r.charged_gold)} g ·
                  charged in cash {fmtGold(r.charged_cash_weight)} g{Number(r.charged_cash_amount) > 0 && <> = Rs {fmtRs(r.charged_cash_amount)} at Rs {fmtRs(r.charge_gold_rate)}/g</>}
                  {r.expected_loss !== null && <> · Expected wastage {fmtGold(r.expected_loss)} g · Excess {fmtGold(r.excess_loss)} g</>}
                  {r.decision_reason && <> · Reason: {r.decision_reason}</>}
                  </>
                )}
              </p>
              {r.lines.length > 0 && (
                <div className="gv-table-wrap">
                <table className="gv-table">
                  <thead><tr><th>Product</th><th>Kind</th><th className="gv-num">Qty</th><th className="gv-num">Weight (g)</th></tr></thead>
                  <tbody>
                    {r.lines.map((l) => (
                      <tr key={l.id}>
                        <td>{l.product_name}</td>
                        <td>{l.kind === 'extra' ? 'Extra material' : 'Finished piece'}</td>
                        <td className="gv-num">{fmtQty(l.qty)}</td>
                        <td className="gv-num">{fmtGold(l.weight)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                </div>
              )}
              {r.narration && <p className="gv-muted" style={{ margin: '0.35rem 0 0' }}>Narration: {r.narration}</p>}
            </div>
          ))}
          {view.narration && <p style={{ margin: '0.5rem 0 0' }}>Narration: {view.narration}</p>}
                            </>
                          ) : (
                            <WaitState size="md" />
                          )}
                        
        </DetailsDialog>
      )}

      {/* issue (post) confirmation */}
      {postConfirm && (
        <ConfirmDialog title="Issue this job card?" onCancel={() => setPostConfirm(null)}>
          <p style={{ margin: '0.25rem 0' }}>
            Karigar: <strong>{karigarName(postConfirm)}</strong> · Date: <strong>{fmtDate(postConfirm.doc_date)}</strong> ·{' '}
            Issued: <strong>{fmtGold(postConfirm.total_issued)} g</strong>
            {postConfirm.work_description && <> · Work: {postConfirm.work_description}</>}
          </p>
          <p className="gv-muted" style={{ margin: '0.25rem 0' }}>
            Issuing cannot be undone — material comes back through Returns (WR) and any loss is settled by decision.
          </p>
          <div className="gv-dialog-actions" style={{ marginTop: '0.75rem' }}>
            <button data-hotkey="post" className="gv-btn" style={{ width: 'auto' }} disabled={busy} onClick={doPost}>{busy ? <><VaultWheel size="sm" /> Issuing…</> : 'Confirm issue'}</button>
            <button className="gv-btn-secondary" disabled={busy} onClick={() => setPostConfirm(null)}>Cancel</button>
          </div>
        </ConfirmDialog>
      )}

      {restoring && (
        <ConfirmAction
          title="Restore this job card?"
          impact={`Draft job card for ${karigarName(restoring)} · Date ${fmtDate(restoring.doc_date)} · Issued ${fmtGold(restoring.total_issued)} g returns to the list as a draft. Nothing has been issued yet, so no balances change.`}
          confirmLabel="Restore"
          busyLabel="Restoring…"
          busy={busy}
          onConfirm={() => { const id = restoring.id; setRestoring(null); void restore(id); }}
          onCancel={() => setRestoring(null)}
        />
      )}

      {/* return panel */}
      {returnFor && (
        <div style={{ border: '1px solid var(--gv-accent)', borderRadius: 'var(--gv-radius)', padding: '1rem', marginTop: '1rem' }}>
          <h4 style={{ marginTop: 0 }}>Add a return (WR) to {returnFor.company_doc_no ?? 'this job'}</h4>
          <p className="gv-muted" style={{ margin: '0.25rem 0' }}>
            Karigar: <strong style={{ color: 'var(--gv-ink)' }}>{karigarName(returnFor)}</strong> · Issued {fmtGold(returnFor.total_issued)} g ·
            Returned so far {fmtGold(returnFor.figures.returned)} g · Settled loss {fmtGold(returnFor.figures.settledLoss)} g ·{' '}
            <strong style={{ color: 'var(--gv-ink)' }}>Unaccounted {fmtGold(returnFor.figures.unsettled)} g</strong>.
          </p>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(16rem, 100%), 1fr))', gap: '0 1rem', marginTop: '0.5rem' }}>
            <div className="gv-field">
              <label>Return date</label>
              <input type="date" value={retDate} onChange={(e) => setRetDate(e.target.value)} />
            </div>
            <div className="gv-field">
              <label>Narration</label>
              <input value={retNarration} onChange={(e) => setRetNarration(e.target.value)} placeholder="Optional note on this return" />
            </div>
          </div>
          <div style={{ overflowX: 'auto' }}>
            <div className="gv-table-wrap">
            <table className="gv-table">
              <thead>
                <tr><th>Returned product</th><th>Kind</th><th className="gv-num">Qty</th><th className="gv-num">Weight (g)</th><th></th></tr>
                <tr className="gv-gc-cart-totals">
                  <th></th><th></th><th></th>
                  <th className="gv-num" aria-label={`Total Weight ${fmtGold(retTotal)} g`}>{fmtGold(retTotal)} g</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {retLines.map((l, i) => (
                  <tr key={l.key}>
                    <td>
                      <div className="gv-field" style={{ marginBottom: 0 }} onKeyDown={pickerEnterNext}>
                        <SearchSelect
                          ariaLabel="Returned product"
                          placeholder="Select product…"
                          emptyText="No product found"
                          value={l.productId}
                          options={products.map((p) => ({ id: p.id, label: p.sku ? `${p.sku} - ${p.name}` : p.name, searchText: `${p.sku ?? ''} ${p.name}` }))}
                          onChange={(id) => setRetLines((ls) => ls.map((x, j) => j === i ? { ...x, productId: id } : x))}
                          onInvalidChange={markPickerInvalid(`return:line-${l.key}`)}
                        />
                      </div>
                    </td>
                    <td>
                      <select value={l.kind} onChange={(e) => setRetLines((ls) => ls.map((x, j) => j === i ? { ...x, kind: e.target.value } : x))} style={selectStyle}>
                        <option value="finished">Finished piece</option>
                        <option value="extra">Extra material</option>
                      </select>
                    </td>
                    <td><NumericInput kind="qty" label="Quantity" value={l.qty} onChange={(e) => setRetLines((ls) => ls.map((x, j) => j === i ? { ...x, qty: e.target.value } : x))} style={inputStyle} placeholder="0.000" /></td>
                    <td><NumericInput kind="weight" label="Weight (g)" value={l.weight} onChange={(e) => setRetLines((ls) => ls.map((x, j) => j === i ? { ...x, weight: e.target.value } : x))} style={inputStyle} placeholder="0.000" /></td>
                    <td><ActionButton action="delete" disabled={retLines.length === 1} onClick={() => requestRemoveLine('return', i)}>Delete</ActionButton></td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td><span className="gv-gc-entry2" style={{ display: 'inline-flex' }}><span className="gv-gc-add-field"><ActionButton action="add" noSaveConfirm onClick={() => setRetLines((ls) => [...ls, newRetLine()])}>Add</ActionButton></span></span></td>
                  <td colSpan={4}></td>
                </tr>
              </tfoot>
            </table>
            </div>
          </div>
          <p style={{ margin: '0.5rem 0 0' }}>
            Unaccounted after this return: <strong>{fmtGold(Math.max(0, retUnaccountedAfter))} g</strong>
            {retUnaccountedAfter < -0.0005 && <span style={{ color: 'var(--gv-danger)' }}> — this return brings back more than is unaccounted and will be refused.</span>}
          </p>

          <label style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', cursor: 'pointer', marginTop: '0.75rem' }}>
            <input type="checkbox" checked={retSettleOn} onChange={(e) => setRetSettleOn(e.target.checked)} />
            Also settle loss with this return (an authorised decision — requires the loss-charging right)
          </label>
          {retSettleOn && (
            <div style={{ border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)', padding: '0.75rem 1rem', marginTop: '0.5rem' }}>
              <p className="gv-muted" style={{ marginTop: 0 }}>
                Nothing is charged automatically — the split below is your decision, and the three parts must
                add up to the settled amount.
                {returnFor.karigar_employee_id
                  ? ' A cash charge on an employee karigar becomes a pending charge for payroll.'
                  : ' A cash charge on an outside worker posts to his party cash balance.'}
              </p>
              {settleInputs(retSettle, setRetSettle, false, retRatePrefill.markEdited)}
            </div>
          )}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginTop: '0.75rem' }}>
            <button className="gv-btn" style={{ width: 'auto' }} disabled={busy} onClick={confirmReturn}>{busy ? <><VaultWheel size="sm" /> Posting return…</> : 'Confirm — post the Return'}</button>
            <button className="gv-btn-secondary" disabled={busy} onClick={() => setReturnFor(null)}>Cancel</button>
          </div>
        </div>
      )}

      {/* close panel */}
      {closeFor && (
        <div style={{ border: '1px solid var(--gv-accent)', borderRadius: 'var(--gv-radius)', padding: '1rem', marginTop: '1rem' }}>
          <h4 style={{ marginTop: 0 }}>Close job {closeFor.company_doc_no ?? ''}?</h4>
          <p style={{ margin: '0.25rem 0' }}>
            Karigar: <strong>{karigarName(closeFor)}</strong> · Issued {fmtGold(closeFor.total_issued)} g · Returned {fmtGold(closeFor.figures.returned)} g ·
            Settled loss {fmtGold(closeFor.figures.settledLoss)} g · Charged back in gold {fmtGold(closeFor.figures.chargedGold)} g.
          </p>
          {Number(closeFor.figures.unsettled) > 0 ? (
            <>
              <p style={{ margin: '0.25rem 0' }}>
                <strong>{fmtGold(closeFor.figures.unsettled)} g is still unaccounted.</strong> A job cannot close
                while material is unaccounted — settle the whole remainder as loss now, by decision:
              </p>
              {settleInputs(closeSettle, setCloseSettle, true, closeRatePrefill.markEdited)}
            </>
          ) : (
            <p className="gv-muted" style={{ margin: '0.25rem 0' }}>
              Nothing is unaccounted — the job can close without a settlement.
              {Number(closeFor.figures.chargedGold) > 0 && <> The karigar still owes {fmtGold(closeFor.figures.chargedGold)} g charged back in gold.</>}
            </p>
          )}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginTop: '0.75rem' }}>
            <button className="gv-btn" style={{ width: 'auto' }} disabled={busy} onClick={confirmClose}>{busy ? <><VaultWheel size="sm" /> Closing…</> : 'Confirm close'}</button>
            <button className="gv-btn-secondary" disabled={busy} onClick={() => setCloseFor(null)}>Cancel</button>
          </div>
        </div>
      )}

      {returnConfirm && returnFor && (
        <ConfirmAction
          title="Post this Return?"
          impact={`Return to ${returnFor.company_doc_no ?? 'this job'} (${karigarName(returnFor)}) dated ${fmtDate(retDate)} — returning ${fmtGold(retTotal)} g; unaccounted after this return: ${fmtGold(Math.max(0, retUnaccountedAfter))} g.${retSettleOn ? ` Loss settlement of ${fmtGold(parseNum(retSettle.amount) ?? 0)} g: waive ${fmtGold(parseNum(retSettle.waive) ?? 0)} g, charge in gold ${fmtGold(parseNum(retSettle.chargeGold) ?? 0)} g, charge in cash ${fmtGold(parseNum(retSettle.chargeCashWeight) ?? 0)} g${retSettle.goldRate ? ` at Rs ${fmtRs(retSettle.goldRate)}` : ''}.` : ''}`}
          confirmLabel="Confirm — post the Return"
          busyLabel="Posting return…"
          busy={busy}
          onConfirm={() => { setReturnConfirm(false); void doReturn(); }}
          onCancel={() => setReturnConfirm(false)}
        />
      )}
      {closeConfirm && closeFor && (
        <ConfirmAction
          title={`Close job ${closeFor.company_doc_no ?? ''}?`}
          impact={`${karigarName(closeFor)} — issued ${fmtGold(closeFor.total_issued)} g, returned ${fmtGold(closeFor.figures.returned)} g, settled loss ${fmtGold(closeFor.figures.settledLoss)} g.${Number(closeFor.figures.unsettled) > 0 ? ` The remaining unaccounted ${fmtGold(closeFor.figures.unsettled)} g is settled as loss: waive ${fmtGold(parseNum(closeSettle.waive) ?? 0)} g, charge in gold ${fmtGold(parseNum(closeSettle.chargeGold) ?? 0)} g, charge in cash ${fmtGold(parseNum(closeSettle.chargeCashWeight) ?? 0)} g${closeSettle.goldRate ? ` at Rs ${fmtRs(closeSettle.goldRate)}` : ''}.` : ' Nothing is unaccounted.'}${Number(closeFor.figures.chargedGold) > 0 ? ` The karigar still owes ${fmtGold(closeFor.figures.chargedGold)} g charged back in gold.` : ''}`}
          confirmLabel="Confirm close"
          busyLabel="Closing…"
          busy={busy}
          onConfirm={() => { setCloseConfirm(false); void doClose(); }}
          onCancel={() => setCloseConfirm(false)}
        />
      )}

      </div>

      {/* ================= KARIGAR BALANCES ================= */}
      </>)}
      {sectionVisible(pages, 'workshop.karigar_balances') && (<>
      <h2 style={{ marginTop: '2rem' }}>Karigar Balances</h2>
      {balances === null && <WaitState size="md" />}
      {balances !== null && balances.length === 0 && <p className="gv-muted">No karigar balances yet.</p>}
      {balances !== null && balances.length > 0 && (
        <>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem 0.75rem', alignItems: 'center' }}>
          <div style={{ flex: '1 1 16rem', minWidth: 0 }}>
            <RecordPagerBar pager={balancesPager} noun="balances" />
          </div>
          <ListExportButtons
            title={'Karigar Balances'}
            pageKey="workshop.karigar_balances"
            rows={balancesPager.filteredRows}
            criteria={[
              balancesPager.query.trim() && `Search: "${balancesPager.query.trim()}"`,
            ].filter(Boolean).join(' · ') || undefined}
            columns={[
              { header: 'Karigar', value: (b) => b.employee_name ?? b.party_name ?? null, width: 28 },
              { header: 'Type', value: (b) => b.employee_id ? 'Employee' : 'Outside worker', width: 16 },
              { header: 'Gold with karigar (g)', value: (b) => b.gold_balance, kind: 'gold', total: true, width: 22 },
            ]}
          />
        </div>
        <div style={{ overflowX: 'auto' }}>
          <div className="gv-table-wrap">
          <table className="gv-table">
            <thead><tr><th>Karigar</th><th>Type</th><th className="gv-num">Gold with karigar (g)</th></tr></thead>
            <tbody>
              {balancesPager.pageRows.map((b) => (
                <tr key={b.id}>
                  <td>{b.employee_name ?? b.party_name ?? '—'}</td>
                  <td>{b.employee_id ? 'Employee' : 'Outside worker'}</td>
                  <td className="gv-num">{fmtGold(b.gold_balance)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </div>
        </>
      )}

      {/* ================= PENDING CHARGES ================= */}
      </>)}
      {sectionVisible(pages, 'workshop.charges') && (<>
      <h2 style={{ marginTop: '2rem' }}>Pending Workshop Charges</h2>
      {charges === null && <WaitState size="md" />}
      {charges !== null && charges.length === 0 && <p className="gv-muted">No pending charges.</p>}
      {charges !== null && charges.length > 0 && (
        <>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem 0.75rem', alignItems: 'center' }}>
          <div style={{ flex: '1 1 16rem', minWidth: 0 }}>
            <RecordPagerBar pager={chargesPager} noun="charges" />
          </div>
          <ListExportButtons
            title={'Pending Workshop Charges'}
            pageKey="workshop.charges"
            rows={chargesPager.filteredRows}
            criteria={[
              chargesPager.query.trim() && `Search: "${chargesPager.query.trim()}"`,
            ].filter(Boolean).join(' · ') || undefined}
            columns={[
              { header: 'Employee', value: (c) => c.full_name, width: 28 },
              { header: 'Job', value: (c) => c.job_no, width: 18 },
              { header: 'Charge (Rs)', value: (c) => c.amount, kind: 'money', total: true, width: 16 },
              { header: 'At gold rate (Rs/g)', value: (c) => c.gold_rate, kind: 'money', width: 19 },
              { header: 'Charged on', value: (c) => c.created_at, kind: 'date', width: 13 },
            ]}
          />
        </div>
        <div style={{ overflowX: 'auto' }}>
          <div className="gv-table-wrap">
          <table className="gv-table">
            <thead><tr><th>Employee</th><th>Job</th><th className="gv-num">Charge (Rs)</th><th className="gv-num">At gold rate (Rs/g)</th><th>Charged on</th></tr></thead>
            <tbody>
              {chargesPager.pageRows.map((c) => (
                <tr key={c.id}>
                  <td>{c.full_name}</td>
                  <td>{c.job_no ?? '—'}</td>
                  <td className="gv-num">{fmtRs(c.amount)}</td>
                  <td className="gv-num">{fmtRs(c.gold_rate)}</td>
                  <td>{fmtDate(c.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </div>
        </>
      )}

      {/* ================= LOSS ENTRIES ================= */}
      </>)}
      {sectionVisible(pages, 'workshop.loss_entries') && (<>
      <h2 style={{ marginTop: '2rem' }}>Workshop Loss Entries</h2>
      {lossEntries === null && <WaitState size="md" />}
      {lossEntries !== null && lossEntries.length === 0 && <p className="gv-muted">No loss has been settled yet.</p>}
      {lossEntries !== null && lossEntries.length > 0 && (
        <>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem 0.75rem', alignItems: 'center' }}>
          <div style={{ flex: '1 1 16rem', minWidth: 0 }}>
            <RecordPagerBar pager={lossPager} noun="loss entries" />
          </div>
          <ListExportButtons
            title={'Workshop Loss Entries'}
            pageKey="workshop.loss_entries"
            rows={lossPager.filteredRows}
            criteria={[
              lossPager.query.trim() && `Search: "${lossPager.query.trim()}"`,
            ].filter(Boolean).join(' · ') || undefined}
            columns={[
              { header: 'Job', value: (l) => l.job_no, width: 18 },
              { header: 'Purity /96', value: (l) => l.purity, kind: 'decimal', width: 13 },
              { header: 'Loss (g)', value: (l) => l.loss_weight, kind: 'gold', total: true, width: 15 },
              { header: 'Excess (g)', value: (l) => l.excess_loss, kind: 'gold', total: true, width: 15 },
              { header: 'Decision', value: (l) => DECISION_LABEL[l.decision] ?? l.decision, width: 20 },
              { header: 'Settled on', value: (l) => l.created_at, kind: 'date', width: 13 },
            ]}
          />
        </div>
        <div style={{ overflowX: 'auto' }}>
          <div className="gv-table-wrap">
          <table className="gv-table">
            <thead><tr><th>Job</th><th className="gv-num">Purity /96</th><th className="gv-num">Loss (g)</th><th className="gv-num">Excess (g)</th><th>Decision</th><th>Settled on</th></tr></thead>
            <tbody>
              {lossPager.pageRows.map((l) => (
                <tr key={l.id}>
                  <td>{l.job_no ?? '—'}</td>
                  <td className="gv-num">{fmtGold(l.purity)}</td>
                  <td className="gv-num">{fmtGold(l.loss_weight)}</td>
                  <td className="gv-num">{fmtGold(l.excess_loss)}</td>
                  <td>{DECISION_LABEL[l.decision] ?? l.decision}</td>
                  <td>{fmtDate(l.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </div>
        </>
      )}
      </>)}
    </div>
  );
}
