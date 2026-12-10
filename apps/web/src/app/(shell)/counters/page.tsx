'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { focusField, formEnterChain, usePageShortcuts } from '@/components/use-page-shortcuts';
import { ShortcutStrip, masterStripKeys } from '@/components/shortcut-strip';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';
import { RecordTabs, type RecordTabKey } from '@/components/record-tabs';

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
interface Session {
  id: string;
  counter_id: string;
  counter_name: string;
  branch_id: string;
  opened_by_name: string | null;
  opened_at: string;
  opening_gold: string;
  opening_cash: string;
  closed_by_name: string | null;
  closed_at: string | null;
  counted_gold: string | null;
  counted_cash: string | null;
  difference_note: string | null;
  verified_by_name: string | null;
  verified_at: string | null;
  verify_note: string | null;
  state: 'open' | 'pending_verification' | 'verified';
}

// Cash counters (spec section 8): each counter opens a session with counted
// opening gold/cash and closes with counted amounts; a difference at close
// needs a note. A closed session sits pending verification until a manager
// verifies it or rejects the close (re-opening the session). A branch can
// run several counters at once.
export default function CountersPage() {
  const [rows, setRows] = useState<Counter[] | null>(null);
  const [sessions, setSessions] = useState<Session[] | null>(null);
  const [verifyForm, setVerifyForm] = useState<Record<string, { note: string; reason: string }>>({});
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
  const [tab, setTab] = useState<RecordTabKey>('existing');
  const [busy, setBusy] = useState(false);
  const nameRef = useRef<HTMLInputElement | null>(null);

  const load = useCallback(async () => {
    try {
      const [counters, profile, sessionRows] = await Promise.all([
        api<Counter[]>('/counters'),
        api<Profile>('/company/profile'),
        api<Session[]>('/counters/sessions'),
      ]);
      setRows(counters);
      setSessions(sessionRows);
      setBranches(profile.branches);
      setNewBranch((b) => b || profile.branches[0]?.id || '');
    } catch (err: any) { setError(err.message); }
  }, []);

  useEffect(() => { load(); }, [load]);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    if (newName.trim() === '') { setError('Enter the counter name.'); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      await api('/counters', { method: 'POST', body: JSON.stringify({ branchId: newBranch, name: newName }) });
      setNewName(''); setNotice('Counter created.'); load();
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  async function open(c: Counter) {
    const f = openForm[c.id] ?? { gold: '0', cash: '0' };
    const g = f.gold.trim() === '' ? 0 : Number(f.gold);
    const ca = f.cash.trim() === '' ? 0 : Number(f.cash);
    if (Number.isNaN(g)) { setError('The opening gold value is not a number.'); return; }
    if (Number.isNaN(ca)) { setError('The opening cash value is not a number.'); return; }
    if (g < 0) { setError('Opening gold cannot be negative.'); return; }
    if (ca < 0) { setError('Opening cash cannot be negative.'); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      await api(`/counters/${c.id}/open`, { method: 'POST', body: JSON.stringify({ openingGold: f.gold || '0', openingCash: f.cash || '0' }) });
      setNotice(`Session opened for ${c.name}.`); load();
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  async function close(c: Counter) {
    const f = closeForm[c.open_session_id!] ?? { gold: '', cash: '', note: '' };
    const g = f.gold.trim() === '' ? 0 : Number(f.gold);
    const ca = f.cash.trim() === '' ? 0 : Number(f.cash);
    if (Number.isNaN(g)) { setError('The counted gold value is not a number.'); return; }
    if (Number.isNaN(ca)) { setError('The counted cash value is not a number.'); return; }
    if (g < 0) { setError('Counted gold cannot be negative.'); return; }
    if (ca < 0) { setError('Counted cash cannot be negative.'); return; }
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
    if (renameText.trim() === '') { setError('Enter the counter name.'); return; }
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

  async function verify(s: Session) {
    const f = verifyForm[s.id] ?? { note: '', reason: '' };
    setBusy(true); setError(''); setNotice('');
    try {
      await api(`/counters/sessions/${s.id}/verify`, {
        method: 'POST',
        body: JSON.stringify({ note: f.note.trim() || undefined }),
      });
      setNotice(`Session verified for ${s.counter_name}.`); load();
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  async function rejectVerification(s: Session) {
    const f = verifyForm[s.id] ?? { note: '', reason: '' };
    if (f.reason.trim().length < 3) { setError('A reject reason of at least 3 characters is required.'); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      await api(`/counters/sessions/${s.id}/reject-verification`, {
        method: 'POST',
        body: JSON.stringify({ reason: f.reason.trim() }),
      });
      setNotice(`Verification rejected — session re-opened for ${s.counter_name}.`); load();
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  // REQ-139 shortcuts: this page has no search box, so F8 focuses the
  // Add-counter form's name field (its first working field). F2 saves ONLY
  // that create form — the per-counter open/close-session and verify
  // panels are deliberately NOT bound (several can be open at once, and
  // session close must never sit on a save key). Esc cancels an open
  // rename / delete-reason prompt. With the two-tab layout, F2/F8 act only
  // while the Create tab shows the form, and Esc only while the Existing
  // tab shows the rename / delete prompts.
  usePageShortcuts({
    onSave: tab === 'create' && !renamingId && !deletingId ? () => { void create({ preventDefault: () => {} } as React.FormEvent); } : undefined,
    saveEnabled: !busy,
    onF8: tab === 'create' ? () => focusField(nameRef) : undefined,
    onEsc: tab !== 'existing'
      ? undefined
      : renamingId
        ? () => setRenamingId(null)
        : deletingId
          ? () => { setDeletingId(null); setDelReason(''); }
          : undefined,
  });

  const branchName = (id: string) => branches.find((b) => b.id === id)?.name ?? '';

  const pager = useRecordPager(rows ?? [], (c) => [
    c.name, branchName(c.branch_id), c.open_session_id ? 'Open' : 'Closed',
  ].join(' '));
  const pager2 = useRecordPager(sessions ?? [], (s) => [
    s.counter_name, branchName(s.branch_id), s.opened_by_name ?? '', s.closed_by_name ?? '',
    s.verified_by_name ?? '', s.state,
  ].join(' '));
  const stateBadge = (s: Session) => {
    if (s.state === 'open') return <span className="gv-badge gv-badge-gold">Open</span>;
    if (s.state === 'pending_verification') return <span className="gv-badge gv-badge-warn">Pending verification</span>;
    return <span className="gv-badge gv-badge-ok">Verified</span>;
  };

  return (
    <div>
      <h1 style={{ marginTop: 0 }}>Cash Counters</h1>
      <ShortcutStrip keys={masterStripKeys()} />
      {error && <p className="gv-error">{error}</p>}
      {notice && <p style={{ color: 'var(--gv-accent)' }}>{notice}</p>}

      <RecordTabs
        createLabel="Create New Counter"
        existingLabel={`Existing Counters${rows ? ` (${rows.length})` : ''}`}
        active={tab}
        onChange={setTab}
      />

      {tab === 'create' && (
      <div className="gv-card" style={{ padding: '1rem', marginBottom: '1.25rem' }}>
        <form onSubmit={create} onKeyDown={formEnterChain} data-enter-chain style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'end' }}>
          <div className="gv-field" style={{ marginBottom: 0 }}>
            <label>Branch</label>
            <select value={newBranch} onChange={(e) => setNewBranch(e.target.value)} style={{ padding: '0.55rem 0.7rem', border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)' }}>
              {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </div>
          <div className="gv-field" style={{ marginBottom: 0 }}>
            <label>Counter name</label>
            <input ref={nameRef} required value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="e.g. Counter 1" />
          </div>
          <button className="gv-btn" type="submit" disabled={busy} style={{ width: 'auto' }}>Add counter</button>
        </form>
      </div>
      )}

      {tab === 'existing' && (
      <>
      {!rows && <p className="gv-muted">Loading…</p>}
      {rows && rows.length === 0 && <p className="gv-muted">No counters yet.</p>}
      {rows && rows.length > 0 && <RecordPagerBar pager={pager} noun="counters" />}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
        {pager.pageRows.map((c) => {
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

      <h2 style={{ margin: '1.5rem 0 0.75rem' }}>Sessions</h2>
      {!sessions && <p className="gv-muted">Loading…</p>}
      {sessions && sessions.length === 0 && <p className="gv-muted">No sessions yet.</p>}
      {sessions && sessions.length > 0 && <RecordPagerBar pager={pager2} noun="sessions" />}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
        {pager2.pageRows.map((s) => {
          const vf = verifyForm[s.id] ?? { note: '', reason: '' };
          return (
            <div key={s.id} className="gv-card" style={{ padding: '1rem' }}>
              <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'baseline', flexWrap: 'wrap' }}>
                <strong>{s.counter_name}</strong>
                {stateBadge(s)}
                <span className="gv-muted">{branchName(s.branch_id)}</span>
                <span>
                  Opened {new Date(s.opened_at).toLocaleString()}
                  {s.opened_by_name ? ` by ${s.opened_by_name}` : ''} — opening: {Number(s.opening_gold).toFixed(3)} g / Rs {Number(s.opening_cash).toLocaleString('en-PK')}
                </span>
              </div>
              {s.closed_at && (
                <p style={{ margin: '0.5rem 0 0' }}>
                  Closed {new Date(s.closed_at).toLocaleString()}
                  {s.closed_by_name ? ` by ${s.closed_by_name}` : ''} — counted: {Number(s.counted_gold).toFixed(3)} g / Rs {Number(s.counted_cash).toLocaleString('en-PK')}
                  {s.difference_note ? ` — ${s.difference_note}` : ''}
                </p>
              )}
              {s.state === 'verified' && (
                <p style={{ margin: '0.5rem 0 0' }}>
                  Verified {new Date(s.verified_at!).toLocaleString()}
                  {s.verified_by_name ? ` by ${s.verified_by_name}` : ''}
                  {s.verify_note ? ` — ${s.verify_note}` : ''}
                </p>
              )}
              {s.state === 'pending_verification' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', marginTop: '0.6rem' }}>
                  <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
                    <input placeholder="Verify note (optional)" value={vf.note} onChange={(e) => setVerifyForm((st) => ({ ...st, [s.id]: { ...vf, note: e.target.value } }))} style={{ padding: '0.5rem 0.6rem', border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)', flex: '1 1 12rem' }} />
                    <button className="gv-btn-secondary" disabled={busy} onClick={() => verify(s)}>Verify</button>
                  </div>
                  <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
                    <input placeholder="Reject reason (required)" value={vf.reason} onChange={(e) => setVerifyForm((st) => ({ ...st, [s.id]: { ...vf, reason: e.target.value } }))} style={{ padding: '0.5rem 0.6rem', border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)', flex: '1 1 12rem' }} />
                    <button className="gv-btn-secondary" disabled={busy} onClick={() => rejectVerification(s)}>Reject — re-open session</button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
      </>
      )}
    </div>
  );
}
