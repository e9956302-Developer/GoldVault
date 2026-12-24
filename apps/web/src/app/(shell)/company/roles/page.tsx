'use client';
import { ShortcutGuide } from '../page-shortcuts';
import { Fragment, useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';
import { RecordTabs, type RecordTabKey } from '@/components/record-tabs';
import { SummaryStrip } from '@/components/summary-strip';
import { PermissionMatrix, effectiveMatrixKeys, type MatrixModule } from '@/components/permission-matrix';
import { grantedModuleTotal, modulesCoveredCount } from '@/lib/permission-counts';
import {
  ActionButton, ActionStack, ConfirmAction, DeletedBadge, DetailsDialog,
  InlineDeleteConfirm, ListEmpty, ListLoading, ShowDeletedToggle, ToneBadge,
} from '@/components/record-actions';
import { VaultWheel } from '@/components/vault-wheel';
import { ListExportButtons } from '@/components/list-export-buttons';

interface Role { id: string; name: string; rights: string[]; employee_count: number; deleted_at?: string | null; delete_reason?: string | null }
type ModuleRow = MatrixModule;

const inputStyle: React.CSSProperties = { padding: '0.4rem', border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)' };
const SUFFIXES = ['use', 'manage'] as const;

// Roles & Permissions (Company Admin): the rights editor only ever offers
// modules inside the company's active package (GET /modules,
// granted_to_company) — the API enforces the same cut server-side and names
// any offending key. '*' belongs to the Owner role only.
export default function CompanyRolesPage() {
  const [roles, setRoles] = useState<Role[] | null>(null);
  const [deletedRoles, setDeletedRoles] = useState<Role[] | null>(null);
  const [showDeleted, setShowDeleted] = useState(false);
  const [modules, setModules] = useState<ModuleRow[]>([]);
  const [newName, setNewName] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [pendingRename, setPendingRename] = useState<{ id: string; from: string; to: string } | null>(null);
  const [renameText, setRenameText] = useState('');
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmRestore, setConfirmRestore] = useState<Role | null>(null);
  const [deleteReason, setDeleteReason] = useState('');
  const [rightsRole, setRightsRole] = useState<Role | null>(null);
  const [rights, setRights] = useState<string[]>([]);
  const [customRight, setCustomRight] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<RecordTabKey>('existing');
  const [detailsId, setDetailsId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [r, m] = await Promise.all([api<Role[]>('/company/roles'), api<ModuleRow[]>('/modules')]);
      setRoles(r);
      setModules(m);
    } catch (err: any) { setError(err.message); }
  }, []);

  useEffect(() => { load(); }, [load]);

  const loadDeleted = useCallback(async () => {
    try { setDeletedRoles(await api<Role[]>('/company/roles?deleted=1')); }
    catch (err: any) { setError(err.message); }
  }, []);

  useEffect(() => { if (showDeleted) loadDeleted(); }, [showDeleted, loadDeleted]);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(''); setNotice('');
    try {
      await api('/company/roles', { method: 'POST', body: JSON.stringify({ name: newName }) });
      setNewName(''); setNotice('Role created. Open Existing Roles and choose Permissions to set its permissions.');
      load();
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  async function rename(id: string) {
    setBusy(true); setError('');
    try {
      await api(`/company/roles/${id}`, { method: 'PATCH', body: JSON.stringify({ name: renameText }) });
      setRenamingId(null); setNotice('Role renamed.');
      load();
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  async function doDelete(id: string) {
    if (!deleteReason.trim()) { setError('Enter a reason for deleting this role.'); return; }
    setBusy(true); setError('');
    try {
      await api(`/company/roles/${id}`, { method: 'DELETE', body: JSON.stringify({ reason: deleteReason.trim() }) });
      setDeletingId(null); setDeleteReason(''); setDetailsId(null); setNotice('Role deleted.');
      if (rightsRole?.id === id) setRightsRole(null);
      load();
      if (showDeleted) loadDeleted();
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  async function restore(id: string) {
    setBusy(true); setError(''); setNotice('');
    try {
      await api(`/company/roles/${id}/restore`, { method: 'POST', body: '{}' });
      setDetailsId(null);
      setNotice('Role restored.');
      load();
      loadDeleted();
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  async function openRights(role: Role) {
    setDetailsId(null);
    setRightsRole(role); setError(''); setNotice(''); setTab('create');
    try { setRights(await api<string[]>(`/company/roles/${role.id}/rights`)); }
    catch (err: any) { setError(err.message); }
  }

  async function saveRights() {
    if (!rightsRole) return;
    setBusy(true); setError(''); setNotice('');
    try {
      await api(`/company/roles/${rightsRole.id}/rights`, { method: 'PUT', body: JSON.stringify({ rights }) });
      setNotice(`Permissions saved for ${rightsRole.name}.`);
      setRightsRole(null); setTab('existing');
      load();
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  // D3: Manage implies Use — checking Manage also checks Use;
  // unchecking Use also unchecks Manage.
  const toggleRight = (key: string) =>
    setRights((rs) => {
      if (rs.includes(key)) {
        const drop = key.endsWith('.use') ? [key, key.replace(/\.use$/, '.manage')] : [key];
        return rs.filter((x) => !drop.includes(x));
      }
      const add = key.endsWith('.manage') ? [key, key.replace(/\.manage$/, '.use')] : [key];
      return [...rs, ...add.filter((x) => !rs.includes(x))];
    });

  // Dashboard is a matrix page in every package (15 Dec 2026), so its
  // right never also lists under "Other permissions".
  const moduleKeys = new Set([...modules.filter((m) => m.granted_to_company).map((m) => m.module_key), 'dashboard']);
  const otherRights = rights.filter((r) => r !== '*' && !moduleKeys.has(r.split('.')[0]));

  const shownRoles = showDeleted ? deletedRoles : roles;
  const pager = useRecordPager(shownRoles ?? [], (r) => [
    r.name, String(r.employee_count), r.rights.join(' '),
    r.rights.length === 0 ? 'no-rights' : 'has-rights', r.delete_reason ?? '',
  ].join(' '));
  // Numerator and denominator from the SAME granted-module list
  // (16 Dec 2026 "25 of 24" bug: parties.types.* counted as a phantom
  // "parties" module). All-access reads equal numbers.
  const modulesCovered = (r: Role) => modulesCoveredCount(r.rights, modules);
  const moduleTotal = grantedModuleTotal(modules);
  // Grid permissions allowed (same definition as the matrix bands)
  // vs stored rights on the role — legacy/non-grid keys make the
  // stored count larger (Manager 298 stored, fewer on the grid), so
  // the two numbers are labelled separately, never conflated.
  const gridAllowed = (r: Role) => effectiveMatrixKeys(modules, r.rights).size;
  const rightsLabel = (r: Role) => r.rights.includes('*')
    ? `All rights (*) — ${gridAllowed(r)} management permissions`
    : r.rights.length === 0 ? 'No rights'
    : `${gridAllowed(r)} permissions allowed · ${r.rights.length} stored right${r.rights.length === 1 ? '' : 's'}`;
  const groupedRights = (r: Role): [string, string[]][] => {
    const byModule = new Map<string, string[]>();
    for (const key of r.rights) {
      const mod = key.split('.')[0];
      const label = modules.find((m) => m.module_key === mod)?.display_name ?? mod;
      byModule.set(label, [...(byModule.get(label) ?? []), key]);
    }
    return [...byModule.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  };

  // The record's action set (Details excluded), rendered identically
  // in the table row and in the Details pop-up footer. Rename and
  // Permissions close the pop-up into their inline form / editor tab.
  function roleActions(r: Role) {
    return (
      <>
        {!showDeleted && (
          <>
            <ActionButton action="rename" onClick={() => { setDetailsId(null); setRenamingId(r.id); setRenameText(r.name); }}>
              Rename
            </ActionButton>
            <ActionButton action="permissions" onClick={() => void openRights(r)}>
              Permissions
            </ActionButton>
            <ActionButton action="delete" onClick={() => { setDeletingId(r.id); setDeleteReason(''); }}>
              Delete
            </ActionButton>
          </>
        )}
        {showDeleted && (
          <ActionButton action="restore" disabled={busy} onClick={() => setConfirmRestore(r)}>
            Restore
          </ActionButton>
        )}
      </>
    );
  }

  const detailsRole = detailsId ? (shownRoles ?? []).find((r) => r.id === detailsId) ?? null : null;
  const exportCriteria = [
    showDeleted ? 'Deleted roles' : '',
    pager.query.trim() === 'no-rights' ? 'No rights' : pager.query.trim() ? `Search: "${pager.query.trim()}"` : '',
  ].filter(Boolean).join(' \u00b7 ') || undefined;

  return (
    <div>
      {error && <p className="gv-error">{error}</p>}
      {notice && <p data-gv-success style={{ color: 'var(--gv-accent)' }}>{notice}</p>}

      <ShortcutGuide tab={tab} setTab={setTab} />
      <RecordTabs
        createLabel={rightsRole ? 'Edit Role' : 'Create New Role'}
        existingLabel={`Existing Roles${roles ? ` (${roles.length})` : ''}`}
        active={tab}
        onChange={setTab}
      />

      {tab === 'create' && !rightsRole && (
        <div className="gv-card" style={{ padding: '1rem', marginBottom: '1.25rem' }}>
          <form noValidate onSubmit={create} style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
            <input required placeholder="Role name, e.g. Manager, Cashier" value={newName} onChange={(e) => setNewName(e.target.value)} style={{ ...inputStyle, flex: '0 1 20rem' }} />
            <button className="gv-btn" type="submit" disabled={busy} style={{ width: 'auto' }}>Add role</button>
          </form>
        </div>
      )}

      {tab === 'create' && rightsRole && (
        <div className="gv-card" style={{ padding: '1rem', marginBottom: '1.25rem' }}>
          <h3 style={{ marginTop: 0 }}>Permissions — {rightsRole.name}</h3>
          {rights.includes('*') && (
            <p>This role holds <strong>* (all rights — management only)</strong>. Management permissions show ticked below; operation permissions do not.{rightsRole.name !== 'Owner' ? ' Only the Owner role may hold it — saving will be refused by the server unless it is removed.' : ''}
              {' '}<button type="button" className="gv-btn-secondary" style={{ width: 'auto' }} onClick={() => setRights(rights.filter((x) => x !== '*'))}>Remove *</button>
            </p>
          )}
          <PermissionMatrix mode="role" modules={modules} rights={rights} onChange={setRights} />
          {otherRights.length > 0 && (
            <div style={{ marginTop: '0.75rem' }}>
              <p style={{ margin: '0 0 0.4rem' }}><strong>Other rights on this role</strong> (kept as-is unless removed):</p>
              <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                {otherRights.map((r) => (
                  <span key={r} style={{ border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)', padding: '0.25rem 0.5rem' }}>
                    {r} <button className="gv-btn-secondary" onClick={() => toggleRight(r)}>Remove</button>
                  </span>
                ))}
              </div>
            </div>
          )}
          <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap', marginTop: '0.75rem' }}>
            <input placeholder="Add a specific right, e.g. payroll.finalise" value={customRight} onChange={(e) => setCustomRight(e.target.value)} style={{ ...inputStyle, flex: '1 1 16rem' }} />
            <button className="gv-btn-secondary" onClick={() => { const k = customRight.trim(); if (k) { if (!rights.includes(k)) setRights([...rights, k]); setCustomRight(''); } }}>Add right</button>
          </div>
          <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.5rem', flexWrap: 'wrap' }}>
            <button className="gv-btn" disabled={busy} onClick={saveRights} style={{ width: 'auto' }}>{busy ? <><VaultWheel size="sm" /> Saving…</> : 'Save permissions'}</button>
            <button className="gv-btn-secondary" onClick={() => { setRightsRole(null); setTab('existing'); }}>Close</button>
          </div>
        </div>
      )}

      {tab === 'existing' && (
        <>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: '0.75rem', flexWrap: 'wrap' }}>
            <h3 className="gv-visually-hidden">{showDeleted ? 'Deleted roles' : 'Existing roles'}</h3>
            <span style={{ flex: 1 }} />
            <ShowDeletedToggle
              showDeleted={showDeleted}
              noun="roles"
              onToggle={() => {
                setShowDeleted((value) => !value);
                setDeletingId(null);
                setDeleteReason('');
                setRenamingId(null);
                setDetailsId(null);
              }}
            />
          </div>
          {(!error || roles) && (
            <SummaryStrip
              loading={!roles || (showDeleted && !deletedRoles)}
              items={[
                { label: 'Total roles', value: roles?.length ?? 0, onClick: () => { setShowDeleted(false); pager.setQuery(''); }, active: !showDeleted && pager.query === '' },
                { label: 'Holders', value: (roles ?? []).reduce((n, r) => n + r.employee_count, 0), tone: 'details' },
                { label: 'Stored rights assigned', value: (roles ?? []).reduce((n, r) => n + r.rights.length, 0), tone: 'permissions' },
                { label: 'No rights', value: (roles ?? []).filter((r) => r.rights.length === 0).length, tone: 'dismiss', onClick: () => { setShowDeleted(false); pager.setQuery('no-rights'); }, active: !showDeleted && pager.query === 'no-rights' },
                ...(showDeleted && (deletedRoles?.length ?? 0) > 0
                  ? [{ label: 'Deleted', value: deletedRoles!.length, tone: 'delete' as const, onClick: () => pager.setQuery(''), active: pager.query === '' }]
                  : []),
              ]}
            />
          )}
          {!shownRoles && <ListLoading />}
          {shownRoles && shownRoles.length === 0 && <ListEmpty>{showDeleted ? 'No deleted roles.' : 'No roles yet.'}</ListEmpty>}
          {shownRoles && shownRoles.length > 0 && (
            <>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0 0.75rem', alignItems: 'center' }}>
              <div style={{ flex: '1 1 16rem', minWidth: 0 }}>
                <RecordPagerBar pager={pager} noun="roles" />
              </div>
              <ListExportButtons
                title={showDeleted ? 'Deleted Roles' : 'Existing Roles'}
                rows={pager.filteredRows}
                criteria={exportCriteria}
                columns={[
                  { header: 'Role', value: (r) => `${r.name} \u2014 ${rightsLabel(r)}`, width: 32 },
                  { header: 'Holders', value: (r) => r.employee_count, kind: 'count', total: true, width: 12 },
                  { header: 'Modules', value: (r) => (r.rights.includes('*') ? 'All' : `${modulesCovered(r)} of ${moduleTotal}`), width: 14 },
                ]}
              />
            </div>
            <div className="gv-table-wrap gv-actions-single-row">
            <table className="gv-table" style={{ width: '100%' }}>
              <thead><tr><th>Role</th><th className="gv-num">Holders</th><th>Modules</th><th>Action</th></tr></thead>
              <tbody>
                {pager.pageRows.map((r) => (
                  <Fragment key={r.id}>
                  <tr>
                    <td>
                      {renamingId === r.id
                        ? <input autoFocus aria-label={`New name for ${r.name}`} value={renameText} onChange={(e) => setRenameText(e.target.value)} style={inputStyle} />
                        : <strong>{r.name}</strong>}
                      <div className="gv-muted">{rightsLabel(r)}</div>
                    </td>
                    <td className="gv-num">{r.employee_count}</td>
                    <td>{r.rights.includes('*') ? 'All' : `${modulesCovered(r)} of ${moduleTotal}`}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      {deletingId === r.id ? (
                        <InlineDeleteConfirm
                          impact={r.employee_count > 0
                            ? `${r.name} is held by ${r.employee_count} staff member(s); the server refuses deletion until no staff member holds it.`
                            : `Deleting ${r.name} removes it from the role list. Its ${r.rights.length} right(s) stay on record and return if the role is restored.`}
                          reason={deleteReason}
                          onReasonChange={setDeleteReason}
                          onConfirm={() => void doDelete(r.id)}
                          onCancel={() => { setDeletingId(null); setDeleteReason(''); }}
                          busy={busy}
                          reasonLabel={`Reason for deleting ${r.name}`}
                        />
                      ) : renamingId === r.id ? (
                        <ActionStack>
                          <ActionButton action="confirm" disabled={busy} onClick={() => {
                            if (renameText.trim() === '') { setError('Enter the role name.'); return; }
                            setPendingRename({ id: r.id, from: r.name, to: renameText.trim() });
                          }}>
                            
                            {busy ? <><VaultWheel size="sm" /> Saving…</> : 'Save name'}
                          </ActionButton>
                          <ActionButton action="cancel" onClick={() => setRenamingId(null)}>
                            
                            Cancel
                          </ActionButton>
                        </ActionStack>
                      ) : (
                        <>
                          <ActionButton action="details" onClick={() => setDetailsId(r.id)}>
                            Details
                          </ActionButton>
                          {roleActions(r)}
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
        </>
      )}

      {detailsRole && (
        <DetailsDialog
          title={detailsRole.name}
          badge={showDeleted
            ? <DeletedBadge />
            : <ToneBadge tone="muted">{rightsLabel(detailsRole)}</ToneBadge>}
          onClose={() => setDetailsId(null)}
          actions={roleActions(detailsRole)}
        >
                  <div style={{ display: 'flex', gap: '0.5rem 1.25rem', flexWrap: 'wrap', marginBottom: '0.5rem' }}>
                    <span><span className="gv-muted">Role: </span>{detailsRole.name}</span>
                    <span><span className="gv-muted">Holders: </span>{detailsRole.employee_count}</span>
                    <span><span className="gv-muted">Rights: </span>{rightsLabel(detailsRole)}</span>
                    {showDeleted && detailsRole.delete_reason && <span><span className="gv-muted">Delete reason: </span>{detailsRole.delete_reason}</span>}
                  </div>
                  {detailsRole.rights.includes('*') ? (
                    <span className="gv-muted">All rights (*)</span>
                  ) : detailsRole.rights.length === 0 ? (
                    <span className="gv-muted">No rights granted.</span>
                  ) : (
                    <div style={{ display: 'flex', gap: '0.35rem 1.25rem', flexWrap: 'wrap' }}>
                      {groupedRights(detailsRole).map(([label, keys]) => (
                        <span key={label}><span className="gv-muted">{label}: </span>{keys.join(', ')}</span>
                      ))}
                    </div>
                  )}
        </DetailsDialog>
      )}
      {pendingRename && (
        <ConfirmAction
          title="Save role name?"
          impact={`${pendingRename.from} becomes “${pendingRename.to}”.`}
          confirmLabel="Save name"
          busyLabel="Saving…"
          busy={busy}
          onConfirm={() => { const id = pendingRename.id; setPendingRename(null); void rename(id); }}
          onCancel={() => setPendingRename(null)}
        />
      )}
      {confirmRestore && (
        <ConfirmAction
          title="Restore role"
          impact={`${confirmRestore.name} returns to the role list with its ${confirmRestore.rights.length} right(s).`}
          confirmLabel="Restore"
          busyLabel="Working…"
          busy={busy}
          onConfirm={async () => { await restore(confirmRestore.id); setConfirmRestore(null); }}
          onCancel={() => setConfirmRestore(null)}
        />
      )}
    </div>
  );
}
