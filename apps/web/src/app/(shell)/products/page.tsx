'use client';
import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { AttachmentsSection } from '@/components/attachments';
import { focusField, formEnterChain, usePageShortcuts } from '@/components/use-page-shortcuts';
import { EmployeeGuide, useEnterNextField, useExistingShortcuts } from '@/components/employee-shortcuts';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';
import { useCompanyPages, sectionVisible } from '@/components/use-company-pages';
import { RecordTabs, type RecordTabKey } from '@/components/record-tabs';
import { SummaryStrip } from '@/components/summary-strip';
import {
  ActionButton, ActionStack, ConfirmAction, DeletedBadge, DetailsDialog,
  InlineDeleteConfirm, ListEmpty, ListLoading, ShowDeletedToggle,
} from '@/components/record-actions';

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
interface ProductSummary { products: number; categories: number; stock_qty: string | number; stock_weight: string | number; tagged_in_stock: number }
interface Category { id: string; name: string; product_count: number; delete_reason?: string | null }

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
  const [newCat, setNewCat] = useState('');
  const [renamingCat, setRenamingCat] = useState<string | null>(null);
  const [renameText, setRenameText] = useState('');
  const [deletingCat, setDeletingCat] = useState<string | null>(null);
  const [restoring, setRestoring] = useState<Product | null>(null);
  const [restoringCat, setRestoringCat] = useState<Category | null>(null);
  const [catReason, setCatReason] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [catTab, setCatTab] = useState<RecordTabKey>('existing');
  const [showDeletedCats, setShowDeletedCats] = useState(false);
  const [deletedCats, setDeletedCats] = useState<Category[] | null>(null);
  const [catDetailsId, setCatDetailsId] = useState<string | null>(null);
  const [prodDetailsId, setProdDetailsId] = useState<string | null>(null);
  const [prodTab, setProdTab] = useState<RecordTabKey>('existing');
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
      const qs = new URLSearchParams({ limit: '500' });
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
  useEffect(() => {
    if (!showDeletedCats) return;
    (async () => {
      try { setDeletedCats(await api<Category[]>('/product-categories?deleted=1')); }
      catch (err: any) { setError(err.message); }
    })();
  }, [showDeletedCats]);

  const pager = useRecordPager(rows ?? [], (p) => [
    p.name, p.sku ?? '', p.category_name ?? '',
    p.waste ?? '', p.impurity ?? '', p.per_gram_lab ?? '',
    p.stock_qty, p.stock_weight, p.is_scrap ? 'scrap' : '',
  ].join(' '));
  const shownCats = showDeletedCats ? deletedCats : categories;
  const catPager = useRecordPager(shownCats ?? [], (c) => `${c.name} ${c.product_count} ${c.delete_reason ?? ''}`);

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
      else {
        const created = await api<Partial<Product>>('/products', { method: 'POST', body: JSON.stringify(payload()) });
        setNotice('Product created.');
        // While a category filter / the deleted list is on screen the
        // reload below will not refresh the retained whole-set list,
        // so add the new product (stock starts at zero) to it here.
        if (catFilter || showDeleted) {
          setSummaryRows((prev) => (prev ? [...prev, {
            id: created?.id ?? `new-${Date.now()}`,
            name: form.name, sku: form.sku || null,
            waste: form.waste || null, impurity: form.impurity || null,
            div_factor: form.div_factor || null, mul_factor: form.mul_factor || null,
            per_gram_lab: form.per_gram_lab || null, labour_jeweller: form.labour_jeweller || null,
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
      setSummaryRows((prev) => (prev ? prev.filter((p) => p.id !== id) : prev));
      setDeletingId(null); setDeleteReason(''); setProdDetailsId(null); setNotice('Product deleted.');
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
      setDeletingCat(null); setCatReason(''); setCatDetailsId(null); setNotice('Category deleted; its products are now uncategorised.');
      if (catFilter === id) setCatFilter('');
      loadCategories(); load(catFilter === id ? '' : catFilter, showDeleted);
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  async function restoreCategory(id: string) {
    setBusy(true); setError(''); setNotice('');
    try {
      await api(`/product-categories/${id}/restore`, { method: 'POST', body: '{}' });
      setCatDetailsId(null);
      setNotice('Category restored. Products uncategorised at deletion stay uncategorised.');
      setDeletedCats((rows) => (rows ?? []).filter((c) => c.id !== id));
      loadCategories();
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

  // Existing-tab keys (owner scheme): F2 New / F8 Search / Esc Clear
  // search. Categories and Products stack on this page, so F2-new is
  // single-target: it fires only while BOTH lists show Existing (either
  // Create form open keeps F2/F8 with that form) — opening both forms at
  // once would leave the category entry stranded above a second armed
  // form. The target defaults to Product, the page's primary entity,
  // and follows whichever Existing tab was last clicked. Gated off while
  // an inline prompt / details / restore confirm is open. Product focus
  // is re-aimed at the name field after the helper's first-field focus,
  // which would otherwise land on the category list's pager.
  const [newTarget, setNewTarget] = useState<'prod' | 'cat'>('prod');
  useExistingShortcuts({
    active: prodTab === 'existing' && catTab === 'existing'
      && (newTarget === 'cat'
        ? sectionVisible(pages, 'products.categories')
        : sectionVisible(pages, 'products.products'))
      && !inlinePromptOpen && !catDetailsId && !prodDetailsId && !restoring && !restoringCat,
    onNew: () => {
      if (newTarget === 'cat') setCatTab('create');
      else { setProdTab('create'); setTimeout(() => focusField(nameRef), 80); }
    },
  });
  // The category Create form is a bare input row with no Enter chain of
  // its own (the product form has formEnterChain), so Enter = next field
  // is wired only while that row shows and the product form does not.
  useEnterNextField(catTab === 'create' && prodTab !== 'create' && !inlinePromptOpen);

  const num = (v: string | null, dp = 2) => (v === null || v === undefined ? '—' : Number(v).toFixed(dp));

  // Each record's action set (Details excluded), rendered identically
  // in the table row and in the Details pop-up footer. Rename opens the
  // inline name field in the row, so it closes the pop-up first.
  function catActions(c: Category) {
    return (
      <>
        {!showDeletedCats && (
          <>
            <ActionButton action="rename" onClick={() => { setCatDetailsId(null); setRenamingCat(c.id); setRenameText(c.name); }}>
              
              Rename
            </ActionButton>
            <ActionButton action="delete" pageKey="products.products" onClick={() => { setDeletingCat(c.id); setCatReason(''); }}>
              
              Delete
            </ActionButton>
          </>
        )}
        {showDeletedCats && (
          <ActionButton action="restore" disabled={busy} onClick={() => setRestoringCat(c)}>
            
            Restore
          </ActionButton>
        )}
      </>
    );
  }

  function prodActions(p: Product) {
    return (
      <>
        {!showDeleted && (
          <>
            <ActionButton action="edit" onClick={() => edit(p)}>
              
              Edit
            </ActionButton>
            <ActionButton action="delete" pageKey="products.products" onClick={() => { setDeletingId(p.id); setDeleteReason(''); }}>
              
              Delete
            </ActionButton>
          </>
        )}
        {showDeleted && (
          <ActionButton action="restore" disabled={busy} onClick={() => setRestoring(p)}>
            
            Restore
          </ActionButton>
        )}
      </>
    );
  }

  const detailsCat = catDetailsId ? (shownCats ?? []).find((c) => c.id === catDetailsId) ?? null : null;
  const detailsProd = prodDetailsId ? (rows ?? []).find((p) => p.id === prodDetailsId) ?? null : null;

  // Summary strips (Existing tabs): whole live record set as loaded
  // (not the search/page/category-filter slice); deleted records are
  // excluded, and while a Show-deleted toggle is on a Deleted card
  // is added. Server true totals (incl. tagged in stock) when
  // available; else loaded-row figures and no tagged card.
  const stockNum = (v: string) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
  const stockQty = (summaryRows ?? []).reduce((s, p) => s + stockNum(p.stock_qty), 0);
  const stockWeight = (summaryRows ?? []).reduce((s, p) => s + stockNum(p.stock_weight), 0);
  const catSummaryItems = [
    {
      label: 'Categories',
      value: categories.length,
      onClick: () => { setShowDeletedCats(false); catPager.setQuery(''); },
      active: !showDeletedCats && catPager.query === '',
    },
    {
      label: 'Categorised products',
      value: categories.reduce((s, c) => s + c.product_count, 0),
      tone: 'dispatch',
    },
    {
      label: 'With products',
      value: categories.filter((c) => c.product_count > 0).length,
      tone: 'approve',
    },
    {
      label: 'Empty',
      value: categories.filter((c) => c.product_count === 0).length,
      tone: 'dismiss',
    },
    ...(showDeletedCats && deletedCats && deletedCats.length > 0
      ? [{ label: 'Deleted', value: deletedCats.length, tone: 'delete' }]
      : []),
  ];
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
      {notice && <p style={{ color: 'var(--gv-accent)' }}>{notice}</p>}

      {sectionVisible(pages, 'products.categories') && (<>
      <h3 style={{ marginTop: 0 }}>Categories</h3>
      <RecordTabs
        createLabel="Create New Category"
        existingLabel={`Existing Categories (${categories.length})`}
        active={catTab}
        onChange={(next) => { setCatTab(next); if (next === 'existing') setNewTarget('cat'); }}
      />
      <EmployeeGuide mode={catTab === 'create' ? 'create' : 'existing'} />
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
        <div style={{ display: 'flex', alignItems: 'baseline', gap: '0.75rem', flexWrap: 'wrap' }}>
          <h4 style={{ margin: '0.25rem 0' }}>{showDeletedCats ? 'Deleted categories' : 'Existing categories'}</h4>
          <span style={{ flex: 1 }} />
          <ShowDeletedToggle
            showDeleted={showDeletedCats}
            noun="categories"
            onToggle={() => {
              setShowDeletedCats((value) => !value);
              setDeletingCat(null);
              setCatReason('');
              setRenamingCat(null);
              setCatDetailsId(null);
            }}
          />
        </div>
        {!categoriesFailed && (
          <SummaryStrip items={catSummaryItems} loading={!categoriesLoaded} />
        )}
        {shownCats === null && <ListLoading />}
        {shownCats !== null && shownCats.length === 0 && <ListEmpty>{showDeletedCats ? 'No deleted categories.' : 'No categories yet.'}</ListEmpty>}
        {shownCats !== null && shownCats.length > 0 && (
          <>
          <RecordPagerBar pager={catPager} noun="categories" />
          <div className="gv-table-wrap">
          <table className="gv-table" style={{ width: '100%' }}>
            <thead><tr><th>Category</th><th className="gv-num">Products</th><th>Action</th></tr></thead>
            <tbody>
              {catPager.pageRows.map((c) => (
                <Fragment key={c.id}>
                <tr>
                  <td>
                    {renamingCat === c.id
                      ? <input autoFocus aria-label={`New name for ${c.name}`} value={renameText} onChange={(e) => setRenameText(e.target.value)} style={{ padding: '0.4rem', border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)' }} />
                      : <strong>{c.name}</strong>}
                    {showDeletedCats && <div><DeletedBadge /></div>}
                  </td>
                  <td className="gv-num">{c.product_count}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    {deletingCat === c.id ? (
                      <InlineDeleteConfirm
                        impact={`Deleting ${c.name} makes its ${c.product_count} product(s) uncategorised. The products themselves are untouched; restoring the category does not re-link them.`}
                        reason={catReason}
                        onReasonChange={setCatReason}
                        onConfirm={() => void deleteCategory(c.id)}
                        onCancel={() => { setDeletingCat(null); setCatReason(''); }}
                        busy={busy}
                        reasonLabel={`Reason for deleting ${c.name}`}
                      />
                    ) : renamingCat === c.id ? (
                      <ActionStack>
                        <ActionButton action="confirm" disabled={busy} onClick={() => void renameCategory(c.id)}>
                          
                          {busy ? 'Saving…' : 'Save name'}
                        </ActionButton>
                        <ActionButton action="cancel" onClick={() => setRenamingCat(null)}>
                          
                          Cancel
                        </ActionButton>
                      </ActionStack>
                    ) : (
                      <>
                        <ActionButton action="details" onClick={() => setCatDetailsId(c.id)}>
                          
                          Details
                        </ActionButton>
                        {catActions(c)}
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
      {sectionVisible(pages, 'products.products') && (<>
      {sectionVisible(pages, 'products.categories') && <h3 style={{ marginTop: '1.25rem' }}>Products</h3>}
      <RecordTabs
        createLabel={editingId ? 'Edit Product' : 'Create New Product'}
        existingLabel={`Existing Products${rows ? ` (${rows.length})` : ''}`}
        active={prodTab}
        onChange={(next) => { setProdTab(next); if (next === 'existing') setNewTarget('prod'); }}
      />
      <EmployeeGuide mode={prodTab === 'create' ? 'create' : 'existing'} />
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
      <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap', alignItems: 'baseline' }}>
        <div className="gv-field" style={{ flex: '0 1 14rem' }}>
          <label>Filter by category</label>
          <select value={catFilter} onChange={(e) => setCatFilter(e.target.value)} style={selectStyle}>
            <option value="">All categories</option>
            {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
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
        <RecordPagerBar pager={pager} noun="products" />
        <div className="gv-table-wrap">
        <table className="gv-table" style={{ width: '100%' }}>
          <thead><tr><th>Product</th><th className="gv-num">Purity</th><th className="gv-num">Waste /10g</th><th className="gv-num">Labour /g</th><th className="gv-num">Stock</th><th>Action</th></tr></thead>
          <tbody>
            {pager.pageRows.map((p) => (
              <Fragment key={p.id}>
              <tr>
                <td>
                  <strong>{p.name}{p.is_scrap ? ' (scrap)' : ''}</strong>
                  <div className="gv-muted">{[p.sku, p.category_name].filter(Boolean).join(' · ') || '—'}</div>
                  {showDeleted && <div><DeletedBadge /></div>}
                </td>
                <td className="gv-num">{num(p.impurity, 4)}</td>
                <td className="gv-num">{num(p.waste, 4)}</td>
                <td className="gv-num">{num(p.per_gram_lab)}</td>
                <td className="gv-num">
                  {num(p.stock_qty, 3)}
                  <div className="gv-muted" style={{ fontSize: '0.82rem' }}>{num(p.stock_weight, 3)} g</div>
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

      {detailsCat && (
        <DetailsDialog
          title={detailsCat.name}
          badge={showDeletedCats ? <DeletedBadge /> : undefined}
          onClose={() => setCatDetailsId(null)}
          actions={catActions(detailsCat)}
        >
          <div style={{ display: 'flex', gap: '0.5rem 1.25rem', flexWrap: 'wrap' }}>
            <span><span className="gv-muted">Category: </span>{detailsCat.name}</span>
            <span><span className="gv-muted">Products: </span>{detailsCat.product_count}</span>
            {showDeletedCats && detailsCat.delete_reason && <span><span className="gv-muted">Delete reason: </span>{detailsCat.delete_reason}</span>}
          </div>
        </DetailsDialog>
      )}
      {detailsProd && (
        <DetailsDialog
          title={`${detailsProd.name}${detailsProd.is_scrap ? ' (scrap)' : ''}`}
          badge={showDeleted ? <DeletedBadge /> : undefined}
          onClose={() => setProdDetailsId(null)}
          actions={prodActions(detailsProd)}
        >
          <div style={{ display: 'flex', gap: '0.5rem 1.25rem', flexWrap: 'wrap' }}>
            <span><span className="gv-muted">Product: </span>{detailsProd.name}{detailsProd.is_scrap ? ' (scrap)' : ''}</span>
            <span><span className="gv-muted">SKU: </span>{detailsProd.sku ?? '—'}</span>
            <span><span className="gv-muted">Category: </span>{detailsProd.category_name ?? '—'}</span>
            <span><span className="gv-muted">Wastage /10g: </span>{num(detailsProd.waste, 4)}</span>
            <span><span className="gv-muted">Purity factor: </span>{num(detailsProd.impurity, 4)}</span>
            <span><span className="gv-muted">Div factor: </span>{num(detailsProd.div_factor, 4)}</span>
            <span><span className="gv-muted">Mul factor: </span>{num(detailsProd.mul_factor, 4)}</span>
            <span><span className="gv-muted">Labour /g: </span>{num(detailsProd.per_gram_lab)}</span>
            <span><span className="gv-muted">Jeweller labour: </span>{num(detailsProd.labour_jeweller)}</span>
            <span><span className="gv-muted">Stock: </span>{num(detailsProd.stock_qty, 3)} qty / {num(detailsProd.stock_weight, 3)} g</span>
            {showDeleted && detailsProd.delete_reason && <span><span className="gv-muted">Delete reason: </span>{detailsProd.delete_reason}</span>}
          </div>
        </DetailsDialog>
      )}

      {restoringCat && (
        <ConfirmAction
          title="Restore this category?"
          impact={`${restoringCat.name} returns to the category list. Products uncategorised at deletion stay uncategorised.`}
          confirmLabel="Restore"
          busyLabel="Restoring…"
          busy={busy}
          onConfirm={() => { const id = restoringCat.id; setRestoringCat(null); void restoreCategory(id); }}
          onCancel={() => setRestoringCat(null)}
        />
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
