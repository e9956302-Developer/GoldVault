'use client';
import { Fragment, useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';
import { RecordTabs, type RecordTabKey } from '@/components/record-tabs';
import {
  ACTION_COLORS, ActionButton, ConfirmAction, ConfirmDialog, DeletedBadge, DetailsRow, IconEye,
  IconPencil, IconRestore, IconTrash, InlineDeleteConfirm, ListEmpty, ListLoading, ShowDeletedToggle,
  StatusSwitch, useEscapeClose,
} from '@/components/record-actions';

// SaaS Admin accounts (three-part structure Part 1; REQ-140): the platform's
// own admin accounts — create, reset password / authenticator, deactivate
// (soft delete) and restore. MFA setup is the standard first-login TOTP
// enrollment; resetting an authenticator clears it for re-enrollment.
// Existing panel follows the Existing Plans pattern (owner, 10 Dec 2026).

interface AdminAccount {
  id: string; full_name: string; login_email: string; created_at: string;
  deleted_at: string | null; totp_enrolled: boolean;
  last_login_at: string | null; recovery_codes_left: number;
}

function fmtWhen(iso: string | null) {
  if (!iso) return 'Never';
  return new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

export default function AdminAccountsPage() {
  const [accounts, setAccounts] = useState<AdminAccount[] | null>(null);
  const [showDeleted, setShowDeleted] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [resetId, setResetId] = useState<string | null>(null);
  const [resetForm, setResetForm] = useState({ newPassword: '', resetTotp: false });
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [deleteReason, setDeleteReason] = useState('');
  const [restoreId, setRestoreId] = useState<string | null>(null);
  const [detailsId, setDetailsId] = useState<string | null>(null);
  const [tab, setTab] = useState<RecordTabKey>('existing');

  const fail = (err: any) => { setError(err.message ?? String(err)); setNotice(''); };
  const note = (msg: string) => { setNotice(msg); setError(''); };

  const load = useCallback(async () => {
    try { setAccounts(await api<AdminAccount[]>(`/admin/accounts${showDeleted ? '?deleted=1' : ''}`)); }
    catch (err: any) { fail(err); }
  }, [showDeleted]);
  useEffect(() => { void load(); }, [load]);

  // Confirmatory actions open pop-up windows (rule 14) which handle
  // their own Escape; only the Details expansion needs this hook.
  useEscapeClose(detailsId !== null, () => setDetailsId(null));

  const pager = useRecordPager(accounts ?? [], (a) => [
    a.full_name, a.login_email, a.totp_enrolled ? 'Enrolled' : 'Not enrolled',
    a.deleted_at ? 'Deleted' : 'Active', fmtWhen(a.last_login_at),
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
      setRestoreId(null);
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
      <div style={{ display: 'flex', alignItems: 'baseline', gap: '0.75rem', flexWrap: 'wrap' }}>
        <h3>{showDeleted ? 'Deleted accounts' : 'Existing accounts'}</h3>
        <span style={{ flex: 1 }} />
        <ShowDeletedToggle
          showDeleted={showDeleted}
          noun="accounts"
          onToggle={() => {
            setShowDeleted((value) => !value);
            setDeleteId(null);
            setDeleteReason('');
            setResetId(null);
            setRestoreId(null);
            setDetailsId(null);
          }}
        />
      </div>

      {accounts === null && <ListLoading />}
      {accounts && accounts.length === 0 && (
        <ListEmpty>{showDeleted ? 'No deleted accounts.' : 'No SaaS Admin accounts.'}</ListEmpty>
      )}
      {accounts && accounts.length > 0 && (
        <>
        <RecordPagerBar pager={pager} noun="accounts" />
        <div className="gv-table-wrap">
          <table className="gv-table" style={{ width: '100%' }}>
            <thead>
              <tr><th>Account</th><th>Status</th><th>Authenticator</th><th>Last sign-in</th><th>Action</th></tr>
            </thead>
            <tbody>
              {pager.pageRows.map((a) => (
                <Fragment key={a.id}>
                  <tr>
                    <td>
                      <strong>{a.full_name}</strong>
                      <div className="gv-muted">{a.login_email}</div>
                    </td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      {a.deleted_at ? (
                        <DeletedBadge />
                      ) : (
                        <StatusSwitch
                          checked
                          ariaLabel={`${a.full_name} active`}
                          disabled={busy}
                          onToggle={() => { setDeleteId(a.id); setDeleteReason(''); setResetId(null); }}
                        />
                      )}
                    </td>
                    <td>{a.totp_enrolled ? 'Enrolled' : 'Not enrolled'}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>{fmtWhen(a.last_login_at)}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      {deleteId === a.id && !a.deleted_at ? (
                        <InlineDeleteConfirm
                          impact={`Deactivating ${a.full_name} (${a.login_email}) blocks this SaaS Admin sign-in. The account can be restored from Show deleted.`}
                          reason={deleteReason}
                          onReasonChange={setDeleteReason}
                          onConfirm={() => void deactivate(a.id)}
                          onCancel={() => { setDeleteId(null); setDeleteReason(''); }}
                          busy={busy}
                          confirmLabel="Deactivate"
                          busyLabel="Deactivating…"
                          reasonLabel="Reason for deactivating this account"
                        />
                      ) : resetId === a.id && !a.deleted_at ? (
                        <ConfirmDialog title={`Reset password — ${a.full_name}`} onCancel={() => setResetId(null)}>
                          <p style={{ margin: '0 0 0.7rem' }}>
                            Set a new password for {a.full_name} ({a.login_email}). All live sessions for this account are signed out.
                          </p>
                          <input
                            type="password"
                            placeholder="New password"
                            aria-label={`New password for ${a.full_name}`}
                            value={resetForm.newPassword}
                            onChange={(e) => setResetForm({ ...resetForm, newPassword: e.target.value })}
                            style={{ width: '100%', marginBottom: '0.45rem' }}
                          />
                          <label style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', marginBottom: '0.9rem' }}>
                            <input type="checkbox" checked={resetForm.resetTotp} onChange={(e) => setResetForm({ ...resetForm, resetTotp: e.target.checked })} />
                            Reset authenticator
                          </label>
                          <div style={{ display: 'flex', gap: '0.6rem', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                            <ActionButton color={ACTION_COLORS.cancel} onClick={() => setResetId(null)}>
                              Cancel
                            </ActionButton>
                            <ActionButton color={ACTION_COLORS.confirm} disabled={busy || resetForm.newPassword.length < 8} onClick={() => void resetPassword(a.id)}>
                              {busy ? 'Resetting…' : 'Confirm'}
                            </ActionButton>
                          </div>
                        </ConfirmDialog>
                      ) : (
                        <>
                          <ActionButton color={ACTION_COLORS.details} onClick={() => setDetailsId(detailsId === a.id ? null : a.id)}>
                            <IconEye />
                            {detailsId === a.id ? 'Close' : 'Details'}
                          </ActionButton>
                          {!a.deleted_at && (
                            <>
                              <ActionButton color={ACTION_COLORS.edit} disabled={busy} onClick={() => { setResetId(a.id); setResetForm({ newPassword: '', resetTotp: false }); setDeleteId(null); }}>
                                <IconPencil />
                                Reset password
                              </ActionButton>
                              <ActionButton color={ACTION_COLORS.delete} disabled={busy} onClick={() => { setDeleteId(a.id); setDeleteReason(''); setResetId(null); }}>
                                <IconTrash />
                                Deactivate
                              </ActionButton>
                            </>
                          )}
                          {a.deleted_at && (
                            <ActionButton color={ACTION_COLORS.restore} disabled={busy} onClick={() => setRestoreId(a.id)}>
                              <IconRestore />
                              Restore
                            </ActionButton>
                          )}
                          {restoreId === a.id && a.deleted_at && (
                            <ConfirmAction
                              title="Restore account"
                              impact={`Restore ${a.full_name} (${a.login_email}) — deleted ${fmtWhen(a.deleted_at)}. This SaaS Admin sign-in works again.`}
                              confirmLabel="Restore"
                              busyLabel="Restoring…"
                              confirmColor={ACTION_COLORS.restore}
                              busy={busy}
                              onConfirm={() => void restore(a.id)}
                              onCancel={() => setRestoreId(null)}
                            />
                          )}
                        </>
                      )}
                    </td>
                  </tr>
                  {detailsId === a.id && (
                    <DetailsRow colSpan={5}>
                      <div style={{ display: 'flex', gap: '0.5rem 1.25rem', flexWrap: 'wrap' }}>
                        <span><span className="gv-muted">Role: </span>SaaS Admin</span>
                        <span><span className="gv-muted">Email: </span>{a.login_email}</span>
                        <span><span className="gv-muted">Authenticator: </span>{a.totp_enrolled ? 'Enrolled' : 'Not enrolled'}</span>
                        <span><span className="gv-muted">Recovery codes left: </span>{a.recovery_codes_left}</span>
                        <span><span className="gv-muted">Last sign-in: </span>{fmtWhen(a.last_login_at)}</span>
                        <span><span className="gv-muted">Created: </span>{new Date(a.created_at).toLocaleDateString()}</span>
                        {a.deleted_at && (
                          <span><span className="gv-muted">Deleted: </span>{fmtWhen(a.deleted_at)}</span>
                        )}
                      </div>
                    </DetailsRow>
                  )}
                </Fragment>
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
