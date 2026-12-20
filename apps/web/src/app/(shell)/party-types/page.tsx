'use client';
import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { focusField, formEnterChain, usePageShortcuts } from '@/components/use-page-shortcuts';
import { EmployeeGuide, useExistingShortcuts } from '@/components/employee-shortcuts';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';
import { ListExportButtons } from '@/components/list-export-buttons';
import { RecordTabs, type RecordTabKey } from '@/components/record-tabs';
import { SummaryStrip } from '@/components/summary-strip';
import {
  ActionButton, ConfirmAction, DeletedBadge, DetailsDialog,
  InlineDeleteConfirm, ListEmpty, ListLoading, ShowDeletedToggle, ToneBadge,
} from '@/components/record-actions';
import { useMyRights } from '@/components/permission-matrix';
import { useSuggestedCode } from '@/components/suggested-code';
import { VaultWheel } from '@/components/vault-wheel';

interface PartyType {
  id: string;
  name: string;
  code?: string | null;
  system_key?: string | null;
  is_system: boolean;
  party_count: number;
  deleted_at?: string | null;
  delete_reason?: string | null;
}

interface PartyTypeSummary {
  total: number;
  custom: number;
  deleted: number;
  in_use: number;
}

type TypeFilter = 'all' | 'standard' | 'custom' | 'in_use';

// Party Types — separate page (owner-approved, like Product
// Categories): the seeded standard types plus the company's own
// custom types are managed here only. Own menu link and own
// permission grant (parties.types.*), separate from Parties; the
// party_accounts module cut applies as it does to /parties.
export default function PartyTypesPage() {
  const rights = useMyRights();
  const [rows, setRows] = useState<PartyType[] | null>(null);
  const [deletedRows, setDeletedRows] = useState<PartyType[] | null>(null);
  const [summary, setSummary] = useState<PartyTypeSummary | null>(null);
  const [showDeleted, setShowDeleted] = useState(false);
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all');
  const [tab, setTab] = useState<RecordTabKey>('existing');
  const [name, setName] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteReason, setDeleteReason] = useState('');
  const [detailsId, setDetailsId] = useState<string | null>(null);
  const [restoring, setRestoring] = useState<PartyType | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const nameRef = useRef<HTMLInputElement | null>(null);

  // Action rights for this page only (parties.types.*): a Parties
  // right never opens Party Types actions, and Manage implies every
  // action, mirroring the API. Any parties.types.* right (view, use,
  // manage or an action) opens the page; none at all refuses it.
  const hasTypeRight = (action: string) =>
    !!rights && (rights.includes('*')
      || rights.includes('parties.types.manage')
      || rights.includes(`parties.types.${action}`));
  const canView = rights === null
    ? null
    : rights.includes('*') || rights.some((k) => k.startsWith('parties.types.'));
  const canAdd = hasTypeRight('add');
  const canEdit = hasTypeRight('edit');
  const canDelete = hasTypeRight('delete');
  const canRestore = hasTypeRight('restore');

  // Suggested code (owner rule): pre-filled from the name as typed
  // (initials, unique against the existing types), editable until
  // the user edits the code field themselves.
  const takenCodes = [...(rows ?? []), ...(deletedRows ?? [])]
    .filter((t) => t.id !== editingId)
    .map((t) => t.code ?? '')
    .filter(Boolean);
  const { code, setCode, resetCode, codeTaken } = useSuggestedCode(name, takenCodes, 'initials');

  const load = useCallback(async () => {
    try {
      setRows(await api<PartyType[]>('/party-types'));
    } catch (err: any) { setError(err.message); }
    // Summary figures for the strip; failure leaves the loaded-row
    // figures as fallback, never blocks the list.
    try { setSummary(await api<PartyTypeSummary>('/party-types/summary')); }
    catch { setSummary(null); }
  }, []);

  const loadDeleted = useCallback(async () => {
    try { setDeletedRows(await api<PartyType[]>('/party-types?deleted=1')); }
    catch (err: any) { setError(err.message); }
  }, []);

  useEffect(() => { if (canView) load(); }, [canView, load]);
  useEffect(() => { if (canView && showDeleted) loadDeleted(); }, [canView, showDeleted, loadDeleted]);

  const shown = showDeleted ? deletedRows : rows;
  const typeFiltered = (shown ?? []).filter((t) =>
    typeFilter === 'all' ? true
      : typeFilter === 'standard' ? t.is_system
      : typeFilter === 'custom' ? !t.is_system
      : t.party_count > 0);
  const pager = useRecordPager(typeFiltered, (t) =>
    `${t.name} ${t.code ?? ''} ${t.is_system ? 'Standard' : 'Custom'} ${t.party_count} ${t.delete_reason ?? ''}`);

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
        await api(`/party-types/${editingId}`, { method: 'PATCH', body });
        setNotice('Party type updated.');
        resetForm(); setTab('existing');
      } else {
        const created = await api<any>('/party-types', { method: 'POST', body });
        const assigned = created?.code ?? code.trim().toUpperCase();
        setNotice(`Party type "${name.trim()}" added${assigned ? ` (${assigned})` : ''}.`);
        resetForm();
      }
      load();
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  function edit(t: PartyType) {
    setDetailsId(null);
    setEditingId(t.id);
    setName(t.name);
    setCode(t.code ?? '');
    setTab('create');
    setTimeout(() => focusField(nameRef), 80);
  }

  function cancelEdit() { resetForm(); setTab('existing'); }

  function askDelete(t: PartyType) {
    setDetailsId(null);
    // Delete guards: a standard type cannot be deleted, and a type
    // with parties cannot be deleted until its parties are moved to
    // another type. The API blocks both again server-side.
    if (t.is_system) {
      setError(`Cannot delete ${t.name}: it is a standard party type.`);
      setNotice('');
      return;
    }
    if (t.party_count > 0) {
      setError(`Cannot delete ${t.name}: ${t.party_count} ${t.party_count === 1 ? 'party is' : 'parties are'} of this type. Move them to another type first.`);
      setNotice('');
      return;
    }
    setError('');
    setDeletingId(t.id);
    setDeleteReason('');
  }

  async function doDelete(id: string) {
    if (deleteReason.trim().length < 3) { setError('A delete reason of at least 3 characters is required.'); return; }
    setBusy(true); setError('');
    try {
      await api(`/party-types/${id}`, { method: 'DELETE', body: JSON.stringify({ reason: deleteReason.trim() }) });
      setDeletingId(null); setDeleteReason(''); setDetailsId(null);
      setNotice('Party type deleted.');
      load();
      if (deletedRows !== null) loadDeleted();
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  async function restore(id: string) {
    setBusy(true); setError(''); setNotice('');
    try {
      await api(`/party-types/${id}/restore`, { method: 'POST', body: '{}' });
      setDetailsId(null);
      setNotice('Party type restored.');
      setDeletedRows((prev) => (prev ?? []).filter((t) => t.id !== id));
      load();
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  // Shortcut keys (owner scheme): F2 Existing -> Create + first field,
  // F2 on the form saves (through the save confirmation pop-up), F8
  // Search, Enter next field, Esc close/clear.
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
        : () => { pager.setQuery(''); setTypeFilter('all'); },
  });
  useExistingShortcuts({
    active: tab === 'existing' && canView === true && !deletingId && !detailsId && !restoring,
    onNew: () => { setTab('create'); setTimeout(() => focusField(nameRef), 80); },
  });

  function typeActions(t: PartyType) {
    return (
      <>
        {!showDeleted && (
          <>
            {canEdit && (
              <ActionButton action="edit" pageKey="parties.types" onClick={() => edit(t)}>
                Edit
              </ActionButton>
            )}
            {/* Standard types show no Delete — they are seeded and
                cannot be removed; the Standard badge says why. */}
            {canDelete && !t.is_system && (
              <ActionButton action="delete" pageKey="parties.types" onClick={() => askDelete(t)}>
                Delete
              </ActionButton>
            )}
          </>
        )}
        {showDeleted && canRestore && (
          <ActionButton action="restore" pageKey="parties.types" disabled={busy} onClick={() => setRestoring(t)}>
            Restore
          </ActionButton>
        )}
      </>
    );
  }

  const details = detailsId ? (shown ?? []).find((t) => t.id === detailsId) ?? null : null;
  const liveRows = rows ?? [];
  const summaryItems = [
    {
      label: 'Party Types',
      value: summary?.total ?? liveRows.length,
      onClick: () => { setShowDeleted(false); setTypeFilter('all'); pager.setQuery(''); },
      active: !showDeleted && typeFilter === 'all' && pager.query === '',
    },
    {
      label: 'Standard',
      value: summary ? Math.max(summary.total - summary.custom, 0) : liveRows.filter((t) => t.is_system).length,
      tone: 'approve',
      onClick: () => { setShowDeleted(false); setTypeFilter('standard'); },
      active: !showDeleted && typeFilter === 'standard',
    },
    {
      label: 'Custom',
      value: summary?.custom ?? liveRows.filter((t) => !t.is_system).length,
      tone: 'dispatch',
      onClick: () => { setShowDeleted(false); setTypeFilter('custom'); },
      active: !showDeleted && typeFilter === 'custom',
    },
    {
      label: 'In use',
      value: summary?.in_use ?? liveRows.filter((t) => t.party_count > 0).length,
      tone: 'activate',
      onClick: () => { setShowDeleted(false); setTypeFilter('in_use'); },
      active: !showDeleted && typeFilter === 'in_use',
    },
    {
      label: 'Deleted',
      value: summary?.deleted ?? deletedRows?.length ?? 0,
      tone: 'delete',
      onClick: () => { setShowDeleted(true); setTypeFilter('all'); },
      active: showDeleted,
    },
  ];
  const filterLabel = typeFilter === 'standard' ? 'Standard types'
    : typeFilter === 'custom' ? 'Custom types'
    : typeFilter === 'in_use' ? 'In use' : '';

  // Ungranted (typed URL): the page refuses to render at all — the
  // layout guard stops it first, this is the page's own check.
  if (canView === false) {
    return <p className="gv-error">Access not granted</p>;
  }
  if (canView === null) {
    return <ListLoading />;
  }

  return (
    <div>
      {error && <p className="gv-error">{error}</p>}
      {notice && <p data-gv-success style={{ color: 'var(--gv-accent)' }}>{notice}</p>}

      <RecordTabs
        createLabel={editingId ? 'Edit Party Type' : 'Create New Party Type'}
        existingLabel={`Existing Party Types (${summary?.total ?? rows?.length ?? 0})`}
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
              {(editingId ? canEdit : canAdd) && (
                <button className="gv-btn" type="submit" disabled={busy} style={{ width: 'auto' }}>
                  {busy ? <><VaultWheel size="sm" /> Saving…</> : editingId ? 'Save changes' : 'Add party type'}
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
          <h4 className="gv-visually-hidden">{showDeleted ? 'Deleted party types' : 'Existing party types'}</h4>
          <span style={{ flex: 1 }} />
          <ShowDeletedToggle
            showDeleted={showDeleted}
            noun="party types"
            onToggle={() => {
              setShowDeleted((value) => !value);
              setTypeFilter('all');
              setDeletingId(null);
              setDeleteReason('');
              setDetailsId(null);
            }}
          />
        </div>
        <SummaryStrip items={summaryItems} loading={rows === null} />
        {shown === null && <ListLoading />}
        {shown !== null && typeFiltered.length === 0 && (
          <ListEmpty>{showDeleted ? 'No deleted party types.' : 'No party types found.'}</ListEmpty>
        )}
        {shown !== null && typeFiltered.length > 0 && (
          <>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
              <div style={{ flex: '1 1 20rem', minWidth: 0 }}>
                <RecordPagerBar pager={pager} noun="party types" />
              </div>
              <ListExportButtons
                title={showDeleted ? 'Deleted party types' : 'Existing party types'}
                pageKey="parties.types"
                rows={pager.filteredRows}
                criteria={[pager.query.trim() ? `Search: "${pager.query.trim()}"` : '', filterLabel, showDeleted ? 'Deleted records' : ''].filter(Boolean).join(' · ') || undefined}
                columns={[
                  { header: 'Code', value: (t) => t.code ?? '', width: 14 },
                  { header: 'Party Type', value: (t) => `${t.name}${showDeleted ? ' (deleted)' : ''}`, width: 32 },
                  { header: 'Type', value: (t) => (t.is_system ? 'Standard' : 'Custom'), width: 16 },
                  { header: 'Parties', value: (t) => t.party_count, kind: 'count', total: true },
                ]}
              />
            </div>
            {/* 5 columns only: action buttons in a single row when
                they fit, 2-per-row when narrow (owner, 16 Dec 2026). */}
            {/* Standard 2-per-row actions (owner): single-row is
                approved for Categories + Products only. */}
            <div className="gv-table-wrap gv-actions-single-row">
              <table className="gv-table" style={{ width: '100%' }}>
                <thead><tr><th>Code</th><th>Party Type</th><th>Type</th><th className="gv-num">Parties</th><th>Action</th></tr></thead>
                <tbody>
                  {pager.pageRows.map((t) => (
                    <Fragment key={t.id}>
                      <tr>
                        <td>{t.code ?? '—'}</td>
                        <td>
                          <strong>{t.name}</strong>
                          {showDeleted && <div><DeletedBadge /></div>}
                        </td>
                        <td>
                          <ToneBadge tone={t.is_system ? 'ok' : 'muted'}>
                            {t.is_system ? 'Standard' : 'Custom'}
                          </ToneBadge>
                        </td>
                        <td className="gv-num">{t.party_count}</td>
                        <td style={{ whiteSpace: 'nowrap' }}>
                          {deletingId === t.id ? (
                            <InlineDeleteConfirm
                              impact={`Deleting ${t.name} removes it from the party type list and party pickers. It can be restored from Show deleted.`}
                              reason={deleteReason}
                              onReasonChange={setDeleteReason}
                              onConfirm={() => void doDelete(t.id)}
                              onCancel={() => { setDeletingId(null); setDeleteReason(''); }}
                              busy={busy}
                              reasonLabel={`Reason for deleting ${t.name}`}
                            />
                          ) : (
                            <>
                              <ActionButton action="details" onClick={() => setDetailsId(t.id)}>
                                Details
                              </ActionButton>
                              {typeActions(t)}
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
          badge={showDeleted
            ? <DeletedBadge />
            : <ToneBadge tone={details.is_system ? 'ok' : 'muted'}>{details.is_system ? 'Standard' : 'Custom'}</ToneBadge>}
          onClose={() => setDetailsId(null)}
          actions={typeActions(details)}
        >
          <div style={{ display: 'flex', gap: '0.5rem 1.25rem', flexWrap: 'wrap' }}>
            <span><span className="gv-muted">Party Type: </span>{details.name}</span>
            <span><span className="gv-muted">Code: </span>{details.code ?? '—'}</span>
            <span><span className="gv-muted">Type: </span>{details.is_system ? 'Standard' : 'Custom'}</span>
            <span><span className="gv-muted">Parties: </span>{details.party_count}</span>
            {showDeleted && details.delete_reason && (
              <span><span className="gv-muted">Delete reason: </span>{details.delete_reason}</span>
            )}
          </div>
        </DetailsDialog>
      )}

      {restoring && (
        <ConfirmAction
          title="Restore this party type?"
          impact={`${restoring.name} returns to the party type list and party pickers.`}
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
