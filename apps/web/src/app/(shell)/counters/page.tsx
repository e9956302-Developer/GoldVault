'use client';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';

interface Counter {
  id: string;
  branch_id: string;
  name: string;
  i_may_open: boolean;
  open_session_id: string | null;
  opened_at: string | null;
  opening_gold: string | null;
  opening_cash: string | null;
}
interface Profile { branches: { id: string; name: string; code: string }[] }

// Cash counters (spec section 8): each counter opens a session with counted
// opening gold/cash and closes with counted amounts; a difference at close
// needs a note. A branch can run several counters at once.
export default function CountersPage() {
  const [rows, setRows] = useState<Counter[] | null>(null);
  const [branches, setBranches] = useState<{ id: string; name: string }[]>([]);
  const [newName, setNewName] = useState('');
  const [newBranch, setNewBranch] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState('');
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [delReason, setDelReason] = useState('');
  const [openForm, setOpenForm] = useState<Record<string, { gold: string; cash: string }>>({});
  const [closeForm, setCloseForm] = useState<Record<string, { gold: string; cash: string; note: string }>>({});
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [counters, profile] = await Promise.all([api<Counter[]>('/counters'), api<Profile>('/company/profile')]);
      setRows(counters);
      setBranches(profile.branches);
      setNewBranch((b) => b || profile.branches[0]?.id || '');
    } catch (err: any) { setError(err.message); }
  }, []);

  useEffect(() => { load(); }, [load]);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(''); setNotice('');
    try {
      await api('/counters', { method: 'POST', body: JSON.stringify({ branchId: newBranch, name: newName }) });
      setNewName(''); setNotice('Counter created.'); load();
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  async function open(c: Counter) {
    const f = openForm[c.id] ?? { gold: '0', cash: '0' };
    setBusy(true); setError(''); setNotice('');
    try {
      await api(`/counters/${c.id}/open`, { method: 'POST', body: JSON.stringify({ openingGold: f.gold || '0', openingCash: f.cash || '0' }) });
      setNotice(`Session opened for ${c.name}.`); load();
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  async function close(c: Counter) {
    const f = closeForm[c.open_session_id!] ?? { gold: '', cash: '', note: '' };
    setBusy(true); setError(''); setNotice('');
    try {
      await api(`/counters/sessions/${c.open_session_id}/close`, {
        method: 'POST',
        body: JSON.stringify({ countedGold: f.gold || '0', countedCash: f.cash || '0', differenceNote: f.note || undefined }),
      });
      setNotice(`Session closed for ${c.name}.`); load();
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  async function rename(c: Counter) {
    setBusy(true); setError(''); setNotice('');
    try {
      await api(`/counters/${c.id}`, { method: 'PATCH', body: JSON.stringify({ name: renameText }) });
      setRenamingId(null); setNotice('Counter renamed.'); load();
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  async function doDelete(c: Counter) {
    if (delReason.trim().length < 3) { setError('A delete reason of at least 3 characters is required.'); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      await api(`/counters/${c.id}`, { method: 'DELETE', body: JSON.stringify({ reason: delReason.trim() }) });
      setDeletingId(null); setDelReason(''); setNotice('Counter deleted.'); load();
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  const branchName = (id: string) => branches.find((b) => b.id === id)?.name ?? '';

  return (
    <div>
      <h1 style={{ marginTop: 0 }}>Cash Counters</h1>
      {error && <p className="gv-error">{error}</p>}
      {notice && <p style={{ color: 'var(--gv-accent)' }}>{notice}</p>}

      <div className="gv-card" style={{ padding: '1rem', marginBottom: '1.25rem' }}>
        <h3 style={{ marginTop: 0 }}>Add a counter</h3>
        <form onSubmit={create} style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'end' }}>
          <div className="gv-field" style={{ marginBottom: 0 }}>
            <label>Branch</label>
            <select value={newBranch} onChange={(e) => setNewBranch(e.target.value)} style={{ padding: '0.55rem 0.7rem', border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)' }}>
              {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </div>
          <div className="gv-field" style={{ marginBottom: 0 }}>
            <label>Counter name</label>
            <input required value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="e.g. Counter 1" />
          </div>
          <button className="gv-btn" type="submit" disabled={busy} style={{ width: 'auto' }}>Add counter</button>
        </form>
      </div>

      {!rows && <p className="gv-muted">Loading…</p>}
      {rows && rows.length === 0 && <p className="gv-muted">No counters yet — add the first one above.</p>}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
        {rows?.map((c) => {
          const of = openForm[c.id] ?? { gold: '0', cash: '0' };
          const cf = closeForm[c.open_session_id ?? ''] ?? { gold: '', cash: '', note: '' };
          return (
            <div key={c.id} className="gv-card" style={{ padding: '1rem' }}>
              <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'baseline', flexWrap: 'wrap' }}>
                {renamingId === c.id ? (
                  <>
                    <input autoFocus value={renameText} onChange={(e) => setRenameText(e.target.value)} style={{ padding: '0.4rem', border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)' }} />
                    <button className="gv-btn-secondary" disabled={busy} onClick={() => rename(c)}>Save name</button>
                    <button className="gv-btn-secondary" onClick={() => setRenamingId(null)}>Cancel</button>
                  </>
                ) : (
                  <>
                    <strong>{c.name}</strong>
                    <button className="gv-btn-secondary" onClick={() => { setRenamingId(c.id); setRenameText(c.name); }}>Rename</button>
                    {!c.open_session_id && (deletingId === c.id ? (
                      <>
                        <input autoFocus placeholder="Reason (required)" value={delReason} onChange={(e) => setDelReason(e.target.value)} style={{ padding: '0.4rem', border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)' }} />
                        <button className="gv-btn-secondary" disabled={busy} onClick={() => doDelete(c)}>Confirm delete</button>
                        <button className="gv-btn-secondary" onClick={() => setDeletingId(null)}>Cancel</button>
                      </>
                    ) : (
                      <button className="gv-btn-secondary" onClick={() => { setDeletingId(c.id); setDelReason(''); }}>Delete</button>
                    ))}
                  </>
                )}
                <span className="gv-muted">{branchName(c.branch_id)}</span>
                {c.open_session_id
                  ? <span>Open since {new Date(c.opened_at!).toLocaleString()} — opening: {Number(c.opening_gold).toFixed(3)} g / Rs {Number(c.opening_cash).toLocaleString('en-PK')}</span>
                  : <span className="gv-muted">Closed</span>}
              </div>
              {!c.open_session_id && c.i_may_open && (
                <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.6rem', flexWrap: 'wrap', alignItems: 'center' }}>
                  <input inputMode="decimal" placeholder="Opening gold (g)" value={of.gold} onChange={(e) => setOpenForm((s) => ({ ...s, [c.id]: { ...of, gold: e.target.value } }))} style={{ padding: '0.5rem 0.6rem', border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)' }} />
                  <input inputMode="decimal" placeholder="Opening cash (Rs)" value={of.cash} onChange={(e) => setOpenForm((s) => ({ ...s, [c.id]: { ...of, cash: e.target.value } }))} style={{ padding: '0.5rem 0.6rem', border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)' }} />
                  <button className="gv-btn-secondary" disabled={busy} onClick={() => open(c)}>Open session</button>
                </div>
              )}
              {!c.open_session_id && !c.i_may_open && <p className="gv-muted" style={{ margin: '0.5rem 0 0' }}>You are not assigned to this counter.</p>}
              {c.open_session_id && (
                <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.6rem', flexWrap: 'wrap', alignItems: 'center' }}>
                  <input inputMode="decimal" placeholder="Counted gold (g)" value={cf.gold} onChange={(e) => setCloseForm((s) => ({ ...s, [c.open_session_id!]: { ...cf, gold: e.target.value } }))} style={{ padding: '0.5rem 0.6rem', border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)' }} />
                  <input inputMode="decimal" placeholder="Counted cash (Rs)" value={cf.cash} onChange={(e) => setCloseForm((s) => ({ ...s, [c.open_session_id!]: { ...cf, cash: e.target.value } }))} style={{ padding: '0.5rem 0.6rem', border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)' }} />
                  <input placeholder="Difference note (if any)" value={cf.note} onChange={(e) => setCloseForm((s) => ({ ...s, [c.open_session_id!]: { ...cf, note: e.target.value } }))} style={{ padding: '0.5rem 0.6rem', border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)', flex: '1 1 12rem' }} />
                  <button className="gv-btn-secondary" disabled={busy} onClick={() => close(c)}>Close session</button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
