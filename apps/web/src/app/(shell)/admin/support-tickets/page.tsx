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
  ActionButton, ConfirmAction, DeletedBadge, DetailsDialog,
  InlineDeleteConfirm, ListEmpty, ListLoading, ShowDeletedToggle, ToneBadge,
} from '@/components/record-actions';
import { CompanyPicker, type CompanyOption } from '@/components/company-picker';
import { SearchSelect } from '@/components/search-select';
import { VaultWheel } from '@/components/vault-wheel';

// Support Tickets (SaaS Admin options plan, option 3, Phase B): the SaaS
// Admin logs a company's issue, assigns an admin, replies / keeps
// internal notes in the Details pop-up, and works it to resolved/closed
// with reopen. Company-side submit/view is a later phase.

interface Ticket {
  id: string;
  company_id: string; company_name: string;
  branch_id: string | null; branch_name: string | null;
  reported_by_name: string; reported_by_phone: string | null; reported_by_email: string | null;
  category: string; priority: string; status: string;
  subject: string; description: string;
  assigned_admin_id: string | null; assigned_admin_name: string | null;
  first_response_at: string | null; resolved_at: string | null; closed_at: string | null;
  reopened_count: number; reply_count: number;
  created_at: string; updated_at: string; deleted_at: string | null;
  ageHours: number; slaTargetHours: number; slaBreached: boolean;
}
interface Reply {
  id: string; author_name: string; body: string; is_internal_note: boolean;
  created_at: string; updated_at: string; deleted_at: string | null;
}
interface TicketDetail extends Ticket { replies: Reply[] }
interface Options {
  companies: CompanyOption[];
  branches: { id: string; company_id: string; name: string; code: string }[];
  admins: { id: string; full_name: string; login_email: string }[];
}
interface Summary {
  total: number; open: number; in_progress: number; waiting: number;
  resolved: number; closed: number; urgent_open: number; deleted: number;
}

const CATEGORIES: [string, string][] = [
  ['general', 'General'], ['billing', 'Billing'], ['technical', 'Technical'],
  ['login_access', 'Login / access'], ['training', 'Training'],
  ['feature_request', 'Feature request'], ['other', 'Other'],
];
const PRIORITIES: [string, string][] = [
  ['low', 'Low'], ['normal', 'Normal'], ['high', 'High'], ['urgent', 'Urgent'],
];
const STATUSES: [string, string][] = [
  ['open', 'Open'], ['in_progress', 'In progress'], ['waiting', 'Waiting'],
  ['resolved', 'Resolved'], ['closed', 'Closed'],
];
const labelOf = (pairs: [string, string][], v: string) => pairs.find(([k]) => k === v)?.[1] ?? v;
// Mirror of the API transition map (support-tickets.service.ts).
const TRANSITIONS: Record<string, string[]> = {
  open: ['in_progress', 'waiting', 'resolved', 'closed'],
  in_progress: ['open', 'waiting', 'resolved', 'closed'],
  waiting: ['open', 'in_progress', 'resolved', 'closed'],
  resolved: ['closed'],
  closed: [],
};
const STATUS_ACTION: Record<string, string> = {
  open: 'reopen', in_progress: 'startWork', waiting: 'markContacted',
  resolved: 'markReady', closed: 'closeJob',
};

function statusBadge(t: Ticket) {
  if (t.deleted_at) return <DeletedBadge />;
  if (t.status === 'open' || t.status === 'in_progress') {
    return <ToneBadge tone="ok">{labelOf(STATUSES, t.status)}</ToneBadge>;
  }
  return <ToneBadge tone="muted">{labelOf(STATUSES, t.status)}</ToneBadge>;
}
function fmtWhen(iso: string | null) {
  return iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '—';
}
function fmtAge(t: Ticket) {
  const h = t.ageHours;
  return h < 24 ? `${h} h` : `${Math.floor(h / 24)} d ${Math.round(h % 24)} h`;
}

const EMPTY_FORM = {
  companyId: '', branchId: '', reportedByName: '', reportedByPhone: '',
  reportedByEmail: '', category: 'general', priority: 'normal',
  subject: '', description: '', assignedAdminId: '',
};

export default function SupportTicketsPage() {
  const [rows, setRows] = useState<Ticket[] | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [options, setOptions] = useState<Options>({ companies: [], branches: [], admins: [] });
  const [tab, setTab] = useState<RecordTabKey>('existing');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [statusFilter, setStatusFilter] = useState('');
  const [priorityFilter, setPriorityFilter] = useState('');
  const [companyFilter, setCompanyFilter] = useState('');
  const [showDeleted, setShowDeleted] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [detail, setDetail] = useState<TicketDetail | null>(null);
  const [replyBody, setReplyBody] = useState('');
  const [replyInternal, setReplyInternal] = useState(false);
  const [assignId, setAssignId] = useState('');
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [deleteReason, setDeleteReason] = useState('');
  const [replyDeleteId, setReplyDeleteId] = useState<string | null>(null);
  const [replyDeleteReason, setReplyDeleteReason] = useState('');
  const [replyEditId, setReplyEditId] = useState<string | null>(null);
  const [replyEditBody, setReplyEditBody] = useState('');
  const [pending, setPending] = useState<
    { kind: 'status' | 'reopen' | 'restore'; ticket: Ticket; status?: string } | null>(null);

  const fail = (err: any) => { setError(err?.message ?? String(err)); setNotice(''); };
  const note = (msg: string) => { setNotice(msg); setError(''); };

  const load = useCallback(async () => {
    try {
      const qs = new URLSearchParams();
      if (statusFilter) qs.set('status', statusFilter);
      if (priorityFilter) qs.set('priority', priorityFilter);
      if (companyFilter) qs.set('companyId', companyFilter);
      if (showDeleted) qs.set('includeDeleted', 'true');
      const [list, sum] = await Promise.all([
        api<Ticket[]>(`/admin/support-tickets${qs.toString() ? `?${qs}` : ''}`),
        api<Summary>('/admin/support-tickets/summary').catch(() => null),
      ]);
      setRows(showDeleted ? list.filter((r) => r.deleted_at) : list);
      setSummary(sum);
    } catch (err: any) { fail(err); }
  }, [statusFilter, priorityFilter, companyFilter, showDeleted]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    api<Options>('/admin/support-tickets/options').then(setOptions).catch(() => { /* pickers stay empty */ });
  }, []);

  const openDetail = useCallback(async (id: string) => {
    try {
      const d = await api<TicketDetail>(`/admin/support-tickets/${id}`);
      setDetail(d);
      setAssignId(d.assigned_admin_id ?? '');
      setReplyBody(''); setReplyInternal(false);
      setReplyDeleteId(null); setReplyEditId(null);
    } catch (err: any) { fail(err); }
  }, []);

  const refreshDetail = useCallback(async (id: string) => {
    await load();
    try { setDetail(await api<TicketDetail>(`/admin/support-tickets/${id}`)); } catch { setDetail(null); }
  }, [load]);

  function startEdit(t: Ticket) {
    setEditingId(t.id);
    setForm({
      companyId: t.company_id, branchId: t.branch_id ?? '',
      reportedByName: t.reported_by_name, reportedByPhone: t.reported_by_phone ?? '',
      reportedByEmail: t.reported_by_email ?? '', category: t.category,
      priority: t.priority, subject: t.subject, description: t.description,
      assignedAdminId: t.assigned_admin_id ?? '',
    });
    setDetail(null);
    setTab('create');
    setError(''); setNotice('');
  }

  async function save() {
    const errs = contactFieldErrors();
    if (errs.length) { setError(errs.join(' ')); return; }
    if (!form.companyId) { setError('Choose the company.'); return; }
    if (form.reportedByName.trim().length < 2) { setError('Enter who reported it.'); return; }
    if (form.subject.trim().length < 3) { setError('Enter a short subject.'); return; }
    if (form.description.trim().length < 3) { setError('Describe the issue.'); return; }
    setBusy(true);
    try {
      const payload = {
        companyId: form.companyId, branchId: form.branchId || null,
        reportedByName: form.reportedByName.trim(),
        reportedByPhone: form.reportedByPhone.trim() || null,
        reportedByEmail: form.reportedByEmail.trim() || null,
        category: form.category, priority: form.priority,
        subject: form.subject.trim(), description: form.description.trim(),
        assignedAdminId: form.assignedAdminId || null,
      };
      if (editingId) {
        await api(`/admin/support-tickets/${editingId}`, { method: 'PATCH', body: JSON.stringify(payload) });
        note('Support ticket updated.');
      } else {
        await api('/admin/support-tickets', { method: 'POST', body: JSON.stringify(payload) });
        note('Support ticket created.');
      }
      setForm(EMPTY_FORM); setEditingId(null); setTab('existing');
      await load();
    } catch (err: any) { fail(err); } finally { setBusy(false); }
  }

  async function runPending() {
    if (!pending) return;
    setBusy(true);
    try {
      const t = pending.ticket;
      if (pending.kind === 'status') {
        await api(`/admin/support-tickets/${t.id}/status`, {
          method: 'POST', body: JSON.stringify({ status: pending.status }),
        });
        note(`Ticket marked ${labelOf(STATUSES, pending.status ?? '')}.`);
      } else if (pending.kind === 'reopen') {
        await api(`/admin/support-tickets/${t.id}/reopen`, { method: 'POST', body: '{}' });
        note('Ticket reopened.');
      } else {
        await api(`/admin/support-tickets/${t.id}/restore`, { method: 'POST', body: '{}' });
        note('Support ticket restored.');
      }
      setPending(null);
      if (detail?.id === t.id) await refreshDetail(t.id); else await load();
    } catch (err: any) { fail(err); setPending(null); } finally { setBusy(false); }
  }

  async function remove(t: Ticket) {
    setBusy(true);
    try {
      await api(`/admin/support-tickets/${t.id}`, {
        method: 'DELETE', body: JSON.stringify({ reason: deleteReason.trim() }),
      });
      note('Support ticket deleted.');
      setDeleteId(null); setDeleteReason(''); setDetail(null);
      await load();
    } catch (err: any) { fail(err); } finally { setBusy(false); }
  }

  async function assign() {
    if (!detail) return;
    setBusy(true);
    try {
      await api(`/admin/support-tickets/${detail.id}/assign`, {
        method: 'POST', body: JSON.stringify({ assignedAdminId: assignId || null }),
      });
      note(assignId ? 'Ticket assigned.' : 'Assignment cleared.');
      await refreshDetail(detail.id);
    } catch (err: any) { fail(err); } finally { setBusy(false); }
  }

  async function addReply() {
    if (!detail || !replyBody.trim()) return;
    setBusy(true);
    try {
      await api(`/admin/support-tickets/${detail.id}/replies`, {
        method: 'POST',
        body: JSON.stringify({ body: replyBody.trim(), isInternalNote: replyInternal }),
      });
      note(replyInternal ? 'Internal note added.' : 'Reply added.');
      setReplyBody(''); setReplyInternal(false);
      await refreshDetail(detail.id);
    } catch (err: any) { fail(err); } finally { setBusy(false); }
  }

  async function saveReplyEdit(replyId: string) {
    if (!detail || !replyEditBody.trim()) return;
    setBusy(true);
    try {
      await api(`/admin/support-tickets/${detail.id}/replies/${replyId}`, {
        method: 'PATCH', body: JSON.stringify({ body: replyEditBody.trim() }),
      });
      setReplyEditId(null);
      await refreshDetail(detail.id);
    } catch (err: any) { fail(err); } finally { setBusy(false); }
  }

  async function removeReply(replyId: string) {
    if (!detail) return;
    setBusy(true);
    try {
      await api(`/admin/support-tickets/${detail.id}/replies/${replyId}`, {
        method: 'DELETE', body: JSON.stringify({ reason: replyDeleteReason.trim() }),
      });
      setReplyDeleteId(null); setReplyDeleteReason('');
      await refreshDetail(detail.id);
    } catch (err: any) { fail(err); } finally { setBusy(false); }
  }

  async function restoreReply(replyId: string) {
    if (!detail) return;
    setBusy(true);
    try {
      await api(`/admin/support-tickets/${detail.id}/replies/${replyId}/restore`, { method: 'POST', body: '{}' });
      await refreshDetail(detail.id);
    } catch (err: any) { fail(err); } finally { setBusy(false); }
  }

  const pager = useRecordPager(rows ?? [], (t) => [
    t.subject, t.company_name, t.branch_name ?? '', t.reported_by_name,
    labelOf(CATEGORIES, t.category), labelOf(PRIORITIES, t.priority),
    labelOf(STATUSES, t.status), t.assigned_admin_name ?? '', t.description,
  ].join(' '));

  const branchOptions = options.branches
    .filter((b) => !form.companyId || b.company_id === form.companyId)
    .map((b) => ({ id: b.id, label: `${b.code} - ${b.name}`, searchText: `${b.code} ${b.name}` }));
  const adminOptions = options.admins.map((a) => ({
    id: a.id, label: a.full_name, searchText: `${a.full_name} ${a.login_email}`,
  }));

  const pickStatus = (status: string) => { setStatusFilter(status); setShowDeleted(false); };
  const summaryItems = summary ? [
    { label: 'All tickets', value: summary.total, tone: 'details', onClick: () => pickStatus(''), active: statusFilter === '' && !showDeleted },
    { label: 'Open', value: summary.open, tone: 'activate', onClick: () => pickStatus('open'), active: statusFilter === 'open' },
    { label: 'In progress', value: summary.in_progress, tone: 'startWork', onClick: () => pickStatus('in_progress'), active: statusFilter === 'in_progress' },
    { label: 'Waiting', value: summary.waiting, tone: 'markContacted', onClick: () => pickStatus('waiting'), active: statusFilter === 'waiting' },
    { label: 'Resolved', value: summary.resolved, tone: 'markReady', onClick: () => pickStatus('resolved'), active: statusFilter === 'resolved' },
    { label: 'Closed', value: summary.closed, tone: 'closeJob', onClick: () => pickStatus('closed'), active: statusFilter === 'closed' },
    { label: 'High / urgent open', value: summary.urgent_open, tone: 'suspend' },
  ] : [];

  function detailActions(t: Ticket) {
    if (t.deleted_at) {
      return (
        <ActionButton action="restore" disabled={busy}
          onClick={() => setPending({ kind: 'restore', ticket: t })}>
          Restore
        </ActionButton>
      );
    }
    return (
      <>
        <ActionButton action="edit" disabled={busy} onClick={() => startEdit(t)}>Edit</ActionButton>
        {(TRANSITIONS[t.status] ?? []).map((s) => (
          <ActionButton key={s} action={STATUS_ACTION[s]} disabled={busy}
            onClick={() => setPending({ kind: 'status', ticket: t, status: s })}>
            {s === 'closed' ? 'Close' : labelOf(STATUSES, s)}
          </ActionButton>
        ))}
        {(t.status === 'resolved' || t.status === 'closed') && (
          <ActionButton action="reopen" disabled={busy}
            onClick={() => setPending({ kind: 'reopen', ticket: t })}>
            Reopen
          </ActionButton>
        )}
        <ActionButton action="delete" disabled={busy}
          onClick={() => { setDeleteId(t.id); setDeleteReason(''); }}>
          Delete
        </ActionButton>
      </>
    );
  }

  return (
    <div>
      {error && <p className="gv-error" role="alert">{error}</p>}
      {notice && <p data-gv-success className="gv-notice" role="status">{notice}</p>}

      <ShortcutGuide tab={tab} setTab={setTab} />
      <RecordTabs
        createLabel={editingId ? 'Edit Support Ticket' : 'Create New Support Ticket'}
        existingLabel={`Existing Support Tickets${rows ? ` (${rows.length})` : ''}`}
        active={tab}
        onChange={setTab}
      />

      {tab === 'create' && (
        <div className="gv-card" style={{ padding: '1rem', marginBottom: '1rem' }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(14rem, 100%), 1fr))', gap: '0 1rem' }}>
            <CompanyPicker label="Company" value={form.companyId} options={options.companies}
              onChange={(id) => setForm({ ...form, companyId: id, branchId: '' })} />
            <div className="gv-field">
              <label>Branch</label>
              <SearchSelect ariaLabel="Branch" placeholder="Select a branch" emptyText="No branch found"
                value={form.branchId} options={branchOptions}
                onChange={(id) => setForm({ ...form, branchId: id })} />
            </div>
            <div className="gv-field">
              <label>Reported by</label>
              <input value={form.reportedByName}
                onChange={(e) => setForm({ ...form, reportedByName: e.target.value })} />
            </div>
            <div className="gv-field">
              <label>Phone</label>
              <ContactInput kind="phone" label="Phone" value={form.reportedByPhone}
                onChange={(e) => setForm({ ...form, reportedByPhone: e.target.value })} />
            </div>
            <div className="gv-field">
              <label>Email</label>
              <ContactInput kind="email" label="Email" value={form.reportedByEmail}
                onChange={(e) => setForm({ ...form, reportedByEmail: e.target.value })} />
            </div>
            <div className="gv-field">
              <label>Category</label>
              <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
                {CATEGORIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </div>
            <div className="gv-field">
              <label>Priority</label>
              <select value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })}>
                {PRIORITIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </div>
            <div className="gv-field">
              <label>Assigned to</label>
              <SearchSelect ariaLabel="Assigned to" placeholder="Select a SaaS Admin" emptyText="No admin found"
                value={form.assignedAdminId} options={adminOptions}
                onChange={(id) => setForm({ ...form, assignedAdminId: id })} />
            </div>
            <div className="gv-field" style={{ gridColumn: '1 / -1' }}>
              <label>Subject</label>
              <input value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} />
            </div>
            <div className="gv-field" style={{ gridColumn: '1 / -1' }}>
              <label>Description</label>
              <textarea rows={4} value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })} />
            </div>
          </div>
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            <button type="button" className="gv-btn" style={{ width: 'auto' }} disabled={busy}
              onClick={() => void save()}>
              {busy ? <><VaultWheel size="sm" /> Saving…</> : editingId ? 'Update ticket' : 'Create support ticket'}
            </button>
            {editingId && (
              <ActionButton action="cancel" disabled={busy}
                onClick={() => { setEditingId(null); setForm(EMPTY_FORM); setTab('existing'); }}>
                Cancel edit
              </ActionButton>
            )}
          </div>
        </div>
      )}

      {tab === 'existing' && (
        <>
          <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'end', marginBottom: '1rem' }}>
            <div className="gv-field" style={{ marginBottom: 0 }}>
              <label>Status</label>
              <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                <option value="">All</option>
                {STATUSES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </div>
            <div className="gv-field" style={{ marginBottom: 0 }}>
              <label>Priority</label>
              <select value={priorityFilter} onChange={(e) => setPriorityFilter(e.target.value)}>
                <option value="">All</option>
                {PRIORITIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </div>
            <CompanyPicker label="Company" value={companyFilter} options={options.companies}
              onChange={setCompanyFilter} allLabel="All companies" />
            <span style={{ flex: 1 }} />
            <ShowDeletedToggle showDeleted={showDeleted} noun="support tickets"
              onToggle={() => { setShowDeleted((v) => !v); setDeleteId(null); setDeleteReason(''); }} />
          </div>

          {summary && <SummaryStrip loading={false} items={summaryItems} />}
          {rows === null && <ListLoading />}
          {rows && rows.length === 0 && !error && (
            <ListEmpty>{showDeleted ? 'No deleted support tickets.' : 'No support tickets yet.'}</ListEmpty>
          )}
          {rows && rows.length > 0 && (
            <>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem 0.75rem', alignItems: 'center' }}>
                <div style={{ flex: '1 1 16rem', minWidth: 0 }}>
                  <RecordPagerBar pager={pager} noun="support tickets" />
                </div>
                <ListExportButtons
                  title={showDeleted ? 'Deleted Support Tickets' : 'Support Tickets'}
                  rows={pager.filteredRows}
                  criteria={[
                    pager.query && `Search: "${pager.query}"`,
                    statusFilter && `Status: ${labelOf(STATUSES, statusFilter)}`,
                    priorityFilter && `Priority: ${labelOf(PRIORITIES, priorityFilter)}`,
                    companyFilter && `Company: ${options.companies.find((c) => c.id === companyFilter)?.name ?? ''}`,
                  ].filter(Boolean).join(' · ') || undefined}
                  columns={[
                    { header: 'Ticket', value: (t) => `${t.subject} — ${t.company_name}`, width: 44 },
                    { header: 'Status', value: (t) => (t.deleted_at ? 'Deleted' : labelOf(STATUSES, t.status)), width: 16 },
                    { header: 'Priority', value: (t) => labelOf(PRIORITIES, t.priority), width: 14 },
                    { header: 'Category', value: (t) => labelOf(CATEGORIES, t.category), width: 18 },
                    { header: 'Assigned', value: (t) => t.assigned_admin_name, width: 20 },
                    { header: 'Age (hours)', value: (t) => t.ageHours, kind: 'count', width: 14 },
                    { header: 'Created', value: (t) => t.created_at, kind: 'date', width: 16 },
                  ]}
                />
              </div>
              <div className="gv-table-wrap">
                <table className="gv-table" style={{ width: '100%' }}>
                  <thead>
                    <tr>
                      <th>Ticket</th><th>Status</th><th>Priority</th><th>Assigned</th>
                      <th>Age</th><th>Created</th><th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pager.pageRows.map((t) => (
                      <Fragment key={t.id}>
                        <tr>
                          <td>
                            <strong>{t.subject}</strong>
                            <div className="gv-muted">
                              {t.company_name}{t.branch_name ? ` · ${t.branch_name}` : ''} · {t.reported_by_name}
                              {t.reply_count > 0 ? ` · ${t.reply_count} repl${t.reply_count === 1 ? 'y' : 'ies'}` : ''}
                            </div>
                          </td>
                          <td style={{ whiteSpace: 'nowrap' }}>{statusBadge(t)}</td>
                          <td style={{ whiteSpace: 'nowrap' }}>
                            {t.priority === 'urgent' || t.priority === 'high'
                              ? <ToneBadge tone="danger">{labelOf(PRIORITIES, t.priority)}</ToneBadge>
                              : labelOf(PRIORITIES, t.priority)}
                          </td>
                          <td>{t.assigned_admin_name ?? <span className="gv-muted">Unassigned</span>}</td>
                          <td style={{ whiteSpace: 'nowrap' }}>
                            {fmtAge(t)}
                            {t.slaBreached && !t.deleted_at && (
                              <> <ToneBadge tone="danger">{`SLA ${t.slaTargetHours} h`}</ToneBadge></>
                            )}
                          </td>
                          <td style={{ whiteSpace: 'nowrap' }}>{new Date(t.created_at).toLocaleDateString()}</td>
                          <td style={{ whiteSpace: 'nowrap' }}>
                            {deleteId === t.id && !t.deleted_at ? (
                              <InlineDeleteConfirm
                                impact={`Deleting the ticket "${t.subject}" removes it from the queue. It can be restored from Show deleted.`}
                                reason={deleteReason}
                                onReasonChange={setDeleteReason}
                                onConfirm={() => void remove(t)}
                                onCancel={() => { setDeleteId(null); setDeleteReason(''); }}
                                busy={busy}
                                reasonLabel="Reason for deleting this support ticket"
                              />
                            ) : (
                              <>
                                <ActionButton action="details" onClick={() => void openDetail(t.id)}>
                                  Details
                                </ActionButton>
                                {!t.deleted_at && (
                                  <ActionButton action="edit" onClick={() => startEdit(t)}>Edit</ActionButton>
                                )}
                                {t.deleted_at && (
                                  <ActionButton action="restore"
                                    onClick={() => setPending({ kind: 'restore', ticket: t })}>
                                    Restore
                                  </ActionButton>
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

      {detail && (
        <DetailsDialog
          title={detail.subject}
          badge={statusBadge(detail)}
          onClose={() => setDetail(null)}
          actions={deleteId === detail.id ? undefined : detailActions(detail)}
        >
          <div style={{ display: 'flex', gap: '0.5rem 1.25rem', flexWrap: 'wrap', marginBottom: '0.75rem' }}>
            <span><span className="gv-muted">Company: </span>{detail.company_name}</span>
            {detail.branch_name && <span><span className="gv-muted">Branch: </span>{detail.branch_name}</span>}
            <span><span className="gv-muted">Reported by: </span>{detail.reported_by_name}</span>
            {detail.reported_by_phone && <span><span className="gv-muted">Phone: </span>{detail.reported_by_phone}</span>}
            {detail.reported_by_email && <span><span className="gv-muted">Email: </span>{detail.reported_by_email}</span>}
            <span><span className="gv-muted">Category: </span>{labelOf(CATEGORIES, detail.category)}</span>
            <span><span className="gv-muted">Priority: </span>{labelOf(PRIORITIES, detail.priority)}</span>
            <span><span className="gv-muted">Status: </span>{labelOf(STATUSES, detail.status)}</span>
            <span><span className="gv-muted">Age: </span>{fmtAge(detail)}{detail.slaBreached ? ` (SLA ${detail.slaTargetHours} h passed)` : ''}</span>
            <span><span className="gv-muted">Created: </span>{fmtWhen(detail.created_at)}</span>
            {detail.first_response_at && <span><span className="gv-muted">First reply: </span>{fmtWhen(detail.first_response_at)}</span>}
            {detail.resolved_at && <span><span className="gv-muted">Resolved: </span>{fmtWhen(detail.resolved_at)}</span>}
            {detail.closed_at && <span><span className="gv-muted">Closed: </span>{fmtWhen(detail.closed_at)}</span>}
            {detail.reopened_count > 0 && <span><span className="gv-muted">Reopened: </span>{detail.reopened_count}×</span>}
          </div>
          <p style={{ margin: '0 0 1rem', whiteSpace: 'pre-wrap' }}>{detail.description}</p>

          {deleteId === detail.id && !detail.deleted_at && (
            <div style={{ marginBottom: '1rem' }}>
              <InlineDeleteConfirm
                impact={`Deleting the ticket "${detail.subject}" removes it from the queue. It can be restored from Show deleted.`}
                reason={deleteReason}
                onReasonChange={setDeleteReason}
                onConfirm={() => void remove(detail)}
                onCancel={() => { setDeleteId(null); setDeleteReason(''); }}
                busy={busy}
                reasonLabel="Reason for deleting this support ticket"
              />
            </div>
          )}

          {!detail.deleted_at && (
            <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'end', marginBottom: '1rem' }}>
              <div className="gv-field" style={{ marginBottom: 0, minWidth: 'min(16rem, 100%)' }}>
                <label>Assigned to</label>
                <SearchSelect ariaLabel="Assigned to" placeholder="Select a SaaS Admin" emptyText="No admin found"
                  value={assignId} options={adminOptions} onChange={setAssignId} />
              </div>
              <ActionButton action="permissions" disabled={busy || assignId === (detail.assigned_admin_id ?? '')}
                onClick={() => void assign()}>
                Assign
              </ActionButton>
            </div>
          )}

          <h4 style={{ margin: '0 0 0.5rem' }}>Replies</h4>
          {detail.replies.length === 0 && <p className="gv-muted" style={{ margin: 0 }}>No replies yet.</p>}
          <div style={{ display: 'grid', gap: '0.6rem' }}>
            {detail.replies.map((r) => (
              <div key={r.id} className="gv-card" style={{ padding: '0.6rem 0.8rem' }}>
                <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
                  <strong>{r.author_name}</strong>
                  {r.is_internal_note && <ToneBadge tone="muted">Internal note</ToneBadge>}
                  {r.deleted_at && <DeletedBadge />}
                  <span className="gv-muted">{fmtWhen(r.created_at)}</span>
                  <span style={{ flex: 1 }} />
                  {!r.deleted_at && replyEditId !== r.id && replyDeleteId !== r.id && (
                    <>
                      <ActionButton action="edit" disabled={busy}
                        onClick={() => { setReplyEditId(r.id); setReplyEditBody(r.body); }}>
                        Edit
                      </ActionButton>
                      <ActionButton action="delete" disabled={busy}
                        onClick={() => { setReplyDeleteId(r.id); setReplyDeleteReason(''); }}>
                        Delete
                      </ActionButton>
                    </>
                  )}
                  {r.deleted_at && (
                    <ActionButton action="restore" disabled={busy} onClick={() => void restoreReply(r.id)}>
                      Restore
                    </ActionButton>
                  )}
                </div>
                {replyEditId === r.id ? (
                  <div className="gv-field" style={{ marginTop: '0.5rem' }}>
                    <textarea rows={3} value={replyEditBody} aria-label="Edit reply"
                      onChange={(e) => setReplyEditBody(e.target.value)} />
                    <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.4rem' }}>
                      <ActionButton action="confirm" disabled={busy || !replyEditBody.trim()}
                        onClick={() => void saveReplyEdit(r.id)}>
                        Save reply
                      </ActionButton>
                      <ActionButton action="cancel" disabled={busy} onClick={() => setReplyEditId(null)}>
                        Cancel
                      </ActionButton>
                    </div>
                  </div>
                ) : replyDeleteId === r.id ? (
                  <div style={{ marginTop: '0.5rem' }}>
                    <InlineDeleteConfirm
                      impact="Deleting this reply hides it from the ticket. It can be restored here."
                      reason={replyDeleteReason}
                      onReasonChange={setReplyDeleteReason}
                      onConfirm={() => void removeReply(r.id)}
                      onCancel={() => { setReplyDeleteId(null); setReplyDeleteReason(''); }}
                      busy={busy}
                      reasonLabel="Reason for deleting this reply"
                    />
                  </div>
                ) : (
                  <p style={{ margin: '0.35rem 0 0', whiteSpace: 'pre-wrap' }}>{r.body}</p>
                )}
              </div>
            ))}
          </div>

          {!detail.deleted_at && detail.status !== 'closed' && (
            <div className="gv-field" style={{ marginTop: '1rem' }}>
              <label>{replyInternal ? 'Internal note' : 'Reply'}</label>
              <textarea rows={3} value={replyBody} onChange={(e) => setReplyBody(e.target.value)} />
              <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'center', marginTop: '0.4rem' }}>
                <label style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', whiteSpace: 'nowrap' }}>
                  <input type="checkbox" style={{ width: '1rem', height: '1rem', flex: 'none' }} checked={replyInternal}
                    onChange={(e) => setReplyInternal(e.target.checked)} />
                  Internal note
                </label>
                <ActionButton action="sendMessage" disabled={busy || !replyBody.trim()}
                  onClick={() => void addReply()}>
                  {replyInternal ? 'Add internal note' : 'Add reply'}
                </ActionButton>
              </div>
            </div>
          )}
          {!detail.deleted_at && detail.status === 'closed' && (
            <p className="gv-muted" style={{ marginTop: '1rem' }}>Closed — reopen the ticket to reply.</p>
          )}
        </DetailsDialog>
      )}

      {pending && (
        <ConfirmAction
          title={pending.kind === 'reopen' ? 'Reopen ticket?'
            : pending.kind === 'restore' ? 'Restore support ticket'
            : `Mark ${labelOf(STATUSES, pending.status ?? '').toLowerCase()}?`}
          impact={pending.kind === 'reopen'
            ? `"${pending.ticket.subject}" (${pending.ticket.company_name}) returns to Open.`
            : pending.kind === 'restore'
              ? `Restoring "${pending.ticket.subject}" returns it to the queue as ${labelOf(STATUSES, pending.ticket.status)}.`
              : `"${pending.ticket.subject}" (${pending.ticket.company_name}) is marked ${labelOf(STATUSES, pending.status ?? '')}.`}
          confirmLabel={pending.kind === 'reopen' ? 'Reopen'
            : pending.kind === 'restore' ? 'Confirm restore'
            : labelOf(STATUSES, pending.status ?? '')}
          busyLabel="Working…"
          busy={busy}
          onConfirm={() => void runPending()}
          onCancel={() => setPending(null)}
        />
      )}
    </div>
  );
}
