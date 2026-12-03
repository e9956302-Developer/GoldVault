'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api';

// Jewellery Order (spec section 4) + Jewellery Order Return (section 5A) —
// JO / JOR. A customer orders a made-to-order piece: each line runs the
// ORDER chain, which is DISTINCT BY DESIGN (decision 8 — never unified with
// the other modules; note the divisor is 12, not the 11.664 tola). It mirrors
// posting/jewellery-order.formula.ts exactly:
//   Polish      = Round(ItemWt / 12 * PolishRate, 2)   [default rate: product Waste]
//   TotalWeight = Round(ItemWt + Polish, 2)
//   Labour      = Round(ItemWt / 12 * LabourRate, 0)   [default rate: product "Impurity"]
//   GoldPrice   = Round(TotalWeight * GoldRate, 0)
//   TotalAmount = GoldPrice + Labour
// Head: TotalBill = SUM(TotalAmount); Discount = Round(Pct/100 * TotalBill, 0);
//   Payable = Round(TotalBill + Other - Discount, 0); Remaining = Payable - Receive.
// Posting charges the party's CASH balance once by the remaining amount (no
// gold effect) and takes the ordered pieces/weight out of stock. There is
// deliberately NO document link to Jewellery Receive (desktop design) —
// settlement between Order and Receive flows through the balances only.
// Posted documents are never edited; correction is the paired Return (JOR),
// which posts the exact inverse of the original's recorded deltas.
// The per-line figures below are previews mirroring the server formula —
// the server computes the posted figures.

interface Branch { id: string; name: string; code: string; is_opened: boolean }
interface PartyOpt { id: string; name: string; mobile: string | null; gold_balance: string; amount_balance: string }
interface ProductOpt {
  id: string; name: string; sku: string | null;
  waste: string | null; impurity: string | null;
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
  total_bill: string;
  payable_amount: string;
  receive_amount: string;
  remaining_amount: string;
  is_return: boolean;
  original_document_id: string | null;
  line_count: string | number;
  deleted_at?: string | null;
  delete_reason?: string | null;
}
interface LineRow {
  id: string;
  product_id: string; product_name: string; product_sku: string | null;
  item_weight: string; polish_rate: string; polish: string; total_weight: string;
  gold_rate: string; gold_price: string; no_of_pieces: string;
  labour_rate: string; labour: string; total_amount: string;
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
  total_bill: string;
  other_amount: string;
  discount_percent: string;
  discount_amount: string;
  payable_amount: string;
  receive_amount: string;
  remaining_amount: string;
  comments: string | null;
  counter_session_id: string | null;
  posted_amount_delta: string | null;
  is_return: boolean;
  original_document_id: string | null;
  lines: LineRow[];
  totals: { item_weight: string; total_weight: string; total_amount: string };
}

interface EditLine {
  productId: string;
  itemWeight: string;
  polishRate: string;
  labourRate: string;
  goldRate: string;
  noOfPieces: string;
  description: string;
}
const EMPTY_LINE: EditLine = { productId: '', itemWeight: '', polishRate: '', labourRate: '', goldRate: '', noOfPieces: '', description: '' };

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

interface LinePreview { polish: number; totalWeight: number; labour: number; goldPrice: number; totalAmount: number }

export default function JewelleryOrderPage() {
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
  const [fGoldRate, setFGoldRate] = useState('');
  const [fOtherAmount, setFOtherAmount] = useState('');
  const [fDiscountPercent, setFDiscountPercent] = useState('');
  const [fReceiveAmount, setFReceiveAmount] = useState('');
  const [fComments, setFComments] = useState('');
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
      setDocs(await api<DocRow[]>(`/jewellery-order${qs}`));
    } catch (err: any) { fail(err.message); }
  }, [statusFilter, fail]);

  const loadDeleted = useCallback(async () => {
    try {
      setDeletedDocs(await api<DocRow[]>('/jewellery-order?deleted=1'));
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
    const itemWt = parseNum(l.itemWeight);
    if (itemWt === null || Number.isNaN(itemWt)) return null;
    const polishRate = eff(l.polishRate, prod.waste);
    const labourRate = eff(l.labourRate, prod.impurity);
    const goldRate = parseNum(l.goldRate) ?? 0;
    if (polishRate === null || labourRate === null || [polishRate, labourRate, goldRate].some(Number.isNaN)) return null;
    // The order chain (decision 8 — divisor 12, NOT the tola):
    const perTwelve = itemWt / 12;
    const polish = roundHalfEven(perTwelve * polishRate, 2);
    const totalWeight = roundHalfEven(itemWt + polish, 2);
    const labour = roundHalfEven(perTwelve * labourRate, 0);
    const goldPrice = roundHalfEven(totalWeight * goldRate, 0);
    const totalAmount = goldPrice + labour;
    return { polish, totalWeight, labour, goldPrice, totalAmount };
  }, [productById, eff]);

  const previews = useMemo(() => lines.map(previewLine), [lines, previewLine]);

  /** Head preview: the desktop head math over the line previews. */
  const headPreview = useMemo(() => {
    let totalBill = 0; let complete = lines.length > 0;
    lines.forEach((l, i) => {
      const p = previews[i];
      if (!p) { complete = false; return; }
      totalBill += p.totalAmount;
    });
    if (!complete) return null;
    const other = parseNum(fOtherAmount);
    const pct = parseNum(fDiscountPercent);
    const receive = parseNum(fReceiveAmount);
    if ([other, pct, receive].some((v) => v !== null && Number.isNaN(v))) return null;
    const discount = roundHalfEven((totalBill * (pct ?? 0)) / 100, 0);
    const payable = roundHalfEven(totalBill + (other ?? 0) - discount, 0);
    const remaining = payable - (receive ?? 0);
    return { totalBill, discount, payable, remaining };
  }, [lines, previews, fOtherAmount, fDiscountPercent, fReceiveAmount]);

  const balancePreview = useMemo(() => {
    if (!selectedParty || !headPreview) return null;
    const oldAmount = Number(selectedParty.amount_balance);
    return { oldAmount, dAmount: headPreview.remaining, newAmount: oldAmount + headPreview.remaining };
  }, [selectedParty, headPreview]);

  function resetForm() {
    setEditingId(null); setEditBranchId('');
    setFPartyId(''); setFDate(today());
    setFGoldRate('');
    setFOtherAmount(''); setFDiscountPercent(''); setFReceiveAmount('');
    setFComments(''); setFSessionId('');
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
      const d = await api<DocDetail>(`/jewellery-order/${doc.id}`);
      setEditingId(d.id); setEditBranchId(d.branch_id);
      setFPartyId(d.party_id); setFDate(String(d.doc_date).slice(0, 10));
      setFOtherAmount(String(d.other_amount)); setFDiscountPercent(String(d.discount_percent)); setFReceiveAmount(String(d.receive_amount));
      setFComments(d.comments ?? ''); setFSessionId(d.counter_session_id ?? '');
      const editLines = d.lines.length > 0 ? d.lines.map((l) => ({
        productId: l.product_id,
        itemWeight: String(l.item_weight),
        polishRate: String(l.polish_rate),
        labourRate: String(l.labour_rate),
        goldRate: String(l.gold_rate),
        noOfPieces: String(l.no_of_pieces),
        description: l.description ?? '',
      })) : [{ ...EMPTY_LINE }];
      setLines(editLines);
      const rates = new Set(editLines.map((l) => l.goldRate));
      setFGoldRate(editLines.length > 0 && rates.size === 1 ? editLines[0].goldRate : '');
      setPanelOpen(true); setView(null); setPostConfirm(null); setReturnFor(null);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err: any) { fail(err.message); }
  }

  async function openView(doc: DocRow) {
    fail('');
    try {
      setView(await api<DocDetail>(`/jewellery-order/${doc.id}`));
      setPostConfirm(null); setReturnFor(null);
    } catch (err: any) { fail(err.message); }
  }

  async function openPostConfirm(doc: DocRow) {
    fail(''); setNotice('');
    try {
      setPostConfirm(await api<DocDetail>(`/jewellery-order/${doc.id}`));
      setView(null); setReturnFor(null);
    } catch (err: any) { fail(err.message); }
  }

  async function openReturn(doc: DocRow) {
    fail(''); setNotice('');
    try {
      const d = await api<DocDetail>(`/jewellery-order/${doc.id}`);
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
      polishRate: prod?.waste ?? '',
      labourRate: prod?.impurity ?? '',
    });
  }

  /** The header gold rate is a convenience: it fills every line's rate
   *  (the API stores the rate per line, as the desktop order did). */
  function applyGoldRateToAll(rate: string) {
    setFGoldRate(rate);
    setLines((cur) => cur.map((l) => ({ ...l, goldRate: rate })));
  }

  function validateForm(): Record<string, unknown> | null {
    if (!editingId && !fBranchId) { fail('Choose the branch.'); return null; }
    if (!fPartyId) { fail('Choose the party.'); return null; }
    if (!fDate) { fail('Choose the document date.'); return null; }
    for (const [label, raw] of [['other charges', fOtherAmount], ['discount percent', fDiscountPercent], ['amount received', fReceiveAmount]] as const) {
      const v = parseNum(raw);
      if (v !== null && Number.isNaN(v)) { fail(`The ${label} value is not a number.`); return null; }
    }
    if (lines.length === 0) { fail('Add at least one order line.'); return null; }
    const outLines: Record<string, unknown>[] = [];
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      if (!l.productId) { fail(`Line ${i + 1}: choose the product.`); return null; }
      const itemWt = parseNum(l.itemWeight);
      if (itemWt === null || Number.isNaN(itemWt)) { fail(`Line ${i + 1}: enter the item weight.`); return null; }
      for (const [label, raw] of [['polish rate', l.polishRate], ['labour rate', l.labourRate], ['gold rate', l.goldRate], ['number of pieces', l.noOfPieces]] as const) {
        const v = parseNum(raw);
        if (v !== null && Number.isNaN(v)) { fail(`Line ${i + 1}: the ${label} value is not a number.`); return null; }
      }
      const out: Record<string, unknown> = { productId: l.productId, itemWeight: String(itemWt) };
      if (l.polishRate.trim() !== '') out.polishRate = l.polishRate.trim();
      if (l.labourRate.trim() !== '') out.labourRate = l.labourRate.trim();
      if (l.goldRate.trim() !== '') out.goldRate = l.goldRate.trim();
      if (l.noOfPieces.trim() !== '') out.noOfPieces = l.noOfPieces.trim();
      if (l.description.trim() !== '') out.description = l.description.trim();
      outLines.push(out);
    }
    const body: Record<string, unknown> = {
      partyId: fPartyId,
      docDate: fDate,
      lines: outLines,
    };
    if (fOtherAmount.trim() !== '') body.otherAmount = fOtherAmount.trim();
    if (fDiscountPercent.trim() !== '') body.discountPercent = fDiscountPercent.trim();
    if (fReceiveAmount.trim() !== '') body.receiveAmount = fReceiveAmount.trim();
    if (fComments.trim() !== '') body.comments = fComments.trim();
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
        await api(`/jewellery-order/${editingId}`, { method: 'PATCH', body: JSON.stringify(body) });
        notify('Draft updated — its lines and head totals were recomputed by the server.');
      } else {
        await api('/jewellery-order', { method: 'POST', body: JSON.stringify(body) });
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
      const r = await api<any>(`/jewellery-order/${postConfirm.id}/post`, { method: 'POST', body: '{}' });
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
      const r = await api<any>(`/jewellery-order/${returnFor.id}/return`, {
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
      await api(`/jewellery-order/${id}`, { method: 'DELETE', body: JSON.stringify({ reason: deleteReason.trim() }) });
      setDeletingId(null); setDeleteReason('');
      notify('Draft deleted (it can be restored from the deleted view).');
      if (editingId === id) { setPanelOpen(false); setEditingId(null); }
      await reload();
    } catch (err: any) { fail(err.message); } finally { setBusy(false); }
  }

  async function restore(id: string) {
    setBusy(true); fail(''); setNotice('');
    try {
      await api(`/jewellery-order/${id}/restore`, { method: 'POST', body: '{}' });
      notify('Document restored.');
      await reload();
    } catch (err: any) { fail(err.message); } finally { setBusy(false); }
  }

  const returnSessions = returnFor ? openSessionsFor(returnFor.branch_id) : [];

  return (
    <div>
      <h1 style={{ marginTop: 0 }}>Jewellery Order</h1>
      <p className="gv-muted" style={{ marginTop: '-0.5rem' }}>
        A customer&apos;s made-to-order piece. Order calculations follow their own chain by design (they are
        deliberately NOT the same as Gold Cast or Receive): polish and labour are worked out per 12 grams of
        item weight, the bill is gold price plus labour, and posting charges the remaining amount to the
        customer&apos;s cash balance — the gold balance is never touched by an order. There is no document link
        between an Order and a Receive; they settle through the balances, exactly as the desktop worked.
        Posted documents are never edited; a mistake is corrected with the paired Return (JOR).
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
          <button className="gv-btn" style={{ width: 'auto', marginLeft: 'auto' }} onClick={openCreate}>New Jewellery Order</button>
        )}
      </div>

      {/* ---------- create / edit panel ---------- */}
      {panelOpen && !showDeleted && (
        <form onSubmit={saveDraft} className="gv-card" style={{ padding: '1.25rem', marginBottom: '1.25rem' }}>
          <h3 style={{ marginTop: 0 }}>{editingId ? 'Edit draft — Jewellery Order (JO)' : 'New Jewellery Order (JO)'}</h3>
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
              <label>Party (customer)</label>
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
              <label>Counter session (the amount received moves here)</label>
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
                    amount received should move the counter. The document can still be saved without one.
                  </span>
                </>
              )}
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(16rem, 100%), 1fr))', gap: '0 1rem' }}>
            <div className="gv-field">
              <label>Gold rate (Rs/g — applies to every line)</label>
              <input inputMode="decimal" value={fGoldRate} onChange={(e) => applyGoldRateToAll(e.target.value)} placeholder="0.00" />
              <span className="gv-muted" style={{ fontSize: '0.85rem' }}>Fills the gold rate on all lines below; a single line can still be adjusted on its own row.</span>
            </div>
            <div className="gv-field">
              <label>Discount (%)</label>
              <input inputMode="decimal" value={fDiscountPercent} onChange={(e) => setFDiscountPercent(e.target.value)} placeholder="0" />
              <span className="gv-muted" style={{ fontSize: '0.85rem' }}>Percentage of the total bill, rounded to whole rupees.</span>
            </div>
            <div className="gv-field">
              <label>Other charges (Rs)</label>
              <input inputMode="decimal" value={fOtherAmount} onChange={(e) => setFOtherAmount(e.target.value)} placeholder="0.00" />
              <span className="gv-muted" style={{ fontSize: '0.85rem' }}>Added to the bill after discount.</span>
            </div>
            <div className="gv-field">
              <label>Amount received (Rs)</label>
              <input inputMode="decimal" value={fReceiveAmount} onChange={(e) => setFReceiveAmount(e.target.value)} placeholder="0.00" />
              <span className="gv-muted" style={{ fontSize: '0.85rem' }}>Advance paid with the order — the remaining amount is what the customer will owe.</span>
            </div>
            <div className="gv-field">
              <label>Comments</label>
              <input value={fComments} onChange={(e) => setFComments(e.target.value)} placeholder="Optional note on this order" />
            </div>
          </div>

          {/* ---------- line editor ---------- */}
          <h4 style={{ marginBottom: '0.5rem' }}>Order lines</h4>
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
                    <span className="gv-muted" style={{ fontSize: '0.85rem' }}>Choosing a product fills its polish rate (its waste value) and labour rate (its impurity value) below — adjust them for this line if needed.</span>
                  </div>
                  <div className="gv-field">
                    <label>Item weight (g)</label>
                    <input inputMode="decimal" value={l.itemWeight} onChange={(e) => setLine(i, { itemWeight: e.target.value })} placeholder="0.000" style={inputStyle} />
                  </div>
                  <div className="gv-field">
                    <label>Polish rate (per 12 g)</label>
                    <input inputMode="decimal" value={l.polishRate} onChange={(e) => setLine(i, { polishRate: e.target.value })} placeholder="Product default" style={inputStyle} />
                  </div>
                  <div className="gv-field">
                    <label>Labour rate (per 12 g, Rs)</label>
                    <input inputMode="decimal" value={l.labourRate} onChange={(e) => setLine(i, { labourRate: e.target.value })} placeholder="Product default" style={inputStyle} />
                  </div>
                  <div className="gv-field">
                    <label>Gold rate (Rs/g)</label>
                    <input inputMode="decimal" value={l.goldRate} onChange={(e) => setLine(i, { goldRate: e.target.value })} placeholder="0.00" style={inputStyle} />
                  </div>
                  <div className="gv-field">
                    <label>Pieces</label>
                    <input inputMode="decimal" value={l.noOfPieces} onChange={(e) => setLine(i, { noOfPieces: e.target.value })} placeholder="0" style={inputStyle} />
                    <span className="gv-muted" style={{ fontSize: '0.85rem' }}>Posting takes these pieces and the item weight out of stock.</span>
                  </div>
                  <div className="gv-field">
                    <label>Description</label>
                    <input value={l.description} onChange={(e) => setLine(i, { description: e.target.value })} placeholder="Optional" style={inputStyle} />
                  </div>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
                  <span className="gv-muted" style={{ fontSize: '0.9rem' }}>
                    {p
                      ? <>Preview — Polish: {fmtGold(p.polish)} g · Total weight: {fmtGold(p.totalWeight)} g · Gold price: Rs {fmtRs(p.goldPrice)} · Labour: Rs {fmtRs(p.labour)} · Line total: Rs {fmtRs(p.totalAmount)}</>
                      : 'Preview appears once a product and item weight are entered.'}
                  </span>
                  <button type="button" className="gv-btn-secondary" disabled={lines.length <= 1} onClick={() => setLines((cur) => cur.filter((_, idx) => idx !== i))}>Remove line</button>
                </div>
              </div>
            );
          })}
          <button type="button" className="gv-btn-secondary" onClick={() => setLines((cur) => [...cur, { ...EMPTY_LINE, goldRate: fGoldRate }])}>Add line</button>

          <p style={{ borderLeft: '0.25rem solid var(--gv-accent)', padding: '0.5rem 0.75rem', background: 'var(--gv-bg)', marginTop: '1rem' }}>
            {headPreview ? (
              <>
                <strong>Bill preview</strong> — Total bill: Rs {fmtRs(headPreview.totalBill)} · Discount: Rs {fmtRs(headPreview.discount)} ·{' '}
                Payable: Rs {fmtRs(headPreview.payable)} · Received: Rs {fmtRs(parseNum(fReceiveAmount) ?? 0)} ·{' '}
                <strong>Remaining: Rs {fmtRs(headPreview.remaining)}</strong>.
                {balancePreview && selectedParty && (
                  <> Effect on {selectedParty.name}&apos;s cash balance if posted: Rs {fmtRs(balancePreview.oldAmount)} → Rs {fmtRs(balancePreview.newAmount)}
                  ({balancePreview.dAmount >= 0 ? '+' : ''}Rs {fmtRs(balancePreview.dAmount)}). The gold balance does not change.</>
                )}
              </>
            ) : (
              <><strong>Bill preview</strong> — appears once every line has a product and item weight.</>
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
          {docs !== null && docs.length === 0 && <p className="gv-muted">No Jewellery Order documents match this filter yet — create the first one above.</p>}
          {docs !== null && docs.length > 0 && (
            <div style={{ overflowX: 'auto' }}>
              <table className="gv-table">
                <thead>
                  <tr><th>Number</th><th>Date</th><th>Party</th><th className="gv-num">Lines</th><th className="gv-num">Bill (Rs)</th><th className="gv-num">Payable (Rs)</th><th className="gv-num">Remaining (Rs)</th><th>Status</th><th></th></tr>
                </thead>
                <tbody>
                  {docs.map((d) => (
                    <tr key={d.id}>
                      <td>
                        {d.status === 'posted'
                          ? <>{d.company_doc_no ?? '—'}<br /><span className="gv-muted">{d.branch_serial_no ?? ''}</span></>
                          : <span className="gv-muted">Draft</span>}
                        {d.is_return && <><br /><span className="gv-muted" style={{ fontSize: '0.85rem' }}>Return (JOR)</span></>}
                      </td>
                      <td>{fmtDate(d.doc_date)}</td>
                      <td>{d.party_name}</td>
                      <td className="gv-num">{d.line_count}</td>
                      <td className="gv-num">{fmtRs(d.total_bill)}</td>
                      <td className="gv-num">{fmtRs(d.payable_amount)}</td>
                      <td className="gv-num">{fmtRs(d.remaining_amount)}</td>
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
          {deletedDocs !== null && deletedDocs.length === 0 && <p className="gv-muted">No deleted Jewellery Order documents.</p>}
          {deletedDocs !== null && deletedDocs.length > 0 && (
            <div style={{ overflowX: 'auto' }}>
              <table className="gv-table">
                <thead><tr><th>Date</th><th>Party</th><th className="gv-num">Lines</th><th className="gv-num">Payable (Rs)</th><th>Delete reason</th><th></th></tr></thead>
                <tbody>
                  {deletedDocs.map((d) => (
                    <tr key={d.id}>
                      <td>{fmtDate(d.doc_date)}</td>
                      <td>{d.party_name}</td>
                      <td className="gv-num">{d.line_count}</td>
                      <td className="gv-num">{fmtRs(d.payable_amount)}</td>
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
          <h4 style={{ marginTop: 0 }}>Post this Jewellery Order?</h4>
          <p style={{ margin: '0.25rem 0' }}>
            Party: <strong>{postConfirm.party_name}</strong> · Date: <strong>{fmtDate(postConfirm.doc_date)}</strong> ·{' '}
            Total bill: <strong>Rs {fmtRs(postConfirm.total_bill)}</strong>
            {Number(postConfirm.discount_amount) !== 0 && <> · Discount: <strong>Rs {fmtRs(postConfirm.discount_amount)}</strong> ({fmtGold4(postConfirm.discount_percent)}%)</>}
            {Number(postConfirm.other_amount) !== 0 && <> · Other charges: <strong>Rs {fmtRs(postConfirm.other_amount)}</strong></>} ·{' '}
            Payable: <strong>Rs {fmtRs(postConfirm.payable_amount)}</strong> · Received: <strong>Rs {fmtRs(postConfirm.receive_amount)}</strong> ·{' '}
            Remaining charged to the customer: <strong>Rs {fmtRs(postConfirm.remaining_amount)}</strong>
          </p>
          <p className="gv-muted" style={{ margin: '0.25rem 0' }}>
            Posting assigns the permanent document numbers (JO-year-… and JO-branch-year-…), adds the remaining
            amount to the customer&apos;s cash balance and takes the ordered pieces and item weights out of stock
            immediately, and cannot be unposted — a mistake is corrected afterwards with the paired Return (JOR).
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
            The Return (JOR) <strong>fully reverses</strong> this Jewellery Order — it posts the exact inverse of the
            original&apos;s recorded effect
            {returnFor.posted_amount_delta !== null && <> (cash Rs {fmtRs(returnFor.posted_amount_delta)})</>}
            {' '}and puts the ordered pieces and weights back into stock, whatever the customer&apos;s balance has
            done since. The original stays posted; both documents remain on record.
          </p>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(16rem, 100%), 1fr))', gap: '0 1rem', marginTop: '0.5rem' }}>
            <div className="gv-field">
              <label>Return date</label>
              <input type="date" value={returnDate} onChange={(e) => setReturnDate(e.target.value)} />
            </div>
            <div className="gv-field">
              <label>Counter session (hands the received amount back)</label>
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
              <label>Note (stored as the Return&apos;s comments)</label>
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
              Jewellery Order{view.is_return ? ' — Return (JOR)' : ''} · {fmtDate(view.doc_date)} · {view.status === 'posted' ? 'Posted' : 'Draft'}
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
                <tr><th>Product</th><th className="gv-num">Item wt (g)</th><th className="gv-num">Polish rate</th><th className="gv-num">Polish (g)</th><th className="gv-num">Total wt (g)</th><th className="gv-num">Pieces</th><th className="gv-num">Labour rate</th><th className="gv-num">Labour (Rs)</th><th className="gv-num">Rate (Rs/g)</th><th className="gv-num">Gold price (Rs)</th><th className="gv-num">Line total (Rs)</th></tr>
              </thead>
              <tbody>
                {view.lines.map((l) => (
                  <tr key={l.id}>
                    <td>{l.product_name}{l.product_sku ? <span className="gv-muted"> — {l.product_sku}</span> : ''}{l.description ? <><br /><span className="gv-muted" style={{ fontSize: '0.85rem' }}>{l.description}</span></> : ''}</td>
                    <td className="gv-num">{fmtGold(l.item_weight)}</td>
                    <td className="gv-num">{fmtGold4(l.polish_rate)}</td>
                    <td className="gv-num">{fmtGold(l.polish)}</td>
                    <td className="gv-num">{fmtGold(l.total_weight)}</td>
                    <td className="gv-num">{l.no_of_pieces}</td>
                    <td className="gv-num">{fmtGold4(l.labour_rate)}</td>
                    <td className="gv-num">{fmtRs(l.labour)}</td>
                    <td className="gv-num">{fmtRs(l.gold_rate)}</td>
                    <td className="gv-num">{fmtRs(l.gold_price)}</td>
                    <td className="gv-num">{fmtRs(l.total_amount)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td><strong>Totals</strong></td>
                  <td className="gv-num"><strong>{fmtGold(view.totals.item_weight)}</strong></td>
                  <td></td><td></td>
                  <td className="gv-num"><strong>{fmtGold(view.totals.total_weight)}</strong></td>
                  <td></td><td></td><td></td><td></td><td></td>
                  <td className="gv-num"><strong>{fmtRs(view.totals.total_amount)}</strong></td>
                </tr>
              </tfoot>
            </table>
          </div>
          <p style={{ margin: '0.5rem 0 0' }}>
            Bill — Total: Rs {fmtRs(view.total_bill)} · Discount: {fmtGold4(view.discount_percent)}% (Rs {fmtRs(view.discount_amount)}) ·
            Other charges: Rs {fmtRs(view.other_amount)} · Payable: Rs {fmtRs(view.payable_amount)} ·
            Received: Rs {fmtRs(view.receive_amount)} · Remaining: Rs {fmtRs(view.remaining_amount)}.
          </p>
          {view.status === 'posted' && view.posted_amount_delta !== null && (
            <p style={{ margin: '0.5rem 0 0' }}>
              Posted effect on the party&apos;s balance — Cash: Rs {fmtRs(view.posted_amount_delta)} (positive = owes the shop more). The gold balance is not affected by an order.
            </p>
          )}
          {view.comments && <p style={{ margin: '0.5rem 0 0' }}>Comments: {view.comments}</p>}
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
