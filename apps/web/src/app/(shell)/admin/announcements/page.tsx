'use client';
import { ShortcutGuide } from '../page-shortcuts';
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
import { VaultWheel } from '@/components/vault-wheel';

// Announcements (SaaS Admin options plan, option 5, Phase B): publish a
// notice to all companies, selected companies, or companies on selected
// plans, inside a start/end window. Company users see it in the banner
// (components/announcement-banner.tsx); read/unread counts are per
// company, resolved by the API the same way the banner resolves.

interface Announcement {
  id: string; title: string; body: string; audience: string;
  company_ids: string[]; plan_ids: string[];
  starts_at: string; ends_at: string | null; priority: string; is_active: boolean;
  created_at: string; deleted_at: string | null;
  read_users: number; read_companies: number;
  audience_companies: number; unread_companies: number;
}
interface Options {
  companies: { id: string; name: string }[];
  plans: { id: string; name: string; duration_months: number; is_active: boolean }[];
}
interface Summary {
  total: number; live_now: number; scheduled: number; ended: number; inactive: number; deleted: number;
}
interface Reads {
  audienceCompanies: number; readCompanies: number; unreadCompanies: number; readUsers: number;
  companies: { company_id: string; company_name: string; read_users: number; first_read_at: string | null }[];
}

const AUDIENCES: [string, string][] = [
  ['all', 'All companies'],
  ['selected_companies', 'Selected companies'],
  ['selected_plans', 'Selected plans'],
];
const labelOf = (pairs: [string, string][], v: string) => pairs.find(([k]) => k === v)?.[1] ?? v;

function stateOf(a: Announcement): { label: string; tone: 'ok' | 'muted' | 'danger' } {
  if (a.deleted_at) return { label: 'Deleted', tone: 'danger' };
  if (!a.is_active) return { label: 'Inactive', tone: 'muted' };
  const now = Date.now();
  if (new Date(a.starts_at).getTime() > now) return { label: 'Scheduled', tone: 'muted' };
  if (a.ends_at && new Date(a.ends_at).getTime() <= now) return { label: 'Ended', tone: 'muted' };
  return { label: 'Live', tone: 'ok' };
}
function fmtWhen(iso: string | null) {
  return iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '—';
}
/** ISO -> datetime-local value in local time. */
function toLocalInput(iso: string | null) {
  if (!iso) return '';
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const EMPTY_FORM = {
  title: '', body: '', audience: 'all', companyIds: [] as string[], planIds: [] as string[],
  startsAt: '', endsAt: '', priority: 'normal', isActive: true,
};

export default function AnnouncementsPage() {
  const [rows, setRows] = useState<Announcement[] | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [options, setOptions] = useState<Options>({ companies: [], plans: [] });
  const [tab, setTab] = useState<RecordTabKey>('existing');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [audienceFilter, setAudienceFilter] = useState('');
  const [showDeleted, setShowDeleted] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [detail, setDetail] = useState<Announcement | null>(null);
  const [reads, setReads] = useState<Reads | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [deleteReason, setDeleteReason] = useState('');
  const [pending, setPending] = useState<
    { kind: 'restore' | 'activate' | 'deactivate'; row: Announcement } | null>(null);

  const fail = (err: any) => { setError(err?.message ?? String(err)); setNotice(''); };
  const note = (msg: string) => { setNotice(msg); setError(''); };

  const load = useCallback(async () => {
    try {
      const qs = new URLSearchParams();
      if (audienceFilter) qs.set('audience', audienceFilter);
      if (showDeleted) qs.set('includeDeleted', 'true');
      const [list, sum] = await Promise.all([
        api<Announcement[]>(`/admin/announcements${qs.toString() ? `?${qs}` : ''}`),
        api<Summary>('/admin/announcements/summary').catch(() => null),
      ]);
      setRows(showDeleted ? list.filter((r) => r.deleted_at) : list);
      setSummary(sum);
    } catch (err: any) { fail(err); }
  }, [audienceFilter, showDeleted]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    api<Options>('/admin/announcements/options').then(setOptions).catch(() => { /* pickers stay empty */ });
  }, []);

  async function openDetail(a: Announcement) {
    setDetail(a);
    setReads(null);
    try { setReads(await api<Reads>(`/admin/announcements/${a.id}/reads`)); }
    catch (err: any) { fail(err); }
  }

  function startEdit(a: Announcement) {
    setEditingId(a.id);
    setForm({
      title: a.title, body: a.body, audience: a.audience,
      companyIds: a.company_ids ?? [], planIds: a.plan_ids ?? [],
      startsAt: toLocalInput(a.starts_at), endsAt: toLocalInput(a.ends_at),
      priority: a.priority, isActive: a.is_active,
    });
    setDetail(null);
    setTab('create');
    setError(''); setNotice('');
  }

  async function save() {
    if (form.title.trim().length < 3) { setError('Enter a title.'); return; }
    if (form.body.trim().length < 3) { setError('Enter the announcement text.'); return; }
    if (form.audience === 'selected_companies' && form.companyIds.length === 0) {
      setError('Choose at least one company.'); return;
    }
    if (form.audience === 'selected_plans' && form.planIds.length === 0) {
      setError('Choose at least one plan.'); return;
    }
    if (form.startsAt && form.endsAt && new Date(form.endsAt) <= new Date(form.startsAt)) {
      setError('The end must be after the start.'); return;
    }
    setBusy(true);
    try {
      const payload = {
        title: form.title.trim(), body: form.body.trim(), audience: form.audience,
        companyIds: form.audience === 'selected_companies' ? form.companyIds : [],
        planIds: form.audience === 'selected_plans' ? form.planIds : [],
        startsAt: form.startsAt ? new Date(form.startsAt).toISOString() : null,
        endsAt: form.endsAt ? new Date(form.endsAt).toISOString() : null,
        priority: form.priority, isActive: form.isActive,
      };
      if (editingId) {
        await api(`/admin/announcements/${editingId}`, { method: 'PATCH', body: JSON.stringify(payload) });
        note('Announcement updated.');
      } else {
        await api('/admin/announcements', { method: 'POST', body: JSON.stringify(payload) });
        note('Announcement created.');
      }
      setForm(EMPTY_FORM); setEditingId(null); setTab('existing');
      await load();
    } catch (err: any) { fail(err); } finally { setBusy(false); }
  }

  async function runPending() {
    if (!pending) return;
    setBusy(true);
    try {
      const a = pending.row;
      if (pending.kind === 'restore') {
        await api(`/admin/announcements/${a.id}/restore`, { method: 'POST', body: '{}' });
        note('Announcement restored.');
      } else {
        await api(`/admin/announcements/${a.id}`, {
          method: 'PATCH', body: JSON.stringify({ isActive: pending.kind === 'activate' }),
        });
        note(pending.kind === 'activate' ? 'Announcement activated.' : 'Announcement deactivated.');
      }
      setPending(null); setDetail(null);
      await load();
    } catch (err: any) { fail(err); setPending(null); } finally { setBusy(false); }
  }

  async function remove(a: Announcement) {
    setBusy(true);
    try {
      await api(`/admin/announcements/${a.id}`, {
        method: 'DELETE', body: JSON.stringify({ reason: deleteReason.trim() }),
      });
      note('Announcement deleted.');
      setDeleteId(null); setDeleteReason(''); setDetail(null);
      await load();
    } catch (err: any) { fail(err); } finally { setBusy(false); }
  }

  const toggleIn = (key: 'companyIds' | 'planIds', id: string) =>
    setForm((f) => ({
      ...f,
      [key]: f[key].includes(id) ? f[key].filter((x) => x !== id) : [...f[key], id],
    }));

  const audienceNames = (a: Announcement) => {
    if (a.audience === 'selected_companies') {
      return (a.company_ids ?? [])
        .map((id) => options.companies.find((c) => c.id === id)?.name ?? id).join(', ');
    }
    if (a.audience === 'selected_plans') {
      return (a.plan_ids ?? [])
        .map((id) => options.plans.find((p) => p.id === id)?.name ?? id).join(', ');
    }
    return 'All companies';
  };

  const pager = useRecordPager(rows ?? [], (a) => [
    a.title, a.body, labelOf(AUDIENCES, a.audience), audienceNames(a),
    stateOf(a).label, a.priority,
  ].join(' '));

  const summaryItems = summary ? [
    { label: 'All announcements', value: summary.total, tone: 'details' },
    { label: 'Live now', value: summary.live_now, tone: 'activate' },
    { label: 'Scheduled', value: summary.scheduled, tone: 'history' },
    { label: 'Ended', value: summary.ended, tone: 'dismiss' },
    { label: 'Inactive', value: summary.inactive, tone: 'suspend' },
  ] : [];

  function detailActions(a: Announcement) {
    if (a.deleted_at) {
      return (
        <ActionButton action="restore" disabled={busy}
          onClick={() => setPending({ kind: 'restore', row: a })}>
          Restore
        </ActionButton>
      );
    }
    return (
      <>
        <ActionButton action="edit" disabled={busy} onClick={() => startEdit(a)}>Edit</ActionButton>
        {a.is_active ? (
          <ActionButton action="deactivate" disabled={busy}
            onClick={() => setPending({ kind: 'deactivate', row: a })}>
            Deactivate
          </ActionButton>
        ) : (
          <ActionButton action="activate" disabled={busy}
            onClick={() => setPending({ kind: 'activate', row: a })}>
            Activate
          </ActionButton>
        )}
        <ActionButton action="delete" disabled={busy}
          onClick={() => { setDeleteId(a.id); setDeleteReason(''); }}>
          Delete
        </ActionButton>
      </>
    );
  }

  const checkboxList = (
    items: { id: string; label: string }[], selected: string[], key: 'companyIds' | 'planIds',
  ) => (
    <div style={{
      border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)',
      maxHeight: '12rem', overflowY: 'auto', padding: '0.4rem 0.6rem',
      display: 'grid', gap: '0.3rem',
    }}>
      {items.length === 0 && <span className="gv-muted">Nothing to choose.</span>}
      {items.map((item) => (
        <label key={item.id} style={{ display: 'flex', gap: '0.45rem', alignItems: 'center', justifyContent: 'flex-start' }}>
          <input type="checkbox" style={{ width: '1rem', height: '1rem', flex: 'none' }} checked={selected.includes(item.id)}
            onChange={() => toggleIn(key, item.id)} />
          {item.label}
        </label>
      ))}
    </div>
  );

  return (
    <div>
      {error && <p className="gv-error" role="alert">{error}</p>}
      {notice && <p data-gv-success className="gv-notice" role="status">{notice}</p>}

      <ShortcutGuide tab={tab} setTab={setTab} />
      <RecordTabs
        createLabel={editingId ? 'Edit Announcement' : 'Create New Announcement'}
        existingLabel={`Existing Announcements${rows ? ` (${rows.length})` : ''}`}
        active={tab}
        onChange={setTab}
      />

      {tab === 'create' && (
        <div className="gv-card" style={{ padding: '1rem', marginBottom: '1rem' }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(14rem, 100%), 1fr))', gap: '0 1rem' }}>
            <div className="gv-field" style={{ gridColumn: '1 / -1' }}>
              <label>Title</label>
              <input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
            </div>
            <div className="gv-field" style={{ gridColumn: '1 / -1' }}>
              <label>Announcement</label>
              <textarea rows={4} value={form.body}
                onChange={(e) => setForm({ ...form, body: e.target.value })} />
            </div>
            <div className="gv-field">
              <label>Audience</label>
              <select value={form.audience} onChange={(e) => setForm({ ...form, audience: e.target.value })}>
                {AUDIENCES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </div>
            <div className="gv-field">
              <label>Priority</label>
              <select value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })}>
                <option value="normal">Normal</option>
                <option value="important">Important</option>
              </select>
            </div>
            <div className="gv-field">
              <label>Starts</label>
              <input type="datetime-local" value={form.startsAt}
                onChange={(e) => setForm({ ...form, startsAt: e.target.value })} />
            </div>
            <div className="gv-field">
              <label>Ends</label>
              <input type="datetime-local" value={form.endsAt}
                onChange={(e) => setForm({ ...form, endsAt: e.target.value })} />
            </div>
            {form.audience === 'selected_companies' && (
              <div className="gv-field" style={{ gridColumn: '1 / -1' }}>
                <label>Companies ({form.companyIds.length} selected)</label>
                {checkboxList(
                  options.companies.map((c) => ({ id: c.id, label: c.name })),
                  form.companyIds, 'companyIds')}
              </div>
            )}
            {form.audience === 'selected_plans' && (
              <div className="gv-field" style={{ gridColumn: '1 / -1' }}>
                <label>Plans ({form.planIds.length} selected)</label>
                {checkboxList(
                  options.plans.map((p) => ({
                    id: p.id,
                    label: `${p.name} — ${p.duration_months} month${p.duration_months === 1 ? '' : 's'}${p.is_active ? '' : ' (inactive)'}`,
                  })),
                  form.planIds, 'planIds')}
              </div>
            )}
            <div className="gv-field">
              <label style={{ display: 'flex', gap: '0.45rem', alignItems: 'center', justifyContent: 'flex-start', whiteSpace: 'nowrap' }}>
                <input type="checkbox" style={{ width: '1rem', height: '1rem', flex: 'none' }} checked={form.isActive}
                  onChange={(e) => setForm({ ...form, isActive: e.target.checked })} />
                Active
              </label>
            </div>
          </div>
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            <button type="button" className="gv-btn" style={{ width: 'auto' }} disabled={busy}
              onClick={() => void save()}>
              {busy ? <><VaultWheel size="sm" /> Saving…</> : editingId ? 'Update announcement' : 'Create announcement'}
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
              <label>Audience</label>
              <select value={audienceFilter} onChange={(e) => setAudienceFilter(e.target.value)}>
                <option value="">All</option>
                {AUDIENCES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </div>
            <span style={{ flex: 1 }} />
            <ShowDeletedToggle showDeleted={showDeleted} noun="announcements"
              onToggle={() => { setShowDeleted((v) => !v); setDeleteId(null); setDeleteReason(''); }} />
          </div>

          {summary && <SummaryStrip loading={false} items={summaryItems} />}
          {rows === null && <ListLoading />}
          {rows && rows.length === 0 && !error && (
            <ListEmpty>{showDeleted ? 'No deleted announcements.' : 'No announcements yet.'}</ListEmpty>
          )}
          {rows && rows.length > 0 && (
            <>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem 0.75rem', alignItems: 'center' }}>
                <div style={{ flex: '1 1 16rem', minWidth: 0 }}>
                  <RecordPagerBar pager={pager} noun="announcements" />
                </div>
                <ListExportButtons
                  title={showDeleted ? 'Deleted Announcements' : 'Announcements'}
                  rows={pager.filteredRows}
                  criteria={[
                    pager.query && `Search: "${pager.query}"`,
                    audienceFilter && `Audience: ${labelOf(AUDIENCES, audienceFilter)}`,
                  ].filter(Boolean).join(' · ') || undefined}
                  columns={[
                    { header: 'Announcement', value: (a) => a.title, width: 40 },
                    { header: 'State', value: (a) => stateOf(a).label, width: 14 },
                    { header: 'Audience', value: (a) => audienceNames(a), width: 36 },
                    { header: 'Priority', value: (a) => (a.priority === 'important' ? 'Important' : 'Normal'), width: 14 },
                    { header: 'Read companies', value: (a) => a.read_companies, kind: 'count', total: true, width: 16 },
                    { header: 'Audience companies', value: (a) => a.audience_companies, kind: 'count', width: 18 },
                    { header: 'Starts', value: (a) => a.starts_at, kind: 'date', width: 16 },
                    { header: 'Ends', value: (a) => a.ends_at, kind: 'date', width: 16 },
                  ]}
                />
              </div>
              <div className="gv-table-wrap">
                <table className="gv-table" style={{ width: '100%' }}>
                  <thead>
                    <tr>
                      <th>Announcement</th><th>State</th><th>Audience</th>
                      <th>Read</th><th>Window</th><th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pager.pageRows.map((a) => {
                      const state = stateOf(a);
                      return (
                        <Fragment key={a.id}>
                          <tr>
                            <td style={{ maxWidth: '20rem', overflowWrap: 'anywhere' }}>
                              <strong>{a.title}</strong>
                              {a.priority === 'important' && (
                                <> <ToneBadge tone="danger">Important</ToneBadge></>
                              )}
                              <div className="gv-muted">{a.body}</div>
                            </td>
                            <td style={{ whiteSpace: 'nowrap' }}>
                              {a.deleted_at ? <DeletedBadge />
                                : <ToneBadge tone={state.tone}>{state.label}</ToneBadge>}
                            </td>
                            <td style={{ maxWidth: '12rem', overflowWrap: 'anywhere' }}>{audienceNames(a)}</td>
                            <td style={{ whiteSpace: 'nowrap' }}>
                              {a.read_companies} / {a.audience_companies} companies
                              <div className="gv-muted">{a.read_users} user{a.read_users === 1 ? '' : 's'}</div>
                            </td>
                            <td>
                              {fmtWhen(a.starts_at)}
                              <div className="gv-muted">{a.ends_at ? `to ${fmtWhen(a.ends_at)}` : 'no end'}</div>
                            </td>
                            <td style={{ whiteSpace: 'nowrap' }}>
                              {deleteId === a.id && !a.deleted_at ? (
                                <InlineDeleteConfirm
                                  impact={`Deleting "${a.title}" removes it from company banners. It can be restored from Show deleted.`}
                                  reason={deleteReason}
                                  onReasonChange={setDeleteReason}
                                  onConfirm={() => void remove(a)}
                                  onCancel={() => { setDeleteId(null); setDeleteReason(''); }}
                                  busy={busy}
                                  reasonLabel="Reason for deleting this announcement"
                                />
                              ) : (
                                <>
                                  <ActionButton action="details" onClick={() => void openDetail(a)}>
                                    Details
                                  </ActionButton>
                                  {!a.deleted_at && (
                                    <ActionButton action="edit" onClick={() => startEdit(a)}>Edit</ActionButton>
                                  )}
                                  {a.deleted_at && (
                                    <ActionButton action="restore"
                                      onClick={() => setPending({ kind: 'restore', row: a })}>
                                      Restore
                                    </ActionButton>
                                  )}
                                </>
                              )}
                            </td>
                          </tr>
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </>
      )}

      {detail && (
        <DetailsDialog
          title={detail.title}
          badge={detail.deleted_at ? <DeletedBadge />
            : <ToneBadge tone={stateOf(detail).tone}>{stateOf(detail).label}</ToneBadge>}
          onClose={() => setDetail(null)}
          actions={deleteId === detail.id ? undefined : detailActions(detail)}
        >
          <p style={{ margin: '0 0 0.75rem', whiteSpace: 'pre-wrap' }}>{detail.body}</p>
          <div style={{ display: 'flex', gap: '0.5rem 1.25rem', flexWrap: 'wrap', marginBottom: '1rem' }}>
            <span><span className="gv-muted">Audience: </span>{audienceNames(detail)}</span>
            <span><span className="gv-muted">Priority: </span>{detail.priority === 'important' ? 'Important' : 'Normal'}</span>
            <span><span className="gv-muted">Starts: </span>{fmtWhen(detail.starts_at)}</span>
            <span><span className="gv-muted">Ends: </span>{detail.ends_at ? fmtWhen(detail.ends_at) : 'No end'}</span>
            <span>
              <span className="gv-muted">Read: </span>
              {reads
                ? `${reads.readCompanies} / ${reads.audienceCompanies} companies · ${reads.unreadCompanies} unread · ${reads.readUsers} users`
                : `${detail.read_companies} / ${detail.audience_companies} companies`}
            </span>
          </div>

          {deleteId === detail.id && !detail.deleted_at && (
            <div style={{ marginBottom: '1rem' }}>
              <InlineDeleteConfirm
                impact={`Deleting "${detail.title}" removes it from company banners. It can be restored from Show deleted.`}
                reason={deleteReason}
                onReasonChange={setDeleteReason}
                onConfirm={() => void remove(detail)}
                onCancel={() => { setDeleteId(null); setDeleteReason(''); }}
                busy={busy}
                reasonLabel="Reason for deleting this announcement"
              />
            </div>
          )}

          <h4 style={{ margin: '0 0 0.5rem' }}>Read by company</h4>
          {!reads && <ListLoading />}
          {reads && reads.companies.length === 0 && (
            <p className="gv-muted" style={{ margin: 0 }}>No companies in this audience.</p>
          )}
          {reads && reads.companies.length > 0 && (
            <div className="gv-table-wrap">
              <table className="gv-table" style={{ width: '100%' }}>
                <thead>
                  <tr><th>Company</th><th>Read</th><th>Users</th><th>First read</th></tr>
                </thead>
                <tbody>
                  {reads.companies.map((c) => (
                    <tr key={c.company_id}>
                      <td>{c.company_name}</td>
                      <td>{c.read_users > 0
                        ? <ToneBadge tone="ok">Read</ToneBadge>
                        : <ToneBadge tone="muted">Unread</ToneBadge>}</td>
                      <td>{c.read_users}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>{fmtWhen(c.first_read_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </DetailsDialog>
      )}

      {pending && (
        <ConfirmAction
          title={pending.kind === 'restore' ? 'Restore announcement'
            : pending.kind === 'activate' ? 'Activate announcement?' : 'Deactivate announcement?'}
          impact={pending.kind === 'restore'
            ? `Restoring "${pending.row.title}" returns it to the list.`
            : pending.kind === 'activate'
              ? `"${pending.row.title}" shows in company banners inside its window.`
              : `"${pending.row.title}" stops showing in company banners.`}
          confirmLabel={pending.kind === 'restore' ? 'Confirm restore'
            : pending.kind === 'activate' ? 'Activate' : 'Deactivate'}
          busyLabel="Working…"
          busy={busy}
          onConfirm={() => void runPending()}
          onCancel={() => setPending(null)}
        />
      )}
    </div>
  );
}
