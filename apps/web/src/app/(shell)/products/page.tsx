'use client';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';

interface Product {
  id: string;
  name: string;
  sku: string | null;
  waste: string | null;
  impurity: string | null;
  div_factor: string | null;
  mul_factor: string | null;
  per_gram_lab: string | null;
  labour_jeweller: string | null;
  is_scrap: boolean;
  category: string | null;
  stock_qty: string;
  stock_weight: string;
}

const EMPTY = { name: '', sku: '', waste: '', impurity: '', div_factor: '', mul_factor: '', per_gram_lab: '', labour_jeweller: '', is_scrap: false, category: '' };
const NUMS = ['waste', 'impurity', 'div_factor', 'mul_factor', 'per_gram_lab', 'labour_jeweller'] as const;

// Products — the product master with the calculation factors the transaction
// engines use (wastage per 10 g, purity factor, GCJ div/mul factors, per-gram
// labour). Stock is shown read-only; it moves only through documents.
export default function ProductsPage() {
  const [rows, setRows] = useState<Product[] | null>(null);
  const [search, setSearch] = useState('');
  const [form, setForm] = useState({ ...EMPTY });
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteReason, setDeleteReason] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (q: string) => {
    try { setRows(await api<Product[]>(`/products?search=${encodeURIComponent(q)}&limit=100`)); }
    catch (err: any) { setError(err.message); }
  }, []);

  useEffect(() => { load(''); }, [load]);
  useEffect(() => { const t = setTimeout(() => load(search), 300); return () => clearTimeout(t); }, [search, load]);

  function set<K extends keyof typeof form>(k: K, v: any) { setForm((f) => ({ ...f, [k]: v })); }

  function payload() {
    const out: Record<string, any> = { name: form.name, sku: form.sku || undefined, category: form.category || undefined, is_scrap: form.is_scrap };
    for (const k of NUMS) out[k] = form[k] === '' ? undefined : form[k];
    return out;
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(''); setNotice('');
    try {
      if (editingId) { await api(`/products/${editingId}`, { method: 'PATCH', body: JSON.stringify(payload()) }); setNotice('Product updated.'); }
      else { await api('/products', { method: 'POST', body: JSON.stringify(payload()) }); setNotice('Product created.'); }
      setForm({ ...EMPTY }); setEditingId(null); load(search);
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  function edit(p: Product) {
    setEditingId(p.id);
    setForm({
      name: p.name, sku: p.sku ?? '', waste: p.waste ?? '', impurity: p.impurity ?? '', div_factor: p.div_factor ?? '',
      mul_factor: p.mul_factor ?? '', per_gram_lab: p.per_gram_lab ?? '', labour_jeweller: p.labour_jeweller ?? '',
      is_scrap: p.is_scrap, category: p.category ?? '',
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function doDelete(id: string) {
    if (deleteReason.trim().length < 3) { setError('A delete reason of at least 3 characters is required.'); return; }
    setBusy(true); setError('');
    try {
      await api(`/products/${id}`, { method: 'DELETE', body: JSON.stringify({ reason: deleteReason.trim() }) });
      setDeletingId(null); setDeleteReason(''); setNotice('Product deleted (it can be restored by an administrator).');
      load(search);
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  const num = (v: string | null, dp = 2) => (v === null || v === undefined ? '—' : Number(v).toFixed(dp));

  return (
    <div>
      <h1 style={{ marginTop: 0 }}>Products</h1>
      {error && <p className="gv-error">{error}</p>}
      {notice && <p style={{ color: 'var(--gv-accent)' }}>{notice}</p>}

      <div className="gv-card" style={{ padding: '1rem', marginBottom: '1.25rem' }}>
        <h3 style={{ marginTop: 0 }}>{editingId ? 'Edit product' : 'Add a product'}</h3>
        <form onSubmit={save}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(13rem, 100%), 1fr))', gap: '0 1rem' }}>
            <div className="gv-field"><label>Name</label><input required value={form.name} onChange={(e) => set('name', e.target.value)} /></div>
            <div className="gv-field"><label>SKU</label><input value={form.sku} onChange={(e) => set('sku', e.target.value)} /></div>
            <div className="gv-field"><label>Category</label><input value={form.category} onChange={(e) => set('category', e.target.value)} /></div>
            <div className="gv-field"><label>Wastage (per 10 g)</label><input inputMode="decimal" value={form.waste} onChange={(e) => set('waste', e.target.value)} /></div>
            <div className="gv-field"><label>Purity factor (of 96)</label><input inputMode="decimal" value={form.impurity} onChange={(e) => set('impurity', e.target.value)} /></div>
            <div className="gv-field"><label>Div factor (GCJ)</label><input inputMode="decimal" value={form.div_factor} onChange={(e) => set('div_factor', e.target.value)} /></div>
            <div className="gv-field"><label>Mul factor (GCJ)</label><input inputMode="decimal" value={form.mul_factor} onChange={(e) => set('mul_factor', e.target.value)} /></div>
            <div className="gv-field"><label>Labour per gram (Rs)</label><input inputMode="decimal" value={form.per_gram_lab} onChange={(e) => set('per_gram_lab', e.target.value)} /></div>
            <div className="gv-field"><label>Jeweller labour (Rs)</label><input inputMode="decimal" value={form.labour_jeweller} onChange={(e) => set('labour_jeweller', e.target.value)} /></div>
          </div>
          <label style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', cursor: 'pointer', marginBottom: '0.75rem' }}>
            <input type="checkbox" checked={form.is_scrap} onChange={(e) => set('is_scrap', e.target.checked)} />
            Scrap product (old-gold purchases land in this product’s stock — exactly one product should have this on)
          </label>
          <div style={{ display: 'flex', gap: '0.5rem' }}>
            <button className="gv-btn" type="submit" disabled={busy} style={{ width: 'auto' }}>{busy ? 'Saving…' : editingId ? 'Save changes' : 'Add product'}</button>
            {editingId && <button type="button" className="gv-btn-secondary" onClick={() => { setEditingId(null); setForm({ ...EMPTY }); }}>Cancel edit</button>}
          </div>
        </form>
      </div>

      <div className="gv-field" style={{ maxWidth: '24rem' }}>
        <label>Search by name or SKU</label>
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Start typing…" />
      </div>
      {!rows && <p className="gv-muted">Loading…</p>}
      {rows && rows.length === 0 && <p className="gv-muted">No products found.</p>}
      {rows && rows.length > 0 && (
        <table className="gv-table">
          <thead><tr><th>Name</th><th className="gv-num">Waste /10g</th><th className="gv-num">Purity</th><th className="gv-num">Labour /g</th><th className="gv-num">Stock qty</th><th className="gv-num">Stock wt (g)</th><th></th></tr></thead>
          <tbody>
            {rows.map((p) => (
              <tr key={p.id}>
                <td>{p.name}{p.is_scrap ? ' (scrap)' : ''}</td>
                <td className="gv-num">{num(p.waste, 4)}</td>
                <td className="gv-num">{num(p.impurity, 4)}</td>
                <td className="gv-num">{num(p.per_gram_lab)}</td>
                <td className="gv-num">{num(p.stock_qty, 3)}</td>
                <td className="gv-num">{num(p.stock_weight, 3)}</td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  <button className="gv-btn-secondary" onClick={() => edit(p)}>Edit</button>{' '}
                  {deletingId === p.id ? (
                    <>
                      <input autoFocus placeholder="Reason (required)" value={deleteReason} onChange={(e) => setDeleteReason(e.target.value)} style={{ padding: '0.4rem', border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)' }} />{' '}
                      <button className="gv-btn-secondary" disabled={busy} onClick={() => doDelete(p.id)}>Confirm delete</button>{' '}
                      <button className="gv-btn-secondary" onClick={() => setDeletingId(null)}>Cancel</button>
                    </>
                  ) : (
                    <button className="gv-btn-secondary" onClick={() => { setDeletingId(p.id); setDeleteReason(''); }}>Delete</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
