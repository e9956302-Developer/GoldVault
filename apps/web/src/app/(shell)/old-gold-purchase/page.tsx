'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api';

// Old Gold Purchase (spec section 9.1) + Return (section 5A) — OP / OPR.
// The shop buys old gold from a seller (an existing party, or a walk-in who
// becomes a party at create time). Each line runs the desktop chain
// (posting/old-gold-purchase.formula.ts):
//   Net = Gross - deduction (by weight, or by % of gross);
//   Pure = Round(Net * Purity / 96, 4); Amount = Round(Pure * Rate, 2).
// The purchased gold enters branch stock under the single "Old Gold / Scrap"
// product at GROSS weight. Cash paid now settles part of the price; the
// unpaid remainder becomes a balance the SHOP owes the seller.
// Posted documents are never edited; correction is the paired Return (OPR).

interface Branch { id: string; name: string; code: string; is_opened: boolean }
interface PartyOpt { id: string; name: string; mobile: string | null; gold_balance: string; amount_balance: string }
interface CounterRow { id: string; branch_id: string; name: string; open_session_id: string | null; opened_at: string | null }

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
  gold_rate: string;
  amount: string;
}
interface DocDetail extends DocRow {
  counter_session_id: string | null;
  narration: string | null;
  posted_amount_delta: string | null;
  lines: LineRow[];
  totals: { gross_weight: string; net_weight: string; pure_weight: string; amount: string };
}

interface EditLine {
  description: string;
  grossWeight: string;
  purity: string;
  deductionMode: 'weight' | 'percent';
  deductionValue: string;
  goldRate: string;
}
const EMPTY_LINE: EditLine = { description: '', grossWeight: '', purity: '', deductionMode: 'weight', deductionValue: '', goldRate: '' };

const selectStyle: React.CSSProperties = { padding: '0.55rem 0.7rem', border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)', width: '100%', background: 'var(--gv-surface)' };
const badgeStyle: React.CSSProperties = { display: 'inline-block', fontSize: '0.8rem', padding: '0.1rem 0.55rem', border: '1px solid var(--gv-line)', borderRadius: '999px' };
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
  return Number(v).toLocaleString('en-PK', { minimumFractionDigits: 4, maximumFractionDigits: 4 });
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

interface LinePreview { deduction: number; net: number; pure: number; amount: number }

export default function OldGoldPurchasePage() {
  const [branches, setBranches] = useState<Branch[]>([]);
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

  // form state
  const [panelOpen, setPanelOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editBranchId, setEditBranchId] = useState('');
  const [fBranchId, setFBranchId] = useState('');
  const [sellerMode, setSellerMode] = useState<'party' | 'walkin'>('party');
  const [fPartyId, setFPartyId] = useState('');
  const [walkName, setWalkName] = useState('');
  const [walkPhone, setWalkPhone] = useState('');
  const [walkCnic, setWalkCnic] = useState('');
  // edit-only: the seller snapshot captured on the document
  const [snapName, setSnapName] = useState('');
  const [snapCnic, setSnapCnic] = useState('');
  const [snapPhone, setSnapPhone] = useState('');
  const [fDate, setFDate] = useState(today());
  const [fPaidAmount, setFPaidAmount] = useState('');
  const [fSessionId, setFSessionId] = useState('');
  const [fNarration, setFNarration] = useState('');
  const [lines, setLines] = useState<EditLine[]>([{ ...EMPTY_LINE }]);

  // view / confirm state
  const [view, setView] = useState<DocDetail | null>(null);
  const [postConfirm, setPostConfirm] = useState<DocDetail | null>(null);
  const [returnFor, setReturnFor] = useState<DocDetail | null>(null);
  const [returnDate, setReturnDate] = useState(today());
  const [returnSessionId, setReturnSessionId] = useState('');
  const [returnNarration, setReturnNarration] = useState('');
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteReason, setDeleteReason] = useState('');

  const fail = useCallback((msg: string) => { setNotice(''); setError(msg); }, []);
  const notify = useCallback((msg: string) => { setError(''); setNotice(msg); }, []);

  const loadDocs = useCallback(async () => {
    try {
      const qs = statusFilter ? `?status=${encodeURIComponent(statusFilter)}` : '';
      setDocs(await api<DocRow[]>(`/old-gold-purchase${qs}`));
    } catch (err: any) { fail(err.message); }
  }, [statusFilter, fail]);

  const loadDeleted = useCallback(async () => {
    try {
      setDeletedDocs(await api<DocRow[]>('/old-gold-purchase?deleted=1'));
    } catch (err: any) { fail(err.message); }
  }, [fail]);

  useEffect(() => { loadDocs(); }, [loadDocs]);
  useEffect(() => { if (showDeleted) loadDeleted(); }, [showDeleted, loadDeleted]);

  useEffect(() => {
    (async () => {
      try {
        const profile = await api<{ branches: Branch[]; company?: { cnic_threshold?: string } }>('/company/profile');
        setBranches(profile.branches);
        if (profile.company?.cnic_threshold) setCnicThreshold(profile.company.cnic_threshold);
        if (profile.branches[0]) setFBranchId((cur) => cur || profile.branches[0].id);
      } catch (err: any) { fail(err.message); }
      try { setParties(await api<PartyOpt[]>('/parties?limit=200')); } catch (err: any) { fail(err.message); }
      try { setCounters(await api<CounterRow[]>('/counters')); } catch (err: any) { fail(err.message); }
    })();
  }, [fail]);

  const reload = useCallback(async () => {
    await loadDocs();
    if (showDeleted) await loadDeleted();
    try { setParties(await api<PartyOpt[]>('/parties?limit=200')); } catch { /* keep stale picker on a refresh hiccup */ }
    try { setCounters(await api<CounterRow[]>('/counters')); } catch { /* same */ }
  }, [loadDocs, loadDeleted, showDeleted]);

  const partyById = useMemo(() => new Map(parties.map((p) => [p.id, p])), [parties]);
  const selectedParty = fPartyId ? partyById.get(fPartyId) : undefined;

  const openSessionsFor = useCallback((branchId: string) =>
    counters.filter((c) => c.branch_id === branchId && c.open_session_id), [counters]);
  const effectiveBranchId = editingId ? editBranchId : fBranchId;
  const effectiveSessions = openSessionsFor(effectiveBranchId);

  const previewLine = useCallback((l: EditLine): LinePreview | null => {
    const gross = parseNum(l.grossWeight);
    const purity = parseNum(l.purity);
    const dedVal = parseNum(l.deductionValue);
    const rate = parseNum(l.goldRate);
    if (gross === null || purity === null || rate === null) return null;
    if ([gross, purity, rate].some(Number.isNaN)) return null;
    if (dedVal !== null && Number.isNaN(dedVal)) return null;
    const dv = dedVal ?? 0;
    const deduction = l.deductionMode === 'percent' ? (gross * dv) / 100 : dv;
    const net = roundHalfEven(gross - deduction, 4);
    const pure = roundHalfEven((net * purity) / 96, 4);
    const amount = roundHalfEven(pure * rate, 2);
    return { deduction, net, pure, amount };
  }, []);

  const previews = useMemo(() => lines.map(previewLine), [lines, previewLine]);
  const totals = useMemo(() => {
    let gross = 0; let pure = 0; let amount = 0; let complete = lines.length > 0;
    lines.forEach((l, i) => {
      const g = parseNum(l.grossWeight);
      if (g !== null && !Number.isNaN(g)) gross += g;
      const p = previews[i];
      if (!p) { complete = false; return; }
      pure += p.pure; amount += p.amount;
    });
    return { gross, pure, amount, complete };
  }, [lines, previews]);

  const paidPreview = useMemo(() => {
    const paid = parseNum(fPaidAmount);
    if (paid === null || Number.isNaN(paid) || !totals.complete) return null;
    return { paid, owedToSeller: totals.amount - paid };
  }, [fPaidAmount, totals]);

  function resetForm() {
    setEditingId(null); setEditBranchId('');
    setSellerMode('party'); setFPartyId('');
    setWalkName(''); setWalkPhone(''); setWalkCnic('');
    setSnapName(''); setSnapCnic(''); setSnapPhone('');
    setFDate(today()); setFPaidAmount(''); setFSessionId(''); setFNarration('');
    setLines([{ ...EMPTY_LINE }]);
  }

  function openCreate() {
    resetForm();
    setPanelOpen(true);
    setView(null); setPostConfirm(null); setReturnFor(null);
  }

  async function openEdit(doc: DocRow) {
    fail(''); setNotice('');
    try {
      const d = await api<DocDetail>(`/old-gold-purchase/${doc.id}`);
      setEditingId(d.id); setEditBranchId(d.branch_id);
      // The seller (party) of a draft is fixed — the snapshot name/CNIC/phone
      // captured on the document can still be corrected below.
      setSnapName(d.seller_name ?? ''); setSnapCnic(d.seller_cnic ?? ''); setSnapPhone(d.seller_phone ?? '');
      setFDate(String(d.doc_date).slice(0, 10));
      setFPaidAmount(String(d.paid_amount));
      setFSessionId(d.counter_session_id ?? ''); setFNarration(d.narration ?? '');
      setLines(d.lines.length > 0 ? d.lines.map((l) => ({
        description: l.description ?? '',
        grossWeight: String(l.gross_weight),
        purity: String(l.purity),
        deductionMode: l.deduction_mode,
        deductionValue: String(l.deduction_value),
        goldRate: String(l.gold_rate),
      })) : [{ ...EMPTY_LINE }]);
      setPanelOpen(true); setView(null); setPostConfirm(null); setReturnFor(null);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err: any) { fail(err.message); }
  }

  async function openView(doc: DocRow) {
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
      setView(null); setReturnFor(null);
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
      setView(null); setPostConfirm(null);
    } catch (err: any) { fail(err.message); }
  }

  function setLine(i: number, patch: Partial<EditLine>) {
    setLines((cur) => cur.map((l, idx) => (idx === i ? { ...l, ...patch } : l)));
  }

  function validateForm(): Record<string, unknown> | null {
    if (!editingId && !fBranchId) { fail('Choose the branch.'); return null; }
    if (!fDate) { fail('Choose the document date.'); return null; }
    if (!editingId) {
      if (sellerMode === 'party' && !fPartyId) { fail('Choose the seller, or switch to Walk-in.'); return null; }
      if (sellerMode === 'walkin' && walkName.trim() === '') { fail('Enter the walk-in seller\u2019s name.'); return null; }
    }
    const paid = parseNum(fPaidAmount);
    if (paid !== null && Number.isNaN(paid)) { fail('The paid amount is not a number.'); return null; }
    if (lines.length === 0) { fail('Add at least one purchase line.'); return null; }
    const outLines: Record<string, unknown>[] = [];
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      const gross = parseNum(l.grossWeight);
      const purity = parseNum(l.purity);
      const rate = parseNum(l.goldRate);
      const ded = parseNum(l.deductionValue);
      if (gross === null || Number.isNaN(gross)) { fail(`Line ${i + 1}: enter the gross weight.`); return null; }
      if (purity === null || Number.isNaN(purity)) { fail(`Line ${i + 1}: enter the purity (out of 96).`); return null; }
      if (rate === null || Number.isNaN(rate)) { fail(`Line ${i + 1}: enter the gold rate per pure gram.`); return null; }
      if (ded !== null && Number.isNaN(ded)) { fail(`Line ${i + 1}: the deduction value is not a number.`); return null; }
      const out: Record<string, unknown> = {
        grossWeight: String(gross),
        purity: String(purity),
        deductionMode: l.deductionMode,
        deductionValue: String(ded ?? 0),
        goldRate: String(rate),
      };
      if (l.description.trim() !== '') out.description = l.description.trim();
      outLines.push(out);
    }
    const body: Record<string, unknown> = {
      docDate: fDate,
      paidAmount: String(paid ?? 0),
      counterSessionId: fSessionId || undefined,
      narration: fNarration.trim() || undefined,
      lines: outLines,
    };
    if (!editingId) {
      body.branchId = fBranchId;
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

  async function saveDraft(e: React.FormEvent) {
    e.preventDefault();
    const body = validateForm();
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
      setPanelOpen(false); setEditingId(null);
      await reload();
    } catch (err: any) { fail(err.message); } finally { setBusy(false); }
  }

  async function doPost() {
    if (!postConfirm) return;
    setBusy(true); fail(''); setNotice('');
    try {
      const r = await api<any>(`/old-gold-purchase/${postConfirm.id}/post`, { method: 'POST', body: '{}' });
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
      const r = await api<any>(`/old-gold-purchase/${returnFor.id}/return`, {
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
      notify('Draft deleted (it can be restored from the deleted view).');
      if (editingId === id) { setPanelOpen(false); setEditingId(null); }
      await reload();
    } catch (err: any) { fail(err.message); } finally { setBusy(false); }
  }

  async function restore(id: string) {
    setBusy(true); fail(''); setNotice('');
    try {
      await api(`/old-gold-purchase/${id}/restore`, { method: 'POST', body: '{}' });
      notify('Document restored.');
      await reload();
    } catch (err: any) { fail(err.message); } finally { setBusy(false); }
  }

  const sellerLabel = (d: DocRow) => d.seller_name ?? d.party_name;
  const returnSessions = returnFor ? openSessionsFor(returnFor.branch_id) : [];

  return (
    <div>
      <h1 style={{ marginTop: 0 }}>Old Gold Purchase</h1>
      <p className="gv-muted" style={{ marginTop: '-0.5rem' }}>
        Buying old gold from a seller: each line is weighed gross, less a deduction, and priced on its pure
        weight. The gold enters stock under the Old Gold / Scrap product at gross weight; whatever is not paid
        in cash now becomes a balance the shop owes the seller. Posted documents are never edited; a mistake is
        corrected with the paired Return (OPR).
      </p>
      {error && <p className="gv-error">{error}</p>}
      {notice && <p style={{ color: 'var(--gv-accent)' }}>{notice}</p>}

      {/* ---------- filter row ---------- */}
      <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap', marginBottom: '1rem' }}>
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} style={{ ...selectStyle, width: 'auto' }}>
          <option value="">All statuses</option>
          <option value="draft">Draft</option>
          <option value="posted">Posted</option>
        </select>
        <label style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', cursor: 'pointer' }}>
          <input type="checkbox" checked={showDeleted} onChange={(e) => setShowDeleted(e.target.checked)} /> Show deleted (restore from here)
        </label>
        {!showDeleted && (
          <button className="gv-btn" style={{ width: 'auto', marginLeft: 'auto' }} onClick={openCreate}>New Old Gold Purchase</button>
        )}
      </div>

      {/* ---------- create / edit panel ---------- */}
      {panelOpen && !showDeleted && (
        <form onSubmit={saveDraft} className="gv-card" style={{ padding: '1.25rem', marginBottom: '1.25rem' }}>
          <h3 style={{ marginTop: 0 }}>{editingId ? 'Edit draft — Old Gold Purchase (OP)' : 'New Old Gold Purchase (OP)'}</h3>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(16rem, 100%), 1fr))', gap: '0 1rem' }}>
            {!editingId && (
              <div className="gv-field">
                <label>Branch</label>
                <select value={fBranchId} onChange={(e) => { setFBranchId(e.target.value); setFSessionId(''); }} style={selectStyle}>
                  <option value="">Select branch…</option>
                  {branches.map((b) => <option key={b.id} value={b.id}>{b.name} ({b.code})</option>)}
                </select>
              </div>
            )}
            {editingId && (
              <div className="gv-field">
                <label>Branch &amp; seller</label>
                <p style={{ margin: '0.35rem 0' }}>The branch and the seller cannot change on a draft; delete it and create a new one if they are wrong. The seller details captured below can be corrected.</p>
              </div>
            )}
            {!editingId && (
              <div className="gv-field">
                <label>Seller</label>
                <div style={{ display: 'flex', gap: '0.35rem', marginBottom: '0.5rem' }}>
                  <button type="button" className={sellerMode === 'party' ? 'gv-btn' : 'gv-btn-secondary'} style={{ width: 'auto' }} onClick={() => setSellerMode('party')}>Existing party</button>
                  <button type="button" className={sellerMode === 'walkin' ? 'gv-btn' : 'gv-btn-secondary'} style={{ width: 'auto' }} onClick={() => setSellerMode('walkin')}>Walk-in</button>
                </div>
                {sellerMode === 'party' ? (
                  <>
                    <select value={fPartyId} onChange={(e) => setFPartyId(e.target.value)} style={selectStyle}>
                      <option value="">Select party…</option>
                      {parties.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}{p.mobile ? ` — ${p.mobile}` : ''} (owes {fmtGold(p.gold_balance)} g · Rs {fmtRs(p.amount_balance)})
                        </option>
                      ))}
                    </select>
                    {selectedParty && (
                      <span className="gv-muted" style={{ fontSize: '0.85rem' }}>
                        Current balance — Gold: {fmtGold(selectedParty.gold_balance)} g · Cash: Rs {fmtRs(selectedParty.amount_balance)} (positive = owes the shop; a purchase balance runs the other way — the shop owes the seller).
                      </span>
                    )}
                  </>
                ) : (
                  <span className="gv-muted" style={{ fontSize: '0.85rem' }}>A walk-in seller becomes a party record when the draft is created, so the unpaid balance has somewhere to live.</span>
                )}
              </div>
            )}
            <div className="gv-field">
              <label>Date</label>
              <input type="date" required value={fDate} onChange={(e) => setFDate(e.target.value)} />
              <span className="gv-muted" style={{ fontSize: '0.85rem' }}>Document numbers take their year from this date.</span>
            </div>
            <div className="gv-field">
              <label>Counter session (cash paid out)</label>
              {effectiveSessions.length > 0 ? (
                <select value={fSessionId} onChange={(e) => setFSessionId(e.target.value)} style={selectStyle}>
                  <option value="">No counter movement</option>
                  {effectiveSessions.map((c) => (
                    <option key={c.open_session_id!} value={c.open_session_id!}>{c.name} — open since {c.opened_at ? fmtDate(c.opened_at) : ''}</option>
                  ))}
                </select>
              ) : (
                <>
                  <select value="" disabled style={selectStyle}><option value="">No open session</option></select>
                  <span className="gv-muted" style={{ fontSize: '0.85rem' }}>
                    No counter session is open for this branch — open one from the Counters screen first if the cash
                    paid to the seller should leave the counter. The document can still be saved without one.
                  </span>
                </>
              )}
            </div>
          </div>

          {!editingId && sellerMode === 'walkin' && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(16rem, 100%), 1fr))', gap: '0 1rem' }}>
              <div className="gv-field">
                <label>Walk-in seller name</label>
                <input value={walkName} onChange={(e) => setWalkName(e.target.value)} placeholder="Full name" />
              </div>
              <div className="gv-field">
                <label>Mobile</label>
                <input value={walkPhone} onChange={(e) => setWalkPhone(e.target.value)} placeholder="03xx-xxxxxxx" />
              </div>
              <div className="gv-field">
                <label>CNIC</label>
                <input value={walkCnic} onChange={(e) => setWalkCnic(e.target.value)} placeholder="xxxxx-xxxxxxx-x" />
                <span className="gv-muted" style={{ fontSize: '0.85rem' }}>
                  {cnicThreshold
                    ? <>CNIC is required when the purchase total reaches Rs {fmtRs(cnicThreshold)} (the company threshold) — the server will refuse the draft without it. Capture it whenever the seller has one.</>
                    : <>CNIC is required for larger purchases — the server enforces the company threshold and will refuse the draft without it. Capture it whenever the seller has one.</>}
                </span>
              </div>
            </div>
          )}

          {editingId && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(16rem, 100%), 1fr))', gap: '0 1rem' }}>
              <div className="gv-field">
                <label>Seller name (as captured)</label>
                <input value={snapName} onChange={(e) => setSnapName(e.target.value)} />
              </div>
              <div className="gv-field">
                <label>Seller CNIC (as captured)</label>
                <input value={snapCnic} onChange={(e) => setSnapCnic(e.target.value)} />
                <span className="gv-muted" style={{ fontSize: '0.85rem' }}>{cnicThreshold ? `CNIC is required when the purchase total reaches Rs ${fmtRs(cnicThreshold)} (the company threshold).` : 'CNIC is required for larger purchases — the server enforces the company threshold.'}</span>
              </div>
              <div className="gv-field">
                <label>Seller mobile (as captured)</label>
                <input value={snapPhone} onChange={(e) => setSnapPhone(e.target.value)} />
              </div>
            </div>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(16rem, 100%), 1fr))', gap: '0 1rem' }}>
            <div className="gv-field">
              <label>Paid to the seller now (Rs)</label>
              <input inputMode="decimal" value={fPaidAmount} onChange={(e) => setFPaidAmount(e.target.value)} placeholder="0.00" />
              <span className="gv-muted" style={{ fontSize: '0.85rem' }}>Cash handed over at the counter. The rest of the price becomes a balance the shop owes the seller.</span>
            </div>
            <div className="gv-field">
              <label>Narration</label>
              <input value={fNarration} onChange={(e) => setFNarration(e.target.value)} placeholder="Optional note on this document" />
            </div>
          </div>

          {/* ---------- line editor ---------- */}
          <h4 style={{ marginBottom: '0.5rem' }}>Purchase lines</h4>
          {lines.map((l, i) => {
            const p = previews[i];
            return (
              <div key={i} style={{ border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)', padding: '0.75rem 1rem', marginBottom: '0.75rem' }}>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(13rem, 100%), 1fr))', gap: '0 1rem' }}>
                  <div className="gv-field">
                    <label>Description</label>
                    <input value={l.description} onChange={(e) => setLine(i, { description: e.target.value })} placeholder="e.g. Old bangles, mixed" style={inputStyle} />
                  </div>
                  <div className="gv-field">
                    <label>Gross weight (g)</label>
                    <input inputMode="decimal" value={l.grossWeight} onChange={(e) => setLine(i, { grossWeight: e.target.value })} placeholder="0.000" style={inputStyle} />
                  </div>
                  <div className="gv-field">
                    <label>Deduction mode</label>
                    <select value={l.deductionMode} onChange={(e) => setLine(i, { deductionMode: e.target.value as 'weight' | 'percent' })} style={selectStyle}>
                      <option value="weight">By weight (g)</option>
                      <option value="percent">By percent of gross (%)</option>
                    </select>
                  </div>
                  <div className="gv-field">
                    <label>{l.deductionMode === 'percent' ? 'Deduction (%)' : 'Deduction (g)'}</label>
                    <input inputMode="decimal" value={l.deductionValue} onChange={(e) => setLine(i, { deductionValue: e.target.value })} placeholder="0" style={inputStyle} />
                  </div>
                  <div className="gv-field">
                    <label>Purity (of 96)</label>
                    <input inputMode="decimal" value={l.purity} onChange={(e) => setLine(i, { purity: e.target.value })} placeholder="e.g. 88 for 22k" style={inputStyle} />
                  </div>
                  <div className="gv-field">
                    <label>Gold rate (Rs per pure gram)</label>
                    <input inputMode="decimal" value={l.goldRate} onChange={(e) => setLine(i, { goldRate: e.target.value })} placeholder="0.00" style={inputStyle} />
                  </div>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
                  <span className="gv-muted" style={{ fontSize: '0.9rem' }}>
                    {p
                      ? <>Preview — Deduction: {fmtGold4(p.deduction)} g · Net: {fmtGold4(p.net)} g · Pure: {fmtGold4(p.pure)} g · Amount: Rs {fmtRs(p.amount)}</>
                      : 'Preview appears once gross weight, purity and rate are entered.'}
                  </span>
                  <button type="button" className="gv-btn-secondary" disabled={lines.length <= 1} onClick={() => setLines((cur) => cur.filter((_, idx) => idx !== i))}>Remove line</button>
                </div>
              </div>
            );
          })}
          <button type="button" className="gv-btn-secondary" onClick={() => setLines((cur) => [...cur, { ...EMPTY_LINE }])}>Add line</button>

          <p style={{ borderLeft: '0.25rem solid var(--gv-accent)', padding: '0.5rem 0.75rem', background: 'var(--gv-bg)', marginTop: '1rem' }}>
            <strong>Totals preview</strong> — Gross: {fmtGold(totals.gross)} g · Pure: {fmtGold4(totals.pure)} g · Price: Rs {fmtRs(totals.amount)}.
            {paidPreview && (
              <> Paid now: Rs {fmtRs(paidPreview.paid)} ·{' '}
              {paidPreview.owedToSeller > 0
                ? <>Balance the shop will owe the seller: <strong>Rs {fmtRs(paidPreview.owedToSeller)}</strong>.</>
                : paidPreview.owedToSeller < 0
                  ? <>That is Rs {fmtRs(-paidPreview.owedToSeller)} MORE than the price — check the paid amount.</>
                  : <>Fully paid — no balance remains.</>}
              </>
            )}
            {' '}Previews only — the posted figures are computed by the server.
          </p>

          <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.5rem' }}>
            <button className="gv-btn" type="submit" disabled={busy} style={{ width: 'auto' }}>
              {busy ? 'Saving…' : editingId ? 'Save changes' : 'Create draft'}
            </button>
            <button type="button" className="gv-btn-secondary" onClick={() => { setPanelOpen(false); setEditingId(null); }}>Cancel</button>
          </div>
        </form>
      )}

      {/* ---------- document list ---------- */}
      {!showDeleted && (
        <>
          {docs === null && <p className="gv-muted">Loading…</p>}
          {docs !== null && docs.length === 0 && <p className="gv-muted">No Old Gold Purchase documents match this filter yet — create the first one above.</p>}
          {docs !== null && docs.length > 0 && (
            <div style={{ overflowX: 'auto' }}>
              <table className="gv-table">
                <thead>
                  <tr><th>Number</th><th>Date</th><th>Seller</th><th className="gv-num">Lines</th><th className="gv-num">Gross (g)</th><th className="gv-num">Pure (g)</th><th className="gv-num">Amount (Rs)</th><th>Status</th><th></th></tr>
                </thead>
                <tbody>
                  {docs.map((d) => (
                    <tr key={d.id}>
                      <td>
                        {d.status === 'posted'
                          ? <>{d.company_doc_no ?? '—'}<br /><span className="gv-muted">{d.branch_serial_no ?? ''}</span></>
                          : <span className="gv-muted">Draft</span>}
                        {d.is_return && <><br /><span className="gv-muted" style={{ fontSize: '0.85rem' }}>Return (OPR)</span></>}
                      </td>
                      <td>{fmtDate(d.doc_date)}</td>
                      <td>{sellerLabel(d)}</td>
                      <td className="gv-num">{d.line_count}</td>
                      <td className="gv-num">{fmtGold(d.total_gross_weight)}</td>
                      <td className="gv-num">{fmtGold4(d.total_pure_weight)}</td>
                      <td className="gv-num">{fmtRs(d.total_amount)}</td>
                      <td><span style={badgeStyle}>{d.status === 'posted' ? 'Posted' : 'Draft'}</span></td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        <button className="gv-btn-secondary" onClick={() => openView(d)}>View</button>{' '}
                        {d.status === 'draft' && !d.is_return && (
                          <>
                            <button className="gv-btn-secondary" onClick={() => openEdit(d)}>Edit</button>{' '}
                            <button className="gv-btn-secondary" disabled={busy} onClick={() => openPostConfirm(d)}>Post</button>{' '}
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
          <p className="gv-muted" style={{ fontSize: '0.85rem' }}>Showing up to the 100 most recent documents. The list does not carry a total gross weight yet — open a document&apos;s View panel for its gross, net and pure breakdown.</p>
        </>
      )}

      {/* ---------- deleted view ---------- */}
      {showDeleted && (
        <>
          {deletedDocs === null && <p className="gv-muted">Loading…</p>}
          {deletedDocs !== null && deletedDocs.length === 0 && <p className="gv-muted">No deleted Old Gold Purchase documents.</p>}
          {deletedDocs !== null && deletedDocs.length > 0 && (
            <div style={{ overflowX: 'auto' }}>
              <table className="gv-table">
                <thead><tr><th>Date</th><th>Seller</th><th className="gv-num">Lines</th><th className="gv-num">Amount (Rs)</th><th>Delete reason</th><th></th></tr></thead>
                <tbody>
                  {deletedDocs.map((d) => (
                    <tr key={d.id}>
                      <td>{fmtDate(d.doc_date)}</td>
                      <td>{sellerLabel(d)}</td>
                      <td className="gv-num">{d.line_count}</td>
                      <td className="gv-num">{fmtRs(d.total_amount)}</td>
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
          <h4 style={{ marginTop: 0 }}>Post this Old Gold Purchase?</h4>
          <p style={{ margin: '0.25rem 0' }}>
            Seller: <strong>{sellerLabel(postConfirm)}</strong> · Date: <strong>{fmtDate(postConfirm.doc_date)}</strong> ·{' '}
            Gross: <strong>{fmtGold(postConfirm.totals.gross_weight)} g</strong> · Pure: <strong>{fmtGold4(postConfirm.totals.pure_weight)} g</strong> ·{' '}
            Price: <strong>Rs {fmtRs(postConfirm.totals.amount)}</strong> · Paid now: <strong>Rs {fmtRs(postConfirm.paid_amount)}</strong>
            {Number(postConfirm.totals.amount) - Number(postConfirm.paid_amount) > 0 && (
              <> · Balance the shop will owe the seller: <strong>Rs {fmtRs(Number(postConfirm.totals.amount) - Number(postConfirm.paid_amount))}</strong></>
            )}
          </p>
          <p className="gv-muted" style={{ margin: '0.25rem 0' }}>
            Posting assigns the permanent document numbers (OP-year-… and OP-branch-year-…), brings the gross
            weight into stock under the Old Gold / Scrap product, records the seller&apos;s balance, and cannot be
            unposted — a mistake is corrected afterwards with the paired Return (OPR).
          </p>
          <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.75rem' }}>
            <button className="gv-btn" style={{ width: 'auto' }} disabled={busy} onClick={doPost}>{busy ? 'Posting…' : 'Confirm post'}</button>
            <button className="gv-btn-secondary" disabled={busy} onClick={() => setPostConfirm(null)}>Cancel</button>
          </div>
        </div>
      )}

      {/* ---------- return panel ---------- */}
      {returnFor && (
        <div style={{ border: '1px solid var(--gv-accent)', borderRadius: 'var(--gv-radius)', padding: '1rem', marginTop: '1rem' }}>
          <h4 style={{ marginTop: 0 }}>Create the Return for {returnFor.company_doc_no ?? 'this document'}?</h4>
          <p style={{ margin: '0.25rem 0' }}>
            The Return (OPR) <strong>fully reverses</strong> this purchase — it posts the exact inverse of the
            original&apos;s recorded effect
            {returnFor.posted_amount_delta !== null && <> (cash Rs {fmtRs(returnFor.posted_amount_delta)})</>}
            {' '}and takes the gross weight back out of the scrap stock, whatever the seller&apos;s balance has
            done since. The original stays posted; both documents remain on record.
          </p>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(16rem, 100%), 1fr))', gap: '0 1rem', marginTop: '0.5rem' }}>
            <div className="gv-field">
              <label>Return date</label>
              <input type="date" value={returnDate} onChange={(e) => setReturnDate(e.target.value)} />
            </div>
            <div className="gv-field">
              <label>Counter session (returns the cash paid out)</label>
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
                    No counter session is open for this branch — the Return will post without a counter movement.
                  </span>
                </>
              )}
            </div>
            <div className="gv-field">
              <label>Narration</label>
              <input value={returnNarration} onChange={(e) => setReturnNarration(e.target.value)} placeholder={`Blank = "Return of ${returnFor.company_doc_no ?? ''}"`} />
            </div>
          </div>
          <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.75rem' }}>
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
              Old Gold Purchase{view.is_return ? ' — Return (OPR)' : ''} · {fmtDate(view.doc_date)} · {view.status === 'posted' ? 'Posted' : 'Draft'}
            </h4>
            <button className="gv-btn-secondary" onClick={() => setView(null)}>Close</button>
          </div>
          <p className="gv-muted" style={{ margin: '0.35rem 0' }}>
            Seller: <strong style={{ color: 'var(--gv-ink)' }}>{sellerLabel(view)}</strong>
            {view.seller_cnic && <> · CNIC {view.seller_cnic}</>}
            {view.seller_phone && <> · {view.seller_phone}</>} ·{' '}
            {view.status === 'posted'
              ? <>Company document no. {view.company_doc_no ?? '—'} · Branch serial {view.branch_serial_no ?? '—'}</>
              : 'Draft — numbers are assigned on posting.'}
            {view.is_return && <> · Return of the original document</>}
          </p>
          <div style={{ overflowX: 'auto' }}>
            <table className="gv-table">
              <thead>
                <tr><th>Description</th><th className="gv-num">Gross (g)</th><th>Deduction</th><th className="gv-num">Net (g)</th><th className="gv-num">Purity /96</th><th className="gv-num">Pure (g)</th><th className="gv-num">Rate (Rs/g)</th><th className="gv-num">Amount (Rs)</th></tr>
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
                    <td className="gv-num">{fmtRs(l.gold_rate)}</td>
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
                  <td></td>
                  <td className="gv-num"><strong>{fmtRs(view.totals.amount)}</strong></td>
                </tr>
              </tfoot>
            </table>
          </div>
          <p style={{ margin: '0.5rem 0 0' }}>
            Paid to the seller: Rs {fmtRs(view.paid_amount)} ·{' '}
            {Number(view.total_amount) - Number(view.paid_amount) > 0
              ? <>Balance owed to the seller: <strong>Rs {fmtRs(Number(view.total_amount) - Number(view.paid_amount))}</strong>.</>
              : 'No balance remains on this purchase.'}
          </p>
          {view.status === 'posted' && view.posted_amount_delta !== null && (
            <p style={{ margin: '0.5rem 0 0' }}>
              Posted effect on the seller&apos;s cash balance: Rs {fmtRs(view.posted_amount_delta)} (paid − price; negative = the shop owes the seller).
            </p>
          )}
          {view.narration && <p style={{ margin: '0.5rem 0 0' }}>Narration: {view.narration}</p>}
          {view.status === 'draft' && !view.is_return && (
            <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.75rem' }}>
              <button className="gv-btn-secondary" onClick={() => openEdit(view as unknown as DocRow)}>Edit draft</button>
              <button className="gv-btn-secondary" disabled={busy} onClick={() => openPostConfirm(view as unknown as DocRow)}>Post</button>
            </div>
          )}
          {view.status === 'posted' && !view.is_return && (
            <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.75rem' }}>
              <button className="gv-btn-secondary" onClick={() => openReturn(view as unknown as DocRow)}>Create Return</button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
