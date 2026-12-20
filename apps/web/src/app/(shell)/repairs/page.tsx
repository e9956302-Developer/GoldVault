'use client';
import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { NoCounterSessionText } from '@/components/no-counter-session';
import { NO_BRANCH_MESSAGE, preferredBranchId, type MeBranchInfo } from '@/lib/assigned-branch';
import { AttachmentsSection, uploadAttachment } from '@/components/attachments';
import { useRecordPager, RecordPagerBar } from '@/components/record-pager';
import { ListExportButtons } from '@/components/list-export-buttons';
import { formEnterChain, usePageShortcuts } from '@/components/use-page-shortcuts';
import { ShortcutStrip, type StripKey } from '@/components/shortcut-strip';
import { EmployeeGuide, useExistingShortcuts } from '@/components/employee-shortcuts';
import { RecordTabs, type RecordTabKey } from '@/components/record-tabs';
import { SummaryStrip } from '@/components/summary-strip';
import { PrintButton } from '@/components/print-button';
import {
  ActionButton, ActionStack, ConfirmAction, DeletedBadge, DetailsDialog,
  ListEmpty, ListLoading, ShowDeletedToggle, ToneBadge,
} from '@/components/record-actions';
import { NumericInput } from '@/components/numeric-input';
import { SearchSelect } from '@/components/search-select';
import { numericFieldErrors } from '@/lib/numeric';
import { VaultWheel, WaitState } from '@/components/vault-wheel';
import { usePartyBalance } from '@/components/use-party-balance';

// Repair Jobs (spec section 9.7) + Return (section 5A) — RP / RPR.
// A customer's own item taken in for repair. There is NO draft state: the
// job number is allocated AT INTAKE because it is the claim reference on
// the printed slip. Lifecycle: received -> in_workshop -> ready ->
// delivered. Delivery posts the unpaid part of the final charges to the
// customer's cash balance and the paid part to the counter. A Return
// (RPR) cancels the job: it inverts anything posted and records the item
// going back to the customer. There is no status-history table — the view
// shows the stored lifecycle facts and the linked Return documents only.

interface Branch { id: string; name: string; code: string; is_opened: boolean }
interface PartyOpt { id: string; name: string; mobile: string | null }
interface CounterRow { id: string; branch_id: string; name: string; open_session_id: string | null; opened_at: string | null; i_may_open?: boolean }

interface ReturnLink {
  id: string; company_doc_no: string | null; branch_serial_no: string | null;
  doc_date: string; status: string; narration: string | null; created_at: string;
}
interface RepairRow {
  id: string;
  branch_id: string; party_id: string; customer_name: string;
  company_doc_no: string | null; branch_serial_no: string | null;
  doc_date: string;
  item_description: string;
  intake_photo_ref: string | null;
  gross_weight_intake: string;
  problem: string | null;
  estimated_charges: string;
  promised_date: string | null;
  narration: string | null;
  status: string;
  final_charges: string | null;
  paid_amount: string | null;
  delivery_weight: string | null;
  weight_difference: string | null;
  posted_amount_delta: string | null;
  delivered_at: string | null;
  workshop_job_id: string | null;
  is_return: boolean;
  original_document_id: string | null;
  is_overdue: boolean;
  deleted_at?: string | null; delete_reason?: string | null;
}
interface RepairDetail extends RepairRow {
  returns: ReturnLink[];
  original: { id: string; company_doc_no: string | null; branch_serial_no: string | null; doc_date: string; status: string } | null;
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
function fmtDateTime(s: string | null | undefined): string {
  if (!s) return '—';
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? fmtDate(s) : d.toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}
function fmtGold(v: string | number): string {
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

function balanceColor(v: number): string {
  if (v > 0) return 'var(--gv-danger)';
  if (v < 0) return 'var(--gv-ok)';
  return 'var(--gv-ink)';
}

const STATUS_LABEL: Record<string, string> = {
  received: 'Received', in_workshop: 'In workshop', ready: 'Ready', delivered: 'Delivered', cancelled: 'Cancelled',
};

export default function RepairsPage() {
  const { markPickerInvalid, pickerError, pickerErrorKeys } = usePickerInvalid();
  const [branches, setBranches] = useState<Branch[]>([]);
  const [parties, setParties] = useState<PartyOpt[]>([]);
  const [counters, setCounters] = useState<CounterRow[]>([]);
  const [jobs, setJobs] = useState<RepairRow[] | null>(null);
  const [deletedJobs, setDeletedJobs] = useState<RepairRow[] | null>(null);
  const [statusFilter, setStatusFilter] = useState('');
  const [showDeleted, setShowDeleted] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  // two-tab record pattern: transaction page, opens on Create
  const [tab, setTab] = useState<RecordTabKey>('create');

  // intake form state
  const [fBranchId, setFBranchId] = useState('');
  const [fPartyId, setFPartyId] = useState('');
  const [fDate, setFDate] = useState(today());
  const [fItem, setFItem] = useState('');
  const [fProblem, setFProblem] = useState('');
  const [fGrossWeight, setFGrossWeight] = useState('');
  const [fEstCharges, setFEstCharges] = useState('');
  const [fPromisedDate, setFPromisedDate] = useState('');
  const [fPhotoFile, setFPhotoFile] = useState<File | null>(null);
  const [photoKey, setPhotoKey] = useState(0);
  const [fNarration, setFNarration] = useState('');
  const customerRef = useRef<HTMLElement | null>(null);
  const itemRef = useRef<HTMLInputElement>(null);
  const paidRef = useRef<HTMLInputElement>(null);

  // view / action state
  const [view, setView] = useState<RepairDetail | null>(null);
  const [detailsId, setDetailsId] = useState<string | null>(null);
  const [deliverFor, setDeliverFor] = useState<RepairRow | null>(null);
  const [dFinalCharges, setDFinalCharges] = useState('');
  const [dPaidAmount, setDPaidAmount] = useState('');
  const [dDeliveryWeight, setDDeliveryWeight] = useState('');
  const [dSessionId, setDSessionId] = useState('');
  const [returnFor, setReturnFor] = useState<RepairRow | null>(null);
  const [returnDate, setReturnDate] = useState(today());
  const [returnSessionId, setReturnSessionId] = useState('');
  const [returnNarration, setReturnNarration] = useState('');

  // rule 14 pop-up confirmations: lifecycle steps and the final confirm
  // inside the deliver / return data-entry panels
  const [statusConfirm, setStatusConfirm] = useState<{ job: RepairRow; status: 'in_workshop' | 'ready'; label: string } | null>(null);
  const [deliverConfirm, setDeliverConfirm] = useState(false);
  const [returnConfirm, setReturnConfirm] = useState(false);

  // Customer balance panels (Gold Cast standard): always visible, zeros
  // before a customer is chosen. Intake posts nothing, so Expected equals
  // Balance there; at delivery the unpaid part of the final charges posts
  // to the customer's amount balance, so Expected adds that part.
  const intakeBalance = usePartyBalance(fPartyId);
  const deliverBalance = usePartyBalance(deliverFor?.party_id ?? '');

  const fail = useCallback((msg: string) => { setNotice(''); setError(msg); }, []);
  const notify = useCallback((msg: string) => { setError(''); setNotice(msg); }, []);

  const loadJobs = useCallback(async () => {
    try {
      const qs = statusFilter ? `?status=${encodeURIComponent(statusFilter)}` : '';
      setJobs(await api<RepairRow[]>(`/repairs${qs}`));
    } catch (err: any) { fail(err.message); }
  }, [statusFilter, fail]);
  const loadDeleted = useCallback(async () => {
    try { setDeletedJobs(await api<RepairRow[]>('/repairs?deleted=1')); } catch (err: any) { fail(err.message); }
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
        if (preferred) setFBranchId((cur) => cur || preferred);
      } catch (err: any) { fail(err.message); }
      try { setParties(await api<PartyOpt[]>('/parties?picker=1&limit=200')); } catch (err: any) { (/Missing right/.test(err.message ?? '') ? undefined : fail(err.message)); }
      try { setCounters(await api<CounterRow[]>('/counters?picker=1')); } catch (err: any) { (/Missing right/.test(err.message ?? '') ? undefined : fail(err.message)); }
    })();
  }, [fail]);

  const reload = useCallback(async () => {
    await loadJobs();
    if (showDeleted) await loadDeleted();
    try { setCounters(await api<CounterRow[]>('/counters?picker=1')); } catch { /* keep stale sessions */ }
    try { setParties(await api<PartyOpt[]>('/parties?picker=1&limit=200')); } catch { /* keep stale picker */ }
  }, [loadJobs, loadDeleted, showDeleted]);

  const openSessionsFor = useCallback((branchId: string) =>
    counters.filter((c) => c.branch_id === branchId && c.open_session_id), [counters]);

  const jobText = useCallback((j: RepairRow) => [
    j.company_doc_no ?? '', j.branch_serial_no ?? '', fmtDate(j.doc_date), j.customer_name,
    j.item_description, j.problem ?? '', fmtDate(j.promised_date), STATUS_LABEL[j.status] ?? j.status,
    j.is_return ? 'Return' : '', j.is_overdue ? 'Overdue' : '', j.delete_reason ?? '',
  ].join(' '), []);
  const shownJobs = showDeleted ? deletedJobs : jobs;
  const jobsPager = useRecordPager(shownJobs ?? [], jobText);

  const refreshView = useCallback(async (id: string) => {
    try { setView(await api<RepairDetail>(`/repairs/${id}`)); } catch (err: any) { fail(err.message); }
  }, [fail]);

  async function toggleDetails(job: RepairRow) {
    setDetailsId(job.id);
    if (showDeleted) return;
    fail('');
    try {
      setView(await api<RepairDetail>(`/repairs/${job.id}`));
      setDeliverFor(null); setReturnFor(null);
    } catch (err: any) { fail(err.message); }
  }

  function validateIntake(): Record<string, unknown> | null {
    { const numErrs = numericFieldErrors(); if (numErrs.length) { fail(numErrs.join(' ')); return null; } }
    if (pickerError('form:')) { fail('A search field has typed text that is not selected from the list. Select it from the list, or clear it, before saving.'); return null; }
    if (!fBranchId) { fail(NO_BRANCH_MESSAGE); return null; }
    if (!fPartyId) { fail('Choose the customer — a repair job is always booked against a customer record.'); return null; }
    if (!fDate) { fail('Choose the intake date.'); return null; }
    if (fDate > today()) { fail('The intake date cannot be in the future.'); return null; }
    if (!fItem.trim()) { fail('Describe the item taken in (e.g. "22k gold bangle, one stone loose").'); return null; }
    const w = parseNum(fGrossWeight); const est = parseNum(fEstCharges);
    if (w !== null && Number.isNaN(w)) { fail('The intake weight must be a number.'); return null; }
    if (est !== null && Number.isNaN(est)) { fail('The estimated charges must be a number.'); return null; }
    if (w !== null && w < 0) { fail('The intake weight cannot be negative.'); return null; }
    if (est !== null && est < 0) { fail('The estimated charges cannot be negative.'); return null; }
    return {
      branchId: fBranchId,
      partyId: fPartyId,
      docDate: fDate,
      itemDescription: fItem.trim(),
      problem: fProblem.trim() || undefined,
      grossWeightIntake: String(w ?? 0),
      estimatedCharges: String(est ?? 0),
      promisedDate: fPromisedDate || undefined,
      narration: fNarration.trim() || undefined,
    };
  }

  async function doIntake(e?: React.FormEvent) {
    e?.preventDefault();
    const body = validateIntake();
    if (!body) return;
    setBusy(true); fail(''); setNotice('');
    try {
      const r = await api<any>('/repairs', { method: 'POST', body: JSON.stringify(body) });
      const photo = fPhotoFile;
      setTab('existing');
      setFItem(''); setFProblem(''); setFGrossWeight(''); setFEstCharges('');
      setFPromisedDate(''); setFPhotoFile(null); setPhotoKey((k) => k + 1); setFNarration(''); setFPartyId('');
      let photoNote = '';
      let photoError = '';
      if (photo) {
        try {
          await uploadAttachment('repair_jobs', r.id, 'photo', photo);
          photoNote = ' Intake photo attached.';
        } catch (err: any) {
          photoError = err.message;
        }
      }
      if (photoError) {
        fail(`Job taken in — Job no. ${r.companyDocNo ?? ''} · Branch serial ${r.branchSerialNo ?? ''}. The intake photo upload failed: ${photoError}`);
      } else {
        notify(`Job taken in — Job no. ${r.companyDocNo ?? ''} · Branch serial ${r.branchSerialNo ?? ''}. Give the customer the job number as their claim reference.${photoNote}`);
      }
      await reload();
    } catch (err: any) { fail(err.message); } finally { setBusy(false); }
  }

  async function doStatus(job: RepairRow, status: 'in_workshop' | 'ready') {
    setBusy(true); fail(''); setNotice('');
    try {
      await api(`/repairs/${job.id}/status`, { method: 'POST', body: JSON.stringify({ status }) });
      setDetailsId(null);
      notify(status === 'in_workshop'
        ? `Job ${job.company_doc_no ?? ''} is now in the workshop.`
        : `Job ${job.company_doc_no ?? ''} is ready for delivery.`);
      await reload();
      if (view && view.id === job.id) await refreshView(job.id);
    } catch (err: any) { fail(err.message); }
    finally { setBusy(false); setStatusConfirm(null); }
  }

  function openDeliver(job: RepairRow) {
    setDeliverFor(job);
    setDFinalCharges(String(job.estimated_charges ?? '0'));
    setDPaidAmount('');
    setDDeliveryWeight(String(job.gross_weight_intake ?? '0'));
    setDSessionId('');
    setDetailsId(null);
    setReturnFor(null);
  }

  function validateDeliver(): {
    final: number; paid: number | null; weight: number } | null {
    { const numErrs = numericFieldErrors(); if (numErrs.length) { fail(numErrs.join(' ')); return null; } }
    if (deliverSessions.length > 0 && pickerError('deliver:')) { fail('A search field has typed text that is not selected from the list. Select it from the list, or clear it, before saving.'); return null; }
    const final = parseNum(dFinalCharges); const paid = parseNum(dPaidAmount); const weight = parseNum(dDeliveryWeight);
    if (final === null || Number.isNaN(final)) { fail('Enter the final charges.'); return null; }
    if (paid !== null && Number.isNaN(paid)) { fail('The amount paid must be a number.'); return null; }
    if (weight === null || Number.isNaN(weight)) { fail('Enter the weight at delivery — it is compared with the intake weight.'); return null; }
    if (final < 0) { fail('The final charges cannot be negative.'); return null; }
    if ((paid ?? 0) < 0) { fail('The amount paid cannot be negative.'); return null; }
    if (weight < 0) { fail('The delivery weight cannot be negative.'); return null; }
    if ((paid ?? 0) > 0 && !dSessionId) {
      fail('The customer is paying part of the charges now — choose the counter session the cash goes into.');
      return null;
    }
    return { final, paid, weight };
  }

  async function doDeliver() {
    if (!deliverFor) return;
    const valid = validateDeliver();
    if (!valid) { setDeliverConfirm(false); return; }
    const { final, paid, weight } = valid;
    setBusy(true); fail(''); setNotice('');
    try {
      const r = await api<any>(`/repairs/${deliverFor.id}/deliver`, {
        method: 'POST',
        body: JSON.stringify({
          finalCharges: String(final),
          paidAmount: String(paid ?? 0),
          deliveryWeight: String(weight),
          counterSessionId: dSessionId || undefined,
        }),
      });
      const jobId = deliverFor.id;
      setDeliverFor(null);
      notify(`Delivered — final charges Rs ${fmtRs(final)}; Rs ${fmtRs(r.deltas?.dAmount ?? '0')} now owed by the customer${r.deltas?.weightDifference ? `; weight difference ${fmtGold(r.deltas.weightDifference)} g against intake` : ''}.`);
      await reload();
      if (view && view.id === jobId) await refreshView(jobId);
    } catch (err: any) { fail(err.message); }
    finally { setBusy(false); setDeliverConfirm(false); }
  }

  function openReturn(job: RepairRow) {
    setReturnFor(job);
    setReturnDate(today()); setReturnSessionId(''); setReturnNarration('');
    setDetailsId(null);
    setDeliverFor(null);
  }

  function validateReturn(): boolean {
    { const numErrs = numericFieldErrors(); if (numErrs.length) { fail(numErrs.join(' ')); return false; } }
    if (returnSessions.length > 0 && pickerError('return:')) { fail('A search field has typed text that is not selected from the list. Select it from the list, or clear it, before saving.'); return false; }
    if (!returnDate) { fail('Choose the return date.'); return false; }
    if (returnDate > today()) { fail('The return date cannot be in the future.'); return false; }
    return true;
  }

  async function doReturn() {
    if (!returnFor) return;
    if (!validateReturn()) { setReturnConfirm(false); return; }
    setBusy(true); fail(''); setNotice('');
    try {
      const r = await api<any>(`/repairs/${returnFor.id}/return`, {
        method: 'POST',
        body: JSON.stringify({
          docDate: returnDate,
          counterSessionId: returnSessionId || undefined,
          narration: returnNarration.trim() || undefined,
        }),
      });
      const jobId = returnFor.id;
      setReturnFor(null);
      notify(`Job cancelled — Return no. ${r.companyDocNo ?? ''} · Branch serial ${r.branchSerialNo ?? ''}. The item is recorded as handed back to the customer.`);
      await reload();
      if (view && view.id === jobId) await refreshView(jobId);
    } catch (err: any) { fail(err.message); }
    finally { setBusy(false); setReturnConfirm(false); }
  }

  // Gold Cast shortcut scheme on the intake form: F2 Save Record,
  // F4 Customer, F8 Item description (first blank entry field — the
  // customer is F4), Enter Next field. No F9/Esc on intake: no paid
  // settlement and no line entry there. In the deliver panel F9 focuses
  // Paid Amount (F10 still works via the shell's data-hotkey scheme).
  const intakeActive = tab === 'create' && !deliverFor && !returnFor && !statusConfirm && !deliverConfirm && !returnConfirm;
  const intakeKeys: StripKey[] = [
    { kbd: 'F2', label: 'Save Record' },
    { kbd: 'F4', label: 'Customer' },
    { kbd: 'F8', label: 'Item description' },
    { kbd: 'Enter', label: 'Next field' },
  ];
  usePageShortcuts(intakeActive ? {
    onSave: () => { void doIntake(); },
    saveEnabled: !busy,
    onF4: () => { customerRef.current?.focus(); },
    onF8: () => { itemRef.current?.focus(); itemRef.current?.select(); },
  } : deliverFor && !deliverConfirm ? {
    onF9: () => { paidRef.current?.focus(); paidRef.current?.select(); },
  } : {});

  // Existing-tab keys (owner scheme): F2 New / F8 Search / Esc Clear
  // search. Gated off while a deliver/return/details/confirm panel is
  // open, so F2-new never abandons that entry.
  useExistingShortcuts({
    active: tab === 'existing' && !deliverFor && !returnFor && !detailsId && !statusConfirm && !deliverConfirm && !returnConfirm,
    onNew: () => changeTab('create'),
  });

  function changeTab(next: RecordTabKey) {
    setTab(next);
    if (next === 'create') setTimeout(() => customerRef.current?.focus(), 60);
  }

  const existingCount = showDeleted ? deletedJobs?.length : jobs?.length;
  const deliverSessions = deliverFor ? openSessionsFor(deliverFor.branch_id) : [];
  const returnSessions = returnFor ? openSessionsFor(returnFor.branch_id) : [];
  const canReturn = (j: RepairRow) => !j.is_return && j.status !== 'cancelled';

  // The record's action set (Details excluded), rendered identically
  // in the table row and in the Details pop-up footer. Deleted jobs
  // have no actions (no delete/restore route) — Details only.
  function jobActions(j: RepairRow) {
    return (
      <>
        {!showDeleted && <PrintButton docType="repair_job" id={j.id} />}
        {!showDeleted && !j.is_return && j.status === 'received' && (
          <ActionButton action="startWork" disabled={busy} onClick={() => setStatusConfirm({ job: j, status: 'in_workshop', label: 'Start work' })}>
            Start work
          </ActionButton>
        )}
        {!showDeleted && !j.is_return && j.status === 'in_workshop' && (
          <ActionButton action="markReady" disabled={busy} onClick={() => setStatusConfirm({ job: j, status: 'ready', label: 'Mark ready' })}>
            Mark ready
          </ActionButton>
        )}
        {!showDeleted && !j.is_return && j.status === 'ready' && (
          <>
            <ActionButton action="deliver" disabled={busy} onClick={() => openDeliver(j)}>
              Deliver
            </ActionButton>
            <ActionButton action="backToWorkshop" disabled={busy} onClick={() => setStatusConfirm({ job: j, status: 'in_workshop', label: 'Back to workshop' })}>
              Back to workshop
            </ActionButton>
          </>
        )}
        {!showDeleted && canReturn(j) && (
          <ActionButton action="return" onClick={() => openReturn(j)}>
            Cancel job (Return)
          </ActionButton>
        )}
      </>
    );
  }

  const detailsJob = detailsId ? (shownJobs ?? []).find((j) => j.id === detailsId) ?? null : null;


  return (
    <div>
      {error && <p className="gv-error">{error}</p>}
      {notice && <p style={{ color: 'var(--gv-accent)' }}>{notice}</p>}

      <RecordTabs
        createLabel="Create New Repair Job"
        existingLabel={`Existing Repair Jobs${existingCount !== undefined ? ` (${existingCount})` : ''}`}
        active={tab}
        onChange={changeTab}
      />
      {intakeActive && <ShortcutStrip bold separator=" || " keys={intakeKeys} />}

      {/* ================= CREATE TAB ================= */}
      <div style={{ display: tab === 'create' ? undefined : 'none' }}>
        <form noValidate onSubmit={doIntake} onKeyDown={formEnterChain} className="gv-card" style={{ padding: '1.25rem', marginBottom: '1.25rem' }}>
          <p className="gv-muted" style={{ marginTop: 0 }}>
            The job number is allocated on save — there is no draft.
          </p>
          {(() => { const curGold = intakeBalance ? Number(intakeBalance.gold_balance) : 0; const curAmount = intakeBalance ? Number(intakeBalance.amount_balance) : 0; return (
            <div className="gv-gc-balcompact" aria-live="polite">
              <div><strong>Balance</strong><span style={{ color: balanceColor(curGold) }}>{fmtGold(curGold)} g</span><span aria-hidden="true">|</span><span style={{ color: balanceColor(curAmount) }}>{fmtRs(curAmount)} PKR</span></div>
              <div><strong>Expected</strong><span style={{ color: balanceColor(curGold) }}>{fmtGold(curGold)} g</span><span aria-hidden="true">|</span><span style={{ color: balanceColor(curAmount) }}>{fmtRs(curAmount)} PKR</span></div>
            </div>
          ); })()}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(16rem, 100%), 1fr))', gap: '0 1rem' }}>
            <div className="gv-field">
              <label>Customer</label>
              <div ref={(el) => { customerRef.current = el?.querySelector('input') ?? null; }}>
              <SearchSelect
                ariaLabel="Customer"
                placeholder="Select customer…"
                emptyText="No customer found"
                value={fPartyId}
                options={parties.map((p) => ({ id: p.id, label: p.mobile ? `${p.name} - ${p.mobile}` : p.name, searchText: `${p.name} ${p.mobile ?? ''}` }))}
                onChange={(id) => setFPartyId(id)}
                onInvalidChange={markPickerInvalid('form:party')}
              />
              </div>
              <span className="gv-muted" style={{ fontSize: '0.85rem' }}>A repair needs a customer record — add a new customer as a party first.</span>
            </div>
            <div className="gv-field">
              <label>Intake date</label>
              <input type="date" required value={fDate} onChange={(e) => setFDate(e.target.value)} />
            </div>
            <div className="gv-field">
              <label>Item description</label>
              <input ref={itemRef} value={fItem} onChange={(e) => setFItem(e.target.value)} placeholder='e.g. 22k gold bangle, 2 stones' />
            </div>
            <div className="gv-field">
              <label>Problem / work needed</label>
              <input value={fProblem} onChange={(e) => setFProblem(e.target.value)} placeholder="e.g. clasp broken, one stone loose" />
            </div>
            <div className="gv-field">
              <label>Weight at intake (g)</label>
              <NumericInput kind="weight" label="Weight at intake (g)" value={fGrossWeight} onChange={(e) => setFGrossWeight(e.target.value)} placeholder="0.000" />
            </div>
            <div className="gv-field">
              <label>Estimated charges (Rs)</label>
              <NumericInput kind="amount" label="Estimated charges (Rs)" value={fEstCharges} onChange={(e) => setFEstCharges(e.target.value)} placeholder="0" />
            </div>
            <div className="gv-field">
              <label>Promised date (optional)</label>
              <input type="date" value={fPromisedDate} onChange={(e) => setFPromisedDate(e.target.value)} />
            </div>
            <div className="gv-field">
              <label>Intake photo (optional)</label>
              <input key={photoKey} type="file" accept="image/*" onChange={(e) => setFPhotoFile(e.target.files?.[0] ?? null)} />
            </div>
            <div className="gv-field">
              <label>Narration</label>
              <input value={fNarration} onChange={(e) => setFNarration(e.target.value)} placeholder="Optional note on this job" />
            </div>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginTop: '0.5rem' }}>
            <button className="gv-btn" type="submit" disabled={busy} style={{ width: 'auto' }}>
              {busy ? <><VaultWheel size="sm" /> Saving…</> : 'Take in — allocate job number'}
            </button>
            <button type="button" className="gv-btn-secondary" onClick={() => setTab('existing')}>Cancel</button>
          </div>
        </form>
      </div>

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
            { label: 'Pending delivery', value: rows.filter((r) => ['received', 'in_workshop', 'ready'].includes(r.status)).length, tone: 'deliver' },
            { label: 'Ready', value: rows.filter((r) => r.status === 'ready').length, tone: 'markReady', onClick: () => setStatusFilter('ready') },
            { label: 'Overdue', value: rows.filter((r) => r.is_overdue).length, tone: 'suspend' },
            { label: 'Received today', value: live.filter(isToday).length, tone: 'receive' },
            { label: 'This month', value: live.filter((r) => String(r.doc_date).slice(0, 7) === m).length },
            ...(showDeleted && deletedJobs?.length ? [{ label: 'Deleted', value: deletedJobs.length, tone: 'delete' as const }] : []),
          ]} />;
        })()}
      <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap', marginBottom: '1rem' }}>
        <h3 className="gv-visually-hidden">{showDeleted ? 'Deleted repair jobs' : 'Existing repair jobs'}</h3>
        <span style={{ flex: 1 }} />
        {!showDeleted && (
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} style={{ ...selectStyle, width: 'auto' }} aria-label="Status filter">
            <option value="">All statuses</option>
            <option value="received">Received</option>
            <option value="in_workshop">In workshop</option>
            <option value="ready">Ready</option>
            <option value="delivered">Delivered</option>
            <option value="cancelled">Cancelled</option>
          </select>
        )}
        <ShowDeletedToggle
          showDeleted={showDeleted}
          noun="jobs"
          onToggle={() => { setShowDeleted((value) => !value); setDetailsId(null); setDeliverFor(null); setReturnFor(null); }}
        />
      </div>

      {shownJobs === null && <ListLoading />}
      {shownJobs !== null && shownJobs.length === 0 && (
        <ListEmpty>{showDeleted ? 'No deleted repair jobs.' : 'No repair jobs match this filter yet — take the first one in from the Create New Repair Job tab.'}</ListEmpty>
      )}
      {shownJobs !== null && shownJobs.length > 0 && (
        <>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem 0.75rem', alignItems: 'center' }}>
            <div style={{ flex: '1 1 16rem', minWidth: 0 }}>
              <RecordPagerBar pager={jobsPager} noun="jobs" />
            </div>
            <ListExportButtons
              title={showDeleted ? 'Deleted repair jobs' : 'Existing repair jobs'}
              rows={jobsPager.filteredRows}
              criteria={[
                jobsPager.query.trim() && `Search: "${jobsPager.query.trim()}"`,
                !showDeleted && statusFilter && `Status: ${STATUS_LABEL[statusFilter] ?? statusFilter}`,
                showDeleted && 'Deleted records',
              ].filter(Boolean).join(' · ') || undefined}
              columns={[
                { header: 'Document', value: (j) => j.company_doc_no, width: 18 },
                { header: 'Branch Serial', value: (j) => j.branch_serial_no, width: 16 },
                { header: 'Date', value: (j) => j.doc_date, kind: 'date', width: 13 },
                { header: 'Customer', value: (j) => j.customer_name, width: 26 },
                { header: 'Item', value: (j) => j.item_description, width: 30 },
                { header: 'Status', value: (j) => showDeleted ? 'Deleted' : j.is_return ? 'Return' : `${STATUS_LABEL[j.status] ?? j.status}${j.is_overdue ? ' · Overdue' : ''}`, width: 22 },
                { header: 'Promised', value: (j) => j.promised_date, kind: 'date', width: 13 },
                { header: 'Charges (Rs)', value: (j) => j.final_charges ?? j.estimated_charges, kind: 'money', total: true, width: 16 },
                { header: 'Charges type', value: (j) => j.final_charges !== null ? 'Final' : 'Estimated', width: 14 },
              ]}
            />
          </div>
          <div className="gv-table-wrap">
            <table className="gv-table" style={{ width: '100%' }}>
              <thead>
                <tr><th>Document</th><th>Customer</th><th>Status</th><th>Promised</th><th className="gv-num">Charges (Rs)</th><th>Action</th></tr>
              </thead>
              <tbody>
                {jobsPager.pageRows.map((j) => (
                  <Fragment key={j.id}>
                    <tr style={j.is_overdue && !showDeleted ? { background: 'var(--gv-bg)' } : undefined}>
                      <td>
                        <strong>{j.company_doc_no ?? '—'}</strong>
                        <br />
                        <span className="gv-muted">{[j.branch_serial_no, fmtDate(j.doc_date)].filter(Boolean).join(' · ')}</span>
                        {j.is_return && <><br /><span className="gv-muted">Return (RPR)</span></>}
                      </td>
                      <td>
                        <strong>{j.customer_name}</strong>
                        <br />
                        <span className="gv-muted">{j.item_description}</span>
                      </td>
                      <td>
                        {showDeleted
                          ? <DeletedBadge />
                          : j.is_return
                            ? <ToneBadge tone="muted">Return</ToneBadge>
                            : <ToneBadge tone={j.status === 'delivered' ? 'ok' : j.status === 'cancelled' ? 'danger' : 'muted'}>{STATUS_LABEL[j.status] ?? j.status}</ToneBadge>}
                      </td>
                      <td>
                        {fmtDate(j.promised_date)}
                        {j.is_overdue && !showDeleted && <><br /><ToneBadge tone="danger">Overdue</ToneBadge></>}
                      </td>
                      <td className="gv-num">
                        {fmtRs(j.final_charges ?? j.estimated_charges)}
                        <br />
                        <span className="gv-muted">{j.final_charges !== null ? 'Final' : 'Estimated'}</span>
                      </td>
                      <td>
                        <ActionStack>
                          <ActionButton action="details" onClick={() => void toggleDetails(j)}>
                            Details
                          </ActionButton>
                          {jobActions(j)}
                        </ActionStack>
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
          title={detailsJob.company_doc_no ?? '—'}
          badge={showDeleted
            ? <DeletedBadge />
            : detailsJob.is_return
              ? <ToneBadge tone="muted">Return</ToneBadge>
              : <ToneBadge tone={detailsJob.status === 'delivered' ? 'ok' : detailsJob.status === 'cancelled' ? 'danger' : 'muted'}>{STATUS_LABEL[detailsJob.status] ?? detailsJob.status}</ToneBadge>}
          onClose={() => setDetailsId(null)}
          actions={jobActions(detailsJob)}
        >
                        {showDeleted ? (
                          <div style={{ display: 'flex', gap: '0.5rem 1.25rem', flexWrap: 'wrap' }}>
                            <span><span className="gv-muted">Customer: </span>{detailsJob.customer_name}</span>
                            <span><span className="gv-muted">Item: </span>{detailsJob.item_description}</span>
                            <span><span className="gv-muted">Date: </span>{fmtDate(detailsJob.doc_date)}</span>
                            {detailsJob.delete_reason && <span><span className="gv-muted">Delete reason: </span>{detailsJob.delete_reason}</span>}
                          </div>
                        ) : view && view.id === detailsJob.id ? (
                          <>
<p className="gv-muted" style={{ margin: '0.35rem 0' }}>
            Company job no. {view.company_doc_no ?? '—'} · Branch serial {view.branch_serial_no ?? '—'} ·{' '}
            Customer: <strong style={{ color: 'var(--gv-ink)' }}>{view.customer_name}</strong> · Taken in {fmtDate(view.doc_date)}
            {view.is_overdue && <> · <strong style={{ color: 'var(--gv-danger)' }}>Overdue</strong></>}
          </p>
          <div style={{ overflowX: 'auto' }}>
            <div className="gv-table-wrap">
            <table className="gv-table">
              <tbody>
                <tr><td style={{ width: '30%' }}>Item</td><td>{view.item_description}</td></tr>
                <tr><td>Problem / work needed</td><td>{view.problem ?? '—'}</td></tr>
                <tr><td>Weight at intake</td><td>{fmtGold(view.gross_weight_intake)} g</td></tr>
                <tr><td>Estimated charges</td><td>Rs {fmtRs(view.estimated_charges)}</td></tr>
                <tr><td>Promised date</td><td>{fmtDate(view.promised_date)}</td></tr>
                {view.intake_photo_ref && <tr><td>Intake photo reference</td><td>{view.intake_photo_ref}</td></tr>}
                {view.workshop_job_id && <tr><td>Linked workshop job</td><td>{view.workshop_job_id}</td></tr>}
                {view.status === 'delivered' || view.final_charges !== null ? (
                  <>
                    <tr><td>Final charges</td><td>Rs {fmtRs(view.final_charges ?? '0')}</td></tr>
                    <tr><td>Paid at delivery</td><td>Rs {fmtRs(view.paid_amount ?? '0')}</td></tr>
                    <tr><td>Posted to customer balance</td><td>Rs {fmtRs(view.posted_amount_delta ?? '0')}</td></tr>
                    <tr><td>Weight at delivery</td><td>{view.delivery_weight === null ? '—' : `${fmtGold(view.delivery_weight)} g`}</td></tr>
                    <tr><td>Weight difference</td><td>{view.weight_difference === null ? '—' : `${fmtGold(view.weight_difference)} g`}</td></tr>
                    <tr><td>Delivered at</td><td>{fmtDateTime(view.delivered_at)}</td></tr>
                  </>
                ) : null}
                {view.narration && <tr><td>Narration</td><td>{view.narration}</td></tr>}
              </tbody>
            </table>
            </div>
          </div>

          <AttachmentsSection entityTable="repair_jobs" entityId={view.id} uploadKind="photo" heading="Photos" />

          {view.original && (
            <p style={{ margin: '0.75rem 0 0' }}>
              This is the Return of job <strong>{view.original.company_doc_no ?? ''}</strong> ({fmtDate(view.original.doc_date)}).
            </p>
          )}
          {view.returns.length > 0 && (
            <>
              <h5 style={{ marginBottom: '0.5rem' }}>Linked Return</h5>
              <div style={{ overflowX: 'auto' }}>
                <div className="gv-table-wrap">
                <table className="gv-table">
                  <thead><tr><th>Return no.</th><th>Date</th><th>Status</th><th>Narration</th></tr></thead>
                  <tbody>
                    {view.returns.map((r) => (
                      <tr key={r.id}>
                        <td>{r.company_doc_no ?? '—'}<br /><span className="gv-muted">{r.branch_serial_no ?? ''}</span></td>
                        <td>{fmtDate(r.doc_date)}</td>
                        <td>{STATUS_LABEL[r.status] ?? r.status}</td>
                        <td className="gv-muted">{r.narration ?? ''}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                </div>
              </div>
            </>
          )}
                          </>
                        ) : (
                          <WaitState size="md" />
                        )}
        </DetailsDialog>
      )}
      {showDeleted && (
        <p className="gv-muted" style={{ fontSize: '0.85rem' }}>
          Repair jobs cannot be deleted or restored from this screen — a job is cancelled with its Return (RPR).
        </p>
      )}

      {/* ---------- deliver panel ---------- */}
      {deliverFor && (
        <div style={{ border: '1px solid var(--gv-accent)', borderRadius: 'var(--gv-radius)', padding: '1rem', marginTop: '1rem' }}>
          <h4 style={{ marginTop: 0 }}>Deliver job {deliverFor.company_doc_no ?? ''} — {deliverFor.item_description}</h4>
          <ShortcutStrip bold separator=" || " keys={[{ kbd: 'F9', label: 'Paid Amount' }]} />
          <p className="gv-muted" style={{ margin: '0.25rem 0' }}>
            Customer: <strong style={{ color: 'var(--gv-ink)' }}>{deliverFor.customer_name}</strong> · Weight at intake:{' '}
            <strong style={{ color: 'var(--gv-ink)' }}>{fmtGold(deliverFor.gross_weight_intake)} g</strong> · Estimated charges: Rs {fmtRs(deliverFor.estimated_charges)}.
          </p>
          {(() => { const curGold = deliverBalance ? Number(deliverBalance.gold_balance) : 0; const curAmount = deliverBalance ? Number(deliverBalance.amount_balance) : 0; const updAmount = curAmount + Math.max(0, (parseNum(dFinalCharges) ?? 0) - (parseNum(dPaidAmount) ?? 0)); return (
            <div className="gv-gc-balcompact" aria-live="polite" style={{ marginTop: '0.5rem' }}>
              <div><strong>Balance</strong><span style={{ color: balanceColor(curGold) }}>{fmtGold(curGold)} g</span><span aria-hidden="true">|</span><span style={{ color: balanceColor(curAmount) }}>{fmtRs(curAmount)} PKR</span></div>
              <div><strong>Expected</strong><span style={{ color: balanceColor(curGold) }}>{fmtGold(curGold)} g</span><span aria-hidden="true">|</span><span style={{ color: balanceColor(updAmount) }}>{fmtRs(updAmount)} PKR</span></div>
            </div>
          ); })()}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(16rem, 100%), 1fr))', gap: '0 1rem', marginTop: '0.5rem' }}>
            <div className="gv-field">
              <label>Final charges (Rs)</label>
              <NumericInput kind="amount" label="Final charges (Rs)" value={dFinalCharges} onChange={(e) => setDFinalCharges(e.target.value)} />
            </div>
            <div className="gv-field gv-gc-paid-row">
              <label>Paid Amount (Rs)</label>
              <NumericInput kind="amount" label="Paid Amount (Rs)" aria-label="Paid Amount (Rs)" ref={paidRef} data-hotkey="received" value={dPaidAmount} onChange={(e) => setDPaidAmount(e.target.value)} placeholder="0" />
              {(parseNum(dFinalCharges) ?? 0) > 0 && (
                <span className="gv-muted" style={{ fontSize: '0.85rem' }}>
                  Balance to the customer&apos;s account: Rs {fmtRs(Math.max(0, (parseNum(dFinalCharges) ?? 0) - (parseNum(dPaidAmount) ?? 0)))}.
                </span>
              )}
            </div>
            <div className="gv-field">
              <label>Weight at delivery (g)</label>
              <NumericInput kind="weight" label="Weight at delivery (g)" value={dDeliveryWeight} onChange={(e) => setDDeliveryWeight(e.target.value)} />
              {(parseNum(dDeliveryWeight) ?? 0) !== Number(deliverFor.gross_weight_intake) && dDeliveryWeight.trim() !== '' && (
                <span className="gv-muted" style={{ fontSize: '0.85rem' }}>
                  Difference against intake: {fmtGold((parseNum(dDeliveryWeight) ?? 0) - Number(deliverFor.gross_weight_intake))} g — it is recorded on the job.
                </span>
              )}
            </div>
            <div className="gv-field">
              <label>Counter session (for the Paid Amount)</label>
              {deliverSessions.length > 0 ? (
                <div onKeyDown={pickerEnterNext}>
                  <SearchSelect
                    ariaLabel="Counter session"
                    placeholder="Select counter…"
                    emptyText="No counter found"
                    value={dSessionId}
                    options={deliverSessions.map((c) => ({ id: c.open_session_id!, label: `${c.name} — open since ${c.opened_at ? fmtDate(c.opened_at) : ''}`, searchText: c.name }))}
                    onChange={(id) => setDSessionId(id)}
                    onInvalidChange={markPickerInvalid('deliver:session')}
                  />
                </div>
              ) : (
                <>
                  <select value="" disabled style={selectStyle}><option value="">No open session</option></select>
                  <span className="gv-muted" style={{ fontSize: '0.85rem' }}>
                    <NoCounterSessionText counters={counters} branchId={fBranchId} onOpened={async (sid) => { await reload(); setDSessionId(sid); }} />
                  </span>
                </>
              )}
            </div>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginTop: '0.75rem' }}>
            <button className="gv-btn" style={{ width: 'auto' }} disabled={busy} onClick={() => { if (validateDeliver()) { setError(''); setDeliverConfirm(true); } }}>{busy ? <><VaultWheel size="sm" /> Delivering…</> : 'Confirm delivery'}</button>
            <button className="gv-btn-secondary" disabled={busy} onClick={() => setDeliverFor(null)}>Cancel</button>
          </div>
        </div>
      )}

      {/* ---------- return / cancel panel ---------- */}
      {returnFor && (
        <div style={{ border: '1px solid var(--gv-accent)', borderRadius: 'var(--gv-radius)', padding: '1rem', marginTop: '1rem' }}>
          <h4 style={{ marginTop: 0 }}>Cancel job {returnFor.company_doc_no ?? ''} with its Return (RPR)?</h4>
          <p style={{ margin: '0.25rem 0' }}>
            Customer: <strong>{returnFor.customer_name}</strong> · Item: <strong>{returnFor.item_description}</strong> ·{' '}
            Current status: <strong>{STATUS_LABEL[returnFor.status] ?? returnFor.status}</strong>.
          </p>
          <p className="gv-muted" style={{ margin: '0.25rem 0' }}>
            The Return cancels the job and records the item as handed back to the customer.
            {returnFor.status === 'delivered' && (
              <> This job was already delivered: the Return reverses the delivery — the
              receivable of Rs {fmtRs(returnFor.posted_amount_delta ?? '0')} comes off the customer&apos;s
              balance{Number(returnFor.paid_amount ?? '0') !== 0 && <> and the Rs {fmtRs(returnFor.paid_amount ?? '0')} paid at delivery is taken back out of the counter session chosen below</>}.</>
            )}
            {' '}The job stays on record as Cancelled.
          </p>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(16rem, 100%), 1fr))', gap: '0 1rem', marginTop: '0.5rem' }}>
            <div className="gv-field">
              <label>Return date</label>
              <input type="date" required value={returnDate} onChange={(e) => setReturnDate(e.target.value)} />
            </div>
            {returnFor.status === 'delivered' && Number(returnFor.paid_amount ?? '0') !== 0 && (
              <div className="gv-field">
                <label>Counter session (reverses the delivery payment)</label>
                {returnSessions.length > 0 ? (
                <div onKeyDown={pickerEnterNext}>
                  <SearchSelect
                    ariaLabel="Counter session"
                    placeholder="Select counter…"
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
                    <span className="gv-muted" style={{ fontSize: '0.85rem' }}><NoCounterSessionText counters={counters} branchId={returnFor?.branch_id} onOpened={async (sid) => { await reload(); setReturnSessionId(sid); }} /></span>
                  </>
                )}
              </div>
            )}
            <div className="gv-field">
              <label>Narration</label>
              <input value={returnNarration} onChange={(e) => setReturnNarration(e.target.value)} placeholder={`Blank = "Return/cancellation of ${returnFor.company_doc_no ?? ''} — item handed back"`} />
            </div>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginTop: '0.75rem' }}>
            <button className="gv-btn" style={{ width: 'auto' }} disabled={busy} onClick={() => { if (validateReturn()) { setError(''); setReturnConfirm(true); } }}>{busy ? <><VaultWheel size="sm" /> Posting return…</> : 'Confirm — cancel the job'}</button>
            <button className="gv-btn-secondary" disabled={busy} onClick={() => setReturnFor(null)}>Cancel</button>
          </div>
        </div>
      )}
      </div>

      {/* ---------- rule 14 confirmation pop-ups ---------- */}
      {statusConfirm && (
        <ConfirmAction
          title={`${statusConfirm.label}?`}
          confirmLabel={statusConfirm.label}
          busy={busy}
          onConfirm={() => void doStatus(statusConfirm.job, statusConfirm.status)}
          onCancel={() => { if (!busy) setStatusConfirm(null); }}
          impact={<>
            Job <strong>{statusConfirm.job.company_doc_no ?? '—'}</strong>
            {statusConfirm.job.branch_serial_no && <> · {statusConfirm.job.branch_serial_no}</>}
            <br />Customer: <strong>{statusConfirm.job.customer_name}</strong>
            <br />Item: {statusConfirm.job.item_description}
            <br />Estimated charges: Rs {fmtRs(statusConfirm.job.estimated_charges)} · Promised: {fmtDate(statusConfirm.job.promised_date)}
            <br />Status: {STATUS_LABEL[statusConfirm.job.status] ?? statusConfirm.job.status} → {STATUS_LABEL[statusConfirm.status] ?? statusConfirm.status}
          </>}
        />
      )}
      {deliverFor && deliverConfirm && (
        <ConfirmAction
          title="Confirm delivery"
          confirmLabel="Confirm delivery"
          busyLabel="Delivering…"
          busy={busy}
          onConfirm={() => void doDeliver()}
          onCancel={() => { if (!busy) setDeliverConfirm(false); }}
          impact={<>
            Job <strong>{deliverFor.company_doc_no ?? '—'}</strong>
            {deliverFor.branch_serial_no && <> · {deliverFor.branch_serial_no}</>}
            <br />Customer: <strong>{deliverFor.customer_name}</strong>
            <br />Item: {deliverFor.item_description}
            <br />Final charges: Rs {fmtRs(parseNum(dFinalCharges) ?? 0)} · Paid Amount: Rs {fmtRs(parseNum(dPaidAmount) ?? 0)}
            <br />Balance to the customer&apos;s account: Rs {fmtRs(Math.max(0, (parseNum(dFinalCharges) ?? 0) - (parseNum(dPaidAmount) ?? 0)))}
            <br />Weight: {fmtGold(deliverFor.gross_weight_intake)} g at intake → {fmtGold(parseNum(dDeliveryWeight) ?? 0)} g at delivery
            {dSessionId && <><br />Counter: {deliverSessions.find((c) => c.open_session_id === dSessionId)?.name ?? ''}</>}
          </>}
        />
      )}
      {returnFor && returnConfirm && (
        <ConfirmAction
          title={`Cancel job ${returnFor.company_doc_no ?? ''} with its Return (RPR)?`}
          confirmLabel="Confirm — cancel the job"
          busyLabel="Posting return…"
          busy={busy}
          onConfirm={() => void doReturn()}
          onCancel={() => { if (!busy) setReturnConfirm(false); }}
          impact={<>
            Job <strong>{returnFor.company_doc_no ?? '—'}</strong>
            {returnFor.branch_serial_no && <> · {returnFor.branch_serial_no}</>}
            <br />Customer: <strong>{returnFor.customer_name}</strong>
            <br />Item: {returnFor.item_description}
            <br />Status: {STATUS_LABEL[returnFor.status] ?? returnFor.status} → Cancelled · Return date: {fmtDate(returnDate)}
            {returnFor.status === 'delivered' && (
              <><br />Receivable reversed: Rs {fmtRs(returnFor.posted_amount_delta ?? '0')}
              {Number(returnFor.paid_amount ?? '0') !== 0 && <> · Paid at delivery taken back: Rs {fmtRs(returnFor.paid_amount ?? '0')}</>}</>
            )}
            {returnSessionId && <><br />Counter: {returnSessions.find((c) => c.open_session_id === returnSessionId)?.name ?? ''}</>}
            {returnNarration.trim() && <><br />Narration: {returnNarration.trim()}</>}
          </>}
        />
      )}
    </div>
  );
}
