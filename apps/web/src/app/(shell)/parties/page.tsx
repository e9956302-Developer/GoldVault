'use client';
import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { focusField, formEnterChain, usePageShortcuts } from '@/components/use-page-shortcuts';
import { ShortcutStrip, masterStripKeys } from '@/components/shortcut-strip';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';
import { RecordTabs, type RecordTabKey } from '@/components/record-tabs';
import {
  ACTION_COLORS, ActionButton, ConfirmAction, DeletedBadge, DetailsRow, IconEye, IconPencil, IconRestore, IconTrash,
  InlineDeleteConfirm, ListEmpty, ListLoading, ShowDeletedToggle, useEscapeClose,
} from '@/components/record-actions';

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

const EMPTY = { name: '', mobile: '', cnic: '', address: '', is_customer: true, is_vendor: false, is_refiner: false, is_bullion_dealer: false };

// Parties — the ONE unified Party master (spec 9.4): a party can be customer,
// vendor, refiner and bullion dealer in any combination, with ONE gold and
// ONE cash balance that only documents can move.
export default function PartiesPage() {
  const [rows, setRows] = useState<Party[] | null>(null);
  const [showDeleted, setShowDeleted] = useState(false);
  const [form, setForm] = useState({ ...EMPTY });
  const [opening, setOpening] = useState({ amount: '', gold: '', direction: 'party_owes' as 'party_owes' | 'we_owe' });
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [restoring, setRestoring] = useState<Party | null>(null);
  const [detailsId, setDetailsId] = useState<string | null>(null);
  useEscapeClose(detailsId !== null, () => setDetailsId(null));
  const [deleteReason, setDeleteReason] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<RecordTabKey>('existing');
  const nameRef = useRef<HTMLInputElement | null>(null);

  const load = useCallback(async (del = false) => {
    try {
      setRows(await api<Party[]>(`/parties?limit=500${del ? '&deleted=1' : ''}`));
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
      setNotice('Party restored.');
      load(showDeleted);
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  function set<K extends keyof typeof form>(k: K, v: any) { setForm((f) => ({ ...f, [k]: v })); }

  async function save(e: React.FormEvent) {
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
      setDeletingId(null); setDeleteReason(''); setNotice('Party deleted.');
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

  // Positive balance = the party owes the shop (opening direction
  // party_owes posts positive); negative = the shop owes the party.
  const balanceWord = (v: string) => {
    const n = Number(v);
    if (n > 0) return 'Owes us';
    if (n < 0) return 'We owe';
    return 'Settled';
  };
  const roles = (p: Party) => [p.is_customer && 'Customer', p.is_vendor && 'Vendor', p.is_refiner && 'Refiner', p.is_bullion_dealer && 'Bullion dealer'].filter(Boolean).join(', ') || '—';

  return (
    <div>
      <h1 style={{ marginTop: 0 }}>Parties</h1>
      <ShortcutStrip keys={masterStripKeys()} />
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
                <div className="gv-field"><label>Opening amount (Rs)</label><input inputMode="decimal" value={opening.amount} onChange={(e) => setOpening((o) => ({ ...o, amount: e.target.value }))} /></div>
                <div className="gv-field"><label>Opening gold (g)</label><input inputMode="decimal" value={opening.gold} onChange={(e) => setOpening((o) => ({ ...o, gold: e.target.value }))} /></div>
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
            <button className="gv-btn" type="submit" disabled={busy} style={{ width: 'auto' }}>{busy ? 'Saving…' : editingId ? 'Save changes' : 'Add party'}</button>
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
      {!rows && <ListLoading />}
      {rows && rows.length === 0 && <ListEmpty>{showDeleted ? 'No deleted parties.' : 'No parties found.'}</ListEmpty>}
      {rows && rows.length > 0 && (
        <>
        <RecordPagerBar pager={pager} noun="parties" />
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
                  {Number(p.amount_balance).toLocaleString('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  <div className="gv-muted" style={{ fontSize: '0.82rem' }}>{balanceWord(p.amount_balance)}</div>
                </td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  {deletingId === p.id ? (
                    <InlineDeleteConfirm
                      impact={`Deleting ${p.name} removes the party from pickers and lists. Balances on record: ${Number(p.gold_balance).toFixed(3)} g gold, Rs ${Number(p.amount_balance).toLocaleString('en-PK', { minimumFractionDigits: 2 })} — documents and balances stay and return if the party is restored.`}
                      reason={deleteReason}
                      onReasonChange={setDeleteReason}
                      onConfirm={() => void doDelete(p.id)}
                      onCancel={() => { setDeletingId(null); setDeleteReason(''); }}
                      busy={busy}
                      reasonLabel={`Reason for deleting ${p.name}`}
                    />
                  ) : (
                    <>
                      <ActionButton color={ACTION_COLORS.details} onClick={() => setDetailsId(detailsId === p.id ? null : p.id)}>
                        <IconEye />
                        {detailsId === p.id ? 'Close' : 'Details'}
                      </ActionButton>
                      {!showDeleted && (
                        <>
                          <ActionButton color={ACTION_COLORS.edit} onClick={() => edit(p)}>
                            <IconPencil />
                            Edit
                          </ActionButton>
                          <ActionButton color={ACTION_COLORS.neutral} onClick={() => { window.location.href = `/reports?party=${p.id}`; }}>
                            <IconEye />
                            Ledger
                          </ActionButton>
                          <ActionButton color={ACTION_COLORS.delete} onClick={() => { setDeletingId(p.id); setDeleteReason(''); }}>
                            <IconTrash />
                            Delete
                          </ActionButton>
                        </>
                      )}
                      {showDeleted && (
                        <ActionButton color={ACTION_COLORS.restore} disabled={busy} onClick={() => setRestoring(p)}>
                          <IconRestore />
                          Restore
                        </ActionButton>
                      )}
                    </>
                  )}
                </td>
              </tr>
              {detailsId === p.id && (
                <DetailsRow colSpan={5}>
                  <div style={{ display: 'flex', gap: '0.5rem 1.25rem', flexWrap: 'wrap' }}>
                    <span><span className="gv-muted">Party: </span>{p.name}</span>
                    <span><span className="gv-muted">Mobile: </span>{p.mobile ?? '—'}</span>
                    <span><span className="gv-muted">CNIC: </span>{p.cnic ?? '—'}</span>
                    <span><span className="gv-muted">Address: </span>{p.address ?? '—'}</span>
                    <span><span className="gv-muted">Roles: </span>{roles(p)}</span>
                    <span><span className="gv-muted">Gold balance: </span>{Number(p.gold_balance).toFixed(3)} g ({balanceWord(p.gold_balance).toLowerCase()})</span>
                    <span><span className="gv-muted">Amount balance: </span>Rs {Number(p.amount_balance).toLocaleString('en-PK', { minimumFractionDigits: 2 })} ({balanceWord(p.amount_balance).toLowerCase()})</span>
                    {showDeleted && p.delete_reason && <span><span className="gv-muted">Delete reason: </span>{p.delete_reason}</span>}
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
      </>
      )}

      {restoring && (
        <ConfirmAction
          title="Restore this party?"
          impact={`${restoring.name} returns to pickers and lists with balances on record: ${Number(restoring.gold_balance).toFixed(3)} g gold, Rs ${Number(restoring.amount_balance).toLocaleString('en-PK', { minimumFractionDigits: 2 })}.`}
          confirmLabel="Restore"
          busyLabel="Restoring…"
          confirmColor={ACTION_COLORS.restore}
          busy={busy}
          onConfirm={() => { const id = restoring.id; setRestoring(null); void restore(id); }}
          onCancel={() => setRestoring(null)}
        />
      )}
    </div>
  );
}
