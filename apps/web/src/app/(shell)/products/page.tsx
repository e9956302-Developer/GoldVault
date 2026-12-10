'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { AttachmentsSection } from '@/components/attachments';
import { focusField, formEnterChain, usePageShortcuts } from '@/components/use-page-shortcuts';
import { ShortcutStrip, masterStripKeys } from '@/components/shortcut-strip';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';
import { useCompanyPages, sectionVisible } from '@/components/use-company-pages';
import { RecordTabs, type RecordTabKey } from '@/components/record-tabs';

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
  category_id: string | null;
  category_name: string | null;
  deleted_at?: string | null;
  delete_reason?: string | null;
  stock_qty: string;
  stock_weight: string;
}
interface Category { id: string; name: string; product_count: number }

const EMPTY = { name: '', sku: '', waste: '', impurity: '', div_factor: '', mul_factor: '', per_gram_lab: '', labour_jeweller: '', is_scrap: false, category_id: '' };
const NUMS = ['waste', 'impurity', 'div_factor', 'mul_factor', 'per_gram_lab', 'labour_jeweller'] as const;
const selectStyle: React.CSSProperties = { padding: '0.55rem 0.7rem', border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)', width: '100%' };

// Products — the product master with managed categories and the calculation
// factors the transaction engines use (wastage per 10 g, purity factor, GCJ
// div/mul factors, per-gram labour). Stock is shown read-only; it moves only
// through documents.
export default function ProductsPage() {
  const pages = useCompanyPages();
  const [rows, setRows] = useState<Product[] | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [catFilter, setCatFilter] = useState('');
  const [showDeleted, setShowDeleted] = useState(false);
  const [form, setForm] = useState({ ...EMPTY });
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteReason, setDeleteReason] = useState('');
  const [newCat, setNewCat] = useState('');
  const [renamingCat, setRenamingCat] = useState<string | null>(null);
  const [renameText, setRenameText] = useState('');
  const [deletingCat, setDeletingCat] = useState<string | null>(null);
  const [catReason, setCatReason] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [catTab, setCatTab] = useState<RecordTabKey>('existing');
  const [prodTab, setProdTab] = useState<RecordTabKey>('existing');
  const nameRef = useRef<HTMLInputElement | null>(null);

  const loadCategories = useCallback(async () => {
    try { setCategories(await api<Category[]>('/product-categories')); } catch (err: any) { setError(err.message); }
  }, []);

  const load = useCallback(async (cat: string, del = false) => {
    try {
      const qs = new URLSearchParams({ limit: '500' });
      if (cat) qs.set('categoryId', cat);
      if (del) qs.set('deleted', '1');
      setRows(await api<Product[]>(`/products?${qs.toString()}`));
    } catch (err: any) { setError(err.message); }
  }, []);

  useEffect(() => { load(catFilter, showDeleted); }, [load, catFilter, showDeleted]);
  useEffect(() => { loadCategories(); }, [loadCategories]);

  const pager = useRecordPager(rows ?? [], (p) => [
    p.name, p.sku ?? '', p.category_name ?? '',
    p.waste ?? '', p.impurity ?? '', p.per_gram_lab ?? '',
    p.stock_qty, p.stock_weight, p.is_scrap ? 'scrap' : '',
  ].join(' '));
  const catPager = useRecordPager(categories, (c) => `${c.name} ${c.product_count}`);

  async function restore(id: string) {
    setBusy(true); setError(''); setNotice('');
    try {
      await api(`/products/${id}/restore`, { method: 'POST', body: '{}' });
      setNotice('Product restored.');
      load(catFilter, showDeleted); loadCategories();
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  function set<K extends keyof typeof form>(k: K, v: any) { setForm((f) => ({ ...f, [k]: v })); }

  function payload() {
    const out: Record<string, any> = { name: form.name, sku: form.sku || undefined, is_scrap: form.is_scrap, category_id: form.category_id === '' ? null : form.category_id };
    for (const k of NUMS) out[k] = form[k] === '' ? undefined : form[k];
    return out;
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!form.name.trim()) { setError('Name is required.'); return; }
    const factorError = (label: string, raw: string, mustBePositive: boolean): string | null => {
      if (raw.trim() === '') return null;
      const n = Number(raw);
      if (!Number.isFinite(n)) return `${label} must be a number.`;
      if (mustBePositive ? n <= 0 : n < 0) return mustBePositive ? `${label} must be greater than zero.` : `${label} cannot be negative.`;
      return null;
    };
    const numError =
      factorError('Wastage (per 10 g)', form.waste, false) ??
      factorError('Purity factor', form.impurity, false) ??
      factorError('Div factor', form.div_factor, true) ??
      factorError('Mul factor', form.mul_factor, false) ??
      factorError('Labour per gram', form.per_gram_lab, false) ??
      factorError('Jeweller labour', form.labour_jeweller, false);
    if (numError) { setError(numError); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      const wasEditing = Boolean(editingId);
      if (editingId) { await api(`/products/${editingId}`, { method: 'PATCH', body: JSON.stringify(payload()) }); setNotice('Product updated.'); }
      else { await api('/products', { method: 'POST', body: JSON.stringify(payload()) }); setNotice('Product created.'); }
      setForm({ ...EMPTY }); setEditingId(null); load(catFilter, showDeleted);
      if (wasEditing) setProdTab('existing');
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  function edit(p: Product) {
    setEditingId(p.id);
    setForm({
      name: p.name, sku: p.sku ?? '', waste: p.waste ?? '', impurity: p.impurity ?? '', div_factor: p.div_factor ?? '',
      mul_factor: p.mul_factor ?? '', per_gram_lab: p.per_gram_lab ?? '', labour_jeweller: p.labour_jeweller ?? '',
      is_scrap: p.is_scrap, category_id: p.category_id ?? '',
    });
    setProdTab('create');
  }

  async function doDelete(id: string) {
    if (deleteReason.trim().length < 3) { setError('A delete reason of at least 3 characters is required.'); return; }
    setBusy(true); setError('');
    try {
      await api(`/products/${id}`, { method: 'DELETE', body: JSON.stringify({ reason: deleteReason.trim() }) });
      setDeletingId(null); setDeleteReason(''); setNotice('Product deleted.');
      load(catFilter, showDeleted); loadCategories();
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  async function addCategory(name: string) {
    const trimmed = name.trim();
    if (!trimmed) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const created = await api<Category>('/product-categories', { method: 'POST', body: JSON.stringify({ name: trimmed }) });
      setNewCat(''); setNotice(`Category "${trimmed}" added.`);
      await loadCategories();
      return created;
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  async function seedStandard() {
    setBusy(true); setError(''); setNotice('');
    try {
      const r = await api<{ added: number }>('/product-categories/seed-standard', { method: 'POST', body: '{}' });
      setNotice(r.added > 0 ? `${r.added} standard categories added.` : 'The standard categories are already there.');
      loadCategories();
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  async function renameCategory(id: string) {
    setBusy(true); setError('');
    try {
      await api(`/product-categories/${id}`, { method: 'PATCH', body: JSON.stringify({ name: renameText }) });
      setRenamingCat(null); setNotice('Category renamed.');
      loadCategories(); load(catFilter, showDeleted);
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  async function deleteCategory(id: string) {
    if (catReason.trim().length < 3) { setError('A delete reason of at least 3 characters is required.'); return; }
    setBusy(true); setError('');
    try {
      await api(`/product-categories/${id}`, { method: 'DELETE', body: JSON.stringify({ reason: catReason.trim() }) });
      setDeletingCat(null); setCatReason(''); setNotice('Category deleted; its products are now uncategorised.');
      if (catFilter === id) setCatFilter('');
      loadCategories(); load(catFilter === id ? '' : catFilter, showDeleted);
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  function cancelEdit() { setEditingId(null); setForm({ ...EMPTY }); setProdTab('existing'); }

  // REQ-139 shortcuts: F2 saves the product form, but only while its
  // Create/Edit tab is showing and no inline prompt (product delete,
  // category rename/delete) is open; those keep their own buttons. F8
  // goes to Search, or to the form's first field while editing on the
  // form tab; Esc cancels the open inline prompt / the edit, else
  // clears search + category filter.
  const inlinePromptOpen = Boolean(deletingId || deletingCat || renamingCat);
  usePageShortcuts({
    onSave: inlinePromptOpen || prodTab !== 'create' ? undefined : () => { void save({ preventDefault: () => {} } as React.FormEvent); },
    saveEnabled: !busy,
    onF8: () => {
      if (editingId && prodTab === 'create') { focusField(nameRef); return; }
      const els = document.querySelectorAll<HTMLInputElement>('[data-hotkey="search"]');
      const el = els[els.length - 1];
      el?.focus(); el?.select();
    },
    onEsc: renamingCat
      ? () => setRenamingCat(null)
      : deletingCat
        ? () => { setDeletingCat(null); setCatReason(''); }
        : deletingId
          ? () => { setDeletingId(null); setDeleteReason(''); }
          : editingId
            ? cancelEdit
            : () => { pager.setQuery(''); setCatFilter(''); },
  });

  const num = (v: string | null, dp = 2) => (v === null || v === undefined ? '—' : Number(v).toFixed(dp));

  return (
    <div>
      <h1 style={{ marginTop: 0 }}>Products</h1>
      <ShortcutStrip keys={masterStripKeys()} />
      {error && <p className="gv-error">{error}</p>}
      {notice && <p style={{ color: 'var(--gv-accent)' }}>{notice}</p>}

      {sectionVisible(pages, 'products.categories') && (<>
      <h3 style={{ marginTop: 0 }}>Categories</h3>
      <RecordTabs
        createLabel="Create New Category"
        existingLabel={`Existing Categories (${categories.length})`}
        active={catTab}
        onChange={setCatTab}
      />
      {catTab === 'create' && (
      <div className="gv-card" style={{ padding: '1rem', marginBottom: '1.25rem' }}>
        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
          <input placeholder="New category name" value={newCat} onChange={(e) => setNewCat(e.target.value)} style={{ padding: '0.5rem 0.6rem', border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)' }} />
          <button className="gv-btn-secondary" disabled={busy} onClick={() => addCategory(newCat)}>Add category</button>
          <button className="gv-btn-secondary" disabled={busy} onClick={seedStandard}>Add standard categories</button>
        </div>
      </div>
      )}
      {catTab === 'existing' && (<>
        {categories.length === 0 && <p className="gv-muted">No categories yet.</p>}
        {categories.length > 0 && (
          <>
          <RecordPagerBar pager={catPager} noun="categories" />
          <div className="gv-table-wrap">
          <table className="gv-table">
            <tbody>
              {catPager.pageRows.map((c) => (
                <tr key={c.id}>
                  <td>
                    {renamingCat === c.id
                      ? <input autoFocus value={renameText} onChange={(e) => setRenameText(e.target.value)} style={{ padding: '0.4rem', border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)' }} />
                      : c.name}
                  </td>
                  <td className="gv-num">{c.product_count} product{c.product_count === 1 ? '' : 's'}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    {renamingCat === c.id ? (
                      <><button className="gv-btn-secondary" disabled={busy} onClick={() => renameCategory(c.id)}>Save</button>{' '}<button className="gv-btn-secondary" onClick={() => setRenamingCat(null)}>Cancel</button></>
                    ) : deletingCat === c.id ? (
                      <>
                        <input autoFocus placeholder="Reason (required)" value={catReason} onChange={(e) => setCatReason(e.target.value)} style={{ padding: '0.4rem', border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)' }} />{' '}
                        <button className="gv-btn-secondary" disabled={busy} onClick={() => deleteCategory(c.id)}>Confirm delete</button>{' '}
                        <button className="gv-btn-secondary" onClick={() => setDeletingCat(null)}>Cancel</button>
                      </>
                    ) : (
                      <><button className="gv-btn-secondary" onClick={() => { setRenamingCat(c.id); setRenameText(c.name); }}>Rename</button>{' '}<button className="gv-btn-secondary" onClick={() => { setDeletingCat(c.id); setCatReason(''); }}>Delete</button></>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
          </>
        )}
      </>)}

      </>)}
      {sectionVisible(pages, 'products.products') && (<>
      {sectionVisible(pages, 'products.categories') && <h3 style={{ marginTop: '1.25rem' }}>Products</h3>}
      <RecordTabs
        createLabel={editingId ? 'Edit Product' : 'Create New Product'}
        existingLabel={`Existing Products${rows ? ` (${rows.length})` : ''}`}
        active={prodTab}
        onChange={setProdTab}
      />
      {prodTab === 'create' && (
      <div className="gv-card" style={{ padding: '1rem', marginBottom: '1.25rem' }}>
        <form onSubmit={save} onKeyDown={formEnterChain} data-enter-chain>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(13rem, 100%), 1fr))', gap: '0 1rem' }}>
            <div className="gv-field"><label>Name</label><input ref={nameRef} required value={form.name} onChange={(e) => set('name', e.target.value)} /></div>
            <div className="gv-field"><label>SKU</label><input value={form.sku} onChange={(e) => set('sku', e.target.value)} /></div>
            <div className="gv-field">
              <label>Category</label>
              <select value={form.category_id} onChange={(e) => set('category_id', e.target.value)} style={selectStyle}>
                <option value="">No category</option>
                {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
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
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            <button className="gv-btn" type="submit" disabled={busy} style={{ width: 'auto' }}>{busy ? 'Saving…' : editingId ? 'Save changes' : 'Add product'}</button>
            {editingId && <button type="button" className="gv-btn-secondary" onClick={cancelEdit}>Cancel edit</button>}
          </div>
        </form>
        {editingId && (
          <AttachmentsSection entityTable="products" entityId={editingId} uploadKind="photo" heading="Photos" />
        )}
      </div>
      )}
      {prodTab === 'existing' && (<>
      <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap' }}>
        <div className="gv-field" style={{ flex: '0 1 14rem' }}>
          <label>Filter by category</label>
          <select value={catFilter} onChange={(e) => setCatFilter(e.target.value)} style={selectStyle}>
            <option value="">All categories</option>
            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>
        <label style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', cursor: 'pointer', paddingBottom: '0.6rem' }}>
          <input type="checkbox" checked={showDeleted} onChange={(e) => setShowDeleted(e.target.checked)} /> Show deleted
        </label>
      </div>
      {!rows && <p className="gv-muted">Loading…</p>}
      {rows && rows.length === 0 && <p className="gv-muted">No products found.</p>}
      {rows && rows.length > 0 && (
        <>
        <RecordPagerBar pager={pager} noun="products" />
        <div className="gv-table-wrap">
        <table className="gv-table">
          <thead><tr><th>Name</th><th>Category</th><th className="gv-num">Waste /10g</th><th className="gv-num">Purity</th><th className="gv-num">Labour /g</th><th className="gv-num">Stock qty</th><th className="gv-num">Stock wt (g)</th><th></th></tr></thead>
          <tbody>
            {pager.pageRows.map((p) => (
              <tr key={p.id}>
                <td>{p.name}{p.is_scrap ? ' (scrap)' : ''}</td>
                <td>{p.category_name ?? '—'}</td>
                <td className="gv-num">{num(p.waste, 4)}</td>
                <td className="gv-num">{num(p.impurity, 4)}</td>
                <td className="gv-num">{num(p.per_gram_lab)}</td>
                <td className="gv-num">{num(p.stock_qty, 3)}</td>
                <td className="gv-num">{num(p.stock_weight, 3)}</td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  {showDeleted ? (
                    <>
                      <span className="gv-muted">{p.delete_reason ?? ''}</span>{' '}
                      <button className="gv-btn-secondary" disabled={busy} onClick={() => restore(p.id)}>Restore</button>
                    </>
                  ) : (<>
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
                  </>)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
        </>
      )}
      </>)}
      </>)}
    </div>
  );
}
