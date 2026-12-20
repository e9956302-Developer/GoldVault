'use client';
import { ShortcutGuide } from '../page-shortcuts';
import { ContactInput } from '@/components/contact-input';
import { contactFieldErrors } from '@/lib/contact';
import { Fragment, useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';
import { ListExportButtons } from '@/components/list-export-buttons';
import { RecordTabs, type RecordTabKey } from '@/components/record-tabs';
import { SummaryStrip } from '@/components/summary-strip';
import {
  ActionButton, ConfirmAction, ConfirmDialog, DeletedBadge, DetailsDialog,
  InlineDeleteConfirm, ListEmpty, ListLoading, ShowDeletedToggle,
  StatusSwitch, ToneBadge,
} from '@/components/record-actions';
import { VaultWheel } from '@/components/vault-wheel';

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

function isToday(iso: string | null) {
  if (!iso) return false;
  const d = new Date(iso);
  const now = new Date();
  return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
}

function fmtWhen(iso: string | null) {
  if (!iso) return 'Never';
  return new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

export default function AdminAccountsPage() {
  // Live and deactivated (deleted) sets are both loaded so the summary
  // strip can show whole-set figures; the table shows one set at a time.
  const [liveAccounts, setLiveAccounts] = useState<AdminAccount[] | null>(null);
  const [deletedAccounts, setDeletedAccounts] = useState<AdminAccount[] | null>(null);
  const [showDeleted, setShowDeleted] = useState(false);
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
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
    try {
      const [live, deleted] = await Promise.all([
        api<AdminAccount[]>('/admin/accounts'),
        api<AdminAccount[]>('/admin/accounts?deleted=1'),
      ]);
      setLiveAccounts(live);
      setDeletedAccounts(deleted);
    } catch (err: any) { fail(err); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const accounts = showDeleted ? deletedAccounts : liveAccounts;
  // Deactivation is the soft delete on this page, so inactive rows are
  // exactly the deleted set; the strip cards switch set + filter together.
  const shownRows = (accounts ?? []).filter((a) =>
    statusFilter === 'active' ? !a.deleted_at : statusFilter === 'inactive' ? !!a.deleted_at : true);
  const pickStatus = (f: 'all' | 'active' | 'inactive') => {
    const next = f !== 'all' && statusFilter === f ? 'all' : f;
    setStatusFilter(next);
    setShowDeleted(next === 'inactive');
    setDetailsId(null);
  };

  const pager = useRecordPager(shownRows, (a) => [
    a.full_name, a.login_email, a.totp_enrolled ? 'Enrolled' : 'Not enrolled',
    a.deleted_at ? 'Deleted' : 'Active', fmtWhen(a.last_login_at),
  ].join(' '));

  async function create() {
    { const errs = contactFieldErrors(); if (errs.length) { setError(errs.join(' ')); return; } }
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
      setResetId(null); setResetForm({ newPassword: '', resetTotp: false }); setDetailsId(null);
      note(`Password reset. ${res.sessionsRevoked} session(s) revoked${res.totpReset ? '; authenticator cleared for re-enrollment' : ''}.`);
      await load();
    } catch (err: any) { fail(err); } finally { setBusy(false); }
  }

  async function deactivate(id: string) {
    if (!deleteReason.trim()) { fail(new Error('A reason is required to deactivate a SaaS Admin account.')); return; }
    setBusy(true);
    try {
      await api(`/admin/accounts/${id}`, { method: 'DELETE', body: JSON.stringify({ reason: deleteReason.trim() }) });
      setDeleteId(null); setDeleteReason(''); setDetailsId(null);
      note('SaaS Admin account deactivated.');
      await load();
    } catch (err: any) { fail(err); } finally { setBusy(false); }
  }

  async function restore(id: string) {
    setBusy(true);
    try {
      await api(`/admin/accounts/${id}/restore`, { method: 'POST', body: '{}' });
      setRestoreId(null); setDetailsId(null);
      note('SaaS Admin account restored.');
      await load();
    } catch (err: any) { fail(err); } finally { setBusy(false); }
  }

  // The record's action set (Details excluded), rendered identically
  // in the table row and in the Details pop-up footer.
  function accountActions(a: AdminAccount) {
    return (
      <>
        {!a.deleted_at && (
          <>
            <ActionButton action="resetPassword" disabled={busy} onClick={() => { setResetId(a.id); setResetForm({ newPassword: '', resetTotp: false }); setDeleteId(null); }}>
              Reset password
            </ActionButton>
            <ActionButton action="deactivate" disabled={busy} onClick={() => { setDeleteId(a.id); setDeleteReason(''); setResetId(null); }}>
              Deactivate
            </ActionButton>
          </>
        )}
        {a.deleted_at && (
          <ActionButton action="restore" disabled={busy} onClick={() => setRestoreId(a.id)}>
            Restore
          </ActionButton>
        )}
      </>
    );
  }

  const detailsAccount = detailsId ? (accounts ?? []).find((a) => a.id === detailsId) ?? null : null;

  return (
    <div>
      {error && <p className="gv-error">{error}</p>}
      {notice && <p data-gv-success className="gv-notice">{notice}</p>}

      <ShortcutGuide tab={tab} setTab={setTab} />
      <RecordTabs
        createLabel="Create New SaaS Admin Account"
        existingLabel={`Existing SaaS Admin Accounts${accounts ? ` (${accounts.length})` : ''}`}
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
            <ContactInput kind="email" label="Email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          </div>
          <div className="gv-field">
            <label>Password</label>
            <input type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
          </div>
        </div>
        <button type="button" className="gv-btn" style={{ width: 'auto' }} disabled={busy || !form.name.trim() || !form.email.trim() || form.password.length < 8} onClick={() => void create()}>
          Create SaaS Admin account
        </button>
      </div>
      )}

      {tab === 'existing' && (
      <>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: '0.75rem', flexWrap: 'wrap' }}>
        <h3 className="gv-visually-hidden">{showDeleted ? 'Deleted SaaS Admin accounts' : 'Existing SaaS Admin accounts'}</h3>
        <span style={{ flex: 1 }} />
        <ShowDeletedToggle
          showDeleted={showDeleted}
          noun="SaaS Admin accounts"
          onToggle={() => {
            setShowDeleted((value) => !value);
            setStatusFilter('all');
            setDeleteId(null);
            setDeleteReason('');
            setResetId(null);
            setRestoreId(null);
            setDetailsId(null);
          }}
        />
      </div>

      {!(error && liveAccounts === null) && (
        <SummaryStrip
          loading={liveAccounts === null || deletedAccounts === null}
          items={[
            { label: 'Total accounts', value: (liveAccounts ?? []).length, tone: 'details', onClick: () => pickStatus('all'), active: statusFilter === 'all' && !showDeleted },
            { label: 'Active', value: (liveAccounts ?? []).filter((a) => !a.deleted_at).length, tone: 'activate', onClick: () => pickStatus('active'), active: statusFilter === 'active' },
            { label: 'Inactive', value: (deletedAccounts ?? []).length, tone: 'suspend', onClick: () => pickStatus('inactive'), active: statusFilter === 'inactive' },
            { label: 'Authenticator enrolled', value: (liveAccounts ?? []).filter((a) => a.totp_enrolled).length, tone: 'permissions' },
            { label: 'Last login today', value: (liveAccounts ?? []).filter((a) => isToday(a.last_login_at)).length, tone: 'history' },
            ...(showDeleted && (deletedAccounts ?? []).length > 0
              ? [{ label: 'Deleted', value: (deletedAccounts ?? []).length, tone: 'delete' as const }]
              : []),
          ]}
        />
      )}

      {accounts === null && <ListLoading />}
      {accounts && shownRows.length === 0 && (
        <ListEmpty>{showDeleted ? 'No deleted SaaS Admin accounts.' : 'No SaaS Admin accounts.'}</ListEmpty>
      )}
      {accounts && shownRows.length > 0 && (
        <>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem 0.75rem', alignItems: 'center' }}>
          <div style={{ flex: '1 1 16rem', minWidth: 0 }}>
            <RecordPagerBar pager={pager} noun="SaaS Admin accounts" />
          </div>
          <ListExportButtons
            title={showDeleted ? 'Deleted SaaS Admin Accounts' : 'Existing SaaS Admin Accounts'}
            rows={pager.filteredRows}
            criteria={[
              pager.query && `Search: "${pager.query}"`,
              statusFilter !== 'all' && `Status: ${statusFilter === 'active' ? 'Active' : 'Inactive'}`,
            ].filter(Boolean).join(' · ') || undefined}
            columns={[
              { header: 'SaaS Admin Account', value: (a) => `${a.full_name} (${a.login_email})`, width: 36 },
              { header: 'Status', value: (a) => (a.deleted_at ? 'Deleted' : 'Active'), width: 14 },
              { header: 'Authenticator', value: (a) => (a.totp_enrolled ? 'Enrolled' : 'Not enrolled'), width: 18 },
              { header: 'Last sign-in', value: (a) => a.last_login_at ?? 'Never', kind: 'date', width: 16 },
            ]}
          />
        </div>
        <div className="gv-table-wrap gv-actions-single-row">
          <table className="gv-table" style={{ width: '100%' }}>
            <thead>
              <tr><th>SaaS Admin Account</th><th>Status</th><th>Authenticator</th><th>Last sign-in</th><th>Action</th></tr>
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
                          reasonLabel="Reason for deactivating this SaaS Admin account"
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
                          <div className="gv-dialog-actions">
                            <ActionButton action="cancel" onClick={() => setResetId(null)}>
                              Cancel
                            </ActionButton>
                            <ActionButton action="resetPassword" disabled={busy || resetForm.newPassword.length < 8} onClick={() => void resetPassword(a.id)}>
                              {busy ? <><VaultWheel size="sm" /> Resetting…</> : 'Confirm'}
                            </ActionButton>
                          </div>
                        </ConfirmDialog>
                      ) : (
                        <>
                          <ActionButton action="details" onClick={() => setDetailsId(a.id)}>
                            Details
                          </ActionButton>
                          {accountActions(a)}
                          {restoreId === a.id && a.deleted_at && (
                            <ConfirmAction
                              title="Restore SaaS Admin account"
                              impact={`Restore ${a.full_name} (${a.login_email}) — deleted ${fmtWhen(a.deleted_at)}. This SaaS Admin sign-in works again.`}
                              confirmLabel="Restore"
                              busyLabel="Restoring…"
                              busy={busy}
                              onConfirm={() => void restore(a.id)}
                              onCancel={() => setRestoreId(null)}
                            />
                          )}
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
      {detailsAccount && (
        <DetailsDialog
          title={detailsAccount.full_name}
          badge={detailsAccount.deleted_at ? <DeletedBadge /> : <ToneBadge tone="ok">Active</ToneBadge>}
          onClose={() => setDetailsId(null)}
          actions={accountActions(detailsAccount)}
        >
          <div style={{ display: 'flex', gap: '0.5rem 1.25rem', flexWrap: 'wrap' }}>
            <span><span className="gv-muted">Role: </span>SaaS Admin</span>
            <span><span className="gv-muted">Email: </span>{detailsAccount.login_email}</span>
            <span><span className="gv-muted">Authenticator: </span>{detailsAccount.totp_enrolled ? 'Enrolled' : 'Not enrolled'}</span>
            <span><span className="gv-muted">Recovery codes left: </span>{detailsAccount.recovery_codes_left}</span>
            <span><span className="gv-muted">Last sign-in: </span>{fmtWhen(detailsAccount.last_login_at)}</span>
            <span><span className="gv-muted">Created: </span>{new Date(detailsAccount.created_at).toLocaleDateString()}</span>
            {detailsAccount.deleted_at && (
              <span><span className="gv-muted">Deleted: </span>{fmtWhen(detailsAccount.deleted_at)}</span>
            )}
          </div>
        </DetailsDialog>
      )}
    </div>
  );
}
