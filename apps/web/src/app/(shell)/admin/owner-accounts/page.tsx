'use client';
import { ShortcutGuide } from '../page-shortcuts';
import { LockedInput } from '@/components/locked-input';
import { ContactInput } from '@/components/contact-input';
import { contactFieldErrors } from '@/lib/contact';
import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';
import { ListExportButtons } from '@/components/list-export-buttons';
import { RecordTabs, type RecordTabKey } from '@/components/record-tabs';
import {
  ActionButton, ActionStack, ConfirmAction, ConfirmDialog, DeletedBadge, DetailsDialog,
  InlineDeleteConfirm, ListEmpty, ListLoading, ShowDeletedToggle, ToneBadge,
} from '@/components/record-actions';
import { CompanyPicker, type CompanyOption } from '@/components/company-picker';
import { SummaryStrip } from '@/components/summary-strip';
import { VaultWheel } from '@/components/vault-wheel';

// SaaS Admin portal — Owner Accounts (owner plan, 11 Dec 2026): the
// single home for company Owner (Company Admin) account work — add an
// Owner to an existing company, edit, reset password / authenticator
// as separate deliberate actions, suspend/reactivate, delete/restore.
// Companies → Details keeps only a read-only owners summary linking
// here; Create New Company keeps first-Owner creation as the one
// exception. Access is enforced server-side (platform-only endpoints)
// and by the shell route guard (/admin/* is SaaS Admin only).

interface OwnerAccount {
  id: string;
  name: string;
  email: string | null;
  companyId: string;
  companyName: string;
  isActive: boolean;
  totpEnrolled: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  deletedAt: string | null;
  deleteReason: string | null;
  sessionsCount: number;
}

type OwnerActionKind = 'resetPassword' | 'resetAuthenticator' | 'suspend' | 'reactivate' | 'delete' | 'restore';

function fmtDate(v: string | null | undefined): string {
  if (!v) return '—';
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleDateString();
}

function isToday(iso: string | null) {
  if (!iso) return false;
  const d = new Date(iso);
  const now = new Date();
  return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
}

function fmtDateTime(v: string | null | undefined): string {
  if (!v) return '—';
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleString();
}

/** Suggested temporary password: readable, unambiguous characters. */
function suggestPassword(): string {
  const letters = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ';
  const digits = '23456789';
  const all = letters + digits;
  const pick = (set: string) => set[crypto.getRandomValues(new Uint32Array(1))[0] % set.length];
  let out = '';
  for (let i = 0; i < 10; i += 1) out += pick(all);
  return `Gv-${out}${pick(digits)}`;
}

export default function AdminOwnerAccountsPage() {
  const [tab, setTab] = useState<RecordTabKey>('existing');
  const [owners, setOwners] = useState<OwnerAccount[] | null>(null);
  const [deletedOwners, setDeletedOwners] = useState<OwnerAccount[] | null>(null);
  const [companies, setCompanies] = useState<CompanyOption[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  // Company filter ('' = all companies), remembered in ?company=<id>.
  const [filterCompanyId, setFilterCompanyId] = useState('');
  const [showDeleted, setShowDeleted] = useState(false);
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [deletedLoadFailed, setDeletedLoadFailed] = useState(false);
  const [detailsId, setDetailsId] = useState<string | null>(null);

  // Create form.
  const [createCompanyId, setCreateCompanyId] = useState('');
  const [createName, setCreateName] = useState('');
  const [createEmail, setCreateEmail] = useState('');
  const [createPassword, setCreatePassword] = useState('');

  // Edit form (first tab relabelled).
  const [editing, setEditing] = useState<OwnerAccount | null>(null);
  const [editName, setEditName] = useState('');
  const [editEmail, setEditEmail] = useState('');

  // Rule 14 action pop-ups + one-time result (temporary password).
  const [action, setAction] = useState<{ kind: OwnerActionKind; owner: OwnerAccount } | null>(null);
  const [reason, setReason] = useState('');
  const [actionError, setActionError] = useState('');
  const [result, setResult] = useState<{ title: string; lines: string[] } | null>(null);

  const load = useCallback(async () => {
    try {
      const [os, cs] = await Promise.all([
        api<OwnerAccount[]>('/admin/owner-accounts'),
        api<CompanyOption[]>('/admin/companies'),
      ]);
      setOwners(os);
      setCompanies(cs.map((c) => ({ id: c.id, name: c.name })));
    } catch (err: any) {
      setError(err.message);
    }
  }, []);

  const loadDeleted = useCallback(async () => {
    try {
      setDeletedOwners(await api<OwnerAccount[]>('/admin/owner-accounts?deleted=1'));
      setDeletedLoadFailed(false);
    } catch (err: any) {
      setError(err.message);
      setDeletedLoadFailed(true);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);
  // Deleted set loads up front so the summary strip's inactive/deleted
  // figures are whole-set, not only known after toggling Show deleted.
  useEffect(() => { void loadDeleted(); }, [loadDeleted]);
  useEffect(() => { setCreatePassword((v) => v || suggestPassword()); }, []);

  // Deep link: ?company=<id> preselects the filter (and the create form).
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('company');
    if (id) {
      setFilterCompanyId(id);
      setCreateCompanyId(id);
    }
  }, []);

  function changeFilter(id: string) {
    setFilterCompanyId(id);
    setDetailsId(null);
    const url = new URL(window.location.href);
    if (id) url.searchParams.set('company', id);
    else url.searchParams.delete('company');
    window.history.replaceState(null, '', url.toString());
    if (id) setCreateCompanyId(id);
  }

  const shownOwners = useMemo(() => {
    const rows = showDeleted ? deletedOwners : owners;
    if (!rows) return null;
    return filterCompanyId ? rows.filter((o) => o.companyId === filterCompanyId) : rows;
  }, [showDeleted, deletedOwners, owners, filterCompanyId]);

  // Summary figures scope to the company filter, same as the table.
  const scopedLive = (owners ?? []).filter((o) => !filterCompanyId || o.companyId === filterCompanyId);
  const scopedDeleted = (deletedOwners ?? []).filter((o) => !filterCompanyId || o.companyId === filterCompanyId);
  const filteredRows = (shownOwners ?? []).filter((o) =>
    showDeleted || statusFilter === 'all' ? true : statusFilter === 'active' ? o.isActive : !o.isActive);
  const pickStatus = (f: 'all' | 'active' | 'inactive') => {
    setStatusFilter(f !== 'all' && statusFilter === f ? 'all' : f);
    setShowDeleted(false);
    setDetailsId(null);
  };

  const pager = useRecordPager(filteredRows, (o) => [
    o.name, o.email ?? '', o.companyName,
    o.isActive ? 'Active' : 'Inactive',
    o.totpEnrolled ? 'authenticator enrolled' : 'authenticator not enrolled',
    o.deleteReason ?? '',
  ].join(' '));

  async function refresh() {
    await load();
    await loadDeleted();
  }

  function openAction(kind: OwnerActionKind, owner: OwnerAccount) {
    setError('');
    setActionError('');
    setReason('');
    setAction({ kind, owner });
  }

  async function doAction() {
    if (!action) return;
    const { kind, owner } = action;
    setBusy(true);
    setError('');
    setActionError('');
    setNotice('');
    try {
      if (kind === 'resetPassword') {
        const res = await api<{ temporaryPassword: string; sessionsRevoked: number }>(
          `/admin/owner-accounts/${owner.id}/reset-password`, { method: 'POST', body: '{}' });
        setResult({
          title: `Password reset — ${owner.name}`,
          lines: [
            `${owner.name} (${owner.email ?? ''}) · ${owner.companyName}`,
            `Temporary password: ${res.temporaryPassword}`,
            'Shown once — hand it to the Owner now.',
            `${res.sessionsRevoked} live session(s) were signed out.`,
          ],
        });
      } else if (kind === 'resetAuthenticator') {
        const res = await api<{ sessionsRevoked: number }>(
          `/admin/owner-accounts/${owner.id}/reset-authenticator`, { method: 'POST', body: '{}' });
        setNotice(`Authenticator reset for ${owner.name} — they re-enrol on next sign-in. ${res.sessionsRevoked} live session(s) were signed out.`);
      } else if (kind === 'suspend') {
        const res = await api<{ sessionsRevoked: number }>(
          `/admin/owner-accounts/${owner.id}/suspend`,
          { method: 'POST', body: JSON.stringify(reason.trim() ? { reason: reason.trim() } : {}) });
        setNotice(`${owner.name}'s account suspended — they cannot sign in. ${res.sessionsRevoked} live session(s) were signed out. Company data, branches and subscriptions are untouched.`);
      } else if (kind === 'reactivate') {
        await api(`/admin/owner-accounts/${owner.id}/reactivate`, { method: 'POST', body: '{}' });
        setNotice(`${owner.name}'s account reactivated — they can sign in again.`);
      } else if (kind === 'delete') {
        await api(`/admin/owner-accounts/${owner.id}`, { method: 'DELETE', body: JSON.stringify({ reason: reason.trim() }) });
        setNotice(`Owner account ${owner.name} (${owner.email ?? ''}) deleted. It can be restored from Show deleted.`);
      } else if (kind === 'restore') {
        await api(`/admin/owner-accounts/${owner.id}/restore`, { method: 'POST', body: '{}' });
        setNotice(`Owner account ${owner.name} (${owner.email ?? ''}) restored.`);
      }
      setAction(null);
      setDetailsId(null);
      await refresh();
    } catch (err: any) {
      // Guard-rail refusals (last active Owner) are shown plainly,
      // inside the pop-up where the operator is looking.
      setActionError(err.message);
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const emailTaken = (email: string, exceptId?: string) => {
    const e = email.trim().toLowerCase();
    return e !== '' && (owners ?? []).some(
      (o) => o.id !== exceptId && (o.email ?? '').trim().toLowerCase() === e,
    );
  };
  const createEmailTaken = emailTaken(createEmail);
  const editEmailTaken = editing !== null && emailTaken(editEmail, editing.id);

  async function createOwner(e: React.FormEvent) {
    e.preventDefault();
    { const errs = contactFieldErrors(); if (errs.length) { setError(errs.join(' ')); return; } }
    if (!createCompanyId) { setError('Select a company.'); return; }
    if (!createName.trim()) { setError('Full name is required.'); return; }
    if (!createEmail.trim()) { setError('Email is required.'); return; }
    if (createEmailTaken) { setError('A login account with this email already exists.'); return; }
    if (createPassword.trim().length < 8) { setError('Temporary password must be at least 8 characters.'); return; }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await api<{ name: string; email: string; companyName: string; temporaryPassword: string }>(
        `/admin/companies/${createCompanyId}/owners`,
        {
          method: 'POST',
          body: JSON.stringify({
            name: createName.trim(),
            email: createEmail.trim(),
            temporaryPassword: createPassword.trim(),
          }),
        },
      );
      setResult({
        title: `Owner account created — ${res.name}`,
        lines: [
          `${res.name} (${res.email}) · ${res.companyName}`,
          `Temporary password: ${res.temporaryPassword}`,
          'Shown once — hand it to the Owner now.',
        ],
      });
      setCreateName('');
      setCreateEmail('');
      setCreatePassword(suggestPassword());
      await load();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  function openEdit(owner: OwnerAccount) {
    setDetailsId(null);
    setEditing(owner);
    setEditName(owner.name);
    setEditEmail(owner.email ?? '');
    setError('');
    setTab('create');
  }

  async function saveEdit(e: React.FormEvent) {
    e.preventDefault();
    { const errs = contactFieldErrors(); if (errs.length) { setError(errs.join(' ')); return; } }
    if (!editing) return;
    if (!editName.trim()) { setError('Full name is required.'); return; }
    if (!editEmail.trim()) { setError('Email is required.'); return; }
    if (editEmailTaken) { setError('A login account with this email already exists.'); return; }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api(`/admin/owner-accounts/${editing.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ name: editName.trim(), email: editEmail.trim() }),
      });
      setNotice(`Owner account ${editName.trim()} (${editEmail.trim()}) saved.`);
      setEditing(null);
      setTab('existing');
      await refresh();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  // The record's action set (Details excluded), rendered identically
  // in the table row and in the Details pop-up footer.
  function ownerActions(o: OwnerAccount) {
    if (showDeleted) {
      return (
        <ActionButton action="restore" disabled={busy} onClick={() => openAction('restore', o)}>
          Restore
        </ActionButton>
      );
    }
    return (
      <>
        <ActionButton action="edit" disabled={busy} onClick={() => openEdit(o)}>Edit</ActionButton>
        <ActionButton action="resetPassword" disabled={busy} onClick={() => openAction('resetPassword', o)}>
          Reset password
        </ActionButton>
        <ActionButton action="resetAuthenticator" disabled={busy} onClick={() => openAction('resetAuthenticator', o)}>
          Reset authenticator
        </ActionButton>
        {o.isActive
          ? (
            <ActionButton action="suspend" disabled={busy} onClick={() => openAction('suspend', o)}>
              Suspend account
            </ActionButton>
          )
          : (
            <ActionButton action="reactivate" disabled={busy} onClick={() => openAction('reactivate', o)}>
              Reactivate
            </ActionButton>
          )}
        <ActionButton action="delete" disabled={busy} onClick={() => openAction('delete', o)}>
          Delete
        </ActionButton>
      </>
    );
  }

  const detailsOwner = detailsId ? (shownOwners ?? []).find((o) => o.id === detailsId) ?? null : null;
  const statusBadge = (o: OwnerAccount) => (showDeleted
    ? <DeletedBadge />
    : o.isActive
      ? <ToneBadge tone="ok">Active</ToneBadge>
      : <ToneBadge tone="muted">Inactive</ToneBadge>);

  return (
    <div>
      {error && <p className="gv-error">{error}</p>}
      {notice && <p data-gv-success style={{ color: 'var(--gv-accent)', margin: '0.5rem 0' }}>{notice}</p>}

      <ShortcutGuide tab={tab} setTab={setTab} />
      <RecordTabs
        createLabel={editing ? 'Edit Owner Account' : 'Create New Owner Account'}
        existingLabel={`Existing Owner Accounts${shownOwners ? ` (${shownOwners.length})` : ''}`}
        active={tab}
        onChange={(t) => { setTab(t); if (t === 'existing') setEditing(null); }}
      />

      {tab === 'create' && !editing && (
        <div className="gv-card" style={{ padding: '1rem', marginBottom: '1.25rem' }}>
          <form onSubmit={createOwner} noValidate>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(16rem, 100%), 1fr))', gap: '0.85rem 1rem' }}>
              <CompanyPicker label="Company" value={createCompanyId} options={companies} onChange={setCreateCompanyId} />
              <div className="gv-field" style={{ marginBottom: 0 }}>
                <label>Full name</label>
                <input required value={createName} onChange={(e) => setCreateName(e.target.value)} placeholder="e.g. Ahmed Raza" />
              </div>
              <div className="gv-field" style={{ marginBottom: 0 }}>
                <label>Email</label>
                <ContactInput kind="email" label="Email" required value={createEmail} onChange={(e) => setCreateEmail(e.target.value)} />
                {createEmailTaken && (
                  <span className="gv-error">A login account with this email already exists.</span>
                )}
              </div>
              <div className="gv-field" style={{ marginBottom: 0 }}>
                <label>Temporary password</label>
                <span style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                  <input
                    required
                    minLength={8}
                    value={createPassword}
                    onChange={(e) => setCreatePassword(e.target.value)}
                    aria-label="Temporary password"
                    style={{ flex: '1 1 10rem', minWidth: 0 }}
                  />
                  <button type="button" className="gv-btn-secondary" onClick={() => setCreatePassword(suggestPassword())}>
                    Generate
                  </button>
                </span>
              </div>
            </div>
            <button className="gv-btn" type="submit" disabled={busy || !createCompanyId || createEmailTaken} style={{ width: 'auto', marginTop: '0.85rem' }}>
              {busy ? <><VaultWheel size="sm" /> Creating…</> : 'Create Owner account'}
            </button>
          </form>
        </div>
      )}

      {tab === 'create' && editing && (
        <div className="gv-card" style={{ padding: '1rem', marginBottom: '1.25rem' }}>
          <form onSubmit={saveEdit} noValidate>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(16rem, 100%), 1fr))', gap: '0.85rem 1rem' }}>
              <div className="gv-field" style={{ marginBottom: 0 }}>
                <label>Company</label>
                <LockedInput value={editing.companyName} aria-label="Company" />
              </div>
              <div className="gv-field" style={{ marginBottom: 0 }}>
                <label>Full name</label>
                <input required value={editName} onChange={(e) => setEditName(e.target.value)} />
              </div>
              <div className="gv-field" style={{ marginBottom: 0 }}>
                <label>Email</label>
                <ContactInput kind="email" label="Email" required value={editEmail} onChange={(e) => setEditEmail(e.target.value)} />
                {editEmailTaken && (
                  <span className="gv-error">A login account with this email already exists.</span>
                )}
              </div>
            </div>
            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginTop: '0.85rem' }}>
              <button className="gv-btn" type="submit" disabled={busy || editEmailTaken} style={{ width: 'auto' }}>
                {busy ? <><VaultWheel size="sm" /> Saving…</> : 'Save Owner account'}
              </button>
              <button type="button" className="gv-btn-secondary" onClick={() => { setEditing(null); setTab('existing'); }}>Cancel</button>
            </div>
          </form>
        </div>
      )}

      {tab === 'existing' && (
        <>
          <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'flex-end', flexWrap: 'wrap', marginBottom: '1rem' }}>
            <CompanyPicker label="Company" value={filterCompanyId} options={companies} onChange={changeFilter} allLabel="All companies" />
            <span style={{ flex: 1 }} />
            <ShowDeletedToggle
              showDeleted={showDeleted}
              noun="Owner accounts"
              onToggle={() => { setShowDeleted((v) => !v); setStatusFilter('all'); setDetailsId(null); }}
            />
          </div>

          {!(deletedLoadFailed || (error && owners === null)) && (
            <SummaryStrip
              loading={owners === null || deletedOwners === null}
              items={[
                { label: 'Total accounts', value: scopedLive.length, tone: 'details', onClick: () => pickStatus('all'), active: statusFilter === 'all' && !showDeleted },
                { label: 'Active', value: scopedLive.filter((o) => o.isActive).length, tone: 'activate', onClick: () => pickStatus('active'), active: statusFilter === 'active' },
                { label: 'Inactive', value: scopedLive.filter((o) => !o.isActive).length, tone: 'suspend', onClick: () => pickStatus('inactive'), active: statusFilter === 'inactive' },
                { label: 'Authenticator enrolled', value: scopedLive.filter((o) => o.totpEnrolled).length, tone: 'permissions' },
                { label: 'Last login today', value: scopedLive.filter((o) => isToday(o.lastLoginAt)).length, tone: 'history' },
                ...(showDeleted && scopedDeleted.length > 0
                  ? [{ label: 'Deleted', value: scopedDeleted.length, tone: 'delete' as const }]
                  : []),
              ]}
            />
          )}

          {shownOwners === null && <ListLoading />}
          {shownOwners !== null && filteredRows.length === 0 && (
            <ListEmpty>{showDeleted ? 'No deleted Owner accounts.' : statusFilter === 'active' ? 'No active Owner accounts.' : statusFilter === 'inactive' ? 'No inactive Owner accounts.' : 'No Owner accounts.'}</ListEmpty>
          )}
          {shownOwners !== null && filteredRows.length > 0 && (
            <>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem 0.75rem', alignItems: 'center' }}>
                <div style={{ flex: '1 1 16rem', minWidth: 0 }}>
                  <RecordPagerBar pager={pager} noun="Owner accounts" />
                </div>
                <ListExportButtons
                  title={showDeleted ? 'Deleted Owner Accounts' : 'Existing Owner Accounts'}
                  rows={pager.filteredRows}
                  criteria={[
                    pager.query && `Search: "${pager.query}"`,
                    filterCompanyId && `Company: ${companies.find((c) => c.id === filterCompanyId)?.name ?? filterCompanyId}`,
                    !showDeleted && statusFilter !== 'all' && `Status: ${statusFilter === 'active' ? 'Active' : 'Inactive'}`,
                  ].filter(Boolean).join(' · ') || undefined}
                  columns={[
                    { header: 'Owner', value: (o) => (o.email ? `${o.name} (${o.email})` : o.name), width: 36 },
                    { header: 'Company', value: (o) => o.companyName, width: 28 },
                    { header: 'Status', value: (o) => `${o.deletedAt ? 'Deleted' : o.isActive ? 'Active' : 'Inactive'} · ${o.totpEnrolled ? 'Authenticator enrolled' : 'Authenticator not enrolled'}`, width: 36 },
                    { header: 'Last login', value: (o) => o.lastLoginAt ?? 'Never', kind: 'date', width: 16 },
                    { header: 'Created', value: (o) => o.createdAt, kind: 'date', width: 16 },
                  ]}
                />
              </div>
              <div className="gv-table-wrap">
                <table className="gv-table" style={{ width: '100%' }}>
                  <thead>
                    <tr>
                      <th>Owner</th><th>Company</th><th>Status</th>
                      <th>Last login</th><th>Created</th><th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pager.pageRows.map((o) => (
                      <Fragment key={o.id}>
                        <tr>
                          <td>
                            <strong>{o.name}</strong>
                            <br />
                            <span className="gv-muted">{o.email ?? ''}</span>
                          </td>
                          <td>{o.companyName}</td>
                          <td>
                            {statusBadge(o)}
                            <div className="gv-muted">
                              {o.totpEnrolled ? 'Authenticator enrolled' : 'Authenticator not enrolled'}
                            </div>
                          </td>
                          <td>{fmtDateTime(o.lastLoginAt)}</td>
                          <td>{fmtDate(o.createdAt)}</td>
                          <td>
                            <ActionStack>
                              <ActionButton action="details" onClick={() => setDetailsId(o.id)}>
                                Details
                              </ActionButton>
                              {ownerActions(o)}
                            </ActionStack>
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

      {detailsOwner && (
        <DetailsDialog
          title={detailsOwner.name}
          badge={statusBadge(detailsOwner)}
          onClose={() => setDetailsId(null)}
          actions={ownerActions(detailsOwner)}
        >
          <div style={{ display: 'flex', gap: '0.5rem 1.25rem', flexWrap: 'wrap' }}>
            <span><span className="gv-muted">Owner: </span>{detailsOwner.name}</span>
            <span><span className="gv-muted">Email: </span>{detailsOwner.email ?? '—'}</span>
            <span><span className="gv-muted">Company: </span>{detailsOwner.companyName}</span>
            <span><span className="gv-muted">Status: </span>{showDeleted ? 'Deleted' : detailsOwner.isActive ? 'Active' : 'Inactive'}</span>
            <span>
              <span className="gv-muted">Authenticator: </span>
              {detailsOwner.totpEnrolled ? 'enrolled' : 'not enrolled'}
            </span>
            <span><span className="gv-muted">Last login: </span>{fmtDateTime(detailsOwner.lastLoginAt)}</span>
            <span><span className="gv-muted">Created: </span>{fmtDate(detailsOwner.createdAt)}</span>
            <span><span className="gv-muted">Live sessions: </span>{detailsOwner.sessionsCount}</span>
            {showDeleted && detailsOwner.deleteReason && (
              <span><span className="gv-muted">Delete reason: </span>{detailsOwner.deleteReason}</span>
            )}
          </div>
        </DetailsDialog>
      )}

      {action && action.kind === 'delete' && (
        <InlineDeleteConfirm
          title="Delete Owner account"
          impact={`Delete ${action.owner.name} (${action.owner.email ?? ''}) of ${action.owner.companyName} — they can no longer sign in and live sessions are signed out. Company data, branches and subscriptions are untouched; the account can be restored from Show deleted.${actionError ? ` ${actionError}` : ''}`}
          reason={reason}
          onReasonChange={setReason}
          onConfirm={() => void doAction()}
          onCancel={() => setAction(null)}
          busy={busy}
          confirmLabel="Delete"
          reasonLabel="Delete reason"
        />
      )}
      {action && action.kind === 'restore' && (
        <ConfirmAction
          title="Restore Owner account"
          impact={<>Restore {action.owner.name} ({action.owner.email ?? ''}) of {action.owner.companyName} — the account returns to Existing Owner Accounts.{actionError && <span className="gv-error"> {actionError}</span>}</>}
          confirmLabel="Restore"
          busyLabel="Restoring…"
          busy={busy}
          onConfirm={() => void doAction()}
          onCancel={() => setAction(null)}
        />
      )}
      {action && action.kind === 'reactivate' && (
        <ConfirmAction
          title={`Reactivate — ${action.owner.name}`}
          impact={<>Reactivate {action.owner.name} ({action.owner.email ?? ''}) of {action.owner.companyName} — they can sign in again.{actionError && <span className="gv-error"> {actionError}</span>}</>}
          confirmLabel="Reactivate"
          busyLabel="Reactivating…"
          busy={busy}
          onConfirm={() => void doAction()}
          onCancel={() => setAction(null)}
        />
      )}
      {action && action.kind === 'resetPassword' && (
        <ConfirmAction
          title={`Reset password — ${action.owner.name}`}
          impact={<>Reset the password for {action.owner.name} ({action.owner.email ?? ''}) of {action.owner.companyName}. A temporary password is generated and shown once; all live sessions are signed out. The authenticator is not touched.{actionError && <span className="gv-error"> {actionError}</span>}</>}
          confirmLabel="Reset password"
          confirmAction="resetPassword"
          busyLabel="Resetting…"
          busy={busy}
          onConfirm={() => void doAction()}
          onCancel={() => setAction(null)}
        />
      )}
      {action && action.kind === 'resetAuthenticator' && (
        <ConfirmAction
          title={`Reset authenticator — ${action.owner.name}`}
          impact={<>Reset the authenticator for {action.owner.name} ({action.owner.email ?? ''}) of {action.owner.companyName}. They re-enrol on next sign-in; all live sessions are signed out. The password is not touched.{actionError && <span className="gv-error"> {actionError}</span>}</>}
          confirmLabel="Reset authenticator"
          confirmAction="resetAuthenticator"
          busyLabel="Resetting…"
          busy={busy}
          onConfirm={() => void doAction()}
          onCancel={() => setAction(null)}
        />
      )}
      {action && action.kind === 'suspend' && (
        <ConfirmDialog title={`Suspend account — ${action.owner.name}`} onCancel={() => setAction(null)}>
          <p style={{ margin: '0 0 0.7rem' }}>
            Suspend {action.owner.name} ({action.owner.email ?? ''}) of {action.owner.companyName} — they cannot sign in and live sessions are signed out. Company data, branches and subscriptions are untouched.
          </p>
          <div className="gv-field">
            <label>Reason (optional, recorded in the audit log)</label>
            <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Left the company" />
          </div>
          {actionError && <p className="gv-error" style={{ margin: '0 0 0.7rem' }}>{actionError}</p>}
          <div className="gv-dialog-actions">
            <ActionButton action="cancel" onClick={() => setAction(null)}>Cancel</ActionButton>
            <ActionButton action="suspend" disabled={busy} onClick={() => void doAction()}>
              {busy ? <><VaultWheel size="sm" /> Suspending…</> : 'Suspend account'}
            </ActionButton>
          </div>
        </ConfirmDialog>
      )}

      {result && (
        <ConfirmDialog title={result.title} onCancel={() => setResult(null)}>
          <div style={{ display: 'grid', gap: '0.35rem', marginBottom: '0.9rem' }}>
            {result.lines.map((line) => (
              <span key={line} style={line.startsWith('Temporary password:') ? { fontWeight: 700, overflowWrap: 'anywhere' } : undefined}>
                {line}
              </span>
            ))}
          </div>
          <div className="gv-dialog-actions">
            <ActionButton action="confirm" onClick={() => setResult(null)}>Done</ActionButton>
          </div>
        </ConfirmDialog>
      )}
    </div>
  );
}
