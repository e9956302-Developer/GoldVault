'use client';
import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { focusField, formEnterChain, usePageShortcuts } from '@/components/use-page-shortcuts';
import { EmployeeGuide, useExistingShortcuts } from '@/components/employee-shortcuts';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';
import { ListExportButtons } from '@/components/list-export-buttons';
import { RecordTabs, type RecordTabKey } from '@/components/record-tabs';
import { SummaryStrip } from '@/components/summary-strip';
import {
  ActionButton, ConfirmAction, DeletedBadge, DetailsDialog,
  InlineDeleteConfirm, ListEmpty, ListLoading, ShowDeletedToggle,
} from '@/components/record-actions';
import { NumericInput } from '@/components/numeric-input';
import { numericFieldErrors } from '@/lib/numeric';
import { VaultWheel } from '@/components/vault-wheel';

interface Party {
  id: string;
  name: string;
  mobile: string | null;
  cnic: string | null;
  address: string | null;
  is_customer: boolean;
  is_vendor: boolean;
  is_refiner: boolean;
  is_bullion_dealer: boolean;
  gold_balance: string;
  amount_balance: string;
  deleted_at?: string | null;
  delete_reason?: string | null;
}

interface PartySummary { total: number; customers: number; vendors: number; receivable_gold: string | number; receivable_amount: string | number; payable_gold: string | number; payable_amount: string | number }

const EMPTY = { name: '', mobile: '', cnic: '', address: '', is_customer: true, is_vendor: false, is_refiner: false, is_bullion_dealer: false };

// Parties — the ONE unified Party master (spec 9.4): a party can be customer,
// vendor, refiner and bullion dealer in any combination, with ONE gold and
// ONE cash balance that only documents can move.
export default function PartiesPage() {
  const [rows, setRows] = useState<Party[] | null>(null);
  // Last live (non-deleted) list loaded, kept so the summary strip
  // still shows live totals while the deleted list is on screen
  // (the deleted view replaces `rows` with deleted parties only).
  const [liveRows, setLiveRows] = useState<Party[] | null>(null);
  // Server-side true totals (whole live set, beyond the 500-row list
  // cap); null until loaded / on failure, when the strip falls back
  // to figures computed from the loaded rows.
  const [partySummary, setPartySummary] = useState<PartySummary | null>(null);
  const [showDeleted, setShowDeleted] = useState(false);
  const [form, setForm] = useState({ ...EMPTY });
  const [opening, setOpening] = useState({ amount: '', gold: '', direction: 'party_owes' as 'party_owes' | 'we_owe' });
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [restoring, setRestoring] = useState<Party | null>(null);
  const [detailsId, setDetailsId] = useState<string | null>(null);
  const [deleteReason, setDeleteReason] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<RecordTabKey>('existing');
  const nameRef = useRef<HTMLInputElement | null>(null);

  const load = useCallback(async (del = false) => {
    try {
      const data = await api<Party[]>(`/parties?limit=10000${del ? '&deleted=1' : ''}`);
      setRows(data);
      if (!del) setLiveRows(data);
      // True totals for the summary strip; failure leaves the
      // loaded-row figures as fallback, never blocks the list.
      try { setPartySummary(await api<PartySummary>('/parties/summary')); }
      catch { setPartySummary(null); }
    } catch (err: any) { setError(err.message); }
  }, []);

  useEffect(() => { load(showDeleted); }, [load, showDeleted]);

  const pager = useRecordPager(rows ?? [], (p) => [
    p.name, p.mobile ?? '', p.cnic ?? '', p.address ?? '',
    p.is_customer ? 'Customer' : '', p.is_vendor ? 'Vendor' : '',
    p.is_refiner ? 'Refiner' : '', p.is_bullion_dealer ? 'Bullion dealer' : '',
    p.gold_balance, p.amount_balance,
  ].join(' '));

  async function restore(id: string) {
    setBusy(true); setError(''); setNotice('');
    try {
      await api(`/parties/${id}/restore`, { method: 'POST', body: '{}' });
      // Keep the retained live list (summary strip) in step: the
      // reload below only refetches the deleted list.
      const restored = (rows ?? []).find((p) => p.id === id);
      if (restored) {
        setLiveRows((prev) => (prev && !prev.some((p) => p.id === id) ? [...prev, restored] : prev));
      }
      setDetailsId(null);
      setNotice('Party restored.');
      load(showDeleted);
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  function set<K extends keyof typeof form>(k: K, v: any) { setForm((f) => ({ ...f, [k]: v })); }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    { const numErrs = numericFieldErrors(); if (numErrs.length) { setError(numErrs.join(' ')); return; } }
    e.preventDefault();
    if (!form.name.trim()) { setError('Name is required.'); return; }
    const mobileDigits = form.mobile.replace(/[\s+\-]/g, '');
    if (form.mobile.trim() && !/^\d{10,15}$/.test(mobileDigits)) { setError('Mobile must be 10–15 digits.'); return; }
    const cnic = form.cnic.trim();
    if (cnic && !/^(\d{13}|\d{5}-\d{7}-\d)$/.test(cnic)) { setError('CNIC must be 13 digits or in the format #####-#######-#.'); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      if (editingId) {
        await api(`/parties/${editingId}`, { method: 'PATCH', body: JSON.stringify(form) });
        setNotice('Party updated.');
      } else {
        const hasOpening = opening.amount.trim() !== '' || opening.gold.trim() !== '';
        const created = await api<{ id: string; openingDoc: { companyDocNo: string } | null }>('/parties', {
          method: 'POST',
          body: JSON.stringify({
            ...form,
            opening: hasOpening
              ? { amount: opening.amount.trim() || '0', gold: opening.gold.trim() || '0', direction: opening.direction }
              : undefined,
          }),
        });
        setNotice(created.openingDoc ? `Party created. Opening balance posted as ${created.openingDoc.companyDocNo}.` : 'Party created.');
      }
      const wasEditing = Boolean(editingId);
      setForm({ ...EMPTY }); setOpening({ amount: '', gold: '', direction: 'party_owes' }); setEditingId(null);
      load(showDeleted);
      if (wasEditing) setTab('existing');
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  function edit(p: Party) {
    setDetailsId(null);
    setEditingId(p.id);
    setForm({
      name: p.name, mobile: p.mobile ?? '', cnic: p.cnic ?? '', address: p.address ?? '',
      is_customer: p.is_customer, is_vendor: p.is_vendor, is_refiner: p.is_refiner, is_bullion_dealer: p.is_bullion_dealer,
    });
    setTab('create');
  }

  async function doDelete(id: string) {
    if (deleteReason.trim().length < 3) { setError('A delete reason of at least 3 characters is required.'); return; }
    setBusy(true); setError('');
    try {
      await api(`/parties/${id}`, { method: 'DELETE', body: JSON.stringify({ reason: deleteReason.trim() }) });
      setDeletingId(null); setDeleteReason(''); setDetailsId(null); setNotice('Party deleted.');
      load(showDeleted);
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  function cancelEdit() { setEditingId(null); setForm({ ...EMPTY }); setTab('existing'); }

  // REQ-139 shortcuts, tab-aware: F2 saves the party form only while the
  // Create tab is showing (and not while the inline delete-reason prompt
  // is open), so it never submits a hidden form; F8 goes to the form's
  // first field on the Create tab and to Search on the Existing tab; Esc
  // cancels the delete prompt / the edit, else clears the search on the
  // Existing tab.
  usePageShortcuts({
    onSave: tab !== 'create' || deletingId ? undefined : () => { void save({ preventDefault: () => {} } as React.FormEvent); },
    saveEnabled: !busy,
    onF8: () => {
      if (tab === 'create') { focusField(nameRef); return; }
      const el = document.querySelector<HTMLInputElement>('[data-hotkey="search"]');
      el?.focus(); el?.select();
    },
    onEsc: deletingId
      ? () => { setDeletingId(null); setDeleteReason(''); }
      : editingId
        ? cancelEdit
        : tab === 'existing'
          ? () => pager.setQuery('')
          : undefined,
  });

  // Existing-tab keys (owner scheme): F2 New / F8 Search / Esc Clear
  // search. Gated off while a delete prompt / details / restore confirm
  // is open, so F2-new never abandons that entry and Esc keeps
  // cancelling the prompt first.
  useExistingShortcuts({
    active: tab === 'existing' && !deletingId && !detailsId && !restoring,
    onNew: () => setTab('create'),
  });

  // Positive balance = the party owes the shop (opening direction
  // party_owes posts positive); negative = the shop owes the party.
  const balanceWord = (v: string) => {
    const n = Number(v);
    if (n > 0) return 'Owes us';
    if (n < 0) return 'We owe';
    return 'Settled';
  };
  const roles = (p: Party) => [p.is_customer && 'Customer', p.is_vendor && 'Vendor', p.is_refiner && 'Refiner', p.is_bullion_dealer && 'Bullion dealer'].filter(Boolean).join(', ') || '—';

  // The record's action set (Details excluded), rendered identically
  // in the table row and in the Details pop-up footer.
  function partyActions(p: Party) {
    return (
      <>
        {!showDeleted && (
          <>
            <ActionButton action="edit" onClick={() => edit(p)}>
              
              Edit
            </ActionButton>
            <ActionButton action="ledger" onClick={() => { window.location.href = `/reports?party=${p.id}`; }}>
              
              Ledger
            </ActionButton>
            <ActionButton action="delete" pageKey="party_accounts" onClick={() => { setDeletingId(p.id); setDeleteReason(''); }}>
              
              Delete
            </ActionButton>
          </>
        )}
        {showDeleted && (
          <ActionButton action="restore" disabled={busy} onClick={() => setRestoring(p)}>
            
            Restore
          </ActionButton>
        )}
      </>
    );
  }

  const detailsParty = detailsId ? (rows ?? []).find((p) => p.id === detailsId) ?? null : null;

  // Summary strip (Existing tab): server true totals when available
  // (whole live set beyond the list cap), else whole live record set as loaded
  // (not the search/page slice); deleted parties are excluded, and
  // while Show-deleted is on a Deleted card is added. Receivable =
  // positive balances (party owes the shop), payable = negative
  // balances shown absolute; gold and amount are summed per
  // component, so a party owing gold but owed cash counts in both.
  const summaryRows = showDeleted ? liveRows : rows;
  const bal = (v: string) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
  const sumPos = (pick: (p: Party) => string) =>
    (summaryRows ?? []).reduce((s, p) => s + Math.max(0, bal(pick(p))), 0);
  const sumNegAbs = (pick: (p: Party) => string) =>
    (summaryRows ?? []).reduce((s, p) => s + Math.abs(Math.min(0, bal(pick(p)))), 0);
  const goldRs = (gold: number, amount: number) =>
    `${gold.toFixed(3)} g · Rs ${amount.toLocaleString('en-PK', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;
  // Role cards filter through the universal search, whose text
  // already carries 'Customer' / 'Vendor' per party; clicking one
  // from the deleted view returns to the live list first. The total
  // card clears back to all live parties.
  const filterRole = (word: string) => { setShowDeleted(false); pager.setQuery(word); };
  const summaryItems = [
    {
      label: 'Total parties',
      value: partySummary?.total ?? summaryRows?.length ?? 0,
      onClick: () => { setShowDeleted(false); pager.setQuery(''); },
      active: !showDeleted && pager.query === '',
    },
    {
      label: 'Customers',
      value: partySummary?.customers ?? (summaryRows ?? []).filter((p) => p.is_customer).length,
      tone: 'approve',
      onClick: () => filterRole('Customer'),
      active: !showDeleted && pager.query === 'Customer',
    },
    {
      label: 'Vendors',
      value: partySummary?.vendors ?? (summaryRows ?? []).filter((p) => p.is_vendor).length,
      tone: 'dispatch',
      onClick: () => filterRole('Vendor'),
      active: !showDeleted && pager.query === 'Vendor',
    },
    {
      label: 'Receivable',
      value: partySummary ? goldRs(bal(String(partySummary.receivable_gold)), bal(String(partySummary.receivable_amount))) : goldRs(sumPos((p) => p.gold_balance), sumPos((p) => p.amount_balance)),
      tone: 'receive',
    },
    {
      label: 'Payable',
      value: partySummary ? goldRs(bal(String(partySummary.payable_gold)), bal(String(partySummary.payable_amount))) : goldRs(sumNegAbs((p) => p.gold_balance), sumNegAbs((p) => p.amount_balance)),
      tone: 'pay',
    },
    ...(showDeleted && rows && rows.length > 0
      ? [{ label: 'Deleted', value: rows.length, tone: 'delete' }]
      : []),
  ];

  return (
    <div>
      <EmployeeGuide mode={tab === 'create' ? 'create' : 'existing'} />
      {error && <p className="gv-error">{error}</p>}
      {notice && <p style={{ color: 'var(--gv-accent)' }}>{notice}</p>}

      <RecordTabs
        createLabel={editingId ? 'Edit Party' : 'Create New Party'}
        existingLabel={`Existing Parties${rows ? ` (${rows.length})` : ''}`}
        active={tab}
        onChange={setTab}
      />

      {tab === 'create' && (
      <div className="gv-card" style={{ padding: '1rem', marginBottom: '1.25rem' }}>
        <form onSubmit={save} onKeyDown={formEnterChain} data-enter-chain>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(15rem, 100%), 1fr))', gap: '0 1rem' }}>
            <div className="gv-field"><label>Name</label><input ref={nameRef} required value={form.name} onChange={(e) => set('name', e.target.value)} /></div>
            <div className="gv-field"><label>Mobile</label><input value={form.mobile} onChange={(e) => set('mobile', e.target.value)} /></div>
            <div className="gv-field"><label>CNIC</label><input value={form.cnic} onChange={(e) => set('cnic', e.target.value)} /></div>
            <div className="gv-field"><label>Address</label><input value={form.address} onChange={(e) => set('address', e.target.value)} /></div>
          </div>
          <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap', marginBottom: '0.75rem' }}>
            {([['is_customer', 'Customer'], ['is_vendor', 'Vendor / Supplier'], ['is_refiner', 'Refiner'], ['is_bullion_dealer', 'Bullion dealer']] as const).map(([k, label]) => (
              <label key={k} style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', cursor: 'pointer' }}>
                <input type="checkbox" checked={(form as any)[k]} onChange={(e) => set(k, e.target.checked)} /> {label}
              </label>
            ))}
          </div>
          {!editingId && (
            <>
              <h4 style={{ margin: '0.25rem 0 0.5rem' }}>Opening balance</h4>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(15rem, 100%), 1fr))', gap: '0 1rem' }}>
                <div className="gv-field"><label>Opening amount (Rs)</label><NumericInput kind="signedAmount" label="Opening amount (Rs)" value={opening.amount} onChange={(e) => setOpening((o) => ({ ...o, amount: e.target.value }))} /></div>
                <div className="gv-field"><label>Opening gold (g)</label><NumericInput kind="signedGold" label="Opening gold (g)" value={opening.gold} onChange={(e) => setOpening((o) => ({ ...o, gold: e.target.value }))} /></div>
              </div>
              <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap', marginBottom: '0.75rem' }}>
                <label style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', cursor: 'pointer' }}>
                  <input type="radio" name="opening-direction" checked={opening.direction === 'party_owes'} onChange={() => setOpening((o) => ({ ...o, direction: 'party_owes' }))} /> Party owes us
                </label>
                <label style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', cursor: 'pointer' }}>
                  <input type="radio" name="opening-direction" checked={opening.direction === 'we_owe'} onChange={() => setOpening((o) => ({ ...o, direction: 'we_owe' }))} /> We owe the party
                </label>
              </div>
            </>
          )}
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            <button className="gv-btn" type="submit" disabled={busy} style={{ width: 'auto' }}>{busy ? <><VaultWheel size="sm" /> Saving…</> : editingId ? 'Save changes' : 'Add party'}</button>
            {editingId && <button type="button" className="gv-btn-secondary" onClick={cancelEdit}>Cancel edit</button>}
          </div>
        </form>
      </div>
      )}

      {tab === 'existing' && (
      <>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: '0.75rem', flexWrap: 'wrap' }}>
        <h3>{showDeleted ? 'Deleted parties' : 'Existing parties'}</h3>
        <span style={{ flex: 1 }} />
        <ShowDeletedToggle
          showDeleted={showDeleted}
          noun="parties"
          onToggle={() => {
            setShowDeleted((value) => !value);
            setDeletingId(null);
            setDeleteReason('');
            setDetailsId(null);
          }}
        />
      </div>
      {!(error && !summaryRows) && (
        <SummaryStrip items={summaryItems} loading={!summaryRows && !partySummary} />
      )}
      {!rows && <ListLoading />}
      {rows && rows.length === 0 && <ListEmpty>{showDeleted ? 'No deleted parties.' : 'No parties found.'}</ListEmpty>}
      {rows && rows.length > 0 && (
        <>
<div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
        <div style={{ flex: '1 1 20rem', minWidth: 0 }}>
        <RecordPagerBar pager={pager} noun="parties" />
        </div>
        <ListExportButtons
          title={showDeleted ? 'Deleted parties' : 'Existing parties'}
          pageKey="party_accounts"
          rows={pager.filteredRows}
          criteria={[pager.query.trim() ? `Search: "${pager.query.trim()}"` : '', showDeleted ? 'Deleted records' : ''].filter(Boolean).join(' · ') || undefined}
          columns={[
            { header: 'Party', value: (p) => p.name, width: 28 },
            { header: 'Mobile', value: (p) => p.mobile, width: 18 },
            { header: 'CNIC', value: (p) => p.cnic, width: 20 },
            { header: 'Roles', value: (p) => (showDeleted ? 'Deleted' : roles(p)), width: 30 },
            { header: 'Gold balance (g)', value: (p) => Number(p.gold_balance), kind: 'gold', total: true },
            { header: 'Amount balance (Rs)', value: (p) => Number(p.amount_balance), kind: 'money', total: true },
          ]}
        />
        </div>
        <div className="gv-table-wrap">
        <table className="gv-table" style={{ width: '100%' }}>
          <thead><tr><th>Party</th><th>Roles</th><th className="gv-num">Gold balance (g)</th><th className="gv-num">Amount balance (Rs)</th><th>Action</th></tr></thead>
          <tbody>
            {pager.pageRows.map((p) => (
              <Fragment key={p.id}>
              <tr>
                <td>
                  <strong>{p.name}</strong>
                  <div className="gv-muted">{[p.mobile, p.cnic].filter(Boolean).join(' · ') || '—'}</div>
                </td>
                <td>{showDeleted ? <DeletedBadge /> : roles(p)}</td>
                <td className="gv-num">
                  {Number(p.gold_balance).toFixed(3)}
                  <div className="gv-muted" style={{ fontSize: '0.82rem' }}>{balanceWord(p.gold_balance)}</div>
                </td>
                <td className="gv-num">
                  {Number(p.amount_balance).toLocaleString('en-PK', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}
                  <div className="gv-muted" style={{ fontSize: '0.82rem' }}>{balanceWord(p.amount_balance)}</div>
                </td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  {deletingId === p.id ? (
                    <InlineDeleteConfirm
                      impact={`Deleting ${p.name} removes the party from pickers and lists. Balances on record: ${Number(p.gold_balance).toFixed(3)} g gold, Rs ${Number(p.amount_balance).toLocaleString('en-PK', { minimumFractionDigits: 0, maximumFractionDigits: 0 })} — documents and balances stay and return if the party is restored.`}
                      reason={deleteReason}
                      onReasonChange={setDeleteReason}
                      onConfirm={() => void doDelete(p.id)}
                      onCancel={() => { setDeletingId(null); setDeleteReason(''); }}
                      busy={busy}
                      reasonLabel={`Reason for deleting ${p.name}`}
                    />
                  ) : (
                    <>
                      <ActionButton action="details" onClick={() => setDetailsId(p.id)}>
                        
                        Details
                      </ActionButton>
                      {partyActions(p)}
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

      {detailsParty && (
        <DetailsDialog
          title={detailsParty.name}
          badge={showDeleted ? <DeletedBadge /> : undefined}
          onClose={() => setDetailsId(null)}
          actions={partyActions(detailsParty)}
        >
          <div style={{ display: 'flex', gap: '0.5rem 1.25rem', flexWrap: 'wrap' }}>
            <span><span className="gv-muted">Party: </span>{detailsParty.name}</span>
            <span><span className="gv-muted">Mobile: </span>{detailsParty.mobile ?? '—'}</span>
            <span><span className="gv-muted">CNIC: </span>{detailsParty.cnic ?? '—'}</span>
            <span><span className="gv-muted">Address: </span>{detailsParty.address ?? '—'}</span>
            <span><span className="gv-muted">Roles: </span>{roles(detailsParty)}</span>
            <span><span className="gv-muted">Gold balance: </span>{Number(detailsParty.gold_balance).toFixed(3)} g ({balanceWord(detailsParty.gold_balance).toLowerCase()})</span>
            <span><span className="gv-muted">Amount balance: </span>Rs {Number(detailsParty.amount_balance).toLocaleString('en-PK', { minimumFractionDigits: 0, maximumFractionDigits: 0 })} ({balanceWord(detailsParty.amount_balance).toLowerCase()})</span>
            {showDeleted && detailsParty.delete_reason && <span><span className="gv-muted">Delete reason: </span>{detailsParty.delete_reason}</span>}
          </div>
        </DetailsDialog>
      )}

      {restoring && (
        <ConfirmAction
          title="Restore this party?"
          impact={`${restoring.name} returns to pickers and lists with balances on record: ${Number(restoring.gold_balance).toFixed(3)} g gold, Rs ${Number(restoring.amount_balance).toLocaleString('en-PK', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}.`}
          confirmLabel="Restore"
          busyLabel="Restoring…"
          busy={busy}
          onConfirm={() => { const id = restoring.id; setRestoring(null); void restore(id); }}
          onCancel={() => setRestoring(null)}
        />
      )}
    </div>
  );
}
