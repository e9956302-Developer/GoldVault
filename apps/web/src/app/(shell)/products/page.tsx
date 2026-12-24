'use client';
import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { LockedInput } from '@/components/locked-input';
import { api } from '@/lib/api';
import { AttachmentsSection } from '@/components/attachments';
import { focusField, formEnterChain, usePageShortcuts } from '@/components/use-page-shortcuts';
import { EmployeeGuide, useExistingShortcuts } from '@/components/employee-shortcuts';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';
import { ListExportButtons } from '@/components/list-export-buttons';
import { useCompanyPages, sectionVisible } from '@/components/use-company-pages';
import { RecordTabs, type RecordTabKey } from '@/components/record-tabs';
import { SummaryStrip } from '@/components/summary-strip';
import {
  ActionButton, ActionStack, ConfirmAction, DeletedBadge, DetailsDialog,
  InlineDeleteConfirm, ListEmpty, ListLoading, ShowDeletedToggle,
} from '@/components/record-actions';
import { NumericInput } from '@/components/numeric-input';
import { SearchSelect } from '@/components/search-select';
import { numericFieldErrors } from '@/lib/numeric';
import { VaultWheel } from '@/components/vault-wheel';

interface Product {
  id: string;
  name: string;
  sku: string | null;
  sku_no?: number | string | null;
  home_branch_id?: string | null;
  home_branch_name?: string | null;
  home_branch_code?: string | null;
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
  counter_breakdown?: { branch_id: string; branch_name: string; counter_id: string | null; counter_name: string | null; qty: string; weight: string }[];
}
interface ProductSummary { products: number; categories: number; stock_qty: string | number; stock_weight: string | number; tagged_in_stock: number }
interface Category { id: string; name: string; code?: string | null; product_count: number; delete_reason?: string | null }
const categoryLabel = (c: { code?: string | null; name: string }) => (c.code ? `${c.code} - ${c.name}` : c.name);

const EMPTY = { name: '', sku: '', waste: '', impurity: '', div_factor: '96', mul_factor: '', per_gram_lab: '', is_scrap: false, category_id: '' };
const skuOf = (p: { sku?: string | null; sku_no?: number | string | null }) => p.sku ?? (p.sku_no != null ? String(p.sku_no) : null);
const counterBreakdownText = (p: Product) =>
  (p.counter_breakdown ?? [])
    .filter((c) => Number(c.qty) !== 0 || Number(c.weight) !== 0)
    .map((c) => `${c.counter_name ?? 'Unassigned'} (${c.branch_name}): ${Number(c.qty).toLocaleString('en-PK', { maximumFractionDigits: 3 })} qty / ${Number(c.weight).toLocaleString('en-PK', { minimumFractionDigits: 3, maximumFractionDigits: 3 })} g`)
    .join(' · ');
const NUMS = ['waste', 'impurity', 'div_factor', 'mul_factor', 'per_gram_lab'] as const;

// Products — the product master and the calculation factors the
// transaction engines use (wastage per 10 g, purity factor, GCJ div/mul
// factors, per-gram labour). Stock is shown read-only; it moves only
// through documents. Categories are managed on their own page
// (/products/categories, owner 15 Dec 2026); here they are only the
// filter / picker list.
export default function ProductsPage() {
  const pages = useCompanyPages();
  const [rows, setRows] = useState<Product[] | null>(null);
  // Last unfiltered live product list loaded, kept so the summary
  // strip shows whole-set figures while a category filter or the
  // deleted list is on screen (`rows` then holds only that slice).
  const [summaryRows, setSummaryRows] = useState<Product[] | null>(null);
  // Server-side true totals (whole live set, beyond the 500-row list
  // cap); null until loaded / on failure, when the strip falls back
  // to figures computed from the loaded rows.
  const [productSummary, setProductSummary] = useState<ProductSummary | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [categoriesLoaded, setCategoriesLoaded] = useState(false);
  const [categoriesFailed, setCategoriesFailed] = useState(false);
  const [catFilter, setCatFilter] = useState('');
  const [showDeleted, setShowDeleted] = useState(false);
  const [form, setForm] = useState({ ...EMPTY });
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteReason, setDeleteReason] = useState('');
  const [restoring, setRestoring] = useState<Product | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [prodDetailsId, setProdDetailsId] = useState<string | null>(null);
  const [prodTab, setProdTab] = useState<RecordTabKey>('existing');
  const [categoryInvalid, setCategoryInvalid] = useState(false);
  const nameRef = useRef<HTMLInputElement | null>(null);

  const loadCategories = useCallback(async () => {
    try {
      setCategories(await api<Category[]>('/product-categories'));
      setCategoriesLoaded(true);
      setCategoriesFailed(false);
    } catch (err: any) { setError(err.message); setCategoriesFailed(true); }
  }, []);

  const load = useCallback(async (cat: string, del = false) => {
    try {
      const qs = new URLSearchParams({ limit: '10000' });
      if (cat) qs.set('categoryId', cat);
      if (del) qs.set('deleted', '1');
      const data = await api<Product[]>(`/products?${qs.toString()}`);
      setRows(data);
      if (!cat && !del) setSummaryRows(data);
      // True totals for the summary strip (whole live set, unscoped
      // by the category filter, as the strip has always been);
      // failure leaves loaded-row figures as fallback.
      try { setProductSummary(await api<ProductSummary>('/products/summary')); }
      catch { setProductSummary(null); }
    } catch (err: any) { setError(err.message); }
  }, []);

  useEffect(() => { load(catFilter, showDeleted); }, [load, catFilter, showDeleted]);
  useEffect(() => { loadCategories(); }, [loadCategories]);

  const pager = useRecordPager(rows ?? [], (p) => [
    p.name, skuOf(p) ?? '', p.category_name ?? '', categories.find((c) => c.id === p.category_id)?.code ?? '',
    p.waste ?? '', p.impurity ?? '', p.per_gram_lab ?? '',
    p.stock_qty, p.stock_weight, p.is_scrap ? 'scrap' : '', counterBreakdownText(p),
  ].join(' '));

  async function restore(id: string) {
    setBusy(true); setError(''); setNotice('');
    try {
      await api(`/products/${id}/restore`, { method: 'POST', body: '{}' });
      // Keep the retained whole-set list (summary strip) in step:
      // the reload below only refetches the deleted list.
      const restored = (rows ?? []).find((p) => p.id === id);
      if (restored) {
        setSummaryRows((prev) => (prev && !prev.some((p) => p.id === id) ? [...prev, restored] : prev));
      }
      setProdDetailsId(null);
      setNotice('Product restored.');
      load(catFilter, showDeleted); loadCategories();
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  function set<K extends keyof typeof form>(k: K, v: any) { setForm((f) => ({ ...f, [k]: v })); }

  function payload() {
    // SKU is server-assigned (branch sequence 1,2,3...) and immutable:
    // never sent from the form, on create or edit.
    const out: Record<string, any> = { name: form.name, is_scrap: form.is_scrap, category_id: form.category_id === '' ? null : form.category_id };
    // Blank optional numerics save as 0 (div factor 96) — never send
    // '' (server DTO refused it: "Waste must be a number").
    for (const k of NUMS) {
      const v = form[k].trim();
      out[k] = v === '' ? (k === 'div_factor' ? '96' : '0')
        : v.startsWith('.') ? `0${v}` : v.endsWith('.') ? v.slice(0, -1) : v;
    }
    return out;
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    { const numErrs = numericFieldErrors(); if (numErrs.length) { setError(numErrs.join(' ')); return; } }
    e.preventDefault();
    if (!form.name.trim()) { setError('Name is required.'); return; }
    if (categoryInvalid) { setError('Select a category from the list.'); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      const wasEditing = Boolean(editingId);
      if (editingId) { await api(`/products/${editingId}`, { method: 'PATCH', body: JSON.stringify(payload()) }); setNotice('Product updated.'); }
      else {
        const created = await api<Partial<Product>>('/products', { method: 'POST', body: JSON.stringify(payload()) });
        setNotice(skuOf(created ?? {}) ? `Product created. SKU ${skuOf(created ?? {})}.` : 'Product created.');
        // While a category filter / the deleted list is on screen the
        // reload below will not refresh the retained whole-set list,
        // so add the new product (stock starts at zero) to it here.
        if (catFilter || showDeleted) {
          setSummaryRows((prev) => (prev ? [...prev, {
            id: created?.id ?? `new-${Date.now()}`,
            name: form.name, sku: skuOf(created ?? {}),
            waste: form.waste || null, impurity: form.impurity || null,
            div_factor: form.div_factor || null, mul_factor: form.mul_factor || null,
            per_gram_lab: form.per_gram_lab || null, labour_jeweller: null,
            is_scrap: form.is_scrap,
            category_id: form.category_id === '' ? null : form.category_id,
            category_name: null,
            stock_qty: created?.stock_qty ?? '0',
            stock_weight: created?.stock_weight ?? '0',
          }] : prev));
        }
      }
      setForm({ ...EMPTY }); setEditingId(null); load(catFilter, showDeleted);
      if (wasEditing) setProdTab('existing');
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  function edit(p: Product) {
    setProdDetailsId(null);
    setEditingId(p.id);
    setForm({
      name: p.name, sku: skuOf(p) ?? '', waste: p.waste ?? '',
      impurity: p.impurity == null ? '' : String(Math.round(Number(p.impurity))),
      div_factor: p.div_factor == null || p.div_factor === '' ? '96' : String(Math.round(Number(p.div_factor))),
      mul_factor: p.mul_factor == null ? '' : String(Math.round(Number(p.mul_factor))),
      per_gram_lab: p.per_gram_lab == null ? '' : String(Math.round(Number(p.per_gram_lab))),
      is_scrap: p.is_scrap, category_id: p.category_id ?? '',
    });
    setProdTab('create');
  }

  async function doDelete(id: string) {
    if (deleteReason.trim().length < 3) { setError('A delete reason of at least 3 characters is required.'); return; }
    setBusy(true); setError('');
    try {
      await api(`/products/${id}`, { method: 'DELETE', body: JSON.stringify({ reason: deleteReason.trim() }) });
      setSummaryRows((prev) => (prev ? prev.filter((p) => p.id !== id) : prev));
      setDeletingId(null); setDeleteReason(''); setProdDetailsId(null); setNotice('Product deleted.');
      load(catFilter, showDeleted); loadCategories();
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  function cancelEdit() { setEditingId(null); setForm({ ...EMPTY }); setProdTab('existing'); }

  // Shortcut keys (owner scheme): F2 on Existing -> Create tab + first
  // field; F2 on the form saves; F8 Search (or first field while
  // editing); Esc cancels delete/edit, else clears search + filter.
  const inlinePromptOpen = Boolean(deletingId);
  usePageShortcuts({
    onSave: inlinePromptOpen || prodTab !== 'create' ? undefined : () => { void save({ preventDefault: () => {} } as React.FormEvent); },
    saveEnabled: !busy,
    onF8: () => {
      if (editingId && prodTab === 'create') { focusField(nameRef); return; }
      const els = document.querySelectorAll<HTMLInputElement>('[data-hotkey="search"]');
      const el = els[els.length - 1];
      el?.focus(); el?.select();
    },
    onEsc: deletingId
      ? () => { setDeletingId(null); setDeleteReason(''); }
      : editingId
        ? cancelEdit
        : () => { pager.setQuery(''); setCatFilter(''); },
  });
  useExistingShortcuts({
    active: prodTab === 'existing' && sectionVisible(pages, 'products.products')
      && !inlinePromptOpen && !prodDetailsId && !restoring,
    onNew: () => { setProdTab('create'); setTimeout(() => focusField(nameRef), 80); },
  });

  const num = (v: string | null, dp = 0) => (v === null || v === undefined ? '—' : Number(v).toFixed(dp));

  // Each record's action set (Details excluded), rendered identically
  // in the table row and in the Details pop-up footer. Rename opens the
  // inline name field in the row, so it closes the pop-up first.
  function prodActions(p: Product) {
    return (
      <>
        {!showDeleted && (
          <>
            <ActionButton action="edit" pageKey="products.products" onClick={() => edit(p)}>
              
              Edit
            </ActionButton>
            <ActionButton action="delete" pageKey="products.products" onClick={() => { setDeletingId(p.id); setDeleteReason(''); }}>
              
              Delete
            </ActionButton>
          </>
        )}
        {showDeleted && (
          <ActionButton action="restore" pageKey="products.products" disabled={busy} onClick={() => setRestoring(p)}>
            
            Restore
          </ActionButton>
        )}
      </>
    );
  }

  const detailsProd = prodDetailsId ? (rows ?? []).find((p) => p.id === prodDetailsId) ?? null : null;

  // Summary strips (Existing tabs): whole live record set as loaded
  // (not the search/page/category-filter slice); deleted records are
  // excluded, and while a Show-deleted toggle is on a Deleted card
  // is added. Server true totals (incl. tagged in stock) when
  // available; else loaded-row figures and no tagged card.
  const stockNum = (v: string) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
  const stockQty = (summaryRows ?? []).reduce((s, p) => s + stockNum(p.stock_qty), 0);
  const stockWeight = (summaryRows ?? []).reduce((s, p) => s + stockNum(p.stock_weight), 0);
  const prodSummaryItems = [
    {
      label: 'Products',
      value: productSummary?.products ?? summaryRows?.length ?? 0,
      onClick: () => { setShowDeleted(false); setCatFilter(''); pager.setQuery(''); },
      active: !showDeleted && catFilter === '' && pager.query === '',
    },
    { label: 'Categories', value: productSummary?.categories ?? (categoriesFailed ? '—' : categories.length), tone: 'dispatch' },
    {
      label: 'Stock qty',
      value: (productSummary ? stockNum(String(productSummary.stock_qty)) : stockQty).toLocaleString('en-PK', { maximumFractionDigits: 3 }),
      tone: 'receive',
    },
    {
      label: 'Stock gold weight',
      value: `${(productSummary ? stockNum(String(productSummary.stock_weight)) : stockWeight).toFixed(3)} g`,
      tone: 'updateRate',
    },
    ...(productSummary
      ? [{ label: 'Tagged in stock', value: productSummary.tagged_in_stock, tone: 'approve' }]
      : []),
    ...(showDeleted && rows && rows.length > 0
      ? [{ label: 'Deleted', value: rows.length, tone: 'delete' }]
      : []),
  ];

  return (
    <div>
      {error && <p className="gv-error">{error}</p>}
      {notice && <p data-gv-success style={{ color: 'var(--gv-accent)' }}>{notice}</p>}

      {sectionVisible(pages, 'products.products') && (<>
      <RecordTabs
        createLabel={editingId ? 'Edit Product' : 'Create New Product'}
        existingLabel={`Existing Products${rows ? ` (${rows.length})` : ''}`}
        active={prodTab}
        onChange={setProdTab}
      />
      <EmployeeGuide mode={prodTab === 'create' ? 'create' : 'existing'} />
      {prodTab === 'create' && (
      <div className="gv-card" style={{ padding: '1rem', marginBottom: '1.25rem' }}>
        <form noValidate onSubmit={save} onKeyDown={formEnterChain} data-enter-chain>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(13rem, 100%), 1fr))', gap: '0 1rem' }}>
            <div className="gv-field"><label>Name</label><input ref={nameRef} required value={form.name} onChange={(e) => set('name', e.target.value)} /></div>
            <div className="gv-field"><label>SKU</label><LockedInput aria-label="SKU" value={editingId ? (form.sku || '—') : 'Auto'} /></div>
            <div className="gv-field">
              <label>Category</label>
              <SearchSelect
                ariaLabel="Category"
                placeholder="No category"
                emptyText="No category found"
                value={form.category_id}
                options={categories.map((c) => ({ id: c.id, label: categoryLabel(c), searchText: `${c.code ?? ''} ${c.name}` }))}
                onChange={(id) => set('category_id', id)}
                onInvalidChange={setCategoryInvalid}
              />
            </div>
            <div className="gv-field"><label>Wastage (per 10 g)</label><NumericInput kind="waste" label="Wastage (per 10 g)" value={form.waste} onChange={(e) => set('waste', e.target.value)} /></div>
            <div className="gv-field"><label>Impurity factor</label><NumericInput kind="integerFactorOrZero" maxValue={96} label="Impurity factor" value={form.impurity} onChange={(e) => set('impurity', e.target.value)} /></div>
            <div className="gv-field"><label>Div factor</label><NumericInput kind="integerFactor" label="Div factor" value={form.div_factor} onChange={(e) => set('div_factor', e.target.value)} /></div>
            <div className="gv-field"><label>Multiplication factor</label><NumericInput kind="integerFactorOrZero" label="Multiplication factor" value={form.mul_factor} onChange={(e) => set('mul_factor', e.target.value)} /></div>
            <div className="gv-field"><label>Labour per gram (Rs)</label><NumericInput kind="amount" label="Labour per gram (Rs)" value={form.per_gram_lab} onChange={(e) => set('per_gram_lab', e.target.value)} /></div>
          </div>
          <label style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', cursor: 'pointer', marginBottom: '0.75rem' }}>
            <input type="checkbox" checked={form.is_scrap} onChange={(e) => set('is_scrap', e.target.checked)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); document.querySelector<HTMLButtonElement>('[data-gv-save]')?.focus(); } }} />
            Scrap product (old-gold purchases land in this product’s stock — exactly one product should have this on)
          </label>
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            <button className="gv-btn" type="submit" data-gv-save disabled={busy} style={{ width: 'auto' }}>{busy ? <><VaultWheel size="sm" /> Saving…</> : editingId ? 'Save changes' : 'Add product'}</button>
            {editingId && <button type="button" className="gv-btn-secondary" onClick={cancelEdit}>Cancel edit</button>}
          </div>
        </form>
        {editingId && (
          <AttachmentsSection entityTable="products" entityId={editingId} uploadKind="photo" heading="Photos" />
        )}
      </div>
      )}
      {prodTab === 'existing' && (<>
      <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap', alignItems: 'baseline' }}>
        <div className="gv-field" style={{ flex: '0 1 14rem' }}>
          <label>Filter by category</label>
          <SearchSelect
            ariaLabel="Filter by category"
            placeholder="All categories"
            emptyText="No category found"
            value={catFilter}
            options={categories.map((c) => ({ id: c.id, label: categoryLabel(c), searchText: `${c.code ?? ''} ${c.name}` }))}
            onChange={setCatFilter}
          />
        </div>
        <span style={{ flex: 1 }} />
        <ShowDeletedToggle
          showDeleted={showDeleted}
          noun="products"
          onToggle={() => {
            setShowDeleted((value) => !value);
            setDeletingId(null);
            setDeleteReason('');
            setProdDetailsId(null);
          }}
        />
      </div>
      {!(error && !summaryRows) && (
        <SummaryStrip items={prodSummaryItems} loading={(!summaryRows && !productSummary) || (!categoriesLoaded && !categoriesFailed && !productSummary)} />
      )}
      {!rows && <ListLoading />}
      {rows && rows.length === 0 && <ListEmpty>{showDeleted ? 'No deleted products.' : 'No products found.'}</ListEmpty>}
      {rows && rows.length > 0 && (
        <>
<div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
        <div style={{ flex: '1 1 20rem', minWidth: 0 }}>
        <RecordPagerBar pager={pager} noun="products" />
        </div>
        <ListExportButtons
          title={showDeleted ? 'Deleted products' : 'Existing products'}
          pageKey="products.products"
          rows={pager.filteredRows}
          criteria={[
            pager.query.trim() ? `Search: "${pager.query.trim()}"` : '',
            catFilter ? `Category: ${categoryLabel(categories.find((c) => c.id === catFilter) ?? { name: catFilter })}` : '',
            showDeleted ? 'Deleted records' : '',
          ].filter(Boolean).join(' · ') || undefined}
          columns={[
            { header: 'Product', value: (p) => `${p.name}${p.is_scrap ? ' (scrap)' : ''}${showDeleted ? ' (deleted)' : ''}`, width: 32 },
            { header: 'SKU', value: (p) => skuOf(p), width: 16 },
            { header: 'Category', value: (p) => (p.category_name ? categoryLabel({ code: categories.find((c) => c.id === p.category_id)?.code, name: p.category_name }) : null), width: 24 },
            { header: 'Impurity', value: (p) => (p.impurity == null ? null : Number(p.impurity)), kind: 'decimal' },
            { header: 'Waste /10g', value: (p) => (p.waste == null ? null : Number(p.waste)), kind: 'decimal' },
            { header: 'Labour /g (Rs)', value: (p) => (p.per_gram_lab == null ? null : Number(p.per_gram_lab)), kind: 'money' },
            { header: 'Stock qty', value: (p) => Number(p.stock_qty), kind: 'decimal', total: true },
            { header: 'Stock weight (g)', value: (p) => Number(p.stock_weight), kind: 'gold', total: true },
            { header: 'Counter breakdown', value: (p) => counterBreakdownText(p) || null, width: 44 },
          ]}
        />
        </div>
        <div className="gv-table-wrap gv-actions-single-row">
        <table className="gv-table" style={{ width: '100%' }}>
          <thead><tr><th>Product</th><th className="gv-num">Impurity</th><th className="gv-num">Waste /10g</th><th className="gv-num">Labour /g</th><th className="gv-num">Stock</th><th>Action</th></tr></thead>
          <tbody>
            {pager.pageRows.map((p) => (
              <Fragment key={p.id}>
              <tr>
                <td>
                  <strong>{p.name}{p.is_scrap ? ' (scrap)' : ''}</strong>
                  <div className="gv-muted">{[skuOf(p) ? `SKU ${skuOf(p)}` : null, p.category_name ? categoryLabel({ code: categories.find((c) => c.id === p.category_id)?.code, name: p.category_name }) : null].filter(Boolean).join(' · ') || '—'}</div>
                  {showDeleted && <div><DeletedBadge /></div>}
                </td>
                <td className="gv-num">{num(p.impurity)}</td>
                <td className="gv-num">{num(p.waste, 3)}</td>
                <td className="gv-num">{num(p.per_gram_lab)}</td>
                <td className="gv-num">
                  {num(p.stock_qty, 3)}
                  <div className="gv-muted" style={{ fontSize: '0.82rem' }}>{num(p.stock_weight, 3)} g</div>
                  {(p.counter_breakdown ?? []).filter((c) => Number(c.qty) !== 0 || Number(c.weight) !== 0).map((c, i) => (
                    <div key={i} className="gv-muted" style={{ fontSize: '0.82rem', whiteSpace: 'normal' }}>
                      {c.counter_name ?? 'Unassigned'}: {num(c.qty, 3)} / {num(c.weight, 3)} g
                    </div>
                  ))}
                </td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  {deletingId === p.id ? (
                    <InlineDeleteConfirm
                      impact={`Deleting ${p.name} removes it from product pickers. Stock on record: ${num(p.stock_qty, 3)} qty / ${num(p.stock_weight, 3)} g — stock and documents stay and return if the product is restored.`}
                      reason={deleteReason}
                      onReasonChange={setDeleteReason}
                      onConfirm={() => void doDelete(p.id)}
                      onCancel={() => { setDeletingId(null); setDeleteReason(''); }}
                      busy={busy}
                      reasonLabel={`Reason for deleting ${p.name}`}
                    />
                  ) : (
                    <>
                      <ActionButton action="details" onClick={() => setProdDetailsId(p.id)}>
                        
                        Details
                      </ActionButton>
                      {prodActions(p)}
                    </>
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
      </>)}
      </>)}

      {detailsProd && (
        <DetailsDialog
          title={`${detailsProd.name}${detailsProd.is_scrap ? ' (scrap)' : ''}`}
          badge={showDeleted ? <DeletedBadge /> : undefined}
          onClose={() => setProdDetailsId(null)}
          actions={prodActions(detailsProd)}
        >
          <div style={{ display: 'flex', gap: '0.5rem 1.25rem', flexWrap: 'wrap' }}>
            <span><span className="gv-muted">Product: </span>{detailsProd.name}{detailsProd.is_scrap ? ' (scrap)' : ''}</span>
            <span><span className="gv-muted">SKU: </span>{skuOf(detailsProd) ?? '—'}</span>
            <span><span className="gv-muted">Category: </span>{detailsProd.category_name ? categoryLabel({ code: categories.find((c) => c.id === detailsProd.category_id)?.code, name: detailsProd.category_name }) : '—'}</span>
            <span><span className="gv-muted">Wastage /10g: </span>{num(detailsProd.waste, 3)}</span>
            <span><span className="gv-muted">Impurity factor: </span>{num(detailsProd.impurity)}</span>
            <span><span className="gv-muted">Div factor: </span>{num(detailsProd.div_factor)}</span>
            <span><span className="gv-muted">Multiplication factor: </span>{num(detailsProd.mul_factor)}</span>
            <span><span className="gv-muted">Labour /g: </span>{num(detailsProd.per_gram_lab)}</span>
            <span><span className="gv-muted">Stock: </span>{num(detailsProd.stock_qty, 3)} qty / {num(detailsProd.stock_weight, 3)} g</span>
            {counterBreakdownText(detailsProd) && (
              <span><span className="gv-muted">By counter: </span>{counterBreakdownText(detailsProd)}</span>
            )}
            {showDeleted && detailsProd.delete_reason && <span><span className="gv-muted">Delete reason: </span>{detailsProd.delete_reason}</span>}
          </div>
        </DetailsDialog>
      )}

      {restoring && (
        <ConfirmAction
          title="Restore this product?"
          impact={`${restoring.name} returns to product pickers. Stock on record: ${num(restoring.stock_qty, 3)} qty / ${num(restoring.stock_weight, 3)} g.`}
          confirmLabel="Restore"
          busyLabel="Restoring…"
          busy={busy}
          onConfirm={() => { const id = restoring.id; setRestoring(null); void restore(id); }}
          onCancel={() => setRestoring(null)}
        />
      )}
    </div>
  );
}
