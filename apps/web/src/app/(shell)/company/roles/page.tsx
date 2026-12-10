'use client';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';
import { RecordTabs, type RecordTabKey } from '@/components/record-tabs';

interface Role { id: string; name: string; rights: string[]; employee_count: number; deleted_at?: string | null; delete_reason?: string | null }
interface ModuleRow { module_key: string; display_name: string; granted_to_company: boolean }

const inputStyle: React.CSSProperties = { padding: '0.4rem', border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)' };
const SUFFIXES = ['use', 'manage'] as const;

// Roles & Permissions (Company Admin): the rights editor only ever offers
// modules inside the company's active package (GET /modules,
// granted_to_company) — the API enforces the same cut server-side and names
// any offending key. '*' belongs to the Owner role only.
export default function CompanyRolesPage() {
  const [roles, setRoles] = useState<Role[] | null>(null);
  const [deletedRoles, setDeletedRoles] = useState<Role[]>([]);
  const [showDeleted, setShowDeleted] = useState(false);
  const [modules, setModules] = useState<ModuleRow[]>([]);
  const [newName, setNewName] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState('');
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteReason, setDeleteReason] = useState('');
  const [rightsRole, setRightsRole] = useState<Role | null>(null);
  const [rights, setRights] = useState<string[]>([]);
  const [customRight, setCustomRight] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<RecordTabKey>('existing');

  const load = useCallback(async () => {
    try {
      const [r, m] = await Promise.all([api<Role[]>('/company/roles'), api<ModuleRow[]>('/modules')]);
      setRoles(r);
      setModules(m.filter((x) => x.granted_to_company));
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
      setDeletingId(null); setDeleteReason(''); setNotice('Role deleted.');
      if (rightsRole?.id === id) setRightsRole(null);
      load();
      if (showDeleted) loadDeleted();
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  async function restore(id: string) {
    setBusy(true); setError(''); setNotice('');
    try {
      await api(`/company/roles/${id}/restore`, { method: 'POST', body: '{}' });
      setNotice('Role restored.');
      load();
      loadDeleted();
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  async function openRights(role: Role) {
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

  const toggleRight = (key: string) =>
    setRights((rs) => (rs.includes(key) ? rs.filter((x) => x !== key) : [...rs, key]));

  const moduleKeys = new Set(modules.map((m) => m.module_key));
  const otherRights = rights.filter((r) => r !== '*' && !moduleKeys.has(r.split('.')[0]));

  const pager = useRecordPager(roles ?? [], (r) => [
    r.name, String(r.employee_count), r.rights.join(' '),
  ].join(' '));
  const pager2 = useRecordPager(deletedRoles, (r) => `${r.name} ${r.delete_reason ?? ''}`);

  return (
    <div>
      <h1 style={{ marginTop: 0 }}>Roles &amp; Permissions</h1>
      {error && <p className="gv-error">{error}</p>}
      {notice && <p style={{ color: 'var(--gv-accent)' }}>{notice}</p>}

      <RecordTabs
        createLabel={rightsRole ? 'Edit Role' : 'Create New Role'}
        existingLabel={`Existing Roles${roles ? ` (${roles.length})` : ''}`}
        active={tab}
        onChange={setTab}
      />

      {tab === 'create' && !rightsRole && (
        <div className="gv-card" style={{ padding: '1rem', marginBottom: '1.25rem' }}>
          <form onSubmit={create} style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
            <input required placeholder="Role name, e.g. Manager, Cashier" value={newName} onChange={(e) => setNewName(e.target.value)} style={{ ...inputStyle, flex: '0 1 20rem' }} />
            <button className="gv-btn" type="submit" disabled={busy} style={{ width: 'auto' }}>Add role</button>
          </form>
        </div>
      )}

      {tab === 'create' && rightsRole && (
        <div className="gv-card" style={{ padding: '1rem', marginBottom: '1.25rem' }}>
          <h3 style={{ marginTop: 0 }}>Permissions — {rightsRole.name}</h3>
          {rights.includes('*') && (
            <p>This role holds <strong>* (all rights)</strong>.{rightsRole.name !== 'Owner' ? ' Only the Owner role may hold it — saving will be refused by the server unless it is removed.' : ''}</p>
          )}
          {modules.length === 0 && <p className="gv-muted">No modules are in this company&apos;s package yet.</p>}
          {modules.map((m) => (
            <div key={m.module_key} style={{ display: 'flex', gap: '1rem', alignItems: 'center', flexWrap: 'wrap', padding: '0.35rem 0', borderBottom: '1px solid var(--gv-line)' }}>
              <span style={{ flex: '1 1 12rem' }}>{m.display_name}</span>
              {SUFFIXES.map((s) => {
                const key = `${m.module_key}.${s}`;
                return (
                  <label key={key} style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', cursor: 'pointer' }}>
                    <input type="checkbox" checked={rights.includes(key)} onChange={() => toggleRight(key)} /> {s}
                  </label>
                );
              })}
            </div>
          ))}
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
            <button className="gv-btn" disabled={busy} onClick={saveRights} style={{ width: 'auto' }}>{busy ? 'Saving…' : 'Save permissions'}</button>
            <button className="gv-btn-secondary" onClick={() => { setRightsRole(null); setTab('existing'); }}>Close</button>
          </div>
        </div>
      )}

      {tab === 'existing' && (
        <>
          {!roles && <p className="gv-muted">Loading…</p>}
          {roles && roles.length === 0 && <p className="gv-muted">No roles yet.</p>}
          {roles && roles.length > 0 && (
            <>
            <RecordPagerBar pager={pager} noun="roles" />
            <div className="gv-table-wrap">
            <table className="gv-table">
              <thead><tr><th>Role</th><th className="gv-num">Staff</th><th>Permissions</th><th></th></tr></thead>
              <tbody>
                {pager.pageRows.map((r) => (
                  <tr key={r.id}>
                    <td>
                      {renamingId === r.id
                        ? <input autoFocus value={renameText} onChange={(e) => setRenameText(e.target.value)} style={inputStyle} />
                        : r.name}
                    </td>
                    <td className="gv-num">{r.employee_count}</td>
                    <td>{r.rights.includes('*') ? 'All rights (*)' : r.rights.length === 0 ? '—' : `${r.rights.length} right${r.rights.length === 1 ? '' : 's'}`}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <button className="gv-btn-secondary" onClick={() => openRights(r)}>Permissions</button>{' '}
                      {renamingId === r.id ? (
                        <>
                          <button className="gv-btn-secondary" disabled={busy} onClick={() => rename(r.id)}>Save</button>{' '}
                          <button className="gv-btn-secondary" onClick={() => setRenamingId(null)}>Cancel</button>
                        </>
                      ) : (
                        <button className="gv-btn-secondary" onClick={() => { setRenamingId(r.id); setRenameText(r.name); }}>Rename</button>
                      )}{' '}
                      {deletingId === r.id ? (
                        <>
                          <input autoFocus placeholder="Reason (required)" value={deleteReason} onChange={(e) => setDeleteReason(e.target.value)} style={inputStyle} />{' '}
                          <button className="gv-btn-secondary" disabled={busy} onClick={() => doDelete(r.id)}>Confirm delete</button>{' '}
                          <button className="gv-btn-secondary" onClick={() => setDeletingId(null)}>Cancel</button>
                        </>
                      ) : (
                        <button className="gv-btn-secondary" onClick={() => { setDeletingId(r.id); setDeleteReason(''); }}>Delete</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
            </>
          )}
          <p className="gv-muted">A role can only be deleted once no staff member holds it.</p>
          <label style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', cursor: 'pointer' }}>
            <input type="checkbox" checked={showDeleted} onChange={(e) => setShowDeleted(e.target.checked)} /> Show deleted
          </label>
          {showDeleted && (
            deletedRoles.length === 0
              ? <p className="gv-muted">No deleted roles.</p>
              : (
                <>
                <RecordPagerBar pager={pager2} noun="deleted roles" />
                <div className="gv-table-wrap">
                <table className="gv-table" style={{ marginTop: '0.5rem' }}>
                  <thead><tr><th>Role</th><th>Reason</th><th></th></tr></thead>
                  <tbody>
                    {pager2.pageRows.map((r) => (
                      <tr key={r.id}>
                        <td>{r.name}</td>
                        <td className="gv-muted">{r.delete_reason ?? ''}</td>
                        <td style={{ whiteSpace: 'nowrap' }}>
                          <button className="gv-btn-secondary" disabled={busy} onClick={() => restore(r.id)}>Restore</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                </div>
                </>
              )
          )}
        </>
      )}
    </div>
  );
}
