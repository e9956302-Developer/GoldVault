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
  ToneBadge, useEscapeClose,
} from '@/components/record-actions';

interface Counter {
  id: string;
  branch_id: string;
  name: string;
  i_may_open: boolean;
  open_session_id: string | null;
  opened_at: string | null;
  opening_gold: string | null;
  opening_cash: string | null;
  opened_by_name?: string | null;
  gold_in_hand?: string | null;
  cash_in_hand?: string | null;
  delete_reason?: string | null;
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
  const [showDeleted, setShowDeleted] = useState(false);
  const [detailsId, setDetailsId] = useState<string | null>(null);
  const [panelId, setPanelId] = useState<string | null>(null);
  const [restoring, setRestoring] = useState<Counter | null>(null);
  // Rule 14: the final confirmatory step of the close-session and
  // verify/reject panels opens in the pop-up window; the counted
  // amounts / notes are still entered inline first.
  const [pendingConfirm, setPendingConfirm] = useState<{
    title: string; impact: React.ReactNode; confirmLabel: string; busyLabel: string;
    confirmColor: string; run: () => void;
  } | null>(null);
  useEscapeClose(detailsId !== null, () => setDetailsId(null));
  useEscapeClose(panelId !== null, () => setPanelId(null));
  const [busy, setBusy] = useState(false);
  const nameRef = useRef<HTMLInputElement | null>(null);

  const load = useCallback(async (del = false) => {
    try {
      const [counters, profile, sessionRows] = await Promise.all([
        api<Counter[]>(`/counters${del ? '?deleted=1' : ''}`),
        api<Profile>('/company/profile'),
        api<Session[]>('/counters/sessions'),
      ]);
      setRows(counters);
      setSessions(sessionRows);
      setBranches(profile.branches);
      setNewBranch((b) => b || profile.branches[0]?.id || '');
    } catch (err: any) { setError(err.message); }
  }, []);

  useEffect(() => { load(showDeleted); }, [load, showDeleted]);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    if (newName.trim() === '') { setError('Enter the counter name.'); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      await api('/counters', { method: 'POST', body: JSON.stringify({ branchId: newBranch, name: newName }) });
      setNewName(''); setNotice('Counter created.'); load(showDeleted);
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
      setNotice(`Session opened for ${c.name}.`); setPanelId(null); load(showDeleted);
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
      setNotice(`Session closed for ${c.name}.`); setPanelId(null); load(showDeleted);
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  async function rename(c: Counter) {
    if (renameText.trim() === '') { setError('Enter the counter name.'); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      await api(`/counters/${c.id}`, { method: 'PATCH', body: JSON.stringify({ name: renameText }) });
      setRenamingId(null); setNotice('Counter renamed.'); load(showDeleted);
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  async function doDelete(c: Counter) {
    if (delReason.trim().length < 3) { setError('A delete reason of at least 3 characters is required.'); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      await api(`/counters/${c.id}`, { method: 'DELETE', body: JSON.stringify({ reason: delReason.trim() }) });
      setDeletingId(null); setDelReason(''); setNotice('Counter deleted.'); load(showDeleted);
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
      setNotice(`Session verified for ${s.counter_name}.`); setPanelId(null); load(showDeleted);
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
      setNotice(`Verification rejected — session re-opened for ${s.counter_name}.`); setPanelId(null); load(showDeleted);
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
    if (s.state === 'open') return <ToneBadge tone="ok">Open</ToneBadge>;
    if (s.state === 'pending_verification') return <ToneBadge tone="muted">Pending verification</ToneBadge>;
    return <ToneBadge tone="ok">Verified</ToneBadge>;
  };
  const panelInput: React.CSSProperties = { padding: '0.5rem 0.6rem', border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)', width: '100%' };

  async function restore(id: string) {
    setBusy(true); setError(''); setNotice('');
    try {
      await api(`/counters/${id}/restore`, { method: 'POST', body: '{}' });
      setNotice('Counter restored.');
      load(showDeleted);
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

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
      <div style={{ display: 'flex', alignItems: 'baseline', gap: '0.75rem', flexWrap: 'wrap' }}>
        <h3>{showDeleted ? 'Deleted counters' : 'Existing counters'}</h3>
        <span style={{ flex: 1 }} />
        <ShowDeletedToggle
          showDeleted={showDeleted}
          noun="counters"
          onToggle={() => {
            setShowDeleted((value) => !value);
            setDeletingId(null);
            setDelReason('');
            setRenamingId(null);
            setDetailsId(null);
            setPanelId(null);
          }}
        />
      </div>
      {!rows && <ListLoading />}
      {rows && rows.length === 0 && <ListEmpty>{showDeleted ? 'No deleted counters.' : 'No counters yet.'}</ListEmpty>}
      {rows && rows.length > 0 && (
        <>
        <RecordPagerBar pager={pager} noun="counters" />
        <div className="gv-table-wrap">
        <table className="gv-table" style={{ width: '100%' }}>
          <thead><tr><th>Counter</th><th>Session</th><th className="gv-num">Gold in hand (g)</th><th className="gv-num">Cash in hand (Rs)</th><th>Action</th></tr></thead>
          <tbody>
            {pager.pageRows.map((c) => {
              const of = openForm[c.id] ?? { gold: '0', cash: '0' };
              const cf = closeForm[c.open_session_id ?? ''] ?? { gold: '', cash: '', note: '' };
              return (
              <Fragment key={c.id}>
              <tr>
                <td>
                  {renamingId === c.id
                    ? <input autoFocus aria-label={`New name for ${c.name}`} value={renameText} onChange={(e) => setRenameText(e.target.value)} style={{ padding: '0.4rem', border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)' }} />
                    : <strong>{c.name}</strong>}
                  <div className="gv-muted">{branchName(c.branch_id)}</div>
                </td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  {showDeleted ? <DeletedBadge /> : c.open_session_id ? (
                    <>
                      <ToneBadge tone="ok">Open</ToneBadge>
                      <div className="gv-muted" style={{ fontSize: '0.82rem' }}>
                        since {new Date(c.opened_at!).toLocaleString()}{c.opened_by_name ? ` · ${c.opened_by_name}` : ''}
                      </div>
                    </>
                  ) : <ToneBadge tone="muted">Closed</ToneBadge>}
                </td>
                <td className="gv-num">{c.gold_in_hand !== null && c.gold_in_hand !== undefined ? Number(c.gold_in_hand).toFixed(3) : '—'}</td>
                <td className="gv-num">{c.cash_in_hand !== null && c.cash_in_hand !== undefined ? Number(c.cash_in_hand).toLocaleString('en-PK', { minimumFractionDigits: 2 }) : '—'}</td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  {deletingId === c.id ? (
                    <InlineDeleteConfirm
                      impact={`Deleting ${c.name} removes it from the counter list. Session history stays on record and the counter returns if restored.`}
                      reason={delReason}
                      onReasonChange={setDelReason}
                      onConfirm={() => void doDelete(c)}
                      onCancel={() => { setDeletingId(null); setDelReason(''); }}
                      busy={busy}
                      reasonLabel={`Reason for deleting ${c.name}`}
                    />
                  ) : renamingId === c.id ? (
                    <ActionStack>
                      <ActionButton color={ACTION_COLORS.confirm} disabled={busy} onClick={() => void rename(c)}>
                        <IconCheck />
                        {busy ? 'Saving…' : 'Save name'}
                      </ActionButton>
                      <ActionButton color={ACTION_COLORS.cancel} onClick={() => setRenamingId(null)}>
                        <IconX />
                        Cancel
                      </ActionButton>
                    </ActionStack>
                  ) : panelId === c.id && !c.open_session_id ? (
                    <div style={{ minWidth: 'min(14rem, 70vw)', whiteSpace: 'normal' }}>
                      <input autoFocus inputMode="decimal" aria-label="Opening gold in grams" placeholder="Opening gold (g)" value={of.gold} onChange={(e) => setOpenForm((s) => ({ ...s, [c.id]: { ...of, gold: e.target.value } }))} style={{ ...panelInput, marginBottom: '0.45rem' }} />
                      <input inputMode="decimal" aria-label="Opening cash in rupees" placeholder="Opening cash (Rs)" value={of.cash} onChange={(e) => setOpenForm((s) => ({ ...s, [c.id]: { ...of, cash: e.target.value } }))} style={{ ...panelInput, marginBottom: '0.45rem' }} />
                      <ActionStack>
                        <ActionButton color={ACTION_COLORS.confirm} disabled={busy} onClick={() => void open(c)}>
                          <IconCheck />
                          {busy ? 'Opening…' : 'Open session'}
                        </ActionButton>
                        <ActionButton color={ACTION_COLORS.cancel} onClick={() => setPanelId(null)}>
                          <IconX />
                          Cancel
                        </ActionButton>
                      </ActionStack>
                    </div>
                  ) : panelId === c.id && c.open_session_id ? (
                    <div style={{ minWidth: 'min(14rem, 70vw)', whiteSpace: 'normal' }}>
                      <input autoFocus inputMode="decimal" aria-label="Counted gold in grams" placeholder="Counted gold (g)" value={cf.gold} onChange={(e) => setCloseForm((s) => ({ ...s, [c.open_session_id!]: { ...cf, gold: e.target.value } }))} style={{ ...panelInput, marginBottom: '0.45rem' }} />
                      <input inputMode="decimal" aria-label="Counted cash in rupees" placeholder="Counted cash (Rs)" value={cf.cash} onChange={(e) => setCloseForm((s) => ({ ...s, [c.open_session_id!]: { ...cf, cash: e.target.value } }))} style={{ ...panelInput, marginBottom: '0.45rem' }} />
                      <input aria-label="Difference note" placeholder="Difference note (if any)" value={cf.note} onChange={(e) => setCloseForm((s) => ({ ...s, [c.open_session_id!]: { ...cf, note: e.target.value } }))} style={{ ...panelInput, marginBottom: '0.45rem' }} />
                      <ActionStack>
                        <ActionButton color={ACTION_COLORS.confirm} disabled={busy} onClick={() => {
                          const g = cf.gold.trim() === '' ? 0 : Number(cf.gold);
                          const ca = cf.cash.trim() === '' ? 0 : Number(cf.cash);
                          if (Number.isNaN(g)) { setError('The counted gold value is not a number.'); return; }
                          if (Number.isNaN(ca)) { setError('The counted cash value is not a number.'); return; }
                          if (g < 0) { setError('Counted gold cannot be negative.'); return; }
                          if (ca < 0) { setError('Counted cash cannot be negative.'); return; }
                          setPendingConfirm({
                            title: 'Close this counter session?',
                            impact: `${c.name} (${branchName(c.branch_id)}) — counted ${g.toFixed(3)} g gold and Rs ${ca.toLocaleString('en-PK', { minimumFractionDigits: 2 })} cash${cf.note.trim() ? `, difference note: ${cf.note.trim()}` : ''}. In hand on record: ${c.gold_in_hand !== null && c.gold_in_hand !== undefined ? Number(c.gold_in_hand).toFixed(3) : '—'} g / Rs ${c.cash_in_hand !== null && c.cash_in_hand !== undefined ? Number(c.cash_in_hand).toLocaleString('en-PK', { minimumFractionDigits: 2 }) : '—'}. The closed session then sits pending verification.`,
                            confirmLabel: 'Close session',
                            busyLabel: 'Closing…',
                            confirmColor: ACTION_COLORS.confirm,
                            run: () => void close(c),
                          });
                        }}>
                          <IconCheck />
                          {busy ? 'Closing…' : 'Close session'}
                        </ActionButton>
                        <ActionButton color={ACTION_COLORS.cancel} onClick={() => setPanelId(null)}>
                          <IconX />
                          Cancel
                        </ActionButton>
                      </ActionStack>
                    </div>
                  ) : (
                    <>
                      <ActionButton color={ACTION_COLORS.details} onClick={() => setDetailsId(detailsId === c.id ? null : c.id)}>
                        <IconEye />
                        {detailsId === c.id ? 'Close' : 'Details'}
                      </ActionButton>
                      {!showDeleted && (
                        <>
                          <ActionButton color={ACTION_COLORS.edit} onClick={() => { setRenamingId(c.id); setRenameText(c.name); }}>
                            <IconPencil />
                            Rename
                          </ActionButton>
                          {!c.open_session_id && c.i_may_open && (
                            <ActionButton color={ACTION_COLORS.positive} onClick={() => setPanelId(c.id)}>
                              <IconCheck />
                              Open session
                            </ActionButton>
                          )}
                          {c.open_session_id && (
                            <ActionButton color={ACTION_COLORS.modify} onClick={() => setPanelId(c.id)}>
                              <IconX />
                              Close session
                            </ActionButton>
                          )}
                          {!c.open_session_id && (
                            <ActionButton color={ACTION_COLORS.delete} onClick={() => { setDeletingId(c.id); setDelReason(''); }}>
                              <IconTrash />
                              Delete
                            </ActionButton>
                          )}
                        </>
                      )}
                      {showDeleted && (
                        <ActionButton color={ACTION_COLORS.restore} disabled={busy} onClick={() => setRestoring(c)}>
                          <IconRestore />
                          Restore
                        </ActionButton>
                      )}
                    </>
                  )}
                </td>
              </tr>
              {detailsId === c.id && (
                <DetailsRow colSpan={5}>
                  <div style={{ display: 'flex', gap: '0.5rem 1.25rem', flexWrap: 'wrap' }}>
                    <span><span className="gv-muted">Counter: </span>{c.name}</span>
                    <span><span className="gv-muted">Branch: </span>{branchName(c.branch_id)}</span>
                    <span><span className="gv-muted">Session: </span>{showDeleted ? 'Deleted' : c.open_session_id ? `Open since ${new Date(c.opened_at!).toLocaleString()}${c.opened_by_name ? ` by ${c.opened_by_name}` : ''}` : 'Closed'}</span>
                    {c.open_session_id && (
                      <>
                        <span><span className="gv-muted">Opening: </span>{Number(c.opening_gold).toFixed(3)} g / Rs {Number(c.opening_cash).toLocaleString('en-PK')}</span>
                        <span><span className="gv-muted">In hand: </span>{c.gold_in_hand !== null && c.gold_in_hand !== undefined ? Number(c.gold_in_hand).toFixed(3) : '—'} g / Rs {c.cash_in_hand !== null && c.cash_in_hand !== undefined ? Number(c.cash_in_hand).toLocaleString('en-PK', { minimumFractionDigits: 2 }) : '—'}</span>
                      </>
                    )}
                    {!showDeleted && !c.open_session_id && !c.i_may_open && <span className="gv-muted">You are not assigned to this counter.</span>}
                    {showDeleted && c.delete_reason && <span><span className="gv-muted">Delete reason: </span>{c.delete_reason}</span>}
                  </div>
                </DetailsRow>
              )}
              </Fragment>
              );
            })}
          </tbody>
        </table>
        </div>
        </>
      )}

      <h2 style={{ margin: '1.5rem 0 0.75rem' }}>Sessions</h2>
      {!sessions && <ListLoading />}
      {sessions && sessions.length === 0 && <ListEmpty>No sessions yet.</ListEmpty>}
      {sessions && sessions.length > 0 && (
        <>
        <RecordPagerBar pager={pager2} noun="sessions" />
        <div className="gv-table-wrap">
        <table className="gv-table" style={{ width: '100%' }}>
          <thead><tr><th>Session</th><th>Status</th><th>Opened</th><th className="gv-num">Opening</th><th className="gv-num">Counted</th><th>Action</th></tr></thead>
          <tbody>
            {pager2.pageRows.map((s) => {
              const vf = verifyForm[s.id] ?? { note: '', reason: '' };
              return (
              <Fragment key={s.id}>
              <tr>
                <td>
                  <strong>{s.counter_name}</strong>
                  <div className="gv-muted">{branchName(s.branch_id)}</div>
                </td>
                <td style={{ whiteSpace: 'nowrap' }}>{stateBadge(s)}</td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  {new Date(s.opened_at).toLocaleString()}
                  {s.opened_by_name && <div className="gv-muted" style={{ fontSize: '0.82rem' }}>{s.opened_by_name}</div>}
                </td>
                <td className="gv-num">{Number(s.opening_gold).toFixed(3)} g<div className="gv-muted" style={{ fontSize: '0.82rem' }}>Rs {Number(s.opening_cash).toLocaleString('en-PK')}</div></td>
                <td className="gv-num">
                  {s.closed_at ? <>{Number(s.counted_gold).toFixed(3)} g<div className="gv-muted" style={{ fontSize: '0.82rem' }}>Rs {Number(s.counted_cash).toLocaleString('en-PK')}</div></> : '—'}
                </td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  {panelId === s.id && s.state === 'pending_verification' ? (
                    <div style={{ minWidth: 'min(14rem, 70vw)', whiteSpace: 'normal' }}>
                      <input autoFocus aria-label="Verify note" placeholder="Verify note (optional)" value={vf.note} onChange={(e) => setVerifyForm((st) => ({ ...st, [s.id]: { ...vf, note: e.target.value } }))} style={{ ...panelInput, marginBottom: '0.45rem' }} />
                      <input aria-label="Reject reason" placeholder="Reject reason (required to reject)" value={vf.reason} onChange={(e) => setVerifyForm((st) => ({ ...st, [s.id]: { ...vf, reason: e.target.value } }))} style={{ ...panelInput, marginBottom: '0.45rem' }} />
                      <ActionStack>
                        <ActionButton color={ACTION_COLORS.positive} disabled={busy} onClick={() => setPendingConfirm({
                          title: 'Verify this counter session?',
                          impact: `${s.counter_name} (${branchName(s.branch_id)}) — opened ${new Date(s.opened_at).toLocaleString()}${s.opened_by_name ? ` by ${s.opened_by_name}` : ''}, counted ${Number(s.counted_gold).toFixed(3)} g gold and Rs ${Number(s.counted_cash).toLocaleString('en-PK', { minimumFractionDigits: 2 })} cash${s.difference_note ? `, difference note: ${s.difference_note}` : ''}${vf.note.trim() ? `. Verify note: ${vf.note.trim()}` : ''}.`,
                          confirmLabel: 'Verify',
                          busyLabel: 'Working…',
                          confirmColor: ACTION_COLORS.positive,
                          run: () => void verify(s),
                        })}>
                          <IconCheck />
                          {busy ? 'Working…' : 'Verify'}
                        </ActionButton>
                        <ActionButton color={ACTION_COLORS.destructive} disabled={busy} onClick={() => {
                          if (vf.reason.trim().length < 3) { setError('A reject reason of at least 3 characters is required.'); return; }
                          setPendingConfirm({
                            title: 'Reject this verification?',
                            impact: `${s.counter_name} (${branchName(s.branch_id)}) — counted ${Number(s.counted_gold).toFixed(3)} g gold and Rs ${Number(s.counted_cash).toLocaleString('en-PK', { minimumFractionDigits: 2 })} cash. Rejecting re-opens the session. Reason: ${vf.reason.trim()}`,
                            confirmLabel: 'Reject — re-open session',
                            busyLabel: 'Working…',
                            confirmColor: ACTION_COLORS.destructive,
                            run: () => void rejectVerification(s),
                          });
                        }}>
                          <IconX />
                          Reject — re-open session
                        </ActionButton>
                        <ActionButton color={ACTION_COLORS.cancel} onClick={() => setPanelId(null)}>
                          <IconX />
                          Cancel
                        </ActionButton>
                      </ActionStack>
                    </div>
                  ) : (
                    <>
                      <ActionButton color={ACTION_COLORS.details} onClick={() => setDetailsId(detailsId === s.id ? null : s.id)}>
                        <IconEye />
                        {detailsId === s.id ? 'Close' : 'Details'}
                      </ActionButton>
                      {s.state === 'pending_verification' && (
                        <ActionButton color={ACTION_COLORS.positive} onClick={() => setPanelId(s.id)}>
                          <IconCheck />
                          Verify
                        </ActionButton>
                      )}
                    </>
                  )}
                </td>
              </tr>
              {detailsId === s.id && (
                <DetailsRow colSpan={6}>
                  <div style={{ display: 'flex', gap: '0.5rem 1.25rem', flexWrap: 'wrap' }}>
                    <span><span className="gv-muted">Counter: </span>{s.counter_name}</span>
                    <span><span className="gv-muted">Branch: </span>{branchName(s.branch_id)}</span>
                    <span><span className="gv-muted">Opened: </span>{new Date(s.opened_at).toLocaleString()}{s.opened_by_name ? ` by ${s.opened_by_name}` : ''}</span>
                    <span><span className="gv-muted">Opening: </span>{Number(s.opening_gold).toFixed(3)} g / Rs {Number(s.opening_cash).toLocaleString('en-PK')}</span>
                    {s.closed_at && <span><span className="gv-muted">Closed: </span>{new Date(s.closed_at).toLocaleString()}{s.closed_by_name ? ` by ${s.closed_by_name}` : ''} — counted {Number(s.counted_gold).toFixed(3)} g / Rs {Number(s.counted_cash).toLocaleString('en-PK')}{s.difference_note ? ` — ${s.difference_note}` : ''}</span>}
                    {s.state === 'verified' && <span><span className="gv-muted">Verified: </span>{new Date(s.verified_at!).toLocaleString()}{s.verified_by_name ? ` by ${s.verified_by_name}` : ''}{s.verify_note ? ` — ${s.verify_note}` : ''}</span>}
                  </div>
                </DetailsRow>
              )}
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

      {restoring && (
        <ConfirmAction
          title="Restore this counter?"
          impact={`${restoring.name} (${branchName(restoring.branch_id)}) returns to the counter list. Session history stays on record.`}
          confirmLabel="Restore"
          busyLabel="Restoring…"
          confirmColor={ACTION_COLORS.restore}
          busy={busy}
          onConfirm={() => { const id = restoring.id; setRestoring(null); void restore(id); }}
          onCancel={() => setRestoring(null)}
        />
      )}
      {pendingConfirm && (
        <ConfirmAction
          title={pendingConfirm.title}
          impact={pendingConfirm.impact}
          confirmLabel={pendingConfirm.confirmLabel}
          busyLabel={pendingConfirm.busyLabel}
          confirmColor={pendingConfirm.confirmColor}
          busy={busy}
          onConfirm={() => { const run = pendingConfirm.run; setPendingConfirm(null); run(); }}
          onCancel={() => setPendingConfirm(null)}
        />
      )}
    </div>
  );
}
