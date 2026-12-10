'use client';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';
import { RecordTabs, type RecordTabKey } from '@/components/record-tabs';

// SaaS Admin accounts (three-part structure Part 1; REQ-140): the platform's
// own admin accounts — create, reset password / authenticator, deactivate
// (soft delete) and restore. MFA setup is the standard first-login TOTP
// enrollment; resetting an authenticator clears it for re-enrollment.

interface AdminAccount {
  id: string; full_name: string; login_email: string; created_at: string;
  deleted_at: string | null; totp_enrolled: boolean;
}

export default function AdminAccountsPage() {
  const [accounts, setAccounts] = useState<AdminAccount[] | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [resetId, setResetId] = useState<string | null>(null);
  const [resetForm, setResetForm] = useState({ newPassword: '', resetTotp: false });
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [deleteReason, setDeleteReason] = useState('');
  const [tab, setTab] = useState<RecordTabKey>('existing');

  const fail = (err: any) => { setError(err.message ?? String(err)); setNotice(''); };
  const note = (msg: string) => { setNotice(msg); setError(''); };

  const load = useCallback(async () => {
    try { setAccounts(await api<AdminAccount[]>('/admin/accounts')); }
    catch (err: any) { fail(err); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const pager = useRecordPager(accounts ?? [], (a) => [
    a.full_name, a.login_email, a.totp_enrolled ? 'Enrolled' : 'Not enrolled',
    a.deleted_at ? 'Deactivated' : 'Active',
  ].join(' '));

  async function create() {
    setBusy(true);
    try {
      await api('/admin/accounts', { method: 'POST', body: JSON.stringify(form) });
      setForm({ name: '', email: '', password: '' });
      note('SaaS Admin account created. The new admin enrols their authenticator at first sign-in.');
      await load();
    } catch (err: any) { fail(err); } finally { setBusy(false); }
  }

  async function resetPassword(id: string) {
    setBusy(true);
    try {
      const res = await api<{ sessionsRevoked: number; totpReset: boolean }>(`/admin/accounts/${id}/reset-password`, {
        method: 'POST', body: JSON.stringify(resetForm),
      });
      setResetId(null); setResetForm({ newPassword: '', resetTotp: false });
      note(`Password reset. ${res.sessionsRevoked} session(s) revoked${res.totpReset ? '; authenticator cleared for re-enrollment' : ''}.`);
      await load();
    } catch (err: any) { fail(err); } finally { setBusy(false); }
  }

  async function deactivate(id: string) {
    if (!deleteReason.trim()) { fail(new Error('A reason is required to deactivate an account.')); return; }
    setBusy(true);
    try {
      await api(`/admin/accounts/${id}`, { method: 'DELETE', body: JSON.stringify({ reason: deleteReason.trim() }) });
      setDeleteId(null); setDeleteReason('');
      note('Account deactivated.');
      await load();
    } catch (err: any) { fail(err); } finally { setBusy(false); }
  }

  async function restore(id: string) {
    setBusy(true);
    try {
      await api(`/admin/accounts/${id}/restore`, { method: 'POST', body: '{}' });
      note('Account restored.');
      await load();
    } catch (err: any) { fail(err); } finally { setBusy(false); }
  }

  return (
    <div>
      <h2 style={{ marginTop: 0 }}>SaaS Admin Accounts</h2>
      {error && <p className="gv-error">{error}</p>}
      {notice && <p className="gv-notice">{notice}</p>}

      <RecordTabs
        createLabel="Create New Account"
        existingLabel={`Existing Accounts${accounts ? ` (${accounts.length})` : ''}`}
        active={tab}
        onChange={setTab}
      />

      {tab === 'create' && (
      <div className="gv-card" style={{ padding: '1rem', marginBottom: '1rem' }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(13rem, 100%), 1fr))', gap: '0 1rem' }}>
          <div className="gv-field">
            <label>Full name</label>
            <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </div>
          <div className="gv-field">
            <label>Email (login)</label>
            <input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          </div>
          <div className="gv-field">
            <label>Password</label>
            <input type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
          </div>
        </div>
        <button type="button" className="gv-btn" style={{ width: 'auto' }} disabled={busy || !form.name.trim() || !form.email.trim() || form.password.length < 8} onClick={() => void create()}>
          Create account
        </button>
      </div>
      )}

      {tab === 'existing' && (
      <>
      {accounts === null && <p className="gv-muted">Loading…</p>}
      {accounts && accounts.length === 0 && <p className="gv-muted">No SaaS Admin accounts.</p>}
      {accounts && accounts.length > 0 && (
        <>
        <RecordPagerBar pager={pager} noun="accounts" />
        <div className="gv-table-wrap">
          <table className="gv-table" style={{ width: '100%' }}>
            <thead><tr><th>Name</th><th>Email</th><th>Authenticator</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {pager.pageRows.map((a) => (
                <tr key={a.id}>
                  <td>{a.full_name}</td>
                  <td>{a.login_email}</td>
                  <td>{a.totp_enrolled ? 'Enrolled' : 'Not enrolled'}</td>
                  <td>{a.deleted_at ? 'Deactivated' : 'Active'}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    {a.deleted_at ? (
                      <button type="button" className="gv-btn-secondary" disabled={busy} onClick={() => void restore(a.id)}>Restore</button>
                    ) : resetId === a.id ? (
                      <>
                        <input type="password" placeholder="New password" value={resetForm.newPassword} onChange={(e) => setResetForm({ ...resetForm, newPassword: e.target.value })} style={{ width: '10rem' }} />{' '}
                        <label style={{ display: 'inline-flex', gap: '0.3rem', alignItems: 'center' }}>
                          <input type="checkbox" checked={resetForm.resetTotp} onChange={(e) => setResetForm({ ...resetForm, resetTotp: e.target.checked })} /> Reset authenticator
                        </label>{' '}
                        <button type="button" className="gv-btn-secondary" disabled={busy || resetForm.newPassword.length < 8} onClick={() => void resetPassword(a.id)}>Confirm</button>{' '}
                        <button type="button" className="gv-btn-secondary" onClick={() => setResetId(null)}>Cancel</button>
                      </>
                    ) : deleteId === a.id ? (
                      <>
                        <input placeholder="Reason" value={deleteReason} onChange={(e) => setDeleteReason(e.target.value)} style={{ width: '10rem' }} />{' '}
                        <button type="button" className="gv-btn-secondary" disabled={busy} onClick={() => void deactivate(a.id)}>Confirm</button>{' '}
                        <button type="button" className="gv-btn-secondary" onClick={() => setDeleteId(null)}>Cancel</button>
                      </>
                    ) : (
                      <>
                        <button type="button" className="gv-btn-secondary" disabled={busy} onClick={() => { setResetId(a.id); setResetForm({ newPassword: '', resetTotp: false }); }}>Reset password</button>{' '}
                        <button type="button" className="gv-btn-secondary" disabled={busy} onClick={() => { setDeleteId(a.id); setDeleteReason(''); }}>Deactivate</button>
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
