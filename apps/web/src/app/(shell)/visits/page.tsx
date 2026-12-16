'use client';

// Customer Visits (owner, 16 Dec 2026 — plan
// goldvault-customer-visit-session-plan.md): separate documents,
// combined sitting. Every entry stays its own document with its own
// number/posting/return; the visit only groups them and shows the
// combined running gold/cash picture. Contract assumption is stated
// in components/visit-bar.tsx.
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { NO_BRANCH_MESSAGE, preferredBranchId, type MeBranchInfo } from '@/lib/assigned-branch';
import { BranchReadOnlyInput } from '@/components/branch-selector';
import { RecordTabs, type RecordTabKey } from '@/components/record-tabs';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';
import { ListExportButtons } from '@/components/list-export-buttons';
import { SummaryStrip } from '@/components/summary-strip';
import {
  ActionButton, ActionStack, ConfirmAction, DetailsDialog,
  InlineDeleteConfirm, ListEmpty, ListLoading, ShowDeletedToggle, ToneBadge,
} from '@/components/record-actions';
import { PrintButton } from '@/components/print-button';
import { useMyRights, useMyRevokedRights, hasActionRight } from '@/components/permission-matrix';
import { focusField } from '@/components/use-page-shortcuts';
import { SearchSelect } from '@/components/search-select';
import { useRecordTabShortcuts } from '@/components/shortcut-keys';
import {
  type Visit, type VisitEntry, fmtGold, fmtRs, setActiveVisit, getActiveVisit,
} from '@/components/visit-bar';
import { VaultWheel } from '@/components/vault-wheel';

interface PartyOpt { id: string; name: string; mobile: string | null }
interface BranchOpt { id: string; name: string; code?: string | null }
interface Summary {
  visits_today: number; open: number; closed: number; parties_today: number;
  gold_net_today: string | number; cash_net_today: string | number;
}

// Add Entry shortcuts: only types the account is granted (rights
// family present; Owner '*' is management-only and gets none).
const ENTRY_TYPES: { href: string; label: string; family: string }[] = [
  { href: '/gold-cast', label: 'Gold Cast', family: 'gold_cast' },
  { href: '/gold-cast-jewellery', label: 'Gold Cast Jewellery', family: 'gold_cast_jewellery' },
  { href: '/jewellery-order', label: 'Jewellery Order', family: 'jewellery_order' },
  { href: '/jewellery-receive', label: 'Jewellery Receive', family: 'jewellery_receive' },
  { href: '/gold-cash/receive', label: 'Gold/Cash Receive', family: 'gold_cash.receive' },
  { href: '/gold-cash/payment', label: 'Gold/Cash Payment', family: 'gold_cash.payment' },
  { href: '/old-gold-purchase', label: 'Old Gold Purchase', family: 'old_gold_purchase' },
  { href: '/sales', label: 'Sales', family: 'ready_made_sales' },
];

// Entry doc_type -> page that opens the document.
const DOC_HREF: Record<string, string> = {
  gold_cast: '/gold-cast', gold_cast_return: '/gold-cast',
  gold_cast_jewellery: '/gold-cast-jewellery', gold_cast_jewellery_return: '/gold-cast-jewellery',
  jewellery_order: '/jewellery-order', jewellery_order_return: '/jewellery-order',
  jewellery_receive: '/jewellery-receive', jewellery_receive_return: '/jewellery-receive',
  gold_cash: '/gold-cash/receive', gold_cash_return: '/gold-cash/receive',
  old_gold_purchase: '/old-gold-purchase', old_gold_purchase_return: '/old-gold-purchase',
  ready_made_sale: '/sales', ready_made_sale_return: '/sales',
};

const today = () => new Date().toISOString().slice(0, 10);
const fmtDateTime = (v?: string | null) =>
  v ? new Date(v).toLocaleString('en-PK', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';
const fmtTime = (v?: string | null) =>
  v ? new Date(v).toLocaleTimeString('en-PK', { hour: '2-digit', minute: '2-digit' }) : '—';

// SearchSelect invalid-text tracking (owner, 16 Dec 2026): typed text that
// was not selected from the list blocks saving. Keys are namespaced by
// form area (form:/return:/...) so a stale flag from a closed dialog can
// never block a different form; line pickers key by line key and are
// checked against the current lines only.
function usePickerInvalid() {
  const [pickerInvalid, setPickerInvalid] = useState<Record<string, boolean>>({});
  const markPickerInvalid = (key: string) => (invalid: boolean) =>
    setPickerInvalid((prev) => (prev[key] === invalid ? prev : { ...prev, [key]: invalid }));
  const pickerError = (prefix: string) =>
    Object.entries(pickerInvalid).some(([k, v]) => v && k.startsWith(prefix));
  const pickerErrorKeys = (keys: string[]) => keys.some((k) => pickerInvalid[k]);
  return { markPickerInvalid, pickerError, pickerErrorKeys };
}

/** Enter on a closed, valid SearchSelect with no page Enter chain of its
 *  own: move to the next field/button in DOM order (never submit). The
 *  component itself stopPropagation()s Enter while its list is open or
 *  the text is unselected, so this only fires for a settled value. */
function pickerEnterNext(e: React.KeyboardEvent) {
  if (e.key !== 'Enter') return;
  e.preventDefault();
  e.stopPropagation();
  const wrap = e.currentTarget as HTMLElement;
  const fields = Array.from(
    document.body.querySelectorAll<HTMLElement>(
      'input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled])',
    ),
  ).filter((el) => el.tabIndex >= 0 && el.offsetParent !== null);
  const cur = wrap.querySelector('input');
  const idx = cur ? fields.indexOf(cur) : -1;
  const next = fields[idx + 1];
  if (next) { next.focus(); if (next instanceof HTMLInputElement) next.select(); }
}

export default function VisitsPage() {
  const { markPickerInvalid, pickerError, pickerErrorKeys } = usePickerInvalid();
  const rights = useMyRights();
  const revoked = useMyRevokedRights();
  const isOwner = !!rights?.includes('*');
  const can = (action: string) => !isOwner && hasActionRight(rights, 'visits', action, revoked);
  const [tab, setTab] = useState<RecordTabKey>('create');
  const [visits, setVisits] = useState<Visit[] | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [parties, setParties] = useState<PartyOpt[]>([]);
  const [branches, setBranches] = useState<BranchOpt[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  // Create / edit-note form
  const [fPartyId, setFPartyId] = useState('');
  const [fBranchId, setFBranchId] = useState('');
  const [fNote, setFNote] = useState('');
  const [editing, setEditing] = useState<Visit | null>(null);
  const partyRef = useRef<HTMLInputElement>(null);
  // Existing filters
  const [fDate, setFDate] = useState(today());
  const [fStatus, setFStatus] = useState('');
  const [fPartyFilter, setFPartyFilter] = useState('');
  const [fBranchFilter, setFBranchFilter] = useState('');
  const [showDeleted, setShowDeleted] = useState(false);
  // Details + confirmations
  const [details, setDetails] = useState<(Visit & { entries: VisitEntry[] }) | null>(null);
  const [pending, setPending] = useState<
    | { kind: 'close' | 'reopen' | 'delete' | 'restore'; visit: Visit } | null
  >(null);
  const [reason, setReason] = useState('');

  const fail = (err: any) => { setError(err?.message ?? String(err)); setNotice(''); };
  const note = (msg: string) => { setNotice(msg); setError(''); };

  const load = useCallback(async () => {
    const q = new URLSearchParams();
    if (fDate) q.set('date', fDate);
    if (fStatus) q.set('status', fStatus);
    if (fPartyFilter) q.set('partyId', fPartyFilter);
    if (fBranchFilter) q.set('branchId', fBranchFilter);
    if (showDeleted) q.set('deleted', '1');
    try {
      const res = await api<any>(`/visits?${q.toString()}`);
      setVisits(Array.isArray(res) ? res : (res.visits ?? []));
      setSummary(Array.isArray(res) ? null : (res.summary ?? null));
    } catch (err: any) { fail(err); setVisits([]); }
  }, [fDate, fStatus, fPartyFilter, fBranchFilter, showDeleted]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    api<PartyOpt[]>('/parties?picker=1&limit=200').then(setParties).catch(() => {});
    api<any>('/company/profile')
      .then((p) => setBranches(p.branches ?? []))
      .catch(() => {});
    // Single-branch employee: a new visit and the list filter use the
    // fixed branch. The Owner (management) keeps the branch filter.
    api<MeBranchInfo>('/auth/me')
      .then((me) => {
        const preferred = preferredBranchId(me, []);
        if (preferred) {
          setFBranchId((cur) => cur || preferred);
          if (!me.rights?.includes('*') && !me.roles?.includes('Owner')) {
            setFBranchFilter((cur) => cur || preferred);
          }
        }
      })
      .catch(() => {});
    // Deep link from the visit bar: /visits?visit=<id> opens Details.
    const deep = new URLSearchParams(window.location.search).get('visit');
    if (deep) {
      setTab('existing');
      api<Visit & { entries: VisitEntry[] }>(`/visits/${deep}`)
        .then((v) => setDetails({ ...v, entries: v.entries ?? [] }))
        .catch(fail);
    }
  }, []);

  const pager = useRecordPager(visits ?? [], (v) => [
    v.visit_no, v.branch_serial_no ?? '', v.party_name, v.branch_name ?? '',
    v.status, v.counter_name ?? '', v.shift_label ?? '',
  ].join(' '));

  async function startVisit() {
    if (!editing && pickerError('form:')) { setError('A search field has typed text that is not selected from the list. Select it from the list, or clear it, before saving.'); return; }
    if (!editing && !isOwner && !fBranchId) { setError(NO_BRANCH_MESSAGE); return; }
    if (!fPartyId) { setError('Party: choose the party.'); partyRef.current?.focus(); return; }
    setBusy(true);
    try {
      if (editing) {
        await api(`/visits/${editing.id}`, { method: 'PATCH', body: JSON.stringify({ note: fNote || null }) });
        note(`Visit ${editing.visit_no} saved.`);
        setEditing(null); setFNote('');
        setTab('existing');
      } else {
        const v = await api<Visit & { warning?: string }>('/visits', {
          method: 'POST',
          body: JSON.stringify({ partyId: fPartyId, branchId: fBranchId || undefined, note: fNote || undefined }),
        });
        setActiveVisit({ id: v.id, visit_no: v.visit_no, party_id: v.party_id, party_name: v.party_name });
        note(v.warning ?? `Visit ${v.visit_no} started for ${v.party_name}.`);
        setFNote('');
        setTab('existing');
      }
      await load();
    } catch (err: any) { fail(err); }
    finally { setBusy(false); }
  }

  useRecordTabShortcuts({
    tab,
    onTabChange: setTab,
    onSave: can(editing ? 'edit' : 'add') ? () => { void startVisit(); } : undefined,
    saveEnabled: !busy,
    focusFirst: () => focusField(partyRef),
    enterChain: true,
  });

  async function openDetails(v: Visit) {
    try {
      const full = await api<Visit & { entries: VisitEntry[] }>(`/visits/${v.id}`);
      setDetails({ ...full, entries: full.entries ?? [] });
    } catch (err: any) { fail(err); }
  }

  async function runPending() {
    if (!pending) return;
    const { kind, visit } = pending;
    setBusy(true);
    try {
      if (kind === 'close') {
        await api(`/visits/${visit.id}/close`, { method: 'POST', body: '{}' });
        if (getActiveVisit()?.id === visit.id) setActiveVisit(null);
        note(`Visit ${visit.visit_no} closed.`);
      } else if (kind === 'reopen') {
        await api(`/visits/${visit.id}/reopen`, { method: 'POST', body: JSON.stringify({ reason }) });
        setActiveVisit({ id: visit.id, visit_no: visit.visit_no, party_id: visit.party_id, party_name: visit.party_name });
        note(`Visit ${visit.visit_no} reopened.`);
      } else if (kind === 'delete') {
        await api(`/visits/${visit.id}`, { method: 'DELETE', body: JSON.stringify({ reason }) });
        if (getActiveVisit()?.id === visit.id) setActiveVisit(null);
        note(`Visit ${visit.visit_no} deleted.`);
      } else {
        await api(`/visits/${visit.id}/restore`, { method: 'POST', body: '{}' });
        note(`Visit ${visit.visit_no} restored.`);
      }
      setPending(null); setReason(''); setDetails(null);
      await load();
    } catch (err: any) { fail(err); }
    finally { setBusy(false); }
  }

  const entryTypesFor = (v: Visit) =>
    v.status === 'open' && !v.deleted_at
      ? ENTRY_TYPES.filter((t) =>
          rights !== null && !rights.includes('*')
          && (rights.some((k) => k === t.family || k.startsWith(`${t.family}.`))
            // Legacy gold_cash.* holders keep both directions.
            || (t.family.startsWith('gold_cash.') && rights.some((k) => k.startsWith('gold_cash.')
              && !k.startsWith('gold_cash.receive.') && !k.startsWith('gold_cash.payment.')))))
      : [];

  const addEntryLinks = (v: Visit) => (
    <div className="gv-visit-add-entry" aria-label="Add entry">
      {entryTypesFor(v).map((t) => (
        <a
          key={t.href}
          className="gv-btn-secondary"
          href={`${t.href}?party=${v.party_id}&visit=${v.id}&visitNo=${encodeURIComponent(v.visit_no)}&partyName=${encodeURIComponent(v.party_name)}`}
          onClick={() => setActiveVisit({ id: v.id, visit_no: v.visit_no, party_id: v.party_id, party_name: v.party_name })}
        >
          + {t.label}
        </a>
      ))}
    </div>
  );

  const rowActions = (v: Visit) => (
    <ActionStack>
      <ActionButton action="details" onClick={() => void openDetails(v)}>Details</ActionButton>
      <PrintButton docType="visit_summary" id={v.id} pageKey="visits" label="Print Summary" title="Print Summary" />
      {!v.deleted_at && v.status === 'open' && can('close') && (
        <ActionButton action="closeVisit" onClick={() => setPending({ kind: 'close', visit: v })}>Close</ActionButton>
      )}
      {!v.deleted_at && v.status !== 'open' && can('reopen') && (
        <ActionButton action="reopen" onClick={() => setPending({ kind: 'reopen', visit: v })}>Reopen</ActionButton>
      )}
      {!v.deleted_at && can('edit') && (
        <ActionButton action="edit" onClick={() => {
          setEditing(v); setFPartyId(v.party_id); setFBranchId(v.branch_id ?? '');
          setFNote(v.note ?? ''); setDetails(null); setTab('create');
        }}>Edit</ActionButton>
      )}
      {!v.deleted_at && v.entry_count === 0 && can('delete') && (
        <ActionButton action="delete" onClick={() => setPending({ kind: 'delete', visit: v })}>Delete</ActionButton>
      )}
      {v.deleted_at && can('restore') && (
        <ActionButton action="restore" onClick={() => setPending({ kind: 'restore', visit: v })}>Restore</ActionButton>
      )}
    </ActionStack>
  );

  return (
    <div>
      {error && <p className="gv-error" role="alert">{error}</p>}
      {notice && <p role="status" style={{ color: 'var(--gv-accent)' }}>{notice}</p>}
      <RecordTabs
        createLabel={editing ? 'Edit Visit' : 'Create New Visit'}
        existingLabel={`Existing Visits${visits ? ` (${visits.length})` : ''}`}
        active={tab}
        onChange={setTab}
      />
      {tab === 'create' && (
        <div className="gv-card" style={{ padding: '1rem', maxWidth: '42rem' }}>
          <div data-enter-chain style={{ display: 'grid', gap: '0.8rem' }}>
            <div className="gv-field">
              <label>Party</label>
              <div ref={(el) => { partyRef.current = el?.querySelector('input') ?? null; }} onKeyDown={pickerEnterNext}>
                  <SearchSelect
                    disabled={!!editing}
                    ariaLabel="Party"
                    placeholder="Select party…"
                    emptyText="No party found"
                    value={fPartyId}
                    options={parties.map((p) => ({ id: p.id, label: p.mobile ? `${p.name} - ${p.mobile}` : p.name, searchText: `${p.name} ${p.mobile ?? ''}` }))}
                    onChange={(id) => setFPartyId(id)}
                    onInvalidChange={markPickerInvalid('form:party')}
                  />
              </div>
            </div>
            <div className="gv-field">
              <label>Branch</label>
              <div onKeyDown={pickerEnterNext}>
                  <BranchReadOnlyInput branches={branches} value={fBranchId} ariaLabel="Branch" />
              </div>
            </div>
            <div className="gv-field">
              <label>Note</label>
              <input value={fNote} onChange={(e) => setFNote(e.target.value)} placeholder="Optional" />
            </div>
            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
              <button type="button" className="gv-btn" style={{ width: 'auto' }} disabled={busy}
                onClick={() => void startVisit()}>
                {busy ? <><VaultWheel size="sm" /> Saving…</> : editing ? 'Save Visit' : 'Start Visit'}
              </button>
              {editing && (
                <button type="button" className="gv-btn-secondary"
                  onClick={() => { setEditing(null); setFNote(''); setTab('existing'); }}>
                  Cancel
                </button>
              )}
            </div>
          </div>
        </div>
      )}
      {tab === 'existing' && (
        <>
          <SummaryStrip
            loading={!summary && visits === null}
            items={[
              { label: 'Visits today', value: summary?.visits_today ?? '—' },
              { label: 'Open', value: summary?.open ?? '—', tone: 'startVisit',
                onClick: () => setFStatus(fStatus === 'open' ? '' : 'open'), active: fStatus === 'open' },
              { label: 'Closed', value: summary?.closed ?? '—', tone: 'closeVisit',
                onClick: () => setFStatus(fStatus === 'closed' ? '' : 'closed'), active: fStatus === 'closed' },
              { label: 'Parties today', value: summary?.parties_today ?? '—' },
              { label: 'Net today', value: summary ? `${fmtGold(summary.gold_net_today)} g · Rs ${fmtRs(summary.cash_net_today)}` : '—' },
            ]}
          />
          <div className="gv-card" style={{ padding: '1rem' }}>
            <div style={{ display: 'flex', gap: '0.7rem', flexWrap: 'wrap', alignItems: 'end', marginBottom: '0.7rem' }}>
              <div className="gv-field">
                <label>Date</label>
                <input type="date" value={fDate} onChange={(e) => setFDate(e.target.value)} />
              </div>
              <div className="gv-field">
                <label>Status</label>
                <select value={fStatus} onChange={(e) => setFStatus(e.target.value)}>
                  <option value="">All</option>
                  <option value="open">Open</option>
                  <option value="closed">Closed</option>
                </select>
              </div>
              <div className="gv-field">
                <label>Party</label>
                <div onKeyDown={pickerEnterNext}>
                  <SearchSelect
                    ariaLabel="Party filter"
                    placeholder="All parties"
                    emptyText="No party found"
                    value={fPartyFilter}
                    options={parties.map((p) => ({ id: p.id, label: p.mobile ? `${p.name} - ${p.mobile}` : p.name, searchText: `${p.name} ${p.mobile ?? ''}` }))}
                    onChange={(id) => setFPartyFilter(id)}
                    onInvalidChange={markPickerInvalid('filter:party')}
                  />
                </div>
              </div>
              <div className="gv-field">
                <label>Branch</label>
              <div onKeyDown={pickerEnterNext}>
                  {isOwner ? (
<SearchSelect
                    ariaLabel="Branch filter"
                    placeholder="All branches"
                    emptyText="No branch found"
                    value={fBranchFilter}
                    options={branches.map((b) => ({ id: b.id, label: b.code ? `${b.code} - ${b.name}` : b.name, searchText: `${b.code ?? ''} ${b.name}` }))}
                    onChange={(id) => setFBranchFilter(id)}
                    onInvalidChange={markPickerInvalid('filter:party')}
                  />
) : (
<BranchReadOnlyInput branches={branches} value={fBranchFilter} ariaLabel="Branch filter" />
)}
                </div>
              </div>
              <ShowDeletedToggle showDeleted={showDeleted} onToggle={() => setShowDeleted(!showDeleted)} noun="visits" />
            </div>
            {visits === null ? <ListLoading /> : visits.length === 0 ? (
              <ListEmpty>No visits for these filters.</ListEmpty>
            ) : (
              <>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem 0.75rem', alignItems: 'center' }}>
                  <div style={{ flex: '1 1 16rem', minWidth: 0 }}>
                    <RecordPagerBar pager={pager} noun="visits" />
                  </div>
                  <ListExportButtons
                    title={showDeleted ? 'Deleted Visits' : 'Existing Visits'}
                    pageKey="visits"
                    rows={pager.filteredRows}
                    criteria={[
                      pager.query.trim() && `Search: "${pager.query.trim()}"`,
                      fDate && `Date: ${fDate}`,
                      fStatus && `Status: ${fStatus === 'open' ? 'Open' : 'Closed'}`,
                      fPartyFilter && `Party: ${parties.find((p) => p.id === fPartyFilter)?.name ?? fPartyFilter}`,
                      fBranchFilter && `Branch: ${branches.find((b) => b.id === fBranchFilter)?.name ?? fBranchFilter}`,
                      showDeleted && 'Deleted records',
                    ].filter(Boolean).join(' · ') || undefined}
                    columns={[
                      { header: 'Visit', value: (v) => v.visit_no, width: 18 },
                      { header: 'Branch Serial', value: (v) => v.branch_serial_no ?? null, width: 16 },
                      { header: 'Party', value: (v) => v.party_name, width: 26 },
                      { header: 'Branch', value: (v) => v.branch_name ?? null, width: 22 },
                      { header: 'Counter', value: (v) => v.counter_name ?? null, width: 20 },
                      { header: 'Opened', value: (v) => v.opened_at, kind: 'date', width: 13 },
                      { header: 'Shift', value: (v) => v.shift_label ?? null, width: 16 },
                      { header: 'Status', value: (v) => v.deleted_at ? 'Deleted' : v.status === 'open' ? 'Open' : v.auto_closed ? 'Closed (auto)' : 'Closed', width: 16 },
                      { header: 'Entries', value: (v) => v.entry_count, kind: 'count', total: true, width: 11 },
                      { header: 'Net gold (g)', value: (v) => v.gold_net ?? null, kind: 'gold', total: true, width: 16 },
                      { header: 'Net cash (Rs)', value: (v) => v.cash_net ?? null, kind: 'money', total: true, width: 17 },
                    ]}
                  />
                </div>
                <div className="gv-table-wrap">
                  <table className="gv-table" style={{ width: '100%' }}>
                    <thead>
                      <tr>
                        <th>Visit</th><th>Party</th><th>Branch</th><th>Opened</th>
                        <th>Status</th><th className="gv-num">Entries</th>
                        <th className="gv-num">Net gold (g)</th><th className="gv-num">Net cash (Rs)</th>
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pager.pageRows.map((v) => (
                        <tr key={v.id}>
                          <td>
                            <strong>{v.visit_no}</strong>
                            {v.branch_serial_no && <span className="gv-muted"> · {v.branch_serial_no}</span>}
                            {v.deleted_at && <> <ToneBadge tone="danger">Deleted</ToneBadge></>}
                          </td>
                          <td>{v.party_name}</td>
                          <td>{v.branch_name ?? '—'}{v.counter_name ? <span className="gv-muted"> · {v.counter_name}</span> : null}</td>
                          <td>{fmtDateTime(v.opened_at)}{v.shift_label ? <span className="gv-muted"> · {v.shift_label}</span> : null}</td>
                          <td>
                            <ToneBadge tone={v.status === 'open' ? 'ok' : 'muted'}>
                              {v.status === 'open' ? 'Open' : v.auto_closed ? 'Closed (auto)' : 'Closed'}
                            </ToneBadge>
                          </td>
                          <td className="gv-num">{v.entry_count}</td>
                          <td className="gv-num">{fmtGold(v.gold_net)}</td>
                          <td className="gv-num">{fmtRs(v.cash_net)}</td>
                          <td>{rowActions(v)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        </>
      )}

      {details && (
        <DetailsDialog
          wide
          title={`${details.visit_no} — ${details.party_name}`}
          badge={<ToneBadge tone={details.status === 'open' ? 'ok' : 'muted'}>
            {details.status === 'open' ? 'Open' : details.auto_closed ? 'Closed (auto)' : 'Closed'}
          </ToneBadge>}
          onClose={() => setDetails(null)}
          actions={rowActions(details)}
        >
          <p style={{ margin: '0 0 0.5rem' }}>
            <span className="gv-muted">Branch: </span>{details.branch_name ?? '—'}
            {details.counter_name && <><span className="gv-muted"> · Counter: </span>{details.counter_name}</>}
            {details.shift_label && <><span className="gv-muted"> · Shift: </span>{details.shift_label}</>}
            <span className="gv-muted"> · Opened: </span>{fmtDateTime(details.opened_at)}
            {details.opened_by_name && <> by {details.opened_by_name}</>}
            {details.closed_at && <><span className="gv-muted"> · Closed: </span>{fmtDateTime(details.closed_at)}
              {details.closed_by_name && <> by {details.closed_by_name}</>}</>}
          </p>
          <p style={{ margin: '0 0 0.5rem' }}>
            <span className="gv-muted">Opening balance: </span>
            {fmtGold(details.opening_gold)} g · Rs {fmtRs(details.opening_cash)}
            <span className="gv-muted"> — Closing balance: </span>
            <strong>{fmtGold(details.closing_gold)} g · Rs {fmtRs(details.closing_cash)}</strong>
          </p>
          <p style={{ margin: '0 0 0.5rem' }}>
            <span className="gv-muted">Gold in/out/net: </span>
            {fmtGold(details.gold_in)} / {fmtGold(details.gold_out)} / <strong>{fmtGold(details.gold_net)} g</strong>
            <span className="gv-muted"> · Cash in/out/net: </span>
            Rs {fmtRs(details.cash_in)} / {fmtRs(details.cash_out)} / <strong>Rs {fmtRs(details.cash_net)}</strong>
          </p>
          {details.note && <p className="gv-muted" style={{ margin: '0 0 0.5rem' }}>Note: {details.note}</p>}
          {addEntryLinks(details)}
          {details.entries.length === 0 ? (
            <ListEmpty>No entries in this visit yet.</ListEmpty>
          ) : (
            <div className="gv-table-wrap">
              <table className="gv-table" style={{ width: '100%' }}>
                <thead>
                  <tr>
                    <th>Time</th><th>Document</th><th>Type</th>
                    <th className="gv-num">Gold Δ (g)</th><th className="gv-num">Cash Δ (Rs)</th>
                    <th className="gv-num">Balance gold (g)</th><th className="gv-num">Balance cash (Rs)</th>
                    <th>Status</th><th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {details.entries.map((e) => (
                    <tr key={e.id}>
                      <td>{fmtTime(e.created_at ?? e.doc_date)}</td>
                      <td>
                        <strong>{e.document_no ?? '—'}</strong>
                        {e.branch_serial_no && <span className="gv-muted"> · {e.branch_serial_no}</span>}
                        {e.original_document_no && (
                          <span className="gv-muted"> · of {e.original_document_no}
                            {e.original_visit_no ? ` (${e.original_visit_no})` : ''}</span>
                        )}
                      </td>
                      <td>{e.type_label ?? e.doc_type.replace(/_/g, ' ')}</td>
                      <td className="gv-num">{fmtGold(e.gold_delta)}</td>
                      <td className="gv-num">{fmtRs(e.cash_delta)}</td>
                      <td className="gv-num">{fmtGold(e.running_gold)}</td>
                      <td className="gv-num">{fmtRs(e.running_cash)}</td>
                      <td>{e.status ?? '—'}</td>
                      <td>
                        <ActionStack>
                          {DOC_HREF[e.doc_type] && (
                            <ActionButton action="open"
                              onClick={() => {
                                const href = e.doc_type.startsWith('gold_cash')
                                  && (/payment/i.test(e.type_label ?? '') || /^GP/.test(e.document_no ?? ''))
                                  ? '/gold-cash/payment' : DOC_HREF[e.doc_type];
                                window.location.href = `${href}?doc=${e.document_id}`;
                              }}>
                              Open
                            </ActionButton>
                          )}
                          <PrintButton docType={e.doc_type} id={e.document_id} pageKey="visits" />
                        </ActionStack>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </DetailsDialog>
      )}

      {pending && pending.kind === 'close' && (
        <ConfirmAction
          title="Close visit"
          impact={`Close visit ${pending.visit.visit_no} for ${pending.visit.party_name} (${pending.visit.entry_count} entries, net ${fmtGold(pending.visit.gold_net)} g · Rs ${fmtRs(pending.visit.cash_net)})? New entries will start a new visit.`}
          confirmLabel="Close visit" busyLabel="Closing…" confirmAction="closeVisit"
          busy={busy} onCancel={() => setPending(null)} onConfirm={() => void runPending()}
        />
      )}
      {pending && pending.kind === 'restore' && (
        <ConfirmAction
          title="Restore visit"
          impact={`Restore deleted visit ${pending.visit.visit_no} for ${pending.visit.party_name}?`}
          confirmLabel="Restore" busyLabel="Restoring…"
          busy={busy} onCancel={() => setPending(null)} onConfirm={() => void runPending()}
        />
      )}
      {pending && (pending.kind === 'reopen' || pending.kind === 'delete') && (
        <InlineDeleteConfirm
          title={pending.kind === 'reopen' ? 'Reopen visit' : 'Delete visit'}
          impact={pending.kind === 'reopen'
            ? `Reopen visit ${pending.visit.visit_no} for ${pending.visit.party_name}? New entries will join this visit again.`
            : `Delete visit ${pending.visit.visit_no} for ${pending.visit.party_name}? It has no entries; the record is kept and can be restored.`}
          reason={reason} onReasonChange={setReason}
          reasonLabel={pending.kind === 'reopen' ? 'Reason for reopening (required)' : 'Reason for deleting (required)'}
          confirmLabel={pending.kind === 'reopen' ? 'Reopen' : 'Delete'}
          busyLabel={pending.kind === 'reopen' ? 'Reopening…' : 'Deleting…'}
          busy={busy}
          onCancel={() => { setPending(null); setReason(''); }}
          onConfirm={() => void runPending()}
        />
      )}
    </div>
  );
}
