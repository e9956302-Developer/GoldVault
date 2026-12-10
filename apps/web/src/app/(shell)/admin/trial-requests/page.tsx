'use client';
import { Fragment, useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';
import {
  ACTION_COLORS, ActionButton, ActionStack, ConfirmAction, DeletedBadge, DetailsRow, IconCheck, IconEye, IconRestore, IconTrash, IconX,
  InlineDeleteConfirm, ListEmpty, ListLoading, ShowDeletedToggle, ToneBadge, useEscapeClose,
} from '@/components/record-actions';

// Trial requests queue (REQ-128): landing-page requests worked by the SaaS
// admin and converted into trial companies. Existing panel follows the
// Existing Plans pattern (owner, 10 Dec 2026). The request carries no
// requested-plan field (the plan is chosen at conversion), so the figure
// columns are City and Branches wanted.

interface TrialRequest {
  id: string;
  full_name: string;
  shop_name: string;
  email: string;
  phone: string;
  whatsapp: string;
  city: string | null;
  address: string | null;
  branches_wanted: number | null;
  notes: string | null;
  status: 'new' | 'contacted' | 'converted' | 'dismissed';
  converted_company_id: string | null;
  converted_company_name: string | null;
  created_at: string;
  deleted_at: string | null;
}

interface Plan { id: string; name: string; duration_months: number; trial_days: number; is_active: boolean }

const STATUS_LABEL: Record<string, string> = {
  new: 'New', contacted: 'Contacted', converted: 'Converted', dismissed: 'Dismissed',
};

function statusBadge(r: TrialRequest) {
  if (r.deleted_at) return <DeletedBadge />;
  if (r.status === 'converted') return <ToneBadge tone="ok">Converted</ToneBadge>;
  if (r.status === 'dismissed') return <ToneBadge tone="muted">Dismissed</ToneBadge>;
  if (r.status === 'contacted') return <ToneBadge tone="muted">Contacted</ToneBadge>;
  return <ToneBadge tone="ok">New</ToneBadge>;
}

export default function TrialRequestsPage() {
  const [rows, setRows] = useState<TrialRequest[] | null>(null);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [filter, setFilter] = useState<string>('');
  const [showDeleted, setShowDeleted] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [expansion, setExpansion] = useState<{ id: string; kind: 'details' | 'convert' } | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [deleteReason, setDeleteReason] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [planId, setPlanId] = useState('');
  const [branchName, setBranchName] = useState('Main Branch');
  const [branchCode, setBranchCode] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState<{ kind: 'dismiss' | 'restore'; row: TrialRequest } | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const qs = new URLSearchParams();
      if (filter) qs.set('status', filter);
      if (showDeleted) qs.set('includeDeleted', 'true');
      const all = await api<TrialRequest[]>(`/admin/trial-requests${qs.toString() ? `?${qs}` : ''}`);
      setRows(showDeleted ? all.filter((r) => r.deleted_at) : all);
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not load trial requests'); }
  }, [filter, showDeleted]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    api<Plan[]>('/admin/plans').then((ps) => {
      const active = ps.filter((p) => p.is_active);
      setPlans(active);
      if (active[0]) setPlanId(active[0].id);
    }).catch(() => { /* convert needs a plan; picker stays empty without one */ });
  }, []);

  useEscapeClose(expansion !== null, () => setExpansion(null));
  // Confirmation pop-ups (rule 14) handle their own Escape/backdrop cancel.

  async function setStatus(r: TrialRequest, status: string) {
    setError(''); setNotice('');
    try {
      await api(`/admin/trial-requests/${r.id}`, { method: 'PATCH', body: JSON.stringify({ status }) });
      setNotice(`${r.shop_name} marked ${STATUS_LABEL[status]}.`);
      load();
    } catch (e) { setError(e instanceof Error ? e.message : 'Update failed'); }
  }

  async function remove(r: TrialRequest) {
    setDeleting(true);
    setError(''); setNotice('');
    try {
      await api(`/admin/trial-requests/${r.id}`, { method: 'DELETE', body: JSON.stringify({ reason: deleteReason.trim() }) });
      setNotice(`Request from ${r.shop_name} deleted.`);
      setDeleteId(null);
      setDeleteReason('');
      load();
    } catch (e) { setError(e instanceof Error ? e.message : 'Delete failed'); }
    finally { setDeleting(false); }
  }

  async function restore(r: TrialRequest) {
    setError(''); setNotice('');
    try {
      await api(`/admin/trial-requests/${r.id}/restore`, { method: 'POST' });
      setNotice(`Request from ${r.shop_name} restored.`);
      load();
    } catch (e) { setError(e instanceof Error ? e.message : 'Restore failed'); }
  }

  async function runPendingConfirm() {
    if (!pendingConfirm) return;
    setConfirmBusy(true);
    try {
      if (pendingConfirm.kind === 'dismiss') await setStatus(pendingConfirm.row, 'dismissed');
      else await restore(pendingConfirm.row);
    } finally {
      setConfirmBusy(false);
      setPendingConfirm(null);
    }
  }

  function startConvert(r: TrialRequest) {
    setExpansion({ id: r.id, kind: 'convert' });
    setBranchName('Main Branch');
    setBranchCode('');
    setAdminPassword('');
    setError(''); setNotice('');
  }

  async function convert(r: TrialRequest) {
    if (!planId) { setError('Choose the plan the trial runs on first'); return; }
    if (adminPassword.length < 8) { setError('Set an Owner password of at least 8 characters — you will share it with the customer'); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      const res = await api<{ companyId: string }>(`/admin/trial-requests/${r.id}/convert`, {
        method: 'POST',
        body: JSON.stringify({ planId, branchName, branchCode: branchCode || undefined, adminPassword }),
      });
      setNotice(`Trial company created for ${r.shop_name}. Owner login: ${r.email} — share the password you set with the customer. Company ID ${res.companyId}.`);
      setExpansion(null);
      load();
    } catch (e) { setError(e instanceof Error ? e.message : 'Conversion failed'); }
    finally { setBusy(false); }
  }

  const pager = useRecordPager(rows ?? [], (r) => [
    r.shop_name, r.full_name, r.email, r.phone, r.whatsapp, r.city ?? '',
    STATUS_LABEL[r.status], r.converted_company_name ?? '', r.notes ?? '', r.address ?? '',
  ].join(' '));

  const input: React.CSSProperties = { padding: '0.5rem 0.65rem', border: '1px solid var(--gv-line)', borderRadius: '0.5rem', width: '100%' };

  return (
    <div>
      <h1 style={{ marginTop: 0 }}>Trial requests</h1>
      <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'center', marginBottom: '1rem' }}>
        <label>
          Status{' '}
          <select value={filter} onChange={(e) => setFilter(e.target.value)} style={{ padding: '0.45rem 0.6rem', borderRadius: '0.5rem', border: '1px solid var(--gv-line)' }}>
            <option value="">All</option>
            <option value="new">New</option>
            <option value="contacted">Contacted</option>
            <option value="converted">Converted</option>
            <option value="dismissed">Dismissed</option>
          </select>
        </label>
        <span style={{ flex: 1 }} />
        <ShowDeletedToggle
          showDeleted={showDeleted}
          noun="trial requests"
          onToggle={() => {
            setShowDeleted((value) => !value);
            setExpansion(null);
            setDeleteId(null);
            setDeleteReason('');
          }}
        />
      </div>
      {error && <p role="alert" style={{ color: 'var(--gv-danger, #b3261e)' }}>{error}</p>}
      {notice && <p role="status" style={{ color: 'var(--gv-gold, #8a6d1f)' }}>{notice}</p>}
      {rows === null && <ListLoading />}
      {rows && rows.length === 0 && !error && (
        <ListEmpty>{showDeleted ? 'No deleted trial requests.' : 'No trial requests yet. New requests from the landing page form appear here.'}</ListEmpty>
      )}
      {rows && rows.length > 0 && (
        <>
        <RecordPagerBar pager={pager} noun="trial requests" />
        <div className="gv-table-wrap">
          <table className="gv-table" style={{ width: '100%' }}>
            <thead>
              <tr><th>Request</th><th>Status</th><th>City</th><th>Branches</th><th>Date</th><th>Action</th></tr>
            </thead>
            <tbody>
              {pager.pageRows.map((r) => (
                <Fragment key={r.id}>
                  <tr>
                    <td>
                      <strong>{r.shop_name}</strong>
                      <div className="gv-muted">{r.full_name} · {r.phone}</div>
                    </td>
                    <td style={{ whiteSpace: 'nowrap' }}>{statusBadge(r)}</td>
                    <td>{r.city ?? <span className="gv-muted">—</span>}</td>
                    <td>{r.branches_wanted ?? <span className="gv-muted">—</span>}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>{new Date(r.created_at).toLocaleDateString()}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      {deleteId === r.id && !r.deleted_at ? (
                        <InlineDeleteConfirm
                          impact={`Deleting the trial request from ${r.shop_name} removes it from the queue. It can be restored from Show deleted.`}
                          reason={deleteReason}
                          onReasonChange={setDeleteReason}
                          onConfirm={() => void remove(r)}
                          onCancel={() => { setDeleteId(null); setDeleteReason(''); }}
                          busy={deleting}
                          reasonLabel="Reason for deleting this trial request"
                        />
                      ) : (
                        <>
                          <ActionButton
                            color={ACTION_COLORS.details}
                            onClick={() => setExpansion(expansion?.id === r.id && expansion.kind === 'details' ? null : { id: r.id, kind: 'details' })}
                          >
                            <IconEye />
                            {expansion?.id === r.id && expansion.kind === 'details' ? 'Close' : 'Details'}
                          </ActionButton>
                          {!r.deleted_at && r.status !== 'converted' && (
                            <>
                              <ActionButton color={ACTION_COLORS.positive} onClick={() => startConvert(r)}>
                                <IconCheck />
                                Convert to trial
                              </ActionButton>
                              {r.status === 'new' && (
                                <ActionButton color={ACTION_COLORS.neutral} onClick={() => void setStatus(r, 'contacted')}>
                                  Mark contacted
                                </ActionButton>
                              )}
                              {r.status !== 'dismissed' && (
                                <ActionButton color={ACTION_COLORS.neutral} onClick={() => setPendingConfirm({ kind: 'dismiss', row: r })}>
                                  <IconX />
                                  Dismiss
                                </ActionButton>
                              )}
                              {r.status === 'dismissed' && (
                                <ActionButton color={ACTION_COLORS.neutral} onClick={() => void setStatus(r, 'new')}>
                                  Reopen
                                </ActionButton>
                              )}
                              <ActionButton color={ACTION_COLORS.delete} onClick={() => { setDeleteId(r.id); setDeleteReason(''); }}>
                                <IconTrash />
                                Delete
                              </ActionButton>
                            </>
                          )}
                          {r.deleted_at && (
                            <ActionButton color={ACTION_COLORS.restore} onClick={() => setPendingConfirm({ kind: 'restore', row: r })}>
                              <IconRestore />
                              Restore
                            </ActionButton>
                          )}
                        </>
                      )}
                    </td>
                  </tr>
                  {expansion?.id === r.id && expansion.kind === 'details' && (
                    <DetailsRow colSpan={6}>
                      <div style={{ display: 'flex', gap: '0.5rem 1.25rem', flexWrap: 'wrap' }}>
                        <span><span className="gv-muted">Shop: </span>{r.shop_name}</span>
                        <span><span className="gv-muted">Contact: </span>{r.full_name}</span>
                        <span><span className="gv-muted">Email: </span>{r.email}</span>
                        <span><span className="gv-muted">Phone: </span>{r.phone}</span>
                        <span><span className="gv-muted">WhatsApp: </span>{r.whatsapp}</span>
                        {r.city && <span><span className="gv-muted">City: </span>{r.city}</span>}
                        {r.address && <span><span className="gv-muted">Address: </span>{r.address}</span>}
                        {r.branches_wanted != null && <span><span className="gv-muted">Branches wanted: </span>{r.branches_wanted}</span>}
                        <span><span className="gv-muted">Status: </span>{STATUS_LABEL[r.status]}</span>
                        <span><span className="gv-muted">Requested: </span>{new Date(r.created_at).toLocaleString()}</span>
                        {r.notes && <span><span className="gv-muted">Notes: </span>{r.notes}</span>}
                        {r.converted_company_id && (
                          <span><span className="gv-muted">Converted to company: </span><strong>{r.converted_company_name ?? r.converted_company_id}</strong></span>
                        )}
                      </div>
                    </DetailsRow>
                  )}
                  {expansion?.id === r.id && expansion.kind === 'convert' && !r.deleted_at && (
                    <DetailsRow colSpan={6}>
                      <div style={{ display: 'grid', gap: '0.6rem', maxWidth: '34rem' }}>
                        <strong>Create trial company for {r.shop_name}</strong>
                        <label>
                          Plan (its trial days set the trial length)
                          <select value={planId} onChange={(e) => setPlanId(e.target.value)} style={input}>
                            {plans.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.name} — {p.duration_months} month{p.duration_months === 1 ? '' : 's'}, {p.trial_days}-day trial
                              </option>
                            ))}
                          </select>
                        </label>
                        <label>
                          First branch name
                          <input value={branchName} onChange={(e) => setBranchName(e.target.value)} style={input} />
                        </label>
                        <label>
                          Branch code (blank = auto)
                          <input value={branchCode} onChange={(e) => setBranchCode(e.target.value)} style={input} placeholder="Auto from shop name" />
                        </label>
                        <label>
                          Owner password for {r.email} (min 8 characters — share it with the customer)
                          <input type="password" value={adminPassword} onChange={(e) => setAdminPassword(e.target.value)} style={input} autoComplete="new-password" />
                        </label>
                        <ActionStack>
                          <ActionButton color={ACTION_COLORS.confirm} disabled={busy} onClick={() => void convert(r)}>
                            {busy ? 'Creating…' : 'Create trial company'}
                          </ActionButton>
                          <ActionButton color={ACTION_COLORS.cancel} onClick={() => setExpansion(null)}>
                            Cancel
                          </ActionButton>
                        </ActionStack>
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

      {pendingConfirm && (
        <ConfirmAction
          title={pendingConfirm.kind === 'dismiss' ? 'Dismiss trial request' : 'Restore trial request'}
          impact={
            pendingConfirm.kind === 'dismiss'
              ? `Dismissing the trial request from ${pendingConfirm.row.shop_name} takes it out of the working queue. It can be reopened later.`
              : `Restoring the trial request from ${pendingConfirm.row.shop_name} returns it to the queue with status ${STATUS_LABEL[pendingConfirm.row.status]}.`
          }
          confirmLabel={pendingConfirm.kind === 'dismiss' ? 'Confirm dismiss' : 'Confirm restore'}
          busyLabel={pendingConfirm.kind === 'dismiss' ? 'Dismissing…' : 'Restoring…'}
          confirmColor={pendingConfirm.kind === 'dismiss' ? ACTION_COLORS.neutral : ACTION_COLORS.confirm}
          busy={confirmBusy}
          onConfirm={() => void runPendingConfirm()}
          onCancel={() => setPendingConfirm(null)}
        />
      )}
    </div>
  );
}
