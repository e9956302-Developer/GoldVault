'use client';
import { ShortcutGuide } from '../page-shortcuts';
import { Fragment, useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';
import { ListExportButtons } from '@/components/list-export-buttons';
import { SummaryStrip } from '@/components/summary-strip';
import {
  ActionButton, ConfirmAction, DeletedBadge, DetailsDialog,
  InlineDeleteConfirm, ListEmpty, ListLoading, ShowDeletedToggle, ToneBadge,
} from '@/components/record-actions';
import { SearchSelect } from '@/components/search-select';
import { useSuggestedCode } from '@/components/suggested-code';
import { VaultWheel } from '@/components/vault-wheel';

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

interface TrialSummary {
  total: number | string;
  new: number | string;
  contacted: number | string;
  converted: number | string;
  dismissed: number | string;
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
  // Summary strip figures come from the whole live set, fetched
  // unfiltered: the list itself is server-filtered by status, so
  // counting `rows` would collapse the strip to the applied filter.
  const [summary, setSummary] = useState<TrialRequest[] | null>(null);
  const [agg, setAgg] = useState<TrialSummary | null>(null);
  const [summaryError, setSummaryError] = useState(false);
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
  const [planInvalid, setPlanInvalid] = useState(false);
  const [branchName, setBranchName] = useState('Main Branch');
  const branchCodeState = useSuggestedCode(branchName, [], 'word');
  const branchCode = branchCodeState.code;
  const [adminPassword, setAdminPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState<{ kind: 'dismiss' | 'restore' | 'contacted' | 'reopen'; row: TrialRequest } | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const loadSummary = useCallback(async () => {
    // Server status counts first; on failure fall back to counting
    // the unfiltered live set, as before.
    try {
      setAgg(await api<TrialSummary>('/admin/trial-requests/summary'));
      setSummaryError(false);
      return;
    } catch { setAgg(null); }
    try {
      setSummary(await api<TrialRequest[]>('/admin/trial-requests'));
      setSummaryError(false);
    } catch { setSummaryError(true); }
  }, []);

  const load = useCallback(async () => {
    void loadSummary();
    try {
      const qs = new URLSearchParams();
      if (filter) qs.set('status', filter);
      if (showDeleted) qs.set('includeDeleted', 'true');
      const all = await api<TrialRequest[]>(`/admin/trial-requests${qs.toString() ? `?${qs}` : ''}`);
      setRows(showDeleted ? all.filter((r) => r.deleted_at) : all);
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not load trial requests'); }
  }, [filter, showDeleted, loadSummary]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    api<Plan[]>('/admin/plans').then((ps) => {
      const active = ps.filter((p) => p.is_active);
      setPlans(active);
      if (active[0]) setPlanId(active[0].id);
    }).catch(() => { /* convert needs a plan; picker stays empty without one */ });
  }, []);

  async function setStatus(r: TrialRequest, status: string) {
    setError(''); setNotice('');
    try {
      await api(`/admin/trial-requests/${r.id}`, { method: 'PATCH', body: JSON.stringify({ status }) });
      setNotice(`${r.shop_name} marked ${STATUS_LABEL[status]}.`);
      load();
      return true;
    } catch (e) { setError(e instanceof Error ? e.message : 'Update failed'); return false; }
  }

  async function remove(r: TrialRequest) {
    setDeleting(true);
    setError(''); setNotice('');
    try {
      await api(`/admin/trial-requests/${r.id}`, { method: 'DELETE', body: JSON.stringify({ reason: deleteReason.trim() }) });
      setNotice(`Request from ${r.shop_name} deleted.`);
      setDeleteId(null);
      setDeleteReason('');
      setExpansion(null);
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
      return true;
    } catch (e) { setError(e instanceof Error ? e.message : 'Restore failed'); return false; }
  }

  async function runPendingConfirm() {
    if (!pendingConfirm) return;
    setConfirmBusy(true);
    try {
      const ok = pendingConfirm.kind === 'dismiss'
        ? await setStatus(pendingConfirm.row, 'dismissed')
        : pendingConfirm.kind === 'contacted'
          ? await setStatus(pendingConfirm.row, 'contacted')
          : pendingConfirm.kind === 'reopen'
            ? await setStatus(pendingConfirm.row, 'new')
            : await restore(pendingConfirm.row);
      if (ok) setExpansion(null);
    } finally {
      setConfirmBusy(false);
      setPendingConfirm(null);
    }
  }

  function startConvert(r: TrialRequest) {
    setExpansion({ id: r.id, kind: 'convert' });
    setBranchName('Main Branch');
    branchCodeState.resetCode();
    setAdminPassword('');
    setError(''); setNotice('');
  }

  async function convert(r: TrialRequest) {
    if (planInvalid) { setError('Select a plan from the list'); return; }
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

  // The record's action set (Details excluded), rendered identically
  // in the table row and in the Details pop-up footer.
  function requestActions(r: TrialRequest) {
    return (
      <>
        {!r.deleted_at && r.status !== 'converted' && (
          <>
            <ActionButton action="convert" onClick={() => startConvert(r)}>
              Convert to trial
            </ActionButton>
            {r.status === 'new' && (
              <ActionButton action="markContacted" onClick={() => setPendingConfirm({ kind: 'contacted', row: r })}>
                Mark contacted
              </ActionButton>
            )}
            {r.status !== 'dismissed' && (
              <ActionButton action="dismiss" onClick={() => setPendingConfirm({ kind: 'dismiss', row: r })}>
                Dismiss
              </ActionButton>
            )}
            {r.status === 'dismissed' && (
              <ActionButton action="reopen" onClick={() => setPendingConfirm({ kind: 'reopen', row: r })}>
                Reopen
              </ActionButton>
            )}
            <ActionButton action="delete" onClick={() => { setDeleteId(r.id); setDeleteReason(''); }}>
              Delete
            </ActionButton>
          </>
        )}
        {r.deleted_at && (
          <ActionButton action="restore" onClick={() => setPendingConfirm({ kind: 'restore', row: r })}>
            Restore
          </ActionButton>
        )}
      </>
    );
  }

  const expansionRow = expansion ? (rows ?? []).find((r) => r.id === expansion.id) ?? null : null;

  const countByStatus = (status: TrialRequest['status']) =>
    agg ? Number(agg[status]) || 0 : (summary ?? []).filter((r) => r.status === status).length;
  const pickStatus = (status: string) => { setFilter(status); setShowDeleted(false); };
  const summaryItems = [
    { label: 'All requests', value: agg ? Number(agg.total) || 0 : summary?.length ?? 0, tone: 'details', onClick: () => pickStatus(''), active: filter === '' && !showDeleted },
    { label: 'New', value: countByStatus('new'), tone: 'activate', onClick: () => pickStatus('new'), active: filter === 'new' && !showDeleted },
    { label: 'Contacted', value: countByStatus('contacted'), tone: 'markContacted', onClick: () => pickStatus('contacted'), active: filter === 'contacted' && !showDeleted },
    { label: 'Converted', value: countByStatus('converted'), tone: 'convert', onClick: () => pickStatus('converted'), active: filter === 'converted' && !showDeleted },
    { label: 'Dismissed', value: countByStatus('dismissed'), tone: 'dismiss', onClick: () => pickStatus('dismissed'), active: filter === 'dismissed' && !showDeleted },
  ];

  return (
    <div>
      <ShortcutGuide variant="list" />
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
      {notice && <p data-gv-success role="status" style={{ color: 'var(--gv-gold, #8a6d1f)' }}>{notice}</p>}
      {!summaryError && !(error && rows === null) && (
        <SummaryStrip loading={!agg && summary === null} items={summaryItems} />
      )}
      {rows === null && <ListLoading />}
      {rows && rows.length === 0 && !error && (
        <ListEmpty>{showDeleted ? 'No deleted trial requests.' : 'No trial requests yet. New requests from the landing page form appear here.'}</ListEmpty>
      )}
      {rows && rows.length > 0 && (
        <>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem 0.75rem', alignItems: 'center' }}>
          <div style={{ flex: '1 1 16rem', minWidth: 0 }}>
            <RecordPagerBar pager={pager} noun="trial requests" />
          </div>
          <ListExportButtons
            title={showDeleted ? 'Deleted Trial Requests' : 'Trial Requests'}
            rows={pager.filteredRows}
            criteria={[
              pager.query && `Search: "${pager.query}"`,
              filter && `Status: ${STATUS_LABEL[filter] ?? filter}`,
            ].filter(Boolean).join(' · ') || undefined}
            columns={[
              { header: 'Request', value: (r) => `${r.shop_name} — ${r.full_name} · ${r.phone}`, width: 42 },
              { header: 'Status', value: (r) => (r.deleted_at ? 'Deleted' : STATUS_LABEL[r.status]), width: 16 },
              { header: 'City', value: (r) => r.city, width: 20 },
              { header: 'Branches', value: (r) => r.branches_wanted, kind: 'count', total: true, width: 14 },
              { header: 'Date', value: (r) => r.created_at, kind: 'date', width: 16 },
            ]}
          />
        </div>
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
                          <ActionButton action="details" onClick={() => setExpansion({ id: r.id, kind: 'details' })}>
                            Details
                          </ActionButton>
                          {requestActions(r)}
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

      {expansion?.kind === 'details' && expansionRow && (
        <DetailsDialog
          title={expansionRow.shop_name}
          badge={statusBadge(expansionRow)}
          onClose={() => setExpansion(null)}
          actions={requestActions(expansionRow)}
        >
          <div style={{ display: 'flex', gap: '0.5rem 1.25rem', flexWrap: 'wrap' }}>
            <span><span className="gv-muted">Shop: </span>{expansionRow.shop_name}</span>
            <span><span className="gv-muted">Contact: </span>{expansionRow.full_name}</span>
            <span><span className="gv-muted">Email: </span>{expansionRow.email}</span>
            <span><span className="gv-muted">Phone: </span>{expansionRow.phone}</span>
            <span><span className="gv-muted">WhatsApp: </span>{expansionRow.whatsapp}</span>
            {expansionRow.city && <span><span className="gv-muted">City: </span>{expansionRow.city}</span>}
            {expansionRow.address && <span><span className="gv-muted">Address: </span>{expansionRow.address}</span>}
            {expansionRow.branches_wanted != null && <span><span className="gv-muted">Branches wanted: </span>{expansionRow.branches_wanted}</span>}
            <span><span className="gv-muted">Status: </span>{STATUS_LABEL[expansionRow.status]}</span>
            <span><span className="gv-muted">Requested: </span>{new Date(expansionRow.created_at).toLocaleString()}</span>
            {expansionRow.notes && <span><span className="gv-muted">Notes: </span>{expansionRow.notes}</span>}
            {expansionRow.converted_company_id && (
              <span><span className="gv-muted">Converted to company: </span><strong>{expansionRow.converted_company_name ?? expansionRow.converted_company_id}</strong></span>
            )}
          </div>
        </DetailsDialog>
      )}

      {expansion?.kind === 'convert' && expansionRow && !expansionRow.deleted_at && (
        <DetailsDialog
          title={`Create trial company for ${expansionRow.shop_name}`}
          badge={statusBadge(expansionRow)}
          onClose={() => setExpansion(null)}
          actions={(
            <ActionButton action="convert" disabled={busy || planInvalid} onClick={() => void convert(expansionRow)}>
              {busy ? <><VaultWheel size="sm" /> Creating…</> : 'Create trial company'}
            </ActionButton>
          )}
        >
          <div style={{ display: 'grid', gap: '0.6rem', maxWidth: '34rem' }}>
            <label>
              Plan (its trial days set the trial length)
              <SearchSelect
                ariaLabel="Plan"
                placeholder="Select a plan"
                emptyText="No plan found"
                value={planId}
                options={plans.map((plan) => ({ id: plan.id, label: `${plan.name} — ${plan.duration_months} month${plan.duration_months === 1 ? '' : 's'}, ${plan.trial_days}-day trial`, searchText: `${plan.name} ${plan.duration_months} months ${plan.trial_days} day trial` }))}
                onChange={setPlanId}
                onInvalidChange={setPlanInvalid}
              />
            </label>
            <label>
              First branch name
              <input value={branchName} onChange={(e) => setBranchName(e.target.value)} style={input} />
            </label>
            <label>
              Branch code
              <input value={branchCode} onChange={(e) => branchCodeState.setCode(e.target.value)} style={input} placeholder="e.g. MAIN" />
            </label>
            <label>
              Owner password for {expansionRow.email} (min 8 characters — share it with the customer)
              <input type="password" value={adminPassword} onChange={(e) => setAdminPassword(e.target.value)} style={input} autoComplete="new-password" />
            </label>
          </div>
        </DetailsDialog>
      )}

      {pendingConfirm && (
        <ConfirmAction
          title={pendingConfirm.kind === 'dismiss' ? 'Dismiss trial request' : pendingConfirm.kind === 'contacted' ? 'Mark contacted?' : pendingConfirm.kind === 'reopen' ? 'Reopen trial request?' : 'Restore trial request'}
          impact={
            pendingConfirm.kind === 'dismiss'
              ? `Dismissing the trial request from ${pendingConfirm.row.shop_name} takes it out of the working queue. It can be reopened later.`
              : pendingConfirm.kind === 'contacted'
                ? `${pendingConfirm.row.shop_name} (${pendingConfirm.row.full_name}) is marked Contacted.`
                : pendingConfirm.kind === 'reopen'
                  ? `${pendingConfirm.row.shop_name} returns to the working queue as New.`
                  : `Restoring the trial request from ${pendingConfirm.row.shop_name} returns it to the queue with status ${STATUS_LABEL[pendingConfirm.row.status]}.`
          }
          confirmLabel={pendingConfirm.kind === 'dismiss' ? 'Confirm dismiss' : pendingConfirm.kind === 'contacted' ? 'Mark contacted' : pendingConfirm.kind === 'reopen' ? 'Reopen' : 'Confirm restore'}
          busyLabel={pendingConfirm.kind === 'dismiss' ? 'Dismissing…' : 'Working…'}
          busy={confirmBusy}
          onConfirm={() => void runPendingConfirm()}
          onCancel={() => setPendingConfirm(null)}
        />
      )}
    </div>
  );
}
