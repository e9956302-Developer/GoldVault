'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api';

// Jewellery Receive (spec section 4) + Jewellery Receive Return (section 5A,
// decision 11) — JR / JRR. Finished jewellery comes back from the karigar /
// customer: each line runs the RECEIVE chain, which is its OWN design
// (decision 8 — never unified with the Order chain). It mirrors
// posting/jewellery-receive.formula.ts exactly:
//   NetWt = CastWt * (96 - Mul) / Div  +  CastWt / 11.664 * Labour / GoldRate
// The second term converts the line's labour amount into GOLD at the gold
// rate and adds it to the net weight (labour charged in gold); the tola here
// is 11.664 g. Net weight is stored at 4dp half-even — there is NO
// roundedDecimalUp bump in this chain.
// Posting (settlement in the header, decision 12):
//   Gold balance   += -SUM(NetWt) + Paid_Gold
//   Amount balance += -Paid_Labour        [Paid_Amount NEVER moves the balance —
//                                          it is recorded and moves the counter only]
// Stock comes IN per line (pieces + cast weight). The sale_return flag is a
// record-only marker with NO posting effect, and order_ref is free text for
// reference only — there is deliberately NO document link to Jewellery Order
// (desktop design); settlement flows through the balances only.
// Posted documents are never edited; correction is the paired Return (JRR),
// which posts the exact inverse of the original's recorded deltas.
// The per-line figures below are previews mirroring the server formula —
// the server computes the posted figures.

interface Branch { id: string; name: string; code: string; is_opened: boolean }
interface PartyOpt { id: string; name: string; mobile: string | null; gold_balance: string; amount_balance: string }
interface ProductOpt {
  id: string; name: string; sku: string | null;
  mul_factor: string | null; div_factor: string | null;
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
  sale_return: boolean;
  order_ref: string | null;
  paid_gold: string;
  paid_amount: string;
  paid_labour: string;
  is_return: boolean;
  original_document_id: string | null;
  line_count: string | number;
  total_net_weight: string;
  deleted_at?: string | null;
  delete_reason?: string | null;
}
interface LineRow {
  id: string;
  product_id: string; product_name: string; product_sku: string | null;
  cast_weight: string; no_of_pieces: string;
  mul_factor: string; div_factor: string;
  labour_amount: string; gold_rate: string; net_weight: string;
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
  sale_return: boolean;
  order_ref: string | null;
  paid_gold: string;
  paid_amount: string;
  paid_labour: string;
  counter_session_id: string | null;
  narration: string | null;
  posted_gold_delta: string | null;
  posted_amount_delta: string | null;
  is_return: boolean;
  original_document_id: string | null;
  lines: LineRow[];
  totals: { cast_weight: string; net_weight: string };
}

interface EditLine {
  productId: string;
  castWeight: string;
  noOfPieces: string;
  mulFactor: string;
  divFactor: string;
  labourAmount: string;
  goldRate: string;
  description: string;
}
const EMPTY_LINE: EditLine = { productId: '', castWeight: '', noOfPieces: '', mulFactor: '', divFactor: '', labourAmount: '', goldRate: '', description: '' };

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

interface LinePreview { base: number; labourInGold: number; net: number }

export default function JewelleryReceivePage() {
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
  const [fPaidGold, setFPaidGold] = useState('');
  const [fPaidLabour, setFPaidLabour] = useState('');
  const [fPaidAmount, setFPaidAmount] = useState('');
  const [fSaleReturn, setFSaleReturn] = useState(false);
  const [fOrderRef, setFOrderRef] = useState('');
  const [fNarration, setFNarration] = useState('');
  const [fSessionId, setFSessionId] = useState('');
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
      setDocs(await api<DocRow[]>(`/jewellery-receive${qs}`));
    } catch (err: any) { fail(err.message); }
  }, [statusFilter, fail]);

  const loadDeleted = useCallback(async () => {
    try {
      setDeletedDocs(await api<DocRow[]>('/jewellery-receive?deleted=1'));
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
    const labour = parseNum(l.labourAmount) ?? 0;
    const rate = parseNum(l.goldRate) ?? 0;
    if (mul === null || div === null || [mul, div, labour, rate].some(Number.isNaN)) return null;
    if (div === 0) return null;
    // The receive chain (decision 8 — its own design; tola = 11.664 g):
    const base = (cast * (96 - mul)) / div;
    let labourInGold: number;
    if (rate === 0) {
      if (labour !== 0) return null; // labour cannot be converted to gold without a rate
      labourInGold = 0;
    } else {
      labourInGold = (cast / 11.664) * labour / rate;
    }
    const net = roundHalfEven(base + labourInGold, 4);
    return { base, labourInGold, net };
  }, [productById, eff]);

  const previews = useMemo(() => lines.map(previewLine), [lines, previewLine]);
  const totals = useMemo(() => {
    let cast = 0; let net = 0; let complete = lines.length > 0;
    lines.forEach((l, i) => {
      const c = parseNum(l.castWeight);
      if (c !== null && !Number.isNaN(c)) cast += c;
      const p = previews[i];
      if (!p) { complete = false; return; }
      net += p.net;
    });
    return { cast, net, complete };
  }, [lines, previews]);

  /** Posting-effect preview: gold -= net, then += paid gold (3dp, as posted);
   *  amount -= paid labour only. */
  const balancePreview = useMemo(() => {
    if (!selectedParty || !totals.complete) return null;
    const pg = parseNum(fPaidGold); const pl = parseNum(fPaidLabour);
    if ((pg !== null && Number.isNaN(pg)) || (pl !== null && Number.isNaN(pl))) return null;
    const dGold = roundHalfEven(-totals.net + (pg ?? 0), 3);
    const dAmount = -(pl ?? 0);
    const oldGold = Number(selectedParty.gold_balance);
    const oldAmount = Number(selectedParty.amount_balance);
    return { oldGold, oldAmount, dGold, dAmount, newGold: oldGold + dGold, newAmount: oldAmount + dAmount };
  }, [selectedParty, totals, fPaidGold, fPaidLabour]);

  function resetForm() {
    setEditingId(null); setEditBranchId('');
    setFPartyId(''); setFDate(today());
    setFPaidGold(''); setFPaidLabour(''); setFPaidAmount('');
    setFSaleReturn(false); setFOrderRef(''); setFNarration('');
    setFSessionId('');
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
      const d = await api<DocDetail>(`/jewellery-receive/${doc.id}`);
      setEditingId(d.id); setEditBranchId(d.branch_id);
      setFPartyId(d.party_id); setFDate(String(d.doc_date).slice(0, 10));
      setFPaidGold(String(d.paid_gold)); setFPaidLabour(String(d.paid_labour)); setFPaidAmount(String(d.paid_amount));
      setFSaleReturn(!!d.sale_return); setFOrderRef(d.order_ref ?? ''); setFNarration(d.narration ?? '');
      setFSessionId(d.counter_session_id ?? '');
      setLines(d.lines.length > 0 ? d.lines.map((l) => ({
        productId: l.product_id,
        castWeight: String(l.cast_weight),
        noOfPieces: String(l.no_of_pieces),
        mulFactor: String(l.mul_factor),
        divFactor: String(l.div_factor),
        labourAmount: String(l.labour_amount),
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
      setView(await api<DocDetail>(`/jewellery-receive/${doc.id}`));
      setPostConfirm(null); setReturnFor(null);
    } catch (err: any) { fail(err.message); }
  }

  async function openPostConfirm(doc: DocRow) {
    fail(''); setNotice('');
    try {
      setPostConfirm(await api<DocDetail>(`/jewellery-receive/${doc.id}`));
      setView(null); setReturnFor(null);
    } catch (err: any) { fail(err.message); }
  }

  async function openReturn(doc: DocRow) {
    fail(''); setNotice('');
    try {
      const d = await api<DocDetail>(`/jewellery-receive/${doc.id}`);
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
    });
  }

  function validateForm(): Record<string, unknown> | null {
    if (!editingId && !fBranchId) { fail('Choose the branch.'); return null; }
    if (!fPartyId) { fail('Choose the party.'); return null; }
    if (!fDate) { fail('Choose the document date.'); return null; }
    for (const [label, raw] of [['paid gold', fPaidGold], ['paid labour', fPaidLabour], ['paid amount', fPaidAmount]] as const) {
      const v = parseNum(raw);
      if (v !== null && Number.isNaN(v)) { fail(`The ${label} value is not a number.`); return null; }
    }
    if (lines.length === 0) { fail('Add at least one receive line.'); return null; }
    const outLines: Record<string, unknown>[] = [];
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      if (!l.productId) { fail(`Line ${i + 1}: choose the product.`); return null; }
      const cast = parseNum(l.castWeight);
      if (cast === null || Number.isNaN(cast)) { fail(`Line ${i + 1}: enter the cast weight.`); return null; }
      for (const [label, raw] of [['pieces', l.noOfPieces], ['mul factor', l.mulFactor], ['div factor', l.divFactor], ['labour amount', l.labourAmount], ['gold rate', l.goldRate]] as const) {
        const v = parseNum(raw);
        if (v !== null && Number.isNaN(v)) { fail(`Line ${i + 1}: the ${label} value is not a number.`); return null; }
      }
      const prod = productById.get(l.productId);
      const divEff = eff(l.divFactor, prod?.div_factor);
      if (divEff === null || Number.isNaN(divEff) || divEff === 0) { fail(`Line ${i + 1}: the div factor cannot be zero — the net weight divides by it.`); return null; }
      const labour = parseNum(l.labourAmount) ?? 0;
      const rate = parseNum(l.goldRate) ?? 0;
      if (labour !== 0 && rate === 0) { fail(`Line ${i + 1}: enter the gold rate — the line's labour is converted into gold at that rate.`); return null; }
      const out: Record<string, unknown> = { productId: l.productId, castWeight: String(cast) };
      if (l.noOfPieces.trim() !== '') out.noOfPieces = l.noOfPieces.trim();
      if (l.mulFactor.trim() !== '') out.mulFactor = l.mulFactor.trim();
      if (l.divFactor.trim() !== '') out.divFactor = l.divFactor.trim();
      if (l.labourAmount.trim() !== '') out.labourAmount = l.labourAmount.trim();
      if (l.goldRate.trim() !== '') out.goldRate = l.goldRate.trim();
      if (l.description.trim() !== '') out.description = l.description.trim();
      outLines.push(out);
    }
    const body: Record<string, unknown> = {
      partyId: fPartyId,
      docDate: fDate,
      saleReturn: fSaleReturn,
      lines: outLines,
    };
    if (fOrderRef.trim() !== '') body.orderRef = fOrderRef.trim();
    if (fPaidGold.trim() !== '') body.paidGold = fPaidGold.trim();
    if (fPaidLabour.trim() !== '') body.paidLabour = fPaidLabour.trim();
    if (fPaidAmount.trim() !== '') body.paidAmount = fPaidAmount.trim();
    if (fNarration.trim() !== '') body.narration = fNarration.trim();
    if (fSessionId) body.counterSessionId = fSessionId;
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
        await api(`/jewellery-receive/${editingId}`, { method: 'PATCH', body: JSON.stringify(body) });
        notify('Draft updated — its lines were recomputed by the server.');
      } else {
        await api('/jewellery-receive', { method: 'POST', body: JSON.stringify(body) });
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
      const r = await api<any>(`/jewellery-receive/${postConfirm.id}/post`, { method: 'POST', body: '{}' });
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
      const r = await api<any>(`/jewellery-receive/${returnFor.id}/return`, {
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
      await api(`/jewellery-receive/${id}`, { method: 'DELETE', body: JSON.stringify({ reason: deleteReason.trim() }) });
      setDeletingId(null); setDeleteReason('');
      notify('Draft deleted (it can be restored from the deleted view).');
      if (editingId === id) { setPanelOpen(false); setEditingId(null); }
      await reload();
    } catch (err: any) { fail(err.message); } finally { setBusy(false); }
  }

  async function restore(id: string) {
    setBusy(true); fail(''); setNotice('');
    try {
      await api(`/jewellery-receive/${id}/restore`, { method: 'POST', body: '{}' });
      notify('Document restored.');
      await reload();
    } catch (err: any) { fail(err.message); } finally { setBusy(false); }
  }

  const returnSessions = returnFor ? openSessionsFor(returnFor.branch_id) : [];
  const postConfirmEffect = postConfirm ? {
    dGold: roundHalfEven(-Number(postConfirm.totals.net_weight) + Number(postConfirm.paid_gold), 3),
    dAmount: -Number(postConfirm.paid_labour),
  } : null;

  return (
    <div>
      <h1 style={{ marginTop: 0 }}>Jewellery Receive</h1>
      <p className="gv-muted" style={{ marginTop: '-0.5rem' }}>
        Finished jewellery received back: each line&apos;s net weight is its cast weight converted through the
        mul/div factors, plus the line&apos;s labour converted into gold at the gold rate (a tola is 11.664 g
        here). Receive calculations are their own design — they are deliberately NOT the Order chain. Posting
        reduces the party&apos;s gold balance by the total net weight (less any gold paid with it) and their
        cash balance by the labour paid; the pieces and cast weights come into stock. Posted documents are
        never edited; a mistake is corrected with the paired Return (JRR).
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
          <button className="gv-btn" style={{ width: 'auto', marginLeft: 'auto' }} onClick={openCreate}>New Jewellery Receive</button>
        )}
      </div>

      {/* ---------- create / edit panel ---------- */}
      {panelOpen && !showDeleted && (
        <form onSubmit={saveDraft} className="gv-card" style={{ padding: '1.25rem', marginBottom: '1.25rem' }}>
          <h3 style={{ marginTop: 0 }}>{editingId ? 'Edit draft — Jewellery Receive (JR)' : 'New Jewellery Receive (JR)'}</h3>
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
              <label>Counter session (the settlement paid out moves here)</label>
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
                    gold/cash paid out should move the counter. The document can still be saved without one.
                  </span>
                </>
              )}
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(16rem, 100%), 1fr))', gap: '0 1rem' }}>
            <div className="gv-field">
              <label>Gold paid (g)</label>
              <input inputMode="decimal" value={fPaidGold} onChange={(e) => setFPaidGold(e.target.value)} placeholder="0.000" />
              <span className="gv-muted" style={{ fontSize: '0.85rem' }}>Pure gold paid to the party with this receive — added back against the net weight taken off their gold balance.</span>
            </div>
            <div className="gv-field">
              <label>Labour paid (Rs)</label>
              <input inputMode="decimal" value={fPaidLabour} onChange={(e) => setFPaidLabour(e.target.value)} placeholder="0.00" />
              <span className="gv-muted" style={{ fontSize: '0.85rem' }}>The only cash figure that moves the party&apos;s balance — it reduces what they owe.</span>
            </div>
            <div className="gv-field">
              <label>Amount paid (Rs)</label>
              <input inputMode="decimal" value={fPaidAmount} onChange={(e) => setFPaidAmount(e.target.value)} placeholder="0.00" />
              <span className="gv-muted" style={{ fontSize: '0.85rem' }}>Recorded on the voucher and moved at the counter, but — as in the desktop — it does not change the party&apos;s balance.</span>
            </div>
            <div className="gv-field">
              <label>Order reference (for information only)</label>
              <input value={fOrderRef} onChange={(e) => setFOrderRef(e.target.value)} placeholder="e.g. the order number, written by hand" />
              <span className="gv-muted" style={{ fontSize: '0.85rem' }}>Free text to help you find the related order. It is not a system link — Orders and Receives settle through the balances, as the desktop worked.</span>
            </div>
            <div className="gv-field">
              <label style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', cursor: 'pointer', marginTop: '1.6rem' }}>
                <input type="checkbox" checked={fSaleReturn} onChange={(e) => setFSaleReturn(e.target.checked)} /> Sale return
              </label>
              <span className="gv-muted" style={{ fontSize: '0.85rem' }}>Record-only flag: it marks the document as a sale return on the record and has no effect on the balances or stock.</span>
            </div>
            <div className="gv-field">
              <label>Narration</label>
              <input value={fNarration} onChange={(e) => setFNarration(e.target.value)} placeholder="Optional note on this document" />
            </div>
          </div>

          {/* ---------- line editor ---------- */}
          <h4 style={{ marginBottom: '0.5rem' }}>Receive lines</h4>
          {lines.map((l, i) => {
            const p = previews[i];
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
                    <span className="gv-muted" style={{ fontSize: '0.85rem' }}>Choosing a product fills its mul and div factors below — adjust them for this line if needed.</span>
                  </div>
                  <div className="gv-field">
                    <label>Cast weight (g)</label>
                    <input inputMode="decimal" value={l.castWeight} onChange={(e) => setLine(i, { castWeight: e.target.value })} placeholder="0.000" style={inputStyle} />
                  </div>
                  <div className="gv-field">
                    <label>Pieces</label>
                    <input inputMode="decimal" value={l.noOfPieces} onChange={(e) => setLine(i, { noOfPieces: e.target.value })} placeholder="0" style={inputStyle} />
                    <span className="gv-muted" style={{ fontSize: '0.85rem' }}>Posting brings these pieces and the cast weight into stock.</span>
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
                    <label>Labour (Rs — charged in gold)</label>
                    <input inputMode="decimal" value={l.labourAmount} onChange={(e) => setLine(i, { labourAmount: e.target.value })} placeholder="0.00" style={inputStyle} />
                    <span className="gv-muted" style={{ fontSize: '0.85rem' }}>Converted into gold at the gold rate and added to the net weight.</span>
                  </div>
                  <div className="gv-field">
                    <label>Gold rate (Rs/g)</label>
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
                      ? <>Preview — Converted weight: {fmtGold4(p.base)} g · Labour in gold: {fmtGold4(p.labourInGold)} g · Net weight: {fmtGold4(p.net)} g</>
                      : 'Preview appears once a product and cast weight are entered (the div factor must not be zero, and labour needs a gold rate).'}
                  </span>
                  <button type="button" className="gv-btn-secondary" disabled={lines.length <= 1} onClick={() => setLines((cur) => cur.filter((_, idx) => idx !== i))}>Remove line</button>
                </div>
              </div>
            );
          })}
          <button type="button" className="gv-btn-secondary" onClick={() => setLines((cur) => [...cur, { ...EMPTY_LINE }])}>Add line</button>

          <p style={{ borderLeft: '0.25rem solid var(--gv-accent)', padding: '0.5rem 0.75rem', background: 'var(--gv-bg)', marginTop: '1rem' }}>
            <strong>Totals preview</strong> — Cast: {fmtGold(totals.cast)} g · Net weight: {fmtGold4(totals.net)} g.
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
          {docs !== null && docs.length === 0 && <p className="gv-muted">No Jewellery Receive documents match this filter yet — create the first one above.</p>}
          {docs !== null && docs.length > 0 && (
            <div style={{ overflowX: 'auto' }}>
              <table className="gv-table">
                <thead>
                  <tr><th>Number</th><th>Date</th><th>Party</th><th className="gv-num">Lines</th><th className="gv-num">Net (g)</th><th className="gv-num">Paid gold (g)</th><th className="gv-num">Paid labour (Rs)</th><th>Status</th><th></th></tr>
                </thead>
                <tbody>
                  {docs.map((d) => (
                    <tr key={d.id}>
                      <td>
                        {d.status === 'posted'
                          ? <>{d.company_doc_no ?? '—'}<br /><span className="gv-muted">{d.branch_serial_no ?? ''}</span></>
                          : <span className="gv-muted">Draft</span>}
                        {d.is_return && <><br /><span className="gv-muted" style={{ fontSize: '0.85rem' }}>Return (JRR)</span></>}
                        {d.sale_return && <><br /><span className="gv-muted" style={{ fontSize: '0.85rem' }}>Sale return (record only)</span></>}
                        {d.order_ref && <><br /><span className="gv-muted" style={{ fontSize: '0.85rem' }}>Order ref: {d.order_ref}</span></>}
                      </td>
                      <td>{fmtDate(d.doc_date)}</td>
                      <td>{d.party_name}</td>
                      <td className="gv-num">{d.line_count}</td>
                      <td className="gv-num">{fmtGold(d.total_net_weight)}</td>
                      <td className="gv-num">{fmtGold(d.paid_gold)}</td>
                      <td className="gv-num">{fmtRs(d.paid_labour)}</td>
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
          <p className="gv-muted" style={{ fontSize: '0.85rem' }}>Showing up to the 100 most recent documents.</p>
        </>
      )}

      {/* ---------- deleted view ---------- */}
      {showDeleted && (
        <>
          {deletedDocs === null && <p className="gv-muted">Loading…</p>}
          {deletedDocs !== null && deletedDocs.length === 0 && <p className="gv-muted">No deleted Jewellery Receive documents.</p>}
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
                      <td className="gv-num">{fmtGold(d.total_net_weight)}</td>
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
      {postConfirm && postConfirmEffect && (
        <div style={{ border: '1px solid var(--gv-accent)', borderRadius: 'var(--gv-radius)', padding: '1rem', marginTop: '1rem' }}>
          <h4 style={{ marginTop: 0 }}>Post this Jewellery Receive?</h4>
          <p style={{ margin: '0.25rem 0' }}>
            Party: <strong>{postConfirm.party_name}</strong> · Date: <strong>{fmtDate(postConfirm.doc_date)}</strong> ·{' '}
            Cast: <strong>{fmtGold(postConfirm.totals.cast_weight)} g</strong> · Net weight: <strong>{fmtGold4(postConfirm.totals.net_weight)} g</strong> ·{' '}
            Paid with it: <strong>{fmtGold(postConfirm.paid_gold)} g gold · Rs {fmtRs(postConfirm.paid_labour)} labour</strong>
            {Number(postConfirm.paid_amount) !== 0 && <> · Rs {fmtRs(postConfirm.paid_amount)} amount (recorded, counter only)</>}
          </p>
          <p className="gv-muted" style={{ margin: '0.25rem 0' }}>
            Posting assigns the permanent document numbers (JR-year-… and JR-branch-year-…), changes the
            party&apos;s balance by gold {postConfirmEffect.dGold >= 0 ? '+' : ''}{fmtGold(postConfirmEffect.dGold)} g and cash
            {postConfirmEffect.dAmount >= 0 ? ' +' : ' '}Rs {fmtRs(postConfirmEffect.dAmount)}, brings the pieces and cast
            weights into stock immediately, and cannot be unposted — a mistake is corrected afterwards with the
            paired Return (JRR).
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
            The Return (JRR) <strong>fully reverses</strong> this Jewellery Receive — it posts the exact inverse of the
            original&apos;s recorded effect
            {returnFor.posted_gold_delta !== null && <> (gold {fmtGold(returnFor.posted_gold_delta)} g · cash Rs {fmtRs(returnFor.posted_amount_delta ?? '0')})</>}
            {' '}and takes the received pieces and cast weights back out of stock, whatever the party&apos;s balance
            has done since. The original stays posted; both documents remain on record.
          </p>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(16rem, 100%), 1fr))', gap: '0 1rem', marginTop: '0.5rem' }}>
            <div className="gv-field">
              <label>Return date</label>
              <input type="date" value={returnDate} onChange={(e) => setReturnDate(e.target.value)} />
            </div>
            <div className="gv-field">
              <label>Counter session (reverses the settlement paid out)</label>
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
              Jewellery Receive{view.is_return ? ' — Return (JRR)' : ''} · {fmtDate(view.doc_date)} · {view.status === 'posted' ? 'Posted' : 'Draft'}
            </h4>
            <button className="gv-btn-secondary" onClick={() => setView(null)}>Close</button>
          </div>
          <p className="gv-muted" style={{ margin: '0.35rem 0' }}>
            Party: <strong style={{ color: 'var(--gv-ink)' }}>{view.party_name}</strong> ·{' '}
            {view.status === 'posted'
              ? <>Company document no. {view.company_doc_no ?? '—'} · Branch serial {view.branch_serial_no ?? '—'}</>
              : 'Draft — numbers are assigned on posting.'}
            {view.is_return && <> · Return of the original document</>}
            {view.sale_return && <> · Marked as a sale return (record only — no posting effect)</>}
            {view.order_ref && <> · Order reference: {view.order_ref} (information only)</>}
          </p>
          <div style={{ overflowX: 'auto' }}>
            <table className="gv-table">
              <thead>
                <tr><th>Product</th><th className="gv-num">Cast (g)</th><th className="gv-num">Pieces</th><th className="gv-num">Mul</th><th className="gv-num">Div</th><th className="gv-num">Labour (Rs)</th><th className="gv-num">Rate (Rs/g)</th><th className="gv-num">Net (g)</th></tr>
              </thead>
              <tbody>
                {view.lines.map((l) => (
                  <tr key={l.id}>
                    <td>{l.product_name}{l.product_sku ? <span className="gv-muted"> — {l.product_sku}</span> : ''}{l.description ? <><br /><span className="gv-muted" style={{ fontSize: '0.85rem' }}>{l.description}</span></> : ''}</td>
                    <td className="gv-num">{fmtGold(l.cast_weight)}</td>
                    <td className="gv-num">{l.no_of_pieces}</td>
                    <td className="gv-num">{fmtGold4(l.mul_factor)}</td>
                    <td className="gv-num">{fmtGold4(l.div_factor)}</td>
                    <td className="gv-num">{fmtRs(l.labour_amount)}</td>
                    <td className="gv-num">{fmtRs(l.gold_rate)}</td>
                    <td className="gv-num">{fmtGold4(l.net_weight)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td><strong>Totals</strong></td>
                  <td className="gv-num"><strong>{fmtGold(view.totals.cast_weight)}</strong></td>
                  <td></td><td></td><td></td><td></td><td></td>
                  <td className="gv-num"><strong>{fmtGold4(view.totals.net_weight)}</strong></td>
                </tr>
              </tfoot>
            </table>
          </div>
          <p style={{ margin: '0.5rem 0 0' }}>
            Settlement paid — Gold: {fmtGold(view.paid_gold)} g · Labour: Rs {fmtRs(view.paid_labour)} · Amount: Rs {fmtRs(view.paid_amount)} (recorded; does not change the balance).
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
