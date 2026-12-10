'use client';
import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { focusField, formEnterChain, usePageShortcuts } from '@/components/use-page-shortcuts';
import { ShortcutStrip, masterStripKeys } from '@/components/shortcut-strip';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';
import { RecordTabs, type RecordTabKey } from '@/components/record-tabs';
import {
  ACTION_COLORS, ActionButton, ActionStack, ConfirmAction, DeletedBadge, DetailsRow, IconCheck, IconEye, IconPencil,
  IconRestore, IconTrash, IconX, InlineDeleteConfirm, ListEmpty, ListLoading, ShowDeletedToggle,
  StatusSwitch, ToneBadge, useEscapeClose,
} from '@/components/record-actions';

interface Branch {
  id: string;
  name: string;
  code: string;
  is_opened: boolean;
  is_active: boolean;
  deleted_at?: string | null;
  delete_reason?: string | null;
  counter_count?: number;
  staff_count?: number;
  plan_name?: string | null;
  subscription_status?: string | null;
  trial_ends_on?: string | null;
  current_period_end?: string | null;
  grace_ends_on?: string | null;
}

function subStatusLabel(st: string): string {
  return st.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}
function subStatusTone(st: string): 'ok' | 'muted' | 'danger' {
  if (st === 'active') return 'ok';
  if (st === 'expired' || st === 'suspended' || st === 'cancelled') return 'danger';
  return 'muted';
}

interface RateEntry {
  id: string;
  rate: string;
  effective_at: string;
  source: string;
  set_by_name: string | null;
  change: string | null;
}

function fmtSetAt(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const date = d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });
  return `${date}, ${time}`;
}
function fmtRs(v: string | number): string {
  return Number(v).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
}

// Branches & Outlets (Company Admin): full record management — create, edit,
// activate/deactivate, delete with reason, restore. The branch limit from the
// company's plan is enforced by the API; its message is shown as-is.
export default function CompanyBranchesPage() {
  const [tab, setTab] = useState<RecordTabKey>('existing');
  const [rows, setRows] = useState<Branch[] | null>(null);
  const [showDeleted, setShowDeleted] = useState(false);
  const [form, setForm] = useState({ name: '', code: '' });
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmToggle, setConfirmToggle] = useState<Branch | null>(null);
  const [confirmRestore, setConfirmRestore] = useState<Branch | null>(null);
  const [detailsId, setDetailsId] = useState<string | null>(null);
  useEscapeClose(detailsId !== null, () => setDetailsId(null));
  const [deleteReason, setDeleteReason] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  // branch gold rate register (REQ-136)
  const [rights, setRights] = useState<string[]>([]);
  const [defaultPlan, setDefaultPlan] = useState<{ name: string; duration_months: number; price: string } | null>(null);
  const [currentRates, setCurrentRates] = useState<Record<string, RateEntry | null>>({});
  const [rateFormBranch, setRateFormBranch] = useState<string | null>(null);
  const [rateInput, setRateInput] = useState('');
  const [historyBranch, setHistoryBranch] = useState<Branch | null>(null);
  const [historyRows, setHistoryRows] = useState<RateEntry[] | null>(null);
  const [histFrom, setHistFrom] = useState('');
  const [histTo, setHistTo] = useState('');
  const nameRef = useRef<HTMLInputElement | null>(null);
  const histFromRef = useRef<HTMLInputElement | null>(null);

  const canSetRate = rights.includes('*') || rights.includes('gold_rate.set');
  const canViewRate = rights.includes('*') || rights.includes('gold_rate.view');

  useEffect(() => {
    (async () => {
      try {
        const me = await api<{ rights: string[] }>('/auth/me');
        setRights(me.rights ?? []);
        const prof = await api<{ defaultPlan: { name: string; duration_months: number; price: string } | null }>('/company/profile');
        setDefaultPlan(prof.defaultPlan ?? null);
      } catch { /* rate controls simply stay hidden */ }
    })();
  }, []);

  const loadRates = useCallback(async (list: Branch[]) => {
    const out: Record<string, RateEntry | null> = {};
    await Promise.all(list.map(async (b) => {
      try { out[b.id] = await api<RateEntry | null>(`/gold-rates/current?branchId=${b.id}`); }
      catch { out[b.id] = null; }
    }));
    setCurrentRates(out);
  }, []);

  const load = useCallback(async (del = false) => {
    try {
      const list = await api<Branch[]>(`/company/branches${del ? '?deleted=1' : ''}`);
      setRows(list);
      if (!del) void loadRates(list);
    }
    catch (err: any) { setError(err.message); }
  }, [loadRates]);

  async function saveRate(branchId: string) {
    const v = Number(rateInput);
    if (!rateInput.trim() || Number.isNaN(v) || v <= 0) { setError('Gold rate must be greater than 0.'); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      await api('/gold-rates', { method: 'POST', body: JSON.stringify({ branchId, rate: String(v), source: 'manual' }) });
      setNotice('Branch rate updated.');
      setRateFormBranch(null); setRateInput('');
      if (rows) void loadRates(rows);
      if (historyBranch?.id === branchId) void loadHistory(historyBranch);
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  const loadHistory = useCallback(async (b: Branch, from = '', to = '') => {
    try {
      const qs = new URLSearchParams({ branchId: b.id, limit: '200' });
      if (from) qs.set('from', from);
      if (to) qs.set('to', to);
      setHistoryRows(await api<RateEntry[]>(`/gold-rates?${qs.toString()}`));
    } catch (err: any) { setError(err.message); }
  }, []);

  function openHistory(b: Branch) {
    setHistoryBranch(b); setHistoryRows(null); setHistFrom(''); setHistTo('');
    void loadHistory(b);
  }

  useEffect(() => { load(showDeleted); }, [load, showDeleted]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!form.name.trim()) { setError('Branch name is required.'); return; }
    if (!form.code.trim()) { setError('Branch code is required.'); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      if (editingId) {
        await api(`/company/branches/${editingId}`, { method: 'PATCH', body: JSON.stringify(form) });
        setNotice('Branch updated.');
      } else {
        const created = await api<{
          id: string;
          subscription: { planName: string | null; invoiceNo: string | null; total: number; periodEnd: string } | null;
        }>('/company/branches', { method: 'POST', body: JSON.stringify(form) });
        setNotice(
          created.subscription
            ? `Branch created on ${created.subscription.planName ?? 'the default plan'}` +
              `${created.subscription.invoiceNo ? ` — invoice ${created.subscription.invoiceNo} for Rs ${fmtRs(created.subscription.total)}` : ''}` +
              `, period ends ${created.subscription.periodEnd}.`
            : 'Branch created.',
        );
      }
      const wasEditing = Boolean(editingId);
      setForm({ name: '', code: '' }); setEditingId(null);
      load(showDeleted);
      if (wasEditing) setTab('existing');
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  async function toggle(b: Branch) {
    setBusy(true); setError(''); setNotice('');
    try {
      const r = await api<{ is_active: boolean }>(`/company/branches/${b.id}/toggle-active`, { method: 'POST', body: '{}' });
      setNotice(`${b.name} is now ${r.is_active ? 'active' : 'inactive'}.`);
      load(showDeleted);
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  async function doDelete(id: string) {
    if (deleteReason.trim().length < 3) { setError('A delete reason of at least 3 characters is required.'); return; }
    setBusy(true); setError('');
    try {
      await api(`/company/branches/${id}`, { method: 'DELETE', body: JSON.stringify({ reason: deleteReason.trim() }) });
      setDeletingId(null); setDeleteReason(''); setNotice('Branch deleted.');
      load(showDeleted);
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  async function restore(id: string) {
    setBusy(true); setError(''); setNotice('');
    try {
      await api(`/company/branches/${id}/restore`, { method: 'POST', body: '{}' });
      setNotice('Branch restored.');
      load(showDeleted);
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  function cancelEdit() { setEditingId(null); setForm({ name: '', code: '' }); setTab('existing'); }

  const pager = useRecordPager(rows ?? [], (b) => [
    b.name, b.code, b.plan_name ?? '', b.subscription_status ?? '', b.is_opened ? 'Opened' : 'Not opened',
    showDeleted ? 'Deleted' : b.is_active ? 'Active' : 'Inactive',
    currentRates[b.id]?.rate ?? '', b.delete_reason ?? '',
  ].join(' '));
  const pager2 = useRecordPager(historyRows ?? [], (h) => [
    fmtSetAt(h.effective_at), h.rate, h.set_by_name ?? '', h.source,
  ].join(' '));

  // REQ-139 shortcuts: this page has no search box. F2 saves the branch
  // form while its tab is showing — except while the inline rate form or
  // delete-reason prompt is open. F8 focuses the rate-history From filter
  // while that panel is open, else the form's name field (the page's
  // first working field). Esc cancels, innermost first: rate form,
  // delete prompt, edit, then the rate-history panel.
  usePageShortcuts({
    onSave: tab !== 'create' || rateFormBranch || deletingId ? undefined : () => { void save({ preventDefault: () => {} } as React.FormEvent); },
    saveEnabled: !busy,
    onF8: () => focusField(historyBranch ? histFromRef : nameRef),
    onEsc: rateFormBranch
      ? () => setRateFormBranch(null)
      : deletingId
        ? () => { setDeletingId(null); setDeleteReason(''); }
        : editingId
          ? cancelEdit
          : historyBranch
            ? () => setHistoryBranch(null)
            : undefined,
  });

  return (
    <div>
      <h1 style={{ marginTop: 0 }}>Branches &amp; Outlets</h1>
      <ShortcutStrip keys={masterStripKeys()} />
      {error && <p className="gv-error">{error}</p>}
      {notice && <p style={{ color: 'var(--gv-accent)' }}>{notice}</p>}

      <RecordTabs
        createLabel={editingId ? 'Edit Branch' : 'Create New Branch'}
        existingLabel={`Existing Branches${rows ? ` (${rows.length})` : ''}`}
        active={tab}
        onChange={setTab}
      />

      {tab === 'create' && (
      <div className="gv-card" style={{ padding: '1rem', marginBottom: '1.25rem' }}>
        <form onSubmit={save} onKeyDown={formEnterChain} data-enter-chain style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'end' }}>
          <div className="gv-field" style={{ marginBottom: 0 }}>
            <label>Branch name</label>
            <input ref={nameRef} required value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} placeholder="e.g. Saddar Branch" />
          </div>
          <div className="gv-field" style={{ marginBottom: 0 }}>
            <label>Branch code (used in document numbers)</label>
            <input required value={form.code} onChange={(e) => setForm((f) => ({ ...f, code: e.target.value }))} placeholder="e.g. 02" />
          </div>
          {!editingId && (
            <div className="gv-field" style={{ marginBottom: 0 }}>
              <label>Starts on</label>
              <div style={{ padding: '0.55rem 0' }}>
                {defaultPlan ? <strong>{defaultPlan.name} — Rs {fmtRs(defaultPlan.price)} / {defaultPlan.duration_months} month(s)</strong> : <span className="gv-muted">No default plan set</span>}
              </div>
            </div>
          )}
          <button className="gv-btn" type="submit" disabled={busy} style={{ width: 'auto' }}>{busy ? 'Saving…' : editingId ? 'Save changes' : 'Add branch'}</button>
          {editingId && <button type="button" className="gv-btn-secondary" onClick={cancelEdit}>Cancel edit</button>}
        </form>
      </div>
      )}

      {tab === 'existing' && (
      <>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: '0.75rem', flexWrap: 'wrap' }}>
        <h3>{showDeleted ? 'Deleted branches' : 'Existing branches'}</h3>
        <span style={{ flex: 1 }} />
        <ShowDeletedToggle
          showDeleted={showDeleted}
          noun="branches"
          onToggle={() => {
            setShowDeleted((value) => !value);
            setDeletingId(null);
            setDeleteReason('');
            setRateFormBranch(null);
            setDetailsId(null);
          }}
        />
      </div>
      {!rows && <ListLoading />}
      {rows && rows.length === 0 && <ListEmpty>{showDeleted ? 'No deleted branches.' : 'No branches found.'}</ListEmpty>}
      {rows && rows.length > 0 && (
        <>
        <RecordPagerBar pager={pager} noun="branches" />
        <div className="gv-table-wrap">
        <table className="gv-table" style={{ width: '100%' }}>
          <thead><tr><th>Branch</th><th>Status</th><th>Opened</th><th>Plan</th><th>Gold rate (Rs / g)</th><th className="gv-num">Counters</th><th className="gv-num">Staff</th><th>Action</th></tr></thead>
          <tbody>
            {pager.pageRows.map((b) => (
              <Fragment key={b.id}>
              <tr>
                <td>
                  <strong>{b.name}</strong>
                  <div className="gv-muted">{b.code}</div>
                </td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  {showDeleted ? <DeletedBadge /> : (
                    <StatusSwitch
                      checked={b.is_active}
                      ariaLabel={`${b.name} active`}
                      disabled={busy}
                      onToggle={() => setConfirmToggle(b)}
                    />
                  )}
                </td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  {b.is_opened ? <ToneBadge tone="ok">Opened</ToneBadge> : <ToneBadge tone="muted">Not opened</ToneBadge>}
                </td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  {b.plan_name ? (
                    <>
                      {b.plan_name}
                      {b.subscription_status && (
                        <div><ToneBadge tone={subStatusTone(b.subscription_status)}>{subStatusLabel(b.subscription_status)}</ToneBadge></div>
                      )}
                    </>
                  ) : <span className="gv-muted">No plan</span>}
                </td>
                <td style={{ fontVariantNumeric: 'tabular-nums' }}>
                  {!canViewRate ? '—' : currentRates[b.id] ? (
                    <>
                      <span style={{ fontFamily: 'var(--gv-font-mono)' }}>Rs {fmtRs(currentRates[b.id]!.rate)}</span>
                      <div className="gv-muted" style={{ fontSize: '0.82rem' }}>
                        {fmtSetAt(currentRates[b.id]!.effective_at)} · {currentRates[b.id]!.source === 'seeded-from-document' ? 'Saved document' : (currentRates[b.id]!.set_by_name ?? '')}
                      </div>
                    </>
                  ) : <span className="gv-muted">Not set</span>}
                </td>
                <td className="gv-num">{b.counter_count ?? '—'}</td>
                <td className="gv-num">{b.staff_count ?? '—'}</td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  {deletingId === b.id ? (
                    <InlineDeleteConfirm
                      impact={`Deleting ${b.name} (${b.code}) removes it from the branch list. Its ${b.counter_count ?? 0} counter(s) and ${b.staff_count ?? 0} staff assignment(s) stay on record and return if the branch is restored.`}
                      reason={deleteReason}
                      onReasonChange={setDeleteReason}
                      onConfirm={() => void doDelete(b.id)}
                      onCancel={() => { setDeletingId(null); setDeleteReason(''); }}
                      busy={busy}
                      reasonLabel={`Reason for deleting ${b.name}`}
                    />
                  ) : rateFormBranch === b.id ? (
                    <div style={{ minWidth: 'min(14rem, 70vw)', whiteSpace: 'normal' }}>
                      <input autoFocus inputMode="decimal" aria-label={`New gold rate for ${b.name}, rupees per gram`} placeholder="Rs per gram" value={rateInput} onChange={(e) => setRateInput(e.target.value)} style={{ padding: '0.4rem', border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)', width: '100%', marginBottom: '0.45rem' }} />
                      <ActionStack>
                        <ActionButton color={ACTION_COLORS.confirm} disabled={busy} onClick={() => void saveRate(b.id)}>
                          <IconCheck />
                          {busy ? 'Saving…' : 'Save rate'}
                        </ActionButton>
                        <ActionButton color={ACTION_COLORS.cancel} onClick={() => setRateFormBranch(null)}>
                          <IconX />
                          Cancel
                        </ActionButton>
                      </ActionStack>
                    </div>
                  ) : (
                    <>
                      <ActionButton color={ACTION_COLORS.details} onClick={() => setDetailsId(detailsId === b.id ? null : b.id)}>
                        <IconEye />
                        {detailsId === b.id ? 'Close' : 'Details'}
                      </ActionButton>
                      {!showDeleted && (
                        <ActionButton color={ACTION_COLORS.edit} onClick={() => { setEditingId(b.id); setForm({ name: b.name, code: b.code }); setTab('create'); }}>
                          <IconPencil />
                          Edit
                        </ActionButton>
                      )}
                      {!showDeleted && canSetRate && (
                        <ActionButton color={ACTION_COLORS.modify} onClick={() => { setRateFormBranch(b.id); setRateInput(''); }}>
                          <IconPencil />
                          Update rate
                        </ActionButton>
                      )}
                      {canViewRate && (
                        <ActionButton color={ACTION_COLORS.neutral} onClick={() => openHistory(b)}>
                          <IconEye />
                          Rate history
                        </ActionButton>
                      )}
                      {showDeleted ? (
                        <ActionButton color={ACTION_COLORS.restore} disabled={busy} onClick={() => setConfirmRestore(b)}>
                          <IconRestore />
                          Restore
                        </ActionButton>
                      ) : (
                        <ActionButton color={ACTION_COLORS.delete} onClick={() => { setDeletingId(b.id); setDeleteReason(''); }}>
                          <IconTrash />
                          Delete
                        </ActionButton>
                      )}
                    </>
                  )}
                </td>
              </tr>
              {detailsId === b.id && (
                <DetailsRow colSpan={8}>
                  <div style={{ display: 'flex', gap: '0.5rem 1.25rem', flexWrap: 'wrap' }}>
                    <span><span className="gv-muted">Branch: </span>{b.name}</span>
                    <span><span className="gv-muted">Code: </span>{b.code}</span>
                    <span><span className="gv-muted">Status: </span>{showDeleted ? 'Deleted' : b.is_active ? 'Active' : 'Inactive'}</span>
                    <span><span className="gv-muted">Opened: </span>{b.is_opened ? 'Opened' : 'Not opened yet'}</span>
                    <span><span className="gv-muted">Plan: </span>{b.plan_name ?? 'No plan'}{b.subscription_status ? ` — ${subStatusLabel(b.subscription_status)}` : ''}</span>
                    {b.current_period_end && <span><span className="gv-muted">Period ends: </span>{b.current_period_end}</span>}
                    {b.trial_ends_on && <span><span className="gv-muted">Trial ends: </span>{b.trial_ends_on}</span>}
                    <span><span className="gv-muted">Counters: </span>{b.counter_count ?? '—'}</span>
                    <span><span className="gv-muted">Staff: </span>{b.staff_count ?? '—'}</span>
                    {canViewRate && (
                      <span><span className="gv-muted">Current gold rate: </span>{currentRates[b.id] ? `Rs ${fmtRs(currentRates[b.id]!.rate)} / g since ${fmtSetAt(currentRates[b.id]!.effective_at)}` : 'Not set'}</span>
                    )}
                    {showDeleted && b.delete_reason && <span><span className="gv-muted">Delete reason: </span>{b.delete_reason}</span>}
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

      {historyBranch && (
        <div className="gv-card" style={{ padding: '1rem', marginTop: '1.25rem' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '1rem', flexWrap: 'wrap' }}>
            <h3 style={{ margin: 0 }}>Rate history — {historyBranch.name}</h3>
            <button className="gv-btn-secondary" onClick={() => setHistoryBranch(null)}>Close</button>
          </div>
          <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'end', flexWrap: 'wrap', margin: '0.75rem 0' }}>
            <div className="gv-field" style={{ marginBottom: 0 }}>
              <label>From</label>
              <input ref={histFromRef} type="date" value={histFrom} onChange={(e) => setHistFrom(e.target.value)} />
            </div>
            <div className="gv-field" style={{ marginBottom: 0 }}>
              <label>To</label>
              <input type="date" value={histTo} onChange={(e) => setHistTo(e.target.value)} />
            </div>
            <button className="gv-btn-secondary" onClick={() => void loadHistory(historyBranch, histFrom, histTo)}>Filter</button>
            {(histFrom || histTo) && <button className="gv-btn-secondary" onClick={() => { setHistFrom(''); setHistTo(''); void loadHistory(historyBranch); }}>Clear</button>}
          </div>
          {!historyRows && <p className="gv-muted">Loading…</p>}
          {historyRows && historyRows.length === 0 && <p className="gv-muted">No rates recorded for this branch.</p>}
          {historyRows && historyRows.length > 0 && (
            <>
            <RecordPagerBar pager={pager2} noun="rate entries" />
            <div className="gv-table-wrap">
              <table className="gv-table">
                <thead><tr><th>Effective from</th><th className="gv-num">Rate (Rs / g)</th><th className="gv-num">Change</th><th>Set by</th><th>Source</th></tr></thead>
                <tbody>
                  {pager2.pageRows.map((h) => (
                    <tr key={h.id}>
                      <td>{fmtSetAt(h.effective_at)}</td>
                      <td className="gv-num" style={{ fontFamily: 'var(--gv-font-mono)' }}>{fmtRs(h.rate)}</td>
                      <td className="gv-num">{h.change === null || h.change === undefined ? '—' : `${Number(h.change) > 0 ? '+' : Number(h.change) < 0 ? '−' : ''}${fmtRs(Math.abs(Number(h.change)))}`}</td>
                      <td>{h.source === 'seeded-from-document' ? 'Saved document' : (h.set_by_name ?? '')}</td>
                      <td>{h.source === 'seeded-from-document' ? 'Seeded from document' : h.source === 'form' ? 'Gold Cast form' : 'Manual'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            </>
          )}
        </div>
      )}
      </>
      )}

      {confirmToggle && (
        <ConfirmAction
          title={confirmToggle.is_active ? 'Deactivate branch' : 'Activate branch'}
          impact={`${confirmToggle.name} (${confirmToggle.code}) will be set to ${confirmToggle.is_active ? 'Inactive' : 'Active'}.`}
          confirmLabel={confirmToggle.is_active ? 'Deactivate' : 'Activate'}
          busyLabel="Working…"
          confirmColor={confirmToggle.is_active ? ACTION_COLORS.modify : ACTION_COLORS.confirm}
          busy={busy}
          onConfirm={async () => { await toggle(confirmToggle); setConfirmToggle(null); }}
          onCancel={() => setConfirmToggle(null)}
        />
      )}
      {confirmRestore && (
        <ConfirmAction
          title="Restore branch"
          impact={`${confirmRestore.name} (${confirmRestore.code}) returns to the branch list.`}
          confirmLabel="Restore"
          busyLabel="Working…"
          confirmColor={ACTION_COLORS.restore}
          busy={busy}
          onConfirm={async () => { await restore(confirmRestore.id); setConfirmRestore(null); }}
          onCancel={() => setConfirmRestore(null)}
        />
      )}
    </div>
  );
}
