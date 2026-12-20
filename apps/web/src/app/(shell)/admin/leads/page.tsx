'use client';
import { ShortcutGuide } from '../page-shortcuts';
import { Fragment, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { api } from '@/lib/api';
import { RecordTabs, type RecordTabKey } from '@/components/record-tabs';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';
import { ListExportButtons } from '@/components/list-export-buttons';
import { SummaryStrip } from '@/components/summary-strip';
import { ContactInput } from '@/components/contact-input';
import { SearchSelect } from '@/components/search-select';
import {
  ActionButton, ConfirmAction, DeletedBadge, DetailsDialog,
  InlineDeleteConfirm, ListEmpty, ListLoading, ShowDeletedToggle, ToneBadge,
} from '@/components/record-actions';

// SaaS Admin Leads / Potential Customers (Phase A option 2). A
// follow-up date auto-creates a linked reminder (server-side);
// convert marks the lead Won and links a company created through the
// existing Companies flow — this page never creates a company.

interface Lead {
  id: string;
  person: string;
  shop: string | null;
  city: string | null;
  phone: string | null;
  whatsapp: string | null;
  email: string | null;
  source: string | null;
  interested_plan_id: string | null;
  interested_plan_name: string | null;
  branches_count: number | null;
  status: 'new' | 'contacted' | 'demo' | 'trial' | 'won' | 'lost';
  notes: string | null;
  follow_up_at: string | null;
  converted_company_id: string | null;
  converted_company_name: string | null;
  created_at: string;
  deleted_at: string | null;
}

interface LeadSummary { total: number; new: number; contacted: number; demo: number; trial: number; won: number; lost: number; deleted: number }
interface Plan { id: string; name: string; duration_months: number; price: string | number; is_active: boolean }
interface Company { id: string; name: string; code?: string | null; status: string }

const STATUS_LABEL: Record<string, string> = {
  new: 'New', contacted: 'Contacted', demo: 'Demo', trial: 'Trial', won: 'Won', lost: 'Lost',
};

function toLocalInput(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function fmtWhen(iso: string): string {
  return new Date(iso).toLocaleString([], {
    day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
  });
}

interface FormState {
  person: string; shop: string; city: string; phone: string; whatsapp: string;
  email: string; source: string; interestedPlanId: string; branchesCount: string;
  status: string; notes: string; followUpAt: string;
}
const emptyForm = (): FormState => ({
  person: '', shop: '', city: '', phone: '', whatsapp: '', email: '', source: '',
  interestedPlanId: '', branchesCount: '', status: 'new', notes: '', followUpAt: '',
});

export default function LeadsPage() {
  const [tab, setTab] = useState<RecordTabKey>('existing');
  const [rows, setRows] = useState<Lead[] | null>(null);
  const [summary, setSummary] = useState<LeadSummary | null>(null);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [planInvalid, setPlanInvalid] = useState(false);
  const [companyInvalid, setCompanyInvalid] = useState(false);
  const [form, setForm] = useState<FormState>(emptyForm);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState('');
  const [showDeleted, setShowDeleted] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [detailsId, setDetailsId] = useState<string | null>(null);
  const [convertId, setConvertId] = useState<string | null>(null);
  const [convertCompanyId, setConvertCompanyId] = useState('');
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [deleteReason, setDeleteReason] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [duplicateWarning, setDuplicateWarning] = useState<string | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<
    { kind: 'restore' | 'status'; row: Lead; status?: string } | null
  >(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const qs = new URLSearchParams();
      if (statusFilter) qs.set('status', statusFilter);
      if (showDeleted) qs.set('includeDeleted', 'true');
      const all = await api<Lead[]>(`/admin/leads${qs.toString() ? `?${qs}` : ''}`);
      setRows(showDeleted ? all.filter((r) => r.deleted_at) : all);
      setSummary(await api<LeadSummary>('/admin/leads/summary'));
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not load leads'); }
  }, [statusFilter, showDeleted]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    api<Plan[]>('/admin/plans')
      .then((ps) => setPlans(ps.filter((p) => p.is_active)))
      .catch(() => { /* plan picker stays empty; lead saves without one */ });
    api<Company[]>('/admin/companies')
      .then(setCompanies)
      .catch(() => { /* convert can still mark Won without a link */ });
  }, []);

  function startCreate() {
    setEditingId(null);
    setForm(emptyForm());
    setDuplicateWarning(null);
    setError(''); setNotice('');
    setTab('create');
  }

  function startEdit(r: Lead) {
    setEditingId(r.id);
    setForm({
      person: r.person, shop: r.shop ?? '', city: r.city ?? '', phone: r.phone ?? '',
      whatsapp: r.whatsapp ?? '', email: r.email ?? '', source: r.source ?? '',
      interestedPlanId: r.interested_plan_id ?? '',
      branchesCount: r.branches_count != null ? String(r.branches_count) : '',
      status: r.status, notes: r.notes ?? '',
      followUpAt: r.follow_up_at ? toLocalInput(r.follow_up_at) : '',
    });
    setDuplicateWarning(null);
    setDetailsId(null);
    setError(''); setNotice('');
    setTab('create');
  }

  async function save(allowDuplicate = false) {
    if (!form.person.trim()) { setError('Person is required'); return; }
    if (planInvalid) { setError('Select an interested plan from the list, or clear it'); return; }
    setBusy(true); setError(''); setNotice('');
    const body = {
      person: form.person.trim(), shop: form.shop.trim() || null,
      city: form.city.trim() || null, phone: form.phone.trim() || null,
      whatsapp: form.whatsapp.trim() || null, email: form.email.trim() || null,
      source: form.source.trim() || null,
      interestedPlanId: form.interestedPlanId || null,
      branchesCount: form.branchesCount.trim() || null,
      status: form.status, notes: form.notes.trim() || null,
      followUpAt: form.followUpAt ? new Date(form.followUpAt).toISOString() : null,
      allowDuplicate,
    };
    try {
      if (editingId) {
        await api(`/admin/leads/${editingId}`, { method: 'PATCH', body: JSON.stringify(body) });
        setNotice(`Lead ${body.person} updated.${body.followUpAt ? ' Follow-up reminder set.' : ''}`);
      } else {
        await api('/admin/leads', { method: 'POST', body: JSON.stringify(body) });
        setNotice(`Lead ${body.person} created.${body.followUpAt ? ' Follow-up reminder set.' : ''}`);
      }
      setDuplicateWarning(null);
      setEditingId(null);
      setForm(emptyForm());
      setTab('existing');
      load();
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Save failed';
      // Duplicate number: warn with the server's message and offer
      // an explicit save-anyway — never silently create a second lead.
      if (!allowDuplicate && message.includes('already exists')) {
        setDuplicateWarning(message);
      } else {
        setError(message);
      }
    } finally { setBusy(false); }
  }

  async function setStatus(r: Lead, status: string) {
    setError(''); setNotice('');
    try {
      await api(`/admin/leads/${r.id}`, { method: 'PATCH', body: JSON.stringify({ status }) });
      setNotice(`${r.person} marked ${STATUS_LABEL[status]}.`);
      setDetailsId(null);
      load();
      return true;
    } catch (e) { setError(e instanceof Error ? e.message : 'Update failed'); return false; }
  }

  async function convert(r: Lead) {
    if (companyInvalid) { setError('Select a company from the list, or clear it'); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      const company = companies.find((c) => c.id === convertCompanyId);
      await api(`/admin/leads/${r.id}/convert`, {
        method: 'POST',
        body: JSON.stringify({ companyId: convertCompanyId || null }),
      });
      setNotice(company
        ? `${r.person} marked Won and linked to ${company.name}.`
        : `${r.person} marked Won. Create the company in Companies, then link it here.`);
      setConvertId(null);
      setConvertCompanyId('');
      setDetailsId(null);
      load();
    } catch (e) { setError(e instanceof Error ? e.message : 'Convert failed'); }
    finally { setBusy(false); }
  }

  async function remove(r: Lead) {
    setDeleting(true); setError(''); setNotice('');
    try {
      await api(`/admin/leads/${r.id}`, { method: 'DELETE', body: JSON.stringify({ reason: deleteReason.trim() }) });
      setNotice(`Lead ${r.person} deleted.`);
      setDeleteId(null); setDeleteReason(''); setDetailsId(null);
      load();
    } catch (e) { setError(e instanceof Error ? e.message : 'Delete failed'); }
    finally { setDeleting(false); }
  }

  async function runPendingConfirm() {
    if (!pendingConfirm) return;
    setConfirmBusy(true);
    try {
      const { kind, row, status } = pendingConfirm;
      if (kind === 'status' && status) {
        await setStatus(row, status);
      } else {
        setError(''); setNotice('');
        try {
          await api(`/admin/leads/${row.id}/restore`, { method: 'POST' });
          setNotice(`Lead ${row.person} restored.`);
          setDetailsId(null);
          load();
        } catch (e) { setError(e instanceof Error ? e.message : 'Restore failed'); }
      }
    } finally { setConfirmBusy(false); setPendingConfirm(null); }
  }

  const pager = useRecordPager(rows ?? [], (r) => [
    r.person, r.shop ?? '', r.city ?? '', r.phone ?? '', r.whatsapp ?? '',
    r.email ?? '', r.source ?? '', STATUS_LABEL[r.status],
    r.interested_plan_name ?? '', r.notes ?? '', r.converted_company_name ?? '',
  ].join(' '));

  function statusBadge(r: Lead) {
    if (r.deleted_at) return <DeletedBadge />;
    if (r.status === 'won') return <ToneBadge tone="ok">Won</ToneBadge>;
    if (r.status === 'lost') return <ToneBadge tone="danger">Lost</ToneBadge>;
    if (r.status === 'new') return <ToneBadge tone="ok">New</ToneBadge>;
    return <ToneBadge tone="muted">{STATUS_LABEL[r.status]}</ToneBadge>;
  }

  const nextStatus: Record<string, string | null> = {
    new: 'contacted', contacted: 'demo', demo: 'trial', trial: null, won: null, lost: null,
  };

  function leadActions(r: Lead) {
    if (r.deleted_at) {
      return (
        <ActionButton action="restore" onClick={() => setPendingConfirm({ kind: 'restore', row: r })}>
          Restore
        </ActionButton>
      );
    }
    const next = nextStatus[r.status];
    return (
      <>
        <ActionButton action="edit" onClick={() => startEdit(r)}>Edit</ActionButton>
        {next && (
          <ActionButton action="markContacted" onClick={() => setPendingConfirm({ kind: 'status', row: r, status: next })}>
            Mark {STATUS_LABEL[next]}
          </ActionButton>
        )}
        {r.status !== 'won' && (
          <ActionButton action="convert" onClick={() => { setConvertId(r.id); setConvertCompanyId(''); setDetailsId(null); }}>
            Convert
          </ActionButton>
        )}
        {r.status !== 'lost' && r.status !== 'won' && (
          <ActionButton action="dismiss" onClick={() => setPendingConfirm({ kind: 'status', row: r, status: 'lost' })}>
            Mark Lost
          </ActionButton>
        )}
        <ActionButton action="delete" onClick={() => { setDeleteId(r.id); setDeleteReason(''); }}>
          Delete
        </ActionButton>
      </>
    );
  }

  function primaryAction(r: Lead) {
    if (r.deleted_at) {
      return (
        <ActionButton action="restore" onClick={() => setPendingConfirm({ kind: 'restore', row: r })}>
          Restore
        </ActionButton>
      );
    }
    const next = nextStatus[r.status];
    if (next) {
      return (
        <ActionButton action="markContacted" onClick={() => setPendingConfirm({ kind: 'status', row: r, status: next })}>
          Mark {STATUS_LABEL[next]}
        </ActionButton>
      );
    }
    if (r.status === 'trial') {
      return (
        <ActionButton action="convert" onClick={() => { setConvertId(r.id); setConvertCompanyId(''); }}>
          Convert
        </ActionButton>
      );
    }
    return (
      <ActionButton action="edit" onClick={() => startEdit(r)}>Edit</ActionButton>
    );
  }

  const detailsRow = detailsId ? (rows ?? []).find((r) => r.id === detailsId) ?? null : null;
  const convertRow = convertId ? (rows ?? []).find((r) => r.id === convertId) ?? null : null;
  const pickStatus = (status: string) => { setStatusFilter(status); setShowDeleted(false); };

  return (
    <div>
      <ShortcutGuide tab={tab} setTab={(t) => { if (t === 'create' && tab !== 'create') startCreate(); else setTab(t); }} />
      <RecordTabs
        createLabel={editingId ? 'Edit Lead' : 'Create New Lead'}
        existingLabel={`Existing Leads${summary ? ` (${summary.total})` : ''}`}
        active={tab}
        onChange={(t) => { if (t === 'create' && tab !== 'create') startCreate(); else setTab(t); }}
      />
      {error && <p role="alert" className="gv-error">{error}</p>}
      {notice && <p data-gv-success role="status" className="gv-notice">{notice}</p>}
      {duplicateWarning && (
        <div role="alert" className="gv-card" style={{ padding: '0.75rem 1rem', marginBottom: '1rem' }}>
          <p style={{ margin: '0 0 0.5rem' }}>{duplicateWarning}</p>
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            <ActionButton action="add" onClick={() => void save(true)}>Save anyway</ActionButton>
            <ActionButton action="cancel" onClick={() => setDuplicateWarning(null)}>Keep editing</ActionButton>
          </div>
        </div>
      )}

      {tab === 'create' && (
        <div className="gv-card" style={{ padding: '1rem', marginBottom: '1rem' }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(13rem, 100%), 1fr))', gap: '0 1rem' }}>
            <div className="gv-field">
              <label>Person</label>
              <input value={form.person} onChange={(e) => setForm({ ...form, person: e.target.value })} data-autofocus />
            </div>
            <div className="gv-field">
              <label>Shop</label>
              <input value={form.shop} onChange={(e) => setForm({ ...form, shop: e.target.value })} />
            </div>
            <div className="gv-field">
              <label>City</label>
              <input value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} />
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
            <div className="gv-field">
              <label>Source</label>
              <input value={form.source} onChange={(e) => setForm({ ...form, source: e.target.value })} placeholder="e.g. Referral, Walk-in, Facebook" />
            </div>
            <div className="gv-field">
              <label>Interested plan</label>
              <SearchSelect
                ariaLabel="Interested plan"
                placeholder="Select a plan"
                emptyText="No plan found"
                value={form.interestedPlanId}
                options={plans.map((p) => ({
                  id: p.id,
                  label: `${p.name} — Rs ${Number(p.price).toLocaleString('en-PK')} / ${p.duration_months} month${p.duration_months === 1 ? '' : 's'}`,
                  searchText: p.name,
                }))}
                onChange={(id) => setForm({ ...form, interestedPlanId: id })}
                onInvalidChange={setPlanInvalid}
              />
            </div>
            <div className="gv-field">
              <label>Branches</label>
              <input inputMode="numeric" value={form.branchesCount} onChange={(e) => setForm({ ...form, branchesCount: e.target.value })} />
            </div>
            <div className="gv-field">
              <label>Status</label>
              <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
                {Object.entries(STATUS_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </div>
            <div className="gv-field">
              <label>Follow-up at (sets a reminder)</label>
              <input type="datetime-local" value={form.followUpAt} onChange={(e) => setForm({ ...form, followUpAt: e.target.value })} />
            </div>
            <div className="gv-field" style={{ gridColumn: '1 / -1' }}>
              <label>Notes</label>
              <textarea rows={3} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
            </div>
          </div>
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            <button type="button" className="gv-btn" style={{ width: 'auto' }} disabled={busy || !form.person.trim() || planInvalid} onClick={() => void save()}>
              {editingId ? 'Save lead' : 'Create lead'}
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
              Status{' '}
              <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} style={{ padding: '0.45rem 0.6rem', borderRadius: '0.5rem', border: '1px solid var(--gv-line)' }}>
                <option value="">All</option>
                {Object.entries(STATUS_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </label>
            <span style={{ flex: 1 }} />
            <ShowDeletedToggle
              showDeleted={showDeleted}
              noun="leads"
              onToggle={() => { setShowDeleted((v) => !v); setDetailsId(null); setDeleteId(null); setDeleteReason(''); }}
            />
          </div>

          {!(error && rows === null) && (
            <SummaryStrip
              loading={summary === null}
              items={[
                { label: 'All leads', value: summary?.total ?? 0, tone: 'details', onClick: () => pickStatus(''), active: !statusFilter && !showDeleted },
                { label: 'New', value: summary?.new ?? 0, tone: 'activate', onClick: () => pickStatus('new'), active: statusFilter === 'new' && !showDeleted },
                { label: 'Contacted', value: summary?.contacted ?? 0, tone: 'markContacted', onClick: () => pickStatus('contacted'), active: statusFilter === 'contacted' && !showDeleted },
                { label: 'Demo', value: summary?.demo ?? 0, tone: 'history', onClick: () => pickStatus('demo'), active: statusFilter === 'demo' && !showDeleted },
                { label: 'Trial', value: summary?.trial ?? 0, tone: 'extend', onClick: () => pickStatus('trial'), active: statusFilter === 'trial' && !showDeleted },
                { label: 'Won', value: summary?.won ?? 0, tone: 'confirm', onClick: () => pickStatus('won'), active: statusFilter === 'won' && !showDeleted },
                { label: 'Lost', value: summary?.lost ?? 0, tone: 'dismiss', onClick: () => pickStatus('lost'), active: statusFilter === 'lost' && !showDeleted },
              ]}
            />
          )}

          {rows === null && <ListLoading />}
          {rows && rows.length === 0 && !error && (
            <ListEmpty>{showDeleted ? 'No deleted leads.' : 'No leads match. Add a potential customer from the Create New Lead tab.'}</ListEmpty>
          )}
          {rows && rows.length > 0 && (
            <>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem 0.75rem', alignItems: 'center' }}>
                <div style={{ flex: '1 1 16rem', minWidth: 0 }}>
                  <RecordPagerBar pager={pager} noun="leads" />
                </div>
                <ListExportButtons
                  title={showDeleted ? 'Deleted Leads' : 'Leads / Potential Customers'}
                  rows={pager.filteredRows}
                  criteria={[
                    pager.query && `Search: "${pager.query}"`,
                    statusFilter && `Status: ${STATUS_LABEL[statusFilter]}`,
                  ].filter(Boolean).join(' · ') || undefined}
                  columns={[
                    { header: 'Person', value: (r) => r.person, width: 26 },
                    { header: 'Shop', value: (r) => r.shop, width: 30 },
                    { header: 'City', value: (r) => r.city, width: 18 },
                    { header: 'Phone', value: (r) => r.phone, width: 18 },
                    { header: 'WhatsApp', value: (r) => r.whatsapp, width: 18 },
                    { header: 'Email', value: (r) => r.email, width: 28 },
                    { header: 'Source', value: (r) => r.source, width: 18 },
                    { header: 'Interested plan', value: (r) => r.interested_plan_name, width: 24 },
                    { header: 'Branches', value: (r) => r.branches_count, kind: 'count', total: true, width: 12 },
                    { header: 'Status', value: (r) => (r.deleted_at ? 'Deleted' : STATUS_LABEL[r.status]), width: 14 },
                    { header: 'Follow-up', value: (r) => (r.follow_up_at ? fmtWhen(r.follow_up_at) : null), width: 22 },
                  ]}
                />
              </div>
              <div className="gv-table-wrap">
                <table className="gv-table" style={{ width: '100%', minWidth: 0 }}>
                  <thead>
                    <tr><th>Lead</th><th>Status</th><th>City</th><th>Interested plan</th><th>Follow-up</th><th>Action</th></tr>
                  </thead>
                  <tbody>
                    {pager.pageRows.map((r) => (
                      <Fragment key={r.id}>
                        <tr>
                          <td>
                            <strong>{r.shop || r.person}</strong>
                            <div className="gv-muted">
                              {[r.shop ? r.person : null, r.phone || r.whatsapp || r.email].filter(Boolean).join(' · ') || '—'}
                            </div>
                          </td>
                          <td style={{ whiteSpace: 'nowrap' }}>{statusBadge(r)}</td>
                          <td>{r.city ?? <span className="gv-muted">—</span>}</td>
                          <td>{r.interested_plan_name ?? <span className="gv-muted">—</span>}</td>
                          <td style={{ whiteSpace: 'nowrap' }}>
                            {r.follow_up_at ? fmtWhen(r.follow_up_at) : <span className="gv-muted">—</span>}
                          </td>
                          <td style={{ whiteSpace: 'nowrap' }}>
                            {deleteId === r.id && !r.deleted_at ? (
                              <InlineDeleteConfirm
                                impact={`Deleting lead ${r.person} removes it from the list. It can be restored from Show deleted.`}
                                reason={deleteReason}
                                onReasonChange={setDeleteReason}
                                onConfirm={() => void remove(r)}
                                onCancel={() => { setDeleteId(null); setDeleteReason(''); }}
                                busy={deleting}
                                reasonLabel="Reason for deleting this lead"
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
          title={detailsRow.shop || detailsRow.person}
          badge={statusBadge(detailsRow)}
          onClose={() => setDetailsId(null)}
          actions={leadActions(detailsRow)}
        >
          <div style={{ display: 'flex', gap: '0.5rem 1.25rem', flexWrap: 'wrap' }}>
            <span><span className="gv-muted">Person: </span>{detailsRow.person}</span>
            {detailsRow.shop && <span><span className="gv-muted">Shop: </span>{detailsRow.shop}</span>}
            {detailsRow.city && <span><span className="gv-muted">City: </span>{detailsRow.city}</span>}
            {detailsRow.phone && <span><span className="gv-muted">Phone: </span>{detailsRow.phone}</span>}
            {detailsRow.whatsapp && <span><span className="gv-muted">WhatsApp: </span>{detailsRow.whatsapp}</span>}
            {detailsRow.email && <span><span className="gv-muted">Email: </span>{detailsRow.email}</span>}
            {detailsRow.source && <span><span className="gv-muted">Source: </span>{detailsRow.source}</span>}
            {detailsRow.interested_plan_name && <span><span className="gv-muted">Interested plan: </span>{detailsRow.interested_plan_name}</span>}
            {detailsRow.branches_count != null && <span><span className="gv-muted">Branches: </span>{detailsRow.branches_count}</span>}
            <span><span className="gv-muted">Status: </span>{STATUS_LABEL[detailsRow.status]}</span>
            {detailsRow.follow_up_at && <span><span className="gv-muted">Follow-up: </span>{fmtWhen(detailsRow.follow_up_at)}</span>}
            {detailsRow.converted_company_name && (
              <span><span className="gv-muted">Converted to company: </span><strong>{detailsRow.converted_company_name}</strong></span>
            )}
            {detailsRow.notes && <span><span className="gv-muted">Notes: </span>{detailsRow.notes}</span>}
          </div>
          {deleteId === detailsRow.id && !detailsRow.deleted_at && (
            <div style={{ marginTop: '0.75rem' }}>
              <InlineDeleteConfirm
                impact={`Deleting lead ${detailsRow.person} removes it from the list. It can be restored from Show deleted.`}
                reason={deleteReason}
                onReasonChange={setDeleteReason}
                onConfirm={() => void remove(detailsRow)}
                onCancel={() => { setDeleteId(null); setDeleteReason(''); }}
                busy={deleting}
                reasonLabel="Reason for deleting this lead"
              />
            </div>
          )}
        </DetailsDialog>
      )}

      {convertRow && !convertRow.deleted_at && (
        <DetailsDialog
          title={`Convert ${convertRow.shop || convertRow.person}`}
          badge={statusBadge(convertRow)}
          onClose={() => setConvertId(null)}
          actions={(
            <ActionButton action="convert" disabled={busy || companyInvalid} onClick={() => void convert(convertRow)}>
              Mark Won{convertCompanyId ? ' and link company' : ''}
            </ActionButton>
          )}
        >
          <div style={{ display: 'grid', gap: '0.6rem', maxWidth: '34rem' }}>
            <div className="gv-field">
              <label>Company (if already created)</label>
              <SearchSelect
                ariaLabel="Company"
                placeholder="Select a company"
                emptyText="No company found"
                value={convertCompanyId}
                options={companies.map((c) => ({
                  id: c.id,
                  label: c.code ? `${c.code} - ${c.name}` : c.name,
                  searchText: `${c.name} ${c.code ?? ''} ${c.status}`,
                }))}
                onChange={setConvertCompanyId}
                onInvalidChange={setCompanyInvalid}
              />
            </div>
            <p style={{ margin: 0 }}>
              No company yet?{' '}
              <Link href="/admin/companies">Create it in Companies</Link>
              {' '}first, then convert this lead and link it.
            </p>
          </div>
        </DetailsDialog>
      )}

      {pendingConfirm && (
        <ConfirmAction
          title={
            pendingConfirm.kind === 'restore'
              ? 'Restore lead'
              : `Mark ${STATUS_LABEL[pendingConfirm.status ?? '']}?`
          }
          impact={
            pendingConfirm.kind === 'restore'
              ? `Restoring lead ${pendingConfirm.row.person} returns it to the list with status ${STATUS_LABEL[pendingConfirm.row.status]}.`
              : `${pendingConfirm.row.shop || pendingConfirm.row.person} (${pendingConfirm.row.person}) is marked ${STATUS_LABEL[pendingConfirm.status ?? '']}.`
          }
          confirmLabel={
            pendingConfirm.kind === 'restore'
              ? 'Confirm restore'
              : `Mark ${STATUS_LABEL[pendingConfirm.status ?? '']}`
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
