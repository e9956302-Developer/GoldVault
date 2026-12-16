'use client';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { useRecordPager, RecordPagerBar } from '@/components/record-pager';
import { ListExportButtons } from '@/components/list-export-buttons';
import { formEnterChain, usePageShortcuts } from '@/components/use-page-shortcuts';
import { useExistingShortcuts } from '@/components/employee-shortcuts';
import { ShortcutStrip, type StripKey } from '@/components/shortcut-strip';
import { useCompanyPages, sectionVisible } from '@/components/use-company-pages';
import { RecordTabs, type RecordTabKey } from '@/components/record-tabs';
import { SummaryStrip, type SummaryItem } from '@/components/summary-strip';
import {
  ActionButton, ActionStack, ConfirmAction, ConfirmDialog, DeletedBadge, DetailsDialog,
  InlineDeleteConfirm, ListEmpty, ListLoading,
  ShowDeletedToggle, ToneBadge,
} from '@/components/record-actions';
import { NumericInput } from '@/components/numeric-input';
import { SearchSelect } from '@/components/search-select';
import { numericFieldErrors } from '@/lib/numeric';
import { VaultWheel, WaitState } from '@/components/vault-wheel';

// HR & Payroll (spec sections 6.1-6.5). Employee accounts themselves are
// managed under Company Admin -> Staff; this screen is the money side:
//   - Salary setup: salary_history entries with effective dates (increments).
//   - Attendance: manual day entries + CSV import by employee code, monthly
//     counts summary, and month locks (a locked month rejects edits; final-
//     ising payroll locks the month automatically). The API exposes only the
//     monthly counts — there is no day-by-day read endpoint — so entries are
//     written through the entry form and reviewed as monthly counts.
//   - Advances (ADV): draft -> post. A posted advance has NO Return; it is
//     settled manually at payroll — the operator chooses each month's
//     deduction. There is no instalment schedule by design.
//   - Bonuses: 'immediate' pays out of a counter session at entry (choosing
//     a session pays and locks the bonus); 'with_salary' waits and is
//     consumed by the payroll of its month. Paid bonuses cannot be edited.
//   - Payroll (PAY): one document per branch+month. Prepare computes lines
//     from salary + attendance; draft lines stay editable (advance deduction
//     typed per employee); finalise pays the total net out of a counter
//     session and locks the month. Unfinalise needs the HR override right
//     and the original session still open.

interface Branch { id: string; name: string; code: string; is_opened: boolean }
interface StaffBranch { id: string; name: string }
interface StaffOpt {
  id: string; full_name: string; is_active: boolean;
  home_branch_id: string | null; branches: StaffBranch[];
  pay_method?: string | null; employee_code?: string | null;
  roles?: { id: string; name: string }[];
}
interface CounterRow { id: string; branch_id: string; name: string; open_session_id: string | null; opened_at: string | null }

interface SalaryRow {
  id: string; monthly_salary: string; effective_from: string; note: string | null; created_at: string;
  deleted_at?: string | null; delete_reason?: string | null; is_current?: boolean;
}
// One row of the all-employees Salary Setup table (plan §1), normalised
// from GET /hr/salary/overview rows.
interface SalaryOverviewRow {
  employeeId: string; fullName: string; branchId: string | null; branchName: string;
  roleName: string; currentSalary: number | null; effectiveFrom: string | null;
  lastIncrementRs: number | null; lastIncrementPct: number | null;
}
interface AttSummaryRow {
  employeeId: string; fullName: string;
  present: number; absent: number; leavePaid: number; leaveUnpaid: number; halfDays: number; payableDays: string;
}
interface AttDailyRow { employee_id: string; full_name: string; att_date: string; status: string; in_time: string | null; out_time: string | null; note: string | null; source: string }
interface AdvanceRow {
  id: string; branch_id: string; employee_id: string; employee_name: string;
  doc_date: string; amount: string; counter_session_id: string | null; reason: string | null;
  status: string; company_doc_no: string | null; branch_serial_no: string | null;
  deleted_at?: string | null; delete_reason?: string | null;
}
interface OutstandingRow { employee_id: string; full_name: string; outstanding: string }
interface BonusRow {
  id: string; branch_id: string; employee_id: string; employee_name: string;
  bonus_date: string; occasion: string | null; amount: string; pay_mode: string;
  counter_session_id: string | null; is_posted: boolean;
  deleted_at?: string | null; delete_reason?: string | null;
}
interface OtherDeduction { note: string; amount: string }
interface PayrollLineRow {
  id: string; employee_id: string; full_name: string; pay_method: string;
  monthly_salary: string; days_in_month: number; payable_days: string; unpaid_units: string;
  gross_pay: string; bonus_total: string; advance_deduction: string;
  advance_outstanding_before: string;
  other_deductions: OtherDeduction[] | string | null; other_deductions_total: string; net_pay: string;
}
interface PayrollRow {
  id: string; branch_id: string; branch_name: string; month: string; status: string;
  company_doc_no: string | null; branch_serial_no: string | null;
  total_gross: string; total_bonuses: string; total_deductions: string; total_net: string;
  deleted_at?: string | null; delete_reason?: string | null;
}
interface PayrollDetail extends PayrollRow {
  counter_session_id: string | null;
  lines: PayrollLineRow[];
}
interface LineEdit { adv: string; others: OtherDeduction[] }

const selectStyle: React.CSSProperties = { padding: '0.55rem 0.7rem', border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)', width: '100%', background: 'var(--gv-surface)' };
const inputStyle: React.CSSProperties = { padding: '0.55rem 0.7rem', border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)', width: '100%', background: 'var(--gv-surface)' };

function fmtDate(s: string | null | undefined): string {
  if (!s) return '—';
  const d = new Date(`${String(s).slice(0, 10)}T00:00:00`);
  return Number.isNaN(d.getTime()) ? String(s).slice(0, 10) : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}
function fmtRs(v: string | number | null | undefined): string {
  if (v === null || v === undefined) return '—';
  return Number(v).toLocaleString('en-PK', { minimumFractionDigits: 0, maximumFractionDigits: 0 });
}
function fmtNum(v: string | number): string {
  return Number(v).toLocaleString('en-PK', { minimumFractionDigits: 0, maximumFractionDigits: 3 });
}
function today(): string { return new Date().toLocaleDateString('en-CA'); }
function thisMonth(): string { return today().slice(0, 7); }
function firstOfNextMonth(): string {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth() + 1, 1).toLocaleDateString('en-CA');
}
function round2(n: number): number { return Math.round(n * 1000) / 1000; }
function roundRs(n: number): number { return Math.round(n); }
function monthLabel(m: string): string {
  const d = new Date(`${m.slice(0, 7)}-01T00:00:00`);
  return Number.isNaN(d.getTime()) ? m.slice(0, 7) : d.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
}
function parseNum(v: string): number | null {
  const t = v.trim();
  if (t === '') return null;
  return Number(t);
}
function parseOthers(raw: OtherDeduction[] | string | null | undefined): OtherDeduction[] {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw.map((d) => ({ note: String(d.note ?? ''), amount: String(d.amount ?? '0') }));
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map((d: any) => ({ note: String(d.note ?? ''), amount: String(d.amount ?? '0') })) : [];
  } catch { return []; }
}

// SearchSelect options (owner, 16 Dec 2026): Code - Name where a code
// exists, otherwise Name; search matches code and name.
const branchOption = (b: Branch) => ({ id: b.id, label: b.code ? `${b.code} - ${b.name}` : b.name, searchText: `${b.code ?? ''} ${b.name}` });
const staffOption = (s: StaffOpt) => ({ id: s.id, label: s.employee_code ? `${s.employee_code} - ${s.full_name}` : s.full_name, searchText: `${s.employee_code ?? ''} ${s.full_name}` });
const sessionOption = (c: CounterRow) => ({ id: c.open_session_id!, label: `${c.name} — open since ${c.opened_at ? fmtDate(c.opened_at) : ''}`, searchText: c.name });

const ATT_STATUSES = [
  { value: 'present', label: 'Present' },
  { value: 'absent', label: 'Absent' },
  { value: 'leave_paid', label: 'Paid leave' },
  { value: 'leave_unpaid', label: 'Unpaid leave' },
  { value: 'half_day', label: 'Half day' },
];

export default function HrPage() {
  const pages = useCompanyPages();
  // Company Admin = management only (owner, 14-15 Dec 2026; plan D2):
  // an Owner sees Salary Setup here; attendance, advances, bonuses and
  // payroll processing are employee operations and neither render nor load.
  const [isOwner, setIsOwner] = useState<boolean | null>(null);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [staff, setStaff] = useState<StaffOpt[]>([]);
  const [counters, setCounters] = useState<CounterRow[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [salBranchInvalid, setSalBranchInvalid] = useState(false);
  const [salEmpInvalid, setSalEmpInvalid] = useState(false);
  const [attBranchInvalid, setAttBranchInvalid] = useState(false);
  const [attEmpInvalid, setAttEmpInvalid] = useState(false);
  const [advBranchInvalid, setAdvBranchInvalid] = useState(false);
  const [advEmpInvalid, setAdvEmpInvalid] = useState(false);
  const [advSessionInvalid, setAdvSessionInvalid] = useState(false);
  const [bonusBranchInvalid, setBonusBranchInvalid] = useState(false);
  const [bonusEmpInvalid, setBonusEmpInvalid] = useState(false);
  const [bonusSessionInvalid, setBonusSessionInvalid] = useState(false);
  const [payBranchInvalid, setPayBranchInvalid] = useState(false);
  const [paySessionInvalid, setPaySessionInvalid] = useState(false);

  // REQ-139: this page has several independent entry forms (one per
  // section tab pair), so F2/F8 bind to the form the user last opened or
  // focused (see the usePageShortcuts call below for the exact rules).
  type HrForm = 'salary' | 'attendance' | 'advance' | 'bonus';
  const [activeForm, setActiveForm] = useState<HrForm>('attendance');
  const salEmpRef = useRef<HTMLDivElement>(null);
  const attEmpRef = useRef<HTMLDivElement>(null);
  const advBranchRef = useRef<HTMLDivElement>(null);
  const advEmpRef = useRef<HTMLDivElement>(null);
  const bonusBranchRef = useRef<HTMLDivElement>(null);
  const bonusDateRef = useRef<HTMLInputElement>(null);
  const salAmountRef = useRef<HTMLInputElement>(null);
  const payBranchRef = useRef<HTMLDivElement>(null);
  const focusPicker = (ref: React.RefObject<HTMLDivElement | null>) => ref.current?.querySelector('input')?.focus();

  const fail = useCallback((msg: string) => { setNotice(''); setError(msg); }, []);
  const notify = useCallback((msg: string) => { setError(''); setNotice(msg); }, []);

  useEffect(() => {
    (async () => {
      let owner = false;
      try {
        const me = await api<{ roles: string[] }>('/auth/me');
        owner = me.roles.includes('Owner');
        setIsOwner(owner);
      } catch { setIsOwner(false); }
      try {
        const profile = await api<{ branches: Branch[] }>('/company/profile');
        setBranches(profile.branches);
        const first = profile.branches[0]?.id ?? '';
        if (first) {
          setAttBranchId((c) => c || first); setAdvBranchId((c) => c || first);
          setBonusBranchId((c) => c || first); setPayBranchId((c) => c || first);
        }
      } catch (err: any) { fail(err.message); }
      try { setStaff(await api<StaffOpt[]>('/company/staff')); } catch (err: any) { fail(err.message); }
      if (!owner) { try { setCounters(await api<CounterRow[]>('/counters?picker=1')); } catch (err: any) { (/Missing right/.test(err.message ?? '') ? undefined : fail(err.message)); } }
    })();
  }, [fail]);

  const activeStaff = useMemo(() => staff.filter((s) => s.is_active), [staff]);
  const staffById = useMemo(() => new Map(staff.map((s) => [s.id, s])), [staff]);
  const branchName = useCallback((id: string) => branches.find((b) => b.id === id)?.name ?? '—', [branches]);
  const openSessionsFor = useCallback((branchId: string) =>
    counters.filter((c) => c.branch_id === branchId && c.open_session_id), [counters]);
  const staffForBranch = useCallback((branchId: string) => {
    const scoped = activeStaff.filter((s) => s.home_branch_id === branchId || (s.branches ?? []).some((b) => b.id === branchId));
    return scoped.length > 0 ? scoped : activeStaff;
  }, [activeStaff]);

  function sessionPicker(branchId: string, value: string, onChange: (v: string) => void, help: string, onInvalidChange: (invalid: boolean) => void) {
    const sessions = openSessionsFor(branchId);
    return (
      <>
        {sessions.length > 0 ? (
          <SearchSelect
            ariaLabel="Counter session"
            placeholder="No counter movement"
            emptyText="No counter session found"
            value={value}
            options={sessions.map(sessionOption)}
            onChange={onChange}
            onInvalidChange={onInvalidChange}
          />
        ) : (
          <select value="" disabled style={selectStyle}><option value="">No open session</option></select>
        )}
        <span className="gv-muted" style={{ fontSize: '0.85rem' }}>{help}</span>
      </>
    );
  }

  // ================= SALARY SETUP =================
  // Upgrade (owner-approved plan, 15 Dec 2026, flat salary): all-employees
  // table first, history drill-in per employee, edit/delete/restore entry,
  // increment Rs/% helper, bulk increment preview, paid-month warning.
  const [salEmployeeId, setSalEmployeeId] = useState('');
  const [salHistory, setSalHistory] = useState<SalaryRow[] | null>(null);
  const [salDeleted, setSalDeleted] = useState<SalaryRow[] | null>(null);
  const [salShowDeleted, setSalShowDeleted] = useState(false);
  const [salAmount, setSalAmount] = useState('');
  const [salIncRs, setSalIncRs] = useState('');
  const [salIncPct, setSalIncPct] = useState('');
  const [salFrom, setSalFrom] = useState(firstOfNextMonth());
  const [salNote, setSalNote] = useState('');
  const [salTab, setSalTab] = useState<RecordTabKey>('existing');
  const [salDetailsId, setSalDetailsId] = useState<string | null>(null);
  const [salEditingId, setSalEditingId] = useState<string | null>(null);
  const [salDeleting, setSalDeleting] = useState<SalaryRow | null>(null);
  const [salDeleteReason, setSalDeleteReason] = useState('');
  const [salRestoring, setSalRestoring] = useState<SalaryRow | null>(null);
  // Paid-month warning (plan §4): set when the API asks for confirmation
  // (requiresConfirmation payload) or refuses with a paid/prepared-payroll
  // message; confirming re-sends with confirmPaidMonth: true.
  const [salPaidWarn, setSalPaidWarn] = useState<{ message: string; retry: () => Promise<void> } | null>(null);
  const [salSummary, setSalSummary] = useState<{ withSalary: number; withoutSalary: number; total: number; average: number } | null>(null);
  const [bulkPreview, setBulkPreview] = useState<{ rows: any[]; skipped: any[]; paidMonthConflicts: any[] } | null>(null);

  const [salOverview, setSalOverview] = useState<SalaryOverviewRow[] | null>(null);
  const [salBranchFilter, setSalBranchFilter] = useState('');
  const [salSort, setSalSort] = useState<'name' | 'salaryDesc' | 'salaryAsc'>('name');
  const [salStatusFilter, setSalStatusFilter] = useState<'' | 'set' | 'unset'>('');
  const [salSelected, setSalSelected] = useState<Set<string>>(new Set());
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkMode, setBulkMode] = useState<'percent' | 'amount'>('percent');
  const [bulkValue, setBulkValue] = useState('');
  const [bulkFrom, setBulkFrom] = useState(firstOfNextMonth());
  const [bulkNote, setBulkNote] = useState('');
  const [bulkConfirm, setBulkConfirm] = useState(false);

  const salSectionVisible = sectionVisible(pages, 'hr_payroll.salary_setup');
  const loadSalOverview = useCallback(async () => {
    try {
      const q = new URLSearchParams();
      if (salBranchFilter) q.set('branchId', salBranchFilter);
      if (salSort === 'salaryDesc') q.set('sort', 'salary_desc');
      if (salSort === 'salaryAsc') q.set('sort', 'salary_asc');
      const qs = q.toString();
      const r = await api<any>(`/hr/salary/overview${qs ? `?${qs}` : ''}`);
      setSalOverview((r.rows ?? []).map((row: any) => ({
        employeeId: String(row.employee_id),
        fullName: String(row.full_name ?? '—'),
        branchId: (row.branch_id ?? null) as string | null,
        branchName: String(row.branch_name ?? '—'),
        roleName: String(row.roles ?? row.designation ?? '—'),
        currentSalary: row.current_salary === null || row.current_salary === undefined ? null : Number(row.current_salary),
        effectiveFrom: (row.effective_since ?? null) as string | null,
        lastIncrementRs: row.last_increment_rs === null || row.last_increment_rs === undefined ? null : Number(row.last_increment_rs),
        lastIncrementPct: row.last_increment_pct === null || row.last_increment_pct === undefined ? null : Number(row.last_increment_pct),
      })));
      const sum = r.summary ?? {};
      setSalSummary({
        withSalary: Number(sum.employees_with_salary ?? 0),
        withoutSalary: Number(sum.employees_without_salary ?? 0),
        total: Number(sum.total_monthly_burden ?? 0),
        average: sum.average_salary === null || sum.average_salary === undefined ? 0 : Number(sum.average_salary),
      });
    } catch (err: any) { fail(err.message); }
  }, [salBranchFilter, salSort, fail]);
  useEffect(() => {
    if (salSectionVisible) void loadSalOverview();
  }, [salSectionVisible, loadSalOverview]);

  const loadSalary = useCallback(async (employeeId: string) => {
    if (!employeeId) { setSalHistory(null); return; }
    try { setSalHistory(await api<SalaryRow[]>(`/hr/employees/${employeeId}/salary`)); }
    catch (err: any) { fail(err.message); }
  }, [fail]);
  const loadSalDeleted = useCallback(async (employeeId: string) => {
    if (!employeeId) { setSalDeleted(null); return; }
    try { setSalDeleted(await api<SalaryRow[]>(`/hr/employees/${employeeId}/salary?deleted=1`)); }
    catch (err: any) { fail(err.message); }
  }, [fail]);
  useEffect(() => { loadSalary(salEmployeeId); }, [salEmployeeId, loadSalary]);
  useEffect(() => { if (salShowDeleted) loadSalDeleted(salEmployeeId); }, [salShowDeleted, salEmployeeId, loadSalDeleted]);

  const salShownHistory = salShowDeleted ? salDeleted : salHistory;
  const currentSalary = useMemo(() => {
    if (!salHistory || salHistory.length === 0) return null;
    const t = today();
    return salHistory.find((r) => r.is_current)
      ?? salHistory.filter((r) => !r.deleted_at).find((r) => String(r.effective_from).slice(0, 10) <= t) ?? null;
  }, [salHistory]);
  const salCurrentAmt = currentSalary ? Number(currentSalary.monthly_salary) : null;

  const salOverviewFiltered = useMemo(() => {
    let rows = salOverview ?? [];
    if (salBranchFilter) rows = rows.filter((r) => r.branchId === salBranchFilter);
    if (salStatusFilter === 'set') rows = rows.filter((r) => r.currentSalary !== null);
    if (salStatusFilter === 'unset') rows = rows.filter((r) => r.currentSalary === null);
    const sorted = [...rows];
    if (salSort === 'name') sorted.sort((a, b) => a.fullName.localeCompare(b.fullName));
    if (salSort === 'salaryDesc') sorted.sort((a, b) => (b.currentSalary ?? -1) - (a.currentSalary ?? -1));
    if (salSort === 'salaryAsc') sorted.sort((a, b) => (a.currentSalary ?? Number.MAX_SAFE_INTEGER) - (b.currentSalary ?? Number.MAX_SAFE_INTEGER));
    return sorted;
  }, [salOverview, salBranchFilter, salStatusFilter, salSort]);
  const salOverviewPager = useRecordPager(salOverviewFiltered, (r: SalaryOverviewRow) => [
    r.fullName, r.branchName, r.roleName, r.currentSalary ?? 'not set',
    r.effectiveFrom ? fmtDate(r.effectiveFrom) : '',
  ].join(' '));
  const salTotals = salSummary ?? { withSalary: 0, withoutSalary: 0, total: 0, average: 0 };

  function openSalEmployee(employeeId: string, tab: RecordTabKey) {
    setActiveForm('salary');
    setSalEmployeeId(employeeId);
    setSalDetailsId(null); setSalEditingId(null); setSalShowDeleted(false);
    setSalTab(tab);
    if (tab === 'create') window.setTimeout(() => salAmountRef.current?.focus(), 120);
  }
  function resetSalForm() {
    setSalAmount(''); setSalIncRs(''); setSalIncPct(''); setSalNote('');
    setSalFrom(firstOfNextMonth()); setSalEditingId(null);
  }
  // Increment helper (plan §3): typing any one of new salary / increase
  // Rs / increase % recalculates the other two from the current salary.
  function salAmountChanged(v: string) {
    setSalAmount(v);
    const amt = parseNum(v);
    if (salCurrentAmt && amt !== null && !Number.isNaN(amt)) {
      setSalIncRs(String(roundRs(amt - salCurrentAmt)));
      setSalIncPct(String(round2(((amt - salCurrentAmt) / salCurrentAmt) * 100)));
    } else { setSalIncRs(''); setSalIncPct(''); }
  }
  function salIncRsChanged(v: string) {
    setSalIncRs(v);
    const inc = parseNum(v);
    if (salCurrentAmt && inc !== null && !Number.isNaN(inc)) {
      setSalAmount(String(roundRs(salCurrentAmt + inc)));
      setSalIncPct(String(round2((inc / salCurrentAmt) * 100)));
    }
  }
  function salIncPctChanged(v: string) {
    setSalIncPct(v);
    const pct = parseNum(v);
    if (salCurrentAmt && pct !== null && !Number.isNaN(pct)) {
      const inc = roundRs((salCurrentAmt * pct) / 100);
      setSalIncRs(String(inc));
      setSalAmount(String(roundRs(salCurrentAmt + inc)));
    }
  }

  // Paid-month 409 (plan §4): {code:'PAID_MONTH', month, payrollStatus,
  // payrollDocNo, payrollMonthlySalary, payrollNetPay, message} — bulk
  // carries paidMonthConflicts[] instead. Returns the warning text with
  // real figures, or null when the error is something else.
  const paidMonthError = (err: any): string | null => {
    const body = err?.body ?? {};
    if (err?.status !== 409 || (err?.code ?? body.code) !== 'PAID_MONTH') return null;
    const parts: string[] = [];
    if (Array.isArray(body.paidMonthConflicts) && body.paidMonthConflicts.length > 0) {
      parts.push(body.message ?? 'Payroll is already prepared/finalised for this month.');
      for (const c of body.paidMonthConflicts) {
        parts.push(`${c.full_name ?? 'Employee'}: ${monthLabel(String(c.month ?? ''))} payroll ${c.payrollStatus ?? ''}${c.payrollDocNo ? ` (${c.payrollDocNo})` : ''}, salary Rs ${fmtRs(c.payrollMonthlySalary)}.`);
      }
    } else {
      parts.push(body.message ?? `Payroll for ${monthLabel(String(body.month ?? ''))} is already ${body.payrollStatus ?? 'prepared'}.`);
      if (body.payrollDocNo) parts.push(`Payroll document: ${body.payrollDocNo}.`);
      if (body.payrollNetPay !== null && body.payrollNetPay !== undefined) parts.push(`Net pay on that payroll: Rs ${fmtRs(body.payrollNetPay)}.`);
    }
    parts.push('Paid payroll never changes automatically — the difference is handled manually in the next payroll. Continue?');
    return parts.join(' ');
  };

  async function saveSalary(e?: React.FormEvent, confirmPaidMonth = false) {
    e?.preventDefault();
    { const numErrs = numericFieldErrors(); if (numErrs.length) { fail(numErrs.join(' ')); return; } }
    e?.preventDefault();
    if (salEmpInvalid) { fail('Select an employee from the list.'); return; }
    if (!salEmployeeId) { fail('Choose the employee.'); return; }
    const amt = parseNum(salAmount);
    if (amt === null || Number.isNaN(amt)) { fail('Enter the monthly salary (Rs).'); return; }
    if (amt <= 0) { fail('The monthly salary must be greater than 0.'); return; }
    if (!salFrom) { fail('Choose the effective-from date.'); return; }
    setBusy(true); fail(''); setNotice('');
    try {
      const body = JSON.stringify({
        monthlySalary: String(amt), effectiveFrom: salFrom,
        note: salNote.trim() || undefined, confirmPaidMonth,
      });
      const r = salEditingId
        ? await api<any>(`/hr/salary/entries/${salEditingId}`, { method: 'PATCH', body })
        : await api<any>(`/hr/employees/${salEmployeeId}/salary`, { method: 'POST', body });
      notify(salEditingId
        ? `Salary entry updated — Rs ${fmtRs(amt)} from ${fmtDate(salFrom)}.`
        : r.previousSalary !== null && r.previousSalary !== undefined
          ? `Salary set to Rs ${fmtRs(amt)} from ${fmtDate(salFrom)} (was Rs ${fmtRs(r.previousSalary)}). Payroll uses the salary effective in each month.`
          : `Salary set to Rs ${fmtRs(amt)} from ${fmtDate(salFrom)}.`);
      const wasEditing = !!salEditingId;
      resetSalForm();
      if (wasEditing) setSalTab('existing');
      await loadSalary(salEmployeeId);
      await loadSalOverview();
    } catch (err: any) {
      const warn = !confirmPaidMonth ? paidMonthError(err) : null;
      if (warn) setSalPaidWarn({ message: warn, retry: () => saveSalary(undefined, true) });
      else fail(err.message);
    } finally { setBusy(false); }
  }

  function openSalEdit(r: SalaryRow) {
    setSalEditingId(r.id); setSalDetailsId(null); setSalTab('create'); setActiveForm('salary');
    setSalAmount(String(r.monthly_salary)); setSalFrom(String(r.effective_from).slice(0, 10));
    setSalNote(r.note ?? ''); setSalIncRs(''); setSalIncPct('');
    window.setTimeout(() => salAmountRef.current?.focus(), 120);
  }
  async function doSalDelete(confirmPaidMonth = false) {
    if (!salDeleting) return;
    if (salDeleteReason.trim().length < 3) { fail('A delete reason is required.'); return; }
    setBusy(true); fail('');
    try {
      await api(`/hr/salary/entries/${salDeleting.id}`, {
        method: 'DELETE', body: JSON.stringify({ reason: salDeleteReason.trim(), confirmPaidMonth }),
      });
      setSalDeleting(null); setSalDeleteReason(''); setSalDetailsId(null);
      notify('Salary entry deleted (restorable from the deleted view).');
      await loadSalary(salEmployeeId);
      if (salShowDeleted) await loadSalDeleted(salEmployeeId);
      await loadSalOverview();
    } catch (err: any) {
      const warn = !confirmPaidMonth ? paidMonthError(err) : null;
      if (warn) setSalPaidWarn({ message: warn, retry: () => doSalDelete(true) });
      else fail(err.message);
    } finally { setBusy(false); }
  }
  async function doSalRestore(confirmPaidMonth = false) {
    if (!salRestoring) return;
    setBusy(true); fail('');
    try {
      await api(`/hr/salary/entries/${salRestoring.id}/restore`, {
        method: 'POST', body: JSON.stringify({ confirmPaidMonth }),
      });
      setSalRestoring(null); setSalDetailsId(null);
      notify('Salary entry restored.');
      await loadSalary(salEmployeeId);
      await loadSalDeleted(salEmployeeId);
      await loadSalOverview();
    } catch (err: any) {
      const warn = !confirmPaidMonth ? paidMonthError(err) : null;
      if (warn) setSalPaidWarn({ message: warn, retry: () => doSalRestore(true) });
      else fail(err.message);
    } finally { setBusy(false); }
  }

  // Bulk increment (plan §3): preview old → new for every selected
  // employee, one confirm, one entry per employee server-side.
  const bulkRows = useMemo(() => {
    const val = parseNum(bulkValue);
    return (salOverview ?? [])
      .filter((r) => salSelected.has(r.employeeId) && r.currentSalary !== null)
      .map((r) => {
        const oldSalary = r.currentSalary as number;
        const inc = val === null || Number.isNaN(val) ? 0
          : bulkMode === 'percent' ? roundRs((oldSalary * val) / 100) : val;
        return { ...r, oldSalary, inc, newSalary: roundRs(oldSalary + inc) };
      });
  }, [salOverview, salSelected, bulkValue, bulkMode]);

  const bulkPayload = (preview: boolean, confirmPaidMonth: boolean) => JSON.stringify({
    employeeIds: bulkRows.map((x) => x.employeeId),
    mode: bulkMode, value: String(parseNum(bulkValue) ?? 0), effectiveFrom: bulkFrom,
    note: bulkNote.trim() || undefined, preview, confirmPaidMonth,
  });
  // Server preview first (old -> new, skipped, paid-month conflicts from
  // the API), then the confirm pop-up shows those exact figures.
  async function doBulkPreview() {
    { const numErrs = numericFieldErrors(); if (numErrs.length) { fail(numErrs.join(' ')); return; } }
    const val = parseNum(bulkValue);
    if (bulkRows.length === 0) { fail('Select at least one employee with a salary set.'); return; }
    if (val === null || Number.isNaN(val) || val === 0) { fail('Enter the increment value.'); return; }
    if (!bulkFrom) { fail('Choose the effective-from date.'); return; }
    setBusy(true); fail(''); setNotice('');
    try {
      const r = await api<any>('/hr/salary/bulk-increment', { method: 'POST', body: bulkPayload(true, false) });
      setBulkPreview({ rows: r.rows ?? [], skipped: r.skipped ?? [], paidMonthConflicts: r.paidMonthConflicts ?? [] });
      setBulkConfirm(true);
    } catch (err: any) { fail(err.message); } finally { setBusy(false); }
  }
  async function doBulkIncrement(confirmPaidMonth = false) {
    { const numErrs = numericFieldErrors(); if (numErrs.length) { fail(numErrs.join(' ')); return; } }
    setBusy(true); fail(''); setNotice('');
    try {
      const r = await api<any>('/hr/salary/bulk-increment', { method: 'POST', body: bulkPayload(false, confirmPaidMonth) });
      const applied = (r.applied ?? []).length;
      const skipped = (r.skipped ?? []).length;
      setBulkConfirm(false); setBulkPreview(null); setBulkOpen(false); setSalSelected(new Set()); setBulkValue(''); setBulkNote('');
      notify(`Increment applied to ${applied} employee(s) from ${fmtDate(bulkFrom)}${skipped ? `; ${skipped} skipped (no salary set / before joining)` : ''}.`);
      await loadSalOverview();
      if (salEmployeeId) await loadSalary(salEmployeeId);
    } catch (err: any) {
      setBulkConfirm(false);
      const warn = !confirmPaidMonth ? paidMonthError(err) : null;
      if (warn) setSalPaidWarn({ message: warn, retry: () => doBulkIncrement(true) });
      else fail(err.message);
    } finally { setBusy(false); }
  }

  function exportSalaryCsv() {
    const head = 'Employee,Branch,Role,Current salary (Rs),Effective since,Last increment (Rs),Last increment (%)';
    const lines = salOverviewFiltered.map((r) => [
      r.fullName, r.branchName, r.roleName,
      r.currentSalary === null ? '' : r.currentSalary.toFixed(0),
      r.effectiveFrom ? String(r.effectiveFrom).slice(0, 10) : '',
      r.lastIncrementRs === null ? '' : r.lastIncrementRs.toFixed(0),
      r.lastIncrementPct === null ? '' : r.lastIncrementPct.toFixed(2),
    ].map((c) => `"${String(c).replace(/"/g, '""')}"`).join(','));
    const blob = new Blob([[head, ...lines].join('\n')], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `salary-list-${today()}.csv`; a.click();
    URL.revokeObjectURL(url);
  }
  function printSalaryList() {
    const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;');
    const rows = salOverviewFiltered.map((r) => `<tr><td>${esc(r.fullName)}</td><td>${esc(r.branchName)}</td><td>${esc(r.roleName)}</td><td style="text-align:right">${r.currentSalary === null ? 'Not set' : fmtRs(r.currentSalary)}</td><td>${r.effectiveFrom ? fmtDate(r.effectiveFrom) : '—'}</td></tr>`).join('');
    const w = window.open('', '_blank');
    if (!w) { fail('Allow pop-ups to print the salary list.'); return; }
    w.document.write(`<html><head><title>Salary list</title><style>body{font-family:sans-serif}table{border-collapse:collapse;width:100%}th,td{border:1px solid #999;padding:6px;text-align:left}</style></head><body><h2>Salary list — ${fmtDate(today())}</h2><table><thead><tr><th>Employee</th><th>Branch</th><th>Role</th><th>Current salary (Rs)</th><th>Effective since</th></tr></thead><tbody>${rows}</tbody></table><p>Total monthly salary: Rs ${fmtRs(salTotals.total)}</p></body></html>`);
    w.document.close(); w.focus(); w.print();
  }

  // ================= ATTENDANCE =================
  const [attBranchId, setAttBranchId] = useState('');
  const [attMonth, setAttMonth] = useState(thisMonth());
  const [attSummary, setAttSummary] = useState<AttSummaryRow[] | null>(null);
  const [attLocked, setAttLocked] = useState<boolean | null>(null);
  const [attDaily, setAttDaily] = useState<AttDailyRow[] | null>(null);
  const [showDaily, setShowDaily] = useState(false);
  const [attEmpId, setAttEmpId] = useState('');
  const [attDate, setAttDate] = useState(today());
  const [attStatus, setAttStatus] = useState('present');
  const [attIn, setAttIn] = useState('');
  const [attOut, setAttOut] = useState('');
  const [attNote, setAttNote] = useState('');
  const [importText, setImportText] = useState('');
  const [importResult, setImportResult] = useState('');
  const [attTab, setAttTab] = useState<RecordTabKey>('create');

  const loadAttSummary = useCallback(async () => {
    if (isOwner !== false) return;
    if (!attBranchId || !attMonth) { setAttSummary(null); setAttLocked(null); setAttDaily(null); return; }
    try {
      setAttSummary(await api<AttSummaryRow[]>(`/hr/attendance/monthly?branchId=${encodeURIComponent(attBranchId)}&month=${encodeURIComponent(attMonth)}`));
    } catch (err: any) { fail(err.message); }
    try {
      const lock = await api<{ locked: boolean }>(`/hr/attendance/lock?branchId=${encodeURIComponent(attBranchId)}&month=${encodeURIComponent(attMonth)}`);
      setAttLocked(lock.locked);
    } catch { setAttLocked(null); }
    try {
      setAttDaily(await api<AttDailyRow[]>(`/hr/attendance/daily?branchId=${encodeURIComponent(attBranchId)}&month=${encodeURIComponent(attMonth)}`));
    } catch { setAttDaily(null); }
  }, [attBranchId, attMonth, fail, isOwner]);
  useEffect(() => { loadAttSummary(); }, [loadAttSummary]);

  async function saveAttEntry(e?: React.FormEvent) {
    e?.preventDefault();
    if (attBranchInvalid) { fail('Select a branch from the list.'); return; }
    if (!attBranchId) { fail('Choose the branch.'); return; }
    if (attEmpInvalid) { fail('Select an employee from the list.'); return; }
    if (!attEmpId) { fail('Choose the employee.'); return; }
    if (!attDate) { fail('Choose the date.'); return; }
    if (attDate > today()) { fail('The attendance date cannot be in the future.'); return; }
    setBusy(true); fail(''); setNotice('');
    try {
      await api('/hr/attendance', {
        method: 'POST',
        body: JSON.stringify({
          branchId: attBranchId,
          entries: [{
            employeeId: attEmpId, date: attDate, status: attStatus,
            inTime: attIn.trim() || undefined, outTime: attOut.trim() || undefined, note: attNote.trim() || undefined,
          }],
        }),
      });
      notify(`Attendance saved — ${staffById.get(attEmpId)?.full_name ?? 'Employee'} marked ${ATT_STATUSES.find((s) => s.value === attStatus)?.label ?? attStatus} on ${fmtDate(attDate)}. Saving again for the same day replaces the entry.`);
      setAttNote('');
      await loadAttSummary();
    } catch (err: any) { fail(err.message); } finally { setBusy(false); }
  }

  async function doImport() {
    if (attBranchInvalid) { fail('Select a branch from the list.'); return; }
    if (!attBranchId) { fail('Choose the branch first.'); return; }
    const rows: Record<string, string>[] = [];
    const lines = importText.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.length > 0);
    for (let i = 0; i < lines.length; i++) {
      const cells = lines[i].split(',').map((c) => c.trim());
      if (i === 0 && cells[0].toLowerCase().includes('code')) continue; // header row
      if (cells.length < 3) { fail(`Import line ${i + 1}: expected employeeCode,date,status[,inTime,outTime,note].`); return; }
      const [employeeCode, date, status, inTime, outTime, note] = cells;
      if (!ATT_STATUSES.some((s) => s.value === status)) { fail(`Import line ${i + 1}: unknown status "${status}". Use present, absent, leave_paid, leave_unpaid or half_day.`); return; }
      const row: Record<string, string> = { employeeCode, date, status };
      if (inTime) row.inTime = inTime;
      if (outTime) row.outTime = outTime;
      if (note) row.note = note;
      rows.push(row);
    }
    if (rows.length === 0) { fail('Paste at least one CSV row to import.'); return; }
    setBusy(true); fail(''); setNotice(''); setImportResult('');
    try {
      const r = await api<any>('/hr/attendance/import', { method: 'POST', body: JSON.stringify({ branchId: attBranchId, rows }) });
      setImportResult(`Imported ${r.written} entries.${(r.unmatched ?? []).length > 0 ? ` Unmatched employee codes (no employee with that code): ${r.unmatched.join(', ')}.` : ''}`);
      notify('Attendance import finished — see the result under the import box.');
      await loadAttSummary();
    } catch (err: any) { fail(err.message); } finally { setBusy(false); }
  }

  async function setLock(locked: boolean) {
    if (attBranchInvalid) { fail('Select a branch from the list.'); return; }
    if (!attBranchId || !attMonth) { fail('Choose the branch and month.'); return; }
    setBusy(true); fail(''); setNotice('');
    try {
      await api('/hr/attendance/lock', { method: 'POST', body: JSON.stringify({ branchId: attBranchId, month: attMonth, locked }) });
      setAttLocked(locked);
      notify(locked
        ? `${monthLabel(attMonth)} attendance for ${branchName(attBranchId)} is now locked — entries for that month will be refused.`
        : `${monthLabel(attMonth)} attendance for ${branchName(attBranchId)} is unlocked (override recorded in the audit log).`);
    } catch (err: any) { fail(err.message); } finally { setBusy(false); }
  }

  // ================= ADVANCES =================
  const [advRows, setAdvRows] = useState<AdvanceRow[] | null>(null);
  const [advDeleted, setAdvDeleted] = useState<AdvanceRow[] | null>(null);
  const [advShowDeleted, setAdvShowDeleted] = useState(false);
  const [advStatusFilter, setAdvStatusFilter] = useState('');
  const [outstanding, setOutstanding] = useState<OutstandingRow[] | null>(null);
  const [advTab, setAdvTab] = useState<RecordTabKey>('existing');
  const [advEditingId, setAdvEditingId] = useState<string | null>(null);
  const [advBranchId, setAdvBranchId] = useState('');
  const [advEmpId, setAdvEmpId] = useState('');
  const [advDate, setAdvDate] = useState(today());
  const [advAmount, setAdvAmount] = useState('');
  const [advSessionId, setAdvSessionId] = useState('');
  const [advReason, setAdvReason] = useState('');
  const [advPostConfirm, setAdvPostConfirm] = useState<AdvanceRow | null>(null);
  const [restoringAdv, setRestoringAdv] = useState<AdvanceRow | null>(null);
  const [restoringBonus, setRestoringBonus] = useState<BonusRow | null>(null);
  const [pendingLock, setPendingLock] = useState<boolean | null>(null);
  const [advDeletingId, setAdvDeletingId] = useState<string | null>(null);
  const [advDetailsId, setAdvDetailsId] = useState<string | null>(null);
  const [advDeleteReason, setAdvDeleteReason] = useState('');

  // Whole set loaded once; the status filter applies client-side so the
  // summary strip always shows whole-set totals (plan section 3).
  const loadAdvances = useCallback(async () => {
    if (isOwner !== false) return;
    try {
      setAdvRows(await api<AdvanceRow[]>('/hr/advances'));
    } catch (err: any) { fail(err.message); }
    try { setOutstanding(await api<OutstandingRow[]>('/hr/advances/outstanding')); } catch (err: any) { fail(err.message); }
  }, [fail, isOwner]);
  const loadAdvDeleted = useCallback(async () => {
    if (isOwner !== false) return;
    try { setAdvDeleted(await api<AdvanceRow[]>('/hr/advances?deleted=1')); } catch (err: any) { fail(err.message); }
  }, [fail, isOwner]);
  useEffect(() => { loadAdvances(); }, [loadAdvances]);
  useEffect(() => { if (advShowDeleted) loadAdvDeleted(); }, [advShowDeleted, loadAdvDeleted]);

  function openAdvEdit(d: AdvanceRow) {
    setAdvDetailsId(null);
    setActiveForm('advance');
    setAdvEditingId(d.id); setAdvBranchId(d.branch_id); setAdvEmpId(d.employee_id);
    setAdvDate(String(d.doc_date).slice(0, 10)); setAdvAmount(String(d.amount));
    setAdvSessionId(d.counter_session_id ?? ''); setAdvReason(d.reason ?? '');
    setAdvTab('create'); setAdvPostConfirm(null);
  }
  async function saveAdvance(e?: React.FormEvent) {
    e?.preventDefault();
    { const numErrs = numericFieldErrors(); if (numErrs.length) { fail(numErrs.join(' ')); return; } }
    e?.preventDefault();
    if (!advEditingId && advBranchInvalid) { fail('Select a branch from the list.'); return; }
    if (!advEditingId && !advBranchId) { fail('Choose the branch.'); return; }
    if (advEmpInvalid) { fail('Select an employee from the list.'); return; }
    if (!advEmpId) { fail('Choose the employee.'); return; }
    if (advSessionInvalid) { fail('Select a counter session from the list.'); return; }
    const amt = parseNum(advAmount);
    if (amt === null || Number.isNaN(amt) || amt <= 0) { fail('Enter the advance amount (Rs).'); return; }
    if (!advDate) { fail('Choose the date.'); return; }
    if (advDate > today()) { fail('The advance date cannot be in the future.'); return; }
    const body: Record<string, unknown> = {
      employeeId: advEmpId, docDate: advDate, amount: String(amt),
      counterSessionId: advSessionId || undefined, reason: advReason.trim() || undefined,
    };
    if (!advEditingId) body.branchId = advBranchId;
    setBusy(true); fail(''); setNotice('');
    try {
      if (advEditingId) {
        await api(`/hr/advances/${advEditingId}`, { method: 'PATCH', body: JSON.stringify(body) });
        notify('Draft advance updated.');
      } else {
        await api('/hr/advances', { method: 'POST', body: JSON.stringify(body) });
        notify('Draft advance created. Posting it pays the money out (from the chosen counter session) and puts it on the employee\'s outstanding balance.');
      }
      if (advEditingId) {
        setAdvEditingId(null);
        setAdvTab('existing');
      } else {
        // Create stays on the Create tab with the form cleared.
        setAdvEmpId(''); setAdvDate(today()); setAdvAmount(''); setAdvSessionId(''); setAdvReason('');
      }
      await loadAdvances();
    } catch (err: any) { fail(err.message); } finally { setBusy(false); }
  }
  async function doAdvPost() {
    if (!advPostConfirm) return;
    setBusy(true); fail(''); setNotice('');
    try {
      const r = await api<any>(`/hr/advances/${advPostConfirm.id}/post`, { method: 'POST', body: '{}' });
      setAdvPostConfirm(null); setAdvDetailsId(null);
      notify(`Advance posted — ${r.companyDocNo ?? ''} · Branch serial ${r.branchSerialNo ?? ''}. Rs ${fmtRs(advPostConfirm.amount)} is now outstanding against ${advPostConfirm.employee_name}; it is recovered by the deductions the payroll operator types each month.`);
      await loadAdvances();
    } catch (err: any) { fail(err.message); setAdvPostConfirm(null); await loadAdvances(); }
    finally { setBusy(false); }
  }
  async function doAdvDelete(id: string) {
    if (advDeleteReason.trim().length < 1) { fail('A delete reason is required.'); return; }
    setBusy(true); fail('');
    try {
      await api(`/hr/advances/${id}`, { method: 'DELETE', body: JSON.stringify({ reason: advDeleteReason.trim() }) });
      setAdvDeletingId(null); setAdvDeleteReason(''); setAdvDetailsId(null);
      notify('Draft advance deleted (restorable from the deleted view).');
      if (advEditingId === id) { setAdvEditingId(null); setAdvTab('existing'); }
      await loadAdvances(); if (advShowDeleted) await loadAdvDeleted();
    } catch (err: any) { fail(err.message); } finally { setBusy(false); }
  }
  async function restoreAdvance(id: string) {
    setBusy(true); fail(''); setNotice('');
    try {
      await api(`/hr/advances/${id}/restore`, { method: 'POST', body: '{}' });
      setAdvDetailsId(null);
      notify('Advance restored.');
      await loadAdvances(); await loadAdvDeleted();
    } catch (err: any) { fail(err.message); } finally { setBusy(false); }
  }

  // ================= BONUSES =================
  const [bonusRows, setBonusRows] = useState<BonusRow[] | null>(null);
  const [bonusDeleted, setBonusDeleted] = useState<BonusRow[] | null>(null);
  const [bonusShowDeleted, setBonusShowDeleted] = useState(false);
  const [bonusTab, setBonusTab] = useState<RecordTabKey>('existing');
  const [bonusEditingId, setBonusEditingId] = useState<string | null>(null);
  const [bonusBranchId, setBonusBranchId] = useState('');
  const [bonusEmpId, setBonusEmpId] = useState('');
  const [bonusDate, setBonusDate] = useState(today());
  const [bonusOccasion, setBonusOccasion] = useState('');
  const [bonusAmount, setBonusAmount] = useState('');
  const [bonusMode, setBonusMode] = useState<'immediate' | 'with_salary'>('with_salary');
  const [bonusSessionId, setBonusSessionId] = useState('');
  const [bonusDeletingId, setBonusDeletingId] = useState<string | null>(null);
  const [bonusDetailsId, setBonusDetailsId] = useState<string | null>(null);
  const [bonusDeleteReason, setBonusDeleteReason] = useState('');

  const loadBonuses = useCallback(async () => {
    if (isOwner !== false) return;
    try { setBonusRows(await api<BonusRow[]>('/hr/bonuses')); } catch (err: any) { fail(err.message); }
  }, [fail, isOwner]);
  const loadBonusDeleted = useCallback(async () => {
    if (isOwner !== false) return;
    try { setBonusDeleted(await api<BonusRow[]>('/hr/bonuses?deleted=1')); } catch (err: any) { fail(err.message); }
  }, [fail, isOwner]);
  useEffect(() => { loadBonuses(); }, [loadBonuses]);
  useEffect(() => { if (bonusShowDeleted) loadBonusDeleted(); }, [bonusShowDeleted, loadBonusDeleted]);

  function openBonusEdit(d: BonusRow) {
    setBonusDetailsId(null);
    setActiveForm('bonus');
    setBonusEditingId(d.id); setBonusBranchId(d.branch_id); setBonusEmpId(d.employee_id);
    setBonusDate(String(d.bonus_date).slice(0, 10)); setBonusOccasion(d.occasion ?? '');
    setBonusAmount(String(d.amount)); setBonusMode(d.pay_mode === 'immediate' ? 'immediate' : 'with_salary');
    setBonusSessionId(d.counter_session_id ?? '');
    setBonusTab('create');
  }
  async function saveBonus(e?: React.FormEvent) {
    e?.preventDefault();
    { const numErrs = numericFieldErrors(); if (numErrs.length) { fail(numErrs.join(' ')); return; } }
    e?.preventDefault();
    if (!bonusEditingId && bonusBranchInvalid) { fail('Select a branch from the list.'); return; }
    if (!bonusEditingId && !bonusBranchId) { fail('Choose the branch.'); return; }
    if (!bonusEditingId && bonusEmpInvalid) { fail('Select an employee from the list.'); return; }
    if (!bonusEditingId && !bonusEmpId) { fail('Choose the employee.'); return; }
    if (bonusMode === 'immediate' && bonusSessionInvalid) { fail('Select a counter session from the list.'); return; }
    const amt = parseNum(bonusAmount);
    if (amt === null || Number.isNaN(amt) || amt <= 0) { fail('Enter the bonus amount (Rs).'); return; }
    if (!bonusDate) { fail('Choose the bonus date.'); return; }
    if (bonusDate > today()) { fail('The bonus date cannot be in the future.'); return; }
    const body: Record<string, unknown> = {
      bonusDate, occasion: bonusOccasion.trim() || undefined, amount: String(amt), payMode: bonusMode,
      counterSessionId: bonusMode === 'immediate' ? (bonusSessionId || undefined) : undefined,
    };
    if (!bonusEditingId) { body.branchId = bonusBranchId; body.employeeId = bonusEmpId; }
    setBusy(true); fail(''); setNotice('');
    try {
      if (bonusEditingId) {
        await api(`/hr/bonuses/${bonusEditingId}`, { method: 'PATCH', body: JSON.stringify(body) });
        notify('Bonus updated.');
      } else {
        await api('/hr/bonuses', { method: 'POST', body: JSON.stringify(body) });
        notify(bonusMode === 'immediate'
          ? (bonusSessionId
            ? 'Bonus recorded and paid out of the counter now — it is locked from here on.'
            : 'Bonus recorded as immediate but no counter session was chosen, so nothing has been paid yet; edit it and choose a session to pay it.')
          : 'Bonus recorded — it will be added to the payroll of its month and locked once that payroll finalises.');
      }
      if (bonusEditingId) {
        setBonusEditingId(null);
        setBonusTab('existing');
      } else {
        // Create stays on the Create tab with the form cleared.
        setBonusEmpId(''); setBonusDate(today()); setBonusOccasion('');
        setBonusAmount(''); setBonusMode('with_salary'); setBonusSessionId('');
      }
      await loadBonuses();
    } catch (err: any) { fail(err.message); } finally { setBusy(false); }
  }
  async function doBonusDelete(id: string) {
    if (bonusDeleteReason.trim().length < 1) { fail('A delete reason is required.'); return; }
    setBusy(true); fail('');
    try {
      await api(`/hr/bonuses/${id}`, { method: 'DELETE', body: JSON.stringify({ reason: bonusDeleteReason.trim() }) });
      setBonusDeletingId(null); setBonusDeleteReason(''); setBonusDetailsId(null);
      notify('Bonus deleted (restorable from the deleted view).');
      if (bonusEditingId === id) { setBonusEditingId(null); setBonusTab('existing'); }
      await loadBonuses(); if (bonusShowDeleted) await loadBonusDeleted();
    } catch (err: any) { fail(err.message); } finally { setBusy(false); }
  }
  async function restoreBonus(id: string) {
    setBusy(true); fail(''); setNotice('');
    try {
      await api(`/hr/bonuses/${id}/restore`, { method: 'POST', body: '{}' });
      setBonusDetailsId(null);
      notify('Bonus restored.');
      await loadBonuses(); await loadBonusDeleted();
    } catch (err: any) { fail(err.message); } finally { setBusy(false); }
  }

  // ================= PAYROLL =================
  const [payRows, setPayRows] = useState<PayrollRow[] | null>(null);
  const [payDeleted, setPayDeleted] = useState<PayrollRow[] | null>(null);
  const [payShowDeleted, setPayShowDeleted] = useState(false);
  const [payStatusFilter, setPayStatusFilter] = useState('');
  const [payBranchId, setPayBranchId] = useState('');
  const [payMonth, setPayMonth] = useState(thisMonth());
  const [payDetail, setPayDetail] = useState<PayrollDetail | null>(null);
  const [lineEdits, setLineEdits] = useState<Record<string, LineEdit>>({});
  const [paySessionId, setPaySessionId] = useState('');
  const [payDeletingId, setPayDeletingId] = useState<string | null>(null);
  const [payDetailsId, setPayDetailsId] = useState<string | null>(null);
  const [payDeleteReason, setPayDeleteReason] = useState('');
  const [payTab, setPayTab] = useState<RecordTabKey>('existing');
  const [restoringPay, setRestoringPay] = useState<PayrollRow | null>(null);
  // Rule 14: finalise/unfinalise confirm in the pop-up window. The
  // counter-session choice stays inline; F2 opens the pop-up first
  // (data-hotkey moves to the pop-up's Confirm while it is open).
  const [finaliseConfirm, setFinaliseConfirm] = useState(false);
  const [unfinaliseConfirm, setUnfinaliseConfirm] = useState(false);

  // Whole set loaded once; status filter client-side (summary strip totals).
  const loadPayrolls = useCallback(async () => {
    if (isOwner !== false) return;
    try {
      setPayRows(await api<PayrollRow[]>('/payroll'));
    } catch (err: any) { fail(err.message); }
  }, [fail, isOwner]);
  const loadPayDeleted = useCallback(async () => {
    if (isOwner !== false) return;
    try { setPayDeleted(await api<PayrollRow[]>('/payroll?deleted=1')); } catch (err: any) { fail(err.message); }
  }, [fail, isOwner]);
  useEffect(() => { loadPayrolls(); }, [loadPayrolls]);
  useEffect(() => { if (payShowDeleted) loadPayDeleted(); }, [payShowDeleted, loadPayDeleted]);

  const openPayroll = useCallback(async (id: string) => {
    try {
      const d = await api<PayrollDetail>(`/payroll/${id}`);
      setPayDetail(d);
      const edits: Record<string, LineEdit> = {};
      for (const l of d.lines) {
        edits[l.id] = { adv: String(l.advance_deduction), others: parseOthers(l.other_deductions) };
      }
      setLineEdits(edits);
      setPaySessionId('');
    } catch (err: any) { fail(err.message); }
  }, [fail]);

  async function doPrepare() {
    if (payBranchInvalid) { fail('Select a branch from the list.'); return; }
    if (!payBranchId) { fail('Choose the branch.'); return; }
    if (!payMonth) { fail('Choose the month.'); return; }
    setBusy(true); fail(''); setNotice('');
    try {
      const r = await api<any>('/payroll/prepare', { method: 'POST', body: JSON.stringify({ branchId: payBranchId, month: payMonth }) });
      notify(r.reused
        ? `A draft payroll already exists for ${branchName(payBranchId)} — ${monthLabel(payMonth)}; opened it in Existing Payrolls.`
        : `Payroll prepared for ${branchName(payBranchId)} — ${monthLabel(payMonth)}. Lines are computed from salary and attendance; type each employee's advance deduction, then save.`);
      await loadPayrolls();
      await openPayroll(r.id);
      setPayTab('existing');
    } catch (err: any) { fail(err.message); } finally { setBusy(false); }
  }

  const lineNetPreview = useCallback((l: PayrollLineRow): number => {
    const edit = lineEdits[l.id];
    if (!edit) return Number(l.net_pay);
    const adv = parseNum(edit.adv) ?? 0;
    const otherTotal = edit.others.reduce((s, d) => s + (parseNum(d.amount) ?? 0), 0);
    return Number(l.gross_pay) + Number(l.bonus_total) - adv - otherTotal;
  }, [lineEdits]);
  const payPreviewTotal = useMemo(() => {
    if (!payDetail) return 0;
    return payDetail.lines.reduce((s, l) => s + lineNetPreview(l), 0);
  }, [payDetail, lineNetPreview]);

  async function saveLines() {
    { const numErrs = numericFieldErrors(); if (numErrs.length) { fail(numErrs.join(' ')); return; } }
    if (!payDetail) return;
    for (const l of payDetail.lines) {
      const edit = lineEdits[l.id];
      if (!edit) continue;
      const adv = parseNum(edit.adv);
      if (adv === null || Number.isNaN(adv) || adv < 0) { fail(`${l.full_name}: the advance deduction must be a number (0 or more).`); return; }
      if (adv > Number(l.advance_outstanding_before)) {
        fail(`${l.full_name}: the advance deduction Rs ${fmtRs(adv)} exceeds the outstanding advance balance Rs ${fmtRs(l.advance_outstanding_before)}.`);
        return;
      }
      for (const d of edit.others) {
        if (d.note.trim() === '' || parseNum(d.amount) === null || Number.isNaN(parseNum(d.amount))) {
          fail(`${l.full_name}: every other-deduction line needs a note and an amount (remove empty lines).`);
          return;
        }
        if ((parseNum(d.amount) ?? 0) < 0) {
          fail(`${l.full_name}: other-deduction amounts cannot be negative.`);
          return;
        }
      }
    }
    setBusy(true); fail(''); setNotice('');
    try {
      const r = await api<any>(`/payroll/${payDetail.id}/lines`, {
        method: 'POST',
        body: JSON.stringify({
          lines: payDetail.lines.map((l) => ({
            lineId: l.id,
            advanceDeduction: String(parseNum(lineEdits[l.id]?.adv ?? '0') ?? 0),
            otherDeductions: (lineEdits[l.id]?.others ?? []).map((d) => ({ note: d.note.trim(), amount: String(parseNum(d.amount) ?? 0) })),
          })),
        }),
      });
      notify(`Lines saved — total net pay is now Rs ${fmtRs(r.totalNet)}.`);
      await openPayroll(payDetail.id);
      await loadPayrolls();
    } catch (err: any) { fail(err.message); } finally { setBusy(false); }
  }

  async function doFinalise() {
    if (!payDetail) return;
    if (!paySessionId) { fail('Choose the counter session the salaries are paid from.'); return; }
    if (paySessionInvalid) { fail('Select a counter session from the list.'); return; }
    setBusy(true); fail(''); setNotice('');
    try {
      const r = await api<any>(`/payroll/${payDetail.id}/finalise`, { method: 'POST', body: JSON.stringify({ counterSessionId: paySessionId }) });
      notify(`Payroll finalised — ${r.companyDocNo ?? ''} · Branch serial ${r.branchSerialNo ?? ''}. Total net Rs ${fmtRs(r.totalNet)} paid out of the counter; the month's attendance is now locked.`);
      await openPayroll(payDetail.id);
      await loadPayrolls();
      try { setCounters(await api<CounterRow[]>('/counters?picker=1')); } catch { /* counters refresh is best-effort */ }
    } catch (err: any) { fail(err.message); } finally { setBusy(false); }
  }
  async function doUnfinalise() {
    if (!payDetail) return;
    setBusy(true); fail(''); setNotice('');
    try {
      await api(`/payroll/${payDetail.id}/unfinalise`, { method: 'POST', body: '{}' });
      notify('Payroll unfinalised — it is a draft again, the counter payment was reversed, bonuses were released and the month unlocked. (This needs the HR override right and the original counter session still open; the server enforces both.)');
      await openPayroll(payDetail.id);
      await loadPayrolls();
    } catch (err: any) { fail(err.message); } finally { setBusy(false); }
  }
  async function doPayDelete(id: string) {
    if (payDeleteReason.trim().length < 1) { fail('A delete reason is required.'); return; }
    setBusy(true); fail('');
    try {
      await api(`/payroll/${id}`, { method: 'DELETE', body: JSON.stringify({ reason: payDeleteReason.trim() }) });
      setPayDeletingId(null); setPayDeleteReason(''); setPayDetailsId(null);
      notify('Draft payroll deleted — the branch and month are free for a fresh prepare (restorable from the deleted view).');
      if (payDetail?.id === id) setPayDetail(null);
      await loadPayrolls(); if (payShowDeleted) await loadPayDeleted();
    } catch (err: any) { fail(err.message); } finally { setBusy(false); }
  }
  async function restorePayroll(id: string) {
    setBusy(true); fail(''); setNotice('');
    try {
      await api(`/payroll/${id}/restore`, { method: 'POST', body: '{}' });
      setPayDetailsId(null);
      notify('Payroll restored.');
      await loadPayrolls(); await loadPayDeleted();
    } catch (err: any) { fail(err.message); } finally { setBusy(false); }
  }

  // REQ-139 shortcuts. This page has several independent entry forms (one
  // per section tab pair), so F2/F8 bind to ONE form at a time: the one the
  // user last opened (its Create tab) or last focused into. A form counts
  // as rendered only while its section is grant-visible and its Create tab
  // shows (Salary also needs an employee chosen). When the bound form is
  // not rendered the binding falls back to the Attendance entry form while
  // its Create tab shows, and to nothing otherwise. While the advance post
  // confirmation or a payroll document is open, nothing is bound here at
  // all — those keep their existing behaviour exactly (in particular F2 on
  // an open draft payroll clicks Confirm finalise via the shell's
  // data-hotkey="post" scheme: the first F2 opens the rule-14 pop-up
  // confirmation, the second F2 confirms inside it, and the payroll
  // lines are saved with their own Save lines button).
  const formRendered: Record<HrForm, boolean> = {
    salary: sectionVisible(pages, 'hr_payroll.salary_setup') && !!salEmployeeId && salTab === 'create',
    attendance: isOwner === false && sectionVisible(pages, 'hr_payroll.attendance') && attTab === 'create',
    advance: isOwner === false && sectionVisible(pages, 'hr_payroll.advances') && advTab === 'create',
    bonus: isOwner === false && sectionVisible(pages, 'hr_payroll.bonuses') && bonusTab === 'create',
  };
  const boundForm: HrForm | null = (advPostConfirm || payDetail)
    ? null
    : formRendered[activeForm] ? activeForm
    : formRendered.attendance ? 'attendance'
    : null;
  const hrF8Label = boundForm === 'advance'
    ? (advEditingId ? 'Employee' : 'Branch')
    : boundForm === 'bonus'
      ? (bonusEditingId ? 'Bonus date' : 'Branch')
      : 'Employee';
  const hrKeys: StripKey[] = [
    { kbd: 'Enter', label: 'Next field' },
    { kbd: 'F2', label: 'Save form' },
    { kbd: 'F8', label: hrF8Label },
  ];
  usePageShortcuts({
    onSave: boundForm ? () => {
      if (boundForm === 'salary') void saveSalary();
      else if (boundForm === 'advance') void saveAdvance();
      else if (boundForm === 'bonus') void saveBonus();
      else void saveAttEntry();
    } : undefined,
    saveEnabled: !busy,
    onF8: boundForm ? () => {
      if (boundForm === 'salary') focusPicker(salEmpRef);
      else if (boundForm === 'advance') focusPicker(advBranchRef.current ? advBranchRef : advEmpRef);
      else if (boundForm === 'bonus') { if (bonusBranchRef.current) focusPicker(bonusBranchRef); else bonusDateRef.current?.focus(); }
      else focusPicker(attEmpRef);
    } : undefined,
  });

  const attEmployees = attBranchId ? staffForBranch(attBranchId) : activeStaff;
  const paySessions = payDetail ? openSessionsFor(payDetail.branch_id) : [];

  const salPager = useRecordPager(salShownHistory ?? [], (r: SalaryRow) => [
    fmtDate(r.effective_from), r.monthly_salary, r.note ?? '', fmtDate(r.created_at),
  ].join(' '));
  const attSummaryPager = useRecordPager(attSummary ?? [], (r: AttSummaryRow) => [
    r.fullName, r.present, r.absent, r.leavePaid, r.leaveUnpaid, r.halfDays, r.payableDays,
  ].join(' '));
  const attDailyPager = useRecordPager(attDaily ?? [], (r: AttDailyRow) => [
    r.full_name, fmtDate(r.att_date), ATT_STATUSES.find((s) => s.value === r.status)?.label ?? r.status,
    r.in_time ?? '', r.out_time ?? '', r.note ?? '', r.source,
  ].join(' '));
  const outstandingPager = useRecordPager(outstanding ?? [], (r: OutstandingRow) => [
    r.full_name, r.outstanding,
  ].join(' '));
  const advText = useCallback((d: AdvanceRow) => [
    d.company_doc_no ?? '', d.branch_serial_no ?? '', fmtDate(d.doc_date), d.employee_name,
    d.amount, d.reason ?? '', d.status, d.delete_reason ?? '',
  ].join(' '), []);
  const advShown = advShowDeleted ? advDeleted : advStatusFilter ? (advRows ? advRows.filter((d) => d.status === advStatusFilter) : null) : advRows;
  const advPager = useRecordPager(advShown ?? [], advText);
  const bonusText = useCallback((d: BonusRow) => [
    fmtDate(d.bonus_date), d.employee_name, d.occasion ?? '', d.amount,
    d.pay_mode === 'immediate' ? 'Immediate' : 'With salary', d.is_posted ? 'Paid / locked' : 'Unpaid',
    d.delete_reason ?? '',
  ].join(' '), []);
  const bonusShown = bonusShowDeleted ? bonusDeleted : bonusRows;
  const bonusPager = useRecordPager(bonusShown ?? [], bonusText);
  const payText = useCallback((d: PayrollRow) => [
    d.company_doc_no ?? '', d.branch_serial_no ?? '', d.branch_name, monthLabel(d.month),
    d.total_gross, d.total_bonuses, d.total_deductions, d.total_net, d.status, d.delete_reason ?? '',
  ].join(' '), []);
  const payShown = payShowDeleted ? payDeleted : payStatusFilter ? (payRows ? payRows.filter((d) => d.status === payStatusFilter) : null) : payRows;
  const payPager = useRecordPager(payShown ?? [], payText);

  // Existing-tab F2 = New (owner scheme, 15 Dec 2026). Several sections
  // stack on this page with independent tab pairs, so F2 New binds
  // only while NO create form is bound above (F2 Save wins whenever a
  // create form is open) and no payroll document / advance post
  // confirmation is open. The target is the section the user last
  // opened or focused (activeForm) when it sits on its Existing tab,
  // otherwise the first visible section on its Existing tab, in page
  // order. F8/Esc search keys ride along in that same state.
  type HrSection = HrForm | 'payroll';
  const hrExistingSections: { key: HrSection; label: string; open: () => void; focus: () => void }[] = [];
  if (sectionVisible(pages, 'hr_payroll.salary_setup') && salTab === 'existing') {
    hrExistingSections.push({
      key: 'salary', label: 'New salary entry',
      open: () => { setActiveForm('salary'); if (salEmployeeId) setSalTab('create'); },
      focus: () => { if (salEmployeeId) salAmountRef.current?.focus(); else focusPicker(salEmpRef); },
    });
  }
  if (isOwner === false && sectionVisible(pages, 'hr_payroll.attendance') && attTab === 'existing') {
    hrExistingSections.push({
      key: 'attendance', label: 'New attendance entry',
      open: () => { setAttTab('create'); setActiveForm('attendance'); },
      focus: () => focusPicker(attEmpRef),
    });
  }
  if (isOwner === false && sectionVisible(pages, 'hr_payroll.advances') && advTab === 'existing') {
    hrExistingSections.push({
      key: 'advance', label: 'New salary advance',
      open: () => { setAdvTab('create'); setActiveForm('advance'); },
      focus: () => focusPicker(advBranchRef.current ? advBranchRef : advEmpRef),
    });
  }
  if (isOwner === false && sectionVisible(pages, 'hr_payroll.bonuses') && bonusTab === 'existing') {
    hrExistingSections.push({
      key: 'bonus', label: 'New bonus',
      open: () => { setBonusTab('create'); setActiveForm('bonus'); },
      focus: () => { if (bonusBranchRef.current) focusPicker(bonusBranchRef); else bonusDateRef.current?.focus(); },
    });
  }
  if (isOwner === false && sectionVisible(pages, 'hr_payroll.payroll') && payTab === 'existing') {
    hrExistingSections.push({
      key: 'payroll', label: 'New payroll',
      open: () => setPayTab('create'),
      focus: () => focusPicker(payBranchRef),
    });
  }
  const hrNewTarget = hrExistingSections.find((s) => s.key === activeForm) ?? hrExistingSections[0] ?? null;
  const hrExistingActive = !boundForm && !advPostConfirm && !payDetail && hrNewTarget !== null;
  const hrHasSearch =
    (sectionVisible(pages, 'hr_payroll.salary_setup') && salTab === 'existing' && ((salOverview?.length ?? 0) > 0 || (salHistory?.length ?? 0) > 0)) ||
    (isOwner === false && sectionVisible(pages, 'hr_payroll.attendance') && attTab === 'existing' && ((attSummary?.length ?? 0) > 0 || (showDaily && (attDaily?.length ?? 0) > 0))) ||
    (isOwner === false && sectionVisible(pages, 'hr_payroll.advances') && advTab === 'existing' && ((outstanding?.length ?? 0) > 0 || (advShown?.length ?? 0) > 0)) ||
    (isOwner === false && sectionVisible(pages, 'hr_payroll.bonuses') && bonusTab === 'existing' && (bonusShown?.length ?? 0) > 0) ||
    (isOwner === false && sectionVisible(pages, 'hr_payroll.payroll') && payTab === 'existing' && (payShown?.length ?? 0) > 0);
  useExistingShortcuts({
    active: hrExistingActive,
    onNew: hrNewTarget
      ? () => {
          hrNewTarget.open();
          // The helper focuses the page's first field; re-focus the
          // target section's own first field once it has rendered.
          window.setTimeout(() => hrNewTarget.focus(), 120);
        }
      : undefined,
  });
  const hrExistingKeys: StripKey[] = hrNewTarget
    ? [
        { kbd: 'F2', label: hrNewTarget.label },
        ...(hrHasSearch
          ? [{ kbd: 'F8', label: 'Search' }, { kbd: 'Esc', label: 'Clear search' }]
          : []),
      ]
    : [];

  // Summary strips (plan sections 2-3): one per Existing list, figures from
  // the whole loaded set (deleted excluded unless Show-deleted is on, when
  // the Deleted card replaces the last card), click-to-filter where a card
  // maps to a list state. HR headline figures live on their own lists:
  // employees + present today on Attendance, advances outstanding on
  // Advances, payroll this month on Payroll.
  const salSummaryItems: SummaryItem[] = [
    { label: 'Employees with salary', value: salTotals.withSalary, onClick: () => setSalStatusFilter(salStatusFilter === 'set' ? '' : 'set'), active: salStatusFilter === 'set' },
    { label: 'Without salary', value: salTotals.withoutSalary, tone: 'delete', onClick: () => setSalStatusFilter(salStatusFilter === 'unset' ? '' : 'unset'), active: salStatusFilter === 'unset' },
    { label: 'Total monthly salary (Rs)', value: fmtRs(salTotals.total), tone: 'pay' },
    { label: 'Average salary (Rs)', value: fmtRs(salTotals.average) },
  ];
  const salHistorySummaryItems: SummaryItem[] = [
    { label: 'Salary entries', value: salHistory?.length ?? 0 },
    { label: 'Current salary (Rs)', value: currentSalary ? fmtRs(currentSalary.monthly_salary) : '—' },
    { label: 'Future entries', value: (salHistory ?? []).filter((r) => String(r.effective_from).slice(0, 10) > today()).length },
    ...(salShowDeleted ? [{ label: 'Deleted', value: salDeleted?.length ?? 0, tone: 'delete' as const }] : []),
  ];
  const attIsThisMonth = attMonth === thisMonth();
  const attTodayCount = (statuses: string[]) =>
    (attDaily ?? []).filter((r) => String(r.att_date).slice(0, 10) === today() && statuses.includes(r.status)).length;
  const attMonthSum = (pick: (r: AttSummaryRow) => number) =>
    (attSummary ?? []).reduce((s, r) => s + pick(r), 0);
  const attDailyFilter = (q: string) => () => { setShowDaily(true); attDailyPager.setQuery(q); };
  const attSummaryItems: SummaryItem[] = attIsThisMonth ? [
    { label: 'Employees', value: attSummary?.length ?? 0, onClick: () => attDailyPager.setQuery(''), active: attDailyPager.query === '' },
    { label: 'Present today', value: attTodayCount(['present']), onClick: attDailyFilter('Present'), active: showDaily && attDailyPager.query === 'Present' },
    { label: 'Absent today', value: attTodayCount(['absent']), onClick: attDailyFilter('Absent'), active: showDaily && attDailyPager.query === 'Absent' },
    { label: 'On leave today', value: attTodayCount(['leave_paid', 'leave_unpaid']), onClick: attDailyFilter('leave'), active: showDaily && attDailyPager.query === 'leave' },
    { label: 'Half day today', value: attTodayCount(['half_day']), onClick: attDailyFilter('Half day'), active: showDaily && attDailyPager.query === 'Half day' },
  ] : [
    { label: 'Employees', value: attSummary?.length ?? 0 },
    { label: 'Present (month)', value: attMonthSum((r) => r.present) },
    { label: 'Absent (month)', value: attMonthSum((r) => r.absent) },
    { label: 'On leave (month)', value: attMonthSum((r) => r.leavePaid + r.leaveUnpaid) },
    { label: 'Half days (month)', value: attMonthSum((r) => r.halfDays) },
  ];
  const advSummaryItems: SummaryItem[] = [
    { label: 'Advances', value: advRows?.length ?? 0, onClick: () => { setAdvShowDeleted(false); setAdvStatusFilter(''); }, active: !advShowDeleted && advStatusFilter === '' },
    { label: 'Draft', value: (advRows ?? []).filter((d) => d.status === 'draft').length, onClick: () => { setAdvShowDeleted(false); setAdvStatusFilter('draft'); }, active: !advShowDeleted && advStatusFilter === 'draft' },
    { label: 'Posted', value: (advRows ?? []).filter((d) => d.status === 'posted').length, tone: 'post', onClick: () => { setAdvShowDeleted(false); setAdvStatusFilter('posted'); }, active: !advShowDeleted && advStatusFilter === 'posted' },
    { label: 'Outstanding (Rs)', value: fmtRs((outstanding ?? []).reduce((s, r) => s + Number(r.outstanding), 0)) },
    advShowDeleted
      ? { label: 'Deleted', value: advDeleted?.length ?? 0, tone: 'delete' }
      : { label: 'Employees owing', value: outstanding?.length ?? 0 },
  ];
  const bonusSummaryItems: SummaryItem[] = [
    { label: 'Bonuses', value: bonusRows?.length ?? 0, onClick: () => { setBonusShowDeleted(false); bonusPager.setQuery(''); }, active: !bonusShowDeleted && bonusPager.query === '' },
    { label: 'Unpaid', value: (bonusRows ?? []).filter((d) => !d.is_posted).length, onClick: () => { setBonusShowDeleted(false); bonusPager.setQuery('Unpaid'); }, active: !bonusShowDeleted && bonusPager.query === 'Unpaid' },
    { label: 'Paid / locked', value: (bonusRows ?? []).filter((d) => d.is_posted).length, tone: 'pay', onClick: () => { setBonusShowDeleted(false); bonusPager.setQuery('Paid / locked'); }, active: !bonusShowDeleted && bonusPager.query === 'Paid / locked' },
    bonusShowDeleted
      ? { label: 'Deleted', value: bonusDeleted?.length ?? 0, tone: 'delete' }
      : { label: 'Unpaid (Rs)', value: fmtRs((bonusRows ?? []).filter((d) => !d.is_posted).reduce((s, d) => s + Number(d.amount), 0)) },
  ];
  const payThisMonth = (payRows ?? []).filter((d) => String(d.month).slice(0, 7) === thisMonth());
  const paySummaryItems: SummaryItem[] = [
    { label: 'Payrolls', value: payRows?.length ?? 0, onClick: () => { setPayShowDeleted(false); setPayStatusFilter(''); }, active: !payShowDeleted && payStatusFilter === '' },
    { label: 'Draft', value: (payRows ?? []).filter((d) => d.status === 'draft').length, onClick: () => { setPayShowDeleted(false); setPayStatusFilter('draft'); }, active: !payShowDeleted && payStatusFilter === 'draft' },
    { label: 'Finalised', value: (payRows ?? []).filter((d) => d.status === 'finalised').length, tone: 'post', onClick: () => { setPayShowDeleted(false); setPayStatusFilter('finalised'); }, active: !payShowDeleted && payStatusFilter === 'finalised' },
    payShowDeleted
      ? { label: 'Deleted', value: payDeleted?.length ?? 0, tone: 'delete' }
      : { label: 'Payrolls this month', value: payThisMonth.length },
    { label: 'Net this month (Rs)', value: fmtRs(payThisMonth.reduce((s, d) => s + Number(d.total_net), 0)), tone: 'pay' },
  ];

  // Each record's action set (Details excluded), rendered identically
  // in the table row and in the Details pop-up footer. Salary entries
  // have no row actions beyond Details, so their pop-up footer is
  // Close only.
  function advActions(d: AdvanceRow) {
    return (
      <>
        {!advShowDeleted && d.status === 'draft' && (
          <>
            <ActionButton action="edit" onClick={() => openAdvEdit(d)}>
              Edit
            </ActionButton>
            <ActionButton action="post" disabled={busy} onClick={() => setAdvPostConfirm(d)}>
              Post
            </ActionButton>
            <ActionButton action="delete" pageKey="hr_payroll.payroll" onClick={() => { setAdvDeletingId(d.id); setAdvDeleteReason(''); }}>
              Delete
            </ActionButton>
          </>
        )}
        {advShowDeleted && (
          <ActionButton action="restore" disabled={busy} onClick={() => setRestoringAdv(d)}>
            Restore
          </ActionButton>
        )}
      </>
    );
  }

  function bonusActions(d: BonusRow) {
    return (
      <>
        {!bonusShowDeleted && !d.is_posted && (
          <>
            <ActionButton action="edit" onClick={() => openBonusEdit(d)}>
              Edit
            </ActionButton>
            <ActionButton action="delete" pageKey="hr_payroll.payroll" onClick={() => { setBonusDeletingId(d.id); setBonusDeleteReason(''); }}>
              Delete
            </ActionButton>
          </>
        )}
        {bonusShowDeleted && (
          <ActionButton action="restore" disabled={busy} onClick={() => setRestoringBonus(d)}>
            Restore
          </ActionButton>
        )}
      </>
    );
  }

  function payActions(d: PayrollRow) {
    return (
      <>
        {!payShowDeleted && d.status === 'draft' && (
          <ActionButton action="delete" pageKey="hr_payroll.payroll" onClick={() => { setPayDeletingId(d.id); setPayDeleteReason(''); }}>
            Delete draft
          </ActionButton>
        )}
        {payShowDeleted && (
          <ActionButton action="restore" disabled={busy} onClick={() => setRestoringPay(d)}>
            Restore
          </ActionButton>
        )}
      </>
    );
  }

  const detailsSalary = salDetailsId ? (salShownHistory ?? []).find((r) => r.id === salDetailsId) ?? null : null;
  const detailsAdvance = advDetailsId ? (advShown ?? []).find((d) => d.id === advDetailsId) ?? null : null;
  const detailsBonus = bonusDetailsId ? (bonusShown ?? []).find((d) => d.id === bonusDetailsId) ?? null : null;
  const detailsPayroll = payDetailsId ? (payShown ?? []).find((d) => d.id === payDetailsId) ?? null : null;

  return (
    <div>
      {boundForm
        ? <ShortcutStrip keys={hrKeys} />
        : hrExistingActive && <ShortcutStrip keys={hrExistingKeys} />}
      {error && <p className="gv-error">{error}</p>}
      {notice && <p style={{ color: 'var(--gv-accent)' }}>{notice}</p>}

      {/* ================= SALARY SETUP ================= */}
      {sectionVisible(pages, 'hr_payroll.salary_setup') && (<>
      <h2>Salary Setup</h2>
      <div className="gv-card" style={{ padding: '1.25rem', marginBottom: '1.25rem' }}>
        <SummaryStrip items={salSummaryItems} loading={salOverview === null} />
        <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'end', flexWrap: 'wrap', marginBottom: '1rem' }}>
          <div className="gv-field" style={{ minWidth: 'min(14rem, 100%)', marginBottom: 0 }}>
            <label>Branch</label>
            <SearchSelect
              ariaLabel="Filter by branch"
              placeholder="All branches"
              emptyText="No branch found"
              value={salBranchFilter}
              options={branches.map(branchOption)}
              onChange={setSalBranchFilter}
              onInvalidChange={setSalBranchInvalid}
            />
          </div>
          <div className="gv-field" style={{ minWidth: 'min(12rem, 100%)', marginBottom: 0 }}>
            <label>Sort</label>
            <select value={salSort} onChange={(e) => setSalSort(e.target.value as typeof salSort)} style={selectStyle} aria-label="Sort employees">
              <option value="name">Name</option>
              <option value="salaryDesc">Salary (high to low)</option>
              <option value="salaryAsc">Salary (low to high)</option>
            </select>
          </div>
          <button type="button" className="gv-btn-secondary" disabled={salSelected.size === 0} onClick={() => { setBulkOpen((o) => !o); setActiveForm('salary'); }}>
            Bulk increment{salSelected.size > 0 ? ` (${salSelected.size} selected)` : ''}
          </button>
          <button type="button" className="gv-btn-secondary" onClick={() => { if (salBranchInvalid) { fail('Select a branch from the list.'); return; } exportSalaryCsv(); }}>Export CSV</button>
          <ActionButton action="print" pageKey="hr_payroll.salary_setup" onClick={() => { if (salBranchInvalid) { fail('Select a branch from the list.'); return; } printSalaryList(); }}>Print list</ActionButton>
        </div>

        {bulkOpen && (
          <div style={{ border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)', padding: '1rem', marginBottom: '1rem' }}>
            <h3 style={{ marginTop: 0 }}>Bulk increment</h3>
            <form onSubmit={(e) => { e.preventDefault(); void doBulkPreview(); }} onKeyDown={formEnterChain}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(14rem, 100%), 1fr))', gap: '0 1rem' }}>
                <div className="gv-field">
                  <label>Increment type</label>
                  <select value={bulkMode} onChange={(e) => setBulkMode(e.target.value as typeof bulkMode)} style={selectStyle}>
                    <option value="percent">Percent (%)</option>
                    <option value="amount">Fixed amount (Rs)</option>
                  </select>
                </div>
                <div className="gv-field">
                  <label>{bulkMode === 'percent' ? 'Increase (%)' : 'Increase (Rs)'}</label>
                  <NumericInput kind={bulkMode === 'percent' ? 'percent' : 'amount'} label="Increase" maxValue={bulkMode === 'percent' ? 1000 : undefined} value={bulkValue} onChange={(e) => setBulkValue(e.target.value)} placeholder="0" aria-label="Bulk increment value" />
                </div>
                <div className="gv-field">
                  <label>Effective from</label>
                  <input type="date" value={bulkFrom} onChange={(e) => setBulkFrom(e.target.value)} />
                </div>
                <div className="gv-field">
                  <label>Note</label>
                  <input value={bulkNote} onChange={(e) => setBulkNote(e.target.value)} placeholder="e.g. Annual increment" />
                </div>
              </div>
            </form>
            {bulkRows.length === 0
              ? <ListEmpty>Tick employees in the table below to preview the increment.</ListEmpty>
              : (
                <div className="gv-table-wrap">
                  <table className="gv-table" style={{ width: '100%' }}>
                    <thead><tr><th>Employee</th><th className="gv-num">Current (Rs)</th><th className="gv-num">Increase (Rs)</th><th className="gv-num">New salary (Rs)</th></tr></thead>
                    <tbody>
                      {bulkRows.map((r) => (
                        <tr key={r.employeeId}>
                          <td>{r.fullName}</td>
                          <td className="gv-num">{fmtRs(r.oldSalary)}</td>
                          <td className="gv-num">{fmtRs(r.inc)}</td>
                          <td className="gv-num"><strong>{fmtRs(r.newSalary)}</strong></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginTop: '0.75rem' }}>
              <button type="button" className="gv-btn" style={{ width: 'auto' }} disabled={busy || bulkRows.length === 0} onClick={() => void doBulkPreview()}>
                Apply to {bulkRows.length} employee(s)
              </button>
              <button type="button" className="gv-btn-secondary" onClick={() => setBulkOpen(false)}>Close</button>
            </div>
          </div>
        )}

        {salOverview === null && <ListLoading />}
        {salOverview !== null && salOverviewFiltered.length === 0 && <ListEmpty>No employees match.</ListEmpty>}
        {salOverview !== null && salOverviewFiltered.length > 0 && (
          <>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
            <div style={{ flex: '1 1 20rem', minWidth: 0 }}>
              <RecordPagerBar pager={salOverviewPager} noun="employees" />
            </div>
          <ListExportButtons
            title="Salary list"
            pageKey="hr_payroll.salary_setup"
            rows={salOverviewPager.filteredRows}
            criteria={[
              salBranchFilter ? `Branch: ${branchName(salBranchFilter)}` : '',
              salStatusFilter === 'set' ? 'Status: Set' : salStatusFilter === 'unset' ? 'Status: Not set' : '',
              salSort === 'salaryDesc' ? 'Sort: Salary (high to low)' : salSort === 'salaryAsc' ? 'Sort: Salary (low to high)' : '',
              salOverviewPager.query.trim() ? `Search: "${salOverviewPager.query.trim()}"` : '',
            ].filter(Boolean).join(' · ') || undefined}
            columns={[
              { header: 'Employee', value: (r) => r.fullName, width: 28 },
              { header: 'Branch', value: (r) => r.branchName, width: 24 },
              { header: 'Role', value: (r) => r.roleName, width: 22 },
              { header: 'Current salary (Rs)', value: (r) => r.currentSalary, kind: 'money', total: true },
              { header: 'Effective since', value: (r) => r.effectiveFrom, kind: 'date' },
              { header: 'Last increment (Rs)', value: (r) => r.lastIncrementRs, kind: 'money' },
              { header: 'Last increment (%)', value: (r) => r.lastIncrementPct, kind: 'percent' },
              { header: 'Status', value: (r) => (r.currentSalary === null ? 'Not set' : 'Set') },
            ]}
          />
          </div>
          <div className="gv-table-wrap">
            <table className="gv-table" style={{ width: '100%' }}>
              <thead><tr>
                <th>
                  <input
                    type="checkbox" aria-label="Select all employees with salary"
                    checked={salOverviewFiltered.filter((r) => r.currentSalary !== null).every((r) => salSelected.has(r.employeeId)) && salOverviewFiltered.some((r) => r.currentSalary !== null)}
                    onChange={(e) => setSalSelected(e.target.checked
                      ? new Set(salOverviewFiltered.filter((r) => r.currentSalary !== null).map((r) => r.employeeId))
                      : new Set())}
                  />
                </th>
                <th>Employee</th><th>Branch</th><th>Role</th>
                <th className="gv-num">Current salary (Rs)</th><th>Effective since</th>
                <th className="gv-num">Last increment</th><th>Status</th><th>Action</th>
              </tr></thead>
              <tbody>
                {salOverviewPager.pageRows.map((r) => (
                  <tr key={r.employeeId} style={r.currentSalary === null ? { background: 'color-mix(in srgb, var(--gv-danger) 6%, transparent)' } : undefined}>
                    <td>
                      <input
                        type="checkbox" aria-label={`Select ${r.fullName} for bulk increment`}
                        disabled={r.currentSalary === null}
                        checked={salSelected.has(r.employeeId)}
                        onChange={(e) => setSalSelected((prev) => {
                          const next = new Set(prev);
                          if (e.target.checked) next.add(r.employeeId); else next.delete(r.employeeId);
                          return next;
                        })}
                      />
                    </td>
                    <td><strong>{r.fullName}</strong></td>
                    <td>{r.branchName}</td>
                    <td>{r.roleName}</td>
                    <td className="gv-num">{r.currentSalary === null ? '—' : fmtRs(r.currentSalary)}</td>
                    <td>{r.effectiveFrom ? fmtDate(r.effectiveFrom) : '—'}</td>
                    <td className="gv-num">{r.lastIncrementRs === null ? '—' : `Rs ${fmtRs(r.lastIncrementRs)}${r.lastIncrementPct !== null ? ` (${fmtNum(r.lastIncrementPct)}%)` : ''}`}</td>
                    <td>{r.currentSalary === null ? <ToneBadge tone="danger">Not set</ToneBadge> : <ToneBadge tone="ok">Set</ToneBadge>}</td>
                    <td>
                      <ActionStack>
                        <ActionButton action="history" onClick={() => openSalEmployee(r.employeeId, 'existing')}>History</ActionButton>
                        <ActionButton action="edit" pageKey="hr_payroll.salary_setup" onClick={() => openSalEmployee(r.employeeId, 'create')}>
                          {r.currentSalary === null ? 'Set salary' : 'New entry'}
                        </ActionButton>
                      </ActionStack>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </>
        )}

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(16rem, 100%), 1fr))', gap: '0 1rem', marginTop: '1.25rem' }}>
          <div className="gv-field">
            <label>Employee</label>
            <div ref={salEmpRef} onFocus={() => setActiveForm('salary')}>
              <SearchSelect
                ariaLabel="Employee"
                placeholder="Select employee…"
                emptyText="No employee found"
                value={salEmployeeId}
                options={activeStaff.map(staffOption)}
                onChange={(id) => { setActiveForm('salary'); setSalEmployeeId(id); setSalDetailsId(null); setSalEditingId(null); setSalShowDeleted(false); }}
                onInvalidChange={setSalEmpInvalid}
              />
            </div>
            {salEmployeeId && (
              <span className="gv-muted" style={{ fontSize: '0.85rem' }}>
                Current salary: {currentSalary ? <>Rs {fmtRs(currentSalary.monthly_salary)} since {fmtDate(currentSalary.effective_from)}</> : 'not set'}
                {' '}· Pay method: {staffById.get(salEmployeeId)?.pay_method === 'daily' ? 'Daily' : staffById.get(salEmployeeId)?.pay_method ? 'Monthly' : '—'}{staffById.get(salEmployeeId)?.employee_code ? ` · Code: ${staffById.get(salEmployeeId)?.employee_code}` : ''}
              </span>
            )}
          </div>
        </div>
        {salEmployeeId && (
          <>
            <RecordTabs
              createLabel={salEditingId ? 'Edit Salary Entry' : 'Create New Salary Entry'}
              existingLabel={`Existing Salary Entries${salHistory ? ` (${salHistory.length})` : ''}`}
              active={salTab}
              onChange={(t) => { setSalTab(t); if (t === 'create') setActiveForm('salary'); if (t === 'existing') { setSalEditingId(null); } }}
            />
            {salTab === 'existing' && (
            <>
            <SummaryStrip items={salHistorySummaryItems} loading={salHistory === null} />
            <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap', marginBottom: '1rem' }}>
              <h3 style={{ margin: 0 }}>{salShowDeleted ? 'Deleted salary entries' : 'Existing salary entries'}</h3>
              <ShowDeletedToggle showDeleted={salShowDeleted} onToggle={() => setSalShowDeleted((v) => !v)} noun="entries" />
            </div>
            {salShownHistory === null && <ListLoading />}
            {salShownHistory !== null && salShownHistory.length === 0 && (
              <ListEmpty>{salShowDeleted ? 'No deleted salary entries.' : 'No salary entries yet for this employee.'}</ListEmpty>
            )}
            {salShownHistory !== null && salShownHistory.length > 0 && (
              <>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
                <div style={{ flex: '1 1 20rem', minWidth: 0 }}>
                  <RecordPagerBar pager={salPager} noun="entries" />
                </div>
              <ListExportButtons
                title={salShowDeleted ? 'Deleted salary entries' : 'Existing salary entries'}
                pageKey="hr_payroll.salary_setup"
                rows={salPager.filteredRows}
                criteria={[
                  `Employee: ${staffById.get(salEmployeeId)?.full_name ?? salEmployeeId}`,
                  salShowDeleted ? 'Deleted records' : '',
                  salPager.query.trim() ? `Search: "${salPager.query.trim()}"` : '',
                ].filter(Boolean).join(' · ')}
                columns={[
                  { header: 'Effective from', value: (r) => r.effective_from, kind: 'date' },
                  { header: 'Recorded', value: (r) => r.created_at, kind: 'date' },
                  { header: 'Status', value: (r) => (r.deleted_at ? 'Deleted' : currentSalary?.id === r.id ? 'Current' : 'Not current') },
                  { header: 'Monthly salary (Rs)', value: (r) => Number(r.monthly_salary), kind: 'money' },
                  { header: 'Note', value: (r) => r.note, width: 40 },
                  ...(salShowDeleted
                    ? [{ header: 'Delete reason', value: (r: SalaryRow) => r.delete_reason ?? null, width: 40 }]
                    : []),
                ]}
              />
              </div>
              <div className="gv-table-wrap">
                <table className="gv-table" style={{ width: '100%' }}>
                  <thead><tr><th>Effective from</th><th>Status</th><th className="gv-num">Monthly salary (Rs)</th><th>Note</th><th>Action</th></tr></thead>
                  <tbody>
                    {salPager.pageRows.map((r) => (
                      <tr key={r.id}>
                        <td><strong>{fmtDate(r.effective_from)}</strong><br /><span className="gv-muted">Recorded {fmtDate(r.created_at)}</span></td>
                        <td>{r.deleted_at ? <DeletedBadge /> : currentSalary?.id === r.id ? <ToneBadge tone="ok">Current</ToneBadge> : <ToneBadge tone="muted">Not current</ToneBadge>}</td>
                        <td className="gv-num">{fmtRs(r.monthly_salary)}</td>
                        <td>{r.note ?? '—'}{r.delete_reason ? <><br /><span className="gv-muted">Deleted: {r.delete_reason}</span></> : null}</td>
                        <td>
                          <ActionStack>
                            <ActionButton action="details" onClick={() => setSalDetailsId(r.id)}>Details</ActionButton>
                            {!salShowDeleted && (
                              <>
                                <ActionButton action="edit" pageKey="hr_payroll.salary_setup" onClick={() => openSalEdit(r)}>Edit</ActionButton>
                                <ActionButton action="delete" pageKey="hr_payroll.salary_setup" onClick={() => { setSalDeleting(r); setSalDeleteReason(''); }}>Delete</ActionButton>
                              </>
                            )}
                            {salShowDeleted && (
                              <ActionButton action="restore" pageKey="hr_payroll.salary_setup" disabled={busy} onClick={() => setSalRestoring(r)}>Restore</ActionButton>
                            )}
                          </ActionStack>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              </>
            )}
            </>
            )}
            {detailsSalary && (
              <DetailsDialog
                title={staffById.get(salEmployeeId)?.full_name ?? 'Salary entry'}
                badge={detailsSalary.deleted_at ? <DeletedBadge /> : currentSalary?.id === detailsSalary.id ? <ToneBadge tone="ok">Current</ToneBadge> : <ToneBadge tone="muted">Not current</ToneBadge>}
                onClose={() => setSalDetailsId(null)}
                actions={salShowDeleted ? (
                  <ActionButton action="restore" pageKey="hr_payroll.salary_setup" disabled={busy} onClick={() => setSalRestoring(detailsSalary)}>Restore</ActionButton>
                ) : (
                  <>
                    <ActionButton action="edit" pageKey="hr_payroll.salary_setup" onClick={() => openSalEdit(detailsSalary)}>Edit</ActionButton>
                    <ActionButton action="delete" pageKey="hr_payroll.salary_setup" onClick={() => { setSalDeleting(detailsSalary); setSalDeleteReason(''); }}>Delete</ActionButton>
                  </>
                )}
              >
                <div style={{ display: 'flex', gap: '0.5rem 1.25rem', flexWrap: 'wrap' }}>
                  <span><span className="gv-muted">Effective from: </span>{fmtDate(detailsSalary.effective_from)}</span>
                  <span><span className="gv-muted">Monthly salary: </span>Rs {fmtRs(detailsSalary.monthly_salary)}</span>
                  <span><span className="gv-muted">Recorded: </span>{fmtDate(detailsSalary.created_at)}</span>
                  {detailsSalary.note && <span><span className="gv-muted">Note: </span>{detailsSalary.note}</span>}
                  {detailsSalary.delete_reason && <span><span className="gv-muted">Delete reason: </span>{detailsSalary.delete_reason}</span>}
                </div>
              </DetailsDialog>
            )}
            {salTab === 'create' && (
            <form onSubmit={saveSalary} onFocus={() => setActiveForm('salary')} onKeyDown={formEnterChain}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(14rem, 100%), 1fr))', gap: '0 1rem' }}>
                <div className="gv-field">
                  <label>Current salary (Rs)</label>
                  <input value={salCurrentAmt === null ? 'Not set' : fmtRs(salCurrentAmt)} readOnly aria-label="Current salary" />
                </div>
                <div className="gv-field">
                  <label>Increase by (Rs)</label>
                  <NumericInput kind="amount" label="Increase by (Rs)" value={salIncRs} onChange={(e) => salIncRsChanged(e.target.value)} placeholder="0" disabled={salCurrentAmt === null} aria-label="Increase by rupees" />
                </div>
                <div className="gv-field">
                  <label>Increase by (%)</label>
                  <NumericInput kind="percent" label="Increase by (%)" maxValue={1000} value={salIncPct} onChange={(e) => salIncPctChanged(e.target.value)} placeholder="0" disabled={salCurrentAmt === null} aria-label="Increase by percent" />
                </div>
                <div className="gv-field">
                  <label>New monthly salary (Rs)</label>
                  <NumericInput kind="amount" label="New monthly salary (Rs)" ref={salAmountRef} value={salAmount} onChange={(e) => salAmountChanged(e.target.value)} placeholder="0" />
                </div>
                <div className="gv-field">
                  <label>Effective from</label>
                  <input type="date" value={salFrom} onChange={(e) => setSalFrom(e.target.value)} />
                </div>
                <div className="gv-field">
                  <label>Note</label>
                  <input value={salNote} onChange={(e) => setSalNote(e.target.value)} placeholder="e.g. Annual increment" />
                </div>
              </div>
              <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                <button className="gv-btn" type="submit" disabled={busy} style={{ width: 'auto' }}>
                  {busy ? <><VaultWheel size="sm" /> Saving…</> : salEditingId ? 'Save changes' : 'Save salary entry'}
                </button>
                {salEditingId && (
                  <button type="button" className="gv-btn-secondary" onClick={() => { resetSalForm(); setSalTab('existing'); }}>Cancel edit</button>
                )}
              </div>
            </form>
            )}
          </>
        )}

        {salDeleting && (
          <InlineDeleteConfirm
            title="Delete this salary entry?"
            impact={`Salary Rs ${fmtRs(salDeleting.monthly_salary)} effective ${fmtDate(salDeleting.effective_from)} for ${staffById.get(salEmployeeId)?.full_name ?? 'this employee'} will be deleted${currentSalary?.id === salDeleting.id ? ' — the previous entry becomes current' : ''}. It can be restored from the deleted view.`}
            reason={salDeleteReason}
            onReasonChange={setSalDeleteReason}
            onConfirm={() => void doSalDelete()}
            onCancel={() => setSalDeleting(null)}
            busy={busy}
            confirmLabel="Delete entry"
            reasonLabel="Reason for deleting this salary entry"
          />
        )}
        {salRestoring && (
          <ConfirmAction
            title="Restore this salary entry?"
            impact={`Salary Rs ${fmtRs(salRestoring.monthly_salary)} effective ${fmtDate(salRestoring.effective_from)} for ${staffById.get(salEmployeeId)?.full_name ?? 'this employee'} returns to the history.`}
            confirmLabel="Restore"
            busyLabel="Restoring…"
            busy={busy}
            onConfirm={() => void doSalRestore()}
            onCancel={() => setSalRestoring(null)}
          />
        )}
        {bulkConfirm && (
          <ConfirmAction
            title="Apply bulk increment?"
            impact={`${bulkMode === 'percent' ? `${bulkValue}%` : `Rs ${fmtRs(parseNum(bulkValue) ?? 0)}`} increase for ${(bulkPreview?.rows ?? bulkRows).length} employee(s) from ${fmtDate(bulkFrom)} — total monthly salary rises by Rs ${fmtRs(bulkPreview ? bulkPreview.rows.reduce((sum: number, r: any) => sum + Number(r.increase_rs ?? 0), 0) : bulkRows.reduce((sum, r) => sum + r.inc, 0))}. One salary entry is created per employee.${bulkPreview && bulkPreview.skipped.length > 0 ? ` Skipped: ${bulkPreview.skipped.map((x: any) => `${x.full_name} (${x.reason})`).join('; ')}.` : ''}${bulkPreview && bulkPreview.paidMonthConflicts.length > 0 ? ` Payroll already prepared/finalised for ${bulkPreview.paidMonthConflicts.length} employee(s) in ${monthLabel(bulkFrom.slice(0, 7))} — you will be asked to confirm.` : ''}`}
            confirmLabel="Apply increment"
            busyLabel="Applying…"
            busy={busy}
            onConfirm={() => void doBulkIncrement()}
            onCancel={() => { setBulkConfirm(false); setBulkPreview(null); }}
          />
        )}
        {salPaidWarn && (
          <ConfirmAction
            title="Payroll already prepared for this month"
            impact={salPaidWarn.message}
            confirmLabel="Save anyway"
            busyLabel="Saving…"
            busy={busy}
            onConfirm={() => { const retry = salPaidWarn.retry; setSalPaidWarn(null); void retry(); }}
            onCancel={() => setSalPaidWarn(null)}
          />
        )}
      </div>

      {/* ================= ATTENDANCE ================= */}
      </>)}
      {isOwner === false && sectionVisible(pages, 'hr_payroll.attendance') && (<>
      <h2 style={{ marginTop: '2rem' }}>Attendance</h2>
      <p className="gv-muted" style={{ marginTop: '-0.5rem' }}>
        A locked month refuses all edits.
      </p>
      <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'end', flexWrap: 'wrap', marginBottom: '1rem' }}>
        <div className="gv-field" style={{ minWidth: 'min(16rem, 100%)' }}>
          <label>Branch</label>
          <SearchSelect
            ariaLabel="Branch"
            placeholder="Select branch…"
            emptyText="No branch found"
            value={attBranchId}
            options={branches.map(branchOption)}
            onChange={setAttBranchId}
            onInvalidChange={setAttBranchInvalid}
          />
        </div>
        <div className="gv-field" style={{ minWidth: 'min(12rem, 100%)' }}>
          <label>Month</label>
          <input type="month" value={attMonth} onChange={(e) => setAttMonth(e.target.value)} style={inputStyle} />
        </div>
        {attLocked === true
          ? <button className="gv-btn-secondary" disabled={busy} onClick={() => setPendingLock(false)}>Unlock (override)</button>
          : <button className="gv-btn-secondary" disabled={busy} onClick={() => setPendingLock(true)}>Lock this month</button>}
        {attLocked !== null && <span className="gv-muted">{attLocked ? 'This month is LOCKED — entries are refused.' : 'This month is open for entries.'}</span>}
      </div>
      <p className="gv-muted" style={{ fontSize: '0.85rem', marginTop: '-0.5rem' }}>
        Unlocking requires the HR override right.
      </p>

      <RecordTabs
        createLabel="Create New Attendance Entry"
        existingLabel={`Existing Attendance${attDaily ? ` (${attDaily.length})` : ''}`}
        active={attTab}
        onChange={(t) => { setAttTab(t); if (t === 'create') setActiveForm('attendance'); }}
      />

      {attTab === 'existing' && (
      <>
      <SummaryStrip items={attSummaryItems} loading={attSummary === null || (attIsThisMonth && attDaily === null)} />
      {attSummary === null && <WaitState size="md" />}
      {attSummary !== null && attSummary.length === 0 && <p className="gv-muted">No active employees in this branch yet.</p>}
      {attSummary !== null && attSummary.length > 0 && (
        <>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
          <div style={{ flex: '1 1 20rem', minWidth: 0 }}>
            <RecordPagerBar pager={attSummaryPager} noun="employees" />
          </div>
        <ListExportButtons
          title="Attendance summary"
          pageKey="hr_payroll.attendance"
          rows={attSummaryPager.filteredRows}
          criteria={[
            attBranchId ? `Branch: ${branchName(attBranchId)}` : '',
            attMonth ? `Month: ${monthLabel(attMonth)}` : '',
            attSummaryPager.query.trim() ? `Search: "${attSummaryPager.query.trim()}"` : '',
          ].filter(Boolean).join(' · ') || undefined}
          columns={[
            { header: 'Employee', value: (r) => r.fullName, width: 28 },
            { header: 'Present', value: (r) => r.present, kind: 'count', total: true },
            { header: 'Absent', value: (r) => r.absent, kind: 'count', total: true },
            { header: 'Paid leave', value: (r) => r.leavePaid, kind: 'count', total: true },
            { header: 'Unpaid leave', value: (r) => r.leaveUnpaid, kind: 'count', total: true },
            { header: 'Half days', value: (r) => r.halfDays, kind: 'count', total: true },
            { header: 'Payable days', value: (r) => Number(r.payableDays), kind: 'decimal', total: true },
          ]}
        />
        </div>
        <div style={{ overflowX: 'auto' }}>
          <div className="gv-table-wrap">
          <table className="gv-table">
            <thead>
              <tr><th>Employee</th><th className="gv-num">Present</th><th className="gv-num">Absent</th><th className="gv-num">Paid leave</th><th className="gv-num">Unpaid leave</th><th className="gv-num">Half days</th><th className="gv-num">Payable days</th></tr>
            </thead>
            <tbody>
              {attSummaryPager.pageRows.map((r) => (
                <tr key={r.employeeId}>
                  <td>{r.fullName}</td>
                  <td className="gv-num">{r.present}</td>
                  <td className="gv-num">{r.absent}</td>
                  <td className="gv-num">{r.leavePaid}</td>
                  <td className="gv-num">{r.leaveUnpaid}</td>
                  <td className="gv-num">{r.halfDays}</td>
                  <td className="gv-num">{fmtNum(r.payableDays)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </div>
        </>
      )}
      <p>
        <button className="gv-btn-secondary" onClick={() => setShowDaily((v) => !v)}>{showDaily ? 'Hide day-by-day entries' : 'Show day-by-day entries'}</button>
      </p>
      {showDaily && attDaily !== null && (
        attDaily.length === 0
          ? <p className="gv-muted">No attendance entries recorded for this branch and month yet.</p>
          : (
            <>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
              <div style={{ flex: '1 1 20rem', minWidth: 0 }}>
                <RecordPagerBar pager={attDailyPager} noun="entries" />
              </div>
            <ListExportButtons
              title="Attendance entries"
              pageKey="hr_payroll.attendance"
              rows={attDailyPager.filteredRows}
              criteria={[
                attBranchId ? `Branch: ${branchName(attBranchId)}` : '',
                attMonth ? `Month: ${monthLabel(attMonth)}` : '',
                attDailyPager.query.trim() ? `Search: "${attDailyPager.query.trim()}"` : '',
              ].filter(Boolean).join(' · ') || undefined}
              columns={[
                { header: 'Employee', value: (r) => r.full_name, width: 28 },
                { header: 'Date', value: (r) => r.att_date, kind: 'date' },
                { header: 'Status', value: (r) => ATT_STATUSES.find((st) => st.value === r.status)?.label ?? r.status },
                { header: 'In', value: (r) => r.in_time },
                { header: 'Out', value: (r) => r.out_time },
                { header: 'Note', value: (r) => r.note, width: 40 },
                { header: 'Source', value: (r) => r.source },
              ]}
            />
            </div>
            <div style={{ overflowX: 'auto' }}>
              <div className="gv-table-wrap">
              <table className="gv-table">
                <thead>
                  <tr><th>Employee</th><th>Date</th><th>Status</th><th>In</th><th>Out</th><th>Note</th><th>Source</th></tr>
                </thead>
                <tbody>
                  {attDailyPager.pageRows.map((r, ix) => (
                    <tr key={`${r.employee_id}-${r.att_date}-${ix}`}>
                      <td>{r.full_name}</td>
                      <td>{fmtDate(r.att_date)}</td>
                      <td><ToneBadge tone={r.status === 'present' ? 'ok' : r.status === 'absent' || r.status === 'leave_unpaid' ? 'danger' : 'muted'}>{ATT_STATUSES.find((s) => s.value === r.status)?.label ?? r.status}</ToneBadge></td>
                      <td>{r.in_time ?? '—'}</td>
                      <td>{r.out_time ?? '—'}</td>
                      <td>{r.note ?? '—'}</td>
                      <td>{r.source}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            </div>
            </>
          )
      )}

      </>
      )}

      {attTab === 'create' && (
      <>
      <form onSubmit={saveAttEntry} onFocus={() => setActiveForm('attendance')} onKeyDown={formEnterChain} className="gv-card" style={{ padding: '1.25rem' }}>
        <h4 style={{ marginTop: 0 }}>Record / correct a day</h4>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(16rem, 100%), 1fr))', gap: '0 1rem' }}>
          <div className="gv-field">
            <label>Employee</label>
            <div ref={attEmpRef}>
              <SearchSelect
                ariaLabel="Employee"
                placeholder="Select employee…"
                emptyText="No employee found"
                value={attEmpId}
                options={attEmployees.map(staffOption)}
                onChange={setAttEmpId}
                onInvalidChange={setAttEmpInvalid}
              />
            </div>
          </div>
          <div className="gv-field">
            <label>Date</label>
            <input type="date" value={attDate} onChange={(e) => setAttDate(e.target.value)} />
          </div>
          <div className="gv-field">
            <label>Status</label>
            <select value={attStatus} onChange={(e) => setAttStatus(e.target.value)} style={selectStyle}>
              {ATT_STATUSES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
          </div>
          <div className="gv-field">
            <label>In time (optional)</label>
            <input value={attIn} onChange={(e) => setAttIn(e.target.value)} placeholder="09:00" />
          </div>
          <div className="gv-field">
            <label>Out time (optional)</label>
            <input value={attOut} onChange={(e) => setAttOut(e.target.value)} placeholder="18:00" />
          </div>
          <div className="gv-field">
            <label>Note (optional)</label>
            <input value={attNote} onChange={(e) => setAttNote(e.target.value)} placeholder="Optional note" />
          </div>
        </div>
        <button className="gv-btn" type="submit" disabled={busy} style={{ width: 'auto' }}>{busy ? <><VaultWheel size="sm" /> Saving…</> : 'Save entry'}</button>
      </form>

      <div className="gv-card" style={{ padding: '1.25rem', marginTop: '1rem' }}>
        <h4 style={{ marginTop: 0 }}>Import attendance (CSV paste)</h4>
        <p className="gv-muted" style={{ marginTop: '-0.25rem' }}>
          One row per employee per day, matched by <strong>employee code</strong>:<br />
          <code>employeeCode,date,status,inTime,outTime,note</code> — status is one of present, absent,
          leave_paid, leave_unpaid, half_day. Rows for a locked month are refused.
        </p>
        <textarea value={importText} onChange={(e) => setImportText(e.target.value)} rows={6}
          style={{ ...inputStyle, fontFamily: 'monospace', fontSize: '0.85rem' }}
          placeholder={'EMP001,2026-12-01,present,09:02,18:05,\nEMP002,2026-12-01,leave_unpaid,,,'} />
        {importResult && <p style={{ margin: '0.5rem 0 0' }}>{importResult}</p>}
        <div style={{ marginTop: '0.75rem' }}>
          <button className="gv-btn" disabled={busy} onClick={doImport} style={{ width: 'auto' }}>{busy ? <><VaultWheel size="sm" /> Importing…</> : 'Import rows'}</button>
        </div>
      </div>
      </>
      )}

      {/* ================= ADVANCES ================= */}
      </>)}
      {isOwner === false && sectionVisible(pages, 'hr_payroll.advances') && (<>
      <h2 style={{ marginTop: '2rem' }}>Salary Advances (ADV)</h2>
      <p className="gv-muted" style={{ marginTop: '-0.5rem' }}>
        Recovered manually — the payroll operator types how much to deduct each month; there is no automatic
        instalment schedule. A posted advance has no Return document.
      </p>
      <RecordTabs
        createLabel={advEditingId ? 'Edit Salary Advance' : 'Create New Salary Advance'}
        existingLabel={`Existing Salary Advances${advRows ? ` (${advRows.length})` : ''}`}
        active={advTab}
        onChange={(t) => { setAdvTab(t); if (t === 'create') setActiveForm('advance'); }}
      />
      {advTab === 'existing' && (
      <>
      <SummaryStrip items={advSummaryItems} loading={advRows === null || outstanding === null || (advShowDeleted && advDeleted === null)} />
      {outstanding !== null && outstanding.length > 0 && (
        <>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
          <div style={{ flex: '1 1 20rem', minWidth: 0 }}>
            <RecordPagerBar pager={outstandingPager} noun="employees" />
          </div>
        <ListExportButtons
          title="Outstanding advances"
          pageKey="hr_payroll.advances"
          rows={outstandingPager.filteredRows}
          criteria={outstandingPager.query.trim() ? `Search: "${outstandingPager.query.trim()}"` : undefined}
          columns={[
            { header: 'Employee', value: (r) => r.full_name, width: 28 },
            { header: 'Outstanding advance (Rs)', value: (r) => Number(r.outstanding), kind: 'money', total: true },
          ]}
        />
        </div>
        <div style={{ overflowX: 'auto', marginBottom: '1rem' }}>
          <div className="gv-table-wrap">
          <table className="gv-table">
            <thead><tr><th>Employee</th><th className="gv-num">Outstanding advance (Rs)</th></tr></thead>
            <tbody>
              {outstandingPager.pageRows.map((r) => (
                <tr key={r.employee_id}><td>{r.full_name}</td><td className="gv-num">{fmtRs(r.outstanding)}</td></tr>
              ))}
            </tbody>
          </table>
          </div>
        </div>
        </>
      )}
      {outstanding !== null && outstanding.length === 0 && <p className="gv-muted">No outstanding advances.</p>}

      </>
      )}

      {advTab === 'create' && (
        <form onSubmit={saveAdvance} onFocus={() => setActiveForm('advance')} onKeyDown={formEnterChain} className="gv-card" style={{ padding: '1.25rem', marginBottom: '1.25rem' }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(16rem, 100%), 1fr))', gap: '0 1rem' }}>
            {!advEditingId && (
              <div className="gv-field">
                <label>Branch</label>
                <div ref={advBranchRef}>
                  <SearchSelect
                    ariaLabel="Branch"
                    placeholder="Select branch…"
                    emptyText="No branch found"
                    value={advBranchId}
                    options={branches.map(branchOption)}
                    onChange={(id) => { setAdvBranchId(id); setAdvSessionId(''); setAdvSessionInvalid(false); }}
                    onInvalidChange={setAdvBranchInvalid}
                  />
                </div>
              </div>
            )}
            {advEditingId && (
              <div className="gv-field">
                <label>Branch</label>
                <p style={{ margin: '0.35rem 0' }}>{branchName(advBranchId)} — the branch cannot change on a draft.</p>
              </div>
            )}
            <div className="gv-field">
              <label>Employee</label>
              <div ref={advEmpRef}>
                <SearchSelect
                  ariaLabel="Employee"
                  placeholder="Select employee…"
                  emptyText="No employee found"
                  value={advEmpId}
                  options={staffForBranch(advBranchId).map(staffOption)}
                  onChange={setAdvEmpId}
                  onInvalidChange={setAdvEmpInvalid}
                />
              </div>
            </div>
            <div className="gv-field">
              <label>Date</label>
              <input type="date" value={advDate} onChange={(e) => setAdvDate(e.target.value)} />
            </div>
            <div className="gv-field">
              <label>Amount (Rs)</label>
              <NumericInput kind="amount" label="Amount (Rs)" value={advAmount} onChange={(e) => setAdvAmount(e.target.value)} placeholder="0" />
            </div>
            <div className="gv-field">
              <label>Paid from counter session</label>
              {sessionPicker(advBranchId, advSessionId, setAdvSessionId, 'Without a session the advance posts with no counter movement.', setAdvSessionInvalid)}
            </div>
            <div className="gv-field">
              <label>Reason</label>
              <input value={advReason} onChange={(e) => setAdvReason(e.target.value)} placeholder="Why the advance was given" />
            </div>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginTop: '0.5rem' }}>
            <button className="gv-btn" type="submit" disabled={busy} style={{ width: 'auto' }}>{busy ? <><VaultWheel size="sm" /> Saving…</> : advEditingId ? 'Save changes' : 'Create draft'}</button>
            <button type="button" className="gv-btn-secondary" onClick={() => { setAdvEditingId(null); setAdvEmpId(''); setAdvDate(today()); setAdvAmount(''); setAdvSessionId(''); setAdvReason(''); setAdvTab('existing'); }}>Cancel</button>
          </div>
        </form>
      )}

      {advTab === 'existing' && (
      <>
      <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap', marginBottom: '1rem' }}>
        <h3 style={{ margin: 0 }}>{advShowDeleted ? 'Deleted salary advances' : 'Existing salary advances'}</h3>
        <span style={{ flex: 1 }} />
        {!advShowDeleted && (
          <select value={advStatusFilter} onChange={(e) => setAdvStatusFilter(e.target.value)} style={{ ...selectStyle, width: 'auto' }} aria-label="Status filter">
            <option value="">All statuses</option>
            <option value="draft">Draft</option>
            <option value="posted">Posted</option>
          </select>
        )}
        <ShowDeletedToggle
          showDeleted={advShowDeleted}
          noun="advances"
          onToggle={() => { setAdvShowDeleted((value) => !value); setAdvDetailsId(null); setAdvDeletingId(null); setAdvPostConfirm(null); }}
        />
      </div>
      {advShown === null && <ListLoading />}
      {advShown !== null && advShown.length === 0 && (
        <ListEmpty>{advShowDeleted ? 'No deleted advances.' : 'No advances match this filter yet.'}</ListEmpty>
      )}
      {advShown !== null && advShown.length > 0 && (
        <>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
            <div style={{ flex: '1 1 20rem', minWidth: 0 }}>
              <RecordPagerBar pager={advPager} noun="advances" />
            </div>
          <ListExportButtons
            title={advShowDeleted ? 'Deleted salary advances' : 'Existing salary advances'}
            pageKey="hr_payroll.advances"
            rows={advPager.filteredRows}
            criteria={[
              advShowDeleted ? 'Deleted records' : advStatusFilter ? `Status: ${advStatusFilter === 'posted' ? 'Posted' : 'Draft'}` : '',
              advPager.query.trim() ? `Search: "${advPager.query.trim()}"` : '',
            ].filter(Boolean).join(' · ') || undefined}
            columns={[
              { header: 'Document', value: (d) => d.company_doc_no ?? 'Draft', width: 20 },
              { header: 'Branch serial', value: (d) => d.branch_serial_no, width: 16 },
              { header: 'Date', value: (d) => d.doc_date, kind: 'date' },
              { header: 'Employee', value: (d) => d.employee_name, width: 28 },
              { header: 'Reason', value: (d) => d.reason, width: 40 },
              { header: 'Status', value: (d) => (advShowDeleted ? 'Deleted' : d.status === 'posted' ? 'Posted' : 'Draft') },
              { header: 'Amount (Rs)', value: (d) => Number(d.amount), kind: 'money', total: true },
            ]}
          />
          </div>
          <div className="gv-table-wrap">
            <table className="gv-table" style={{ width: '100%' }}>
              <thead><tr><th>Document</th><th>Employee</th><th>Status</th><th className="gv-num">Amount (Rs)</th><th>Action</th></tr></thead>
              <tbody>
                {advPager.pageRows.map((d) => (
                  <Fragment key={d.id}>
                    <tr>
                      <td>
                        <strong>{d.company_doc_no ?? 'Draft'}</strong>
                        <br />
                        <span className="gv-muted">{[d.branch_serial_no, fmtDate(d.doc_date)].filter(Boolean).join(' · ')}</span>
                      </td>
                      <td><strong>{d.employee_name}</strong>{d.reason ? <><br /><span className="gv-muted">{d.reason}</span></> : null}</td>
                      <td>{advShowDeleted ? <DeletedBadge /> : d.status === 'posted' ? <ToneBadge tone="ok">Posted</ToneBadge> : <ToneBadge tone="muted">Draft</ToneBadge>}</td>
                      <td className="gv-num">{fmtRs(d.amount)}</td>
                      <td>
                        {advDeletingId === d.id ? (
                          <InlineDeleteConfirm
                            impact={`Delete this draft advance — Rs ${fmtRs(d.amount)} for ${d.employee_name}. Nothing has posted, so no balances change.`}
                            reason={advDeleteReason}
                            onReasonChange={setAdvDeleteReason}
                            onConfirm={() => void doAdvDelete(d.id)}
                            onCancel={() => setAdvDeletingId(null)}
                            busy={busy}
                            reasonLabel="Delete reason"
                          />
                        ) : (
                          <ActionStack>
                            <ActionButton action="details" onClick={() => setAdvDetailsId(d.id)}>
                              Details
                            </ActionButton>
                            {advActions(d)}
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
      {detailsAdvance && (
        <DetailsDialog
          title={detailsAdvance.company_doc_no ?? 'Draft'}
          badge={advShowDeleted ? <DeletedBadge /> : detailsAdvance.status === 'posted' ? <ToneBadge tone="ok">Posted</ToneBadge> : <ToneBadge tone="muted">Draft</ToneBadge>}
          onClose={() => setAdvDetailsId(null)}
          actions={advActions(detailsAdvance)}
        >
                        <div style={{ display: 'flex', gap: '0.5rem 1.25rem', flexWrap: 'wrap' }}>
                          <span><span className="gv-muted">Employee: </span>{detailsAdvance.employee_name}</span>
                          <span><span className="gv-muted">Date: </span>{fmtDate(detailsAdvance.doc_date)}</span>
                          <span><span className="gv-muted">Amount: </span>Rs {fmtRs(detailsAdvance.amount)}</span>
                          <span><span className="gv-muted">Branch: </span>{branchName(detailsAdvance.branch_id)}</span>
                          {detailsAdvance.reason && <span><span className="gv-muted">Reason: </span>{detailsAdvance.reason}</span>}
                          {advShowDeleted && detailsAdvance.delete_reason && <span><span className="gv-muted">Delete reason: </span>{detailsAdvance.delete_reason}</span>}
                        </div>
                      
        </DetailsDialog>
      )}
      {advPostConfirm && (
        <ConfirmDialog title="Post this advance?" onCancel={() => setAdvPostConfirm(null)}>
          <p style={{ margin: '0.25rem 0' }}>
            <strong>{advPostConfirm.employee_name}</strong> · {fmtDate(advPostConfirm.doc_date)} · <strong>Rs {fmtRs(advPostConfirm.amount)}</strong>
            {advPostConfirm.counter_session_id ? ' · paid out of the chosen counter session' : ' · no counter session — no counter movement'}.
          </p>
          <p className="gv-muted" style={{ margin: '0.25rem 0' }}>
            A posted advance cannot be edited or returned — it is settled by payroll deductions.
          </p>
          <div className="gv-dialog-actions" style={{ marginTop: '0.75rem' }}>
            <button className="gv-btn" style={{ width: 'auto' }} disabled={busy} onClick={doAdvPost}>{busy ? <><VaultWheel size="sm" /> Posting…</> : 'Confirm post'}</button>
            <button className="gv-btn-secondary" disabled={busy} onClick={() => setAdvPostConfirm(null)}>Cancel</button>
          </div>
        </ConfirmDialog>
      )}
      {restoringAdv && (
        <ConfirmAction
          title="Restore this advance?"
          impact={`Advance for ${restoringAdv.employee_name} · ${fmtDate(restoringAdv.doc_date)} · Rs ${fmtRs(restoringAdv.amount)} returns to the list as a draft.`}
          confirmLabel="Restore"
          busyLabel="Restoring…"
          busy={busy}
          onConfirm={() => { const id = restoringAdv.id; setRestoringAdv(null); void restoreAdvance(id); }}
          onCancel={() => setRestoringAdv(null)}
        />
      )}
      </>
      )}

      {/* ================= BONUSES ================= */}
      </>)}
      {isOwner === false && sectionVisible(pages, 'hr_payroll.bonuses') && (<>
      <h2 style={{ marginTop: '2rem' }}>Bonuses</h2>
      <p className="gv-muted" style={{ marginTop: '-0.5rem' }}>
        <strong>Immediate</strong> bonuses pay from a counter session at entry. <strong>With salary</strong>
        bonuses are added to the payroll of their month. A paid bonus cannot be edited or deleted.
      </p>
      <RecordTabs
        createLabel={bonusEditingId ? 'Edit Bonus' : 'Create New Bonus'}
        existingLabel={`Existing Bonuses${bonusRows ? ` (${bonusRows.length})` : ''}`}
        active={bonusTab}
        onChange={(t) => { setBonusTab(t); if (t === 'create') setActiveForm('bonus'); }}
      />

      {bonusTab === 'create' && (
        <form onSubmit={saveBonus} onFocus={() => setActiveForm('bonus')} onKeyDown={formEnterChain} className="gv-card" style={{ padding: '1.25rem', marginBottom: '1.25rem' }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(16rem, 100%), 1fr))', gap: '0 1rem' }}>
            {!bonusEditingId && (
              <>
                <div className="gv-field">
                  <label>Branch</label>
                  <div ref={bonusBranchRef}>
                    <SearchSelect
                      ariaLabel="Branch"
                      placeholder="Select branch…"
                      emptyText="No branch found"
                      value={bonusBranchId}
                      options={branches.map(branchOption)}
                      onChange={(id) => { setBonusBranchId(id); setBonusSessionId(''); setBonusSessionInvalid(false); }}
                      onInvalidChange={setBonusBranchInvalid}
                    />
                  </div>
                </div>
                <div className="gv-field">
                  <label>Employee</label>
                  <SearchSelect
                    ariaLabel="Employee"
                    placeholder="Select employee…"
                    emptyText="No employee found"
                    value={bonusEmpId}
                    options={staffForBranch(bonusBranchId).map(staffOption)}
                    onChange={setBonusEmpId}
                    onInvalidChange={setBonusEmpInvalid}
                  />
                </div>
              </>
            )}
            {bonusEditingId && (
              <div className="gv-field">
                <label>Employee</label>
                <p style={{ margin: '0.35rem 0' }}>{staffById.get(bonusEmpId)?.full_name ?? '—'} — the employee and branch cannot change on a bonus.</p>
              </div>
            )}
            <div className="gv-field">
              <label>Bonus date</label>
              <input ref={bonusDateRef} type="date" value={bonusDate} onChange={(e) => setBonusDate(e.target.value)} />
            </div>
            <div className="gv-field">
              <label>Occasion</label>
              <input value={bonusOccasion} onChange={(e) => setBonusOccasion(e.target.value)} placeholder="e.g. Eid, target achieved" />
            </div>
            <div className="gv-field">
              <label>Amount (Rs)</label>
              <NumericInput kind="amount" label="Amount (Rs)" value={bonusAmount} onChange={(e) => setBonusAmount(e.target.value)} placeholder="0" />
            </div>
            <div className="gv-field">
              <label>Pay mode</label>
              <select value={bonusMode} onChange={(e) => setBonusMode(e.target.value as 'immediate' | 'with_salary')} style={selectStyle}>
                <option value="with_salary">With salary (added to that month&apos;s payroll)</option>
                <option value="immediate">Immediate (pay from a counter now)</option>
              </select>
            </div>
            {bonusMode === 'immediate' && (
              <div className="gv-field">
                <label>Pay from counter session</label>
                {sessionPicker(bonusBranchId, bonusSessionId, setBonusSessionId, 'Choosing a session pays the bonus immediately and locks it.', setBonusSessionInvalid)}
              </div>
            )}
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginTop: '0.5rem' }}>
            <button className="gv-btn" type="submit" disabled={busy} style={{ width: 'auto' }}>{busy ? <><VaultWheel size="sm" /> Saving…</> : bonusEditingId ? 'Save changes' : 'Record bonus'}</button>
            <button type="button" className="gv-btn-secondary" onClick={() => { setBonusEditingId(null); setBonusEmpId(''); setBonusDate(today()); setBonusOccasion(''); setBonusAmount(''); setBonusMode('with_salary'); setBonusSessionId(''); setBonusTab('existing'); }}>Cancel</button>
          </div>
        </form>
      )}

      {bonusTab === 'existing' && (
      <>
      <SummaryStrip items={bonusSummaryItems} loading={bonusRows === null || (bonusShowDeleted && bonusDeleted === null)} />
      <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap', marginBottom: '1rem' }}>
        <h3 style={{ margin: 0 }}>{bonusShowDeleted ? 'Deleted bonuses' : 'Existing bonuses'}</h3>
        <span style={{ flex: 1 }} />
        <ShowDeletedToggle
          showDeleted={bonusShowDeleted}
          noun="bonuses"
          onToggle={() => { setBonusShowDeleted((value) => !value); setBonusDetailsId(null); setBonusDeletingId(null); }}
        />
      </div>
      {bonusShown === null && <ListLoading />}
      {bonusShown !== null && bonusShown.length === 0 && (
        <ListEmpty>{bonusShowDeleted ? 'No deleted bonuses.' : 'No bonuses recorded yet.'}</ListEmpty>
      )}
      {bonusShown !== null && bonusShown.length > 0 && (
        <>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
            <div style={{ flex: '1 1 20rem', minWidth: 0 }}>
              <RecordPagerBar pager={bonusPager} noun="bonuses" />
            </div>
          <ListExportButtons
            title={bonusShowDeleted ? 'Deleted bonuses' : 'Existing bonuses'}
            pageKey="hr_payroll.bonuses"
            rows={bonusPager.filteredRows}
            criteria={[
              bonusShowDeleted ? 'Deleted records' : '',
              bonusPager.query.trim() ? `Search: "${bonusPager.query.trim()}"` : '',
            ].filter(Boolean).join(' · ') || undefined}
            columns={[
              { header: 'Employee', value: (d) => d.employee_name, width: 28 },
              { header: 'Occasion', value: (d) => d.occasion, width: 28 },
              { header: 'Date', value: (d) => d.bonus_date, kind: 'date' },
              { header: 'Status', value: (d) => (bonusShowDeleted ? 'Deleted' : d.is_posted ? 'Paid / locked' : 'Unpaid') },
              { header: 'Amount (Rs)', value: (d) => Number(d.amount), kind: 'money', total: true },
              { header: 'Pay mode', value: (d) => (d.pay_mode === 'immediate' ? 'Immediate' : 'With salary') },
            ]}
          />
          </div>
          <div className="gv-table-wrap">
            <table className="gv-table" style={{ width: '100%' }}>
              <thead><tr><th>Employee</th><th>Status</th><th className="gv-num">Amount (Rs)</th><th>Pay mode</th><th>Action</th></tr></thead>
              <tbody>
                {bonusPager.pageRows.map((d) => (
                  <Fragment key={d.id}>
                    <tr>
                      <td>
                        <strong>{d.employee_name}</strong>
                        <br />
                        <span className="gv-muted">{[d.occasion, fmtDate(d.bonus_date)].filter(Boolean).join(' · ')}</span>
                      </td>
                      <td>{bonusShowDeleted ? <DeletedBadge /> : d.is_posted ? <ToneBadge tone="ok">Paid / locked</ToneBadge> : <ToneBadge tone="muted">Unpaid</ToneBadge>}</td>
                      <td className="gv-num">{fmtRs(d.amount)}</td>
                      <td>{d.pay_mode === 'immediate' ? 'Immediate' : 'With salary'}</td>
                      <td>
                        {bonusDeletingId === d.id ? (
                          <InlineDeleteConfirm
                            impact={`Delete this unpaid bonus — Rs ${fmtRs(d.amount)} for ${d.employee_name}. It has not been paid, so no balances change.`}
                            reason={bonusDeleteReason}
                            onReasonChange={setBonusDeleteReason}
                            onConfirm={() => void doBonusDelete(d.id)}
                            onCancel={() => setBonusDeletingId(null)}
                            busy={busy}
                            reasonLabel="Delete reason"
                          />
                        ) : (
                          <ActionStack>
                            <ActionButton action="details" onClick={() => setBonusDetailsId(d.id)}>
                              Details
                            </ActionButton>
                            {bonusActions(d)}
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

      </>
      )}

      {detailsBonus && (
        <DetailsDialog
          title={detailsBonus.employee_name}
          badge={bonusShowDeleted ? <DeletedBadge /> : detailsBonus.is_posted ? <ToneBadge tone="ok">Paid / locked</ToneBadge> : <ToneBadge tone="muted">Unpaid</ToneBadge>}
          onClose={() => setBonusDetailsId(null)}
          actions={bonusActions(detailsBonus)}
        >
                        <div style={{ display: 'flex', gap: '0.5rem 1.25rem', flexWrap: 'wrap' }}>
                          <span><span className="gv-muted">Employee: </span>{detailsBonus.employee_name}</span>
                          <span><span className="gv-muted">Date: </span>{fmtDate(detailsBonus.bonus_date)}</span>
                          <span><span className="gv-muted">Amount: </span>Rs {fmtRs(detailsBonus.amount)}</span>
                          <span><span className="gv-muted">Branch: </span>{branchName(detailsBonus.branch_id)}</span>
                          {detailsBonus.occasion && <span><span className="gv-muted">Occasion: </span>{detailsBonus.occasion}</span>}
                          {bonusShowDeleted && detailsBonus.delete_reason && <span><span className="gv-muted">Delete reason: </span>{detailsBonus.delete_reason}</span>}
                        </div>
                      
        </DetailsDialog>
      )}

      {/* ================= PAYROLL ================= */}
      </>)}
      {isOwner === false && sectionVisible(pages, 'hr_payroll.payroll') && (<>
      <h2 style={{ marginTop: '2rem' }}>Payroll (PAY)</h2>
      <RecordTabs
        createLabel="Create New Payroll"
        existingLabel={`Existing Payrolls${payRows ? ` (${payRows.length})` : ''}`}
        active={payTab}
        onChange={setPayTab}
      />
      {payTab === 'create' && (
      <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'end', flexWrap: 'wrap', marginBottom: '1rem' }}>
        <div className="gv-field" style={{ minWidth: 'min(16rem, 100%)' }}>
          <label>Branch</label>
          <div ref={payBranchRef}>
            <SearchSelect
              ariaLabel="Branch"
              placeholder="Select branch…"
              emptyText="No branch found"
              value={payBranchId}
              options={branches.map(branchOption)}
              onChange={setPayBranchId}
              onInvalidChange={setPayBranchInvalid}
            />
          </div>
        </div>
        <div className="gv-field" style={{ minWidth: 'min(12rem, 100%)' }}>
          <label>Month</label>
          <input type="month" value={payMonth} onChange={(e) => setPayMonth(e.target.value)} style={inputStyle} />
        </div>
        <button className="gv-btn" disabled={busy} onClick={doPrepare} style={{ width: 'auto' }}>{busy ? <><VaultWheel size="sm" /> Preparing…</> : 'Prepare payroll'}</button>
      </div>
      )}
      {payTab === 'existing' && (
      <>
      <SummaryStrip items={paySummaryItems} loading={payRows === null || (payShowDeleted && payDeleted === null)} />
      <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap', marginBottom: '1rem' }}>
        <h3 style={{ margin: 0 }}>{payShowDeleted ? 'Deleted payrolls' : 'Existing payrolls'}</h3>
        <span style={{ flex: 1 }} />
        {!payShowDeleted && (
          <select value={payStatusFilter} onChange={(e) => setPayStatusFilter(e.target.value)} style={{ ...selectStyle, width: 'auto' }} aria-label="Status filter">
            <option value="">All statuses</option>
            <option value="draft">Draft</option>
            <option value="finalised">Finalised</option>
          </select>
        )}
        <ShowDeletedToggle
          showDeleted={payShowDeleted}
          noun="payrolls"
          onToggle={() => { setPayShowDeleted((value) => !value); setPayDetailsId(null); setPayDeletingId(null); setPayDetail(null); }}
        />
      </div>
      {payShown === null && <ListLoading />}
      {payShown !== null && payShown.length === 0 && (
        <ListEmpty>{payShowDeleted ? 'No deleted payrolls.' : 'No payrolls yet — prepare the first one in Create New Payroll.'}</ListEmpty>
      )}
      {payShown !== null && payShown.length > 0 && (
        <>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
            <div style={{ flex: '1 1 20rem', minWidth: 0 }}>
              <RecordPagerBar pager={payPager} noun="payrolls" />
            </div>
          <ListExportButtons
            title={payShowDeleted ? 'Deleted payrolls' : 'Existing payrolls'}
            pageKey="hr_payroll.payroll"
            rows={payPager.filteredRows}
            criteria={[
              payShowDeleted ? 'Deleted records' : payStatusFilter ? `Status: ${payStatusFilter === 'finalised' ? 'Finalised' : 'Draft'}` : '',
              payPager.query.trim() ? `Search: "${payPager.query.trim()}"` : '',
            ].filter(Boolean).join(' · ') || undefined}
            columns={[
              { header: 'Month', value: (d) => monthLabel(d.month), width: 18 },
              { header: 'Branch', value: (d) => d.branch_name, width: 24 },
              { header: 'Document', value: (d) => d.company_doc_no, width: 20 },
              { header: 'Branch serial', value: (d) => d.branch_serial_no, width: 16 },
              { header: 'Status', value: (d) => (payShowDeleted ? 'Deleted' : d.status === 'finalised' ? 'Finalised' : 'Draft') },
              { header: 'Gross (Rs)', value: (d) => Number(d.total_gross), kind: 'money', total: true },
              { header: 'Bonuses (Rs)', value: (d) => Number(d.total_bonuses), kind: 'money', total: true },
              { header: 'Deductions (Rs)', value: (d) => Number(d.total_deductions), kind: 'money', total: true },
              { header: 'Net (Rs)', value: (d) => Number(d.total_net), kind: 'money', total: true },
            ]}
          />
          </div>
          <div className="gv-table-wrap">
            <table className="gv-table" style={{ width: '100%' }}>
              <thead><tr><th>Month</th><th>Status</th><th className="gv-num">Gross (Rs)</th><th className="gv-num">Bonuses (Rs)</th><th className="gv-num">Deductions (Rs)</th><th className="gv-num">Net (Rs)</th><th>Action</th></tr></thead>
              <tbody>
                {payPager.pageRows.map((d) => (
                  <Fragment key={d.id}>
                    <tr>
                      <td>
                        <strong>{monthLabel(d.month)}</strong>
                        <br />
                        <span className="gv-muted">{[d.branch_name, d.company_doc_no, d.branch_serial_no].filter(Boolean).join(' · ')}</span>
                      </td>
                      <td>{payShowDeleted ? <DeletedBadge /> : d.status === 'finalised' ? <ToneBadge tone="ok">Finalised</ToneBadge> : <ToneBadge tone="muted">Draft</ToneBadge>}</td>
                      <td className="gv-num">{fmtRs(d.total_gross)}</td>
                      <td className="gv-num">{fmtRs(d.total_bonuses)}</td>
                      <td className="gv-num">{fmtRs(d.total_deductions)}</td>
                      <td className="gv-num">{fmtRs(d.total_net)}</td>
                      <td>
                        {payDeletingId === d.id ? (
                          <InlineDeleteConfirm
                            impact={`Delete this draft payroll — ${d.branch_name}, ${monthLabel(d.month)}, net Rs ${fmtRs(d.total_net)}. Nothing has been paid, so no balances change.`}
                            reason={payDeleteReason}
                            onReasonChange={setPayDeleteReason}
                            onConfirm={() => void doPayDelete(d.id)}
                            onCancel={() => setPayDeletingId(null)}
                            busy={busy}
                            reasonLabel="Delete reason"
                          />
                        ) : (
                          <ActionStack>
                            <ActionButton
                              action="details"
                              onClick={() => { if (payShowDeleted) setPayDetailsId(d.id); else void openPayroll(d.id); }}
                            >
                              {payShowDeleted ? 'Details' : d.status === 'draft' ? 'Open / edit lines' : 'Details'}
                            </ActionButton>
                            {payActions(d)}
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
      {payShowDeleted && detailsPayroll && (
        <DetailsDialog
          title={`${monthLabel(detailsPayroll.month)} · ${detailsPayroll.branch_name}`}
          badge={<DeletedBadge />}
          onClose={() => setPayDetailsId(null)}
          actions={payActions(detailsPayroll)}
        >
                        <div style={{ display: 'flex', gap: '0.5rem 1.25rem', flexWrap: 'wrap' }}>
                          <span><span className="gv-muted">Branch: </span>{detailsPayroll.branch_name}</span>
                          <span><span className="gv-muted">Month: </span>{monthLabel(detailsPayroll.month)}</span>
                          <span><span className="gv-muted">Net: </span>Rs {fmtRs(detailsPayroll.total_net)}</span>
                          {detailsPayroll.delete_reason && <span><span className="gv-muted">Delete reason: </span>{detailsPayroll.delete_reason}</span>}
                        </div>
                      
        </DetailsDialog>
      )}
      {payDetail && (
        <div style={{ border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)', padding: '1rem', marginTop: '1rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'start', flexWrap: 'wrap', gap: '0.5rem' }}>
            <h4 style={{ margin: 0 }}>
              Payroll — {branchName(payDetail.branch_id)} · {monthLabel(payDetail.month)} · {payDetail.status === 'finalised' ? 'Finalised' : 'Draft'}
            </h4>
            <button className="gv-btn-secondary" onClick={() => setPayDetail(null)}>Close</button>
          </div>
          <p className="gv-muted" style={{ margin: '0.35rem 0' }}>
            {payDetail.status === 'finalised'
              ? <>Company document no. {payDetail.company_doc_no ?? '—'} · Branch serial {payDetail.branch_serial_no ?? '—'} · Paid out of a counter session.</>
              : 'Draft — numbers are assigned on finalising.'}
          </p>
          <div style={{ overflowX: 'auto' }}>
            <div className="gv-table-wrap">
            <table className="gv-table">
              <thead>
                <tr>
                  <th>Employee</th><th>Pay method</th><th className="gv-num">Salary (Rs)</th>
                  <th className="gv-num">Payable / unpaid days</th><th className="gv-num">Gross (Rs)</th>
                  <th className="gv-num">Bonuses (Rs)</th><th className="gv-num">Advance outstanding (Rs)</th>
                  <th className="gv-num">Advance deduction (Rs)</th><th>Other deductions</th>
                  <th className="gv-num">Net (Rs)</th>
                </tr>
              </thead>
              <tbody>
                {payDetail.lines.map((l) => {
                  const edit = lineEdits[l.id] ?? { adv: String(l.advance_deduction), others: parseOthers(l.other_deductions) };
                  const isDraft = payDetail.status === 'draft';
                  const net = isDraft ? lineNetPreview(l) : Number(l.net_pay);
                  return (
                    <tr key={l.id}>
                      <td>{l.full_name}</td>
                      <td>{l.pay_method === 'daily' ? 'Daily' : 'Monthly'}</td>
                      <td className="gv-num">{fmtRs(l.monthly_salary)}</td>
                      <td className="gv-num">{fmtNum(l.payable_days)} / {fmtNum(l.unpaid_units)} of {l.days_in_month}</td>
                      <td className="gv-num">{fmtRs(l.gross_pay)}</td>
                      <td className="gv-num">{fmtRs(l.bonus_total)}</td>
                      <td className="gv-num">{fmtRs(l.advance_outstanding_before)}</td>
                      <td>
                        {isDraft ? (
                          <NumericInput kind="amount" label="Advance deduction (Rs)" value={edit.adv} style={{ ...inputStyle, minWidth: '7rem' }}
                            onChange={(e) => setLineEdits((s) => ({ ...s, [l.id]: { ...edit, adv: e.target.value } }))} />
                        ) : fmtRs(l.advance_deduction)}
                      </td>
                      <td style={{ minWidth: '14rem' }}>
                        {isDraft ? (
                          <>
                            {edit.others.map((d, di) => (
                              <div key={di} style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem', marginBottom: '0.35rem' }}>
                                <input value={d.note} placeholder="Note" style={inputStyle}
                                  onChange={(e) => setLineEdits((s) => ({ ...s, [l.id]: { ...edit, others: edit.others.map((x, j) => j === di ? { ...x, note: e.target.value } : x) } }))} />
                                <NumericInput kind="amount" label="Deduction (Rs)" value={d.amount} placeholder="Rs" style={{ ...inputStyle, maxWidth: '7rem' }}
                                  onChange={(e) => setLineEdits((s) => ({ ...s, [l.id]: { ...edit, others: edit.others.map((x, j) => j === di ? { ...x, amount: e.target.value } : x) } }))} />
                                <button type="button" className="gv-btn-secondary" onClick={() => setLineEdits((s) => ({ ...s, [l.id]: { ...edit, others: edit.others.filter((_, j) => j !== di) } }))}>Remove</button>
                              </div>
                            ))}
                            <button type="button" className="gv-btn-secondary" onClick={() => setLineEdits((s) => ({ ...s, [l.id]: { ...edit, others: [...edit.others, { note: '', amount: '' }] } }))}>Add deduction</button>
                            {edit.others.length > 0 && (
                              <div className="gv-muted" style={{ fontSize: '0.85rem', marginTop: '0.25rem' }}>
                                Other deductions total: Rs {fmtRs(edit.others.reduce((sum, d) => sum + (parseNum(d.amount) ?? 0), 0))}

                              </div>
                            )}
                          </>
                        ) : (
                          <>
                            {parseOthers(l.other_deductions).map((d, di) => (
                              <div key={di}>{d.note}: Rs {fmtRs(d.amount)}</div>
                            ))}
                            {parseOthers(l.other_deductions).length === 0 && '—'}
                          </>
                        )}
                      </td>
                      <td className="gv-num">
                        <strong>{fmtRs(net)}</strong>
                        {net < 0 && <><br /><span style={{ color: 'var(--gv-danger)', fontSize: '0.85rem' }}>Negative — finalising will be refused</span></>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={4}><strong>Totals</strong></td>
                  <td className="gv-num"><strong>{fmtRs(payDetail.total_gross)}</strong></td>
                  <td className="gv-num"><strong>{fmtRs(payDetail.total_bonuses)}</strong></td>
                  <td></td><td></td><td></td>
                  <td className="gv-num"><strong>{fmtRs(payDetail.status === 'draft' ? payPreviewTotal : payDetail.total_net)}</strong></td>
                </tr>
              </tfoot>
            </table>
            </div>
          </div>
          {payDetail.status === 'draft' && (
            <>
              <p className="gv-muted" style={{ fontSize: '0.85rem' }}>
                The advance deduction cannot exceed the outstanding column. Save the lines before finalising.
              </p>
              <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginTop: '0.5rem' }}>
                <button className="gv-btn-secondary" disabled={busy} onClick={saveLines}>{busy ? <><VaultWheel size="sm" /> Saving…</> : 'Save lines'}</button>
              </div>
              <div style={{ border: '1px solid var(--gv-accent)', borderRadius: 'var(--gv-radius)', padding: '1rem', marginTop: '1rem' }}>
                <h4 style={{ marginTop: 0 }}>Finalise this payroll?</h4>
                <p className="gv-muted" style={{ margin: '0.25rem 0' }}>
                  Finalising pays the total net from the chosen counter session and locks the month&apos;s
                  attendance. It can be undone only with the HR override right while the same counter session
                  is still open.
                </p>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(16rem, 100%), 1fr))', gap: '0 1rem', marginTop: '0.5rem' }}>
                  <div className="gv-field">
                    <label>Pay from counter session</label>
                    {paySessions.length > 0 ? (
                      <SearchSelect
                        ariaLabel="Counter session"
                        placeholder="Select counter…"
                        emptyText="No counter session found"
                        value={paySessionId}
                        options={paySessions.map(sessionOption)}
                        onChange={setPaySessionId}
                        onInvalidChange={setPaySessionInvalid}
                      />
                    ) : (
                      <>
                        <select value="" disabled style={selectStyle}><option value="">No open session</option></select>
                        <span className="gv-muted" style={{ fontSize: '0.85rem' }}>No counter session is open for this branch — a payroll cannot finalise without one.</span>
                      </>
                    )}
                  </div>
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginTop: '0.75rem' }}>
                  <button {...(!finaliseConfirm ? { 'data-hotkey': 'post' } : {})} className="gv-btn" style={{ width: 'auto' }} disabled={busy} onClick={() => {
                    if (!paySessionId) { fail('Choose the counter session the salaries are paid from.'); return; }
                    if (paySessionInvalid) { fail('Select a counter session from the list.'); return; }
                    setFinaliseConfirm(true);
                  }}>{busy ? <><VaultWheel size="sm" /> Finalising…</> : 'Confirm finalise'}</button>
                </div>
              </div>
            </>
          )}
          {payDetail.status === 'finalised' && (
            <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.75rem', alignItems: 'center', flexWrap: 'wrap' }}>
              <button className="gv-btn-secondary" disabled={busy} onClick={() => setUnfinaliseConfirm(true)}>Unfinalise (override)</button>
              <span className="gv-muted" style={{ fontSize: '0.85rem' }}>
                Needs the HR override right and the original counter session still open.
              </span>
            </div>
          )}
        </div>
      )}
      </>
      )}
      </>)}

      {pendingLock !== null && (
        <ConfirmAction
          title={pendingLock ? 'Lock this attendance month?' : 'Unlock this attendance month?'}
          impact={pendingLock
            ? `${monthLabel(attMonth)} attendance for ${branchName(attBranchId)} will be locked — entries for that month will be refused.`
            : `${monthLabel(attMonth)} attendance for ${branchName(attBranchId)} will be unlocked (override recorded in the audit log). Unlocking requires the HR override right.`}
          confirmLabel={pendingLock ? 'Lock this month' : 'Unlock (override)'}
          busyLabel="Working…"
          busy={busy}
          onConfirm={() => { const locked = pendingLock; setPendingLock(null); void setLock(locked); }}
          onCancel={() => setPendingLock(null)}
        />
      )}
      {restoringBonus && (
        <ConfirmAction
          title="Restore this bonus?"
          impact={`Bonus for ${restoringBonus.employee_name} · ${fmtDate(restoringBonus.bonus_date)} · Rs ${fmtRs(restoringBonus.amount)} (${restoringBonus.pay_mode === 'immediate' ? 'Immediate' : 'With salary'}) returns to the list.`}
          confirmLabel="Restore"
          busyLabel="Restoring…"
          busy={busy}
          onConfirm={() => { const id = restoringBonus.id; setRestoringBonus(null); void restoreBonus(id); }}
          onCancel={() => setRestoringBonus(null)}
        />
      )}
      {restoringPay && (
        <ConfirmAction
          title="Restore this payroll?"
          impact={`Draft payroll — ${restoringPay.branch_name}, ${monthLabel(restoringPay.month)}, gross Rs ${fmtRs(restoringPay.total_gross)}, net Rs ${fmtRs(restoringPay.total_net)} — returns to the list as a draft.`}
          confirmLabel="Restore"
          busyLabel="Restoring…"
          busy={busy}
          onConfirm={() => { const id = restoringPay.id; setRestoringPay(null); void restorePayroll(id); }}
          onCancel={() => setRestoringPay(null)}
        />
      )}
      {finaliseConfirm && payDetail && (
        <ConfirmDialog title="Finalise this payroll?" onCancel={() => setFinaliseConfirm(false)}>
          <p style={{ margin: '0.25rem 0' }}>
            {branchName(payDetail.branch_id)} · {monthLabel(payDetail.month)} · {payDetail.lines.length} employee(s) ·{' '}
            Total net <strong>Rs {fmtRs(payPreviewTotal)}</strong> paid from{' '}
            <strong>{paySessions.find((c) => c.open_session_id === paySessionId)?.name ?? 'the chosen counter session'}</strong>.
          </p>
          <p className="gv-muted" style={{ margin: '0.25rem 0' }}>
            Finalising pays the total net from the chosen counter session and locks the month&apos;s
            attendance. It can be undone only with the HR override right while the same counter session
            is still open.
          </p>
          <div className="gv-dialog-actions" style={{ marginTop: '0.75rem' }}>
            <button className="gv-btn-secondary" disabled={busy} onClick={() => setFinaliseConfirm(false)}>Cancel</button>
            <button data-hotkey="post" className="gv-btn" style={{ width: 'auto' }} disabled={busy} onClick={() => { setFinaliseConfirm(false); void doFinalise(); }}>{busy ? <><VaultWheel size="sm" /> Finalising…</> : 'Confirm finalise'}</button>
          </div>
        </ConfirmDialog>
      )}
      {unfinaliseConfirm && payDetail && (
        <ConfirmAction
          title="Unfinalise this payroll?"
          impact={`${branchName(payDetail.branch_id)} · ${monthLabel(payDetail.month)} · Total net Rs ${fmtRs(payDetail.total_net)}${payDetail.company_doc_no ? ` · ${payDetail.company_doc_no}` : ''}. Unfinalising makes it a draft again, reverses the counter payment, releases bonuses and unlocks the month. It needs the HR override right and the original counter session still open; the server enforces both.`}
          confirmLabel="Unfinalise"
          busyLabel="Unfinalising…"
          busy={busy}
          onConfirm={() => { setUnfinaliseConfirm(false); void doUnfinalise(); }}
          onCancel={() => setUnfinaliseConfirm(false)}
        />
      )}
    </div>
  );
}
