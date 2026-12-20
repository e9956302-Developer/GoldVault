'use client';
import { ShortcutGuide } from '../page-shortcuts';
import { Fragment, useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { RecordTabs, type RecordTabKey } from '@/components/record-tabs';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';
import { ListExportButtons } from '@/components/list-export-buttons';
import { SummaryStrip } from '@/components/summary-strip';
import { ContactInput } from '@/components/contact-input';
import {
  ActionButton, ConfirmAction, DeletedBadge, DetailsDialog,
  InlineDeleteConfirm, ListEmpty, ListLoading, ShowDeletedToggle, ToneBadge,
} from '@/components/record-actions';

// SaaS Admin Reminders (Phase A option 1): event / call / potential
// customer / other, with repeat, priority, snooze and complete.
// Existing tab is the master-page default; Edit reuses the Create tab.

interface Reminder {
  id: string;
  type: 'event' | 'call' | 'potential_customer' | 'other';
  title: string;
  details: string | null;
  person: string | null;
  company_name: string | null;
  phone: string | null;
  whatsapp: string | null;
  email: string | null;
  remind_at: string;
  repeat: 'none' | 'daily' | 'weekly' | 'monthly';
  priority: 'low' | 'normal' | 'high';
  status: 'pending' | 'done' | 'snoozed';
  snoozed_until: string | null;
  lead_id: string | null;
  lead_person: string | null;
  lead_shop: string | null;
  created_at: string;
  deleted_at: string | null;
}

interface DueCount { overdue: number; today: number; due: number; upcoming: number; open: number; done: number; total: number }

const TYPE_LABEL: Record<string, string> = {
  event: 'Event', call: 'Call', potential_customer: 'Potential customer', other: 'Other',
};
const REPEAT_LABEL: Record<string, string> = {
  none: 'No repeat', daily: 'Daily', weekly: 'Weekly', monthly: 'Monthly',
};
const PRIORITY_LABEL: Record<string, string> = { low: 'Low', normal: 'Normal', high: 'High' };

const tzOffset = () => -new Date().getTimezoneOffset();

function toLocalInput(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function defaultRemindAt(): string {
  const d = new Date(Date.now() + 3600000);
  d.setMinutes(0, 0, 0);
  return toLocalInput(d.toISOString());
}
function fmtWhen(iso: string): string {
  return new Date(iso).toLocaleString([], {
    day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
  });
}
function effectiveAt(r: Reminder): string {
  return r.status === 'snoozed' && r.snoozed_until ? r.snoozed_until : r.remind_at;
}
function isOverdue(r: Reminder): boolean {
  return !r.deleted_at && r.status !== 'done' && new Date(effectiveAt(r)).getTime() < Date.now();
}

interface FormState {
  type: string; title: string; details: string; person: string; companyName: string;
  phone: string; whatsapp: string; email: string; remindAt: string;
  repeat: string; priority: string;
}
const emptyForm = (): FormState => ({
  type: 'call', title: '', details: '', person: '', companyName: '',
  phone: '', whatsapp: '', email: '', remindAt: defaultRemindAt(),
  repeat: 'none', priority: 'normal',
});

export default function RemindersPage() {
  const [tab, setTab] = useState<RecordTabKey>('existing');
  const [rows, setRows] = useState<Reminder[] | null>(null);
  const [counts, setCounts] = useState<DueCount | null>(null);
  const [form, setForm] = useState<FormState>(emptyForm);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [dueFilter, setDueFilter] = useState('');
  const [showDeleted, setShowDeleted] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [detailsId, setDetailsId] = useState<string | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [deleteReason, setDeleteReason] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState<
    { kind: 'complete' | 'reopen' | 'restore'; row: Reminder } | null
  >(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const qs = new URLSearchParams({ tzOffset: String(tzOffset()) });
      if (statusFilter) qs.set('status', statusFilter);
      if (typeFilter) qs.set('type', typeFilter);
      if (dueFilter) qs.set('due', dueFilter);
      if (showDeleted) qs.set('includeDeleted', 'true');
      const all = await api<Reminder[]>(`/admin/reminders?${qs}`);
      setRows(showDeleted ? all.filter((r) => r.deleted_at) : all);
      setCounts(await api<DueCount>(`/admin/reminders/due-count?tzOffset=${tzOffset()}`));
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not load reminders'); }
  }, [statusFilter, typeFilter, dueFilter, showDeleted]);

  useEffect(() => { load(); }, [load]);

  function startCreate() {
    setEditingId(null);
    setForm(emptyForm());
    setError(''); setNotice('');
    setTab('create');
  }

  function startEdit(r: Reminder) {
    setEditingId(r.id);
    setForm({
      type: r.type, title: r.title, details: r.details ?? '', person: r.person ?? '',
      companyName: r.company_name ?? '', phone: r.phone ?? '', whatsapp: r.whatsapp ?? '',
      email: r.email ?? '', remindAt: toLocalInput(r.remind_at),
      repeat: r.repeat, priority: r.priority,
    });
    setDetailsId(null);
    setError(''); setNotice('');
    setTab('create');
  }

  async function save() {
    if (!form.title.trim()) { setError('Title is required'); return; }
    if (!form.remindAt) { setError('Remind at is required'); return; }
    setBusy(true); setError(''); setNotice('');
    const body = {
      type: form.type, title: form.title.trim(), details: form.details.trim() || null,
      person: form.person.trim() || null, companyName: form.companyName.trim() || null,
      phone: form.phone.trim() || null, whatsapp: form.whatsapp.trim() || null,
      email: form.email.trim() || null,
      remindAt: new Date(form.remindAt).toISOString(),
      repeat: form.repeat, priority: form.priority,
    };
    try {
      if (editingId) {
        await api(`/admin/reminders/${editingId}`, { method: 'PATCH', body: JSON.stringify(body) });
        setNotice(`Reminder “${body.title}” updated.`);
      } else {
        await api('/admin/reminders', { method: 'POST', body: JSON.stringify(body) });
        setNotice(`Reminder “${body.title}” created for ${fmtWhen(body.remindAt)}.`);
      }
      setEditingId(null);
      setForm(emptyForm());
      setTab('existing');
      load();
    } catch (e) { setError(e instanceof Error ? e.message : 'Save failed'); }
    finally { setBusy(false); }
  }

  async function act(r: Reminder, path: string, body?: unknown, doneMsg?: string) {
    setError(''); setNotice('');
    try {
      const res = await api<Reminder>(`/admin/reminders/${r.id}/${path}`, {
        method: 'POST', body: body ? JSON.stringify(body) : undefined,
      });
      setNotice(doneMsg ?? (path === 'complete' && res.status === 'pending'
        ? `“${r.title}” done — next ${fmtWhen(res.remind_at)}.`
        : `“${r.title}” ${path === 'complete' ? 'marked done' : path === 'reopen' ? 'reopened' : 'updated'}.`));
      setDetailsId(null);
      load();
      return true;
    } catch (e) { setError(e instanceof Error ? e.message : 'Action failed'); return false; }
  }

  async function snooze(r: Reminder, hours: number, label: string) {
    await act(r, 'snooze', { hours }, `“${r.title}” snoozed ${label}.`);
  }

  async function remove(r: Reminder) {
    setDeleting(true); setError(''); setNotice('');
    try {
      await api(`/admin/reminders/${r.id}`, { method: 'DELETE', body: JSON.stringify({ reason: deleteReason.trim() }) });
      setNotice(`Reminder “${r.title}” deleted.`);
      setDeleteId(null); setDeleteReason(''); setDetailsId(null);
      load();
    } catch (e) { setError(e instanceof Error ? e.message : 'Delete failed'); }
    finally { setDeleting(false); }
  }

  async function runPendingConfirm() {
    if (!pendingConfirm) return;
    setConfirmBusy(true);
    try {
      const { kind, row } = pendingConfirm;
      if (kind === 'restore') {
        setError(''); setNotice('');
        try {
          await api(`/admin/reminders/${row.id}/restore`, { method: 'POST' });
          setNotice(`Reminder “${row.title}” restored.`);
          setDetailsId(null);
          load();
        } catch (e) { setError(e instanceof Error ? e.message : 'Restore failed'); }
      } else {
        await act(row, kind);
      }
    } finally { setConfirmBusy(false); setPendingConfirm(null); }
  }

  const pager = useRecordPager(rows ?? [], (r) => [
    r.title, TYPE_LABEL[r.type], r.person ?? '', r.company_name ?? '',
    r.phone ?? '', r.whatsapp ?? '', r.email ?? '', r.details ?? '', r.status,
    r.lead_person ?? '', r.lead_shop ?? '',
  ].join(' '));

  function statusBadge(r: Reminder) {
    if (r.deleted_at) return <DeletedBadge />;
    if (r.status === 'done') return <ToneBadge tone="muted">Done</ToneBadge>;
    if (isOverdue(r)) return <ToneBadge tone="danger">Overdue</ToneBadge>;
    if (r.status === 'snoozed') return <ToneBadge tone="muted">Snoozed</ToneBadge>;
    return <ToneBadge tone="ok">Pending</ToneBadge>;
  }

  // Full action set — Details pop-up footer (row keeps Details + one
  // primary action).
  function reminderActions(r: Reminder) {
    if (r.deleted_at) {
      return (
        <ActionButton action="restore" onClick={() => setPendingConfirm({ kind: 'restore', row: r })}>
          Restore
        </ActionButton>
      );
    }
    return (
      <>
        <ActionButton action="edit" onClick={() => startEdit(r)}>Edit</ActionButton>
        {r.status !== 'done' && (
          <>
            <ActionButton action="confirm" onClick={() => setPendingConfirm({ kind: 'complete', row: r })}>
              Mark done
            </ActionButton>
            <ActionButton action="extend" onClick={() => void snooze(r, 1, '1 hour')}>
              Snooze 1 hour
            </ActionButton>
            <ActionButton action="history" onClick={() => void snooze(r, 24, '1 day')}>
              Snooze 1 day
            </ActionButton>
          </>
        )}
        {r.status === 'done' && (
          <ActionButton action="reopen" onClick={() => setPendingConfirm({ kind: 'reopen', row: r })}>
            Reopen
          </ActionButton>
        )}
        <ActionButton action="delete" onClick={() => { setDeleteId(r.id); setDeleteReason(''); }}>
          Delete
        </ActionButton>
      </>
    );
  }

  function primaryAction(r: Reminder) {
    if (r.deleted_at) {
      return (
        <ActionButton action="restore" onClick={() => setPendingConfirm({ kind: 'restore', row: r })}>
          Restore
        </ActionButton>
      );
    }
    if (r.status === 'done') {
      return (
        <ActionButton action="reopen" onClick={() => setPendingConfirm({ kind: 'reopen', row: r })}>
          Reopen
        </ActionButton>
      );
    }
    return (
      <ActionButton action="confirm" onClick={() => setPendingConfirm({ kind: 'complete', row: r })}>
        Done
      </ActionButton>
    );
  }

  const detailsRow = detailsId ? (rows ?? []).find((r) => r.id === detailsId) ?? null : null;
  const pickDue = (due: string) => { setDueFilter(due); setShowDeleted(false); };

  return (
    <div>
      <ShortcutGuide tab={tab} setTab={(t) => { if (t === 'create' && tab !== 'create') startCreate(); else setTab(t); }} />
      <RecordTabs
        createLabel={editingId ? 'Edit Reminder' : 'Create New Reminder'}
        existingLabel={`Existing Reminders${counts ? ` (${counts.total})` : ''}`}
        active={tab}
        onChange={(t) => { if (t === 'create' && tab !== 'create') startCreate(); else setTab(t); }}
      />
      {error && <p role="alert" className="gv-error">{error}</p>}
      {notice && <p data-gv-success role="status" className="gv-notice">{notice}</p>}

      {tab === 'create' && (
        <div className="gv-card" style={{ padding: '1rem', marginBottom: '1rem' }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(13rem, 100%), 1fr))', gap: '0 1rem' }}>
            <div className="gv-field">
              <label>Type</label>
              <select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
                {Object.entries(TYPE_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </div>
            <div className="gv-field">
              <label>Title</label>
              <input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} data-autofocus />
            </div>
            <div className="gv-field">
              <label>Remind at</label>
              <input type="datetime-local" value={form.remindAt} onChange={(e) => setForm({ ...form, remindAt: e.target.value })} />
            </div>
            <div className="gv-field">
              <label>Repeat</label>
              <select value={form.repeat} onChange={(e) => setForm({ ...form, repeat: e.target.value })}>
                {Object.entries(REPEAT_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </div>
            <div className="gv-field">
              <label>Priority</label>
              <select value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })}>
                {Object.entries(PRIORITY_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </div>
            <div className="gv-field">
              <label>Person</label>
              <input value={form.person} onChange={(e) => setForm({ ...form, person: e.target.value })} />
            </div>
            <div className="gv-field">
              <label>Company</label>
              <input value={form.companyName} onChange={(e) => setForm({ ...form, companyName: e.target.value })} />
            </div>
            <div className="gv-field">
              <label>Phone</label>
              <ContactInput kind="phone" label="Phone" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
            </div>
            <div className="gv-field">
              <label>WhatsApp</label>
              <ContactInput kind="mobile" label="WhatsApp" value={form.whatsapp} onChange={(e) => setForm({ ...form, whatsapp: e.target.value })} />
            </div>
            <div className="gv-field">
              <label>Email</label>
              <ContactInput kind="email" label="Email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            </div>
            <div className="gv-field" style={{ gridColumn: '1 / -1' }}>
              <label>Details</label>
              <textarea rows={3} value={form.details} onChange={(e) => setForm({ ...form, details: e.target.value })} />
            </div>
          </div>
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            <button type="button" className="gv-btn" style={{ width: 'auto' }} disabled={busy || !form.title.trim() || !form.remindAt} onClick={() => void save()}>
              {editingId ? 'Save reminder' : 'Create reminder'}
            </button>
            {editingId && (
              <ActionButton action="cancel" onClick={() => { setEditingId(null); setForm(emptyForm()); setTab('existing'); }}>
                Cancel edit
              </ActionButton>
            )}
          </div>
        </div>
      )}

      {tab === 'existing' && (
        <>
          <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'center', marginBottom: '1rem' }}>
            <label>
              Due{' '}
              <select value={dueFilter} onChange={(e) => setDueFilter(e.target.value)} style={{ padding: '0.45rem 0.6rem', borderRadius: '0.5rem', border: '1px solid var(--gv-line)' }}>
                <option value="">All</option>
                <option value="overdue">Overdue</option>
                <option value="today">Today</option>
                <option value="upcoming">Upcoming</option>
              </select>
            </label>
            <label>
              Status{' '}
              <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} style={{ padding: '0.45rem 0.6rem', borderRadius: '0.5rem', border: '1px solid var(--gv-line)' }}>
                <option value="">All</option>
                <option value="pending">Pending</option>
                <option value="snoozed">Snoozed</option>
                <option value="done">Done</option>
              </select>
            </label>
            <label>
              Type{' '}
              <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} style={{ padding: '0.45rem 0.6rem', borderRadius: '0.5rem', border: '1px solid var(--gv-line)' }}>
                <option value="">All</option>
                {Object.entries(TYPE_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </label>
            <span style={{ flex: 1 }} />
            <ShowDeletedToggle
              showDeleted={showDeleted}
              noun="reminders"
              onToggle={() => { setShowDeleted((v) => !v); setDetailsId(null); setDeleteId(null); setDeleteReason(''); }}
            />
          </div>

          {!(error && rows === null) && (
            <SummaryStrip
              loading={counts === null}
              items={[
                { label: 'All reminders', value: counts?.total ?? 0, tone: 'details', onClick: () => { pickDue(''); setStatusFilter(''); }, active: !dueFilter && !statusFilter && !showDeleted },
                { label: 'Overdue', value: counts?.overdue ?? 0, tone: 'delete', onClick: () => pickDue('overdue'), active: dueFilter === 'overdue' && !showDeleted },
                { label: 'Due today', value: counts?.today ?? 0, tone: 'extend', onClick: () => pickDue('today'), active: dueFilter === 'today' && !showDeleted },
                { label: 'Upcoming', value: counts?.upcoming ?? 0, tone: 'history', onClick: () => pickDue('upcoming'), active: dueFilter === 'upcoming' && !showDeleted },
                { label: 'Done', value: counts?.done ?? 0, tone: 'confirm', onClick: () => { setStatusFilter('done'); pickDue(''); }, active: statusFilter === 'done' && !showDeleted },
              ]}
            />
          )}

          {rows === null && <ListLoading />}
          {rows && rows.length === 0 && !error && (
            <ListEmpty>{showDeleted ? 'No deleted reminders.' : 'No reminders match. Create one from the Create New Reminder tab.'}</ListEmpty>
          )}
          {rows && rows.length > 0 && (
            <>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem 0.75rem', alignItems: 'center' }}>
                <div style={{ flex: '1 1 16rem', minWidth: 0 }}>
                  <RecordPagerBar pager={pager} noun="reminders" />
                </div>
                <ListExportButtons
                  title={showDeleted ? 'Deleted Reminders' : 'Reminders'}
                  rows={pager.filteredRows}
                  criteria={[
                    pager.query && `Search: "${pager.query}"`,
                    dueFilter && `Due: ${dueFilter}`,
                    statusFilter && `Status: ${statusFilter}`,
                    typeFilter && `Type: ${TYPE_LABEL[typeFilter]}`,
                  ].filter(Boolean).join(' · ') || undefined}
                  columns={[
                    { header: 'Reminder', value: (r) => r.title, width: 36 },
                    { header: 'Type', value: (r) => TYPE_LABEL[r.type], width: 20 },
                    { header: 'Person / Company', value: (r) => [r.person, r.company_name].filter(Boolean).join(' · '), width: 30 },
                    { header: 'Phone', value: (r) => r.phone, width: 18 },
                    { header: 'WhatsApp', value: (r) => r.whatsapp, width: 18 },
                    { header: 'Email', value: (r) => r.email, width: 28 },
                    { header: 'Remind at', value: (r) => fmtWhen(effectiveAt(r)), width: 22 },
                    { header: 'Repeat', value: (r) => REPEAT_LABEL[r.repeat], width: 14 },
                    { header: 'Priority', value: (r) => PRIORITY_LABEL[r.priority], width: 12 },
                    { header: 'Status', value: (r) => (r.deleted_at ? 'Deleted' : isOverdue(r) ? 'Overdue' : r.status), width: 14 },
                  ]}
                />
              </div>
              <div className="gv-table-wrap">
                <table className="gv-table" style={{ width: '100%', minWidth: 0 }}>
                  <thead>
                    <tr><th>Reminder</th><th>Type</th><th>Remind at</th><th>Status</th><th>Action</th></tr>
                  </thead>
                  <tbody>
                    {pager.pageRows.map((r) => (
                      <Fragment key={r.id}>
                        <tr>
                          <td>
                            <strong>{r.title}</strong>
                            <div className="gv-muted">
                              {[r.person, r.company_name, r.phone || r.whatsapp, r.priority === 'high' ? 'High priority' : null].filter(Boolean).join(' · ') || '—'}
                            </div>
                          </td>
                          <td>{TYPE_LABEL[r.type]}</td>
                          <td style={{ whiteSpace: 'nowrap' }}>
                            {fmtWhen(effectiveAt(r))}
                            {r.repeat !== 'none' && <div className="gv-muted">Repeats {REPEAT_LABEL[r.repeat].toLowerCase()}</div>}
                            {r.status === 'snoozed' && <div className="gv-muted">Snoozed from {fmtWhen(r.remind_at)}</div>}
                          </td>
                          <td style={{ whiteSpace: 'nowrap' }}>{statusBadge(r)}</td>
                          <td style={{ whiteSpace: 'nowrap' }}>
                            {deleteId === r.id && !r.deleted_at ? (
                              <InlineDeleteConfirm
                                impact={`Deleting “${r.title}” removes it from your reminders. It can be restored from Show deleted.`}
                                reason={deleteReason}
                                onReasonChange={setDeleteReason}
                                onConfirm={() => void remove(r)}
                                onCancel={() => { setDeleteId(null); setDeleteReason(''); }}
                                busy={deleting}
                                reasonLabel="Reason for deleting this reminder"
                              />
                            ) : (
                              <>
                                <ActionButton action="details" onClick={() => setDetailsId(r.id)}>Details</ActionButton>
                                {primaryAction(r)}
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

      {detailsRow && (
        <DetailsDialog
          title={detailsRow.title}
          badge={statusBadge(detailsRow)}
          onClose={() => setDetailsId(null)}
          actions={reminderActions(detailsRow)}
        >
          <div style={{ display: 'flex', gap: '0.5rem 1.25rem', flexWrap: 'wrap' }}>
            <span><span className="gv-muted">Type: </span>{TYPE_LABEL[detailsRow.type]}</span>
            <span><span className="gv-muted">Remind at: </span>{fmtWhen(detailsRow.remind_at)}</span>
            {detailsRow.status === 'snoozed' && detailsRow.snoozed_until && (
              <span><span className="gv-muted">Snoozed until: </span>{fmtWhen(detailsRow.snoozed_until)}</span>
            )}
            <span><span className="gv-muted">Repeat: </span>{REPEAT_LABEL[detailsRow.repeat]}</span>
            <span><span className="gv-muted">Priority: </span>{PRIORITY_LABEL[detailsRow.priority]}</span>
            {detailsRow.person && <span><span className="gv-muted">Person: </span>{detailsRow.person}</span>}
            {detailsRow.company_name && <span><span className="gv-muted">Company: </span>{detailsRow.company_name}</span>}
            {detailsRow.phone && <span><span className="gv-muted">Phone: </span>{detailsRow.phone}</span>}
            {detailsRow.whatsapp && <span><span className="gv-muted">WhatsApp: </span>{detailsRow.whatsapp}</span>}
            {detailsRow.email && <span><span className="gv-muted">Email: </span>{detailsRow.email}</span>}
            {(detailsRow.lead_person || detailsRow.lead_shop) && (
              <span><span className="gv-muted">Lead: </span>{[detailsRow.lead_person, detailsRow.lead_shop].filter(Boolean).join(' · ')}</span>
            )}
            {detailsRow.details && <span><span className="gv-muted">Details: </span>{detailsRow.details}</span>}
          </div>
          {deleteId === detailsRow.id && !detailsRow.deleted_at && (
            <div style={{ marginTop: '0.75rem' }}>
              <InlineDeleteConfirm
                impact={`Deleting “${detailsRow.title}” removes it from your reminders. It can be restored from Show deleted.`}
                reason={deleteReason}
                onReasonChange={setDeleteReason}
                onConfirm={() => void remove(detailsRow)}
                onCancel={() => { setDeleteId(null); setDeleteReason(''); }}
                busy={deleting}
                reasonLabel="Reason for deleting this reminder"
              />
            </div>
          )}
        </DetailsDialog>
      )}

      {pendingConfirm && (
        <ConfirmAction
          title={
            pendingConfirm.kind === 'complete' ? 'Mark reminder done?'
              : pendingConfirm.kind === 'reopen' ? 'Reopen reminder?'
                : 'Restore reminder'
          }
          impact={
            pendingConfirm.kind === 'complete'
              ? pendingConfirm.row.repeat !== 'none'
                ? `“${pendingConfirm.row.title}” is marked done for ${fmtWhen(pendingConfirm.row.remind_at)} and repeats ${REPEAT_LABEL[pendingConfirm.row.repeat].toLowerCase()} — the next occurrence is set automatically.`
                : `“${pendingConfirm.row.title}” (${fmtWhen(pendingConfirm.row.remind_at)}) is marked done.`
              : pendingConfirm.kind === 'reopen'
                ? `“${pendingConfirm.row.title}” returns to Pending for ${fmtWhen(pendingConfirm.row.remind_at)}.`
                : `Restoring “${pendingConfirm.row.title}” returns it to your reminders.`
          }
          confirmLabel={
            pendingConfirm.kind === 'complete' ? 'Mark done'
              : pendingConfirm.kind === 'reopen' ? 'Reopen' : 'Confirm restore'
          }
          busyLabel="Working…"
          busy={confirmBusy}
          onConfirm={() => void runPendingConfirm()}
          onCancel={() => setPendingConfirm(null)}
        />
      )}
    </div>
  );
}
