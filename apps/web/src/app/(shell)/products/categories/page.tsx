'use client';
import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { focusField, formEnterChain, usePageShortcuts } from '@/components/use-page-shortcuts';
import { EmployeeGuide, useExistingShortcuts } from '@/components/employee-shortcuts';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';
import { ListExportButtons } from '@/components/list-export-buttons';
import { useCompanyPages, sectionVisible } from '@/components/use-company-pages';
import { RecordTabs, type RecordTabKey } from '@/components/record-tabs';
import { SummaryStrip } from '@/components/summary-strip';
import {
  ActionButton, ConfirmAction, DeletedBadge, DetailsDialog,
  InlineDeleteConfirm, ListEmpty, ListLoading, ShowDeletedToggle,
} from '@/components/record-actions';
import { VaultWheel } from '@/components/vault-wheel';

interface Category {
  id: string;
  name: string;
  code?: string | null;
  product_count: number;
  delete_reason?: string | null;
}

// Standard category set (mirrors API STANDARD_CATEGORIES): the Add
// button shows an already-added state once every standard category
// exists, so a second click can never duplicate them (owner
// amendment, 15 Dec 2026). Categories are company-wide, so the state
// is the same for every branch.
const STANDARD_CATEGORIES = [
  'Ring', 'Necklace', 'Bangle', 'Bracelet', 'Earrings', 'Set', 'Chain', 'Pendant', 'Anklet', 'Nose Pin', 'Other',
];

// Category codes (owner, 16 Dec 2026): 2 letters + 1 digit. The
// standard families keep fixed prefixes (Ring RG1, Necklace NK1, …)
// and a variant takes the next free digit in its family (Bacha Ring
// RG2, Ladies Ring RG3). A name outside the standard families takes
// its first two letters (Payal PA1) or the initials of its first two
// words (Silver Payal SP1), then the next free digit.
const STANDARD_CATEGORY_CODES: Record<string, string> = {
  RING: 'RG', NECKLACE: 'NK', BANGLE: 'BG', BRACELET: 'BR',
  EARRING: 'ER', EARRINGS: 'ER', SET: 'ST', CHAIN: 'CH',
  PENDANT: 'PD', ANKLET: 'AN', OTHER: 'OT',
};

function categoryCodePrefix(name: string): string {
  const words = name.toUpperCase().split(/[^A-Z]+/).filter(Boolean);
  if (words.length === 0) return '';
  if (words.join(' ').includes('NOSE PIN')) return 'NP';
  // Family word anywhere in the name wins, so variants stay with
  // their family: "Bacha Ring" -> RG, "Bridal Set" -> ST.
  for (const w of words) {
    const family = STANDARD_CATEGORY_CODES[w] ?? STANDARD_CATEGORY_CODES[w.replace(/S$/, '')];
    if (family) return family;
  }
  if (words.length === 1) return words[0].slice(0, 2).padEnd(2, 'X');
  return (words[0][0] + words[1][0]);
}

/** Suggested 2-letters+digit code for a name, unique against taken. */
function suggestCategoryCode(name: string, taken: Iterable<string>): string {
  const prefix = categoryCodePrefix(name);
  if (!prefix) return '';
  const takenSet = new Set(Array.from(taken, (c) => c.trim().toUpperCase()));
  for (let n = 1; ; n += 1) {
    const candidate = `${prefix}${n}`;
    if (!takenSet.has(candidate)) return candidate;
  }
}

// Product Categories — separate page (owner, 15 Dec 2026): categories
// are managed here only; the Products page keeps just the filter /
// picker list. Own menu link and own permission grant
// (products.categories.*), separate from Products.
export default function ProductCategoriesPage() {
  const pages = useCompanyPages();
  const [rows, setRows] = useState<Category[] | null>(null);
  const [deletedRows, setDeletedRows] = useState<Category[] | null>(null);
  const [showDeleted, setShowDeleted] = useState(false);
  const [tab, setTab] = useState<RecordTabKey>('existing');
  const [name, setName] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteReason, setDeleteReason] = useState('');
  const [detailsId, setDetailsId] = useState<string | null>(null);
  const [restoring, setRestoring] = useState<Category | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const nameRef = useRef<HTMLInputElement | null>(null);

  // Suggested code (owner rule): 2 letters + digit, pre-filled from
  // the name as typed against the existing categories, editable
  // until the user edits the code field themselves.
  const [code, setCodeState] = useState('');
  const codeTouchedRef = useRef(false);
  // Display code for a row without a stored code: the suggestion it
  // would get today, assigned in list order so rows never collide.
  // These count as taken, so a new suggestion never duplicates one.
  const displayCodes = new Map<string, string>();
  {
    const used = new Set([...(rows ?? []), ...(deletedRows ?? [])]
      .filter((c) => c.code).map((c) => (c.code as string).trim().toUpperCase()));
    for (const c of [...(rows ?? []), ...(deletedRows ?? [])]) {
      if (c.code) { displayCodes.set(c.id, c.code); continue; }
      const suggested = suggestCategoryCode(c.name, used);
      displayCodes.set(c.id, suggested);
      if (suggested) used.add(suggested);
    }
  }
  const displayCode = (c: Category) => displayCodes.get(c.id) ?? c.code ?? '';
  const takenCodes = [...(rows ?? []), ...(deletedRows ?? [])]
    .filter((c) => c.id !== editingId)
    .map((c) => displayCode(c))
    .filter(Boolean);
  const takenKey = takenCodes.join('\u0000');
  useEffect(() => {
    if (codeTouchedRef.current) return;
    setCodeState(suggestCategoryCode(name, takenKey ? takenKey.split('\u0000') : []));
    // takenKey is the serialised taken list.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name, takenKey]);
  // Server suggestion is authoritative (it sees every category,
  // including deleted); the local suggestion above is the instant
  // fallback while typing / if the endpoint is unavailable.
  useEffect(() => {
    if (codeTouchedRef.current || !name.trim()) return;
    const asked = name;
    const t = setTimeout(async () => {
      try {
        const r = await api<any>(`/product-categories/suggested-code?name=${encodeURIComponent(asked.trim())}`);
        const suggested = typeof r === 'string' ? r : (r?.code ?? r?.suggested_code ?? r?.suggestedCode);
        if (suggested && !codeTouchedRef.current && nameRef.current?.value === asked) setCodeState(String(suggested).toUpperCase());
      } catch { /* local fallback already shown */ }
    }, 350);
    return () => clearTimeout(t);
  }, [name]);
  const setCode = (value: string) => { codeTouchedRef.current = true; setCodeState(value); };
  const resetCode = () => { codeTouchedRef.current = false; setCodeState(''); };
  const codeTaken = code.trim() !== ''
    && takenCodes.some((c) => c.trim().toUpperCase() === code.trim().toUpperCase());

  const load = useCallback(async () => {
    try {
      setRows(await api<Category[]>('/product-categories'));
    } catch (err: any) { setError(err.message); }
  }, []);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!showDeleted) return;
    (async () => {
      try { setDeletedRows(await api<Category[]>('/product-categories?deleted=1')); }
      catch (err: any) { setError(err.message); }
    })();
  }, [showDeleted]);

  const shown = showDeleted ? deletedRows : rows;
  const pager = useRecordPager(shown ?? [], (c) =>
    `${c.name} ${displayCode(c)} ${c.product_count} ${c.delete_reason ?? ''}`);

  function resetForm() {
    setName(''); setEditingId(null); resetCode();
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) { setError('Name is required.'); return; }
    if (codeTaken) { setError(`Code ${code.trim().toUpperCase()} is already in use.`); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      const body = JSON.stringify({ name: name.trim(), code: code.trim().toUpperCase() || undefined });
      if (editingId) {
        await api(`/product-categories/${editingId}`, { method: 'PATCH', body });
        setNotice('Category updated.');
        resetForm(); setTab('existing');
      } else {
        const created = await api<any>('/product-categories', { method: 'POST', body });
        const assigned = created?.code ?? code.trim().toUpperCase();
        setNotice(`Category "${name.trim()}" added${assigned ? ` (${assigned})` : ''}.`);
        resetForm();
      }
      load();
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  const standardPresent = STANDARD_CATEGORIES.filter((n) =>
    (rows ?? []).some((c) => c.name.trim().toLowerCase() === n.toLowerCase()
      || (c.code ?? '').trim().toUpperCase() === `${categoryCodePrefix(n)}1`
      || (c.code ?? '').trim().toUpperCase() === n.toUpperCase().replace(/[^A-Z0-9]+/g, '')));
  const standardMissing = STANDARD_CATEGORIES.length - standardPresent.length;
  const allStandardAdded = rows !== null && standardMissing === 0;

  async function seedStandard() {
    if (seeding || allStandardAdded) return; // double-click: no duplicates
    setSeeding(true); setBusy(true); setError(''); setNotice('');
    try {
      const r = await api<{ added: number; created?: number; restored?: number; alreadyExisted?: number }>(
        '/product-categories/seed-standard', { method: 'POST', body: '{}' });
      const created = r.created ?? r.added;
      const restored = r.restored ?? 0;
      const existed = r.alreadyExisted ?? 0;
      setNotice(
        created + restored > 0
          ? `${created} standard categories created${restored ? `, ${restored} restored` : ''}${existed ? `; ${existed} already existed` : ''}.`
          : `All ${existed || STANDARD_CATEGORIES.length} standard categories already existed — nothing added.`,
      );
      await load();
    } catch (err: any) { setError(err.message); } finally { setBusy(false); setSeeding(false); }
  }

  function edit(c: Category) {
    setDetailsId(null);
    setEditingId(c.id);
    setName(c.name);
    setCode(displayCode(c));
    setTab('create');
    setTimeout(() => focusField(nameRef), 80);
  }

  function cancelEdit() { resetForm(); setTab('existing'); }

  function askDelete(c: Category) {
    // Delete guard: a category with products cannot be deleted until
    // its products are moved to another category.
    if (c.product_count > 0) {
      setError(`Cannot delete ${c.name}: ${c.product_count} product(s) are in this category. Move them to another category first.`);
      setNotice('');
      return;
    }
    setError('');
    setDeletingId(c.id);
    setDeleteReason('');
  }

  async function doDelete(id: string) {
    if (deleteReason.trim().length < 3) { setError('A delete reason of at least 3 characters is required.'); return; }
    setBusy(true); setError('');
    try {
      await api(`/product-categories/${id}`, { method: 'DELETE', body: JSON.stringify({ reason: deleteReason.trim() }) });
      setDeletingId(null); setDeleteReason(''); setDetailsId(null);
      setNotice('Category deleted.');
      load();
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  async function restore(id: string) {
    setBusy(true); setError(''); setNotice('');
    try {
      await api(`/product-categories/${id}/restore`, { method: 'POST', body: '{}' });
      setDetailsId(null);
      setNotice('Category restored.');
      setDeletedRows((prev) => (prev ?? []).filter((c) => c.id !== id));
      load();
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  // Shortcut keys (owner scheme): F2 Existing -> Create + first field,
  // F2 on the form saves, F8 Search, Enter next field, Esc close/clear.
  usePageShortcuts({
    onSave: deletingId || tab !== 'create' ? undefined : () => { void save({ preventDefault: () => {} } as React.FormEvent); },
    saveEnabled: !busy,
    onF8: () => {
      if (tab === 'create') { focusField(nameRef); return; }
      const els = document.querySelectorAll<HTMLInputElement>('[data-hotkey="search"]');
      const el = els[els.length - 1];
      el?.focus(); el?.select();
    },
    onEsc: deletingId
      ? () => { setDeletingId(null); setDeleteReason(''); }
      : editingId
        ? cancelEdit
        : () => pager.setQuery(''),
  });
  useExistingShortcuts({
    active: tab === 'existing' && sectionVisible(pages, 'products.categories')
      && !deletingId && !detailsId && !restoring,
    onNew: () => { setTab('create'); setTimeout(() => focusField(nameRef), 80); },
  });

  function catActions(c: Category) {
    return (
      <>
        {!showDeleted && (
          <>
            <ActionButton action="edit" pageKey="products.categories" onClick={() => edit(c)}>
              Edit
            </ActionButton>
            <ActionButton action="delete" pageKey="products.categories" onClick={() => askDelete(c)}>
              Delete
            </ActionButton>
          </>
        )}
        {showDeleted && (
          <ActionButton action="restore" pageKey="products.categories" disabled={busy} onClick={() => setRestoring(c)}>
            Restore
          </ActionButton>
        )}
      </>
    );
  }

  const details = detailsId ? (shown ?? []).find((c) => c.id === detailsId) ?? null : null;
  const summaryItems = [
    {
      label: 'Categories',
      value: rows?.length ?? 0,
      onClick: () => { setShowDeleted(false); pager.setQuery(''); },
      active: !showDeleted && pager.query === '',
    },
    { label: 'With products', value: (rows ?? []).filter((c) => c.product_count > 0).length, tone: 'approve' },
    { label: 'Empty', value: (rows ?? []).filter((c) => c.product_count === 0).length, tone: 'dismiss' },
    { label: 'Categorised products', value: (rows ?? []).reduce((s, c) => s + c.product_count, 0), tone: 'dispatch' },
    ...(showDeleted && deletedRows && deletedRows.length > 0
      ? [{ label: 'Deleted', value: deletedRows.length, tone: 'delete' }]
      : []),
  ];

  if (pages.ready && !sectionVisible(pages, 'products.categories')) {
    return <p className="gv-error">Access not granted</p>;
  }

  return (
    <div>
      {error && <p className="gv-error">{error}</p>}
      {notice && <p data-gv-success style={{ color: 'var(--gv-accent)' }}>{notice}</p>}

      <RecordTabs
        createLabel={editingId ? 'Edit Category' : 'Create New Category'}
        existingLabel={`Existing Categories (${rows?.length ?? 0})`}
        active={tab}
        onChange={setTab}
      />
      <EmployeeGuide mode={tab === 'create' ? 'create' : 'existing'} />

      {tab === 'create' && (
        <div className="gv-card" style={{ padding: '1rem', marginBottom: '1.25rem' }}>
          <form noValidate onSubmit={save} onKeyDown={formEnterChain} data-enter-chain>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(13rem, 100%), 1fr))', gap: '0 1rem' }}>
              <div className="gv-field">
                <label>Name</label>
                <input ref={nameRef} required value={name} onChange={(e) => setName(e.target.value)} />
              </div>
              <div className="gv-field">
                <label>Code</label>
                <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} />
                {codeTaken && <span className="gv-error">Code already in use</span>}
              </div>
            </div>
            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
              <button className="gv-btn" type="submit" disabled={busy} style={{ width: 'auto' }}>
                {busy ? <><VaultWheel size="sm" /> Saving…</> : editingId ? 'Save changes' : 'Add category'}
              </button>
              {!editingId && (
                <button
                  type="button"
                  className="gv-btn-secondary"
                  disabled={busy || seeding || allStandardAdded}
                  onClick={seedStandard}
                >
                  {seeding
                    ? <><VaultWheel size="sm" /> Adding standard categories…</>
                    : allStandardAdded
                      ? 'Standard categories already added'
                      : standardPresent.length > 0
                        ? `Add standard categories (${standardMissing} missing)`
                        : 'Add standard categories'}
                </button>
              )}
              {editingId && (
                <button type="button" className="gv-btn-secondary" onClick={cancelEdit}>Cancel edit</button>
              )}
            </div>
          </form>
        </div>
      )}

      {tab === 'existing' && (<>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: '0.75rem', flexWrap: 'wrap' }}>
          <h4 className="gv-visually-hidden">{showDeleted ? 'Deleted categories' : 'Existing categories'}</h4>
          <span style={{ flex: 1 }} />
          <ShowDeletedToggle
            showDeleted={showDeleted}
            noun="categories"
            onToggle={() => {
              setShowDeleted((value) => !value);
              setDeletingId(null);
              setDeleteReason('');
              setDetailsId(null);
            }}
          />
        </div>
        <SummaryStrip items={summaryItems} loading={rows === null} />
        {shown === null && <ListLoading />}
        {shown !== null && shown.length === 0 && (
          <ListEmpty>{showDeleted ? 'No deleted categories.' : 'No categories yet.'}</ListEmpty>
        )}
        {shown !== null && shown.length > 0 && (
          <>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
              <div style={{ flex: '1 1 20rem', minWidth: 0 }}>
                <RecordPagerBar pager={pager} noun="categories" />
              </div>
              <ListExportButtons
                title={showDeleted ? 'Deleted categories' : 'Existing categories'}
                pageKey="products.categories"
                rows={pager.filteredRows}
                criteria={[pager.query.trim() ? `Search: "${pager.query.trim()}"` : '', showDeleted ? 'Deleted records' : ''].filter(Boolean).join(' · ') || undefined}
                columns={[
                  { header: 'Code', value: (c) => displayCode(c), width: 14 },
                  { header: 'Category', value: (c) => `${c.name}${showDeleted ? ' (deleted)' : ''}`, width: 32 },
                  { header: 'Products', value: (c) => c.product_count, kind: 'count', total: true },
                ]}
              />
            </div>
            {/* 4 columns only: action buttons in a single row when
                they fit, 2-per-row when narrow (owner, 16 Dec 2026). */}
            <div className="gv-table-wrap gv-actions-single-row">
              <table className="gv-table" style={{ width: '100%' }}>
                <thead><tr><th>Code</th><th>Category</th><th className="gv-num">Products</th><th>Action</th></tr></thead>
                <tbody>
                  {pager.pageRows.map((c) => (
                    <Fragment key={c.id}>
                      <tr>
                        <td>{displayCode(c)}</td>
                        <td>
                          <strong>{c.name}</strong>
                          {showDeleted && <div><DeletedBadge /></div>}
                        </td>
                        <td className="gv-num">{c.product_count}</td>
                        <td style={{ whiteSpace: 'nowrap' }}>
                          {deletingId === c.id ? (
                            <InlineDeleteConfirm
                              impact={`Deleting ${c.name} removes it from the category list and product pickers. It can be restored from Show deleted.`}
                              reason={deleteReason}
                              onReasonChange={setDeleteReason}
                              onConfirm={() => void doDelete(c.id)}
                              onCancel={() => { setDeletingId(null); setDeleteReason(''); }}
                              busy={busy}
                              reasonLabel={`Reason for deleting ${c.name}`}
                            />
                          ) : (
                            <>
                              <ActionButton action="details" onClick={() => setDetailsId(c.id)}>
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

      {details && (
        <DetailsDialog
          title={details.name}
          badge={showDeleted ? <DeletedBadge /> : undefined}
          onClose={() => setDetailsId(null)}
          actions={catActions(details)}
        >
          <div style={{ display: 'flex', gap: '0.5rem 1.25rem', flexWrap: 'wrap' }}>
            <span><span className="gv-muted">Category: </span>{details.name}</span>
            <span><span className="gv-muted">Code: </span>{displayCode(details)}</span>
            <span><span className="gv-muted">Products: </span>{details.product_count}</span>
            {showDeleted && details.delete_reason && (
              <span><span className="gv-muted">Delete reason: </span>{details.delete_reason}</span>
            )}
          </div>
        </DetailsDialog>
      )}

      {restoring && (
        <ConfirmAction
          title="Restore this category?"
          impact={`${restoring.name} returns to the category list and product pickers.`}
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
