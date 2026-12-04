'use client';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';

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
  const [search, setSearch] = useState('');
  const [showDeleted, setShowDeleted] = useState(false);
  const [form, setForm] = useState({ ...EMPTY });
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteReason, setDeleteReason] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (q: string, del = false) => {
    try {
      setRows(await api<Party[]>(`/parties?search=${encodeURIComponent(q)}&limit=100${del ? '&deleted=1' : ''}`));
    } catch (err: any) { setError(err.message); }
  }, []);

  useEffect(() => { load('', showDeleted); }, [load, showDeleted]);
  useEffect(() => { const t = setTimeout(() => load(search, showDeleted), 300); return () => clearTimeout(t); }, [search, showDeleted, load]);

  async function restore(id: string) {
    setBusy(true); setError(''); setNotice('');
    try {
      await api(`/parties/${id}/restore`, { method: 'POST', body: '{}' });
      setNotice('Party restored.');
      load(search, showDeleted);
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
        await api('/parties', { method: 'POST', body: JSON.stringify(form) });
        setNotice('Party created.');
      }
      setForm({ ...EMPTY }); setEditingId(null);
      load(search, showDeleted);
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  function edit(p: Party) {
    setEditingId(p.id);
    setForm({
      name: p.name, mobile: p.mobile ?? '', cnic: p.cnic ?? '', address: p.address ?? '',
      is_customer: p.is_customer, is_vendor: p.is_vendor, is_refiner: p.is_refiner, is_bullion_dealer: p.is_bullion_dealer,
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function doDelete(id: string) {
    if (deleteReason.trim().length < 3) { setError('A delete reason of at least 3 characters is required.'); return; }
    setBusy(true); setError('');
    try {
      await api(`/parties/${id}`, { method: 'DELETE', body: JSON.stringify({ reason: deleteReason.trim() }) });
      setDeletingId(null); setDeleteReason(''); setNotice('Party deleted.');
      load(search, showDeleted);
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  const roles = (p: Party) => [p.is_customer && 'Customer', p.is_vendor && 'Vendor', p.is_refiner && 'Refiner', p.is_bullion_dealer && 'Bullion dealer'].filter(Boolean).join(', ') || '—';

  return (
    <div>
      <h1 style={{ marginTop: 0 }}>Parties</h1>
      {error && <p className="gv-error">{error}</p>}
      {notice && <p style={{ color: 'var(--gv-accent)' }}>{notice}</p>}

      <div className="gv-card" style={{ padding: '1rem', marginBottom: '1.25rem' }}>
        <h3 style={{ marginTop: 0 }}>{editingId ? 'Edit party' : 'Add a party'}</h3>
        <form onSubmit={save}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(15rem, 100%), 1fr))', gap: '0 1rem' }}>
            <div className="gv-field"><label>Name</label><input required value={form.name} onChange={(e) => set('name', e.target.value)} /></div>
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
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            <button className="gv-btn" type="submit" disabled={busy} style={{ width: 'auto' }}>{busy ? 'Saving…' : editingId ? 'Save changes' : 'Add party'}</button>
            {editingId && <button type="button" className="gv-btn-secondary" onClick={() => { setEditingId(null); setForm({ ...EMPTY }); }}>Cancel edit</button>}
          </div>
        </form>
      </div>

      <div style={{ display: 'flex', gap: '1rem', alignItems: 'end', flexWrap: 'wrap' }}>
        <div className="gv-field" style={{ flex: '1 1 16rem', maxWidth: '24rem' }}>
          <label>Search by name or mobile</label>
          <input data-hotkey="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Start typing…" />
        </div>
        <label style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', cursor: 'pointer', paddingBottom: '0.6rem' }}>
          <input type="checkbox" checked={showDeleted} onChange={(e) => setShowDeleted(e.target.checked)} /> Show deleted
        </label>
      </div>
      {!rows && <p className="gv-muted">Loading…</p>}
      {rows && rows.length === 0 && <p className="gv-muted">No parties found.</p>}
      {rows && rows.length > 0 && (
        <div className="gv-table-wrap">
        <table className="gv-table">
          <thead><tr><th>Name</th><th>Mobile</th><th>Roles</th><th className="gv-num">Gold (g)</th><th className="gv-num">Cash (Rs)</th><th></th></tr></thead>
          <tbody>
            {rows.map((p) => (
              <tr key={p.id}>
                <td>{p.name}</td><td>{p.mobile ?? '—'}</td><td>{roles(p)}</td>
                <td className="gv-num">{Number(p.gold_balance).toFixed(3)}</td>
                <td className="gv-num">{Number(p.amount_balance).toLocaleString('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  {showDeleted ? (
                    <>
                      <span className="gv-muted">{p.delete_reason ?? ''}</span>{' '}
                      <button className="gv-btn-secondary" disabled={busy} onClick={() => restore(p.id)}>Restore</button>
                    </>
                  ) : (<>
                  <button className="gv-btn-secondary" onClick={() => edit(p)}>Edit</button>{' '}
                  {deletingId === p.id ? (
                    <>
                      <input autoFocus placeholder="Reason (required)" value={deleteReason} onChange={(e) => setDeleteReason(e.target.value)} style={{ padding: '0.4rem', border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)' }} />{' '}
                      <button className="gv-btn-secondary" disabled={busy} onClick={() => doDelete(p.id)}>Confirm delete</button>{' '}
                      <button className="gv-btn-secondary" onClick={() => setDeletingId(null)}>Cancel</button>
                    </>
                  ) : (
                    <button className="gv-btn-secondary" onClick={() => { setDeletingId(p.id); setDeleteReason(''); }}>Delete</button>
                  )}
                  </>)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      )}
    </div>
  );
}
