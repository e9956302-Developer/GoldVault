'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { focusField, formEnterChain, usePageShortcuts } from '@/components/use-page-shortcuts';
import { ShortcutStrip, masterStripKeys } from '@/components/shortcut-strip';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';
import { RecordTabs, type RecordTabKey } from '@/components/record-tabs';

interface StaffBranch { id: string; name: string; is_primary?: boolean }
interface StaffRole { id: string; name: string }
interface Staff {
  id: string;
  full_name: string;
  login_email: string | null;
  home_branch_id: string | null;
  is_active: boolean;
  roles: StaffRole[];
  branches: StaffBranch[];
  delete_reason?: string | null;
}
interface Role { id: string; name: string }
interface Branch { id: string; name: string; code: string }
interface Override { right_key: string; effect: string }

const inputStyle: React.CSSProperties = { padding: '0.4rem', border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)' };

// Staff Accounts (Company Admin): create with roles + branch assignments,
// edit, activate/deactivate, reset password, per-user rights overrides
// (grant/revoke on top of role rights), delete with reason, restore.
export default function CompanyStaffPage() {
  const [tab, setTab] = useState<RecordTabKey>('existing');
  const [rows, setRows] = useState<Staff[] | null>(null);
  const [roles, setRoles] = useState<Role[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [showDeleted, setShowDeleted] = useState(false);
  const [form, setForm] = useState({ name: '', loginEmail: '', password: '', homeBranchId: '' });
  const [createRoles, setCreateRoles] = useState<string[]>([]);
  const [createBranches, setCreateBranches] = useState<string[]>([]);
  const [editing, setEditing] = useState<Staff | null>(null);
  const [editRoles, setEditRoles] = useState<string[]>([]);
  const [editBranches, setEditBranches] = useState<string[]>([]);
  const [overrides, setOverrides] = useState<Override[]>([]);
  const [newOverride, setNewOverride] = useState({ right_key: '', effect: 'grant' });
  const [resetId, setResetId] = useState<string | null>(null);
  const [resetTotpId, setResetTotpId] = useState<string | null>(null);
  const [resetPassword, setResetPassword] = useState('');
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteReason, setDeleteReason] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const createNameRef = useRef<HTMLInputElement | null>(null);
  const editNameRef = useRef<HTMLInputElement | null>(null);

  const load = useCallback(async (del = false) => {
    try {
      const [staff, r, b] = await Promise.all([
        api<Staff[]>(`/company/staff${del ? '?deleted=1' : ''}`),
        api<Role[]>('/company/roles'),
        api<Branch[]>('/company/branches'),
      ]);
      setRows(staff); setRoles(r); setBranches(b);
    } catch (err: any) { setError(err.message); }
  }, []);

  useEffect(() => { load(showDeleted); }, [load, showDeleted]);

  const branchName = (id: string | null) => branches.find((b) => b.id === id)?.name ?? '—';

  const pager = useRecordPager(rows ?? [], (s) => [
    s.full_name, s.login_email ?? '', s.roles.map((r) => r.name).join(' '),
    s.branches.map((b) => b.name).join(' '), branchName(s.home_branch_id),
    showDeleted ? 'Deleted' : s.is_active ? 'Active' : 'Inactive', s.delete_reason ?? '',
  ].join(' '));
  const toggleIn = (list: string[], id: string, apply: (v: string[]) => void) =>
    apply(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    if (!form.name.trim()) { setError('Full name is required.'); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.loginEmail.trim())) { setError('Login email must be a valid email address.'); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      await api('/company/staff', {
        method: 'POST',
        body: JSON.stringify({
          name: form.name, loginEmail: form.loginEmail, password: form.password,
          roleIds: createRoles, branchIds: createBranches,
          homeBranchId: form.homeBranchId || createBranches[0] || undefined,
        }),
      });
      setForm({ name: '', loginEmail: '', password: '', homeBranchId: '' });
      setCreateRoles([]); setCreateBranches([]);
      setNotice('Staff account created.');
      load(showDeleted);
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  async function startEdit(s: Staff) {
    setEditing(s);
    setEditRoles(s.roles.map((r) => r.id));
    setEditBranches(s.branches.map((b) => b.id));
    setError(''); setNotice('');
    setTab('create');
    try { setOverrides(await api<Override[]>(`/company/staff/${s.id}/rights`)); }
    catch (err: any) { setError(err.message); }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function saveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editing) return;
    if (!editing.full_name.trim()) { setError('Full name is required.'); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      await api(`/company/staff/${editing.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ name: editing.full_name, homeBranchId: editing.home_branch_id ?? undefined, isActive: editing.is_active }),
      });
      await api(`/company/staff/${editing.id}/roles`, { method: 'PUT', body: JSON.stringify({ roleIds: editRoles }) });
      await api(`/company/staff/${editing.id}/branches`, {
        method: 'PUT',
        body: JSON.stringify({ branchIds: editBranches, primaryBranchId: editing.home_branch_id ?? editBranches[0] ?? undefined }),
      });
      setNotice('Staff account updated.');
      setEditing(null);
      setTab('existing');
      load(showDeleted);
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  async function saveOverrides() {
    if (!editing) return;
    setBusy(true); setError(''); setNotice('');
    try {
      await api(`/company/staff/${editing.id}/rights`, { method: 'PUT', body: JSON.stringify({ rights: overrides }) });
      setNotice('Rights overrides saved.');
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  async function doReset(id: string) {
    if (resetPassword.length < 8) { setError('The new password must be at least 8 characters.'); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      await api(`/company/staff/${id}/reset-password`, { method: 'POST', body: JSON.stringify({ newPassword: resetPassword }) });
      setResetId(null); setResetPassword(''); setNotice('Password reset.');
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  async function doResetTotp(id: string) {
    setBusy(true); setError(''); setNotice('');
    try {
      const res = await api<{ sessionsRevoked: number }>(`/company/staff/${id}/reset-totp`, { method: 'POST', body: '{}' });
      setResetTotpId(null);
      setNotice(`Authenticator reset — the employee enrols a new one at their next sign-in. ${res.sessionsRevoked} session(s) revoked.`);
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  async function doDelete(id: string) {
    if (deleteReason.trim().length < 3) { setError('A delete reason of at least 3 characters is required.'); return; }
    setBusy(true); setError('');
    try {
      await api(`/company/staff/${id}`, { method: 'DELETE', body: JSON.stringify({ reason: deleteReason.trim() }) });
      setDeletingId(null); setDeleteReason(''); setNotice('Staff account deleted.');
      load(showDeleted);
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  async function restore(id: string) {
    setBusy(true); setError(''); setNotice('');
    try {
      await api(`/company/staff/${id}/restore`, { method: 'POST', body: '{}' });
      setNotice('Staff account restored.');
      load(showDeleted);
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  // REQ-139 shortcuts: the create / edit form lives on the Create tab,
  // so F2 saves it only while that tab is showing — and never while the
  // inline password-reset or delete-reason prompt is open on the
  // Existing tab. F8 focuses the form's Full name field on the Create
  // tab. Esc cancels the reset / delete prompt, else closes the edit
  // form and returns to the Existing tab.
  usePageShortcuts({
    onSave: tab !== 'create' || resetId || deletingId
      ? undefined
      : () => { void (editing ? saveEdit : create)({ preventDefault: () => {} } as React.FormEvent); },
    saveEnabled: !busy,
    onF8: tab === 'create' ? () => focusField(editing ? editNameRef : createNameRef) : undefined,
    onEsc: resetId
      ? () => { setResetId(null); setResetPassword(''); }
      : deletingId
        ? () => { setDeletingId(null); setDeleteReason(''); }
        : editing
          ? () => { setEditing(null); setTab('existing'); }
          : undefined,
  });

  const checkRow = (checked: boolean, onChange: () => void, label: string) => (
    <label style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', cursor: 'pointer' }}>
      <input type="checkbox" checked={checked} onChange={onChange} /> {label}
    </label>
  );

  return (
    <div>
      <h1 style={{ marginTop: 0 }}>Staff Accounts</h1>
      <ShortcutStrip keys={masterStripKeys()} />
      {error && <p className="gv-error">{error}</p>}
      {notice && <p style={{ color: 'var(--gv-accent)' }}>{notice}</p>}

      <RecordTabs
        createLabel={editing ? 'Edit Employee' : 'Create New Employee'}
        existingLabel={`Existing Employees${rows ? ` (${rows.length})` : ''}`}
        active={tab}
        onChange={setTab}
      />

      {tab === 'create' && (editing ? (
        <div className="gv-card" style={{ padding: '1rem', marginBottom: '1.25rem' }}>
          <h3 style={{ marginTop: 0 }}>Edit — {editing.full_name}</h3>
          <form onSubmit={saveEdit} onKeyDown={formEnterChain} data-enter-chain>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(14rem, 100%), 1fr))', gap: '0 1rem' }}>
              <div className="gv-field"><label>Full name</label><input ref={editNameRef} required value={editing.full_name} onChange={(e) => setEditing({ ...editing, full_name: e.target.value })} /></div>
              <div className="gv-field">
                <label>Home branch</label>
                <select value={editing.home_branch_id ?? ''} onChange={(e) => setEditing({ ...editing, home_branch_id: e.target.value || null })} style={{ padding: '0.55rem 0.7rem', border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)', width: '100%' }}>
                  <option value="">—</option>
                  {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </select>
              </div>
            </div>
            <label style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', cursor: 'pointer', marginBottom: '0.75rem' }}>
              <input type="checkbox" checked={editing.is_active} onChange={(e) => setEditing({ ...editing, is_active: e.target.checked })} /> Account active
            </label>
            <p style={{ margin: '0 0 0.4rem' }}><strong>Roles</strong></p>
            <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap', marginBottom: '0.75rem' }}>
              {roles.map((r) => <span key={r.id}>{checkRow(editRoles.includes(r.id), () => toggleIn(editRoles, r.id, setEditRoles), r.name)}</span>)}
              {roles.length === 0 && <span className="gv-muted">No roles yet — create them on the Roles &amp; Permissions page.</span>}
            </div>
            <p style={{ margin: '0 0 0.4rem' }}><strong>Branches this person may work at</strong></p>
            <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap', marginBottom: '0.75rem' }}>
              {branches.map((b) => <span key={b.id}>{checkRow(editBranches.includes(b.id), () => toggleIn(editBranches, b.id, setEditBranches), b.name)}</span>)}
            </div>
            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
              <button className="gv-btn" type="submit" disabled={busy} style={{ width: 'auto' }}>{busy ? 'Saving…' : 'Save changes'}</button>
              <button type="button" className="gv-btn-secondary" onClick={() => { setEditing(null); setTab('existing'); }}>Cancel</button>
            </div>
          </form>

          <h4 style={{ marginBottom: '0.4rem' }}>Individual rights overrides (on top of the roles)</h4>
          <p className="gv-muted" style={{ marginTop: 0 }}>Only rights inside the company&apos;s package are accepted.</p>
          {overrides.map((o, i) => (
            <div key={i} style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', marginBottom: '0.4rem', flexWrap: 'wrap' }}>
              <input value={o.right_key} onChange={(e) => setOverrides(overrides.map((x, j) => (j === i ? { ...x, right_key: e.target.value } : x)))} style={{ ...inputStyle, flex: '1 1 14rem' }} placeholder="e.g. gold_cash.use" />
              <select value={o.effect} onChange={(e) => setOverrides(overrides.map((x, j) => (j === i ? { ...x, effect: e.target.value } : x)))} style={inputStyle}>
                <option value="grant">grant</option>
                <option value="revoke">revoke</option>
              </select>
              <button className="gv-btn-secondary" onClick={() => setOverrides(overrides.filter((_, j) => j !== i))}>Remove</button>
            </div>
          ))}
          <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
            <input value={newOverride.right_key} onChange={(e) => setNewOverride({ ...newOverride, right_key: e.target.value })} style={{ ...inputStyle, flex: '1 1 14rem' }} placeholder="Right key, e.g. workshop.charge_loss" />
            <select value={newOverride.effect} onChange={(e) => setNewOverride({ ...newOverride, effect: e.target.value })} style={inputStyle}>
              <option value="grant">grant</option>
              <option value="revoke">revoke</option>
            </select>
            <button className="gv-btn-secondary" onClick={() => { if (newOverride.right_key.trim()) { setOverrides([...overrides, { right_key: newOverride.right_key.trim(), effect: newOverride.effect }]); setNewOverride({ right_key: '', effect: 'grant' }); } }}>Add override</button>
            <button className="gv-btn-secondary" disabled={busy} onClick={saveOverrides}>Save overrides</button>
          </div>
        </div>
      ) : (
        <div className="gv-card" style={{ padding: '1rem', marginBottom: '1.25rem' }}>
          <form onSubmit={create} onKeyDown={formEnterChain} data-enter-chain>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(14rem, 100%), 1fr))', gap: '0 1rem' }}>
              <div className="gv-field"><label>Full name</label><input ref={createNameRef} required value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} /></div>
              <div className="gv-field"><label>Login email</label><input required type="email" value={form.loginEmail} onChange={(e) => setForm((f) => ({ ...f, loginEmail: e.target.value }))} /></div>
              <div className="gv-field"><label>Password (min 8 characters)</label><input required type="password" value={form.password} onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))} /></div>
              <div className="gv-field">
                <label>Home branch</label>
                <select value={form.homeBranchId} onChange={(e) => setForm((f) => ({ ...f, homeBranchId: e.target.value }))} style={{ padding: '0.55rem 0.7rem', border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)', width: '100%' }}>
                  <option value="">First assigned branch</option>
                  {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </select>
              </div>
            </div>
            <p style={{ margin: '0 0 0.4rem' }}><strong>Roles</strong></p>
            <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap', marginBottom: '0.75rem' }}>
              {roles.map((r) => <span key={r.id}>{checkRow(createRoles.includes(r.id), () => toggleIn(createRoles, r.id, setCreateRoles), r.name)}</span>)}
              {roles.length === 0 && <span className="gv-muted">No roles yet — create them on the Roles &amp; Permissions page.</span>}
            </div>
            <p style={{ margin: '0 0 0.4rem' }}><strong>Branches this person may work at</strong></p>
            <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap', marginBottom: '0.75rem' }}>
              {branches.map((b) => <span key={b.id}>{checkRow(createBranches.includes(b.id), () => toggleIn(createBranches, b.id, setCreateBranches), b.name)}</span>)}
            </div>
            <button className="gv-btn" type="submit" disabled={busy} style={{ width: 'auto' }}>{busy ? 'Creating…' : 'Add staff account'}</button>
          </form>
        </div>
      ))}

      {tab === 'existing' && (
      <>
      <label style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', cursor: 'pointer', marginBottom: '0.75rem' }}>
        <input type="checkbox" checked={showDeleted} onChange={(e) => setShowDeleted(e.target.checked)} /> Show deleted
      </label>
      {!rows && <p className="gv-muted">Loading…</p>}
      {rows && rows.length === 0 && <p className="gv-muted">No staff accounts found.</p>}
      {rows && rows.length > 0 && (
        <>
        <RecordPagerBar pager={pager} noun="staff accounts" />
        <div className="gv-table-wrap">
        <table className="gv-table">
          <thead><tr><th>Name</th><th>Login email</th><th>Roles</th><th>Home branch</th><th>Status</th><th></th></tr></thead>
          <tbody>
            {pager.pageRows.map((s) => (
              <tr key={s.id}>
                <td>{s.full_name}</td>
                <td>{s.login_email ?? '—'}</td>
                <td>{s.roles.map((r) => r.name).join(', ') || '—'}</td>
                <td>{branchName(s.home_branch_id)}</td>
                <td>{showDeleted ? 'Deleted' : s.is_active ? 'Active' : 'Inactive'}</td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  {showDeleted ? (
                    <>
                      <span className="gv-muted">{s.delete_reason ?? ''}</span>{' '}
                      <button className="gv-btn-secondary" disabled={busy} onClick={() => restore(s.id)}>Restore</button>
                    </>
                  ) : (
                    <>
                      <button className="gv-btn-secondary" onClick={() => startEdit(s)}>Edit</button>{' '}
                      {resetId === s.id ? (
                        <>
                          <input autoFocus type="password" placeholder="New password (min 8)" value={resetPassword} onChange={(e) => setResetPassword(e.target.value)} style={inputStyle} />{' '}
                          <button className="gv-btn-secondary" disabled={busy} onClick={() => doReset(s.id)}>Save password</button>{' '}
                          <button className="gv-btn-secondary" onClick={() => setResetId(null)}>Cancel</button>
                        </>
                      ) : (
                        <button className="gv-btn-secondary" onClick={() => { setResetId(s.id); setResetPassword(''); }}>Reset password</button>
                      )}{' '}
                      {resetTotpId === s.id ? (
                        <>
                          <span>Reset the authenticator for {s.full_name}? </span>
                          <button className="gv-btn-secondary" disabled={busy} onClick={() => doResetTotp(s.id)}>Confirm reset</button>{' '}
                          <button className="gv-btn-secondary" onClick={() => setResetTotpId(null)}>Cancel</button>
                        </>
                      ) : (
                        <button className="gv-btn-secondary" onClick={() => setResetTotpId(s.id)}>Reset authenticator</button>
                      )}{' '}
                      {deletingId === s.id ? (
                        <>
                          <input autoFocus placeholder="Reason (required)" value={deleteReason} onChange={(e) => setDeleteReason(e.target.value)} style={inputStyle} />{' '}
                          <button className="gv-btn-secondary" disabled={busy} onClick={() => doDelete(s.id)}>Confirm delete</button>{' '}
                          <button className="gv-btn-secondary" onClick={() => setDeletingId(null)}>Cancel</button>
                        </>
                      ) : (
                        <button className="gv-btn-secondary" onClick={() => { setDeletingId(s.id); setDeleteReason(''); }}>Delete</button>
                      )}
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
        </>
      )}
      </>
      )}
    </div>
  );
}
