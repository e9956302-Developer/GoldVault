'use client';
import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { ContactInput } from '@/components/contact-input';
import { api } from '@/lib/api';
import { formEnterChain } from '@/components/use-page-shortcuts';
import { ShortcutGuide } from '../page-shortcuts';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';
import { SummaryStrip } from '@/components/summary-strip';
import {
  ActionButton, ActionStack, ConfirmAction, DetailsDialog,
  ListEmpty, ListLoading, StatusSwitch, ToneBadge,
} from '@/components/record-actions';
import { NumericInput } from '@/components/numeric-input';
import { numericFieldErrors } from '@/lib/numeric';
import { VaultWheel, WaitState } from '@/components/vault-wheel';
import { ListExportButtons } from '@/components/list-export-buttons';

interface Branch {
  id: string;
  name: string;
  code: string;
  is_opened: boolean;
  is_active: boolean;
  deleted_at?: string | null;
  delete_reason?: string | null;
  address?: string | null;
  phone?: string | null;
  email?: string | null;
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
  const n = Number(v);
  return Number.isFinite(n) ? n.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 0 }) : '—';
}
// API null (no rate) arrives as {} through the JSON client — only an
// entry with a real positive rate counts as set; anything else is the
// clear empty state, never NaN.
function validRate(e: RateEntry | null | undefined): RateEntry | null {
  if (!e) return null;
  const n = Number((e as RateEntry).rate);
  return Number.isFinite(n) && n > 0 ? e : null;
}

// Branches & Outlets (Company Admin): edit branch details only — branches
// are added by the SaaS Admin (owner ruling 11 Dec 2026). No create,
// delete or restore here; activate/deactivate stays as a detail edit.
export default function CompanyBranchesPage() {
  const [rows, setRows] = useState<Branch[] | null>(null);
  const [form, setForm] = useState({ name: '', code: '', address: '', phone: '', email: '' });
  const [editingId, setEditingId] = useState<string | null>(null);
  const [confirmToggle, setConfirmToggle] = useState<Branch | null>(null);
  const [detailsId, setDetailsId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  // branch gold rate register (REQ-136)
  const [rights, setRights] = useState<string[]>([]);
  const [currentRates, setCurrentRates] = useState<Record<string, RateEntry | null>>({});
  const [rateFormBranch, setRateFormBranch] = useState<string | null>(null);
  const [rateInput, setRateInput] = useState('');
  const [pendingRate, setPendingRate] = useState<{ id: string; name: string; rate: string } | null>(null);
  const [historyBranch, setHistoryBranch] = useState<Branch | null>(null);
  const [historyRows, setHistoryRows] = useState<RateEntry[] | null>(null);
  const [histFrom, setHistFrom] = useState('');
  const [histTo, setHistTo] = useState('');
  const [histApplied, setHistApplied] = useState({ from: '', to: '' });
  const nameRef = useRef<HTMLInputElement | null>(null);
  const histFromRef = useRef<HTMLInputElement | null>(null);

  const canSetRate = rights.includes('*') || rights.includes('gold_rate.set');
  const canViewRate = rights.includes('*') || rights.includes('gold_rate.view');

  useEffect(() => {
    (async () => {
      try {
        const me = await api<{ rights: string[] }>('/auth/me');
        setRights(me.rights ?? []);
      } catch { /* rate controls simply stay hidden */ }
    })();
  }, []);

  const loadRates = useCallback(async (list: Branch[]) => {
    const out: Record<string, RateEntry | null> = {};
    await Promise.all(list.map(async (b) => {
      try { out[b.id] = validRate(await api<RateEntry | null>(`/gold-rates/current?branchId=${b.id}`)); }
      catch { out[b.id] = null; }
    }));
    setCurrentRates(out);
  }, []);

  const load = useCallback(async () => {
    try {
      const list = await api<Branch[]>('/company/branches');
      setRows(list);
      void loadRates(list);
    }
    catch (err: any) { setError(err.message); }
  }, [loadRates]);

  async function saveRate(branchId: string) {
    { const numErrs = numericFieldErrors(); if (numErrs.length) { setError(numErrs.join(' ')); return; } }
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
    setHistApplied({ from, to });
    try {
      const qs = new URLSearchParams({ branchId: b.id, limit: '10000' });
      if (from) qs.set('from', from);
      if (to) qs.set('to', to);
      setHistoryRows(await api<RateEntry[]>(`/gold-rates?${qs.toString()}`));
    } catch (err: any) { setError(err.message); }
  }, []);

  function openHistory(b: Branch) {
    setHistoryBranch(b); setHistoryRows(null); setHistFrom(''); setHistTo('');
    void loadHistory(b);
  }

  useEffect(() => { load(); }, [load]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    { const numErrs = numericFieldErrors(); if (numErrs.length) { setError(numErrs.join(' ')); return; } }
    e.preventDefault();
    if (!editingId) return;
    if (!form.name.trim()) { setError('Branch name is required.'); return; }
    if (!form.code.trim()) { setError('Branch code is required.'); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      // Address/phone/email print on reports/receipts (16 Dec 2026).
      // Blank sends null (clears); the API whitelist strips unknown
      // fields, so this is safe before the columns land.
      await api(`/company/branches/${editingId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: form.name.trim(), code: form.code.trim(),
          address: form.address.trim() || null,
          phone: form.phone.trim() || null,
          email: form.email.trim() || null,
        }),
      });
      setNotice('Branch updated.');
      setForm({ name: '', code: '', address: '', phone: '', email: '' }); setEditingId(null);
      load();
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  async function toggle(b: Branch) {
    setBusy(true); setError(''); setNotice('');
    try {
      const r = await api<{ is_active: boolean }>(`/company/branches/${b.id}/toggle-active`, { method: 'POST', body: '{}' });
      setNotice(`${b.name} is now ${r.is_active ? 'active' : 'inactive'}.`);
      load();
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  function cancelEdit() { setEditingId(null); setForm({ name: '', code: '', address: '', phone: '', email: '' }); }

  const pager = useRecordPager(rows ?? [], (b) => [
    b.name, b.code, b.address ?? '', b.phone ?? '', b.email ?? '', b.plan_name ?? '', b.subscription_status ?? '', b.is_opened ? 'Opened' : 'Not opened',
    b.is_active ? 'Active branch-active' : 'Inactive branch-inactive',
    currentRates[b.id] ? 'rate-set' : 'rate-not-set',
    currentRates[b.id]?.rate ?? '',
  ].join(' '));
  const pager2 = useRecordPager(historyRows ?? [], (h) => [
    fmtSetAt(h.effective_at), h.rate, h.set_by_name ?? '', h.source,
  ].join(' '));
  const branchCriteria = pager.query.trim() === 'branch-active' ? 'Status: Active'
    : pager.query.trim() === 'rate-set' ? 'Gold rate set'
    : pager.query.trim() ? `Search: "${pager.query.trim()}"` : undefined;
  const historyCriteria = [
    historyBranch ? `Branch: ${historyBranch.name} (${historyBranch.code})` : '',
    histApplied.from ? `From: ${histApplied.from}` : '',
    histApplied.to ? `To: ${histApplied.to}` : '',
    pager2.query.trim() ? `Search: "${pager2.query.trim()}"` : '',
    
  ].filter(Boolean).join(' \u00b7 ') || undefined;


  // The record's action set (Details excluded), rendered identically
  // in the table row and in the Details pop-up footer. Edit and
  // Update rate close the pop-up into their inline forms; Rate
  // history stacks its own pop-up on top.
  function branchActions(b: Branch) {
    return (
      <>
        <ActionButton action="edit" onClick={() => { setDetailsId(null); setEditingId(b.id); setForm({ name: b.name, code: b.code, address: b.address ?? '', phone: b.phone ?? '', email: b.email ?? '' }); }}>
          Edit
        </ActionButton>
        {canSetRate && (
          <ActionButton action="updateRate" onClick={() => { setDetailsId(null); setRateFormBranch(b.id); setRateInput(''); }}>
            Update rate
          </ActionButton>
        )}
        {canViewRate && (
          <ActionButton action="history" onClick={() => openHistory(b)}>
            Rate history
          </ActionButton>
        )}
      </>
    );
  }

  const detailsBranch = detailsId ? (rows ?? []).find((b) => b.id === detailsId) ?? null : null;

  return (
    <div>
      <ShortcutGuide
        variant={editingId || rateFormBranch ? 'form' : 'list'}
        saveEnabled={!busy && !!editingId && !rateFormBranch}
        onSave={() => { void save({ preventDefault: () => {} } as React.FormEvent); }}
        onEscClear={rateFormBranch
          ? () => setRateFormBranch(null)
          : editingId
            ? cancelEdit
            : historyBranch
              ? () => setHistoryBranch(null)
              : undefined}
      />
      {error && <p className="gv-error">{error}</p>}
      {notice && <p data-gv-success style={{ color: 'var(--gv-accent)' }}>{notice}</p>}

      {editingId && (
      <div className="gv-card" style={{ padding: '1rem', marginBottom: '1.25rem' }}>
        <h3 style={{ marginTop: 0 }}>Edit Branch</h3>
        <form noValidate onSubmit={save} onKeyDown={formEnterChain} data-enter-chain style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'end' }}>
          <div className="gv-field" style={{ marginBottom: 0 }}>
            <label>Branch name</label>
            <input ref={nameRef} required value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} placeholder="e.g. Saddar Branch" />
          </div>
          <div className="gv-field" style={{ marginBottom: 0 }}>
            <label>Branch code (used in document numbers)</label>
            <input required value={form.code} onChange={(e) => setForm((f) => ({ ...f, code: e.target.value }))} placeholder="e.g. 02" />
          </div>
          <div className="gv-field" style={{ marginBottom: 0, flex: '1 1 16rem' }}>
            <label>Address</label>
            <input value={form.address} onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))} placeholder="e.g. Main Bazaar, Gujrat" />
          </div>
          <div className="gv-field" style={{ marginBottom: 0 }}>
            <label>Phone</label>
            <ContactInput kind="phone" label="Phone" value={form.phone} onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))} />
          </div>
          <div className="gv-field" style={{ marginBottom: 0 }}>
            <label>Email</label>
            <ContactInput kind="email" label="Email" value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} />
          </div>
          <button className="gv-btn" type="submit" disabled={busy} style={{ width: 'auto' }}>{busy ? <><VaultWheel size="sm" /> Saving…</> : 'Save changes'}</button>
          <button type="button" className="gv-btn-secondary" onClick={cancelEdit}>Cancel edit</button>
        </form>
      </div>
      )}

      <>
      <h3 className="gv-visually-hidden">Existing branches{rows ? ` (${rows.length})` : ''}</h3>
      {(!error || rows) && (
        <SummaryStrip
          loading={!rows || (canViewRate && !(rows ?? []).every((b) => b.id in currentRates))}
          items={[
            { label: 'Total branches', value: rows?.length ?? 0, onClick: () => pager.setQuery(''), active: pager.query === '' },
            { label: 'Active', value: (rows ?? []).filter((b) => b.is_active).length, tone: 'activate', onClick: () => pager.setQuery('branch-active'), active: pager.query === 'branch-active' },
            ...(canViewRate ? [{ label: 'Gold rate set', value: (rows ?? []).filter((b) => currentRates[b.id]).length, tone: 'updateRate' as const, onClick: () => pager.setQuery('rate-set'), active: pager.query === 'rate-set' }] : []),
            { label: 'Counters', value: (rows ?? []).reduce((n, b) => n + (b.counter_count ?? 0), 0), tone: 'open' },
            { label: 'Staff', value: (rows ?? []).reduce((n, b) => n + (b.staff_count ?? 0), 0), tone: 'details' },
          ]}
        />
      )}
      {!rows && <ListLoading />}
      {rows && rows.length === 0 && <ListEmpty>'No branches found.'</ListEmpty>}
      {rows && rows.length > 0 && (
        <>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0 0.75rem', alignItems: 'center' }}>
          <div style={{ flex: '1 1 16rem', minWidth: 0 }}>
            <RecordPagerBar pager={pager} noun="branches" />
          </div>
          <ListExportButtons
            title="Existing Branches"
            rows={pager.filteredRows}
            criteria={branchCriteria}
            columns={[
              { header: 'Branch', value: (b) => `${b.name} (${b.code})`, width: 26 },
              { header: 'Address', value: (b) => b.address ?? null, width: 36 },
              { header: 'Phone', value: (b) => b.phone ?? null, width: 18 },
              { header: 'Email', value: (b) => b.email ?? null, width: 26 },
              { header: 'Status', value: (b) => (b.is_active ? 'Active' : 'Inactive'), width: 12 },
              { header: 'Opened', value: (b) => (b.is_opened ? 'Opened' : 'Not opened'), width: 14 },
              { header: 'Plan', value: (b) => (b.plan_name ? `${b.plan_name}${b.subscription_status ? ` \u2014 ${subStatusLabel(b.subscription_status)}` : ''}` : 'No plan'), width: 24 },
              { header: 'Gold rate (Rs / g)', value: (b) => (canViewRate && currentRates[b.id] ? Number(currentRates[b.id]!.rate) : null), kind: 'money', width: 16 },
              { header: 'Counters', value: (b) => b.counter_count ?? null, kind: 'count', total: true, width: 12 },
              { header: 'Staff', value: (b) => b.staff_count ?? null, kind: 'count', total: true, width: 12 },
            ]}
          />
        </div>
        <div className="gv-table-wrap gv-branches-wrap">
        <table className="gv-table gv-branches-table" style={{ width: '100%' }}>
          <thead><tr><th>Branch</th><th>Status</th><th>Opened</th><th>Plan</th><th>Gold rate (Rs / g)</th><th className="gv-num">Counters</th><th className="gv-num">Staff</th><th>Action</th></tr></thead>
          <tbody>
            {pager.pageRows.map((b) => (
              <Fragment key={b.id}>
              <tr>
                <td>
                  <strong>{b.name}</strong>
                  <div className="gv-muted">{b.code}</div>
                  {b.address && <div className="gv-muted">{b.address}</div>}
                  {(b.phone || b.email) && <div className="gv-muted">{[b.phone, b.email].filter(Boolean).join(' · ')}</div>}
                </td>
                <td>
                  {(
                    <StatusSwitch
                      checked={b.is_active}
                      ariaLabel={`${b.name} active`}
                      disabled={busy}
                      onToggle={() => setConfirmToggle(b)}
                    />
                  )}
                </td>
                <td>
                  {b.is_opened ? <ToneBadge tone="ok">Opened</ToneBadge> : <ToneBadge tone="muted">Not opened</ToneBadge>}
                </td>
                <td>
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
                <td>
                  {rateFormBranch === b.id ? (
                    <div style={{ minWidth: 'min(14rem, 70vw)', whiteSpace: 'normal' }}>
                      <NumericInput kind="rate" label="New gold rate (Rs per gram)" autoFocus aria-label={`New gold rate for ${b.name}, rupees per gram`} placeholder="Rs per gram" value={rateInput} onChange={(e) => setRateInput(e.target.value)} style={{ padding: '0.4rem', border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)', width: '100%', marginBottom: '0.45rem' }} />
                      <ActionStack>
                        <ActionButton action="confirm" disabled={busy} onClick={() => {
                          const numErrs = numericFieldErrors(); if (numErrs.length) { setError(numErrs.join(' ')); return; }
                          if (!rateInput.trim() || Number(rateInput) <= 0) { setError('Gold rate must be greater than 0.'); return; }
                          setPendingRate({ id: b.id, name: b.name, rate: rateInput.trim() });
                        }}>
                          
                          {busy ? <><VaultWheel size="sm" /> Saving…</> : 'Save rate'}
                        </ActionButton>
                        <ActionButton action="cancel" onClick={() => setRateFormBranch(null)}>
                          
                          Cancel
                        </ActionButton>
                      </ActionStack>
                    </div>
                  ) : (
                    <ActionStack>
                      <ActionButton action="details" onClick={() => setDetailsId(b.id)}>
                        Details
                      </ActionButton>
                      {branchActions(b)}
                    </ActionStack>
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

      {detailsBranch && (
        <DetailsDialog
          title={detailsBranch.name}
          badge={<ToneBadge tone={detailsBranch.is_active ? 'ok' : 'muted'}>{detailsBranch.is_active ? 'Active' : 'Inactive'}</ToneBadge>}
          onClose={() => setDetailsId(null)}
          actions={branchActions(detailsBranch)}
        >
                <div style={{ display: 'flex', gap: '0.5rem 1.25rem', flexWrap: 'wrap' }}>
                  <span><span className="gv-muted">Branch: </span>{detailsBranch.name}</span>
                  <span><span className="gv-muted">Code: </span>{detailsBranch.code}</span>
                  {detailsBranch.address && <span><span className="gv-muted">Address: </span>{detailsBranch.address}</span>}
                  {detailsBranch.phone && <span><span className="gv-muted">Phone: </span>{detailsBranch.phone}</span>}
                  {detailsBranch.email && <span><span className="gv-muted">Email: </span>{detailsBranch.email}</span>}
                  <span><span className="gv-muted">Status: </span>{detailsBranch.is_active ? 'Active' : 'Inactive'}</span>
                  <span><span className="gv-muted">Opened: </span>{detailsBranch.is_opened ? 'Opened' : 'Not opened yet'}</span>
                  <span><span className="gv-muted">Plan: </span>{detailsBranch.plan_name ?? 'No plan'}{detailsBranch.subscription_status ? ` — ${subStatusLabel(detailsBranch.subscription_status)}` : ''}</span>
                  {detailsBranch.current_period_end && <span><span className="gv-muted">Period ends: </span>{detailsBranch.current_period_end}</span>}
                  {detailsBranch.trial_ends_on && <span><span className="gv-muted">Trial ends: </span>{detailsBranch.trial_ends_on}</span>}
                  <span><span className="gv-muted">Counters: </span>{detailsBranch.counter_count ?? '—'}</span>
                  <span><span className="gv-muted">Staff: </span>{detailsBranch.staff_count ?? '—'}</span>
                  {canViewRate && (
                    <span><span className="gv-muted">Current gold rate: </span>{currentRates[detailsBranch.id] ? `Rs ${fmtRs(currentRates[detailsBranch.id]!.rate)} / g since ${fmtSetAt(currentRates[detailsBranch.id]!.effective_at)}` : 'Not set'}</span>
                  )}
                </div>
        </DetailsDialog>
      )}

      {historyBranch && (
        <DetailsDialog
          wide
          title={`Rate history — ${historyBranch.name}`}
          onClose={() => setHistoryBranch(null)}
        >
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
          {!historyRows && <WaitState size="md" />}
          {historyRows && historyRows.length === 0 && <p className="gv-muted">No rates recorded for this branch.</p>}
          {historyRows && historyRows.length > 0 && (
            <>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0 0.75rem', alignItems: 'center' }}>
              <div style={{ flex: '1 1 16rem', minWidth: 0 }}>
                <RecordPagerBar pager={pager2} noun="rate entries" />
              </div>
              <ListExportButtons
                title={historyBranch ? `Rate History \u2014 ${historyBranch.name}` : 'Rate History'}
                rows={pager2.filteredRows}
                criteria={historyCriteria}
                columns={[
                  { header: 'Effective from', value: (h) => h.effective_at, kind: 'date', width: 16 },
                  { header: 'Rate (Rs / g)', value: (h) => Number(h.rate), kind: 'money', width: 16 },
                  { header: 'Change', value: (h) => (h.change === null || h.change === undefined ? null : Number(h.change)), kind: 'money', width: 14 },
                  { header: 'Set by', value: (h) => (h.source === 'seeded-from-document' ? 'Saved document' : h.set_by_name), width: 20 },
                  { header: 'Source', value: (h) => (h.source === 'seeded-from-document' ? 'Seeded from document' : h.source === 'form' ? 'Gold Cast form' : 'Manual'), width: 22 },
                ]}
              />
            </div>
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
        </DetailsDialog>
      )}
      </>

      {pendingRate && (
        <ConfirmAction
          title="Save gold rate?"
          impact={`${pendingRate.name} gold rate becomes Rs ${fmtRs(pendingRate.rate)} per gram.`}
          confirmLabel="Save rate"
          busyLabel="Saving…"
          busy={busy}
          onConfirm={() => { const id = pendingRate.id; setPendingRate(null); void saveRate(id); }}
          onCancel={() => setPendingRate(null)}
        />
      )}
      {confirmToggle && (
        <ConfirmAction
          title={confirmToggle.is_active ? 'Deactivate branch' : 'Activate branch'}
          impact={`${confirmToggle.name} (${confirmToggle.code}) will be set to ${confirmToggle.is_active ? 'Inactive' : 'Active'}.`}
          confirmLabel={confirmToggle.is_active ? 'Deactivate' : 'Activate'}
          busyLabel="Working…"
          busy={busy}
          onConfirm={async () => { await toggle(confirmToggle); setConfirmToggle(null); }}
          onCancel={() => setConfirmToggle(null)}
        />
      )}
    </div>
  );
}
