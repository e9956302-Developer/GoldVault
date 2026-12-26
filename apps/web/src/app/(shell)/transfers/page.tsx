'use client';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { CounterSessionField, NoCounterSessionText } from '@/components/no-counter-session';
import { NO_BRANCH_MESSAGE, preferredBranchId, type MeBranchInfo } from '@/lib/assigned-branch';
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

// Transfers (spec sections 9.3 + 9.5). Two entities on one page, each
// with its own Create New / Existing tab pair (owner rule, 10 Dec 2026),
// both opening on Create; panels stay mounted (display:none) so an
// in-progress form survives tab switches.
// Inter-Branch Transfer (TR / TRR): draft -> dispatch -> receive. Dispatch
// allocates the dual numbers and takes the stock OUT of the source branch —
// while in transit the goods are in NEITHER branch's sellable stock. At the
// destination, receiving less than was sent is a shortage and needs the
// shortage-approval right (the server enforces; the panel explains). A
// dispatched/received transfer is never edited — correction is the paired
// Return (TRR), which moves back what was actually received (or, if the
// transfer never arrived, undoes the dispatch).
// Counter Transfer (CT): draft -> post; moves cash/gold between two OPEN
// sessions of counters in the SAME branch. There is NO Return for counter
// transfers by design — a mistake is corrected by a new transfer back that
// references the original (corrects_document_id).

interface Branch { id: string; name: string; code: string; is_opened: boolean }
interface ProductOpt { id: string; name: string; sku: string | null }
interface CounterRow { id: string; branch_id: string; name: string; open_session_id: string | null; opened_at: string | null; i_may_open?: boolean }

interface TransferRow {
  id: string;
  from_branch_id: string; to_branch_id: string;
  from_branch_name: string; to_branch_name: string;
  company_doc_no: string | null; branch_serial_no: string | null;
  doc_date: string; status: string; narration: string | null;
  is_return: boolean; original_document_id: string | null;
  line_count: string | number;
  deleted_at?: string | null; delete_reason?: string | null;
}
interface TransferLineRow {
  id: string; product_id: string; product_name: string; product_sku: string | null;
  qty: string; weight: string; received_qty: string | null; received_weight: string | null;
}
interface TransferDetail extends TransferRow {
  lines: TransferLineRow[];
  totals: { qty: string; weight: string; received_qty: string; received_weight: string };
}

interface CTRow {
  id: string; branch_id: string;
  from_session_id: string; to_session_id: string;
  from_counter_name: string; to_counter_name: string;
  company_doc_no: string | null; branch_serial_no: string | null;
  doc_date: string; status: string;
  gold_weight: string; cash_amount: string; narration: string | null;
  corrects_document_id: string | null;
  deleted_at?: string | null; delete_reason?: string | null;
}

interface EditLine {
  key: number; productId: string; qty: string; weight: string;
  /** True when loaded from a saved record (Edit): deleting it needs the
   *  maths puzzle; a line added in this unsaved session needs a plain
   *  confirm (Gold Cast standard, owner 17 Dec 2026). */
  saved?: boolean;
}

interface MathsPuzzle { a: number; b: number; op: '+' | '−' | '×'; answer: number }
function newMathsPuzzle(): MathsPuzzle {
  const ops = ['+', '−', '×'] as const;
  const op = ops[Math.floor(Math.random() * ops.length)];
  if (op === '×') {
    const a = 3 + Math.floor(Math.random() * 10);
    const b = 3 + Math.floor(Math.random() * 7);
    return { a, b, op, answer: a * b };
  }
  const a = 12 + Math.floor(Math.random() * 78);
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
function fmtQty(v: string | number): string {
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

const TR_STATUS: Record<string, string> = { draft: 'Draft', in_transit: 'In transit', received: 'Received' };

let lineKey = 0;
const newLine = (): EditLine => ({ key: ++lineKey, productId: '', qty: '', weight: '' });

export default function TransfersPage() {
  const { markPickerInvalid, pickerError, pickerErrorKeys } = usePickerInvalid();
  const [branches, setBranches] = useState<Branch[]>([]);
  const [products, setProducts] = useState<ProductOpt[]>([]);
  const [counters, setCounters] = useState<CounterRow[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  // ---- inter-branch state ----
  const [docs, setDocs] = useState<TransferRow[] | null>(null);
  const [deletedDocs, setDeletedDocs] = useState<TransferRow[] | null>(null);
  const [statusFilter, setStatusFilter] = useState('');
  const [showDeleted, setShowDeleted] = useState(false);
  const [trTab, setTrTab] = useState<RecordTabKey>('create');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [fFromBranchId, setFFromBranchId] = useState('');
  const [fToBranchId, setFToBranchId] = useState('');
  const [fDate, setFDate] = useState(today());
  const [fNarration, setFNarration] = useState('');
  const [lines, setLines] = useState<EditLine[]>([newLine()]);
  const [view, setView] = useState<TransferDetail | null>(null);
  const [detailsId, setDetailsId] = useState<string | null>(null);
  const [dispatchConfirm, setDispatchConfirm] = useState<TransferRow | null>(null);
  const [receiveFor, setReceiveFor] = useState<TransferDetail | null>(null);
  const [receiveLines, setReceiveLines] = useState<Record<string, { qty: string; weight: string }>>({});
  const [returnFor, setReturnFor] = useState<TransferRow | null>(null);
  const [returnDate, setReturnDate] = useState(today());
  const [returnNarration, setReturnNarration] = useState('');
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteReason, setDeleteReason] = useState('');
  const [restoreConfirm, setRestoreConfirm] = useState<TransferRow | null>(null);

  // ---- counter transfer state ----
  const [ctDocs, setCtDocs] = useState<CTRow[] | null>(null);
  const [ctDeleted, setCtDeleted] = useState<CTRow[] | null>(null);
  const [ctStatusFilter, setCtStatusFilter] = useState('');
  const [ctShowDeleted, setCtShowDeleted] = useState(false);
  const [ctTab, setCtTab] = useState<RecordTabKey>('create');
  const [ctEditingId, setCtEditingId] = useState<string | null>(null);
  const [ctBranchId, setCtBranchId] = useState('');
  const [ctFromSessionId, setCtFromSessionId] = useState('');
  const [ctToSessionId, setCtToSessionId] = useState('');
  const [ctDate, setCtDate] = useState(today());
  const [ctGold, setCtGold] = useState('');
  const [ctCash, setCtCash] = useState('');
  const [ctNarration, setCtNarration] = useState('');
  const [ctCorrectsId, setCtCorrectsId] = useState<string | null>(null);
  const [ctCorrectsNo, setCtCorrectsNo] = useState('');
  const [ctView, setCtView] = useState<CTRow | null>(null);
  const [ctDetailsId, setCtDetailsId] = useState<string | null>(null);
  const [ctPostConfirm, setCtPostConfirm] = useState<CTRow | null>(null);
  const [ctDeletingId, setCtDeletingId] = useState<string | null>(null);
  const [ctDeleteReason, setCtDeleteReason] = useState('');
  const [ctRestoreConfirm, setCtRestoreConfirm] = useState<CTRow | null>(null);

  const fail = useCallback((msg: string) => { setNotice(''); setError(msg); }, []);
  const notify = useCallback((msg: string) => { setError(''); setNotice(msg); }, []);

  const loadDocs = useCallback(async () => {
    try {
      const qs = statusFilter ? `?status=${encodeURIComponent(statusFilter)}` : '';
      setDocs(await api<TransferRow[]>(`/transfers${qs}`));
    } catch (err: any) { fail(err.message); }
  }, [statusFilter, fail]);
  const loadDeleted = useCallback(async () => {
    try { setDeletedDocs(await api<TransferRow[]>('/transfers?deleted=1')); } catch (err: any) { fail(err.message); }
  }, [fail]);
  const loadCt = useCallback(async () => {
    try {
      const qs = ctStatusFilter ? `?status=${encodeURIComponent(ctStatusFilter)}` : '';
      setCtDocs(await api<CTRow[]>(`/counter-transfers${qs}`));
    } catch (err: any) { fail(err.message); }
  }, [ctStatusFilter, fail]);
  const loadCtDeleted = useCallback(async () => {
    try { setCtDeleted(await api<CTRow[]>('/counter-transfers?deleted=1')); } catch (err: any) { fail(err.message); }
  }, [fail]);

  useEffect(() => { loadDocs(); }, [loadDocs]);
  useEffect(() => { if (showDeleted) loadDeleted(); }, [showDeleted, loadDeleted]);
  useEffect(() => { loadCt(); }, [loadCt]);
  useEffect(() => { if (ctShowDeleted) loadCtDeleted(); }, [ctShowDeleted, loadCtDeleted]);

  useEffect(() => {
    (async () => {
      try {
        const profile = await api<{ branches: Branch[] }>('/company/profile');
        setBranches(profile.branches);
        // Source defaults to the resolved/primary ASSIGNED branch, not
        // simply the first company branch; destination to another branch.
        const me = await api<MeBranchInfo>('/auth/me').catch(() => null);
        const preferred = preferredBranchId(me, profile.branches);
        if (preferred) {
          setFFromBranchId((cur) => cur || preferred);
          setCtBranchId((cur) => cur || preferred);
        }
        const destination = profile.branches.find((b) => b.id !== preferred);
        if (destination) setFToBranchId((cur) => cur || destination.id);
      } catch (err: any) { fail(err.message); }
      try { setProducts(await api<ProductOpt[]>('/products?picker=1&limit=200')); } catch (err: any) { (/Missing right/.test(err.message ?? '') ? undefined : fail(err.message)); }
      try { setCounters(await api<CounterRow[]>('/counters?picker=1')); } catch (err: any) { (/Missing right/.test(err.message ?? '') ? undefined : fail(err.message)); }
    })();
  }, [fail]);

  const reload = useCallback(async () => {
    await loadDocs(); await loadCt();
    if (showDeleted) await loadDeleted();
    if (ctShowDeleted) await loadCtDeleted();
    try { setCounters(await api<CounterRow[]>('/counters?picker=1')); } catch { /* keep stale sessions on a refresh hiccup */ }
  }, [loadDocs, loadCt, loadDeleted, loadCtDeleted, showDeleted, ctShowDeleted]);

  // Session picker (Lane D): a plain employee sees only their
  // assigned counter's session (i_may_open); a Manager sees all.
  const openSessionsFor = useCallback((branchId: string) =>
    counters.filter((c) => c.branch_id === branchId && c.open_session_id && c.i_may_open), [counters]);
  const ctSessions = openSessionsFor(ctBranchId);
  // Transfer destination: every open session in the branch, not only
  // i_may_open ones — a bound plain employee sends FROM their own
  // counter (locked field) TO another counter they may not open.
  const ctToSessions = counters.filter((c) =>
    c.branch_id === ctBranchId && c.open_session_id);

  const lineTotals = useMemo(() => ({
    qty: lines.reduce((s, l) => s + (parseNum(l.qty) ?? 0), 0),
    weight: lines.reduce((s, l) => s + (parseNum(l.weight) ?? 0), 0),
  }), [lines]);

  const trText = useCallback((d: TransferRow) => [
    d.company_doc_no ?? '', d.branch_serial_no ?? '', fmtDate(d.doc_date), d.from_branch_name, d.to_branch_name,
    String(d.line_count), TR_STATUS[d.status] ?? d.status, d.is_return ? 'Return' : '',
    d.narration ?? '', d.delete_reason ?? '',
  ].join(' '), []);
  const ctText = useCallback((d: CTRow) => [
    d.company_doc_no ?? '', d.branch_serial_no ?? '', fmtDate(d.doc_date), d.from_counter_name, d.to_counter_name,
    d.gold_weight, d.cash_amount, d.status, d.corrects_document_id ? 'Transfer back' : '',
    d.narration ?? '', d.delete_reason ?? '',
  ].join(' '), []);
  const shownDocs = showDeleted ? deletedDocs : docs;
  const docsPager = useRecordPager(shownDocs ?? [], trText);
  const shownCt = ctShowDeleted ? ctDeleted : ctDocs;
  const ctPager = useRecordPager(shownCt ?? [], ctText);

  const receiveShortage = useMemo(() => {
    if (!receiveFor) return false;
    return receiveFor.lines.some((l) => {
      const r = receiveLines[l.id];
      if (!r) return false;
      return (parseNum(r.qty) ?? 0) < Number(l.qty) || (parseNum(r.weight) ?? 0) < Number(l.weight);
    });
  }, [receiveFor, receiveLines]);

  // ---------------- inter-branch actions ----------------

  function resetForm() {
    setEditingId(null);
    setFDate(today()); setFNarration('');
    setLines([newLine()]);
  }
  async function openEdit(doc: TransferRow) {
    setDetailsId(null);
    fail(''); setNotice('');
    try {
      const d = await api<TransferDetail>(`/transfers/${doc.id}`);
      setEditingId(d.id);
      setFFromBranchId(d.from_branch_id); setFToBranchId(d.to_branch_id);
      setFDate(String(d.doc_date).slice(0, 10)); setFNarration(d.narration ?? '');
      setLines(d.lines.map((l) => ({ key: ++lineKey, productId: l.product_id, qty: String(l.qty), weight: String(l.weight), saved: true })));
      setView(null); setDispatchConfirm(null); setReceiveFor(null); setReturnFor(null);
      setTrTab('create');
      setTimeout(() => toBranchRef.current?.focus(), 60);
    } catch (err: any) { fail(err.message); }
  }
  async function toggleDetails(doc: TransferRow) {
    setDetailsId(doc.id);
    if (showDeleted) return;
    fail('');
    try {
      setView(await api<TransferDetail>(`/transfers/${doc.id}`));
      setDispatchConfirm(null); setReceiveFor(null); setReturnFor(null);
    } catch (err: any) { fail(err.message); }
  }
  async function openReceive(doc: TransferRow) {
    fail(''); setNotice('');
    try {
      const d = await api<TransferDetail>(`/transfers/${doc.id}`);
      const init: Record<string, { qty: string; weight: string }> = {};
      for (const l of d.lines) init[l.id] = { qty: String(l.qty), weight: String(l.weight) };
      setReceiveLines(init);
      setReceiveFor(d);
      setDetailsId(null);
      setView(null); setDispatchConfirm(null); setReturnFor(null);
    } catch (err: any) { fail(err.message); }
  }
  function openReturn(doc: TransferRow) {
    setReturnFor(doc); setReturnDate(today()); setReturnNarration('');
    setDetailsId(null);
    setView(null); setDispatchConfirm(null); setReceiveFor(null);
  }

  function validateForm(): Record<string, unknown> | null {
    { const numErrs = numericFieldErrors(); if (numErrs.length) { fail(numErrs.join(' ')); return null; } }
    if (pickerErrorKeys(['form:toBranch', ...lines.map((l) => `form:line-${l.key}`)])) { fail('A search field has typed text that is not selected from the list. Select it from the list, or clear it, before saving.'); return null; }
    if (!fFromBranchId) { fail(NO_BRANCH_MESSAGE); return null; }
    if (!fToBranchId) { fail('Choose the destination branch.'); return null; }
    if (fFromBranchId === fToBranchId) { fail('Source and destination branches must differ.'); return null; }
    if (!fDate) { fail('Choose the document date.'); return null; }
    if (fDate > today()) { fail('The document date cannot be in the future.'); return null; }
    const complete = lines.filter((l) => l.productId);
    if (complete.length === 0) { fail('Add at least one line with a product.'); return null; }
    for (const l of complete) {
      const q = parseNum(l.qty); const w = parseNum(l.weight);
      if (q === null || Number.isNaN(q) || w === null || Number.isNaN(w)) { fail('Every line needs a numeric quantity and weight.'); return null; }
      if (q < 0 || w < 0) { fail('Quantities and weights cannot be negative.'); return null; }
      if (!Number.isInteger(q)) { fail('Quantities must be whole numbers.'); return null; }
      if (q === 0 && w === 0) { fail('A line with zero quantity and zero weight moves nothing — fill it in or remove it.'); return null; }
    }
    return {
      fromBranchId: fFromBranchId, toBranchId: fToBranchId, docDate: fDate,
      narration: fNarration.trim() || undefined,
      lines: complete.map((l) => ({ productId: l.productId, qty: String(parseNum(l.qty) ?? 0), weight: String(parseNum(l.weight) ?? 0) })),
    };
  }

  async function saveDraft(e: React.FormEvent) {
    e.preventDefault();
    const body = validateForm();
    if (!body) return;
    setBusy(true); fail(''); setNotice('');
    try {
      if (editingId) {
        await api(`/transfers/${editingId}`, { method: 'PATCH', body: JSON.stringify(body) });
        notify('Draft updated.');
      } else {
        await api('/transfers', { method: 'POST', body: JSON.stringify(body) });
        notify('Draft created. It has no document number yet — numbers are assigned on dispatch.');
      }
      resetForm();
      setTrTab('existing');
      await reload();
    } catch (err: any) { fail(err.message); } finally { setBusy(false); }
  }

  async function doDispatch() {
    if (!dispatchConfirm) return;
    setBusy(true); fail(''); setNotice('');
    try {
      const r = await api<any>(`/transfers/${dispatchConfirm.id}/dispatch`, { method: 'POST', body: '{}' });
      setDispatchConfirm(null);
      setDetailsId(null);
      notify(`Dispatched — Company document no. ${r.companyDocNo ?? ''} · Branch serial ${r.branchSerialNo ?? ''}. The stock has left ${dispatchConfirm.from_branch_name} and is in transit.`);
      await reload();
    } catch (err: any) { fail(err.message); setDispatchConfirm(null); await reload(); }
    finally { setBusy(false); }
  }

  async function doReceive() {
    if (!receiveFor) return;
    { const numErrs = numericFieldErrors(); if (numErrs.length) { fail(numErrs.join(' ')); return; } }
    const bodyLines: { lineId: string; receivedQty: string; receivedWeight: string }[] = [];
    for (const l of receiveFor.lines) {
      const r = receiveLines[l.id];
      const q = parseNum(r?.qty ?? ''); const w = parseNum(r?.weight ?? '');
      if (q === null || Number.isNaN(q) || w === null || Number.isNaN(w)) { fail('Every received quantity and weight must be a number.'); return; }
      if (q < 0 || w < 0) { fail('Received quantities and weights cannot be negative.'); return; }
      if (q > Number(l.qty) || w > Number(l.weight)) { fail('Received quantities cannot exceed what was sent.'); return; }
      bodyLines.push({ lineId: l.id, receivedQty: String(q), receivedWeight: String(w) });
    }
    setBusy(true); fail(''); setNotice('');
    try {
      const r = await api<any>(`/transfers/${receiveFor.id}/receive`, { method: 'POST', body: JSON.stringify({ lines: bodyLines }) });
      setReceiveFor(null);
      notify(r.hasShortage
        ? 'Received with a shortage — the shortfall stays recorded against the sending branch.'
        : 'Received in full — the stock is now in the destination branch.');
      await reload();
    } catch (err: any) { fail(err.message); }
    finally { setBusy(false); }
  }

  async function doReturn() {
    if (!returnFor) return;
    if (!returnDate) { fail('Choose the return date.'); return; }
    if (returnDate > today()) { fail('The return date cannot be in the future.'); return; }
    setBusy(true); fail(''); setNotice('');
    try {
      const r = await api<any>(`/transfers/${returnFor.id}/return`, {
        method: 'POST',
        body: JSON.stringify({ docDate: returnDate, narration: returnNarration.trim() || undefined }),
      });
      setReturnFor(null);
      notify(`Return posted — Company document no. ${r.companyDocNo ?? ''} · Branch serial ${r.branchSerialNo ?? ''}. The goods are back in ${returnFor.from_branch_name}.`);
      await reload();
    } catch (err: any) { fail(err.message); }
    finally { setBusy(false); }
  }

  async function doDelete(id: string) {
    if (deleteReason.trim().length < 1) { fail('A delete reason is required.'); return; }
    setBusy(true); fail('');
    try {
      await api(`/transfers/${id}`, { method: 'DELETE', body: JSON.stringify({ reason: deleteReason.trim() }) });
      setDeletingId(null); setDeleteReason('');
      setDetailsId(null);
      notify('Draft deleted (it can be restored from the deleted view).');
      if (editingId === id) resetForm();
      await reload();
    } catch (err: any) { fail(err.message); } finally { setBusy(false); }
  }
  async function restore(id: string) {
    setBusy(true); fail(''); setNotice('');
    try {
      await api(`/transfers/${id}/restore`, { method: 'POST', body: '{}' });
      setDetailsId(null);
      notify('Transfer restored.');
      await reload();
    } catch (err: any) { fail(err.message); } finally { setBusy(false); }
  }

  // ---------------- counter transfer actions ----------------

  function resetCtForm() {
    setCtEditingId(null); setCtCorrectsId(null); setCtCorrectsNo('');
    setCtDate(today()); setCtGold(''); setCtCash(''); setCtNarration('');
    setCtFromSessionId(''); setCtToSessionId('');
  }
  function openCtEdit(doc: CTRow) {
    setCtDetailsId(null);
    setCtEditingId(doc.id);
    setCtBranchId(doc.branch_id);
    setCtFromSessionId(doc.from_session_id); setCtToSessionId(doc.to_session_id);
    setCtDate(String(doc.doc_date).slice(0, 10));
    setCtGold(String(doc.gold_weight)); setCtCash(String(doc.cash_amount));
    setCtNarration(doc.narration ?? '');
    setCtCorrectsId(doc.corrects_document_id);
    setCtCorrectsNo('');
    setCtView(null); setCtPostConfirm(null);
    setCtTab('create');
    setTimeout(() => ctDateRef.current?.focus(), 60);
  }
  function openTransferBack(doc: CTRow) {
    setCtDetailsId(null);
    resetCtForm();
    setCtBranchId(doc.branch_id);
    setCtFromSessionId(doc.to_session_id); setCtToSessionId(doc.from_session_id);
    setCtGold(String(doc.gold_weight)); setCtCash(String(doc.cash_amount));
    setCtNarration(`Transfer back of ${doc.company_doc_no ?? 'counter transfer'}`);
    setCtCorrectsId(doc.id); setCtCorrectsNo(doc.company_doc_no ?? '');
    setCtView(null); setCtPostConfirm(null);
    setCtTab('create');
    setTimeout(() => ctDateRef.current?.focus(), 60);
    notify('New counter transfer pre-filled as the reverse of the original — check the sessions are still open, then save the draft and post it.');
  }

  function validateCtForm(): Record<string, unknown> | null {
    { const numErrs = numericFieldErrors(); if (numErrs.length) { fail(numErrs.join(' ')); return null; } }
    if (pickerErrorKeys([...(ctSessions.length > 0 ? ['ct:from'] : []), ...(ctToSessions.length > 0 ? ['ct:to'] : [])])) { fail('A search field has typed text that is not selected from the list. Select it from the list, or clear it, before saving.'); return null; }
    if (!ctBranchId) { fail(NO_BRANCH_MESSAGE); return null; }
    if (!ctFromSessionId || !ctToSessionId) { fail('Choose both counters — each needs an open session.'); return null; }
    if (ctFromSessionId === ctToSessionId) { fail('Source and destination counters must differ.'); return null; }
    if (!ctDate) { fail('Choose the document date.'); return null; }
    if (ctDate > today()) { fail('The document date cannot be in the future.'); return null; }
    const g = parseNum(ctGold); const c = parseNum(ctCash);
    if ((g !== null && Number.isNaN(g)) || (c !== null && Number.isNaN(c))) { fail('Gold and cash values must be numbers.'); return null; }
    if ((g ?? 0) < 0 || (c ?? 0) < 0) { fail('Gold and cash values cannot be negative.'); return null; }
    if ((g ?? 0) === 0 && (c ?? 0) === 0) { fail('Enter a gold weight and/or a cash amount — an empty transfer moves nothing.'); return null; }
    return {
      fromSessionId: ctFromSessionId, toSessionId: ctToSessionId, docDate: ctDate,
      goldWeight: String(g ?? 0), cashAmount: String(c ?? 0),
      narration: ctNarration.trim() || undefined,
      correctsDocumentId: ctCorrectsId ?? undefined,
    };
  }

  async function saveCtDraft(e: React.FormEvent) {
    e.preventDefault();
    const body = validateCtForm();
    if (!body) return;
    setBusy(true); fail(''); setNotice('');
    try {
      if (ctEditingId) {
        await api(`/counter-transfers/${ctEditingId}`, { method: 'PATCH', body: JSON.stringify(body) });
        notify('Counter transfer draft updated.');
      } else {
        await api('/counter-transfers', { method: 'POST', body: JSON.stringify(body) });
        notify('Counter transfer draft created. It has no document number yet — numbers are assigned when it is posted.');
      }
      resetCtForm();
      setCtTab('existing');
      await reload();
    } catch (err: any) { fail(err.message); } finally { setBusy(false); }
  }

  async function doCtPost() {
    if (!ctPostConfirm) return;
    setBusy(true); fail(''); setNotice('');
    try {
      const r = await api<any>(`/counter-transfers/${ctPostConfirm.id}/post`, { method: 'POST', body: '{}' });
      setCtPostConfirm(null);
      setCtDetailsId(null);
      notify(`Posted — Company document no. ${r.companyDocNo ?? ''} · Branch serial ${r.branchSerialNo ?? ''}.`);
      await reload();
    } catch (err: any) { fail(err.message); setCtPostConfirm(null); await reload(); }
    finally { setBusy(false); }
  }

  async function doCtDelete(id: string) {
    if (ctDeleteReason.trim().length < 1) { fail('A delete reason is required.'); return; }
    setBusy(true); fail('');
    try {
      await api(`/counter-transfers/${id}`, { method: 'DELETE', body: JSON.stringify({ reason: ctDeleteReason.trim() }) });
      setCtDeletingId(null); setCtDeleteReason('');
      setCtDetailsId(null);
      notify('Counter transfer draft deleted (it can be restored from the deleted view).');
      if (ctEditingId === id) resetCtForm();
      await reload();
    } catch (err: any) { fail(err.message); } finally { setBusy(false); }
  }
  async function restoreCt(id: string) {
    setBusy(true); fail(''); setNotice('');
    try {
      await api(`/counter-transfers/${id}/restore`, { method: 'POST', body: '{}' });
      setCtDetailsId(null);
      notify('Counter transfer restored.');
      await reload();
    } catch (err: any) { fail(err.message); } finally { setBusy(false); }
  }

  // ---------- keyboard scheme (REQ-139, shared hook + strip) ----------
  const toBranchRef = useRef<HTMLElement | null>(null);
  const trDateRef = useRef<HTMLElement | null>(null);
  const trNarrationRef = useRef<HTMLElement | null>(null);
  const rowRefs = useRef<{ product: HTMLElement | null; qty: HTMLElement | null; weight: HTMLElement | null }[]>([]);
  const ctDateRef = useRef<HTMLElement | null>(null);
  const ctFromRef = useRef<HTMLElement | null>(null);
  const ctToRef = useRef<HTMLElement | null>(null);
  const ctGoldRef = useRef<HTMLElement | null>(null);
  const ctCashRef = useRef<HTMLElement | null>(null);
  const ctNarrationRef = useRef<HTMLElement | null>(null);
  const ctSaveRef = useRef<HTMLButtonElement | null>(null);

  function enterTo(next: React.RefObject<HTMLElement | null>, fallback?: React.RefObject<HTMLElement | null>) {
    return (e: React.KeyboardEvent) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      const el = next.current as (HTMLElement & { disabled?: boolean }) | null;
      if (el && !el.disabled) el.focus();
      else fallback?.current?.focus();
    };
  }
  const rowRef = (i: number, cell: 'product' | 'qty' | 'weight') => (el: HTMLElement | null) => {
    const row = rowRefs.current[i] ?? { product: null, qty: null, weight: null };
    row[cell] = el;
    rowRefs.current[i] = row;
  };
  const focusRow = (i: number, cell: 'product' | 'qty' | 'weight') => { rowRefs.current[i]?.[cell]?.focus(); };
  function enterToRow(i: number, cell: 'product' | 'qty' | 'weight') {
    return (e: React.KeyboardEvent) => {
      if (e.key === 'Enter') { e.preventDefault(); focusRow(i, cell); }
    };
  }
  const addLineAndFocus = () => {
    const idx = lines.length;
    setLines((ls) => [...ls, newLine()]);
    setTimeout(() => focusRow(idx, 'product'), 50);
  };
  const [lineDelete, setLineDelete] = useState<{ key: number; puzzle: MathsPuzzle | null } | null>(null);
  const [puzzleAnswer, setPuzzleAnswer] = useState('');
  const [puzzleError, setPuzzleError] = useState('');
  function requestDeleteLine(line: EditLine) {
    setPuzzleAnswer(''); setPuzzleError('');
    setLineDelete({ key: line.key, puzzle: line.saved ? newMathsPuzzle() : null });
  }
  function confirmDeleteLine() {
    if (!lineDelete) return;
    if (lineDelete.puzzle) {
      const given = Number(puzzleAnswer.trim());
      if (puzzleAnswer.trim() === '' || !Number.isInteger(given) || given !== lineDelete.puzzle.answer) {
        setPuzzleError('Wrong answer — line not deleted. Solve the new puzzle.');
        setPuzzleAnswer('');
        setLineDelete({ ...lineDelete, puzzle: newMathsPuzzle() });
        return;
      }
    }
    setLines((rows) => {
      const next = rows.filter((r) => r.key !== lineDelete.key);
      return next.length > 0 ? next : [newLine()];
    });
    setLineDelete(null); setPuzzleAnswer(''); setPuzzleError('');
  }
  // Esc clears the line holding focus (else the first line).
  function clearFocusedLine() {
    const row = (document.activeElement as HTMLElement | null)?.closest?.('tr[data-gv-line]') as HTMLElement | null;
    const target = lines.find((l) => l.key === Number(row?.dataset.gvLine)) ?? lines[0];
    if (!target) return;
    setLines((rows) => rows.map((r) => (r.key === target.key ? { ...r, productId: '', qty: '', weight: '' } : r)));
    const idx = lines.findIndex((l) => l.key === target.key);
    setTimeout(() => focusRow(idx, 'product'), 0);
  }

  const trFormOpen = trTab === 'create';
  const ctFormOpen = ctTab === 'create';
  // A confirmation pop-up (rule 14) is modal: while one is open F2 must not
  // also save either entity's form behind it — for dispatch/post the shell
  // handler clicks the pop-up's data-hotkey="post" Confirm button instead,
  // exactly as it clicked the old inline panel's. F8 likewise stays put.
  const confirmOpen = Boolean(dispatchConfirm || ctPostConfirm || restoreConfirm || ctRestoreConfirm || deletingId || ctDeletingId || detailsId || ctDetailsId);
  usePageShortcuts({
    // F2 saves the open form's draft exactly as its Save button does — but
    // only in the plain create/edit context: when a dispatch/receive/return/
    // post/view panel is open, F2 keeps its previous meaning (the shell
    // handler clicks the panel's Confirm button).
    onSave: confirmOpen
      ? undefined
      : trFormOpen && !receiveFor && !returnFor && !view
        ? () => { void saveDraft({ preventDefault: () => undefined } as unknown as React.FormEvent); }
        : ctFormOpen && !ctView
          ? () => { void saveCtDraft({ preventDefault: () => undefined } as unknown as React.FormEvent); }
          : undefined,
    saveEnabled: !busy,
    // Gold Cast scheme, targeting the first open form (Inter-Branch
    // first, as F2 above): TR F4 To branch / F8 Product / Esc Clear
    // line; CT F4 From counter / F8 Gold / F9 Cash. No Paid/Received
    // Amount on either transfer form — Cash is the CT amount field.
    onF4: confirmOpen
      ? undefined
      : trFormOpen
        ? () => { toBranchRef.current?.focus(); (toBranchRef.current as HTMLInputElement | null)?.select?.(); }
        : ctFormOpen
          ? () => { (ctFromRef.current ?? ctDateRef.current)?.focus(); }
          : undefined,
    onF8: confirmOpen
      ? undefined
      : trFormOpen
        ? () => { focusRow(0, 'product'); }
        : ctFormOpen
          ? () => { ctGoldRef.current?.focus(); (ctGoldRef.current as HTMLInputElement | null)?.select?.(); }
          : undefined,
    onF9: confirmOpen || trFormOpen
      ? undefined
      : ctFormOpen
        ? () => { ctCashRef.current?.focus(); (ctCashRef.current as HTMLInputElement | null)?.select?.(); }
        : undefined,
    onEsc: confirmOpen || !trFormOpen ? undefined : clearFocusedLine,
  });

  // Existing-tab keys (owner scheme): F2 New / F8 Search / Esc Clear
  // search. Both entities stack on this page, so F2-new is single-target:
  // it fires only while BOTH lists show Existing (either Create form open
  // keeps F2 Save / F8 first-field) — opening both forms at once would
  // leave two saves armed. The target defaults to Inter-Branch and
  // follows whichever Existing tab was last clicked. Gated off while a
  // receive/return/view/details/confirm panel is open. Focus is re-aimed
  // at the target form's first field after the helper's first-field
  // focus, which would otherwise land on the other list's pager.
  const [newTarget, setNewTarget] = useState<'tr' | 'ct'>('tr');
  useExistingShortcuts({
    active: trTab === 'existing' && ctTab === 'existing' && !confirmOpen && !receiveFor && !returnFor && !view && !ctView,
    onNew: () => {
      if (newTarget === 'ct') { setCtTab('create'); setTimeout(() => ctDateRef.current?.focus(), 80); }
      else { setTrTab('create'); setTimeout(() => toBranchRef.current?.focus(), 80); }
    },
  });

  const trStripKeys: StripKey[] = [
    { kbd: 'F2', label: 'Save Record' },
    { kbd: 'F4', label: 'To branch' },
    { kbd: 'F8', label: 'Product' },
    { kbd: 'Esc', label: 'Clear line' },
    { kbd: 'Enter', label: 'Next field' },
  ];
  // Each record's action set (Details excluded), rendered identically
  // in the table row and in the Details pop-up footer.
  function docActions(d: TransferRow) {
    return (
      <>
        {!showDeleted && <PrintButton docType="inter_branch_transfer" id={d.id} />}
        {!showDeleted && d.status === 'draft' && !d.is_return && (
          <>
            <ActionButton action="edit" onClick={() => void openEdit(d)}>
              Edit
            </ActionButton>
            <ActionButton action="dispatch" disabled={busy} onClick={() => { setDispatchConfirm(d); setReceiveFor(null); setReturnFor(null); }}>
              Dispatch
            </ActionButton>
            <ActionButton action="delete" pageKey="inter_branch_transfer" onClick={() => { setDeletingId(d.id); setDeleteReason(''); }}>
              Delete
            </ActionButton>
          </>
        )}
        {!showDeleted && d.status === 'in_transit' && !d.is_return && (
          <ActionButton action="receive" onClick={() => void openReceive(d)}>
            Receive
          </ActionButton>
        )}
        {!showDeleted && (d.status === 'in_transit' || d.status === 'received') && !d.is_return && (
          <ActionButton action="return" onClick={() => openReturn(d)}>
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

  function ctActions(d: CTRow) {
    return (
      <>
        {!ctShowDeleted && <PrintButton docType="counter_transfer" id={d.id} />}
        {!ctShowDeleted && d.status === 'draft' && (
          <>
            <ActionButton action="edit" onClick={() => openCtEdit(d)}>
              Edit
            </ActionButton>
            <ActionButton action="post" disabled={busy} onClick={() => setCtPostConfirm(d)}>
              Post
            </ActionButton>
            <ActionButton action="delete" pageKey="inter_branch_transfer" onClick={() => { setCtDeletingId(d.id); setCtDeleteReason(''); }}>
              Delete
            </ActionButton>
          </>
        )}
        {!ctShowDeleted && d.status === 'posted' && (
          <ActionButton action="transferBack" onClick={() => openTransferBack(d)}>
            Transfer back
          </ActionButton>
        )}
        {ctShowDeleted && (
          <ActionButton action="restore" disabled={busy} onClick={() => setCtRestoreConfirm(d)}>
            Restore
          </ActionButton>
        )}
      </>
    );
  }

  const detailsDoc = detailsId ? (shownDocs ?? []).find((d) => d.id === detailsId) ?? null : null;
  const ctDetailsDoc = ctDetailsId ? (shownCt ?? []).find((d) => d.id === ctDetailsId) ?? null : null;

  const trExistingCount = showDeleted ? deletedDocs?.length : docs?.length;
  const ctExistingCount = ctShowDeleted ? ctDeleted?.length : ctDocs?.length;

  const ctStripKeys: StripKey[] = [
    { kbd: 'F2', label: 'Save Record' },
    { kbd: 'F4', label: 'From counter' },
    { kbd: 'F8', label: 'Gold' },
    { kbd: 'F9', label: 'Cash' },
    { kbd: 'Enter', label: 'Next field' },
  ];

  return (
    <div>
      {error && <p className="gv-error">{error}</p>}
      {notice && <p data-gv-success style={{ color: 'var(--gv-accent)' }}>{notice}</p>}

      {/* ================= INTER-BRANCH ================= */}
      <h2>Inter-Branch Transfers (TR)</h2>
      <RecordTabs
        createLabel="Create New Inter-Branch Transfer"
        existingLabel={`Existing Inter-Branch Transfers${trExistingCount !== undefined ? ` (${trExistingCount})` : ''}`}
        active={trTab}
        onChange={(next) => { setTrTab(next); if (next === 'existing') setNewTarget('tr'); }}
      />
      <div style={{ display: trTab === 'create' ? undefined : 'none' }}>
        <form noValidate onSubmit={saveDraft} className="gv-card" style={{ padding: '1.25rem', marginBottom: '1.25rem' }}>
          <h3 className="gv-visually-hidden">{editingId ? 'Edit draft transfer' : 'New Inter-Branch Transfer'}</h3>
          <ShortcutStrip bold separator=" || " keys={trStripKeys} />
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(16rem, 100%), 1fr))', gap: '0 1rem' }}>
            <div className="gv-field">
              <label>To branch</label>
              <div ref={(el) => { toBranchRef.current = el?.querySelector('input') ?? null; }} onKeyDown={enterTo(trDateRef)}>
                <SearchSelect
                  ariaLabel="To branch"
                  placeholder="Select destination branch…"
                  emptyText="No branch found"
                  value={fToBranchId}
                  options={branches.filter((b) => b.id !== fFromBranchId).map((b) => ({ id: b.id, label: b.code ? `${b.code} - ${b.name}` : b.name, searchText: `${b.code ?? ''} ${b.name}` }))}
                  onChange={(id) => setFToBranchId(id)}
                  onInvalidChange={markPickerInvalid('form:toBranch')}
                />
              </div>
            </div>
            <div className="gv-field">
              <label>Date</label>
              <input type="date" required ref={(el) => { trDateRef.current = el; }} value={fDate} onChange={(e) => setFDate(e.target.value)} onKeyDown={enterTo(trNarrationRef)} />
            </div>
            <div className="gv-field">
              <label>Narration</label>
              <input ref={(el) => { trNarrationRef.current = el; }} value={fNarration} onChange={(e) => setFNarration(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); focusRow(0, 'product'); } }} placeholder="Optional note on this transfer" />
            </div>
          </div>

          <h4 style={{ marginBottom: '0.5rem' }}>Lines</h4>
          <div style={{ overflowX: 'auto' }}>
            <div className="gv-table-wrap">
            <table className="gv-table">
              <thead>
                <tr><th>Product</th><th className="gv-num">Qty</th><th className="gv-num">Weight (g)</th><th></th></tr>
                <tr className="gv-gc-cart-totals">
                  <th></th>
                  <th className="gv-num" aria-label={`Total Qty ${fmtQty(lineTotals.qty)}`}>{fmtQty(lineTotals.qty)}</th>
                  <th className="gv-num" aria-label={`Total Weight ${fmtGold(lineTotals.weight)} g`}>{fmtGold(lineTotals.weight)} g</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {lines.map((l, i) => (
                  <tr key={l.key} data-gv-line={l.key}>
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
                    <td><NumericInput kind="qty" label="Quantity" ref={rowRef(i, 'qty')} value={l.qty} onChange={(e) => setLines((ls) => ls.map((x, j) => j === i ? { ...x, qty: e.target.value } : x))} onKeyDown={enterToRow(i, 'weight')} style={inputStyle} placeholder="0.000" /></td>
                    <td><NumericInput kind="weight" label="Weight (g)" ref={rowRef(i, 'weight')} value={l.weight} onChange={(e) => setLines((ls) => ls.map((x, j) => j === i ? { ...x, weight: e.target.value } : x))} onKeyDown={(e) => { if (e.key !== 'Enter') return; e.preventDefault(); if (i < lines.length - 1) focusRow(i + 1, 'product'); else addLineAndFocus(); }} style={inputStyle} placeholder="0.000" /></td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <ActionButton action="edit" noEditFocus onClick={() => focusRow(i, 'product')}>Edit</ActionButton>{' '}
                      <ActionButton action="delete" onClick={() => requestDeleteLine(l)}>Delete</ActionButton>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          </div>
          <div style={{ marginTop: '0.5rem' }}>
            <ActionButton action="add" noSaveConfirm onClick={addLineAndFocus}>Add</ActionButton>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginTop: '0.5rem' }}>
            <button className="gv-btn" type="submit" disabled={busy} style={{ width: 'auto' }}>
              {busy ? <><VaultWheel size="sm" /> Saving…</> : editingId ? 'Save changes' : 'Create draft'}
            </button>
            <button type="button" className="gv-btn-secondary" onClick={() => { resetForm(); setTrTab('existing'); }}>Cancel</button>
          </div>
        </form>
      </div>
      {lineDelete && (() => {
        const l = lines.find((x) => x.key === lineDelete.key);
        if (!l) return null;
        const prod = products.find((pr) => pr.id === l.productId);
        const lineText = <><strong>{prod?.name ?? 'blank line'}</strong>{l.qty ? <>, Qty <strong>{fmtQty(l.qty)}</strong></> : null}{l.weight ? <>, Weight <strong>{fmtGold(l.weight)} g</strong></> : null}</>;
        return (
          <ConfirmDialog
            title={lineDelete.puzzle ? 'Saved line — solve to delete' : 'Delete this line?'}
            onCancel={() => { setLineDelete(null); setPuzzleAnswer(''); setPuzzleError(''); }}
          >
            {lineDelete.puzzle ? (
              <>
                <p style={{ margin: '0 0 0.7rem' }}>This line is from the saved record: {lineText}. Solve the maths puzzle to delete it.</p>
                <div className="gv-field" style={{ marginBottom: '0.5rem' }}>
                  <label htmlFor="gv-tr-puzzle">What is {lineDelete.puzzle.a} {lineDelete.puzzle.op} {lineDelete.puzzle.b}?</label>
                  <input id="gv-tr-puzzle" aria-label="Maths puzzle answer" inputMode="numeric" autoComplete="off"
                    value={puzzleAnswer}
                    onChange={(e) => { setPuzzleAnswer(e.target.value); setPuzzleError(''); }}
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); confirmDeleteLine(); } }}
                    placeholder="Answer" />
                </div>
                {puzzleError && <p className="gv-error" role="alert" style={{ margin: '0 0 0.5rem' }}>{puzzleError}</p>}
              </>
            ) : (
              <p style={{ margin: '0 0 0.9rem' }}>Delete {lineText}? This record is not saved yet.</p>
            )}
            <div className="gv-dialog-actions">
              <ActionButton action="cancel" onClick={() => { setLineDelete(null); setPuzzleAnswer(''); setPuzzleError(''); }}>Cancel</ActionButton>
              <ActionButton action="delete" onClick={confirmDeleteLine}>Delete</ActionButton>
            </div>
          </ConfirmDialog>
        );
      })()}
      <div style={{ display: trTab === 'existing' ? undefined : 'none' }}>
        <EmployeeGuide mode="existing" />
        {(() => {
          const rows = docs ?? [];
          const t = new Date().toLocaleDateString('en-CA'); const m = t.slice(0, 7);
          const live = rows.filter((r) => r.status !== 'draft');
          const isToday = (r: any) => String(r.doc_date).slice(0, 10) === t;
          const sum = (list: any[], f: (r: any) => number) => list.reduce((a, r) => a + (Number(f(r)) || 0), 0);
          return <SummaryStrip loading={docs === null} items={[
            { label: 'Today transfers', value: live.filter(isToday).length },
            { label: 'In transit', value: rows.filter((r) => r.status === 'in_transit').length, tone: 'dispatch', onClick: () => setStatusFilter('in_transit') },
            { label: 'Drafts pending', value: rows.filter((r) => r.status === 'draft').length, tone: 'edit', onClick: () => setStatusFilter('draft') },
            { label: 'This month', value: live.filter((r) => String(r.doc_date).slice(0, 7) === m).length },
            ...(showDeleted && deletedDocs?.length ? [{ label: 'Deleted', value: deletedDocs.length, tone: 'delete' as const }] : []),
          ]} />;
        })()}
      <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap', marginBottom: '1rem' }}>
        <h3 className="gv-visually-hidden">{showDeleted ? 'Deleted inter-branch transfers' : 'Existing inter-branch transfers'}</h3>
        <span style={{ flex: 1 }} />
        {!showDeleted && (
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} style={{ ...selectStyle, width: 'auto' }} aria-label="Status filter">
            <option value="">All statuses</option>
            <option value="draft">Draft</option>
            <option value="in_transit">In transit</option>
            <option value="received">Received</option>
          </select>
        )}
        <ShowDeletedToggle
          showDeleted={showDeleted}
          noun="transfers"
          onToggle={() => { setShowDeleted((value) => !value); setDetailsId(null); setDeletingId(null); setDispatchConfirm(null); setReceiveFor(null); setReturnFor(null); }}
        />
      </div>

      {shownDocs === null && <ListLoading />}
      {shownDocs !== null && shownDocs.length === 0 && (
        <ListEmpty>{showDeleted ? 'No deleted inter-branch transfers.' : 'No inter-branch transfers match this filter yet.'}</ListEmpty>
      )}
      {shownDocs !== null && shownDocs.length > 0 && (
        <>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem 0.75rem', alignItems: 'center' }}>
            <div style={{ flex: '1 1 16rem', minWidth: 0 }}>
              <RecordPagerBar pager={docsPager} noun="transfers" />
            </div>
            <ListExportButtons
              title={showDeleted ? 'Deleted inter-branch transfers' : 'Existing inter-branch transfers'}
              pageKey="inter_branch_transfer"
              rows={docsPager.filteredRows}
              criteria={[
                docsPager.query.trim() && `Search: "${docsPager.query.trim()}"`,
                !showDeleted && statusFilter && `Status: ${TR_STATUS[statusFilter] ?? statusFilter}`,
                showDeleted && 'Deleted records',
              ].filter(Boolean).join(' · ') || undefined}
              columns={[
                { header: 'Document', value: (d) => d.company_doc_no ?? 'Draft', width: 18 },
                { header: 'Branch Serial', value: (d) => d.branch_serial_no, width: 16 },
                { header: 'Date', value: (d) => d.doc_date, kind: 'date', width: 13 },
                { header: 'From', value: (d) => d.from_branch_name, width: 24 },
                { header: 'To', value: (d) => d.to_branch_name, width: 24 },
                { header: 'Status', value: (d) => showDeleted ? 'Deleted' : d.is_return ? 'Return' : (TR_STATUS[d.status] ?? d.status), width: 15 },
                { header: 'Lines', value: (d) => Number(d.line_count), kind: 'count', total: true, width: 10 },
              ]}
            />
          </div>
          <div className="gv-table-wrap">
            <table className="gv-table" style={{ width: '100%' }}>
              <thead>
                <tr><th>Document</th><th>From → To</th><th>Status</th><th className="gv-num">Lines</th><th>Action</th></tr>
              </thead>
              <tbody>
                {docsPager.pageRows.map((d) => (
                  <Fragment key={d.id}>
                    <tr>
                      <td>
                        <strong>{d.company_doc_no ?? 'Draft'}</strong>
                        <br />
                        <span className="gv-muted">{[d.branch_serial_no, fmtDate(d.doc_date)].filter(Boolean).join(' · ')}</span>
                        {d.is_return && <><br /><span className="gv-muted">Return (TRR)</span></>}
                      </td>
                      <td><strong>{d.from_branch_name}</strong> → <strong>{d.to_branch_name}</strong></td>
                      <td>
                        {showDeleted
                          ? <DeletedBadge />
                          : d.is_return
                            ? <ToneBadge tone="muted">Return</ToneBadge>
                            : <ToneBadge tone={d.status === 'received' ? 'ok' : 'muted'}>{TR_STATUS[d.status] ?? d.status}</ToneBadge>}
                      </td>
                      <td className="gv-num">{Number(d.line_count)}</td>
                      <td>
                        {deletingId === d.id ? (
                          <InlineDeleteConfirm
                            impact={`Delete this draft — ${Number(d.line_count)} line(s), ${d.from_branch_name} → ${d.to_branch_name}. Nothing has been dispatched, so no stock moves.`}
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
              : <ToneBadge tone={detailsDoc.status === 'received' ? 'ok' : 'muted'}>{TR_STATUS[detailsDoc.status] ?? detailsDoc.status}</ToneBadge>}
          onClose={() => setDetailsId(null)}
          actions={docActions(detailsDoc)}
        >
                        {showDeleted ? (
                          <div style={{ display: 'flex', gap: '0.5rem 1.25rem', flexWrap: 'wrap' }}>
                            <span><span className="gv-muted">From → To: </span>{detailsDoc.from_branch_name} → {detailsDoc.to_branch_name}</span>
                            <span><span className="gv-muted">Date: </span>{fmtDate(detailsDoc.doc_date)}</span>
                            <span><span className="gv-muted">Lines: </span>{Number(detailsDoc.line_count)}</span>
                            {detailsDoc.delete_reason && <span><span className="gv-muted">Delete reason: </span>{detailsDoc.delete_reason}</span>}
                          </div>
                        ) : view && view.id === detailsDoc.id ? (
                          <>
<p className="gv-muted" style={{ margin: '0.35rem 0' }}>
            {view.status === 'draft'
              ? 'Draft — numbers are assigned on dispatch.'
              : <>Company document no. {view.company_doc_no ?? '—'} · Branch serial {view.branch_serial_no ?? '—'}</>}
            {view.is_return && <> · Return of the original transfer</>}
          </p>
          <div style={{ overflowX: 'auto' }}>
            <div className="gv-table-wrap">
            <table className="gv-table">
              <thead>
                <tr><th>Product</th><th className="gv-num">Qty sent</th><th className="gv-num">Weight sent (g)</th><th className="gv-num">Qty received</th><th className="gv-num">Weight received (g)</th></tr>
              </thead>
              <tbody>
                {view.lines.map((l) => (
                  <tr key={l.id}>
                    <td>{l.product_name}{l.product_sku ? ` (${l.product_sku})` : ''}</td>
                    <td className="gv-num">{fmtQty(l.qty)}</td>
                    <td className="gv-num">{fmtGold(l.weight)}</td>
                    <td className="gv-num">{l.received_qty === null ? '—' : fmtQty(l.received_qty)}</td>
                    <td className="gv-num">{l.received_weight === null ? '—' : fmtGold(l.received_weight)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td><strong>Total</strong></td>
                  <td className="gv-num"><strong>{fmtQty(view.totals.qty)}</strong></td>
                  <td className="gv-num"><strong>{fmtGold(view.totals.weight)}</strong></td>
                  <td className="gv-num"><strong>{fmtQty(view.totals.received_qty)}</strong></td>
                  <td className="gv-num"><strong>{fmtGold(view.totals.received_weight)}</strong></td>
                </tr>
              </tfoot>
            </table>
            </div>
          </div>
          {view.narration && <p style={{ margin: '0.5rem 0 0' }}>Narration: {view.narration}</p>}
                          </>
                        ) : (
                          <WaitState size="md" />
                        )}
        </DetailsDialog>
      )}

      {/* dispatch confirmation pop-up (rule 14) */}
      {dispatchConfirm && (
        <ConfirmDialog title="Dispatch this transfer?" onCancel={() => setDispatchConfirm(null)}>
          <p style={{ margin: '0.25rem 0' }}>
            <strong>{dispatchConfirm.from_branch_name} → {dispatchConfirm.to_branch_name}</strong> · Date: <strong>{fmtDate(dispatchConfirm.doc_date)}</strong> ·{' '}
            {Number(dispatchConfirm.line_count)} line(s).
          </p>
          <p className="gv-muted" style={{ margin: '0.25rem 0' }}>
            Dispatching cannot be undone — a mistake is corrected with the paired Return (TRR).
          </p>
          <div className="gv-dialog-actions" style={{ marginTop: '0.75rem' }}>
            <button className="gv-btn-secondary" disabled={busy} onClick={() => setDispatchConfirm(null)}>Cancel</button>
            <button data-hotkey="post" className="gv-btn" style={{ width: 'auto' }} disabled={busy} onClick={doDispatch}>{busy ? <><VaultWheel size="sm" /> Dispatching…</> : 'Confirm dispatch'}</button>
          </div>
        </ConfirmDialog>
      )}

      {/* restore confirmation pop-up (rule 14) */}
      {restoreConfirm && (
        <ConfirmAction
          title="Restore this transfer?"
          impact={(
            <>
              <strong>{restoreConfirm.from_branch_name} → {restoreConfirm.to_branch_name}</strong> · Date: <strong>{fmtDate(restoreConfirm.doc_date)}</strong> ·{' '}
              {Number(restoreConfirm.line_count)} line(s).
              {restoreConfirm.delete_reason && <> · Delete reason: {restoreConfirm.delete_reason}</>}
            </>
          )}
          confirmLabel="Restore"
          busyLabel="Restoring…"
          busy={busy}
          onConfirm={() => { void (async () => { await restore(restoreConfirm.id); setRestoreConfirm(null); })(); }}
          onCancel={() => setRestoreConfirm(null)}
        />
      )}

      {/* receive panel */}
      {receiveFor && (
        <div style={{ border: '1px solid var(--gv-accent)', borderRadius: 'var(--gv-radius)', padding: '1rem', marginTop: '1rem' }}>
          <h4 style={{ marginTop: 0 }}>Receive {receiveFor.company_doc_no ?? 'transfer'} at {receiveFor.to_branch_name}</h4>
          <p className="gv-muted" style={{ margin: '0.25rem 0' }}>
            Receiving less than was sent is a <strong>shortage</strong> — it needs the shortage-approval right;
            without it the server refuses a short receipt. Received quantities cannot exceed what was sent.
          </p>
          <div style={{ overflowX: 'auto' }}>
            <div className="gv-table-wrap">
            <table className="gv-table">
              <thead>
                <tr><th>Product</th><th className="gv-num">Sent qty</th><th className="gv-num">Received qty</th><th className="gv-num">Sent weight (g)</th><th className="gv-num">Received weight (g)</th><th></th></tr>
              </thead>
              <tbody>
                {receiveFor.lines.map((l) => {
                  const r = receiveLines[l.id] ?? { qty: String(l.qty), weight: String(l.weight) };
                  const short = (parseNum(r.qty) ?? 0) < Number(l.qty) || (parseNum(r.weight) ?? 0) < Number(l.weight);
                  return (
                    <tr key={l.id}>
                      <td>{l.product_name}{l.product_sku ? ` (${l.product_sku})` : ''}</td>
                      <td className="gv-num">{fmtQty(l.qty)}</td>
                      <td><NumericInput kind="qty" label="Qty" value={r.qty} onChange={(e) => setReceiveLines((s) => ({ ...s, [l.id]: { ...r, qty: e.target.value } }))} style={inputStyle} /></td>
                      <td className="gv-num">{fmtGold(l.weight)}</td>
                      <td><NumericInput kind="weight" label="Weight" value={r.weight} onChange={(e) => setReceiveLines((s) => ({ ...s, [l.id]: { ...r, weight: e.target.value } }))} style={inputStyle} /></td>
                      <td>{short && <ToneBadge tone="danger">Shortage</ToneBadge>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            </div>
          </div>
          {receiveShortage && (
            <p style={{ color: 'var(--gv-danger)', margin: '0.5rem 0 0' }}>
              This receipt includes a shortage. It will only be accepted if your account holds the
              shortage-approval right — otherwise the server refuses it and nothing is received.
            </p>
          )}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginTop: '0.75rem' }}>
            <button className="gv-btn" style={{ width: 'auto' }} disabled={busy} onClick={doReceive}>{busy ? <><VaultWheel size="sm" /> Receiving…</> : 'Confirm receipt'}</button>
            <button className="gv-btn-secondary" disabled={busy} onClick={() => setReceiveFor(null)}>Cancel</button>
          </div>
        </div>
      )}

      {/* return panel */}
      {returnFor && (
        <div style={{ border: '1px solid var(--gv-accent)', borderRadius: 'var(--gv-radius)', padding: '1rem', marginTop: '1rem' }}>
          <h4 style={{ marginTop: 0 }}>Create the Return for {returnFor.company_doc_no ?? 'this transfer'}?</h4>
          <p style={{ margin: '0.25rem 0' }}>
            The Return (TRR) sends the goods back from <strong>{returnFor.to_branch_name}</strong> to{' '}
            <strong>{returnFor.from_branch_name}</strong>.
            {returnFor.status === 'received'
              ? ' It moves back exactly what was received — any shortage stays where it was recorded.'
              : ' This transfer is still in transit, so the Return undoes the dispatch: the full sent quantities go back.'}
            {' '}The original stays on record.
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

      {/* ================= COUNTER TRANSFERS ================= */}
      <h2 style={{ marginTop: '2rem' }}>Counter Transfers (CT)</h2>
      <RecordTabs
        createLabel="Create New Counter Transfer"
        existingLabel={`Existing Counter Transfers${ctExistingCount !== undefined ? ` (${ctExistingCount})` : ''}`}
        active={ctTab}
        onChange={(next) => { setCtTab(next); if (next === 'existing') setNewTarget('ct'); }}
      />
      <div style={{ display: ctTab === 'create' ? undefined : 'none' }}>
        <form noValidate onSubmit={saveCtDraft} className="gv-card" style={{ padding: '1.25rem', marginBottom: '1.25rem' }}>
          <h3 className="gv-visually-hidden">
            {ctEditingId ? 'Edit draft counter transfer' : ctCorrectsId ? 'New counter transfer — transfer back' : 'New Counter Transfer'}
          </h3>
          {trTab !== 'create' && <ShortcutStrip bold separator=" || " keys={ctStripKeys} />}
          {ctCorrectsId && (
            <p style={{ borderLeft: '0.25rem solid var(--gv-accent)', padding: '0.5rem 0.75rem', background: 'var(--gv-bg)' }}>
              This transfer corrects {ctCorrectsNo || 'the original counter transfer'} — counters and amounts are
              pre-filled in reverse.
            </p>
          )}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(16rem, 100%), 1fr))', gap: '0 1rem' }}>
            <div className="gv-field">
              <label>Date</label>
              <input type="date" required ref={(el) => { ctDateRef.current = el; }} value={ctDate} onChange={(e) => setCtDate(e.target.value)} onKeyDown={enterTo(ctFromRef, ctGoldRef)} />
            </div>
            <div className="gv-field">
              <label>From counter (open session)</label>
              {ctSessions.length > 0 ? (
                <div ref={(el) => { ctFromRef.current = el?.querySelector('input') ?? null; }} onKeyDown={enterTo(ctToRef)}>
                  <CounterSessionField
                    sessions={ctSessions}
                    ariaLabel="From counter"
                    placeholder="Select counter…"
                    emptyText="No counter found"
                    value={ctFromSessionId}
                    onChange={(id) => setCtFromSessionId(id)}
                    onInvalidChange={markPickerInvalid('ct:from')}
                    formatOpenedAt={fmtDate}
                  />
                </div>
              ) : (
                <>
                  <select value="" disabled style={selectStyle}><option value="">No open session</option></select>
                  <span className="gv-muted" style={{ fontSize: '0.85rem' }}><NoCounterSessionText counters={counters} branchId={ctBranchId} onOpened={async (sid) => { await reload(); setCtFromSessionId(sid); }} /></span>
                </>
              )}
            </div>
            <div className="gv-field">
              <label>To counter (open session)</label>
              {ctToSessions.length > 0 ? (
                <div ref={(el) => { ctToRef.current = el?.querySelector('input') ?? null; }} onKeyDown={enterTo(ctGoldRef)}>
                  <CounterSessionField
                    sessions={ctToSessions}
                    ariaLabel="To counter"
                    placeholder="Select counter…"
                    emptyText="No counter found"
                    value={ctToSessionId}
                    onChange={(id) => setCtToSessionId(id)}
                    onInvalidChange={markPickerInvalid('ct:to')}
                    formatOpenedAt={fmtDate}
                    forceSelector
                  />
                </div>
              ) : (
                <>
                  <select value="" disabled style={selectStyle}><option value="">No open session</option></select>
                  <span className="gv-muted" style={{ fontSize: '0.85rem' }}><NoCounterSessionText counters={counters} branchId={ctBranchId} onOpened={async (sid) => { await reload(); setCtToSessionId(sid); }} /></span>
                </>
              )}
            </div>
            <div className="gv-field gv-gc-paid-row">
              <label>Gold (g)</label>
              <NumericInput kind="gold" label="Gold (g)" ref={(el) => { ctGoldRef.current = el; }} value={ctGold} onChange={(e) => setCtGold(e.target.value)} onKeyDown={enterTo(ctCashRef)} placeholder="0.000" />
            </div>
            <div className="gv-field gv-gc-paid-row">
              <label>Cash (Rs)</label>
              <NumericInput kind="amount" label="Cash (Rs)" ref={(el) => { ctCashRef.current = el; }} value={ctCash} onChange={(e) => setCtCash(e.target.value)} onKeyDown={enterTo(ctNarrationRef)} placeholder="0" />
            </div>
            <div className="gv-field">
              <label>Narration</label>
              <input ref={(el) => { ctNarrationRef.current = el; }} value={ctNarration} onChange={(e) => setCtNarration(e.target.value)} placeholder="Optional note on this transfer" onKeyDown={enterTo(ctSaveRef)} />
            </div>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginTop: '0.5rem' }}>
            <button ref={ctSaveRef} className="gv-btn" type="submit" disabled={busy} style={{ width: 'auto' }}>
              {busy ? <><VaultWheel size="sm" /> Saving…</> : ctEditingId ? 'Save changes' : 'Create draft'}
            </button>
            <button type="button" className="gv-btn-secondary" onClick={() => { resetCtForm(); setCtTab('existing'); }}>Cancel</button>
          </div>
        </form>
      </div>
      <div style={{ display: ctTab === 'existing' ? undefined : 'none' }}>
        <EmployeeGuide mode="existing" />
        {(() => {
          const rows = ctDocs ?? [];
          const t = new Date().toLocaleDateString('en-CA'); const m = t.slice(0, 7);
          const live = rows.filter((r) => r.status !== 'draft');
          const isToday = (r: any) => String(r.doc_date).slice(0, 10) === t;
          const sum = (list: any[], f: (r: any) => number) => list.reduce((a, r) => a + (Number(f(r)) || 0), 0);
          return <SummaryStrip loading={ctDocs === null} items={[
            { label: 'Today transfers', value: live.filter(isToday).length },
            { label: 'Today gold', value: `${fmtGold(sum(live.filter(isToday), (r) => r.gold_weight))} g` },
            { label: 'Today amount', value: `Rs ${fmtRs(sum(live.filter(isToday), (r) => r.cash_amount))}` },
            { label: 'Drafts pending', value: rows.filter((r) => r.status === 'draft').length, tone: 'edit', onClick: () => setCtStatusFilter('draft') },
            { label: 'This month', value: live.filter((r) => String(r.doc_date).slice(0, 7) === m).length },
            ...(ctShowDeleted && ctDeleted?.length ? [{ label: 'Deleted', value: ctDeleted.length, tone: 'delete' as const }] : []),
          ]} />;
        })()}
      <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap', marginBottom: '1rem' }}>
        <h3 className="gv-visually-hidden">{ctShowDeleted ? 'Deleted counter transfers' : 'Existing counter transfers'}</h3>
        <span style={{ flex: 1 }} />
        {!ctShowDeleted && (
          <select value={ctStatusFilter} onChange={(e) => setCtStatusFilter(e.target.value)} style={{ ...selectStyle, width: 'auto' }} aria-label="Status filter">
            <option value="">All statuses</option>
            <option value="draft">Draft</option>
            <option value="posted">Posted</option>
          </select>
        )}
        <ShowDeletedToggle
          showDeleted={ctShowDeleted}
          noun="transfers"
          onToggle={() => { setCtShowDeleted((value) => !value); setCtDetailsId(null); setCtDeletingId(null); setCtPostConfirm(null); }}
        />
      </div>

      {shownCt === null && <ListLoading />}
      {shownCt !== null && shownCt.length === 0 && (
        <ListEmpty>{ctShowDeleted ? 'No deleted counter transfers.' : 'No counter transfers match this filter yet.'}</ListEmpty>
      )}
      {shownCt !== null && shownCt.length > 0 && (
        <>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem 0.75rem', alignItems: 'center' }}>
            <div style={{ flex: '1 1 16rem', minWidth: 0 }}>
              <RecordPagerBar pager={ctPager} noun="transfers" />
            </div>
            <ListExportButtons
              title={ctShowDeleted ? 'Deleted counter transfers' : 'Existing counter transfers'}
              pageKey="inter_branch_transfer"
              rows={ctPager.filteredRows}
              criteria={[
                ctPager.query.trim() && `Search: "${ctPager.query.trim()}"`,
                !ctShowDeleted && ctStatusFilter && `Status: ${ctStatusFilter === 'draft' ? 'Draft' : 'Posted'}`,
                ctShowDeleted && 'Deleted records',
              ].filter(Boolean).join(' · ') || undefined}
              columns={[
                { header: 'Document', value: (d) => d.company_doc_no ?? 'Draft', width: 18 },
                { header: 'Branch Serial', value: (d) => d.branch_serial_no, width: 16 },
                { header: 'Date', value: (d) => d.doc_date, kind: 'date', width: 13 },
                { header: 'Type', value: (d) => d.corrects_document_id ? 'Transfer back' : null, width: 16 },
                { header: 'From counter', value: (d) => d.from_counter_name, width: 24 },
                { header: 'To counter', value: (d) => d.to_counter_name, width: 24 },
                { header: 'Status', value: (d) => ctShowDeleted ? 'Deleted' : d.status === 'posted' ? 'Posted' : 'Draft', width: 13 },
                { header: 'Gold (g)', value: (d) => d.gold_weight, kind: 'gold', total: true, width: 15 },
                { header: 'Cash (Rs)', value: (d) => d.cash_amount, kind: 'money', total: true, width: 16 },
              ]}
            />
          </div>
          <div className="gv-table-wrap">
            <table className="gv-table" style={{ width: '100%' }}>
              <thead>
                <tr><th>Document</th><th>From → To counter</th><th>Status</th><th className="gv-num">Gold (g)</th><th className="gv-num">Cash (Rs)</th><th>Action</th></tr>
              </thead>
              <tbody>
                {ctPager.pageRows.map((d) => (
                  <Fragment key={d.id}>
                    <tr>
                      <td>
                        <strong>{d.company_doc_no ?? 'Draft'}</strong>
                        <br />
                        <span className="gv-muted">{[d.branch_serial_no, fmtDate(d.doc_date)].filter(Boolean).join(' · ')}</span>
                        {d.corrects_document_id && <><br /><span className="gv-muted">Transfer back (corrects an earlier transfer)</span></>}
                      </td>
                      <td><strong>{d.from_counter_name}</strong> → <strong>{d.to_counter_name}</strong></td>
                      <td>
                        {ctShowDeleted
                          ? <DeletedBadge />
                          : d.status === 'posted'
                            ? <ToneBadge tone="ok">Posted</ToneBadge>
                            : <ToneBadge tone="muted">Draft</ToneBadge>}
                      </td>
                      <td className="gv-num">{fmtGold(d.gold_weight)}</td>
                      <td className="gv-num">{fmtRs(d.cash_amount)}</td>
                      <td>
                        {ctDeletingId === d.id ? (
                          <InlineDeleteConfirm
                            impact={`Delete this draft — gold ${fmtGold(d.gold_weight)} g, cash Rs ${fmtRs(d.cash_amount)}, ${d.from_counter_name} → ${d.to_counter_name}. Nothing has posted, so no counter balances change.`}
                            reason={ctDeleteReason}
                            onReasonChange={setCtDeleteReason}
                            onConfirm={() => void doCtDelete(d.id)}
                            onCancel={() => setCtDeletingId(null)}
                            busy={busy}
                            reasonLabel="Delete reason"
                          />
                        ) : (
                          <ActionStack>
                            <ActionButton action="details" onClick={() => { setCtDetailsId(d.id); setCtView(d); setCtPostConfirm(null); }}>
                              Details
                            </ActionButton>
                            {ctActions(d)}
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

      {ctDetailsDoc && (
        <DetailsDialog
          title={ctDetailsDoc.company_doc_no ?? 'Draft'}
          badge={ctShowDeleted
            ? <DeletedBadge />
            : ctDetailsDoc.status === 'posted'
              ? <ToneBadge tone="ok">Posted</ToneBadge>
              : <ToneBadge tone="muted">Draft</ToneBadge>}
          onClose={() => setCtDetailsId(null)}
          actions={ctActions(ctDetailsDoc)}
        >
                        {ctShowDeleted ? (
                          <div style={{ display: 'flex', gap: '0.5rem 1.25rem', flexWrap: 'wrap' }}>
                            <span><span className="gv-muted">From → To counter: </span>{ctDetailsDoc.from_counter_name} → {ctDetailsDoc.to_counter_name}</span>
                            <span><span className="gv-muted">Date: </span>{fmtDate(ctDetailsDoc.doc_date)}</span>
                            <span><span className="gv-muted">Gold: </span>{fmtGold(ctDetailsDoc.gold_weight)} g</span>
                            <span><span className="gv-muted">Cash: </span>Rs {fmtRs(ctDetailsDoc.cash_amount)}</span>
                            {ctDetailsDoc.delete_reason && <span><span className="gv-muted">Delete reason: </span>{ctDetailsDoc.delete_reason}</span>}
                          </div>
                        ) : ctView && ctView.id === ctDetailsDoc.id ? (
                          <>
<p className="gv-muted" style={{ margin: '0.35rem 0' }}>
            {ctView.status === 'posted'
              ? <>Company document no. {ctView.company_doc_no ?? '—'} · Branch serial {ctView.branch_serial_no ?? '—'}</>
              : 'Draft — numbers are assigned on posting.'}
            {ctView.corrects_document_id && <> · This transfer corrects an earlier counter transfer (transfer back)</>}
          </p>
          <p style={{ margin: '0.5rem 0 0' }}>
            Gold: <strong>{fmtGold(ctView.gold_weight)} g</strong> · Cash: <strong>Rs {fmtRs(ctView.cash_amount)}</strong>
          </p>
          {ctView.narration && <p style={{ margin: '0.5rem 0 0' }}>Narration: {ctView.narration}</p>}
                          </>
                        ) : (
                          <WaitState size="md" />
                        )}
        </DetailsDialog>
      )}

      {/* counter post confirmation pop-up (rule 14) */}
      {ctPostConfirm && (
        <ConfirmDialog title="Post this counter transfer?" onCancel={() => setCtPostConfirm(null)}>
          <p style={{ margin: '0.25rem 0' }}>
            <strong>{ctPostConfirm.from_counter_name} → {ctPostConfirm.to_counter_name}</strong> · Date: <strong>{fmtDate(ctPostConfirm.doc_date)}</strong> ·{' '}
            Gold: <strong>{fmtGold(ctPostConfirm.gold_weight)} g</strong> · Cash: <strong>Rs {fmtRs(ctPostConfirm.cash_amount)}</strong>
          </p>
          <p className="gv-muted" style={{ margin: '0.25rem 0' }}>
            A posted counter transfer cannot be edited or returned — correct it with a new transfer back.
          </p>
          <div className="gv-dialog-actions" style={{ marginTop: '0.75rem' }}>
            <button className="gv-btn-secondary" disabled={busy} onClick={() => setCtPostConfirm(null)}>Cancel</button>
            <button data-hotkey="post" className="gv-btn" style={{ width: 'auto' }} disabled={busy} onClick={doCtPost}>{busy ? <><VaultWheel size="sm" /> Posting…</> : 'Confirm post'}</button>
          </div>
        </ConfirmDialog>
      )}

      {/* counter restore confirmation pop-up (rule 14) */}
      {ctRestoreConfirm && (
        <ConfirmAction
          title="Restore this counter transfer?"
          impact={(
            <>
              <strong>{ctRestoreConfirm.from_counter_name} → {ctRestoreConfirm.to_counter_name}</strong> · Date: <strong>{fmtDate(ctRestoreConfirm.doc_date)}</strong> ·{' '}
              Gold: <strong>{fmtGold(ctRestoreConfirm.gold_weight)} g</strong> · Cash: <strong>Rs {fmtRs(ctRestoreConfirm.cash_amount)}</strong>
              {ctRestoreConfirm.delete_reason && <> · Delete reason: {ctRestoreConfirm.delete_reason}</>}
            </>
          )}
          confirmLabel="Restore"
          busyLabel="Restoring…"
          busy={busy}
          onConfirm={() => { void (async () => { await restoreCt(ctRestoreConfirm.id); setCtRestoreConfirm(null); })(); }}
          onCancel={() => setCtRestoreConfirm(null)}
        />
      )}
      </div>
    </div>
  );
}
