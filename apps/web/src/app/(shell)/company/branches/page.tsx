'use client';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';

interface Branch {
  id: string;
  name: string;
  code: string;
  is_opened: boolean;
  is_active: boolean;
  deleted_at?: string | null;
  delete_reason?: string | null;
}

// Branches & Outlets (Company Admin): full record management — create, edit,
// activate/deactivate, delete with reason, restore. The branch limit from the
// company's plan is enforced by the API; its message is shown as-is.
export default function CompanyBranchesPage() {
  const [rows, setRows] = useState<Branch[] | null>(null);
  const [showDeleted, setShowDeleted] = useState(false);
  const [form, setForm] = useState({ name: '', code: '' });
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteReason, setDeleteReason] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (del = false) => {
    try { setRows(await api<Branch[]>(`/company/branches${del ? '?deleted=1' : ''}`)); }
    catch (err: any) { setError(err.message); }
  }, []);

  useEffect(() => { load(showDeleted); }, [load, showDeleted]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!form.name.trim()) { setError('Branch name is required.'); return; }
    if (!form.code.trim()) { setError('Branch code is required.'); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      if (editingId) {
        await api(`/company/branches/${editingId}`, { method: 'PATCH', body: JSON.stringify(form) });
        setNotice('Branch updated.');
      } else {
        await api('/company/branches', { method: 'POST', body: JSON.stringify(form) });
        setNotice('Branch created.');
      }
      setForm({ name: '', code: '' }); setEditingId(null);
      load(showDeleted);
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  async function toggle(b: Branch) {
    setBusy(true); setError(''); setNotice('');
    try {
      const r = await api<{ is_active: boolean }>(`/company/branches/${b.id}/toggle-active`, { method: 'POST', body: '{}' });
      setNotice(`${b.name} is now ${r.is_active ? 'active' : 'inactive'}.`);
      load(showDeleted);
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  async function doDelete(id: string) {
    if (deleteReason.trim().length < 3) { setError('A delete reason of at least 3 characters is required.'); return; }
    setBusy(true); setError('');
    try {
      await api(`/company/branches/${id}`, { method: 'DELETE', body: JSON.stringify({ reason: deleteReason.trim() }) });
      setDeletingId(null); setDeleteReason(''); setNotice('Branch deleted.');
      load(showDeleted);
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  async function restore(id: string) {
    setBusy(true); setError(''); setNotice('');
    try {
      await api(`/company/branches/${id}/restore`, { method: 'POST', body: '{}' });
      setNotice('Branch restored.');
      load(showDeleted);
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  return (
    <div>
      <h1 style={{ marginTop: 0 }}>Branches &amp; Outlets</h1>
      {error && <p className="gv-error">{error}</p>}
      {notice && <p style={{ color: 'var(--gv-accent)' }}>{notice}</p>}

      <div className="gv-card" style={{ padding: '1rem', marginBottom: '1.25rem' }}>
        <h3 style={{ marginTop: 0 }}>{editingId ? 'Edit branch' : 'Add a branch'}</h3>
        <form onSubmit={save} style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'end' }}>
          <div className="gv-field" style={{ marginBottom: 0 }}>
            <label>Branch name</label>
            <input required value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} placeholder="e.g. Saddar Branch" />
          </div>
          <div className="gv-field" style={{ marginBottom: 0 }}>
            <label>Branch code (used in document numbers)</label>
            <input required value={form.code} onChange={(e) => setForm((f) => ({ ...f, code: e.target.value }))} placeholder="e.g. 02" />
          </div>
          <button className="gv-btn" type="submit" disabled={busy} style={{ width: 'auto' }}>{busy ? 'Saving…' : editingId ? 'Save changes' : 'Add branch'}</button>
          {editingId && <button type="button" className="gv-btn-secondary" onClick={() => { setEditingId(null); setForm({ name: '', code: '' }); }}>Cancel edit</button>}
        </form>
      </div>

      <label style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', cursor: 'pointer', marginBottom: '0.75rem' }}>
        <input type="checkbox" checked={showDeleted} onChange={(e) => setShowDeleted(e.target.checked)} /> Show deleted
      </label>
      {!rows && <p className="gv-muted">Loading…</p>}
      {rows && rows.length === 0 && <p className="gv-muted">No branches found.</p>}
      {rows && rows.length > 0 && (
        <div className="gv-table-wrap">
        <table className="gv-table">
          <thead><tr><th>Name</th><th>Code</th><th>Opened</th><th>Status</th><th></th></tr></thead>
          <tbody>
            {rows.map((b) => (
              <tr key={b.id}>
                <td>{b.name}</td>
                <td>{b.code}</td>
                <td>{b.is_opened ? 'Opened' : 'Not opened yet'}</td>
                <td>{showDeleted ? 'Deleted' : b.is_active ? 'Active' : 'Inactive'}</td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  {showDeleted ? (
                    <>
                      <span className="gv-muted">{b.delete_reason ?? ''}</span>{' '}
                      <button className="gv-btn-secondary" disabled={busy} onClick={() => restore(b.id)}>Restore</button>
                    </>
                  ) : (
                    <>
                      <button className="gv-btn-secondary" onClick={() => { setEditingId(b.id); setForm({ name: b.name, code: b.code }); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>Edit</button>{' '}
                      <button className="gv-btn-secondary" disabled={busy} onClick={() => toggle(b)}>{b.is_active ? 'Deactivate' : 'Activate'}</button>{' '}
                      {deletingId === b.id ? (
                        <>
                          <input autoFocus placeholder="Reason (required)" value={deleteReason} onChange={(e) => setDeleteReason(e.target.value)} style={{ padding: '0.4rem', border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)' }} />{' '}
                          <button className="gv-btn-secondary" disabled={busy} onClick={() => doDelete(b.id)}>Confirm delete</button>{' '}
                          <button className="gv-btn-secondary" onClick={() => setDeletingId(null)}>Cancel</button>
                        </>
                      ) : (
                        <button className="gv-btn-secondary" onClick={() => { setDeletingId(b.id); setDeleteReason(''); }}>Delete</button>
                      )}
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      )}
    </div>
  );
}
