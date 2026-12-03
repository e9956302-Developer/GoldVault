'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api';

// Gold Cast Jewellery (spec section 4) + Return (section 5A) — GCJ / GCJR.
// Its calculation chain stays distinct from Gold Cast by design:
//   NetWt  = CastWt * (96 - Mul_Factor) / Div_Factor
//   Labour = Round(LabourPerGram * CastWt, 0)   [per gram — decision 7]
// Net weight rounding is the OWNER RULING (decision 23): the value is
// TRUNCATED to 2 decimal places — the desktop's extra +0.01 bump is NOT
// carried over (7.4433 -> 7.44, not 7.45). The preview below applies the
// same truncation and labels it.
// Settlement lives in the HEADER (decision 12): received gold and received
// labour reduce what the party owes; the received amount is recorded/printed
// and moves the counter physically, but never the party's balance.
// Posted documents are never edited; correction is the paired Return (GCJR).

interface Branch { id: string; name: string; code: string; is_opened: boolean }
interface PartyOpt { id: string; name: string; mobile: string | null; gold_balance: string; amount_balance: string }
interface ProductOpt {
  id: string; name: string; sku: string | null;
  mul_factor: string | null; div_factor: string | null; per_gram_lab: string | null;
}
interface CounterRow { id: string; branch_id: string; name: string; open_session_id: string | null; opened_at: string | null }

interface DocRow {
  id: string;
  party_id: string;
  party_name: string;
  company_doc_no: string | null;
  branch_serial_no: string | null;
  doc_date: string;
  status: string;
  receive_gold: string; receive_amount: string; receive_labour: string;
  is_return: boolean;
  original_document_id: string | null;
  line_count: string | number;
  total_net_weight: string;
  total_cast_weight?: string;
  total_labour?: string;
  deleted_at?: string | null;
  delete_reason?: string | null;
}
interface LineRow {
  id: string;
  product_id: string; product_name: string; product_sku: string | null;
  cast_weight: string; no_of_pieces: string;
  mul_factor: string; div_factor: string; net_weight: string;
  labour_per_gram: string; labour_total: string; gold_rate: string;
  description: string | null;
}
interface DocDetail {
  id: string;
  branch_id: string;
  party_id: string;
  party_name: string;
  company_doc_no: string | null;
  branch_serial_no: string | null;
  doc_date: string;
  status: string;
  receive_gold: string; receive_amount: string; receive_labour: string;
  counter_session_id: string | null;
  narration: string | null;
  posted_gold_delta: string | null;
  posted_amount_delta: string | null;
  is_return: boolean;
  original_document_id: string | null;
  lines: LineRow[];
  totals: { cast_weight: string; net_weight: string; labour_total: string };
}

interface EditLine {
  productId: string;
  castWeight: string;
  noOfPieces: string;
  mulFactor: string;
  divFactor: string;
  labourPerGram: string;
  goldRate: string;
  description: string;
}
const EMPTY_LINE: EditLine = { productId: '', castWeight: '', noOfPieces: '', mulFactor: '', divFactor: '', labourPerGram: '', goldRate: '', description: '' };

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
/** GCJ net weights are stored truncated to 2dp (decision 23) — show 2dp. */
function fmtNet(v: string | number): string {
  return Number(v).toLocaleString('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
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
/** Decision 23: truncate toward zero at 2dp — no rounding, no +0.01 bump. */
function trunc2(v: number): number {
  return Math.trunc(v * 100) / 100;
}

interface LinePreview { net: number; labour: number }

export default function GoldCastJewelleryPage() {
  const [branches, setBranches] = useState<Branch[]>([]);
  const [parties, setParties] = useState<PartyOpt[]>([]);
  const [products, setProducts] = useState<ProductOpt[]>([]);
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
  const [fPartyId, setFPartyId] = useState('');
  const [fDate, setFDate] = useState(today());
  const [fReceiveGold, setFReceiveGold] = useState('');
  const [fReceiveAmount, setFReceiveAmount] = useState('');
  const [fReceiveLabour, setFReceiveLabour] = useState('');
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
      setDocs(await api<DocRow[]>(`/gold-cast-jewellery${qs}`));
    } catch (err: any) { fail(err.message); }
  }, [statusFilter, fail]);

  const loadDeleted = useCallback(async () => {
    try {
      setDeletedDocs(await api<DocRow[]>('/gold-cast-jewellery?deleted=1'));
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
      try { setProducts(await api<ProductOpt[]>('/products?limit=200')); } catch (err: any) { fail(err.message); }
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
  const productById = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const selectedParty = fPartyId ? partyById.get(fPartyId) : undefined;

  const openSessionsFor = useCallback((branchId: string) =>
    counters.filter((c) => c.branch_id === branchId && c.open_session_id), [counters]);
  const effectiveBranchId = editingId ? editBranchId : fBranchId;
  const effectiveSessions = openSessionsFor(effectiveBranchId);

  /** Effective line value: the typed value, else the product default the server will use. */
  const eff = useCallback((raw: string, fallback: string | null | undefined): number | null => {
    const v = parseNum(raw);
    if (v !== null) return v;
    if (raw.trim() !== '') return Number.NaN;
    const d = fallback == null ? null : parseNum(String(fallback));
    return d ?? 0;
  }, []);

  const previewLine = useCallback((l: EditLine): LinePreview | null => {
    const prod = l.productId ? productById.get(l.productId) : undefined;
    if (!prod) return null;
    const cast = parseNum(l.castWeight);
    if (cast === null || Number.isNaN(cast)) return null;
    const mul = eff(l.mulFactor, prod.mul_factor);
    const div = eff(l.divFactor, prod.div_factor);
    const lpg = eff(l.labourPerGram, prod.per_gram_lab);
    if (mul === null || div === null || lpg === null || [mul, div, lpg].some(Number.isNaN)) return null;
    if (div === 0) return null;
    const net = trunc2((cast * (96 - mul)) / div);
    const labour = roundHalfEven(lpg * cast, 0);
    return { net, labour };
  }, [productById, eff]);

  const previews = useMemo(() => lines.map(previewLine), [lines, previewLine]);
  const totals = useMemo(() => {
    let cast = 0; let net = 0; let labour = 0; let complete = lines.length > 0;
    lines.forEach((l, i) => {
      const c = parseNum(l.castWeight);
      if (c !== null && !Number.isNaN(c)) cast += c;
      const p = previews[i];
      if (!p) { complete = false; return; }
      net += p.net; labour += p.labour;
    });
    return { cast, net, labour, complete };
  }, [lines, previews]);

  const balancePreview = useMemo(() => {
    if (!selectedParty || !totals.complete) return null;
    const rg = parseNum(fReceiveGold); const rl = parseNum(fReceiveLabour);
    if ((rg !== null && Number.isNaN(rg)) || (rl !== null && Number.isNaN(rl))) return null;
    const dGold = totals.net - (rg ?? 0);
    const dAmount = totals.labour - (rl ?? 0);
    const oldGold = Number(selectedParty.gold_balance);
    const oldAmount = Number(selectedParty.amount_balance);
    return { oldGold, oldAmount, dGold, dAmount, newGold: oldGold + dGold, newAmount: oldAmount + dAmount };
  }, [selectedParty, totals, fReceiveGold, fReceiveLabour]);

  function resetForm() {
    setEditingId(null); setEditBranchId('');
    setFPartyId(''); setFDate(today());
    setFReceiveGold(''); setFReceiveAmount(''); setFReceiveLabour('');
    setFSessionId(''); setFNarration('');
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
      const d = await api<DocDetail>(`/gold-cast-jewellery/${doc.id}`);
      setEditingId(d.id); setEditBranchId(d.branch_id);
      setFPartyId(d.party_id); setFDate(String(d.doc_date).slice(0, 10));
      setFReceiveGold(String(d.receive_gold)); setFReceiveAmount(String(d.receive_amount)); setFReceiveLabour(String(d.receive_labour));
      setFSessionId(d.counter_session_id ?? ''); setFNarration(d.narration ?? '');
      setLines(d.lines.length > 0 ? d.lines.map((l) => ({
        productId: l.product_id,
        castWeight: String(l.cast_weight),
        noOfPieces: String(l.no_of_pieces),
        mulFactor: String(l.mul_factor),
        divFactor: String(l.div_factor),
        labourPerGram: String(l.labour_per_gram),
        goldRate: String(l.gold_rate),
        description: l.description ?? '',
      })) : [{ ...EMPTY_LINE }]);
      setPanelOpen(true); setView(null); setPostConfirm(null); setReturnFor(null);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err: any) { fail(err.message); }
  }

  async function openView(doc: DocRow) {
    fail('');
    try {
      setView(await api<DocDetail>(`/gold-cast-jewellery/${doc.id}`));
      setPostConfirm(null); setReturnFor(null);
    } catch (err: any) { fail(err.message); }
  }

  async function openPostConfirm(doc: DocRow) {
    fail(''); setNotice('');
    try {
      setPostConfirm(await api<DocDetail>(`/gold-cast-jewellery/${doc.id}`));
      setView(null); setReturnFor(null);
    } catch (err: any) { fail(err.message); }
  }

  async function openReturn(doc: DocRow) {
    fail(''); setNotice('');
    try {
      const d = await api<DocDetail>(`/gold-cast-jewellery/${doc.id}`);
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

  function chooseProduct(i: number, productId: string) {
    const prod = productById.get(productId);
    setLine(i, {
      productId,
      mulFactor: prod?.mul_factor ?? '',
      divFactor: prod?.div_factor ?? '',
      labourPerGram: prod?.per_gram_lab ?? '',
    });
  }

  function validateForm(): Record<string, unknown> | null {
    if (!editingId && !fBranchId) { fail('Choose the branch.'); return null; }
    if (!fPartyId) { fail('Choose the party.'); return null; }
    if (!fDate) { fail('Choose the document date.'); return null; }
    for (const [label, raw] of [['received gold', fReceiveGold], ['received amount', fReceiveAmount], ['received labour', fReceiveLabour]] as const) {
      const v = parseNum(raw);
      if (v !== null && Number.isNaN(v)) { fail(`The ${label} value is not a number.`); return null; }
    }
    if (lines.length === 0) { fail('Add at least one cast line.'); return null; }
    const outLines: Record<string, unknown>[] = [];
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      if (!l.productId) { fail(`Line ${i + 1}: choose the product.`); return null; }
      const cast = parseNum(l.castWeight);
      if (cast === null || Number.isNaN(cast)) { fail(`Line ${i + 1}: enter the cast weight.`); return null; }
      for (const [label, raw] of [['number of pieces', l.noOfPieces], ['mul factor', l.mulFactor], ['div factor', l.divFactor], ['labour per gram', l.labourPerGram], ['gold rate', l.goldRate]] as const) {
        const v = parseNum(raw);
        if (v !== null && Number.isNaN(v)) { fail(`Line ${i + 1}: the ${label} value is not a number.`); return null; }
      }
      const out: Record<string, unknown> = { productId: l.productId, castWeight: String(cast) };
      if (l.noOfPieces.trim() !== '') out.noOfPieces = l.noOfPieces.trim();
      if (l.mulFactor.trim() !== '') out.mulFactor = l.mulFactor.trim();
      if (l.divFactor.trim() !== '') out.divFactor = l.divFactor.trim();
      if (l.labourPerGram.trim() !== '') out.labourPerGram = l.labourPerGram.trim();
      if (l.goldRate.trim() !== '') out.goldRate = l.goldRate.trim();
      if (l.description.trim() !== '') out.description = l.description.trim();
      outLines.push(out);
    }
    const body: Record<string, unknown> = {
      partyId: fPartyId,
      docDate: fDate,
      receiveGold: String(parseNum(fReceiveGold) ?? 0),
      receiveAmount: String(parseNum(fReceiveAmount) ?? 0),
      receiveLabour: String(parseNum(fReceiveLabour) ?? 0),
      counterSessionId: fSessionId || undefined,
      narration: fNarration.trim() || undefined,
      lines: outLines,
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
        await api(`/gold-cast-jewellery/${editingId}`, { method: 'PATCH', body: JSON.stringify(body) });
        notify('Draft updated — its lines were recomputed by the server.');
      } else {
        await api('/gold-cast-jewellery', { method: 'POST', body: JSON.stringify(body) });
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
      const r = await api<any>(`/gold-cast-jewellery/${postConfirm.id}/post`, { method: 'POST', body: '{}' });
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
      const r = await api<any>(`/gold-cast-jewellery/${returnFor.id}/return`, {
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
      await api(`/gold-cast-jewellery/${id}`, { method: 'DELETE', body: JSON.stringify({ reason: deleteReason.trim() }) });
      setDeletingId(null); setDeleteReason('');
      notify('Draft deleted (it can be restored from the deleted view).');
      if (editingId === id) { setPanelOpen(false); setEditingId(null); }
      await reload();
    } catch (err: any) { fail(err.message); } finally { setBusy(false); }
  }

  async function restore(id: string) {
    setBusy(true); fail(''); setNotice('');
    try {
      await api(`/gold-cast-jewellery/${id}/restore`, { method: 'POST', body: '{}' });
      notify('Document restored.');
      await reload();
    } catch (err: any) { fail(err.message); } finally { setBusy(false); }
  }

  const returnSessions = returnFor ? openSessionsFor(returnFor.branch_id) : [];

  return (
    <div>
      <h1 style={{ marginTop: 0 }}>Gold Cast Jewellery</h1>
      <p className="gv-muted" style={{ marginTop: '-0.5rem' }}>
        Cast gold is worked into finished jewellery pieces: each line converts the cast weight with the
        product&apos;s mul/div factors into a net weight — truncated to 2 decimal places, never rounded up —
        plus per-gram labour. The party owes the net weight and the labour; gold and labour received up front
        (the header settlement) reduce that. Posted documents are never edited; a mistake is corrected with
        the paired Return (GCJR).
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
          <button className="gv-btn" style={{ width: 'auto', marginLeft: 'auto' }} onClick={openCreate}>New Gold Cast Jewellery</button>
        )}
      </div>

      {/* ---------- create / edit panel ---------- */}
      {panelOpen && !showDeleted && (
        <form onSubmit={saveDraft} className="gv-card" style={{ padding: '1.25rem', marginBottom: '1.25rem' }}>
          <h3 style={{ marginTop: 0 }}>{editingId ? 'Edit draft — Gold Cast Jewellery (GCJ)' : 'New Gold Cast Jewellery (GCJ)'}</h3>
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
                <label>Branch</label>
                <p style={{ margin: '0.35rem 0' }}>The branch cannot change on a draft; delete it and create a new one if it is wrong.</p>
              </div>
            )}
            <div className="gv-field">
              <label>Party</label>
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
                  Current balance — Gold: {fmtGold(selectedParty.gold_balance)} g · Cash: Rs {fmtRs(selectedParty.amount_balance)} (positive = owes the shop).
                </span>
              )}
            </div>
            <div className="gv-field">
              <label>Date</label>
              <input type="date" required value={fDate} onChange={(e) => setFDate(e.target.value)} />
              <span className="gv-muted" style={{ fontSize: '0.85rem' }}>Document numbers take their year from this date.</span>
            </div>
            <div className="gv-field">
              <label>Counter session (physical settlement)</label>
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
                    No counter session is open for this branch — open one from the Counters screen first if the
                    received gold/cash should move the counter. The document can still be saved without one.
                  </span>
                </>
              )}
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(16rem, 100%), 1fr))', gap: '0 1rem' }}>
            <div className="gv-field">
              <label>Gold received (g)</label>
              <input inputMode="decimal" value={fReceiveGold} onChange={(e) => setFReceiveGold(e.target.value)} placeholder="0.000" />
              <span className="gv-muted" style={{ fontSize: '0.85rem' }}>Pure gold the party handed over — reduces the gold they owe.</span>
            </div>
            <div className="gv-field">
              <label>Labour received (Rs)</label>
              <input inputMode="decimal" value={fReceiveLabour} onChange={(e) => setFReceiveLabour(e.target.value)} placeholder="0.00" />
              <span className="gv-muted" style={{ fontSize: '0.85rem' }}>Labour charges already paid — reduces the cash they owe.</span>
            </div>
            <div className="gv-field">
              <label>Amount received (Rs)</label>
              <input inputMode="decimal" value={fReceiveAmount} onChange={(e) => setFReceiveAmount(e.target.value)} placeholder="0.00" />
              <span className="gv-muted" style={{ fontSize: '0.85rem' }}>Recorded on the voucher and moved at the counter, but — as in the desktop — it does not change the party&apos;s balance.</span>
            </div>
            <div className="gv-field">
              <label>Narration</label>
              <input value={fNarration} onChange={(e) => setFNarration(e.target.value)} placeholder="Optional note on this document" />
            </div>
          </div>

          {/* ---------- line editor ---------- */}
          <h4 style={{ marginBottom: '0.5rem' }}>Jewellery lines</h4>
          {lines.map((l, i) => {
            const p = previews[i];
            const prod = l.productId ? productById.get(l.productId) : undefined;
            const labourUnmaintained = !!prod && (parseNum(String(prod.per_gram_lab ?? '')) ?? 0) === 0;
            return (
              <div key={i} style={{ border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)', padding: '0.75rem 1rem', marginBottom: '0.75rem' }}>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(13rem, 100%), 1fr))', gap: '0 1rem' }}>
                  <div className="gv-field">
                    <label>Product</label>
                    <select value={l.productId} onChange={(e) => chooseProduct(i, e.target.value)} style={selectStyle}>
                      <option value="">Select product…</option>
                      {products.map((pr) => (
                        <option key={pr.id} value={pr.id}>{pr.name}{pr.sku ? ` — ${pr.sku}` : ''}</option>
                      ))}
                    </select>
                    <span className="gv-muted" style={{ fontSize: '0.85rem' }}>Choosing a product fills its mul/div factors and labour rate below — adjust them for this line if needed.</span>
                  </div>
                  <div className="gv-field">
                    <label>Cast weight (g)</label>
                    <input inputMode="decimal" value={l.castWeight} onChange={(e) => setLine(i, { castWeight: e.target.value })} placeholder="0.000" style={inputStyle} />
                  </div>
                  <div className="gv-field">
                    <label>No. of pieces</label>
                    <input inputMode="decimal" value={l.noOfPieces} onChange={(e) => setLine(i, { noOfPieces: e.target.value })} placeholder="0" style={inputStyle} />
                    <span className="gv-muted" style={{ fontSize: '0.85rem' }}>Posting takes these pieces out of this product&apos;s stock.</span>
                  </div>
                  <div className="gv-field">
                    <label>Mul factor</label>
                    <input inputMode="decimal" value={l.mulFactor} onChange={(e) => setLine(i, { mulFactor: e.target.value })} placeholder="Product default" style={inputStyle} />
                  </div>
                  <div className="gv-field">
                    <label>Div factor</label>
                    <input inputMode="decimal" value={l.divFactor} onChange={(e) => setLine(i, { divFactor: e.target.value })} placeholder="Product default" style={inputStyle} />
                  </div>
                  <div className="gv-field">
                    <label>Labour per gram (Rs)</label>
                    <input inputMode="decimal" value={l.labourPerGram} onChange={(e) => setLine(i, { labourPerGram: e.target.value })} placeholder="Product default" style={inputStyle} />
                    {labourUnmaintained && (
                      <span className="gv-muted" style={{ fontSize: '0.85rem' }}>
                        This product&apos;s per-gram labour rate was never maintained, so it defaults to 0 — this
                        line&apos;s labour stays Rs 0 unless you type a rate here (or set it on the product).
                      </span>
                    )}
                  </div>
                  <div className="gv-field">
                    <label>Gold rate (Rs/g, for the voucher)</label>
                    <input inputMode="decimal" value={l.goldRate} onChange={(e) => setLine(i, { goldRate: e.target.value })} placeholder="0.00" style={inputStyle} />
                  </div>
                  <div className="gv-field">
                    <label>Description</label>
                    <input value={l.description} onChange={(e) => setLine(i, { description: e.target.value })} placeholder="Optional" style={inputStyle} />
                  </div>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
                  <span className="gv-muted" style={{ fontSize: '0.9rem' }}>
                    {p
                      ? <>Preview — Net weight: {fmtNet(p.net)} g (truncated to 2 decimal places — never rounded up) · Labour: Rs {fmtRs(p.labour)}</>
                      : 'Preview appears once a product and cast weight are entered (and the div factor is not zero).'}
                  </span>
                  <button type="button" className="gv-btn-secondary" disabled={lines.length <= 1} onClick={() => setLines((cur) => cur.filter((_, idx) => idx !== i))}>Remove line</button>
                </div>
              </div>
            );
          })}
          <button type="button" className="gv-btn-secondary" onClick={() => setLines((cur) => [...cur, { ...EMPTY_LINE }])}>Add line</button>

          <p style={{ borderLeft: '0.25rem solid var(--gv-accent)', padding: '0.5rem 0.75rem', background: 'var(--gv-bg)', marginTop: '1rem' }}>
            <strong>Totals preview</strong> — Cast: {fmtGold(totals.cast)} g · Net: {fmtNet(totals.net)} g · Labour: Rs {fmtRs(totals.labour)}.
            {balancePreview && selectedParty && (
              <> Effect on {selectedParty.name}&apos;s balance if posted: Gold {fmtGold(balancePreview.oldGold)} g → {fmtGold(balancePreview.newGold)} g
              ({balancePreview.dGold >= 0 ? '+' : ''}{fmtGold(balancePreview.dGold)} g) · Cash Rs {fmtRs(balancePreview.oldAmount)} → Rs {fmtRs(balancePreview.newAmount)}
              ({balancePreview.dAmount >= 0 ? '+' : ''}Rs {fmtRs(balancePreview.dAmount)}).</>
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
          {docs !== null && docs.length === 0 && <p className="gv-muted">No Gold Cast Jewellery documents match this filter yet — create the first one above.</p>}
          {docs !== null && docs.length > 0 && (
            <div style={{ overflowX: 'auto' }}>
              <table className="gv-table">
                <thead>
                  <tr><th>Number</th><th>Date</th><th>Party</th><th className="gv-num">Lines</th><th className="gv-num">Cast (g)</th><th className="gv-num">Net (g)</th><th className="gv-num">Labour (Rs)</th><th>Status</th><th></th></tr>
                </thead>
                <tbody>
                  {docs.map((d) => (
                    <tr key={d.id}>
                      <td>
                        {d.status === 'posted'
                          ? <>{d.company_doc_no ?? '—'}<br /><span className="gv-muted">{d.branch_serial_no ?? ''}</span></>
                          : <span className="gv-muted">Draft</span>}
                        {d.is_return && <><br /><span className="gv-muted" style={{ fontSize: '0.85rem' }}>Return (GCJR)</span></>}
                      </td>
                      <td>{fmtDate(d.doc_date)}</td>
                      <td>{d.party_name}</td>
                      <td className="gv-num">{d.line_count}</td>
                      <td className="gv-num">{fmtGold(d.total_cast_weight)}</td>
                      <td className="gv-num">{fmtNet(d.total_net_weight)}</td>
                      <td className="gv-num">{fmtRs(d.total_labour)}</td>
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
          <p className="gv-muted" style={{ fontSize: '0.85rem' }}>Showing up to the 100 most recent documents. Cast and labour totals are on each document&apos;s View panel — the list carries net weight only.</p>
        </>
      )}

      {/* ---------- deleted view ---------- */}
      {showDeleted && (
        <>
          {deletedDocs === null && <p className="gv-muted">Loading…</p>}
          {deletedDocs !== null && deletedDocs.length === 0 && <p className="gv-muted">No deleted Gold Cast Jewellery documents.</p>}
          {deletedDocs !== null && deletedDocs.length > 0 && (
            <div style={{ overflowX: 'auto' }}>
              <table className="gv-table">
                <thead><tr><th>Date</th><th>Party</th><th className="gv-num">Lines</th><th className="gv-num">Net (g)</th><th>Delete reason</th><th></th></tr></thead>
                <tbody>
                  {deletedDocs.map((d) => (
                    <tr key={d.id}>
                      <td>{fmtDate(d.doc_date)}</td>
                      <td>{d.party_name}</td>
                      <td className="gv-num">{d.line_count}</td>
                      <td className="gv-num">{fmtNet(d.total_net_weight)}</td>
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
          <h4 style={{ marginTop: 0 }}>Post this Gold Cast Jewellery document?</h4>
          <p style={{ margin: '0.25rem 0' }}>
            Party: <strong>{postConfirm.party_name}</strong> · Date: <strong>{fmtDate(postConfirm.doc_date)}</strong> ·{' '}
            Cast: <strong>{fmtGold(postConfirm.totals.cast_weight)} g</strong> · Net: <strong>{fmtNet(postConfirm.totals.net_weight)} g</strong> ·{' '}
            Labour: <strong>Rs {fmtRs(postConfirm.totals.labour_total)}</strong> ·{' '}
            Settlement received: <strong>{fmtGold(postConfirm.receive_gold)} g gold · Rs {fmtRs(postConfirm.receive_labour)} labour</strong>
            {Number(postConfirm.receive_amount) !== 0 && <> · Rs {fmtRs(postConfirm.receive_amount)} amount (recorded, counter only)</>}
          </p>
          <p className="gv-muted" style={{ margin: '0.25rem 0' }}>
            Posting assigns the permanent document numbers (GCJ-year-… and GCJ-branch-year-…), charges the party&apos;s
            balance and takes the pieces and cast weight out of stock immediately, and cannot be unposted — a mistake
            is corrected afterwards with the paired Return (GCJR).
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
            The Return (GCJR) <strong>fully reverses</strong> this Gold Cast Jewellery document — it posts the exact
            inverse of the original&apos;s recorded effect
            {returnFor.posted_gold_delta !== null && <> (gold {fmtGold(returnFor.posted_gold_delta)} g · cash Rs {fmtRs(returnFor.posted_amount_delta ?? '0')})</>}
            {' '}and puts the pieces and cast weight back into stock, whatever the party&apos;s balance has done since.
            The original stays posted; both documents remain on record.
          </p>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(16rem, 100%), 1fr))', gap: '0 1rem', marginTop: '0.5rem' }}>
            <div className="gv-field">
              <label>Return date</label>
              <input type="date" value={returnDate} onChange={(e) => setReturnDate(e.target.value)} />
            </div>
            <div className="gv-field">
              <label>Counter session (reverses the physical settlement)</label>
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
              Gold Cast Jewellery{view.is_return ? ' — Return (GCJR)' : ''} · {fmtDate(view.doc_date)} · {view.status === 'posted' ? 'Posted' : 'Draft'}
            </h4>
            <button className="gv-btn-secondary" onClick={() => setView(null)}>Close</button>
          </div>
          <p className="gv-muted" style={{ margin: '0.35rem 0' }}>
            Party: <strong style={{ color: 'var(--gv-ink)' }}>{view.party_name}</strong> ·{' '}
            {view.status === 'posted'
              ? <>Company document no. {view.company_doc_no ?? '—'} · Branch serial {view.branch_serial_no ?? '—'}</>
              : 'Draft — numbers are assigned on posting.'}
            {view.is_return && <> · Return of the original document</>}
          </p>
          <div style={{ overflowX: 'auto' }}>
            <table className="gv-table">
              <thead>
                <tr><th>Product</th><th className="gv-num">Pieces</th><th className="gv-num">Cast (g)</th><th className="gv-num">Mul</th><th className="gv-num">Div</th><th className="gv-num">Net (g)</th><th className="gv-num">Labour /g (Rs)</th><th className="gv-num">Labour (Rs)</th><th className="gv-num">Rate (Rs/g)</th></tr>
              </thead>
              <tbody>
                {view.lines.map((l) => (
                  <tr key={l.id}>
                    <td>{l.product_name}{l.product_sku ? <span className="gv-muted"> — {l.product_sku}</span> : ''}{l.description ? <><br /><span className="gv-muted" style={{ fontSize: '0.85rem' }}>{l.description}</span></> : ''}</td>
                    <td className="gv-num">{l.no_of_pieces}</td>
                    <td className="gv-num">{fmtGold(l.cast_weight)}</td>
                    <td className="gv-num">{l.mul_factor}</td>
                    <td className="gv-num">{l.div_factor}</td>
                    <td className="gv-num">{fmtNet(l.net_weight)}</td>
                    <td className="gv-num">{fmtRs(l.labour_per_gram)}</td>
                    <td className="gv-num">{fmtRs(l.labour_total)}</td>
                    <td className="gv-num">{fmtRs(l.gold_rate)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td><strong>Totals</strong></td>
                  <td></td>
                  <td className="gv-num"><strong>{fmtGold(view.totals.cast_weight)}</strong></td>
                  <td></td><td></td>
                  <td className="gv-num"><strong>{fmtNet(view.totals.net_weight)}</strong></td>
                  <td></td>
                  <td className="gv-num"><strong>{fmtRs(view.totals.labour_total)}</strong></td>
                  <td></td>
                </tr>
              </tfoot>
            </table>
          </div>
          <p style={{ margin: '0.5rem 0 0' }}>
            Settlement received — Gold: {fmtGold(view.receive_gold)} g · Labour: Rs {fmtRs(view.receive_labour)} · Amount: Rs {fmtRs(view.receive_amount)} (recorded; does not change the balance).
          </p>
          {view.status === 'posted' && view.posted_gold_delta !== null && (
            <p style={{ margin: '0.5rem 0 0' }}>
              Posted effect on the party&apos;s balance — Gold: {fmtGold(view.posted_gold_delta)} g · Cash: Rs {fmtRs(view.posted_amount_delta ?? '0')} (positive = owes the shop more).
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
