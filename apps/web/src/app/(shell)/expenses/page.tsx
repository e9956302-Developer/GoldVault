'use client';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { NoCounterSessionText } from '@/components/no-counter-session';
import { NO_BRANCH_MESSAGE, preferredBranchId, type MeBranchInfo } from '@/lib/assigned-branch';
import { useBranchGoldRatePrefill } from '@/lib/branch-gold-rate';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';
import { ListExportButtons } from '@/components/list-export-buttons';
import { formEnterChain, usePageShortcuts } from '@/components/use-page-shortcuts';
import { ShortcutStrip } from '@/components/shortcut-strip';
import { EmployeeGuide, useExistingShortcuts } from '@/components/employee-shortcuts';
import {
  ActionButton, ActionStack, ConfirmAction, ConfirmDialog, DeletedBadge, DetailsDialog,
  InlineDeleteConfirm, ListEmpty, ListLoading,
  ShowDeletedToggle, ToneBadge,
} from '@/components/record-actions';
import { RecordTabs, type RecordTabKey } from '@/components/record-tabs';
import { SummaryStrip } from '@/components/summary-strip';
import { PrintButton } from '@/components/print-button';
import { NumericInput } from '@/components/numeric-input';
import { SearchSelect } from '@/components/search-select';
import { numericFieldErrors } from '@/lib/numeric';
import { VaultWheel, WaitState } from '@/components/vault-wheel';

// Expenses (EXP / EXPR) and Gold Expenses (GE / GER) — spec section 5.
// Expenses are shop costs: posting moves cash (and/or gold) OUT of the
// counter session on the document; no party balance is ever touched. A gold
// expense values gold paid out at a rate: amount_equivalent =
// Round(goldWeight x goldRate, 2), computed by the server — the figure shown
// in the form is a live preview of that exact formula. Posted documents are
// never edited; a mistake is corrected with the paired Return (EXPR / GER),
// which refunds the expense back into a counter session.
//
// Expense types are a managed master (GET /expense-types): the manager card
// at the bottom of this page adds, renames and deletes types, with
// show-deleted + restore — the same pattern as product categories.

interface Branch { id: string; name: string; code: string; is_opened: boolean }
interface CounterRow { id: string; branch_id: string; name: string; open_session_id: string | null; opened_at: string | null; i_may_open?: boolean }
interface ExpenseType { id: string; name: string; deleted_at?: string | null; delete_reason?: string | null }

interface DocRow {
  id: string;
  branch_id: string;
  expense_type_id: string | null;
  expense_type_name: string | null;
  company_doc_no: string | null;
  branch_serial_no: string | null;
  doc_date: string;
  status: string;
  description: string | null;
  amount: string;          // cash expenses
  gold_weight: string;     // both kinds
  gold_rate: string | null;        // gold expenses
  amount_equivalent: string | null; // gold expenses
  counter_session_id: string | null;
  is_return: boolean;
  original_document_id: string | null;
  deleted_at?: string | null;
  delete_reason?: string | null;
}

type Kind = 'cash' | 'gold';
const ENDPOINT: Record<Kind, string> = { cash: '/expenses', gold: '/gold-expenses' };
const KIND_LABEL: Record<Kind, string> = { cash: 'Cash expense (EXP)', gold: 'Gold expense (GE)' };
const RETURN_LABEL: Record<Kind, string> = { cash: 'EXPR', gold: 'GER' };
const PREFIX: Record<Kind, string> = { cash: 'EXP', gold: 'GE' };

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
/** Calculated money rounds to nearest rupee (owner rule). */
function roundRs(v: number): number {
  return Math.round(v + Number.EPSILON);
}

export default function ExpensesPage() {
  const { markPickerInvalid, pickerError, pickerErrorKeys } = usePickerInvalid();
  const [kind, setKind] = useState<Kind>('cash');
  const [tab, setTab] = useState<RecordTabKey>('create');
  const [branches, setBranches] = useState<Branch[]>([]);
  const [counters, setCounters] = useState<CounterRow[]>([]);
  const [types, setTypes] = useState<ExpenseType[]>([]);
  const [docs, setDocs] = useState<DocRow[] | null>(null);
  const [deletedDocs, setDeletedDocs] = useState<DocRow[] | null>(null);
  const [statusFilter, setStatusFilter] = useState('');
  const [showDeleted, setShowDeleted] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  // form state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editBranchId, setEditBranchId] = useState('');
  const [fBranchId, setFBranchId] = useState('');
  const [fDate, setFDate] = useState(today());
  const [fTypeId, setFTypeId] = useState('');
  const [fDescription, setFDescription] = useState('');
  const [fAmount, setFAmount] = useState('');
  const [fGoldWeight, setFGoldWeight] = useState('');
  const [fGoldRate, setFGoldRate] = useState('');
  const [fSessionId, setFSessionId] = useState('');

  // types manager
  const [newTypeName, setNewTypeName] = useState('');
  const [deletedTypes, setDeletedTypes] = useState<ExpenseType[]>([]);
  const [showDeletedTypes, setShowDeletedTypes] = useState(false);
  const [renamingType, setRenamingType] = useState<string | null>(null);
  const [renameTypeText, setRenameTypeText] = useState('');
  const [pendingRenameType, setPendingRenameType] = useState<{ id: string; from: string; to: string } | null>(null);
  const [deletingType, setDeletingType] = useState<string | null>(null);
  const [detailsTypeId, setDetailsTypeId] = useState<string | null>(null);
  const [typeReason, setTypeReason] = useState('');

  // view / confirm state
  const [view, setView] = useState<DocRow | null>(null);
  const [detailsId, setDetailsId] = useState<string | null>(null);
  const [postConfirm, setPostConfirm] = useState<DocRow | null>(null);
  const [returnFor, setReturnFor] = useState<DocRow | null>(null);
  const [returnDate, setReturnDate] = useState(today());
  const [returnSessionId, setReturnSessionId] = useState('');
  const [returnNarration, setReturnNarration] = useState('');
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteReason, setDeleteReason] = useState('');
  // rule 14 pop-up confirmations for actions that used to run at once
  const [restoreConfirm, setRestoreConfirm] = useState<DocRow | null>(null);
  const [restoreTypeConfirm, setRestoreTypeConfirm] = useState<ExpenseType | null>(null);
  const [returnConfirm, setReturnConfirm] = useState(false);
  const [discardConfirm, setDiscardConfirm] = useState(false);
  // snapshot of the form as loaded/reset, so Cancel only asks when the
  // operator would actually lose typed figures
  const formSnapshot = useRef([today(), '', '', '', '', '', ''].join('|'));
  // Latest branch gold rate prefilled on the gold-expense form, editable.
  const goldRatePrefill = useBranchGoldRatePrefill({
    branchId: fBranchId,
    enabled: kind === 'gold',
    editing: !!editingId,
    value: fGoldRate,
    setValue: setFGoldRate,
    onPrefill: (v) => {
      const parts = formSnapshot.current.split('|');
      parts[5] = v;
      formSnapshot.current = parts.join('|');
    },
  });

  const fail = useCallback((msg: string) => { setNotice(''); setError(msg); }, []);
  const notify = useCallback((msg: string) => { setError(''); setNotice(msg); }, []);

  const endpoint = ENDPOINT[kind];

  const loadDocs = useCallback(async () => {
    try {
      const params = new URLSearchParams();
      if (statusFilter) params.set('status', statusFilter);
      const qs = params.toString();
      setDocs(await api<DocRow[]>(`${endpoint}${qs ? `?${qs}` : ''}`));
    } catch (err: any) { fail(err.message); }
  }, [endpoint, statusFilter, fail]);

  const loadDeleted = useCallback(async () => {
    try {
      setDeletedDocs(await api<DocRow[]>(`${endpoint}?deleted=1`));
    } catch (err: any) { fail(err.message); }
  }, [endpoint, fail]);

  const loadTypes = useCallback(async () => {
    try { setTypes(await api<ExpenseType[]>('/expense-types')); } catch (err: any) { fail(err.message); }
  }, [fail]);

  const loadDeletedTypes = useCallback(async () => {
    try { setDeletedTypes(await api<ExpenseType[]>('/expense-types?deleted=1')); } catch (err: any) { fail(err.message); }
  }, [fail]);

  useEffect(() => { if (showDeletedTypes) loadDeletedTypes(); }, [showDeletedTypes, loadDeletedTypes]);

  useEffect(() => { setDocs(null); setDeletedDocs(null); loadDocs(); }, [loadDocs]);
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
      try { setCounters(await api<CounterRow[]>('/counters?picker=1')); } catch (err: any) { (/Missing right/.test(err.message ?? '') ? undefined : fail(err.message)); }
      loadTypes();
    })();
  }, [fail, loadTypes]);

  const reload = useCallback(async () => {
    await loadDocs();
    if (showDeleted) await loadDeleted();
    try { setCounters(await api<CounterRow[]>('/counters?picker=1')); } catch { /* keep stale picker on a refresh hiccup */ }
  }, [loadDocs, loadDeleted, showDeleted]);

  const branchName = useMemo(() => {
    const m = new Map(branches.map((b) => [b.id, `${b.name} (${b.code})`]));
    return (id: string) => m.get(id) ?? '—';
  }, [branches]);
  const docText = (d: DocRow) => [d.company_doc_no ?? '', d.branch_serial_no ?? '', d.doc_date, branchName(d.branch_id), d.expense_type_name ?? '', d.description ?? '', d.delete_reason ?? '', d.status].join(' ');
  const shownDocs = showDeleted ? deletedDocs : docs;
  const docsPager = useRecordPager(shownDocs ?? [], docText);
  const shownTypes = showDeletedTypes ? deletedTypes : types;
  const typesPager = useRecordPager(shownTypes);

  // Session picker (Lane D): a plain employee sees only their
  // assigned counter's session (i_may_open); a Manager sees all.
  const openSessionsFor = useCallback((branchId: string) =>
    counters.filter((c) => c.branch_id === branchId && c.open_session_id && c.i_may_open), [counters]);

  const sessionLabel = useCallback((sessionId: string | null): string => {
    if (!sessionId) return 'No counter movement';
    const c = counters.find((x) => x.open_session_id === sessionId);
    return c ? `${c.name} (open session)` : 'Counter session (now closed)';
  }, [counters]);

  const effectiveBranchId = editingId ? editBranchId : fBranchId;
  const effectiveSessions = openSessionsFor(effectiveBranchId);

  const equivalentPreview = useMemo(() => {
    if (kind !== 'gold') return null;
    const w = parseNum(fGoldWeight); const r = parseNum(fGoldRate);
    if (w === null || r === null || Number.isNaN(w) || Number.isNaN(r)) return null;
    return roundRs(w * r);
  }, [kind, fGoldWeight, fGoldRate]);

  function switchKind(k: Kind) {
    setKind(k);
    resetForm();
    setView(null); setPostConfirm(null); setReturnFor(null); setReturnConfirm(false);
    setDetailsId(null);
    setDeletingId(null); setRestoreConfirm(null); setRestoreTypeConfirm(null); setDiscardConfirm(false);
  }

  function resetForm() {
    setEditingId(null); setEditBranchId('');
    setFDate(today()); setFTypeId(''); setFDescription('');
    setFAmount(''); setFGoldWeight(''); setFGoldRate(''); setFSessionId('');
    goldRatePrefill.resetPrefill();
    formSnapshot.current = [today(), '', '', '', '', '', ''].join('|');
  }

  const formDirty = () =>
    [fDate, fTypeId, fDescription, fAmount, fGoldWeight, fGoldRate, fSessionId].join('|') !== formSnapshot.current;

  async function openEdit(doc: DocRow) {
    setDetailsId(null);
    fail(''); setNotice('');
    try {
      const d = await api<DocRow>(`${endpoint}/${doc.id}`);
      setEditingId(d.id); setEditBranchId(d.branch_id);
      setFDate(String(d.doc_date).slice(0, 10));
      setFTypeId(d.expense_type_id ?? '');
      setFDescription(d.description ?? '');
      setFAmount(String(d.amount ?? '0'));
      setFGoldWeight(String(d.gold_weight ?? '0'));
      setFGoldRate(d.gold_rate !== null && d.gold_rate !== undefined ? String(d.gold_rate) : '');
      goldRatePrefill.markEdited();
      setFSessionId(d.counter_session_id ?? '');
      formSnapshot.current = [
        String(d.doc_date).slice(0, 10), d.expense_type_id ?? '', d.description ?? '',
        String(d.amount ?? '0'), String(d.gold_weight ?? '0'),
        d.gold_rate !== null && d.gold_rate !== undefined ? String(d.gold_rate) : '',
        d.counter_session_id ?? '',
      ].join('|');
      setTab('create'); setView(null); setPostConfirm(null); setReturnFor(null); setReturnConfirm(false);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err: any) { fail(err.message); }
  }

  async function toggleDetails(doc: DocRow) {
    setDetailsId(doc.id);
    if (showDeleted) return;
    fail('');
    try {
      setView(await api<DocRow>(`${endpoint}/${doc.id}`));
      setPostConfirm(null); setReturnFor(null); setReturnConfirm(false);
    } catch (err: any) { fail(err.message); }
  }

  async function openReturn(doc: DocRow) {
    fail(''); setNotice('');
    try {
      const d = await api<DocRow>(`${endpoint}/${doc.id}`);
      setReturnFor(d);
      setReturnDate(today());
      setReturnSessionId('');
      setReturnNarration('');
      setDetailsId(null);
      setView(null); setPostConfirm(null); setReturnConfirm(false);
    } catch (err: any) { fail(err.message); }
  }

  function validateForm(): Record<string, unknown> | null {
    { const numErrs = numericFieldErrors(); if (numErrs.length) { fail(numErrs.join(' ')); return null; } }
    if (pickerErrorKeys(['form:type', ...(effectiveSessions.length > 0 ? ['form:session'] : [])])) { fail('A search field has typed text that is not selected from the list. Select it from the list, or clear it, before saving.'); return null; }
    if (!editingId && !fBranchId) { fail(NO_BRANCH_MESSAGE); return null; }
    if (!fDate) { fail('Choose the document date.'); return null; }
    if (fDate > today()) { fail('The document date cannot be in the future.'); return null; }
    const amount = parseNum(fAmount);
    const weight = parseNum(fGoldWeight);
    const rate = parseNum(fGoldRate);
    if (amount !== null && Number.isNaN(amount)) { fail('The amount is not a number.'); return null; }
    if (weight !== null && Number.isNaN(weight)) { fail('The gold weight is not a number.'); return null; }
    if (rate !== null && Number.isNaN(rate)) { fail('The gold rate is not a number.'); return null; }
    if (amount !== null && amount < 0) { fail('The amount cannot be negative.'); return null; }
    if (weight !== null && weight < 0) { fail('The gold weight cannot be negative.'); return null; }
    if (rate !== null && rate < 0) { fail('The gold rate cannot be negative.'); return null; }
    if (kind === 'cash') {
      if ((amount ?? 0) === 0 && (weight ?? 0) === 0) {
        fail('Enter the amount paid out (and the gold weight too, if gold also left the counter) — an expense of zero records nothing.');
        return null;
      }
      const body: Record<string, unknown> = {
        docDate: fDate,
        expenseTypeId: fTypeId || undefined,
        description: fDescription.trim() || undefined,
        amount: String(amount ?? 0),
        goldWeight: String(weight ?? 0),
        counterSessionId: fSessionId || undefined,
      };
      if (!editingId) body.branchId = fBranchId;
      return body;
    }
    if ((weight ?? 0) === 0) { fail('Enter the gold weight paid out — a gold expense is measured in gold.'); return null; }
    const body: Record<string, unknown> = {
      docDate: fDate,
      expenseTypeId: fTypeId || undefined,
      description: fDescription.trim() || undefined,
      goldWeight: String(weight ?? 0),
      goldRate: rate === null ? undefined : String(rate),
      counterSessionId: fSessionId || undefined,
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
        await api(`${endpoint}/${editingId}`, { method: 'PATCH', body: JSON.stringify(body) });
        notify('Draft updated.');
      } else {
        await api(endpoint, { method: 'POST', body: JSON.stringify(body) });
        notify('Draft created. It has no document number yet — numbers are assigned when it is posted.');
      }
      resetForm(); setTab('existing');
      await reload();
    } catch (err: any) { fail(err.message); } finally { setBusy(false); }
  }

  async function doPost() {
    if (!postConfirm) return;
    setBusy(true); fail(''); setNotice('');
    try {
      const r = await api<any>(`${endpoint}/${postConfirm.id}/post`, { method: 'POST', body: '{}' });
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
      const r = await api<any>(`${endpoint}/${returnFor.id}/return`, {
        method: 'POST',
        body: JSON.stringify({
          docDate: returnDate,
          counterSessionId: returnSessionId || undefined,
          narration: returnNarration.trim() || undefined,
        }),
      });
      const companyNo = r.companyDocNo ?? r.company_doc_no ?? '';
      const serialNo = r.branchSerialNo ?? r.branch_serial_no ?? '';
      setReturnFor(null); setReturnConfirm(false); setDetailsId(null);
      notify(`Return posted — Company document no. ${companyNo} · Branch serial ${serialNo}. The expense is refunded in full.`);
      await reload();
    } catch (err: any) { fail(err.message); setReturnConfirm(false); }
    finally { setBusy(false); }
  }

  async function doDelete(id: string) {
    if (deleteReason.trim().length < 1) { fail('A delete reason is required.'); return; }
    setBusy(true); fail('');
    try {
      await api(`${endpoint}/${id}`, { method: 'DELETE', body: JSON.stringify({ reason: deleteReason.trim() }) });
      setDeletingId(null); setDeleteReason(''); setDetailsId(null);
      notify('Draft deleted (it can be restored from the deleted view).');
      if (editingId === id) { resetForm(); }
      await reload();
    } catch (err: any) { fail(err.message); } finally { setBusy(false); }
  }

  async function restore(id: string) {
    setBusy(true); fail(''); setNotice('');
    try {
      await api(`${endpoint}/${id}/restore`, { method: 'POST', body: '{}' });
      setDetailsId(null);
      notify('Document restored.');
      await reload();
    } catch (err: any) { fail(err.message); } finally { setBusy(false); }
  }

  async function addType(e: React.FormEvent) {
    e.preventDefault();
    if (!newTypeName.trim()) { fail('Enter the new expense type name.'); return; }
    setBusy(true); fail(''); setNotice('');
    try {
      await api('/expense-types', { method: 'POST', body: JSON.stringify({ name: newTypeName.trim() }) });
      setNewTypeName('');
      notify('Expense type added.');
      await loadTypes();
    } catch (err: any) { fail(err.message); } finally { setBusy(false); }
  }

  async function renameType(id: string) {
    if (!renameTypeText.trim()) { fail('Enter the expense type name.'); return; }
    setBusy(true); fail(''); setNotice('');
    try {
      await api(`/expense-types/${id}`, { method: 'PATCH', body: JSON.stringify({ name: renameTypeText.trim() }) });
      setRenamingType(null);
      notify('Expense type renamed.');
      await loadTypes();
    } catch (err: any) { fail(err.message); } finally { setBusy(false); }
  }

  async function deleteType(id: string) {
    if (!typeReason.trim()) { fail('Enter a reason for deleting this expense type.'); return; }
    setBusy(true); fail(''); setNotice('');
    try {
      await api(`/expense-types/${id}`, { method: 'DELETE', body: JSON.stringify({ reason: typeReason.trim() }) });
      setDeletingType(null); setTypeReason(''); setDetailsTypeId(null);
      notify('Expense type deleted.');
      await loadTypes();
      if (showDeletedTypes) await loadDeletedTypes();
    } catch (err: any) { fail(err.message); } finally { setBusy(false); }
  }

  async function restoreType(id: string) {
    setBusy(true); fail(''); setNotice('');
    try {
      await api(`/expense-types/${id}/restore`, { method: 'POST', body: '{}' });
      setDetailsTypeId(null);
      notify('Expense type restored.');
      await loadTypes();
      await loadDeletedTypes();
    } catch (err: any) { fail(err.message); } finally { setBusy(false); }
  }

  const docFigure = (d: DocRow): string =>
    kind === 'cash'
      ? `Rs ${fmtRs(d.amount)}${Number(d.gold_weight) !== 0 ? ` · ${fmtGold(d.gold_weight)} g` : ''}`
      : `${fmtGold(d.gold_weight)} g @ Rs ${fmtRs(d.gold_rate ?? '0')} = Rs ${fmtRs(d.amount_equivalent ?? '0')}`;

  const returnSessions = returnFor ? openSessionsFor(returnFor.branch_id) : [];

  // Each record's action set (Details excluded), rendered identically
  // in the table row and in the Details pop-up footer. Edit and Return
  // (data-entry panel) close the pop-up; Post/Delete/Restore stack
  // their Rule 14 confirmation on top of it.
  function docActions(d: DocRow) {
    return (
      <>
        {!showDeleted && <PrintButton docType={kind === 'gold' ? 'gold_expense' : 'expense'} id={d.id} />}
        {!showDeleted && d.status === 'draft' && !d.is_return && (
          <>
            <ActionButton action="edit" onClick={() => openEdit(d)}>
              
              Edit
            </ActionButton>
            <ActionButton action="post" disabled={busy} onClick={() => { setPostConfirm(d); setReturnFor(null); }}>
              
              Post
            </ActionButton>
            <ActionButton action="delete" pageKey="expenses" onClick={() => { setDeletingId(d.id); setDeleteReason(''); }}>
              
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
          <ActionButton action="restore" disabled={busy} onClick={() => setRestoreConfirm(d)}>
            
            Restore
          </ActionButton>
        )}
      </>
    );
  }

  function typeActions(t: ExpenseType) {
    return (
      <>
        {!showDeletedTypes && (
          <>
            <ActionButton action="rename" onClick={() => { setDetailsTypeId(null); setRenamingType(t.id); setRenameTypeText(t.name); }}>
              
              Rename
            </ActionButton>
            <ActionButton action="delete" pageKey="expenses" onClick={() => { setDeletingType(t.id); setTypeReason(''); }}>
              
              Delete
            </ActionButton>
          </>
        )}
        {showDeletedTypes && (
          <ActionButton action="restore" disabled={busy} onClick={() => setRestoreTypeConfirm(t)}>
            
            Restore
          </ActionButton>
        )}
      </>
    );
  }

  const detailsDoc = detailsId ? (shownDocs ?? []).find((d) => d.id === detailsId) ?? null : null;
  const detailsType = detailsTypeId ? shownTypes.find((t) => t.id === detailsTypeId) ?? null : null;

  // ---------- keyboard scheme (REQ-139, shared hook + strip) ----------
  const formRef = useRef<HTMLFormElement>(null);
  const dateRef = useRef<HTMLInputElement>(null);
  const typeRef = useRef<HTMLInputElement>(null);
  const sessionRef = useRef<HTMLInputElement>(null);
  const amountRef = useRef<HTMLInputElement>(null);
  const goldWeightRef = useRef<HTMLInputElement>(null);
  const goldRateRef = useRef<HTMLInputElement>(null);
  const descRef = useRef<HTMLInputElement>(null);

  function enterTo(next: React.RefObject<HTMLElement | null>) {
    return (e: React.KeyboardEvent) => {
      if (e.key === 'Enter') { e.preventDefault(); next.current?.focus(); }
    };
  }

  // Gold Cast shortcut scheme: F2 Save Record, F4 Expense type (first
  // selector field — expenses have no party), F8 Date (first entry field),
  // F9 Paid Amount / Paid Gold (the settlement field of the active kind),
  // Enter Next field (field chains). No Esc: there is no line entry.
  usePageShortcuts({
    // while the discard pop-up is open, keys must not act on the form behind it
    onSave: tab === 'create' && !discardConfirm ? () => formRef.current?.requestSubmit() : undefined,
    saveEnabled: !busy && !discardConfirm,
    onF4: tab === 'create' && !discardConfirm ? () => { typeRef.current?.focus(); typeRef.current?.select(); } : undefined,
    onF8: tab === 'create' && !discardConfirm ? () => { dateRef.current?.focus(); } : undefined,
    onF9: tab === 'create' && !discardConfirm ? () => {
      const el = kind === 'cash' ? amountRef.current : goldWeightRef.current;
      el?.focus(); el?.select();
    } : undefined,
  });
  // Existing-tab keys (owner scheme): F2 New, F8 Search, Esc Clear search.
  // Inactive while the inline Return panel is open; modal pop-ups stand aside in the helper.
  useExistingShortcuts({
    active: tab === 'existing' && !returnFor && !renamingType,
    onNew: () => setTab('create'),
  });

  return (
    <div>
      {error && <p className="gv-error">{error}</p>}
      {notice && <p data-gv-success style={{ color: 'var(--gv-accent)' }}>{notice}</p>}

      {/* ---------- kind toggle + filters ---------- */}
      <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap', marginBottom: '1rem' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem' }}>
          {(Object.keys(KIND_LABEL) as Kind[]).map((k) => (
            <button
              key={k}
              type="button"
              className={kind === k ? 'gv-btn' : 'gv-btn-secondary'}
              style={{ width: 'auto' }}
              onClick={() => switchKind(k)}
            >
              {KIND_LABEL[k]}
            </button>
          ))}
        </div>
      </div>

      <RecordTabs
        createLabel="Create New Expense"
        existingLabel={`Existing Expenses${docs ? ` (${docs.length})` : ''}`}
        active={tab}
        onChange={setTab}
      />
      {tab === 'create' && (
        <ShortcutStrip bold separator=" || " keys={[
          { kbd: 'F2', label: 'Save Record' },
          { kbd: 'F4', label: 'Expense type' },
          { kbd: 'F8', label: 'Date' },
          { kbd: 'F9', label: kind === 'cash' ? 'Paid Amount' : 'Paid Gold' },
          { kbd: 'Enter', label: 'Next field' },
        ]} />
      )}
      {tab === 'existing' && <EmployeeGuide mode="existing" />}

      {/* ---------- Create tab: create / edit panel (kept mounted so the
          in-progress form survives tab switches) ---------- */}
      <div style={{ display: tab === 'create' ? undefined : 'none' }}>
        <form noValidate ref={formRef} onSubmit={saveDraft} className="gv-card" style={{ padding: '1.25rem', marginBottom: '1.25rem' }}>
          <h3 className="gv-visually-hidden">{editingId ? `Edit draft — ${KIND_LABEL[kind]}` : `New ${KIND_LABEL[kind]}`}</h3>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(16rem, 100%), 1fr))', gap: '0 1rem' }}>
            <div className="gv-field">
              <label>Date</label>
              <input ref={dateRef} type="date" required value={fDate} onChange={(e) => setFDate(e.target.value)}
                onKeyDown={enterTo(typeRef)} />
            </div>
            <div className="gv-field">
              <label>Expense type</label>
              <div ref={(el) => { typeRef.current = el?.querySelector('input') ?? null; }} onKeyDown={enterTo(effectiveSessions.length > 0 ? sessionRef : kind === 'cash' ? amountRef : goldWeightRef)}>
                <SearchSelect
                  ariaLabel="Expense type"
                  placeholder="No type (uncategorised)"
                  emptyText="No expense type found"
                  value={fTypeId}
                  options={types.map((t) => ({ id: t.id, label: t.name, searchText: t.name }))}
                  onChange={(id) => setFTypeId(id)}
                  onInvalidChange={markPickerInvalid('form:type')}
                />
              </div>
            </div>
            <div className="gv-field">
              <label>Paid from — counter session</label>
              {effectiveSessions.length > 0 ? (
                <div ref={(el) => { sessionRef.current = el?.querySelector('input') ?? null; }} onKeyDown={enterTo(kind === 'cash' ? amountRef : goldWeightRef)}>
                  <SearchSelect
                    ariaLabel="Counter session"
                    placeholder="No counter movement"
                    emptyText="No counter found"
                    value={fSessionId}
                    options={effectiveSessions.map((c) => ({ id: c.open_session_id!, label: `${c.name} — open since ${c.opened_at ? fmtDate(c.opened_at) : ''}`, searchText: c.name }))}
                    onChange={(id) => setFSessionId(id)}
                    onInvalidChange={markPickerInvalid('form:session')}
                  />
                </div>
              ) : (
                <>
                  <select value="" disabled style={selectStyle}><option value="">No open session</option></select>
                  <span className="gv-muted" style={{ fontSize: '0.85rem' }}>
                    <NoCounterSessionText counters={counters} branchId={effectiveBranchId} onOpened={async (sid) => { await reload(); setFSessionId(sid); }} />
                  </span>
                </>
              )}
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(16rem, 100%), 1fr))', gap: '0 1rem' }}>
            {kind === 'cash' && (
              <>
                <div className="gv-field gv-gc-paid-row">
                  <label>Paid Amount (Rs)</label>
                  <NumericInput kind="amount" label="Paid Amount (Rs)" aria-label="Paid Amount (Rs)" ref={amountRef} data-hotkey="received" value={fAmount} onChange={(e) => setFAmount(e.target.value)} placeholder="0"
                    onKeyDown={enterTo(goldWeightRef)} />
                </div>
                <div className="gv-field gv-gc-paid-row">
                  <label>Paid Gold (g)</label>
                  <NumericInput kind="gold" label="Paid Gold (g)" aria-label="Paid Gold (g)" ref={goldWeightRef} value={fGoldWeight} onChange={(e) => setFGoldWeight(e.target.value)} placeholder="0.000"
                    onKeyDown={enterTo(descRef)} />
                </div>
              </>
            )}
            {kind === 'gold' && (
              <>
                <div className="gv-field gv-gc-paid-row">
                  <label>Paid Gold (g)</label>
                  <NumericInput kind="gold" label="Paid Gold (g)" aria-label="Paid Gold (g)" ref={goldWeightRef} value={fGoldWeight} onChange={(e) => setFGoldWeight(e.target.value)} placeholder="0.000"
                    onKeyDown={enterTo(goldRateRef)} />
                </div>
                <div className="gv-field">
                  <label>Gold rate (Rs per gram)</label>
                  <NumericInput kind="rate" label="Gold rate (Rs per gram)" ref={goldRateRef} value={fGoldRate} onChange={(e) => { setFGoldRate(e.target.value); goldRatePrefill.markEdited(); }} placeholder="0"
                    onKeyDown={enterTo(descRef)} />
                  {equivalentPreview !== null && (
                    <span className="gv-muted" style={{ fontSize: '0.85rem' }}>
                      Amount equivalent: <strong style={{ color: 'var(--gv-ink)' }}>Rs {fmtRs(equivalentPreview)}</strong>.
                    </span>
                  )}
                </div>
              </>
            )}
            <div className="gv-field">
              <label>Description / narration</label>
              <input ref={descRef} value={fDescription} onChange={(e) => setFDescription(e.target.value)} placeholder="What was this expense for?" />
            </div>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginTop: '0.5rem' }}>
            <button className="gv-btn" type="submit" disabled={busy} style={{ width: 'auto' }}>
              {busy ? <><VaultWheel size="sm" /> Saving…</> : editingId ? 'Save changes' : 'Create draft'}
            </button>
            <button type="button" className="gv-btn-secondary" onClick={() => { if (formDirty()) setDiscardConfirm(true); else { resetForm(); setTab('existing'); } }}>Cancel</button>
          </div>
        </form>
      </div>

      {/* ---------- Existing tab: filters, document list, deleted view,
          post/return/view panels and the expense-types manager ---------- */}
      <div style={{ display: tab === 'existing' ? undefined : 'none' }}>
        {(() => {
          const rows = docs ?? [];
          const t = new Date().toLocaleDateString('en-CA'); const m = t.slice(0, 7);
          const live = rows.filter((r) => r.status !== 'draft');
          const isToday = (r: any) => String(r.doc_date).slice(0, 10) === t;
          const sum = (list: any[], f: (r: any) => number) => list.reduce((a, r) => a + (Number(f(r)) || 0), 0);
          return <SummaryStrip loading={docs === null} items={[
            { label: 'Today expenses', value: live.filter(isToday).length },
            { label: 'Today gold', value: `${fmtGold(sum(live.filter(isToday), (r) => r.gold_weight))} g` },
            { label: 'Today amount', value: `Rs ${fmtRs(sum(live.filter(isToday), (r) => Number(r.amount) + Number(r.amount_equivalent ?? 0)))}` },
            { label: 'Drafts pending', value: rows.filter((r) => r.status === 'draft').length, tone: 'edit', onClick: () => setStatusFilter('draft') },
            { label: 'This month', value: live.filter((r) => String(r.doc_date).slice(0, 7) === m).length },
            ...(showDeleted && deletedDocs?.length ? [{ label: 'Deleted', value: deletedDocs.length, tone: 'delete' as const }] : []),
          ]} />;
        })()}
        <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap', marginBottom: '1rem' }}>
          <h3 className="gv-visually-hidden">{showDeleted ? `Deleted ${KIND_LABEL[kind]} documents` : `Existing ${KIND_LABEL[kind]} documents`}</h3>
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
            onToggle={() => { setShowDeleted((value) => !value); setDetailsId(null); setDeletingId(null); setPostConfirm(null); setReturnFor(null); setReturnConfirm(false); setRestoreConfirm(null); }}
          />
        </div>

        {shownDocs === null && <ListLoading />}
        {shownDocs !== null && shownDocs.length === 0 && (
          <ListEmpty>{showDeleted ? `No deleted ${KIND_LABEL[kind]} documents.` : `No ${KIND_LABEL[kind]} documents match this filter yet.`}</ListEmpty>
        )}
        {shownDocs !== null && shownDocs.length > 0 && (
          <>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem 0.75rem', alignItems: 'center' }}>
              <div style={{ flex: '1 1 16rem', minWidth: 0 }}>
                <RecordPagerBar pager={docsPager} noun="documents" />
              </div>
              <ListExportButtons
                title={showDeleted ? `Deleted ${KIND_LABEL[kind]} documents` : `Existing ${KIND_LABEL[kind]} documents`}
                pageKey="expenses"
                rows={docsPager.filteredRows}
                criteria={[
                  `Kind: ${KIND_LABEL[kind]}`,
                  docsPager.query.trim() && `Search: "${docsPager.query.trim()}"`,
                  !showDeleted && statusFilter && `Status: ${statusFilter === 'draft' ? 'Draft' : 'Posted'}`,
                  showDeleted && 'Deleted records',
                ].filter(Boolean).join(' · ') || undefined}
                columns={[
                  { header: 'Document', value: (d) => d.company_doc_no ?? 'Draft', width: 18 },
                  { header: 'Branch Serial', value: (d) => d.branch_serial_no, width: 16 },
                  { header: 'Date', value: (d) => d.doc_date, kind: 'date', width: 13 },
                  { header: 'Category', value: (d) => d.expense_type_name, width: 24 },
                  { header: 'Description', value: (d) => d.description, width: 30 },
                  { header: 'Status', value: (d) => showDeleted ? 'Deleted' : d.is_return ? 'Return' : d.status === 'posted' ? 'Posted' : 'Draft', width: 13 },
                  ...(kind === 'cash'
                ? [
                    { header: 'Amount (Rs)', value: (d: DocRow) => d.amount, kind: 'money' as const, total: true, width: 16 },
                    { header: 'Gold (g)', value: (d: DocRow) => d.gold_weight, kind: 'gold' as const, total: true, width: 15 },
                  ]
                : [
                    { header: 'Gold (g)', value: (d: DocRow) => d.gold_weight, kind: 'gold' as const, total: true, width: 15 },
                    { header: 'Gold rate (Rs/g)', value: (d: DocRow) => d.gold_rate, kind: 'money' as const, width: 17 },
                    { header: 'Equivalent (Rs)', value: (d: DocRow) => d.amount_equivalent, kind: 'money' as const, total: true, width: 17 },
                  ]),
                  { header: 'Paid from', value: (d) => sessionLabel(d.counter_session_id), width: 26 },
                ]}
              />
            </div>
            <div className="gv-table-wrap">
              <table className="gv-table" style={{ width: '100%' }}>
                <thead>
                  <tr><th>Document</th><th>Category</th><th>Status</th><th className="gv-num">{kind === 'cash' ? 'Amount' : 'Gold / Equivalent'}</th><th>Paid from</th><th>Action</th></tr>
                </thead>
                <tbody>
                  {docsPager.pageRows.map((d) => (
                    <Fragment key={d.id}>
                      <tr>
                        <td>
                          <strong>{d.company_doc_no ?? 'Draft'}</strong>
                          <br />
                          <span className="gv-muted">{[d.branch_serial_no, fmtDate(d.doc_date)].filter(Boolean).join(' · ')}</span>
                          {d.is_return && <><br /><span className="gv-muted">Return ({RETURN_LABEL[kind]})</span></>}
                          
                        </td>
                        <td><strong>{d.expense_type_name ?? '—'}</strong>{d.description ? <><br /><span className="gv-muted">{d.description}</span></> : null}</td>
                        <td>
                          {showDeleted
                            ? <DeletedBadge />
                            : d.is_return
                              ? <ToneBadge tone="muted">Return</ToneBadge>
                              : d.status === 'posted'
                                ? <ToneBadge tone="ok">Posted</ToneBadge>
                                : <ToneBadge tone="muted">Draft</ToneBadge>}
                        </td>
                        <td className="gv-num">{docFigure(d)}</td>
                        <td>{sessionLabel(d.counter_session_id)}</td>
                        <td>
                          {deletingId === d.id ? (
                            <InlineDeleteConfirm
                              impact={`Delete this draft — ${docFigure(d)}. Nothing has posted, so no balances change.`}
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

      {/* ---------- return panel (data entry — stays inline; its final
          confirm step is the pop-up at the end of the page) ---------- */}
      {returnFor && (
        <div style={{ border: '1px solid var(--gv-accent)', borderRadius: 'var(--gv-radius)', padding: '1rem', marginTop: '1rem' }}>
          <h4 style={{ marginTop: 0 }}>Create the Return for {returnFor.company_doc_no ?? 'this document'}?</h4>
          <p style={{ margin: '0.25rem 0' }}>
            The Return ({RETURN_LABEL[kind]}) <strong>fully refunds</strong> this expense — value
            ({docFigure(returnFor)}) back into the counter session chosen below. The original stays posted.
          </p>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(16rem, 100%), 1fr))', gap: '0 1rem', marginTop: '0.5rem' }}>
            <div className="gv-field">
              <label>Return date</label>
              <input type="date" required value={returnDate} onChange={(e) => setReturnDate(e.target.value)} />
            </div>
            <div className="gv-field">
              <label>Refund into — counter session</label>
              {returnSessions.length > 0 ? (
                <div onKeyDown={pickerEnterNext}>
                  <SearchSelect
                    ariaLabel="Counter session"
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
            <button className="gv-btn" style={{ width: 'auto' }} disabled={busy} onClick={() => { if (!returnDate) { fail('Choose the return date.'); return; } setReturnConfirm(true); }}>Confirm — post the Return</button>
            <button className="gv-btn-secondary" disabled={busy} onClick={() => setReturnFor(null)}>Cancel</button>
          </div>
        </div>
      )}
      {/* ---------- expense types manager ---------- */}
      <div className="gv-card" style={{ padding: '1.25rem', marginTop: '1.25rem' }}>
        <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap', marginBottom: '1rem' }}>
          <h3 style={{ margin: 0 }}>Expense types</h3>
          <span style={{ flex: 1 }} />
          <ShowDeletedToggle
            showDeleted={showDeletedTypes}
            noun="types"
            onToggle={() => { setShowDeletedTypes((value) => !value); setDetailsTypeId(null); setDeletingType(null); setRenamingType(null); setRestoreTypeConfirm(null); }}
          />
        </div>
        {shownTypes.length === 0 && <ListEmpty>{showDeletedTypes ? 'No deleted expense types.' : 'No expense types yet.'}</ListEmpty>}
        {shownTypes.length > 0 && (
          <>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem 0.75rem', alignItems: 'center' }}>
              <div style={{ flex: '1 1 16rem', minWidth: 0 }}>
                <RecordPagerBar pager={typesPager} noun="types" />
              </div>
              <ListExportButtons
                title={showDeletedTypes ? 'Deleted expense types' : 'Existing expense types'}
                pageKey="expenses"
                rows={typesPager.filteredRows}
                criteria={[
                  typesPager.query.trim() && `Search: "${typesPager.query.trim()}"`,
                  showDeletedTypes && 'Deleted records',
                ].filter(Boolean).join(' · ') || undefined}
                columns={[
                  { header: 'Type', value: (t) => t.name, width: 34 },
                  { header: 'Status', value: () => showDeletedTypes ? 'Deleted' : 'Active', width: 13 },
                ]}
              />
            </div>
            <div className="gv-table-wrap gv-actions-single-row">
              <table className="gv-table" style={{ width: '100%', marginBottom: '0.75rem' }}>
                <thead>
                  <tr><th>Type</th><th>Status</th><th>Action</th></tr>
                </thead>
                <tbody>
                  {typesPager.pageRows.map((t) => (
                    <Fragment key={t.id}>
                      <tr>
                        <td>
                          {renamingType === t.id
                            ? <input autoFocus value={renameTypeText} onChange={(e) => setRenameTypeText(e.target.value)} style={{ padding: '0.4rem', border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)' }} />
                            : <strong>{t.name}</strong>}
                        </td>
                        <td>{showDeletedTypes ? <DeletedBadge /> : <ToneBadge tone="ok">Active</ToneBadge>}</td>
                        <td>
                          {deletingType === t.id ? (
                            <InlineDeleteConfirm
                              impact={`Delete expense type "${t.name}".`}
                              reason={typeReason}
                              onReasonChange={setTypeReason}
                              onConfirm={() => void deleteType(t.id)}
                              onCancel={() => setDeletingType(null)}
                              busy={busy}
                              reasonLabel="Delete reason"
                            />
                          ) : renamingType === t.id ? (
                            <ActionStack>
                              <ActionButton action="confirm" disabled={busy} onClick={() => {
                                if (!renameTypeText.trim()) { fail('Enter the expense type name.'); return; }
                                setPendingRenameType({ id: t.id, from: t.name, to: renameTypeText.trim() });
                              }}>
                                
                                Save
                              </ActionButton>
                              <ActionButton action="cancel" onClick={() => setRenamingType(null)}>
                                
                                Cancel
                              </ActionButton>
                            </ActionStack>
                          ) : (
                            <ActionStack>
                              <ActionButton action="details" onClick={() => setDetailsTypeId(t.id)}>
                                
                                Details
                              </ActionButton>
                              {typeActions(t)}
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
        <form noValidate onSubmit={addType} onKeyDown={formEnterChain} data-enter-chain style={{ display: 'flex', gap: '0.5rem', alignItems: 'end', flexWrap: 'wrap' }}>
          <div className="gv-field" style={{ flex: '1 1 14rem', marginBottom: 0 }}>
            <label>New type name</label>
            <input value={newTypeName} onChange={(e) => setNewTypeName(e.target.value)} placeholder="e.g. Rent" />
          </div>
          <button className="gv-btn" type="submit" disabled={busy} style={{ width: 'auto' }}>{busy ? <><VaultWheel size="sm" /> Adding…</> : 'Add type'}</button>
        </form>
      </div>
      </div>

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
              <span><span className="gv-muted">Category: </span>{detailsDoc.expense_type_name ?? '—'}</span>
              <span><span className="gv-muted">Branch: </span>{branchName(detailsDoc.branch_id)}</span>
              <span><span className="gv-muted">Date: </span>{fmtDate(detailsDoc.doc_date)}</span>
              {detailsDoc.delete_reason && <span><span className="gv-muted">Delete reason: </span>{detailsDoc.delete_reason}</span>}
            </div>
          ) : view && view.id === detailsDoc.id ? (
            <>
              <p className="gv-muted" style={{ margin: '0.35rem 0' }}>
                Branch: <strong style={{ color: 'var(--gv-ink)' }}>{branchName(view.branch_id)}</strong> ·{' '}
                Type: <strong style={{ color: 'var(--gv-ink)' }}>{view.expense_type_name ?? '—'}</strong> ·{' '}
                {view.status === 'posted'
                  ? <>Company document no. {view.company_doc_no ?? '—'} · Branch serial {view.branch_serial_no ?? '—'}</>
                  : 'Draft — numbers are assigned on posting.'}
                {view.is_return && <> · Return of the original document</>}
              </p>
              <div className="gv-table-wrap">
                <table className="gv-table">
                  <thead><tr><th>Item</th><th className="gv-num">Value</th></tr></thead>
                  <tbody>
                    {kind === 'cash' ? (
                      <>
                        <tr><td>Cash paid out</td><td className="gv-num">Rs {fmtRs(view.amount)}</td></tr>
                        <tr><td>Gold paid out</td><td className="gv-num">{fmtGold(view.gold_weight)} g</td></tr>
                      </>
                    ) : (
                      <>
                        <tr><td>Gold paid out</td><td className="gv-num">{fmtGold(view.gold_weight)} g</td></tr>
                        <tr><td>Gold rate</td><td className="gv-num">Rs {fmtRs(view.gold_rate ?? '0')} / g</td></tr>
                        <tr><td>Amount equivalent</td><td className="gv-num">Rs {fmtRs(view.amount_equivalent ?? '0')}</td></tr>
                      </>
                    )}
                    <tr><td>Counter</td><td>{sessionLabel(view.counter_session_id)}</td></tr>
                  </tbody>
                </table>
              </div>
              {view.description && <p style={{ margin: '0.5rem 0 0' }}>Description: {view.description}</p>}
            </>
          ) : (
            <WaitState size="md" />
          )}
        </DetailsDialog>
      )}
      {detailsType && (
        <DetailsDialog
          title={detailsType.name}
          badge={showDeletedTypes ? <DeletedBadge /> : <ToneBadge tone="ok">Active</ToneBadge>}
          onClose={() => setDetailsTypeId(null)}
          actions={typeActions(detailsType)}
        >
          <div style={{ display: 'flex', gap: '0.5rem 1.25rem', flexWrap: 'wrap' }}>
            <span><span className="gv-muted">Type: </span>{detailsType.name}</span>
            {detailsType.delete_reason && <span><span className="gv-muted">Delete reason: </span>{detailsType.delete_reason}</span>}
          </div>
        </DetailsDialog>
      )}

      {/* ---------- confirmation pop-ups (owner rule 14) ---------- */}
      {postConfirm && (
        <ConfirmDialog title={`Post this ${KIND_LABEL[kind]}?`} onCancel={() => setPostConfirm(null)}>
          <p style={{ margin: '0.25rem 0' }}>
            Date: <strong>{fmtDate(postConfirm.doc_date)}</strong> · Type: <strong>{postConfirm.expense_type_name ?? '—'}</strong> ·{' '}
            Value: <strong>{docFigure(postConfirm)}</strong> · Paid from: <strong>{sessionLabel(postConfirm.counter_session_id)}</strong>
          </p>
          <p className="gv-muted" style={{ margin: '0.25rem 0' }}>
            Posting cannot be undone — a mistake is corrected with the paired Return ({RETURN_LABEL[kind]}).
          </p>
          <div className="gv-dialog-actions" style={{ marginTop: '0.75rem' }}>
            <button className="gv-btn-secondary" disabled={busy} onClick={() => setPostConfirm(null)}>Cancel</button>
            {/* data-hotkey keeps the shell's F2 = click Confirm post behaviour */}
            <button data-hotkey="post" className="gv-btn" style={{ width: 'auto' }} disabled={busy} onClick={doPost}>{busy ? <><VaultWheel size="sm" /> Posting…</> : 'Confirm post'}</button>
          </div>
        </ConfirmDialog>
      )}

      {returnFor && returnConfirm && (
        <ConfirmAction
          title={`Post the Return for ${returnFor.company_doc_no ?? 'this document'}?`}
          impact={<>
            Return ({RETURN_LABEL[kind]}) refunds <strong>{docFigure(returnFor)}</strong> · Return date: <strong>{fmtDate(returnDate)}</strong> ·{' '}
            Refund into: <strong>{sessionLabel(returnSessionId || null)}</strong>
            {returnNarration.trim() && <> · Narration: <strong>{returnNarration.trim()}</strong></>}
          </>}
          confirmLabel="Confirm — post the Return"
          busyLabel="Posting return…"
          busy={busy}
          onConfirm={() => void doReturn()}
          onCancel={() => setReturnConfirm(false)}
        />
      )}

      {restoreConfirm && (
        <ConfirmAction
          title="Restore this document?"
          impact={<>
            {KIND_LABEL[kind]} · Date: <strong>{fmtDate(restoreConfirm.doc_date)}</strong> · Type: <strong>{restoreConfirm.expense_type_name ?? '—'}</strong> ·{' '}
            Value: <strong>{docFigure(restoreConfirm)}</strong>
            {restoreConfirm.delete_reason && <> · Delete reason: <strong>{restoreConfirm.delete_reason}</strong></>}
          </>}
          confirmLabel="Restore"
          busyLabel="Restoring…"
          busy={busy}
          onConfirm={() => void (async () => { await restore(restoreConfirm.id); setRestoreConfirm(null); })()}
          onCancel={() => setRestoreConfirm(null)}
        />
      )}

      {pendingRenameType && (
        <ConfirmAction
          title="Save expense type name?"
          impact={`${pendingRenameType.from} becomes “${pendingRenameType.to}”.`}
          confirmLabel="Save"
          busyLabel="Saving…"
          busy={busy}
          onConfirm={() => { const id = pendingRenameType.id; setPendingRenameType(null); void renameType(id); }}
          onCancel={() => setPendingRenameType(null)}
        />
      )}

      {restoreTypeConfirm && (
        <ConfirmAction
          title="Restore expense type?"
          impact={<>Expense type: <strong>{restoreTypeConfirm.name}</strong>{restoreTypeConfirm.delete_reason && <> · Delete reason: <strong>{restoreTypeConfirm.delete_reason}</strong></>}</>}
          confirmLabel="Restore"
          busyLabel="Restoring…"
          busy={busy}
          onConfirm={() => void (async () => { await restoreType(restoreTypeConfirm.id); setRestoreTypeConfirm(null); })()}
          onCancel={() => setRestoreTypeConfirm(null)}
        />
      )}

      {discardConfirm && (
        <ConfirmAction
          title={editingId ? 'Discard changes?' : 'Discard this draft?'}
          impact={<>
            {KIND_LABEL[kind]} · Date: <strong>{fmtDate(fDate)}</strong> ·{' '}
            {kind === 'cash'
              ? <>Amount: <strong>Rs {fmtRs(parseNum(fAmount) ?? 0)}</strong>{(parseNum(fGoldWeight) ?? 0) !== 0 && <> · Gold: <strong>{fmtGold(parseNum(fGoldWeight) ?? 0)} g</strong></>}</>
              : <>Gold: <strong>{fmtGold(parseNum(fGoldWeight) ?? 0)} g</strong>{fGoldRate.trim() && <> @ Rs {fmtRs(parseNum(fGoldRate) ?? 0)}</>}</>}
            {fDescription.trim() && <> · Description: <strong>{fDescription.trim()}</strong></>}
          </>}
          confirmLabel="Discard"
          busy={busy}
          onConfirm={() => { setDiscardConfirm(false); resetForm(); setTab('existing'); }}
          onCancel={() => setDiscardConfirm(false)}
        />
      )}
    </div>
  );
}
