'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';
import { usePageShortcuts } from '@/components/use-page-shortcuts';
import { ShortcutStrip, entryStripKeys } from '@/components/shortcut-strip';
import { RecordTabs, type RecordTabKey } from '@/components/record-tabs';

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
interface CounterRow { id: string; branch_id: string; name: string; open_session_id: string | null; opened_at: string | null }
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

const selectStyle: React.CSSProperties = { padding: '0.55rem 0.7rem', border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)', width: '100%', background: 'var(--gv-surface)' };
const badgeStyle: React.CSSProperties = { display: 'inline-block', fontSize: '0.8rem', padding: '0.1rem 0.55rem', border: '1px solid var(--gv-line)', borderRadius: '999px' };

function fmtDate(s: string | null | undefined): string {
  if (!s) return '—';
  const d = new Date(`${String(s).slice(0, 10)}T00:00:00`);
  return Number.isNaN(d.getTime()) ? String(s).slice(0, 10) : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}
function fmtGold(v: string | number): string {
  return Number(v).toLocaleString('en-PK', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
}
function fmtRs(v: string | number): string {
  return Number(v).toLocaleString('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function today(): string {
  return new Date().toLocaleDateString('en-CA');
}
function parseNum(v: string): number | null {
  const t = v.trim();
  if (t === '') return null;
  return Number(t);
}
/** Round half-up to 2dp for the amount-equivalent preview (server rounds half-even on exact decimals). */
function round2(v: number): number {
  return Math.round((v + Number.EPSILON) * 100) / 100;
}

export default function ExpensesPage() {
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
  const [deletingType, setDeletingType] = useState<string | null>(null);
  const [typeReason, setTypeReason] = useState('');

  // view / confirm state
  const [view, setView] = useState<DocRow | null>(null);
  const [postConfirm, setPostConfirm] = useState<DocRow | null>(null);
  const [returnFor, setReturnFor] = useState<DocRow | null>(null);
  const [returnDate, setReturnDate] = useState(today());
  const [returnSessionId, setReturnSessionId] = useState('');
  const [returnNarration, setReturnNarration] = useState('');
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteReason, setDeleteReason] = useState('');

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
        if (profile.branches[0]) setFBranchId((cur) => cur || profile.branches[0].id);
      } catch (err: any) { fail(err.message); }
      try { setCounters(await api<CounterRow[]>('/counters')); } catch (err: any) { fail(err.message); }
      loadTypes();
    })();
  }, [fail, loadTypes]);

  const reload = useCallback(async () => {
    await loadDocs();
    if (showDeleted) await loadDeleted();
    try { setCounters(await api<CounterRow[]>('/counters')); } catch { /* keep stale picker on a refresh hiccup */ }
  }, [loadDocs, loadDeleted, showDeleted]);

  const branchName = useMemo(() => {
    const m = new Map(branches.map((b) => [b.id, `${b.name} (${b.code})`]));
    return (id: string) => m.get(id) ?? '—';
  }, [branches]);
  const docText = (d: DocRow) => [d.company_doc_no ?? '', d.branch_serial_no ?? '', d.doc_date, branchName(d.branch_id), d.expense_type_name ?? '', d.description ?? '', d.delete_reason ?? '', d.status].join(' ');
  const docsPager = useRecordPager(docs ?? [], docText);
  const deletedPager = useRecordPager(deletedDocs ?? [], docText);
  const typesPager = useRecordPager(types);
  const deletedTypesPager = useRecordPager(deletedTypes);

  const openSessionsFor = useCallback((branchId: string) =>
    counters.filter((c) => c.branch_id === branchId && c.open_session_id), [counters]);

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
    return round2(w * r);
  }, [kind, fGoldWeight, fGoldRate]);

  function switchKind(k: Kind) {
    setKind(k);
    resetForm();
    setView(null); setPostConfirm(null); setReturnFor(null);
    setDeletingId(null);
  }

  function resetForm() {
    setEditingId(null); setEditBranchId('');
    setFDate(today()); setFTypeId(''); setFDescription('');
    setFAmount(''); setFGoldWeight(''); setFGoldRate(''); setFSessionId('');
  }

  async function openEdit(doc: DocRow) {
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
      setFSessionId(d.counter_session_id ?? '');
      setTab('create'); setView(null); setPostConfirm(null); setReturnFor(null);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err: any) { fail(err.message); }
  }

  async function openView(doc: DocRow) {
    fail('');
    try {
      setView(await api<DocRow>(`${endpoint}/${doc.id}`));
      setPostConfirm(null); setReturnFor(null);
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
      setView(null); setPostConfirm(null);
    } catch (err: any) { fail(err.message); }
  }

  function validateForm(): Record<string, unknown> | null {
    if (!editingId && !fBranchId) { fail('Choose the branch.'); return null; }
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
      setReturnFor(null);
      notify(`Return posted — Company document no. ${companyNo} · Branch serial ${serialNo}. The expense is refunded in full.`);
      await reload();
    } catch (err: any) { fail(err.message); }
    finally { setBusy(false); }
  }

  async function doDelete(id: string) {
    if (deleteReason.trim().length < 1) { fail('A delete reason is required.'); return; }
    setBusy(true); fail('');
    try {
      await api(`${endpoint}/${id}`, { method: 'DELETE', body: JSON.stringify({ reason: deleteReason.trim() }) });
      setDeletingId(null); setDeleteReason('');
      notify('Draft deleted (it can be restored from the deleted view).');
      if (editingId === id) { resetForm(); }
      await reload();
    } catch (err: any) { fail(err.message); } finally { setBusy(false); }
  }

  async function restore(id: string) {
    setBusy(true); fail(''); setNotice('');
    try {
      await api(`${endpoint}/${id}/restore`, { method: 'POST', body: '{}' });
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
      setDeletingType(null); setTypeReason('');
      notify('Expense type deleted.');
      await loadTypes();
      if (showDeletedTypes) await loadDeletedTypes();
    } catch (err: any) { fail(err.message); } finally { setBusy(false); }
  }

  async function restoreType(id: string) {
    setBusy(true); fail(''); setNotice('');
    try {
      await api(`/expense-types/${id}/restore`, { method: 'POST', body: '{}' });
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

  // ---------- keyboard scheme (REQ-139, shared hook + strip) ----------
  const formRef = useRef<HTMLFormElement>(null);
  const branchRef = useRef<HTMLSelectElement>(null);
  const dateRef = useRef<HTMLInputElement>(null);
  const typeRef = useRef<HTMLSelectElement>(null);
  const sessionRef = useRef<HTMLSelectElement>(null);
  const amountRef = useRef<HTMLInputElement>(null);
  const goldWeightRef = useRef<HTMLInputElement>(null);
  const goldRateRef = useRef<HTMLInputElement>(null);
  const descRef = useRef<HTMLInputElement>(null);

  function enterTo(next: React.RefObject<HTMLElement | null>) {
    return (e: React.KeyboardEvent) => {
      if (e.key === 'Enter') { e.preventDefault(); next.current?.focus(); }
    };
  }

  usePageShortcuts({
    onSave: tab === 'create' ? () => formRef.current?.requestSubmit() : undefined,
    saveEnabled: !busy,
    onF8: tab === 'create' ? () => { (editingId ? dateRef : branchRef).current?.focus(); } : undefined,
  });

  return (
    <div>
      <h1 style={{ marginTop: 0 }}>Expenses</h1>
      {error && <p className="gv-error">{error}</p>}
      {notice && <p style={{ color: 'var(--gv-accent)' }}>{notice}</p>}

      {/* ---------- kind toggle + filters ---------- */}
      <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap', marginBottom: '1rem' }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem' }}>
          {(Object.keys(KIND_LABEL) as Kind[]).map((k) => (
            <button
              key={k}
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

      {/* ---------- Create tab: create / edit panel (kept mounted so the
          in-progress form survives tab switches) ---------- */}
      <div style={{ display: tab === 'create' ? undefined : 'none' }}>
        <form ref={formRef} onSubmit={saveDraft} className="gv-card" style={{ padding: '1.25rem', marginBottom: '1.25rem' }}>
          <h3 style={{ marginTop: 0 }}>{editingId ? `Edit draft — ${KIND_LABEL[kind]}` : `New ${KIND_LABEL[kind]}`}</h3>
          <ShortcutStrip keys={entryStripKeys({ f8Label: 'First field', enterLabel: 'Next field', escLabel: null })} />
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(16rem, 100%), 1fr))', gap: '0 1rem' }}>
            {!editingId && (
              <div className="gv-field">
                <label>Branch</label>
                <select ref={branchRef} value={fBranchId} onChange={(e) => { setFBranchId(e.target.value); setFSessionId(''); }} style={selectStyle}
                  onKeyDown={enterTo(dateRef)}>
                  <option value="">Select branch…</option>
                  {branches.map((b) => <option key={b.id} value={b.id}>{b.name} ({b.code})</option>)}
                </select>
              </div>
            )}
            {editingId && (
              <div className="gv-field">
                <label>Branch</label>
                <p style={{ margin: '0.35rem 0' }}>{branchName(editBranchId)} — the branch cannot change on a draft.</p>
              </div>
            )}
            <div className="gv-field">
              <label>Date</label>
              <input ref={dateRef} type="date" required value={fDate} onChange={(e) => setFDate(e.target.value)}
                onKeyDown={enterTo(typeRef)} />
            </div>
            <div className="gv-field">
              <label>Expense type</label>
              <select ref={typeRef} value={fTypeId} onChange={(e) => setFTypeId(e.target.value)} style={selectStyle}
                onKeyDown={enterTo(effectiveSessions.length > 0 ? sessionRef : kind === 'cash' ? amountRef : goldWeightRef)}>
                <option value="">No type (uncategorised)</option>
                {types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </div>
            <div className="gv-field">
              <label>Paid from — counter session</label>
              {effectiveSessions.length > 0 ? (
                <select ref={sessionRef} value={fSessionId} onChange={(e) => setFSessionId(e.target.value)} style={selectStyle}
                  onKeyDown={enterTo(kind === 'cash' ? amountRef : goldWeightRef)}>
                  <option value="">No counter movement</option>
                  {effectiveSessions.map((c) => (
                    <option key={c.open_session_id!} value={c.open_session_id!}>{c.name} — open since {c.opened_at ? fmtDate(c.opened_at) : ''}</option>
                  ))}
                </select>
              ) : (
                <>
                  <select value="" disabled style={selectStyle}><option value="">No open session</option></select>
                  <span className="gv-muted" style={{ fontSize: '0.85rem' }}>
                    No counter session is open for this branch.
                  </span>
                </>
              )}
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(16rem, 100%), 1fr))', gap: '0 1rem' }}>
            {kind === 'cash' && (
              <>
                <div className="gv-field">
                  <label>Amount paid out (Rs)</label>
                  <input ref={amountRef} data-hotkey="received" inputMode="decimal" value={fAmount} onChange={(e) => setFAmount(e.target.value)} placeholder="0.00"
                    onKeyDown={enterTo(goldWeightRef)} />
                </div>
                <div className="gv-field">
                  <label>Gold paid out (g, optional)</label>
                  <input ref={goldWeightRef} inputMode="decimal" value={fGoldWeight} onChange={(e) => setFGoldWeight(e.target.value)} placeholder="0.000"
                    onKeyDown={enterTo(descRef)} />
                </div>
              </>
            )}
            {kind === 'gold' && (
              <>
                <div className="gv-field">
                  <label>Gold weight paid out (g)</label>
                  <input ref={goldWeightRef} inputMode="decimal" value={fGoldWeight} onChange={(e) => setFGoldWeight(e.target.value)} placeholder="0.000"
                    onKeyDown={enterTo(goldRateRef)} />
                </div>
                <div className="gv-field">
                  <label>Gold rate (Rs per gram)</label>
                  <input ref={goldRateRef} inputMode="decimal" value={fGoldRate} onChange={(e) => setFGoldRate(e.target.value)} placeholder="0.00"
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
              {busy ? 'Saving…' : editingId ? 'Save changes' : 'Create draft'}
            </button>
            <button type="button" className="gv-btn-secondary" onClick={() => { resetForm(); setTab('existing'); }}>Cancel</button>
          </div>
        </form>
      </div>

      {/* ---------- Existing tab: filters, document list, deleted view,
          post/return/view panels and the expense-types manager ---------- */}
      <div style={{ display: tab === 'existing' ? undefined : 'none' }}>
      <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap', marginBottom: '1rem' }}>
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} style={{ ...selectStyle, width: 'auto' }}>
          <option value="">All statuses</option>
          <option value="draft">Draft</option>
          <option value="posted">Posted</option>
        </select>
        <label style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', cursor: 'pointer' }}>
          <input type="checkbox" checked={showDeleted} onChange={(e) => setShowDeleted(e.target.checked)} /> Show deleted
        </label>
      </div>

      {/* ---------- document list ---------- */}
      {!showDeleted && (
        <>
          {docs === null && <p className="gv-muted">Loading…</p>}
          {docs !== null && docs.length === 0 && <p className="gv-muted">No {kind} expenses match this filter yet — create the first one in the Create New Expense tab.</p>}
          {docs !== null && docs.length > 0 && (
            <div className="gv-table-wrap">
              <RecordPagerBar pager={docsPager} noun="documents" />
              <table className="gv-table">
                <thead>
                  <tr><th>Number</th><th>Date</th><th>Branch</th><th>Type</th><th>Description</th><th className="gv-num">{kind === 'cash' ? 'Amount' : 'Gold / Equivalent'}</th><th>Status</th><th></th></tr>
                </thead>
                <tbody>
                  {docsPager.pageRows.map((d) => (
                    <tr key={d.id}>
                      <td>
                        {d.status === 'posted'
                          ? <>{d.company_doc_no ?? '—'}<br /><span className="gv-muted">{d.branch_serial_no ?? ''}</span></>
                          : <span className="gv-muted">Draft</span>}
                        {d.is_return && <><br /><span className="gv-muted" style={{ fontSize: '0.85rem' }}>Return</span></>}
                      </td>
                      <td>{fmtDate(d.doc_date)}</td>
                      <td>{branchName(d.branch_id)}</td>
                      <td>{d.expense_type_name ?? <span className="gv-muted">—</span>}</td>
                      <td>{d.description ?? <span className="gv-muted">—</span>}</td>
                      <td className="gv-num">{docFigure(d)}</td>
                      <td><span style={badgeStyle}>{d.status === 'posted' ? 'Posted' : 'Draft'}</span></td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        <button className="gv-btn-secondary" onClick={() => openView(d)}>View</button>{' '}
                        {d.status === 'draft' && !d.is_return && (
                          <>
                            <button className="gv-btn-secondary" onClick={() => openEdit(d)}>Edit</button>{' '}
                            <button className="gv-btn-secondary" disabled={busy} onClick={() => { setPostConfirm(d); setView(null); setReturnFor(null); }}>Post</button>{' '}
                            {deletingId === d.id ? (
                              <>
                                <input autoFocus placeholder="Reason (required)" value={deleteReason} onChange={(e) => setDeleteReason(e.target.value)} style={{ padding: '0.4rem', border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)' }} />{' '}
                                <button className="gv-btn-secondary" disabled={busy} onClick={() => doDelete(d.id)}>Confirm delete</button>{' '}
                                <button className="gv-btn-secondary" onClick={() => setDeletingId(null)}>Cancel</button>
                              </>
                            ) : (
                              <button className="gv-btn-secondary" onClick={() => { setDeletingId(d.id); setDeleteReason(''); }}>Delete</button>
                            )}
                          </>
                        )}
                        {d.status === 'posted' && !d.is_return && (
                          <button className="gv-btn-secondary" onClick={() => openReturn(d)}>Create Return</button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {/* ---------- deleted view ---------- */}
      {showDeleted && (
        <>
          {deletedDocs === null && <p className="gv-muted">Loading…</p>}
          {deletedDocs !== null && deletedDocs.length === 0 && <p className="gv-muted">No deleted {kind} expenses.</p>}
          {deletedDocs !== null && deletedDocs.length > 0 && (
            <div className="gv-table-wrap">
              <RecordPagerBar pager={deletedPager} noun="documents" />
              <table className="gv-table">
                <thead><tr><th>Date</th><th>Type</th><th>Description</th><th className="gv-num">{kind === 'cash' ? 'Amount' : 'Gold / Equivalent'}</th><th>Delete reason</th><th></th></tr></thead>
                <tbody>
                  {deletedPager.pageRows.map((d) => (
                    <tr key={d.id}>
                      <td>{fmtDate(d.doc_date)}</td>
                      <td>{d.expense_type_name ?? <span className="gv-muted">—</span>}</td>
                      <td>{d.description ?? <span className="gv-muted">—</span>}</td>
                      <td className="gv-num">{docFigure(d)}</td>
                      <td className="gv-muted">{d.delete_reason ?? ''}</td>
                      <td><button className="gv-btn-secondary" disabled={busy} onClick={() => restore(d.id)}>Restore</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {/* ---------- post confirmation ---------- */}
      {postConfirm && (
        <div style={{ border: '1px solid var(--gv-accent)', borderRadius: 'var(--gv-radius)', padding: '1rem', marginTop: '1rem' }}>
          <h4 style={{ marginTop: 0 }}>Post this {KIND_LABEL[kind]}?</h4>
          <p style={{ margin: '0.25rem 0' }}>
            Date: <strong>{fmtDate(postConfirm.doc_date)}</strong> · Type: <strong>{postConfirm.expense_type_name ?? '—'}</strong> ·{' '}
            Value: <strong>{docFigure(postConfirm)}</strong> · Paid from: <strong>{sessionLabel(postConfirm.counter_session_id)}</strong>
          </p>
          <p className="gv-muted" style={{ margin: '0.25rem 0' }}>
            Posting cannot be undone — a mistake is corrected with the paired Return ({RETURN_LABEL[kind]}).
          </p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginTop: '0.75rem' }}>
            <button data-hotkey="post" className="gv-btn" style={{ width: 'auto' }} disabled={busy} onClick={doPost}>{busy ? 'Posting…' : 'Confirm post'}</button>
            <button className="gv-btn-secondary" disabled={busy} onClick={() => setPostConfirm(null)}>Cancel</button>
          </div>
        </div>
      )}

      {/* ---------- return panel ---------- */}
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
              <input type="date" value={returnDate} onChange={(e) => setReturnDate(e.target.value)} />
            </div>
            <div className="gv-field">
              <label>Refund into — counter session</label>
              {returnSessions.length > 0 ? (
                <select value={returnSessionId} onChange={(e) => setReturnSessionId(e.target.value)} style={selectStyle}>
                  <option value="">No counter movement</option>
                  {returnSessions.map((c) => (
                    <option key={c.open_session_id!} value={c.open_session_id!}>{c.name} — open since {c.opened_at ? fmtDate(c.opened_at) : ''}</option>
                  ))}
                </select>
              ) : (
                <>
                  <select value="" disabled style={selectStyle}><option value="">No open session</option></select>
                  <span className="gv-muted" style={{ fontSize: '0.85rem' }}>
                    No counter session is open for this branch.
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
            <button className="gv-btn" style={{ width: 'auto' }} disabled={busy} onClick={doReturn}>{busy ? 'Posting return…' : 'Confirm — post the Return'}</button>
            <button className="gv-btn-secondary" disabled={busy} onClick={() => setReturnFor(null)}>Cancel</button>
          </div>
        </div>
      )}

      {/* ---------- view panel ---------- */}
      {view && (
        <div style={{ border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)', padding: '1rem', marginTop: '1rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'start', flexWrap: 'wrap', gap: '0.5rem' }}>
            <h4 style={{ margin: 0 }}>
              {KIND_LABEL[kind]}{view.is_return ? ' — Return' : ''} · {fmtDate(view.doc_date)} · {view.status === 'posted' ? 'Posted' : 'Draft'}
            </h4>
            <button className="gv-btn-secondary" onClick={() => setView(null)}>Close</button>
          </div>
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
          {view.status === 'draft' && !view.is_return && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginTop: '0.75rem' }}>
              <button className="gv-btn-secondary" onClick={() => openEdit(view)}>Edit draft</button>
              <button className="gv-btn-secondary" disabled={busy} onClick={() => { setPostConfirm(view); setView(null); }}>Post</button>
            </div>
          )}
          {view.status === 'posted' && !view.is_return && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginTop: '0.75rem' }}>
              <button className="gv-btn-secondary" onClick={() => openReturn(view)}>Create Return</button>
            </div>
          )}
        </div>
      )}

      {/* ---------- expense types manager ---------- */}
      <div className="gv-card" style={{ padding: '1.25rem', marginTop: '1.25rem' }}>
        <h3 style={{ marginTop: 0 }}>Expense types</h3>
        {types.length === 0 && <p className="gv-muted">No expense types yet.</p>}
        {types.length > 0 && (
          <div className="gv-table-wrap">
            <RecordPagerBar pager={typesPager} noun="types" />
          <table className="gv-table" style={{ marginBottom: '0.75rem' }}>
            <tbody>
              {typesPager.pageRows.map((t) => (
                <tr key={t.id}>
                  <td>
                    {renamingType === t.id
                      ? <input autoFocus value={renameTypeText} onChange={(e) => setRenameTypeText(e.target.value)} style={{ padding: '0.4rem', border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)' }} />
                      : t.name}
                  </td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    {renamingType === t.id ? (
                      <><button className="gv-btn-secondary" disabled={busy} onClick={() => renameType(t.id)}>Save</button>{' '}<button className="gv-btn-secondary" onClick={() => setRenamingType(null)}>Cancel</button></>
                    ) : deletingType === t.id ? (
                      <>
                        <input autoFocus placeholder="Reason (required)" value={typeReason} onChange={(e) => setTypeReason(e.target.value)} style={{ padding: '0.4rem', border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)' }} />{' '}
                        <button className="gv-btn-secondary" disabled={busy} onClick={() => deleteType(t.id)}>Confirm delete</button>{' '}
                        <button className="gv-btn-secondary" onClick={() => setDeletingType(null)}>Cancel</button>
                      </>
                    ) : (
                      <><button className="gv-btn-secondary" onClick={() => { setRenamingType(t.id); setRenameTypeText(t.name); }}>Rename</button>{' '}<button className="gv-btn-secondary" onClick={() => { setDeletingType(t.id); setTypeReason(''); }}>Delete</button></>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        )}
        <form onSubmit={addType} style={{ display: 'flex', gap: '0.5rem', alignItems: 'end', flexWrap: 'wrap' }}>
          <div className="gv-field" style={{ flex: '1 1 14rem', marginBottom: 0 }}>
            <label>New type name</label>
            <input value={newTypeName} onChange={(e) => setNewTypeName(e.target.value)} placeholder="e.g. Rent" />
          </div>
          <button className="gv-btn" type="submit" disabled={busy} style={{ width: 'auto' }}>{busy ? 'Adding…' : 'Add type'}</button>
        </form>
        <label style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', marginTop: '0.85rem', cursor: 'pointer' }}>
          <input type="checkbox" checked={showDeletedTypes} onChange={(e) => setShowDeletedTypes(e.target.checked)} /> Show deleted
        </label>
        {showDeletedTypes && (
          deletedTypes.length === 0
            ? <p className="gv-muted" style={{ marginBottom: 0 }}>No deleted expense types.</p>
            : (
              <div className="gv-table-wrap">
                <RecordPagerBar pager={deletedTypesPager} noun="types" />
              <table className="gv-table" style={{ marginTop: '0.5rem' }}>
                <tbody>
                  {deletedTypesPager.pageRows.map((t) => (
                    <tr key={t.id}>
                      <td>{t.name}</td>
                      <td className="gv-muted">{t.delete_reason ?? ''}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        <button className="gv-btn-secondary" disabled={busy} onClick={() => restoreType(t.id)}>Restore</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            )
        )}
      </div>
      </div>
    </div>
  );
}
