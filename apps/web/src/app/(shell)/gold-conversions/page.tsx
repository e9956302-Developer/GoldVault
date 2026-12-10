'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { useRecordPager, RecordPagerBar } from '@/components/record-pager';
import { RecordTabs, type RecordTabKey } from '@/components/record-tabs';
import { usePageShortcuts } from '@/components/use-page-shortcuts';
import { ShortcutStrip, entryStripKeys } from '@/components/shortcut-strip';

// Gold Conversion (CV / CVR) — spec section 5, decision 21's standalone
// utility. A conversion reclassifies a party's OWN balances at a rate: gold
// owed becomes cash owed, or the reverse. No counter is touched — nothing
// physical moves. The server completes the missing side from the rate
// (cvComplete): given gold, amount = Round(gold x rate, 2); given amount,
// gold = Round(amount / rate, 3). This form sends only the side the user
// typed, so the server's derivation is the one that is stored; the derived
// figure below is a live preview of that exact rule.
// Direction 'G' (gold -> amount): gold balance -convGold, cash +convAmount.
// Direction 'A' (amount -> gold): the inverse. Posted documents are never
// edited — correction is the paired Return (CVR), which negates the
// original's recorded deltas exactly.

interface Branch { id: string; name: string; code: string; is_opened: boolean }
interface PartyOpt { id: string; name: string; mobile: string | null; gold_balance: string; amount_balance: string }

interface DocRow {
  id: string;
  branch_id: string;
  party_id: string;
  company_doc_no: string | null;
  branch_serial_no: string | null;
  doc_date: string;
  status: string;
  direction: 'G' | 'A';
  conv_gold: string;
  conv_amount: string;
  gold_rate: string;
  narration: string | null;
  is_return: boolean;
  original_document_id: string | null;
  deleted_at?: string | null;
  delete_reason?: string | null;
}
interface DocDetail extends DocRow {
  party_name: string;
  old_gold_balance: string | null;
  old_amount_balance: string | null;
  new_gold_balance: string | null;
  new_amount_balance: string | null;
  posted_gold_delta: string | null;
  posted_amount_delta: string | null;
}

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
/** Preview rounding — the server rounds exact decimals (half-even); this mirrors the scale of cvComplete. */
function roundTo(v: number, dp: number): number {
  const f = 10 ** dp;
  return Math.round((v + Number.EPSILON) * f) / f;
}

const DIR_LABEL = { G: 'Gold → Amount', A: 'Amount → Gold' } as const;

export default function GoldConversionsPage() {
  const [branches, setBranches] = useState<Branch[]>([]);
  const [parties, setParties] = useState<PartyOpt[]>([]);
  const [docs, setDocs] = useState<DocRow[] | null>(null);
  const [deletedDocs, setDeletedDocs] = useState<DocRow[] | null>(null);
  const [statusFilter, setStatusFilter] = useState('');
  const [showDeleted, setShowDeleted] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  // tab state (two-tab record pattern; transaction pages open on Create)
  const [tab, setTab] = useState<RecordTabKey>('create');

  // form state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editBranchId, setEditBranchId] = useState('');
  const [fBranchId, setFBranchId] = useState('');
  const [fPartyId, setFPartyId] = useState('');
  const [fDate, setFDate] = useState(today());
  const [fDirection, setFDirection] = useState<'G' | 'A'>('G');
  const [fGiven, setFGiven] = useState(''); // the side the user types: gold for 'G', amount for 'A'
  const [fRate, setFRate] = useState('');
  const [fNarration, setFNarration] = useState('');

  // view / confirm state
  const [view, setView] = useState<DocDetail | null>(null);
  const [postConfirm, setPostConfirm] = useState<DocRow | null>(null);
  const [returnFor, setReturnFor] = useState<DocDetail | null>(null);
  const [returnDate, setReturnDate] = useState(today());
  const [returnNarration, setReturnNarration] = useState('');
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteReason, setDeleteReason] = useState('');

  const fail = useCallback((msg: string) => { setNotice(''); setError(msg); }, []);
  const notify = useCallback((msg: string) => { setError(''); setNotice(msg); }, []);

  const loadDocs = useCallback(async () => {
    try {
      const params = new URLSearchParams();
      if (statusFilter) params.set('status', statusFilter);
      const qs = params.toString();
      setDocs(await api<DocRow[]>(`/gold-conversions${qs ? `?${qs}` : ''}`));
    } catch (err: any) { fail(err.message); }
  }, [statusFilter, fail]);

  const loadDeleted = useCallback(async () => {
    try {
      setDeletedDocs(await api<DocRow[]>('/gold-conversions?deleted=1'));
    } catch (err: any) { fail(err.message); }
  }, [fail]);

  useEffect(() => { loadDocs(); }, [loadDocs]);
  useEffect(() => { if (showDeleted) loadDeleted(); }, [showDeleted, loadDeleted]);

  useEffect(() => {
    (async () => {
      try {
        const profile = await api<{ branches: Branch[] }>('/company/profile');
        setBranches(profile.branches);
        if (profile.branches[0]) setFBranchId((cur) => cur || profile.branches[0].id);
      } catch (err: any) { fail(err.message); }
      try { setParties(await api<PartyOpt[]>('/parties?limit=200')); } catch (err: any) { fail(err.message); }
    })();
  }, [fail]);

  const reload = useCallback(async () => {
    await loadDocs();
    if (showDeleted) await loadDeleted();
    try { setParties(await api<PartyOpt[]>('/parties?limit=200')); } catch { /* keep stale picker on a refresh hiccup */ }
  }, [loadDocs, loadDeleted, showDeleted]);

  const partyById = useMemo(() => new Map(parties.map((p) => [p.id, p])), [parties]);
  const partyName = useCallback((id: string) => partyById.get(id)?.name ?? '—', [partyById]);
  const branchName = useMemo(() => {
    const m = new Map(branches.map((b) => [b.id, `${b.name} (${b.code})`]));
    return (id: string) => m.get(id) ?? '—';
  }, [branches]);
  const selectedParty = fPartyId ? partyById.get(fPartyId) : undefined;

  const docText = useCallback((d: DocRow) => [
    d.company_doc_no ?? '', d.branch_serial_no ?? '', fmtDate(d.doc_date), partyName(d.party_id),
    DIR_LABEL[d.direction], d.conv_gold, d.conv_amount, d.gold_rate, d.status, d.is_return ? 'Return' : '',
    d.narration ?? '', d.delete_reason ?? '',
  ].join(' '), [partyName]);
  const docsPager = useRecordPager(docs ?? [], docText);
  const deletedPager = useRecordPager(deletedDocs ?? [], docText);

  /** Live mirror of cvComplete + cvDeltas for the values currently in the form. */
  const preview = useMemo(() => {
    const given = parseNum(fGiven);
    const rate = parseNum(fRate);
    if (given === null || rate === null || Number.isNaN(given) || Number.isNaN(rate) || given === 0 || rate === 0) return null;
    if (fDirection === 'G') {
      const convAmount = roundTo(given * rate, 2);
      return { convGold: given, convAmount, dGold: -given, dAmount: convAmount };
    }
    const convGold = roundTo(given / rate, 3);
    return { convGold, convAmount: given, dGold: convGold, dAmount: -given };
  }, [fGiven, fRate, fDirection]);

  function resetForm() {
    setEditingId(null); setEditBranchId('');
    setFPartyId(''); setFDate(today());
    setFDirection('G'); setFGiven(''); setFRate(''); setFNarration('');
  }

  async function openEdit(doc: DocRow) {
    fail(''); setNotice('');
    try {
      const d = await api<DocDetail>(`/gold-conversions/${doc.id}`);
      setEditingId(d.id); setEditBranchId(d.branch_id);
      setFPartyId(d.party_id); setFDate(String(d.doc_date).slice(0, 10));
      setFDirection(d.direction);
      // The editable side is the one the direction converts FROM; the other
      // side is re-derived from the rate by the server, exactly as at create.
      setFGiven(d.direction === 'G' ? String(d.conv_gold) : String(d.conv_amount));
      setFRate(String(d.gold_rate));
      setFNarration(d.narration ?? '');
      setView(null); setPostConfirm(null); setReturnFor(null);
      setTab('create');
      setTimeout(() => partyRef.current?.focus(), 60);
    } catch (err: any) { fail(err.message); }
  }

  async function openView(doc: DocRow) {
    fail('');
    try {
      setView(await api<DocDetail>(`/gold-conversions/${doc.id}`));
      setPostConfirm(null); setReturnFor(null);
    } catch (err: any) { fail(err.message); }
  }

  async function openReturn(doc: DocRow) {
    fail(''); setNotice('');
    try {
      const d = await api<DocDetail>(`/gold-conversions/${doc.id}`);
      setReturnFor(d);
      setReturnDate(today());
      setReturnNarration('');
      setView(null); setPostConfirm(null);
    } catch (err: any) { fail(err.message); }
  }

  function validateForm(): Record<string, unknown> | null {
    if (!editingId && !fBranchId) { fail('Choose the branch.'); return null; }
    if (!fPartyId) { fail('Choose the party.'); return null; }
    if (!fDate) { fail('Choose the document date.'); return null; }
    if (fDate > today()) { fail('The document date cannot be in the future.'); return null; }
    const given = parseNum(fGiven);
    const rate = parseNum(fRate);
    if (given === null || Number.isNaN(given) || given <= 0) {
      fail(fDirection === 'G' ? 'Enter the gold weight to convert (above zero).' : 'Enter the amount to convert (above zero).');
      return null;
    }
    if (rate === null || Number.isNaN(rate) || rate <= 0) { fail('Enter the gold rate (Rs per gram, above zero) — the other side is derived from it.'); return null; }
    const body: Record<string, unknown> = {
      partyId: fPartyId,
      docDate: fDate,
      direction: fDirection,
      goldRate: String(rate),
      narration: fNarration.trim() || undefined,
    };
    // Only the given side is sent: cvComplete derives the other side.
    if (fDirection === 'G') body.convGold = String(given); else body.convAmount = String(given);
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
        await api(`/gold-conversions/${editingId}`, { method: 'PATCH', body: JSON.stringify(body) });
        notify('Draft updated.');
      } else {
        await api('/gold-conversions', { method: 'POST', body: JSON.stringify(body) });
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
      const r = await api<any>(`/gold-conversions/${postConfirm.id}/post`, { method: 'POST', body: '{}' });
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
      const r = await api<any>(`/gold-conversions/${returnFor.id}/return`, {
        method: 'POST',
        body: JSON.stringify({ docDate: returnDate, narration: returnNarration.trim() || undefined }),
      });
      const companyNo = r.companyDocNo ?? r.company_doc_no ?? '';
      const serialNo = r.branchSerialNo ?? r.branch_serial_no ?? '';
      setReturnFor(null);
      notify(`Return posted — Company document no. ${companyNo} · Branch serial ${serialNo}. The conversion is fully reversed.`);
      await reload();
    } catch (err: any) { fail(err.message); }
    finally { setBusy(false); }
  }

  async function doDelete(id: string) {
    if (deleteReason.trim().length < 1) { fail('A delete reason is required.'); return; }
    setBusy(true); fail('');
    try {
      await api(`/gold-conversions/${id}`, { method: 'DELETE', body: JSON.stringify({ reason: deleteReason.trim() }) });
      setDeletingId(null); setDeleteReason('');
      notify('Draft deleted (it can be restored from the deleted view).');
      if (editingId === id) { resetForm(); }
      await reload();
    } catch (err: any) { fail(err.message); } finally { setBusy(false); }
  }

  async function restore(id: string) {
    setBusy(true); fail(''); setNotice('');
    try {
      await api(`/gold-conversions/${id}/restore`, { method: 'POST', body: '{}' });
      notify('Document restored.');
      await reload();
    } catch (err: any) { fail(err.message); } finally { setBusy(false); }
  }

  // ---------- keyboard scheme (REQ-139, shared hook + strip) ----------
  const formRef = useRef<HTMLFormElement>(null);
  const branchRef = useRef<HTMLSelectElement>(null);
  const partyRef = useRef<HTMLSelectElement>(null);
  const dateRef = useRef<HTMLInputElement>(null);
  const givenRef = useRef<HTMLInputElement>(null);
  const rateRef = useRef<HTMLInputElement>(null);
  const narrationRef = useRef<HTMLInputElement>(null);

  function enterTo(next: React.RefObject<HTMLElement | null>) {
    return (e: React.KeyboardEvent) => {
      if (e.key === 'Enter') { e.preventDefault(); next.current?.focus(); }
    };
  }

  usePageShortcuts({
    onSave: tab === 'create' ? () => formRef.current?.requestSubmit() : undefined,
    saveEnabled: !busy,
    onF8: tab === 'create' ? () => { (editingId ? partyRef : branchRef).current?.focus(); } : undefined,
  });

  function changeTab(next: RecordTabKey) {
    setTab(next);
    if (next === 'create') setTimeout(() => { (editingId ? partyRef : branchRef).current?.focus(); }, 60);
  }

  const existingCount = showDeleted ? deletedDocs?.length : docs?.length;

  return (
    <div>
      <h1 style={{ marginTop: 0 }}>Gold Conversion</h1>
      {error && <p className="gv-error">{error}</p>}
      {notice && <p style={{ color: 'var(--gv-accent)' }}>{notice}</p>}

      <RecordTabs
        createLabel="Create New Gold Conversion"
        existingLabel={`Existing Gold Conversions${existingCount !== undefined ? ` (${existingCount})` : ''}`}
        active={tab}
        onChange={changeTab}
      />

      {/* ---------- create / edit tab ---------- */}
      <div style={{ display: tab === 'create' ? undefined : 'none' }}>
        <form ref={formRef} onSubmit={saveDraft} className="gv-card" style={{ padding: '1.25rem', marginBottom: '1.25rem' }}>
          {editingId && <h3 style={{ marginTop: 0 }}>Edit draft — Gold Conversion</h3>}
          <ShortcutStrip keys={entryStripKeys({ f8Label: 'First field', enterLabel: 'Next field', escLabel: null })} />
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(16rem, 100%), 1fr))', gap: '0 1rem' }}>
            {!editingId && (
              <div className="gv-field">
                <label>Branch</label>
                <select ref={branchRef} value={fBranchId} onChange={(e) => setFBranchId(e.target.value)} style={selectStyle}
                  onKeyDown={enterTo(partyRef)}>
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
              <label>Party</label>
              <select ref={partyRef} value={fPartyId} onChange={(e) => setFPartyId(e.target.value)} style={selectStyle}
                onKeyDown={enterTo(dateRef)}>
                <option value="">Select party…</option>
                {parties.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}{p.mobile ? ` — ${p.mobile}` : ''} (owes {fmtGold(p.gold_balance)} g · Rs {fmtRs(p.amount_balance)})
                  </option>
                ))}
              </select>
              {selectedParty && (
                <span className="gv-muted" style={{ fontSize: '0.85rem' }}>
                  Current balance — Gold: {fmtGold(selectedParty.gold_balance)} g · Cash: Rs {fmtRs(selectedParty.amount_balance)}
                </span>
              )}
            </div>
            <div className="gv-field">
              <label>Date</label>
              <input ref={dateRef} type="date" required value={fDate} onChange={(e) => setFDate(e.target.value)}
                onKeyDown={enterTo(givenRef)} />
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(16rem, 100%), 1fr))', gap: '0 1rem' }}>
            <div className="gv-field">
              <label>Direction</label>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem' }}>
                {(Object.keys(DIR_LABEL) as Array<'G' | 'A'>).map((dir) => (
                  <button
                    key={dir}
                    type="button"
                    className={fDirection === dir ? 'gv-btn' : 'gv-btn-secondary'}
                    style={{ width: 'auto' }}
                    onClick={() => setFDirection(dir)}
                  >
                    {DIR_LABEL[dir]}
                  </button>
                ))}
              </div>
            </div>
            <div className="gv-field">
              <label>{fDirection === 'G' ? 'Gold to convert (g)' : 'Amount to convert (Rs)'}</label>
              <input ref={givenRef} inputMode="decimal" value={fGiven} onChange={(e) => setFGiven(e.target.value)} placeholder={fDirection === 'G' ? '0.000' : '0.00'}
                onKeyDown={enterTo(rateRef)} />
            </div>
            <div className="gv-field">
              <label>Gold rate (Rs per gram)</label>
              <input ref={rateRef} inputMode="decimal" value={fRate} onChange={(e) => setFRate(e.target.value)} placeholder="0.00"
                onKeyDown={enterTo(narrationRef)} />
              {preview && (
                <span className="gv-muted" style={{ fontSize: '0.85rem' }}>
                  {fDirection === 'G'
                    ? <>Derived amount: <strong style={{ color: 'var(--gv-ink)' }}>Rs {fmtRs(preview.convAmount)}</strong>.</>
                    : <>Derived gold: <strong style={{ color: 'var(--gv-ink)' }}>{fmtGold(preview.convGold)} g</strong>.</>}
                </span>
              )}
            </div>
            <div className="gv-field">
              <label>Narration</label>
              <input ref={narrationRef} value={fNarration} onChange={(e) => setFNarration(e.target.value)} placeholder="Optional note on this document" />
            </div>
          </div>

          {preview && selectedParty && (
            <p style={{ borderLeft: '0.25rem solid var(--gv-accent)', padding: '0.5rem 0.75rem', background: 'var(--gv-bg)' }}>
              <strong>Preview — effect on {selectedParty.name}&apos;s balance if posted:</strong>{' '}
              Gold {fmtGold(selectedParty.gold_balance)} g → {fmtGold(Number(selectedParty.gold_balance) + preview.dGold)} g ({preview.dGold >= 0 ? '+' : ''}{fmtGold(preview.dGold)} g) ·{' '}
              Cash Rs {fmtRs(selectedParty.amount_balance)} → Rs {fmtRs(Number(selectedParty.amount_balance) + preview.dAmount)} ({preview.dAmount >= 0 ? '+' : ''}Rs {fmtRs(preview.dAmount)}).
            </p>
          )}

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginTop: '0.5rem' }}>
            <button className="gv-btn" type="submit" disabled={busy} style={{ width: 'auto' }}>
              {busy ? 'Saving…' : editingId ? 'Save changes' : 'Create draft'}
            </button>
            <button type="button" className="gv-btn-secondary" onClick={() => { const wasEditing = Boolean(editingId); resetForm(); if (wasEditing) setTab('existing'); }}>Cancel</button>
          </div>
        </form>
      </div>

      {/* ---------- existing tab ---------- */}
      <div style={{ display: tab === 'existing' ? undefined : 'none' }}>
      {/* ---------- filter row ---------- */}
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
          {docs !== null && docs.length === 0 && <p className="gv-muted">No conversions match this filter yet.</p>}
          {docs !== null && docs.length > 0 && (
            <>
            <RecordPagerBar pager={docsPager} noun="documents" />
            <div className="gv-table-wrap">
              <table className="gv-table">
                <thead>
                  <tr><th>Number</th><th>Date</th><th>Party</th><th>Direction</th><th className="gv-num">Gold (g)</th><th className="gv-num">Amount (Rs)</th><th className="gv-num">Rate (Rs/g)</th><th>Status</th><th></th></tr>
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
                      <td>{partyName(d.party_id)}</td>
                      <td><span style={badgeStyle}>{DIR_LABEL[d.direction]}</span></td>
                      <td className="gv-num">{fmtGold(d.conv_gold)}</td>
                      <td className="gv-num">{fmtRs(d.conv_amount)}</td>
                      <td className="gv-num">{fmtRs(d.gold_rate)}</td>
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
            </>
          )}
        </>
      )}

      {/* ---------- deleted view ---------- */}
      {showDeleted && (
        <>
          {deletedDocs === null && <p className="gv-muted">Loading…</p>}
          {deletedDocs !== null && deletedDocs.length === 0 && <p className="gv-muted">No deleted conversions.</p>}
          {deletedDocs !== null && deletedDocs.length > 0 && (
            <>
            <RecordPagerBar pager={deletedPager} noun="documents" />
            <div className="gv-table-wrap">
              <table className="gv-table">
                <thead><tr><th>Date</th><th>Party</th><th>Direction</th><th className="gv-num">Gold (g)</th><th className="gv-num">Amount (Rs)</th><th>Delete reason</th><th></th></tr></thead>
                <tbody>
                  {deletedPager.pageRows.map((d) => (
                    <tr key={d.id}>
                      <td>{fmtDate(d.doc_date)}</td>
                      <td>{partyName(d.party_id)}</td>
                      <td>{DIR_LABEL[d.direction]}</td>
                      <td className="gv-num">{fmtGold(d.conv_gold)}</td>
                      <td className="gv-num">{fmtRs(d.conv_amount)}</td>
                      <td className="gv-muted">{d.delete_reason ?? ''}</td>
                      <td><button className="gv-btn-secondary" disabled={busy} onClick={() => restore(d.id)}>Restore</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            </>
          )}
        </>
      )}

      {/* ---------- post confirmation ---------- */}
      {postConfirm && (
        <div style={{ border: '1px solid var(--gv-accent)', borderRadius: 'var(--gv-radius)', padding: '1rem', marginTop: '1rem' }}>
          <h4 style={{ marginTop: 0 }}>Post this conversion?</h4>
          <p style={{ margin: '0.25rem 0' }}>
            Party: <strong>{partyName(postConfirm.party_id)}</strong> · Date: <strong>{fmtDate(postConfirm.doc_date)}</strong> ·{' '}
            <strong>{DIR_LABEL[postConfirm.direction]}</strong> — {fmtGold(postConfirm.conv_gold)} g for Rs {fmtRs(postConfirm.conv_amount)} @ Rs {fmtRs(postConfirm.gold_rate)}/g
          </p>
          <p className="gv-muted" style={{ margin: '0.25rem 0' }}>
            Posting cannot be undone — a mistake is corrected with the paired Return (CVR).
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
            The Return (CVR) <strong>fully reverses</strong> this conversion — recorded effect
            {returnFor.posted_gold_delta !== null && <> (gold {fmtGold(returnFor.posted_gold_delta)} g · cash Rs {fmtRs(returnFor.posted_amount_delta ?? '0')})</>}.
            The original stays posted.
          </p>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(16rem, 100%), 1fr))', gap: '0 1rem', marginTop: '0.5rem' }}>
            <div className="gv-field">
              <label>Return date</label>
              <input type="date" value={returnDate} onChange={(e) => setReturnDate(e.target.value)} />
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
              Gold Conversion{view.is_return ? ' — Return' : ''} · {fmtDate(view.doc_date)} · {view.status === 'posted' ? 'Posted' : 'Draft'}
            </h4>
            <button className="gv-btn-secondary" onClick={() => setView(null)}>Close</button>
          </div>
          <p className="gv-muted" style={{ margin: '0.35rem 0' }}>
            Party: <strong style={{ color: 'var(--gv-ink)' }}>{view.party_name}</strong> ·{' '}
            Branch: <strong style={{ color: 'var(--gv-ink)' }}>{branchName(view.branch_id)}</strong> ·{' '}
            {view.status === 'posted'
              ? <>Company document no. {view.company_doc_no ?? '—'} · Branch serial {view.branch_serial_no ?? '—'}</>
              : 'Draft — numbers are assigned on posting.'}
            {view.is_return && <> · Return of the original document</>}
          </p>
          <div className="gv-table-wrap">
            <table className="gv-table">
              <thead><tr><th>Item</th><th className="gv-num">Value</th></tr></thead>
              <tbody>
                <tr><td>Direction</td><td>{DIR_LABEL[view.direction]}</td></tr>
                <tr><td>Gold converted</td><td className="gv-num">{fmtGold(view.conv_gold)} g</td></tr>
                <tr><td>Amount converted</td><td className="gv-num">Rs {fmtRs(view.conv_amount)}</td></tr>
                <tr><td>Gold rate</td><td className="gv-num">Rs {fmtRs(view.gold_rate)} / g</td></tr>
              </tbody>
            </table>
          </div>
          {view.status === 'posted' && view.old_gold_balance !== null && (
            <p style={{ margin: '0.5rem 0 0' }}>
              Balance at posting — Gold: {fmtGold(view.old_gold_balance)} g → {fmtGold(view.new_gold_balance ?? '0')} g ·{' '}
              Cash: Rs {fmtRs(view.old_amount_balance ?? '0')} → Rs {fmtRs(view.new_amount_balance ?? '0')}.
            </p>
          )}
          {view.narration && <p style={{ margin: '0.5rem 0 0' }}>Narration: {view.narration}</p>}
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
      </div>
    </div>
  );
}
