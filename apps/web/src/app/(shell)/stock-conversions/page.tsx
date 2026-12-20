'use client';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { NO_BRANCH_MESSAGE, preferredBranchId, type MeBranchInfo } from '@/lib/assigned-branch';
import { useRecordPager, RecordPagerBar } from '@/components/record-pager';
import { ListExportButtons } from '@/components/list-export-buttons';
import {
  ActionButton, ActionStack, ConfirmAction, ConfirmDialog, DeletedBadge, DetailsDialog,
  InlineDeleteConfirm, ListEmpty, ListLoading,
  ShowDeletedToggle, ToneBadge,
} from '@/components/record-actions';
import { RecordTabs, type RecordTabKey } from '@/components/record-tabs';
import { SummaryStrip } from '@/components/summary-strip';
import { PrintButton } from '@/components/print-button';
import { usePageShortcuts } from '@/components/use-page-shortcuts';
import { ShortcutStrip } from '@/components/shortcut-strip';
import { EmployeeGuide, useExistingShortcuts } from '@/components/employee-shortcuts';
import { NumericInput } from '@/components/numeric-input';
import { SearchSelect } from '@/components/search-select';
import { numericFieldErrors } from '@/lib/numeric';
import { VaultWheel, WaitState } from '@/components/vault-wheel';

// Stock Conversion (SC / SCR) — spec section 5, generalized by decision 24.
// One document carries TWO line sets in a single branch: OUT lines (stock
// leaving products) and IN lines (stock entering products) — one-to-one,
// one-to-many, many-to-one and many-to-many are all the same shape. The two
// sides do NOT have to balance: melting loss, wastage and refining charges
// are legitimate differences, and the document records what actually
// happened. Posting aggregates the movements per product (a product on both
// sides, or on several lines, nets into one stock delta). No counter and no
// party balance is touched. Posted documents are never edited — correction
// is the paired Return (SCR), which copies both line sets and negates them.
//
// The list endpoint returns document headers only (no line totals), so the
// list shows — for the totals; the View and Post panels load the detail,
// which carries both line sets and the per-set totals.
//
// Two tabs (owner rule, 10 Dec 2026): Create New Stock Conversion /
// Existing Stock Conversions; the page opens on Create and both panels
// stay mounted (display:none) so an in-progress form survives switching.

interface Branch { id: string; name: string; code: string; is_opened: boolean }
interface ProductOpt { id: string; name: string; sku: string | null }

interface DocRow {
  id: string;
  branch_id: string;
  company_doc_no: string | null;
  branch_serial_no: string | null;
  doc_date: string;
  status: string;
  narration: string | null;
  is_return: boolean;
  original_document_id: string | null;
  deleted_at?: string | null;
  delete_reason?: string | null;
  out_weight?: string;
  in_weight?: string;
}
interface ScLineRow {
  id?: string;
  product_id: string;
  product_name?: string;
  product_sku?: string | null;
  qty: string;
  weight: string;
}
interface DocDetail extends DocRow {
  outLines: ScLineRow[];
  inLines: ScLineRow[];
  totals: { out_qty: string; out_weight: string; in_qty: string; in_weight: string };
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
const cellInput: React.CSSProperties = { padding: '0.4rem', border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)', width: '100%' };

function fmtDate(s: string | null | undefined): string {
  if (!s) return '—';
  const d = new Date(`${String(s).slice(0, 10)}T00:00:00`);
  return Number.isNaN(d.getTime()) ? String(s).slice(0, 10) : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}
function fmtQty(v: string | number): string {
  return Number(v).toLocaleString('en-PK', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
}
function fmtGold(v: string | number): string {
  return Number(v).toLocaleString('en-PK', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
}
function today(): string {
  return new Date().toLocaleDateString('en-CA');
}
function parseNum(v: string): number | null {
  const t = v.trim();
  if (t === '') return null;
  return Number(t);
}

let lineKey = 0;
function blankLine(): EditLine {
  lineKey += 1;
  return { key: lineKey, productId: '', qty: '', weight: '' };
}

export default function StockConversionsPage() {
  const { markPickerInvalid, pickerError, pickerErrorKeys } = usePickerInvalid();
  const [branches, setBranches] = useState<Branch[]>([]);
  const [products, setProducts] = useState<ProductOpt[]>([]);
  const [docs, setDocs] = useState<DocRow[] | null>(null);
  const [deletedDocs, setDeletedDocs] = useState<DocRow[] | null>(null);
  const [statusFilter, setStatusFilter] = useState('');
  const [showDeleted, setShowDeleted] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<RecordTabKey>('create');

  // form state (preserved across tab switches)
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editBranchId, setEditBranchId] = useState('');
  const [fBranchId, setFBranchId] = useState('');
  const [fDate, setFDate] = useState(today());
  const [fNarration, setFNarration] = useState('');
  const [outLines, setOutLines] = useState<EditLine[]>([blankLine()]);
  const [inLines, setInLines] = useState<EditLine[]>([blankLine()]);

  // view / confirm state
  const [view, setView] = useState<DocDetail | null>(null);
  const [detailsId, setDetailsId] = useState<string | null>(null);
  const [postConfirm, setPostConfirm] = useState<DocDetail | null>(null);
  const [returnFor, setReturnFor] = useState<DocDetail | null>(null);
  const [returnDate, setReturnDate] = useState(today());
  const [returnNarration, setReturnNarration] = useState('');
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteReason, setDeleteReason] = useState('');
  const [restoring, setRestoring] = useState<DocRow | null>(null);
  const [cancelFormConfirm, setCancelFormConfirm] = useState(false);

  const fail = useCallback((msg: string) => { setNotice(''); setError(msg); }, []);
  const notify = useCallback((msg: string) => { setError(''); setNotice(msg); }, []);

  const loadDocs = useCallback(async () => {
    try {
      const params = new URLSearchParams();
      if (statusFilter) params.set('status', statusFilter);
      const qs = params.toString();
      setDocs(await api<DocRow[]>(`/stock-conversions${qs ? `?${qs}` : ''}`));
    } catch (err: any) { fail(err.message); }
  }, [statusFilter, fail]);

  const loadDeleted = useCallback(async () => {
    try {
      setDeletedDocs(await api<DocRow[]>('/stock-conversions?deleted=1'));
    } catch (err: any) { fail(err.message); }
  }, [fail]);

  useEffect(() => { loadDocs(); }, [loadDocs]);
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
      try { setProducts(await api<ProductOpt[]>('/products?picker=1&limit=200')); } catch (err: any) { (/Missing right/.test(err.message ?? '') ? undefined : fail(err.message)); }
    })();
  }, [fail]);

  const reload = useCallback(async () => {
    await loadDocs();
    if (showDeleted) await loadDeleted();
    try { setProducts(await api<ProductOpt[]>('/products?picker=1&limit=200')); } catch { /* keep stale picker on a refresh hiccup */ }
  }, [loadDocs, loadDeleted, showDeleted]);

  const branchName = useMemo(() => {
    const m = new Map(branches.map((b) => [b.id, `${b.name} (${b.code})`]));
    return (id: string) => m.get(id) ?? '—';
  }, [branches]);

  const docText = useCallback((d: DocRow) => [
    d.company_doc_no ?? '', d.branch_serial_no ?? '', fmtDate(d.doc_date), branchName(d.branch_id),
    d.narration ?? '', d.out_weight ?? '', d.in_weight ?? '', d.status, d.is_return ? 'Return' : '',
    d.delete_reason ?? '',
  ].join(' '), [branchName]);
  const shownDocs = showDeleted ? deletedDocs : docs;
  const docsPager = useRecordPager(shownDocs ?? [], docText);

  const setTotals = useCallback((lines: EditLine[]) => {
    let qty = 0; let weight = 0; let valid = true;
    for (const l of lines) {
      const q = parseNum(l.qty); const w = parseNum(l.weight);
      if ((q !== null && Number.isNaN(q)) || (w !== null && Number.isNaN(w))) valid = false;
      qty += q ?? 0; weight += w ?? 0;
    }
    return { qty, weight, valid };
  }, []);
  const outTotals = useMemo(() => setTotals(outLines), [outLines, setTotals]);
  const inTotals = useMemo(() => setTotals(inLines), [inLines, setTotals]);

  function resetForm() {
    setEditingId(null); setEditBranchId('');
    setFDate(today()); setFNarration('');
    setOutLines([blankLine()]); setInLines([blankLine()]);
  }

  function toEditLines(rows: ScLineRow[]): EditLine[] {
    return rows.map((r) => {
      lineKey += 1;
      return { key: lineKey, productId: r.product_id, qty: String(r.qty), weight: String(r.weight), saved: true };
    });
  }

  async function openEdit(doc: DocRow) {
    setDetailsId(null);
    fail(''); setNotice('');
    try {
      const d = await api<DocDetail>(`/stock-conversions/${doc.id}`);
      setEditingId(d.id); setEditBranchId(d.branch_id);
      setFDate(String(d.doc_date).slice(0, 10));
      setFNarration(d.narration ?? '');
      setOutLines(toEditLines(d.outLines));
      setInLines(toEditLines(d.inLines));
      setView(null); setPostConfirm(null); setReturnFor(null);
      setTab('create');
    } catch (err: any) { fail(err.message); }
  }

  async function toggleDetails(doc: DocRow) {
    setDetailsId(doc.id);
    if (showDeleted) return;
    fail('');
    try {
      setView(await api<DocDetail>(`/stock-conversions/${doc.id}`));
      setPostConfirm(null); setReturnFor(null);
    } catch (err: any) { fail(err.message); }
  }

  async function openPostConfirm(doc: DocRow) {
    fail(''); setNotice('');
    try {
      // The list carries no line totals, so the confirmation loads the detail.
      setPostConfirm(await api<DocDetail>(`/stock-conversions/${doc.id}`));
      setReturnFor(null);
    } catch (err: any) { fail(err.message); }
  }

  async function openReturn(doc: DocRow) {
    fail(''); setNotice('');
    try {
      const d = await api<DocDetail>(`/stock-conversions/${doc.id}`);
      setReturnFor(d);
      setReturnDate(today());
      setReturnNarration('');
      setDetailsId(null);
      setView(null); setPostConfirm(null);
    } catch (err: any) { fail(err.message); }
  }

  function updateLine(setter: React.Dispatch<React.SetStateAction<EditLine[]>>, key: number, patch: Partial<EditLine>) {
    setter((rows) => rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  }
  const [lineDelete, setLineDelete] = useState<{ which: 'out' | 'in'; key: number; puzzle: MathsPuzzle | null } | null>(null);
  const [puzzleAnswer, setPuzzleAnswer] = useState('');
  const [puzzleError, setPuzzleError] = useState('');
  function requestDeleteLine(which: 'out' | 'in', line: EditLine) {
    setPuzzleAnswer(''); setPuzzleError('');
    setLineDelete({ which, key: line.key, puzzle: line.saved ? newMathsPuzzle() : null });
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
    const setter = lineDelete.which === 'out' ? setOutLines : setInLines;
    setter((rows) => {
      const next = rows.filter((r) => r.key !== lineDelete.key);
      return next.length > 0 ? next : [blankLine()];
    });
    setLineDelete(null); setPuzzleAnswer(''); setPuzzleError('');
  }
  function focusLineProduct(which: 'out' | 'in', key: number) {
    const input = document.querySelector<HTMLInputElement>(`tr[data-gv-line="${which}:${key}"] input`);
    input?.focus(); input?.select();
  }

  function validateLineSet(lines: EditLine[], label: string): { productId: string; qty: string; weight: string }[] | null {
    const out: { productId: string; qty: string; weight: string }[] = [];
    for (const [i, l] of lines.entries()) {
      if (!l.productId) { fail(`Choose the product on ${label} line ${i + 1} (or remove the line).`); return null; }
      const q = parseNum(l.qty); const w = parseNum(l.weight);
      if ((q !== null && Number.isNaN(q)) || (w !== null && Number.isNaN(w))) {
        fail(`The qty/weight on ${label} line ${i + 1} is not a number.`);
        return null;
      }
      if ((q ?? 0) < 0 || (w ?? 0) < 0) {
        fail(`${label} line ${i + 1}: quantity and weight cannot be negative.`);
        return null;
      }
      if (q !== null && !Number.isInteger(q)) {
        fail(`${label} line ${i + 1}: the quantity must be a whole number.`);
        return null;
      }
      if ((q ?? 0) === 0 && (w ?? 0) === 0) {
        fail(`${label} line ${i + 1} moves nothing — enter a qty or a weight, or remove the line.`);
        return null;
      }
      out.push({ productId: l.productId, qty: String(q ?? 0), weight: String(w ?? 0) });
    }
    if (out.length === 0) { fail(`A stock conversion needs at least one ${label} line.`); return null; }
    return out;
  }

  function validateForm(): Record<string, unknown> | null {
    { const numErrs = numericFieldErrors(); if (numErrs.length) { fail(numErrs.join(' ')); return null; } }
    if (pickerErrorKeys([...outLines.map((l) => `form:out-${l.key}`), ...inLines.map((l) => `form:in-${l.key}`)])) { fail('A search field has typed text that is not selected from the list. Select it from the list, or clear it, before saving.'); return null; }
    if (!editingId && !fBranchId) { fail(NO_BRANCH_MESSAGE); return null; }
    if (!fDate) { fail('Choose the document date.'); return null; }
    if (fDate > today()) { fail('The document date cannot be in the future.'); return null; }
    const out = validateLineSet(outLines, 'OUT');
    if (!out) return null;
    const inn = validateLineSet(inLines, 'IN');
    if (!inn) return null;
    const body: Record<string, unknown> = {
      docDate: fDate,
      narration: fNarration.trim() || undefined,
      outLines: out,
      inLines: inn,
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
        await api(`/stock-conversions/${editingId}`, { method: 'PATCH', body: JSON.stringify(body) });
        notify('Draft updated.');
      } else {
        await api('/stock-conversions', { method: 'POST', body: JSON.stringify(body) });
        notify('Draft created. It has no document number yet — numbers are assigned when it is posted.');
      }
      resetForm();
      setTab('existing');
      await reload();
    } catch (err: any) { fail(err.message); } finally { setBusy(false); }
  }

  async function doPost() {
    if (!postConfirm) return;
    setBusy(true); fail(''); setNotice('');
    try {
      const r = await api<any>(`/stock-conversions/${postConfirm.id}/post`, { method: 'POST', body: '{}' });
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
    if (!returnDate) { fail('Choose the return date.'); return; }
    setBusy(true); fail(''); setNotice('');
    try {
      const r = await api<any>(`/stock-conversions/${returnFor.id}/return`, {
        method: 'POST',
        body: JSON.stringify({ docDate: returnDate, narration: returnNarration.trim() || undefined }),
      });
      const companyNo = r.companyDocNo ?? r.company_doc_no ?? '';
      const serialNo = r.branchSerialNo ?? r.branch_serial_no ?? '';
      setReturnFor(null);
      notify(`Return posted — Company document no. ${companyNo} · Branch serial ${serialNo}. Both line sets are reversed exactly.`);
      await reload();
    } catch (err: any) { fail(err.message); }
    finally { setBusy(false); }
  }

  async function doDelete(id: string) {
    if (deleteReason.trim().length < 1) { fail('A delete reason is required.'); return; }
    setBusy(true); fail('');
    try {
      await api(`/stock-conversions/${id}`, { method: 'DELETE', body: JSON.stringify({ reason: deleteReason.trim() }) });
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
      await api(`/stock-conversions/${id}/restore`, { method: 'POST', body: '{}' });
      setDetailsId(null);
      notify('Document restored.');
      await reload();
    } catch (err: any) { fail(err.message); } finally { setBusy(false); }
  }

  // ---------- keyboard scheme (REQ-139, shared hook + strip) ----------
  const formRef = useRef<HTMLFormElement>(null);
  const dateRef = useRef<HTMLInputElement>(null);
  const narrationRef = useRef<HTMLInputElement>(null);
  const firstOutProductRef = useRef<HTMLElement | null>(null);

  function enterTo(next: React.RefObject<HTMLElement | null>) {
    return (e: React.KeyboardEvent) => {
      if (e.key === 'Enter') { e.preventDefault(); next.current?.focus(); }
    };
  }

  /** Enter inside a line table: move to the next cell in field order; on the
   *  last cell of the last row, add a line and focus its product select. */
  function lineEnter(which: 'out' | 'in') {
    return (e: React.KeyboardEvent<HTMLElement>) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      const table = e.currentTarget.closest('table');
      if (!table) return;
      const cells = Array.from(table.querySelectorAll<HTMLElement>('tbody select, tbody input'));
      const idx = cells.findIndex((c) => c === e.currentTarget || (e.currentTarget as HTMLElement).contains(c));
      const next = cells[idx + 1];
      if (next) { next.focus(); if (next instanceof HTMLInputElement) next.select(); return; }
      (which === 'out' ? setOutLines : setInLines)((rows) => [...rows, blankLine()]);
      setTimeout(() => {
        const inputs = document.querySelectorAll<HTMLElement>(`[data-line-table="${which}"] tbody tr:last-child input`);
        inputs[0]?.focus();
      }, 0);
    };
  }

  // Esc clears the line holding focus (else the first OUT line) and
  // returns focus to its Product field — Gold Cast Clear line.
  function clearFocusedLine() {
    const row = (document.activeElement as HTMLElement | null)?.closest?.('tr[data-gv-line]') as HTMLElement | null;
    const [whichRaw, keyRaw] = (row?.dataset.gvLine ?? '').split(':');
    const which: 'out' | 'in' = whichRaw === 'in' ? 'in' : 'out';
    const lines = which === 'out' ? outLines : inLines;
    const target = lines.find((l) => l.key === Number(keyRaw)) ?? lines[0];
    if (!target) return;
    (which === 'out' ? setOutLines : setInLines)((rows) =>
      rows.map((r) => (r.key === target.key ? { ...r, productId: '', qty: '', weight: '' } : r)));
    setTimeout(() => focusLineProduct(which, target.key), 0);
  }

  // Gold Cast shortcut scheme: F2 Save Record, F4 Date, F8 OUT Product,
  // Esc Clear line, Enter Next field. No party/Paid Amount here.
  usePageShortcuts({
    onSave: tab === 'create' ? () => formRef.current?.requestSubmit() : undefined,
    saveEnabled: !busy,
    onF4: tab === 'create' ? () => { dateRef.current?.focus(); dateRef.current?.select(); } : undefined,
    onF8: tab === 'create' ? () => { (firstOutProductRef.current as HTMLInputElement | null)?.focus(); (firstOutProductRef.current as HTMLInputElement | null)?.select?.(); } : undefined,
    onEsc: tab === 'create' ? clearFocusedLine : undefined,
  });

  function changeTab(next: RecordTabKey) {
    setTab(next);
    if (next === 'create') setTimeout(() => dateRef.current?.focus(), 60);
  }
  // Existing-tab keys (owner scheme): F2 New, F8 Search, Esc Clear search.
  // Inactive while the inline Return panel is open; modal pop-ups stand aside in the helper.
  useExistingShortcuts({
    active: tab === 'existing' && !returnFor,
    onNew: () => changeTab('create'),
  });

  // The record's action set (Details excluded), rendered identically
  // in the table row and in the Details pop-up footer.
  function docActions(d: DocRow) {
    return (
      <>
        {!showDeleted && <PrintButton docType="stock_conversion" id={d.id} />}
        {!showDeleted && d.status === 'draft' && !d.is_return && (
          <>
            <ActionButton action="edit" onClick={() => openEdit(d)}>
              Edit
            </ActionButton>
            <ActionButton action="post" disabled={busy} onClick={() => void openPostConfirm(d)}>
              Post
            </ActionButton>
            <ActionButton action="delete" pageKey="stock_conversion" onClick={() => { setDeletingId(d.id); setDeleteReason(''); }}>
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

  const existingCount = showDeleted ? deletedDocs?.length : docs?.length;

  // Form Cancel discards entered lines, so it confirms in a pop-up first
  // (owner rule 14) — but only when there is something to lose; cancelling
  // an untouched new form goes straight back to the list.
  const formHasEntries = editingId !== null || fNarration.trim() !== ''
    || [...outLines, ...inLines].some((l) => l.productId !== '' || l.qty.trim() !== '' || l.weight.trim() !== '');
  function cancelForm() {
    resetForm();
    setTab('existing');
  }

  function lineEditor(title: string, which: 'out' | 'in', lines: EditLine[], setter: React.Dispatch<React.SetStateAction<EditLine[]>>, totals: { qty: number; weight: number }) {
    return (
      <div>
        <h4 style={{ margin: '0.75rem 0 0.5rem' }}>{title}</h4>
        <div className="gv-table-wrap">
          <table className="gv-table" data-line-table={which}>
            <thead>
              <tr><th>Product</th><th className="gv-num">Qty</th><th className="gv-num">Weight (g)</th><th></th></tr>
              <tr className="gv-gc-cart-totals">
                <th></th>
                <th className="gv-num" aria-label={`Total Qty ${fmtQty(totals.qty)}`}>{fmtQty(totals.qty)}</th>
                <th className="gv-num" aria-label={`Total Weight ${fmtGold(totals.weight)} g`}>{fmtGold(totals.weight)} g</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l, i) => (
                <tr key={l.key} data-gv-line={`${which}:${l.key}`}>
                  <td>
                    <div className="gv-field" style={{ marginBottom: 0 }} ref={which === 'out' && i === 0 ? (el) => { firstOutProductRef.current = el?.querySelector('input') ?? null; } : undefined} onKeyDown={lineEnter(which)}>
                      <SearchSelect
                        ariaLabel="Product"
                        placeholder="Select product…"
                        emptyText="No product found"
                        value={l.productId}
                        options={products.map((p) => ({ id: p.id, label: p.sku ? `${p.sku} - ${p.name}` : p.name, searchText: `${p.sku ?? ''} ${p.name}` }))}
                        onChange={(id) => updateLine(setter, l.key, { productId: id })}
                        onInvalidChange={markPickerInvalid(`form:${which}-${l.key}`)}
                      />
                    </div>
                  </td>
                  <td><NumericInput kind="qty" label="Quantity" value={l.qty} onChange={(e) => updateLine(setter, l.key, { qty: e.target.value })} placeholder="0.000" style={cellInput} onKeyDown={lineEnter(which)} /></td>
                  <td><NumericInput kind="weight" label="Weight (g)" value={l.weight} onChange={(e) => updateLine(setter, l.key, { weight: e.target.value })} placeholder="0.000" style={cellInput} onKeyDown={lineEnter(which)} /></td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <ActionButton action="edit" noEditFocus onClick={() => focusLineProduct(which, l.key)}>Edit</ActionButton>{' '}
                    <ActionButton action="delete" onClick={() => requestDeleteLine(which, l)}>Delete</ActionButton>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div style={{ marginTop: '0.5rem' }}>
          <ActionButton action="add" noSaveConfirm onClick={() => {
            const line = blankLine();
            setter((rows) => [...rows, line]);
            setTimeout(() => focusLineProduct(which, line.key), 0);
          }}>Add</ActionButton>
        </div>
      </div>
    );
  }

  function lineSetTable(title: string, rows: ScLineRow[], totalQty: string, totalWeight: string) {
    return (
      <div>
        <h5 style={{ margin: '0.75rem 0 0.35rem' }}>{title}</h5>
        <div className="gv-table-wrap">
          <table className="gv-table">
            <thead><tr><th>Product</th><th className="gv-num">Qty</th><th className="gv-num">Weight (g)</th></tr></thead>
            <tbody>
              {rows.map((l, i) => (
                <tr key={l.id ?? i}>
                  <td>{l.product_name ?? '—'}{l.product_sku ? <span className="gv-muted"> — {l.product_sku}</span> : null}</td>
                  <td className="gv-num">{fmtQty(l.qty)}</td>
                  <td className="gv-num">{fmtGold(l.weight)}</td>
                </tr>
              ))}
              {rows.length === 0 && <tr><td colSpan={3} className="gv-muted">No lines.</td></tr>}
            </tbody>
            <tfoot>
              <tr><td><strong>Total</strong></td><td className="gv-num"><strong>{fmtQty(totalQty)}</strong></td><td className="gv-num"><strong>{fmtGold(totalWeight)} g</strong></td></tr>
            </tfoot>
          </table>
        </div>
      </div>
    );
  }

  return (
    <div>
      {error && <p className="gv-error">{error}</p>}
      {notice && <p style={{ color: 'var(--gv-accent)' }}>{notice}</p>}

      <RecordTabs
        createLabel="Create New Stock Conversion"
        existingLabel={`Existing Stock Conversions${existingCount !== undefined ? ` (${existingCount})` : ''}`}
        active={tab}
        onChange={changeTab}
      />
      {tab === 'create' && (
        <ShortcutStrip bold separator=" || " keys={[
          { kbd: 'F2', label: 'Save Record' },
          { kbd: 'F4', label: 'Date' },
          { kbd: 'F8', label: 'OUT Product' },
          { kbd: 'Esc', label: 'Clear line' },
          { kbd: 'Enter', label: 'Next field' },
        ]} />
      )}
      {tab === 'existing' && <EmployeeGuide mode="existing" />}

      {/* ================= CREATE TAB ================= */}
      <div style={{ display: tab === 'create' ? undefined : 'none' }}>
        <form noValidate ref={formRef} onSubmit={saveDraft} className="gv-card" style={{ padding: '1.25rem', marginBottom: '1.25rem' }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(16rem, 100%), 1fr))', gap: '0 1rem' }}>
            <div className="gv-field">
              <label>Date</label>
              <input ref={dateRef} type="date" required value={fDate} onChange={(e) => setFDate(e.target.value)}
                onKeyDown={enterTo(narrationRef)} />
            </div>
            <div className="gv-field">
              <label>Narration</label>
              <input ref={narrationRef} value={fNarration} onChange={(e) => setFNarration(e.target.value)} placeholder="Why is this stock being converted?"
                onKeyDown={enterTo(firstOutProductRef)} />
            </div>
          </div>

          {lineEditor('OUT — stock leaving', 'out', outLines, setOutLines, outTotals)}
          {lineEditor('IN — stock entering', 'in', inLines, setInLines, inTotals)}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginTop: '0.5rem' }}>
            <button className="gv-btn" type="submit" disabled={busy} style={{ width: 'auto' }}>
              {busy ? <><VaultWheel size="sm" /> Saving…</> : editingId ? 'Save changes' : 'Create draft'}
            </button>
            <button type="button" className="gv-btn-secondary" onClick={() => (formHasEntries ? setCancelFormConfirm(true) : cancelForm())}>Cancel</button>
          </div>
        </form>
      </div>

      {/* ---------- line delete guard (Gold Cast standard) ---------- */}
      {lineDelete && (() => {
        const lines = lineDelete.which === 'out' ? outLines : inLines;
        const l = lines.find((x) => x.key === lineDelete.key);
        if (!l) return null;
        const prod = products.find((pr) => pr.id === l.productId);
        const lineText = <><strong>{lineDelete.which.toUpperCase()}</strong> — <strong>{prod?.name ?? 'blank line'}</strong>{l.qty ? <>, Qty <strong>{fmtQty(l.qty)}</strong></> : null}{l.weight ? <>, Weight <strong>{fmtGold(l.weight)} g</strong></> : null}</>;
        return (
          <ConfirmDialog
            title={lineDelete.puzzle ? 'Saved line — solve to delete' : 'Delete this line?'}
            onCancel={() => { setLineDelete(null); setPuzzleAnswer(''); setPuzzleError(''); }}
          >
            {lineDelete.puzzle ? (
              <>
                <p style={{ margin: '0 0 0.7rem' }}>This line is from the saved record: {lineText}. Solve the maths puzzle to delete it.</p>
                <div className="gv-field" style={{ marginBottom: '0.5rem' }}>
                  <label htmlFor="gv-sc-puzzle">What is {lineDelete.puzzle.a} {lineDelete.puzzle.op} {lineDelete.puzzle.b}?</label>
                  <input id="gv-sc-puzzle" aria-label="Maths puzzle answer" inputMode="numeric" autoComplete="off"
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

      {/* ================= EXISTING TAB ================= */}
      <div style={{ display: tab === 'existing' ? undefined : 'none' }}>
        {(() => {
          const rows = docs ?? [];
          const t = new Date().toLocaleDateString('en-CA'); const m = t.slice(0, 7);
          const live = rows.filter((r) => r.status !== 'draft');
          const isToday = (r: any) => String(r.doc_date).slice(0, 10) === t;
          const sum = (list: any[], f: (r: any) => number) => list.reduce((a, r) => a + (Number(f(r)) || 0), 0);
          return <SummaryStrip loading={docs === null} items={[
            { label: 'Today conversions', value: live.filter(isToday).length },
            { label: 'Today out', value: `${fmtGold(sum(live.filter(isToday), (r) => r.out_weight ?? 0))} g` },
            { label: 'Today in', value: `${fmtGold(sum(live.filter(isToday), (r) => r.in_weight ?? 0))} g`, tone: 'receive' },
            { label: 'Drafts pending', value: rows.filter((r) => r.status === 'draft').length, tone: 'edit', onClick: () => setStatusFilter('draft') },
            { label: 'This month', value: live.filter((r) => String(r.doc_date).slice(0, 7) === m).length },
            ...(showDeleted && deletedDocs?.length ? [{ label: 'Deleted', value: deletedDocs.length, tone: 'delete' as const }] : []),
          ]} />;
        })()}
        <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap', marginBottom: '1rem' }}>
          <h3 className="gv-visually-hidden">{showDeleted ? `Deleted ${'Stock Conversion'} documents` : `Existing ${'Stock Conversion'} documents`}</h3>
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
          <ListEmpty>{showDeleted ? `No deleted ${'Stock Conversion'} documents.` : `No ${'Stock Conversion'} documents match this filter yet.`}</ListEmpty>
        )}
        {shownDocs !== null && shownDocs.length > 0 && (
          <>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem 0.75rem', alignItems: 'center' }}>
              <div style={{ flex: '1 1 16rem', minWidth: 0 }}>
                <RecordPagerBar pager={docsPager} noun="documents" />
              </div>
              <ListExportButtons
                title={showDeleted ? 'Deleted Stock Conversion documents' : 'Existing Stock Conversion documents'}
                pageKey="stock_conversion"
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
                  { header: 'Narration', value: (d) => d.narration, width: 30 },
                  { header: 'Branch', value: (d) => branchName(d.branch_id), width: 24 },
                  { header: 'Status', value: (d) => showDeleted ? 'Deleted' : d.is_return ? 'Return' : d.status === 'posted' ? 'Posted' : 'Draft', width: 13 },
                  { header: 'Out (g)', value: (d) => d.out_weight ?? null, kind: 'gold', total: true, width: 15 },
                  { header: 'In (g)', value: (d) => d.in_weight ?? null, kind: 'gold', total: true, width: 15 },
                ]}
              />
            </div>
            <div className="gv-table-wrap">
              <table className="gv-table" style={{ width: '100%' }}>
                <thead>
                  <tr><th>Document</th><th>Branch</th><th>Status</th><th className="gv-num">Out (g)</th><th className="gv-num">In (g)</th><th>Action</th></tr>
                </thead>
                <tbody>
                  {docsPager.pageRows.map((d) => (
                    <Fragment key={d.id}>
                      <tr>
                        <td>
                          <strong>{d.company_doc_no ?? 'Draft'}</strong>
                          <br />
                          <span className="gv-muted">{[d.branch_serial_no, fmtDate(d.doc_date)].filter(Boolean).join(' · ')}</span>
                          {d.is_return && <><br /><span className="gv-muted">Return ({'SCR'})</span></>}
                          {d.narration ? <><br /><span className="gv-muted">{d.narration}</span></> : null}
                        </td>
                        <td><strong>{branchName(d.branch_id)}</strong></td>
                        <td>
                          {showDeleted
                            ? <DeletedBadge />
                            : d.is_return
                              ? <ToneBadge tone="muted">Return</ToneBadge>
                              : d.status === 'posted'
                                ? <ToneBadge tone="ok">Posted</ToneBadge>
                                : <ToneBadge tone="muted">Draft</ToneBadge>}
                        </td>
                        <td className="gv-num">{fmtGold(d.out_weight)}</td>
                        <td className="gv-num">{fmtGold(d.in_weight)}</td>
                        <td>
                          {deletingId === d.id ? (
                            <InlineDeleteConfirm
                              impact={`Delete this draft — out ${fmtGold(d.out_weight)} g, in ${fmtGold(d.in_weight)} g. Nothing has posted, so no stock changes.`}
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
                              <span><span className="gv-muted">Branch: </span>{branchName(detailsDoc.branch_id)}</span>
                              <span><span className="gv-muted">Date: </span>{fmtDate(detailsDoc.doc_date)}</span>
                              {detailsDoc.delete_reason && <span><span className="gv-muted">Delete reason: </span>{detailsDoc.delete_reason}</span>}
                            </div>
                          ) : view && view.id === detailsDoc.id ? (
                            <>
<p className="gv-muted" style={{ margin: '0.35rem 0' }}>
            Branch: <strong style={{ color: 'var(--gv-ink)' }}>{branchName(view.branch_id)}</strong> ·{' '}
            {view.status === 'posted'
              ? <>Company document no. {view.company_doc_no ?? '—'} · Branch serial {view.branch_serial_no ?? '—'}</>
              : 'Draft — numbers are assigned on posting.'}
            {view.is_return && <> · Return of the original document</>}
          </p>
          {lineSetTable('OUT — stock leaving', view.outLines, view.totals.out_qty, view.totals.out_weight)}
          {lineSetTable('IN — stock entering', view.inLines, view.totals.in_qty, view.totals.in_weight)}
          <p style={{ margin: '0.5rem 0 0' }}>
            Net weight change: {fmtGold(Number(view.totals.in_weight) - Number(view.totals.out_weight))} g
            <span className="gv-muted"> — a negative figure is metal lost in the conversion; expected, not an error.</span>
          </p>
          {view.narration && <p style={{ margin: '0.5rem 0 0' }}>Narration: {view.narration}</p>}
                            </>
                          ) : (
                            <WaitState size="md" />
                          )}
          </DetailsDialog>
        )}

      {/* ---------- return panel ---------- */}
      {returnFor && (
        <div style={{ border: '1px solid var(--gv-accent)', borderRadius: 'var(--gv-radius)', padding: '1rem', marginTop: '1rem' }}>
          <h4 style={{ marginTop: 0 }}>Create the Return for {returnFor.company_doc_no ?? 'this document'}?</h4>
          <p style={{ margin: '0.25rem 0' }}>
            The Return (SCR) <strong>fully reverses</strong> this conversion — both line sets
            (out {fmtGold(returnFor.totals.out_weight)} g · in {fmtGold(returnFor.totals.in_weight)} g). The original stays posted.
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

      {/* ---------- confirmation pop-ups (owner rule 14) ---------- */}
      {postConfirm && (
        <ConfirmDialog title="Post this Stock Conversion?" onCancel={() => { if (!busy) setPostConfirm(null); }}>
          <p style={{ margin: '0 0 0.5rem' }}>
            Branch: <strong>{branchName(postConfirm.branch_id)}</strong> · Date: <strong>{fmtDate(postConfirm.doc_date)}</strong> ·{' '}
            Out: <strong>{fmtQty(postConfirm.totals.out_qty)} pcs · {fmtGold(postConfirm.totals.out_weight)} g</strong> ·{' '}
            In: <strong>{fmtQty(postConfirm.totals.in_qty)} pcs · {fmtGold(postConfirm.totals.in_weight)} g</strong>
          </p>
          <p className="gv-muted" style={{ margin: '0 0 0.9rem' }}>
            Posting cannot be undone — a mistake is corrected with the paired Return (SCR).
          </p>
          <div className="gv-dialog-actions">
            <button className="gv-btn-secondary" disabled={busy} onClick={() => setPostConfirm(null)}>Cancel</button>
            {/* data-hotkey="post" keeps the shell's F2 click working on the open pop-up. */}
            <button data-hotkey="post" className="gv-btn" style={{ width: 'auto' }} disabled={busy} onClick={doPost}>{busy ? <><VaultWheel size="sm" /> Posting…</> : 'Confirm post'}</button>
          </div>
        </ConfirmDialog>
      )}

      {restoring && (
        <ConfirmAction
          title="Confirm restore"
          impact={<>{restoring.company_doc_no ?? 'Draft'} · {fmtDate(restoring.doc_date)} · {branchName(restoring.branch_id)} — out {fmtGold(restoring.out_weight ?? 0)} g, in {fmtGold(restoring.in_weight ?? 0)} g.</>}
          confirmLabel="Restore"
          busyLabel="Restoring…"
          busy={busy}
          onConfirm={() => { const id = restoring.id; void restore(id).then(() => setRestoring(null)); }}
          onCancel={() => { if (!busy) setRestoring(null); }}
        />
      )}

      {cancelFormConfirm && (
        <ConfirmAction
          title={editingId ? 'Discard changes?' : 'Discard this Stock Conversion?'}
          impact={<>OUT {fmtGold(outTotals.weight)} g · IN {fmtGold(inTotals.weight)} g</>}
          confirmLabel="Discard"
          onConfirm={() => { setCancelFormConfirm(false); cancelForm(); }}
          onCancel={() => setCancelFormConfirm(false)}
        />
      )}
    </div>
  );
}
