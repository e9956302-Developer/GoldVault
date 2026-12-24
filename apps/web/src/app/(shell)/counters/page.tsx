'use client';
import { partyOption } from '@/lib/party-option';
import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/api';
import { focusField, formEnterChain, usePageShortcuts } from '@/components/use-page-shortcuts';
import { EmployeeGuide, useExistingShortcuts } from '@/components/employee-shortcuts';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';
import { ListExportButtons } from '@/components/list-export-buttons';
import { RecordTabs, type RecordTabKey } from '@/components/record-tabs';
import { SummaryStrip } from '@/components/summary-strip';
import {
  ActionButton, ActionStack, ConfirmAction, DeletedBadge, DetailsDialog,
  InlineDeleteConfirm, ListEmpty, ListLoading, ShowDeletedToggle,
  ToneBadge, useEscapeClose,
} from '@/components/record-actions';
import { NumericInput } from '@/components/numeric-input';
import { SearchSelect } from '@/components/search-select';
import { numericFieldErrors } from '@/lib/numeric';
import { VaultWheel } from '@/components/vault-wheel';
import { NO_BRANCH_MESSAGE, preferredBranchId, type MeBranchInfo } from '@/lib/assigned-branch';
import { CounterStockTransfers } from '@/components/counter-stock-transfers';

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
interface MyCounter { counterId: string | null; counterName: string | null; branchId: string | null; mayUseAnyCounter: boolean }
interface PartyOpt { id: string; party_code?: string | null; name: string; mobile?: string | null }
// Party balance transfer between counters (owner plan, 24 Dec 2026):
// gold/amount signed (+ due, - advance); pending stays on the sending
// counter until the receiving counter approves here.
interface BalanceTransfer {
  id: string; company_doc_no: string | null; branch_serial_no: string | null;
  party_name: string; branch_id: string; branch_name: string;
  from_counter_id: string; from_counter_name: string;
  to_counter_id: string; to_counter_name: string;
  gold: string; amount: string;
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
  note: string | null;
  requested_by_name: string | null; requested_at: string;
  approved_by_name: string | null; approved_at: string | null;
  rejected_by_name: string | null; rejected_at: string | null; reject_reason: string | null;
  cancelled_by_name: string | null; cancelled_at: string | null; cancel_reason: string | null;
  delete_reason?: string | null;
  can_approve: boolean; can_reject: boolean; can_cancel: boolean; can_delete: boolean;
}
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
  const router = useRouter();
  // Return flow (owner, 16 Dec 2026): arriving from a transaction
  // form's "Open Counter" link carries returnTo; after opening a
  // session the employee goes straight back to that form.
  const [returnTo, setReturnTo] = useState<string | null>(null);
  useEffect(() => {
    const r = new URLSearchParams(window.location.search).get('returnTo');
    if (r && /^\/[a-z0-9][a-z0-9\/-]*$/.test(r) && r !== '/counters') setReturnTo(r);
  }, []);
  const [rows, setRows] = useState<Counter[] | null>(null);
  // Summary strip figures always describe the live counters, even while
  // the table shows deleted ones, so both lists are kept from each load.
  const [liveCounters, setLiveCounters] = useState<Counter[] | null>(null);
  const [deletedCount, setDeletedCount] = useState(0);
  const [sessions, setSessions] = useState<Session[] | null>(null);
  const [verifyForm, setVerifyForm] = useState<Record<string, { note: string; reason: string }>>({});
  const [branches, setBranches] = useState<{ id: string; name: string; code?: string | null }[]>([]);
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
    run: () => void;
  } | null>(null);
  useEscapeClose(panelId !== null, () => setPanelId(null));
  const [busy, setBusy] = useState(false);
  const nameRef = useRef<HTMLInputElement | null>(null);
  // Party balance transfers (Lane B): request form + pending approval
  // + history, all on this Counters page.
  const [transfers, setTransfers] = useState<BalanceTransfer[] | null>(null);
  const [showDeletedTransfers, setShowDeletedTransfers] = useState(false);
  const [myCounter, setMyCounter] = useState<MyCounter | null>(null);
  const [partyOpts, setPartyOpts] = useState<PartyOpt[]>([]);
  const [tForm, setTForm] = useState({ partyId: '', fromCounterId: '', toCounterId: '', gold: '', amount: '', note: '' });
  const [senderBal, setSenderBal] = useState<{ gold: string; amount: string; counters: { counter_id: string | null; gold_balance: string; amount_balance: string }[] } | null>(null);
  const [tPanel, setTPanel] = useState<{ id: string; mode: 'reject' | 'cancel' | 'delete' } | null>(null);
  const [tReason, setTReason] = useState('');
  const [tDetailsId, setTDetailsId] = useState<string | null>(null);
  const [tRestoring, setTRestoring] = useState<BalanceTransfer | null>(null);
  const tFormRef = useRef<HTMLFormElement | null>(null);

  const loadTransfers = useCallback(async (del = false) => {
    try {
      setTransfers(await api<BalanceTransfer[]>(`/party-balance-transfers${del ? '?deleted=1' : ''}`));
    } catch { setTransfers((cur) => cur ?? []); }
  }, []);

  const load = useCallback(async (del = false) => {
    try {
      const [live, deleted, profile, sessionRows] = await Promise.all([
        api<Counter[]>('/counters'),
        api<Counter[]>('/counters?deleted=1'),
        api<Profile>('/company/profile'),
        api<Session[]>('/counters/sessions'),
      ]);
      setRows(del ? deleted : live);
      setLiveCounters(live);
      setDeletedCount(deleted.length);
      setSessions(sessionRows);
      setBranches(profile.branches);
      const [mine, parties] = await Promise.all([
        api<MyCounter>('/counters/my').catch(() => null),
        api<PartyOpt[]>('/parties?picker=1&limit=200').catch(() => [] as PartyOpt[]),
      ]);
      setMyCounter(mine);
      setPartyOpts(parties);
      if (mine?.counterId) {
        setTForm((f) => (f.fromCounterId ? f : { ...f, fromCounterId: mine.counterId! }));
      }
      void loadTransfers(showDeletedTransfers);
      // Single-branch employee: a new counter belongs to the fixed branch.
      const me = await api<MeBranchInfo>('/auth/me').catch(() => null);
      setNewBranch((b) => b || preferredBranchId(me, profile.branches));
    } catch (err: any) { setError(err.message); }
  }, [loadTransfers, showDeletedTransfers]);

  useEffect(() => { load(showDeleted); }, [load, showDeleted]);
  // Arriving to open a counter: pop the open-session panel for the
  // employee's assigned closed counter straight away. With no counter
  // they may open (branch has none yet), land on Create New Counter —
  // after creating, the reload pops the open panel and opening returns
  // to the transaction.
  const returnTabSet = useRef(false);
  useEffect(() => {
    if (!returnTo || !liveCounters || panelId) return;
    const mine = liveCounters.filter((c) => !c.open_session_id && c.i_may_open);
    if (mine.length === 1) setPanelId(mine[0].id);
    else if (mine.length === 0 && !returnTabSet.current) {
      returnTabSet.current = true;
      setTab('create');
      setTimeout(() => focusField(nameRef), 80);
    }
  }, [returnTo, liveCounters, panelId]);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    { const numErrs = numericFieldErrors(); if (numErrs.length) { setError(numErrs.join(' ')); return; } }
    e.preventDefault();
    if (!newBranch) { setError(NO_BRANCH_MESSAGE); return; }
    if (newName.trim() === '') { setError('Enter the counter name.'); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      await api('/counters', { method: 'POST', body: JSON.stringify({ branchId: newBranch, name: newName }) });
      setNewName(''); setNotice('Counter created.');
      // Arriving from a transaction to open a counter: show the new
      // counter's open-session panel next (returnTo effect above).
      if (returnTo) setTab('existing');
      load(showDeleted);
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  async function open(c: Counter) {
    { const numErrs = numericFieldErrors(); if (numErrs.length) { setError(numErrs.join(' ')); return; } }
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
      setNotice(`Session opened for ${c.name}.`); setPanelId(null); setDetailsId(null); if (returnTo) { router.push(returnTo); return; } load(showDeleted);
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  async function close(c: Counter) {
    { const numErrs = numericFieldErrors(); if (numErrs.length) { setError(numErrs.join(' ')); return; } }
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
      setNotice(`Session closed for ${c.name}.`); setPanelId(null); setDetailsId(null); load(showDeleted);
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  async function rename(c: Counter) {
    if (renameText.trim() === '') { setError('Enter the counter name.'); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      await api(`/counters/${c.id}`, { method: 'PATCH', body: JSON.stringify({ name: renameText }) });
      setRenamingId(null); setDetailsId(null); setNotice('Counter renamed.'); load(showDeleted);
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  async function doDelete(c: Counter) {
    if (delReason.trim().length < 3) { setError('A delete reason of at least 3 characters is required.'); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      await api(`/counters/${c.id}`, { method: 'DELETE', body: JSON.stringify({ reason: delReason.trim() }) });
      setDeletingId(null); setDelReason(''); setDetailsId(null); setNotice('Counter deleted.'); load(showDeleted);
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
      setNotice(`Session verified for ${s.counter_name}.`); setPanelId(null); setDetailsId(null); load(showDeleted);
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
      setNotice(`Verification rejected — session re-opened for ${s.counter_name}.`); setPanelId(null); setDetailsId(null); load(showDeleted);
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  // Sender counter balance for the transfer form (sign + magnitude
  // validation and the confirm figures). Refetched when the party /
  // sending counter changes and after every transfer action.
  const [tRefresh, setTRefresh] = useState(0);
  useEffect(() => {
    if (!tForm.partyId || !tForm.fromCounterId) { setSenderBal(null); return; }
    let live = true;
    api<any>(`/parties/${tForm.partyId}/balance?counterId=${tForm.fromCounterId}`)
      .then((b) => {
        if (!live) return;
        setSenderBal({
          gold: String(b.counter_gold_balance ?? '0'),
          amount: String(b.counter_amount_balance ?? '0'),
          counters: b.counters ?? [],
        });
      })
      .catch(() => { if (live) setSenderBal(null); });
    return () => { live = false; };
  }, [tForm.partyId, tForm.fromCounterId, tRefresh]);

  const fmtGoldSigned = (v: string | number) => {
    const n = Number(v);
    return n === 0 ? '0.000 g' : `${Math.abs(n).toFixed(3)} g ${n > 0 ? 'due' : 'advance'}`;
  };
  const fmtAmountSigned = (v: string | number) => {
    const n = Number(v);
    return n === 0 ? 'Rs 0' : `Rs ${Math.abs(n).toLocaleString('en-PK')} ${n > 0 ? 'due' : 'advance'}`;
  };
  const counterNameOf = (id: string) => (liveCounters ?? []).find((c) => c.id === id)?.name ?? '';
  const partyNameOf = (id: string) => partyOpts.find((x) => x.id === id)?.name ?? '';

  async function doCreateTransfer(signedGold: string, signedAmount: string) {
    setBusy(true); setError(''); setNotice('');
    try {
      const created = await api<BalanceTransfer>('/party-balance-transfers', {
        method: 'POST',
        body: JSON.stringify({
          partyId: tForm.partyId, fromCounterId: tForm.fromCounterId,
          toCounterId: tForm.toCounterId, gold: signedGold, amount: signedAmount,
          note: tForm.note.trim() || undefined,
        }),
      });
      setNotice(`Transfer request ${created.company_doc_no ?? ''} sent — ${created.party_name}: ${fmtGoldSigned(created.gold)} / ${fmtAmountSigned(created.amount)} from ${created.from_counter_name} to ${created.to_counter_name}. Pending ${created.to_counter_name} approval; balance stays at ${created.from_counter_name} until approved.`);
      setTForm((f) => ({ ...f, partyId: '', gold: '', amount: '', note: '' }));
      setSenderBal(null);
      await loadTransfers(showDeletedTransfers);
      setTRefresh((n) => n + 1);
      setTimeout(() => tFormRef.current?.querySelector<HTMLInputElement>('input')?.focus(), 80);
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  function submitTransfer() {
    const numErrs = numericFieldErrors(); if (numErrs.length) { setError(numErrs.join(' ')); return; }
    if (!tForm.partyId) { setError('Select the party.'); return; }
    if (!tForm.fromCounterId) { setError('Select the sending counter.'); return; }
    if (!tForm.toCounterId) { setError('Select the receiving counter.'); return; }
    if (tForm.fromCounterId === tForm.toCounterId) { setError('Sending and receiving counters must differ.'); return; }
    const goldMag = tForm.gold.trim() === '' ? 0 : Number(tForm.gold);
    const amountMag = tForm.amount.trim() === '' ? 0 : Number(tForm.amount);
    if (Number.isNaN(goldMag) || Number.isNaN(amountMag) || goldMag < 0 || amountMag < 0) {
      setError('Enter the gold / amount to transfer as a positive value.'); return;
    }
    if (goldMag === 0 && amountMag === 0) { setError('Enter a gold or amount to transfer.'); return; }
    if (!senderBal) { setError('Party balance at the sending counter is still loading — try again.'); return; }
    const balGold = Number(senderBal.gold);
    const balAmount = Number(senderBal.amount);
    if (goldMag > 0 && (balGold === 0 || goldMag > Math.abs(balGold))) {
      setError(`Party gold ${balGold < 0 ? 'advance' : 'due'} at ${counterNameOf(tForm.fromCounterId)} is ${fmtGoldSigned(balGold)} — transfer cannot exceed it.`); return;
    }
    if (amountMag > 0 && (balAmount === 0 || amountMag > Math.abs(balAmount))) {
      setError(`Party amount ${balAmount < 0 ? 'advance' : 'due'} at ${counterNameOf(tForm.fromCounterId)} is ${fmtAmountSigned(balAmount)} — transfer cannot exceed it.`); return;
    }
    // Magnitude in the form, signed balance terms on the wire: the
    // sign follows the sender balance (due stays due, advance stays
    // advance) — the server re-validates sign-aware.
    const signedGold = goldMag === 0 ? '0' : String(balGold < 0 ? -goldMag : goldMag);
    const signedAmount = amountMag === 0 ? '0' : String(balAmount < 0 ? -amountMag : amountMag);
    const recvRow = senderBal.counters.find((c) => c.counter_id === tForm.toCounterId);
    const recvGoldAfter = Number(recvRow?.gold_balance ?? 0) + Number(signedGold);
    const recvAmountAfter = Number(recvRow?.amount_balance ?? 0) + Number(signedAmount);
    setPendingConfirm({
      title: 'Send this balance transfer request?',
      impact: `${partyNameOf(tForm.partyId)} — ${fmtGoldSigned(signedGold)} / ${fmtAmountSigned(signedAmount)} from ${counterNameOf(tForm.fromCounterId)} to ${counterNameOf(tForm.toCounterId)}. Nothing moves yet: the balance stays at ${counterNameOf(tForm.fromCounterId)} until ${counterNameOf(tForm.toCounterId)} approves. On approval ${counterNameOf(tForm.fromCounterId)} becomes ${fmtGoldSigned(balGold - Number(signedGold))} / ${fmtAmountSigned(balAmount - Number(signedAmount))} and ${counterNameOf(tForm.toCounterId)} becomes ${fmtGoldSigned(recvGoldAfter)} / ${fmtAmountSigned(recvAmountAfter)}.${tForm.note.trim() ? ` Note: ${tForm.note.trim()}` : ''}`,
      confirmLabel: 'Send request', busyLabel: 'Sending…',
      run: () => void doCreateTransfer(signedGold, signedAmount),
    });
  }

  async function transferAction(t: BalanceTransfer, action: 'approve' | 'reject' | 'cancel' | 'delete' | 'restore', reason?: string) {
    setBusy(true); setError(''); setNotice('');
    try {
      const path = action === 'delete' ? `/party-balance-transfers/${t.id}` : `/party-balance-transfers/${t.id}/${action}`;
      const res = await api<any>(path, {
        method: action === 'delete' ? 'DELETE' : 'POST',
        body: JSON.stringify(reason !== undefined ? { reason } : {}),
      });
      const doc = t.company_doc_no ?? '';
      setNotice(
        action === 'approve'
          ? `Transfer ${doc} approved — ${t.party_name}: ${fmtGoldSigned(t.gold)} / ${fmtAmountSigned(t.amount)} moved from ${t.from_counter_name} to ${t.to_counter_name}.`
          : action === 'reject' ? `Transfer ${doc} rejected — balance stays at ${t.from_counter_name}.`
          : action === 'cancel' ? `Transfer ${doc} cancelled — balance stays at ${t.from_counter_name}.`
          : action === 'delete' ? `Transfer ${doc} deleted.`
          : `Transfer ${doc} restored.`,
      );
      void res;
      setTPanel(null); setTReason(''); setTDetailsId(null); setTRestoring(null);
      await loadTransfers(showDeletedTransfers);
      setTRefresh((n) => n + 1);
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
    onEsc: tab === 'create'
      ? () => { setNewName(''); focusField(nameRef); }
      : renamingId
        ? () => setRenamingId(null)
        : deletingId
          ? () => { setDeletingId(null); setDelReason(''); }
          : undefined,
  });

  // Existing-tab keys (owner scheme): F2 New / F8 Search / Esc Clear
  // search. Gated off while a session panel / rename / delete prompt /
  // details / confirm is open, so F2-new never abandons that entry and
  // Esc keeps closing the panel/prompt first. Focus lands on the name
  // field, matching this page's F8 on the Create tab.
  useExistingShortcuts({
    active: tab === 'existing' && !panelId && !renamingId && !deletingId && !detailsId && !restoring && !pendingConfirm,
    onNew: () => { setTab('create'); setTimeout(() => focusField(nameRef), 80); },
  });

  const branchName = (id: string) => branches.find((b) => b.id === id)?.name ?? '';

  const pager = useRecordPager(rows ?? [], (c) => [
    c.name, branchName(c.branch_id), c.open_session_id ? 'Open' : 'Closed',
  ].join(' '));
  const pager2 = useRecordPager(sessions ?? [], (s) => [
    s.counter_name, branchName(s.branch_id), s.opened_by_name ?? '', s.closed_by_name ?? '',
    s.verified_by_name ?? '', s.state,
  ].join(' '));
  const pager3 = useRecordPager(transfers ?? [], (t) => [
    t.company_doc_no ?? '', t.branch_serial_no ?? '', t.party_name,
    t.from_counter_name, t.to_counter_name, t.status,
    t.requested_by_name ?? '', t.approved_by_name ?? '', t.rejected_by_name ?? '',
  ].join(' '));
  const pendingTransfers = (transfers ?? []).filter((t) => t.status === 'pending');
  const transferStatusBadge = (t: BalanceTransfer) => {
    if (showDeletedTransfers) return <DeletedBadge />;
    if (t.status === 'pending') return <ToneBadge tone="muted">Pending approval</ToneBadge>;
    if (t.status === 'approved') return <ToneBadge tone="ok">Approved</ToneBadge>;
    if (t.status === 'rejected') return <ToneBadge tone="danger">Rejected</ToneBadge>;
    return <ToneBadge tone="muted">Cancelled</ToneBadge>;
  };
  const stateBadge = (s: Session) => {
    if (s.state === 'open') return <ToneBadge tone="ok">Open</ToneBadge>;
    if (s.state === 'pending_verification') return <ToneBadge tone="muted">Pending verification</ToneBadge>;
    return <ToneBadge tone="ok">Verified</ToneBadge>;
  };
  const panelInput: React.CSSProperties = { padding: '0.5rem 0.6rem', border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)', width: '100%' };

  function switchDeleted(next: boolean) {
    setShowDeleted(next);
    setDeletingId(null);
    setDelReason('');
    setRenamingId(null);
    setDetailsId(null);
    setPanelId(null);
  }

  // Summary strip (Existing tab): whole live-counter set, never the
  // current page/search. In-hand figures are null on closed counters,
  // so the totals sum the open counters only. Deleted joins the strip
  // only while Show-deleted is on and the count is non-zero.
  const summaryCounters = liveCounters ?? [];
  const openNow = summaryCounters.filter((c) => c.open_session_id).length;
  const cashInHand = summaryCounters.reduce(
    (sum, c) => sum + (c.cash_in_hand !== null && c.cash_in_hand !== undefined ? Number(c.cash_in_hand) : 0), 0);
  const goldInHand = summaryCounters.reduce(
    (sum, c) => sum + (c.gold_in_hand !== null && c.gold_in_hand !== undefined ? Number(c.gold_in_hand) : 0), 0);
  const counterSummary = [
    {
      label: 'Counters', value: summaryCounters.length,
      onClick: () => { switchDeleted(false); pager.setQuery(''); },
      active: !showDeleted && pager.query === '',
    },
    {
      label: 'Open sessions now', value: openNow, tone: 'openSession',
      onClick: () => { switchDeleted(false); pager.setQuery('Open'); },
      active: !showDeleted && pager.query === 'Open',
    },
    { label: 'Cash in hand (Rs)', value: cashInHand.toLocaleString('en-PK', { minimumFractionDigits: 0, maximumFractionDigits: 0 }), tone: 'pay' },
    { label: 'Gold in hand (g)', value: goldInHand.toLocaleString('en-PK', { minimumFractionDigits: 3, maximumFractionDigits: 3 }), tone: 'updateRate' },
    ...(showDeleted && deletedCount > 0
      ? [{ label: 'Deleted', value: deletedCount, tone: 'delete', onClick: () => switchDeleted(false), active: true }]
      : []),
  ];
  const summarySessions = sessions ?? [];
  const sessionSummary = [
    {
      label: 'Sessions', value: summarySessions.length,
      onClick: () => pager2.setQuery(''),
      active: pager2.query === '',
    },
    {
      label: 'Open', value: summarySessions.filter((s) => s.state === 'open').length, tone: 'openSession',
      onClick: () => pager2.setQuery('open'),
      active: pager2.query === 'open',
    },
    {
      label: 'Pending verification', value: summarySessions.filter((s) => s.state === 'pending_verification').length, tone: 'suspend',
      onClick: () => pager2.setQuery('pending_verification'),
      active: pager2.query === 'pending_verification',
    },
    {
      label: 'Verified', value: summarySessions.filter((s) => s.state === 'verified').length, tone: 'verify',
      onClick: () => pager2.setQuery('verified'),
      active: pager2.query === 'verified',
    },
  ];

  async function restore(id: string) {
    setBusy(true); setError(''); setNotice('');
    try {
      await api(`/counters/${id}/restore`, { method: 'POST', body: '{}' });
      setDetailsId(null);
      setNotice('Counter restored.');
      load(showDeleted);
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  // Each record's action set (Details excluded), rendered identically
  // in the table row and in the Details pop-up footer. Rename and the
  // open/close/verify panels are data entry in the row, so they close
  // the pop-up first; Delete/Restore stack their confirmation on top.
  function counterActions(c: Counter) {
    return (
      <>
        {!showDeleted && (
          <>
            <ActionButton action="rename" pageKey="counters" onClick={() => { setDetailsId(null); setRenamingId(c.id); setRenameText(c.name); }}>
              
              Rename
            </ActionButton>
            {!c.open_session_id && c.i_may_open && (
              <ActionButton action="openSession" onClick={() => { setDetailsId(null); setPanelId(c.id); }}>
                
                Open session
              </ActionButton>
            )}
            {c.open_session_id && (
              <ActionButton action="closeSession" onClick={() => { setDetailsId(null); setPanelId(c.id); }}>
                
                Close session
              </ActionButton>
            )}
            {!c.open_session_id && (
              <ActionButton action="delete" pageKey="counters" onClick={() => { setDeletingId(c.id); setDelReason(''); }}>
                
                Delete
              </ActionButton>
            )}
          </>
        )}
        {showDeleted && (
          <ActionButton action="restore" pageKey="counters" disabled={busy} onClick={() => setRestoring(c)}>
            
            Restore
          </ActionButton>
        )}
      </>
    );
  }

  function sessionActions(s: Session) {
    return (
      <>
        {s.state === 'pending_verification' && (
          <ActionButton action="verify" onClick={() => { setDetailsId(null); setPanelId(s.id); }}>
            
            Verify
          </ActionButton>
        )}
      </>
    );
  }

  const detailsCounter = detailsId ? (rows ?? []).find((c) => c.id === detailsId) ?? null : null;
  const detailsSession = detailsId ? (sessions ?? []).find((s) => s.id === detailsId) ?? null : null;

  return (
    <div>
      <EmployeeGuide mode={tab === 'create' ? 'create' : 'existing'} />
      {returnTo && <p style={{ margin: '0 0 0.75rem' }}><Link href={returnTo} style={{ fontWeight: 600 }}>← Back to transaction</Link></p>}
      {error && <p className="gv-error">{error}</p>}
      {notice && <p data-gv-success style={{ color: 'var(--gv-accent)' }}>{notice}</p>}

      <RecordTabs
        createLabel="Create New Counter"
        existingLabel={`Existing Counters${rows ? ` (${rows.length})` : ''}`}
        active={tab}
        onChange={setTab}
      />

      {tab === 'create' && (
      <div className="gv-card" style={{ padding: '1rem', marginBottom: '1.25rem' }}>
        <form noValidate onSubmit={create} onKeyDown={formEnterChain} data-enter-chain style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'end' }}>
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
        <h3 className="gv-visually-hidden">{showDeleted ? 'Deleted counters' : 'Existing counters'}</h3>
        <span style={{ flex: 1 }} />
        <ShowDeletedToggle
          showDeleted={showDeleted}
          noun="counters"
          onToggle={() => switchDeleted(!showDeleted)}
        />
      </div>
      {(!error || liveCounters) && <SummaryStrip items={counterSummary} loading={!liveCounters} />}
      {!rows && <ListLoading />}
      {rows && rows.length === 0 && <ListEmpty>{showDeleted ? 'No deleted counters.' : 'No counters yet.'}</ListEmpty>}
      {rows && rows.length > 0 && (
        <>
<div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
        <div style={{ flex: '1 1 20rem', minWidth: 0 }}>
        <RecordPagerBar pager={pager} noun="counters" />
        </div>
        <ListExportButtons
          title={showDeleted ? 'Deleted counters' : 'Existing counters'}
          pageKey="counter_transfer"
          rows={pager.filteredRows}
          criteria={[pager.query.trim() ? `Search: "${pager.query.trim()}"` : '', showDeleted ? 'Deleted records' : ''].filter(Boolean).join(' · ') || undefined}
          columns={[
            { header: 'Counter', value: (c) => c.name, width: 24 },
            { header: 'Branch', value: (c) => branchName(c.branch_id), width: 24 },
            { header: 'Session', value: (c) => (showDeleted ? 'Deleted' : c.open_session_id ? 'Open' : 'Closed') },
            { header: 'Opened at', value: (c) => (c.open_session_id ? c.opened_at : null), kind: 'date' },
            { header: 'Opened by', value: (c) => (c.open_session_id ? c.opened_by_name ?? null : null), width: 22 },
            { header: 'Gold in hand (g)', value: (c) => (c.gold_in_hand == null ? null : Number(c.gold_in_hand)), kind: 'gold', total: true },
            { header: 'Cash in hand (Rs)', value: (c) => (c.cash_in_hand == null ? null : Number(c.cash_in_hand)), kind: 'money', total: true },
          ]}
        />
        </div>
        <div className="gv-table-wrap gv-actions-single-row">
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
                    ? <input autoFocus aria-label={`New name for ${c.name}`} value={renameText} onChange={(e) => setRenameText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.closest('tr')?.querySelector<HTMLButtonElement>('button[data-action="confirm"]:not([disabled])')?.focus(); } }} style={{ padding: '0.4rem', border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)' }} />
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
                <td className="gv-num">{c.cash_in_hand !== null && c.cash_in_hand !== undefined ? Number(c.cash_in_hand).toLocaleString('en-PK', { minimumFractionDigits: 0, maximumFractionDigits: 0 }) : '—'}</td>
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
                      <ActionButton action="confirm" disabled={busy} onClick={() => {
                          if (renameText.trim() === '') { setError('Enter the counter name.'); return; }
                          setPendingConfirm({ title: 'Save counter name?', impact: `${c.name} (${branchName(c.branch_id)}) becomes “${renameText.trim()}”.`, confirmLabel: 'Save name', busyLabel: 'Saving…', run: () => void rename(c) });
                        }}>
                        
                        {busy ? <><VaultWheel size="sm" /> Saving…</> : 'Save name'}
                      </ActionButton>
                      <ActionButton action="cancel" onClick={() => setRenamingId(null)}>
                        
                        Cancel
                      </ActionButton>
                    </ActionStack>
                  ) : panelId === c.id && !c.open_session_id ? (
                    <div data-enter-chain onKeyDown={formEnterChain} style={{ minWidth: 'min(14rem, 70vw)', whiteSpace: 'normal' }}>
                      <NumericInput kind="gold" label="Opening gold in grams" autoFocus aria-label="Opening gold in grams" placeholder="Opening gold (g)" value={of.gold} onChange={(e) => setOpenForm((s) => ({ ...s, [c.id]: { ...of, gold: e.target.value } }))} style={{ ...panelInput, marginBottom: '0.45rem' }} />
                      <NumericInput kind="amount" label="Opening cash in rupees" aria-label="Opening cash in rupees" placeholder="Opening cash (Rs)" value={of.cash} onChange={(e) => setOpenForm((s) => ({ ...s, [c.id]: { ...of, cash: e.target.value } }))} style={{ ...panelInput, marginBottom: '0.45rem' }} />
                      <ActionStack>
                        <ActionButton action="openSession" disabled={busy} onClick={() => {
                          const numErrs = numericFieldErrors(); if (numErrs.length) { setError(numErrs.join(' ')); return; }
                          const g = of.gold.trim() === '' ? 0 : Number(of.gold);
                          const ca = of.cash.trim() === '' ? 0 : Number(of.cash);
                          setPendingConfirm({ title: 'Open this counter session?', impact: `${c.name} (${branchName(c.branch_id)}) opens with ${g.toFixed(3)} g gold and Rs ${ca.toLocaleString('en-PK')} cash.`, confirmLabel: 'Open session', busyLabel: 'Opening…', run: () => void open(c) });
                        }}>
                          
                          {busy ? <><VaultWheel size="sm" /> Opening…</> : 'Open session'}
                        </ActionButton>
                        <ActionButton action="cancel" onClick={() => setPanelId(null)}>
                          
                          Cancel
                        </ActionButton>
                      </ActionStack>
                    </div>
                  ) : panelId === c.id && c.open_session_id ? (
                    <div data-enter-chain onKeyDown={formEnterChain} style={{ minWidth: 'min(14rem, 70vw)', whiteSpace: 'normal' }}>
                      <NumericInput kind="gold" label="Counted gold in grams" autoFocus aria-label="Counted gold in grams" placeholder="Counted gold (g)" value={cf.gold} onChange={(e) => setCloseForm((s) => ({ ...s, [c.open_session_id!]: { ...cf, gold: e.target.value } }))} style={{ ...panelInput, marginBottom: '0.45rem' }} />
                      <NumericInput kind="amount" label="Counted cash in rupees" aria-label="Counted cash in rupees" placeholder="Counted cash (Rs)" value={cf.cash} onChange={(e) => setCloseForm((s) => ({ ...s, [c.open_session_id!]: { ...cf, cash: e.target.value } }))} style={{ ...panelInput, marginBottom: '0.45rem' }} />
                      <input aria-label="Difference note" placeholder="Difference note (if any)" value={cf.note} onChange={(e) => setCloseForm((s) => ({ ...s, [c.open_session_id!]: { ...cf, note: e.target.value } }))} style={{ ...panelInput, marginBottom: '0.45rem' }} />
                      <ActionStack>
                        <ActionButton action="closeSession" disabled={busy} onClick={() => {
                          const g = cf.gold.trim() === '' ? 0 : Number(cf.gold);
                          const ca = cf.cash.trim() === '' ? 0 : Number(cf.cash);
                          if (Number.isNaN(g)) { setError('The counted gold value is not a number.'); return; }
                          if (Number.isNaN(ca)) { setError('The counted cash value is not a number.'); return; }
                          if (g < 0) { setError('Counted gold cannot be negative.'); return; }
                          if (ca < 0) { setError('Counted cash cannot be negative.'); return; }
                          setPendingConfirm({
                            title: 'Close this counter session?',
                            impact: `${c.name} (${branchName(c.branch_id)}) — counted ${g.toFixed(3)} g gold and Rs ${ca.toLocaleString('en-PK', { minimumFractionDigits: 0, maximumFractionDigits: 0 })} cash${cf.note.trim() ? `, difference note: ${cf.note.trim()}` : ''}. In hand on record: ${c.gold_in_hand !== null && c.gold_in_hand !== undefined ? Number(c.gold_in_hand).toFixed(3) : '—'} g / Rs ${c.cash_in_hand !== null && c.cash_in_hand !== undefined ? Number(c.cash_in_hand).toLocaleString('en-PK', { minimumFractionDigits: 0, maximumFractionDigits: 0 }) : '—'}. The closed session then sits pending verification.`,
                            confirmLabel: 'Close session',
                            busyLabel: 'Closing…',
                            run: () => void close(c),
                          });
                        }}>
                          
                          {busy ? <><VaultWheel size="sm" /> Closing…</> : 'Close session'}
                        </ActionButton>
                        <ActionButton action="cancel" onClick={() => setPanelId(null)}>
                          
                          Cancel
                        </ActionButton>
                      </ActionStack>
                    </div>
                  ) : (
                    <>
                      <ActionButton action="details" onClick={() => setDetailsId(c.id)}>
                        
                        Details
                      </ActionButton>
                      {counterActions(c)}
                    </>
                  )}
                </td>
              </tr>
              </Fragment>
              );
            })}
          </tbody>
        </table>
        </div>
        </>
      )}

      <h2 style={{ margin: '1.5rem 0 0.75rem' }}>Party balance transfers</h2>
      <div className="gv-card" style={{ padding: '1rem', marginBottom: '1.25rem' }}>
        <form
          ref={tFormRef} noValidate data-enter-chain
          onSubmit={(e) => { e.preventDefault(); submitTransfer(); }}
          onKeyDown={(e) => {
            if (e.key === 'F2') { e.preventDefault(); submitTransfer(); }
            else if (e.key === 'Escape') {
              e.preventDefault();
              setTForm((f) => ({ ...f, partyId: '', gold: '', amount: '', note: '' }));
              setSenderBal(null);
              tFormRef.current?.querySelector<HTMLInputElement>('input')?.focus();
            } else formEnterChain(e);
          }}
          style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'end' }}
        >
          <div className="gv-field" style={{ marginBottom: 0, flex: '1 1 14rem', minWidth: 0 }}>
            <label>Party</label>
            <SearchSelect
              value={tForm.partyId}
              options={partyOpts.map(partyOption)}
              onChange={(id) => setTForm((f) => ({ ...f, partyId: id }))}
              placeholder="Search party"
              ariaLabel="Party"
            />
          </div>
          <div className="gv-field" style={{ marginBottom: 0, flex: '1 1 11rem', minWidth: 0 }}>
            <label>From counter</label>
            <SearchSelect
              value={tForm.fromCounterId}
              options={(liveCounters ?? []).map((c) => ({ id: c.id, label: c.name }))}
              onChange={(id) => setTForm((f) => ({ ...f, fromCounterId: id, toCounterId: f.toCounterId === id ? '' : f.toCounterId }))}
              placeholder="Sending counter"
              ariaLabel="From counter"
              disabled={!!myCounter?.counterId && !myCounter.mayUseAnyCounter}
              allowClear={false}
            />
          </div>
          <div className="gv-field" style={{ marginBottom: 0, flex: '1 1 11rem', minWidth: 0 }}>
            <label>To counter</label>
            <SearchSelect
              value={tForm.toCounterId}
              options={(liveCounters ?? [])
                .filter((c) => c.id !== tForm.fromCounterId)
                .filter((c) => {
                  const from = (liveCounters ?? []).find((x) => x.id === tForm.fromCounterId);
                  return !from || c.branch_id === from.branch_id;
                })
                .map((c) => ({ id: c.id, label: c.name }))}
              onChange={(id) => setTForm((f) => ({ ...f, toCounterId: id }))}
              placeholder="Receiving counter"
              ariaLabel="To counter"
            />
          </div>
          <div className="gv-field" style={{ marginBottom: 0, flex: '0 1 9rem', minWidth: 0 }}>
            <label>Gold (g)</label>
            <NumericInput kind="gold" label="Gold to transfer in grams" aria-label="Gold to transfer in grams" placeholder="0.000" value={tForm.gold} onChange={(e) => setTForm((f) => ({ ...f, gold: e.target.value }))} style={{ width: '100%' }} />
          </div>
          <div className="gv-field" style={{ marginBottom: 0, flex: '0 1 10rem', minWidth: 0 }}>
            <label>Amount (Rs)</label>
            <NumericInput kind="amount" label="Amount to transfer in rupees" aria-label="Amount to transfer in rupees" placeholder="0" value={tForm.amount} onChange={(e) => setTForm((f) => ({ ...f, amount: e.target.value }))} style={{ width: '100%' }} />
          </div>
          <div className="gv-field" style={{ marginBottom: 0, flex: '1 1 12rem', minWidth: 0 }}>
            <label>Note</label>
            <input value={tForm.note} onChange={(e) => setTForm((f) => ({ ...f, note: e.target.value }))} placeholder="Note (optional)" style={{ width: '100%' }} />
          </div>
          <button className="gv-btn" type="submit" data-gv-no-save-confirm="" disabled={busy} style={{ width: 'auto' }}>
            {busy ? <><VaultWheel size="sm" /> Working…</> : 'Send transfer request'}
          </button>
        </form>
        {tForm.partyId && tForm.fromCounterId && (
          <p style={{ margin: '0.75rem 0 0' }}>
            <span className="gv-muted">Balance at {counterNameOf(tForm.fromCounterId)}: </span>
            {senderBal
              ? <strong>{fmtGoldSigned(senderBal.gold)} / {fmtAmountSigned(senderBal.amount)}</strong>
              : <VaultWheel size="sm" />}
          </p>
        )}
      </div>

      <h3 style={{ margin: '0 0 0.75rem' }}>Pending approvals{transfers ? ` (${pendingTransfers.length})` : ''}</h3>
      {!transfers && <ListLoading />}
      {transfers && pendingTransfers.length === 0 && <ListEmpty>No pending balance transfers.</ListEmpty>}
      {transfers && pendingTransfers.length > 0 && (
        <div className="gv-table-wrap" style={{ marginBottom: '1.25rem' }}>
          <table className="gv-table" style={{ width: '100%' }}>
            <thead><tr><th>Document</th><th>Party</th><th>From → To</th><th className="gv-num">Gold</th><th className="gv-num">Amount</th><th>Requested</th><th>Action</th></tr></thead>
            <tbody>
              {pendingTransfers.map((t) => (
                <tr key={t.id}>
                  <td style={{ whiteSpace: 'nowrap' }}><strong>{t.company_doc_no ?? '—'}</strong><div className="gv-muted" style={{ fontSize: '0.82rem' }}>{t.branch_serial_no ?? ''}</div></td>
                  <td>{t.party_name}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>{t.from_counter_name} → {t.to_counter_name}</td>
                  <td className="gv-num" style={{ whiteSpace: 'nowrap' }}>{fmtGoldSigned(t.gold)}</td>
                  <td className="gv-num" style={{ whiteSpace: 'nowrap' }}>{fmtAmountSigned(t.amount)}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>{new Date(t.requested_at).toLocaleString()}{t.requested_by_name && <div className="gv-muted" style={{ fontSize: '0.82rem' }}>{t.requested_by_name}</div>}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <ActionButton action="details" onClick={() => setTDetailsId(t.id)}>Details</ActionButton>
                    {t.can_approve && (
                      <ActionButton action="approve" disabled={busy} onClick={() => setPendingConfirm({
                        title: 'Approve this balance transfer?',
                        impact: `${t.company_doc_no ?? ''} — ${t.party_name}: ${fmtGoldSigned(t.gold)} / ${fmtAmountSigned(t.amount)} moves from ${t.from_counter_name} to ${t.to_counter_name} now. Overall party balance does not change.`,
                        confirmLabel: 'Approve', busyLabel: 'Approving…',
                        run: () => void transferAction(t, 'approve'),
                      })}>Approve</ActionButton>
                    )}
                    {t.can_reject && (
                      <ActionButton action="reject" disabled={busy} onClick={() => { setTPanel({ id: t.id, mode: 'reject' }); setTReason(''); }}>Reject</ActionButton>
                    )}
                    {t.can_cancel && (
                      <ActionButton action="cancel" disabled={busy} onClick={() => { setTPanel({ id: t.id, mode: 'cancel' }); setTReason(''); }}>Cancel</ActionButton>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div style={{ display: 'flex', alignItems: 'baseline', gap: '0.75rem', flexWrap: 'wrap' }}>
        <h3 style={{ margin: '0 0 0.75rem' }}>Transfer history{transfers ? ` (${transfers.length})` : ''}</h3>
        <span style={{ flex: 1 }} />
        <ShowDeletedToggle
          showDeleted={showDeletedTransfers}
          noun="transfers"
          onToggle={() => {
            const next = !showDeletedTransfers;
            setShowDeletedTransfers(next);
            setTDetailsId(null);
            void loadTransfers(next);
          }}
        />
      </div>
      {transfers && transfers.length === 0 && <ListEmpty>{showDeletedTransfers ? 'No deleted transfers.' : 'No balance transfers yet.'}</ListEmpty>}
      {transfers && transfers.length > 0 && (
        <>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
            <div style={{ flex: '1 1 20rem', minWidth: 0 }}>
              <RecordPagerBar pager={pager3} noun="transfers" />
            </div>
            <ListExportButtons
              title={showDeletedTransfers ? 'Deleted party balance transfers' : 'Party balance transfer history'}
              pageKey="counters"
              rows={pager3.filteredRows}
              criteria={[pager3.query.trim() ? `Search: "${pager3.query.trim()}"` : '', showDeletedTransfers ? 'Deleted records' : ''].filter(Boolean).join(' · ') || undefined}
              columns={[
                { header: 'Document No', value: (t) => t.company_doc_no, width: 20 },
                { header: 'Branch Serial', value: (t) => t.branch_serial_no, width: 24 },
                { header: 'Party', value: (t) => t.party_name, width: 24 },
                { header: 'Branch', value: (t) => t.branch_name, width: 20 },
                { header: 'From counter', value: (t) => t.from_counter_name, width: 20 },
                { header: 'To counter', value: (t) => t.to_counter_name, width: 20 },
                { header: 'Gold (g, +due/-advance)', value: (t) => Number(t.gold), kind: 'gold' },
                { header: 'Amount (Rs, +due/-advance)', value: (t) => Number(t.amount), kind: 'money' },
                { header: 'Status', value: (t) => t.status, width: 14 },
                { header: 'Requested by', value: (t) => t.requested_by_name, width: 20 },
                { header: 'Requested at', value: (t) => t.requested_at, kind: 'date' },
                { header: 'Approved by', value: (t) => t.approved_by_name, width: 20 },
                { header: 'Approved at', value: (t) => t.approved_at, kind: 'date' },
                { header: 'Rejected by', value: (t) => t.rejected_by_name, width: 20 },
                { header: 'Rejected at', value: (t) => t.rejected_at, kind: 'date' },
                { header: 'Reject reason', value: (t) => t.reject_reason, width: 26 },
                { header: 'Cancelled by', value: (t) => t.cancelled_by_name, width: 20 },
                { header: 'Cancelled at', value: (t) => t.cancelled_at, kind: 'date' },
                { header: 'Cancel reason', value: (t) => t.cancel_reason, width: 26 },
                { header: 'Note', value: (t) => t.note, width: 26 },
              ]}
            />
          </div>
          <div className="gv-table-wrap">
            <table className="gv-table" style={{ width: '100%' }}>
              <thead><tr><th>Document</th><th>Party</th><th>From → To</th><th className="gv-num">Gold</th><th className="gv-num">Amount</th><th>Status</th><th>Requested</th><th>Action</th></tr></thead>
              <tbody>
                {pager3.pageRows.map((t) => (
                  <tr key={t.id}>
                    <td style={{ whiteSpace: 'nowrap' }}><strong>{t.company_doc_no ?? '—'}</strong><div className="gv-muted" style={{ fontSize: '0.82rem' }}>{t.branch_serial_no ?? ''}</div></td>
                    <td>{t.party_name}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>{t.from_counter_name} → {t.to_counter_name}</td>
                    <td className="gv-num" style={{ whiteSpace: 'nowrap' }}>{fmtGoldSigned(t.gold)}</td>
                    <td className="gv-num" style={{ whiteSpace: 'nowrap' }}>{fmtAmountSigned(t.amount)}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>{transferStatusBadge(t)}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>{new Date(t.requested_at).toLocaleString()}{t.requested_by_name && <div className="gv-muted" style={{ fontSize: '0.82rem' }}>{t.requested_by_name}</div>}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <ActionButton action="details" onClick={() => setTDetailsId(t.id)}>Details</ActionButton>
                      {!showDeletedTransfers && t.can_cancel && (
                        <ActionButton action="cancel" disabled={busy} onClick={() => { setTPanel({ id: t.id, mode: 'cancel' }); setTReason(''); }}>Cancel</ActionButton>
                      )}
                      {!showDeletedTransfers && t.can_delete && (
                        <ActionButton action="delete" disabled={busy} onClick={() => { setTPanel({ id: t.id, mode: 'delete' }); setTReason(''); }}>Delete</ActionButton>
                      )}
                      {showDeletedTransfers && (
                        <ActionButton action="restore" disabled={busy} onClick={() => setTRestoring(t)}>Restore</ActionButton>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      <CounterStockTransfers
        counters={liveCounters ?? []}
        myCounterId={myCounter?.counterId ?? null}
        mayUseAnyCounter={!!myCounter?.mayUseAnyCounter}
      />

      <h2 style={{ margin: '1.5rem 0 0.75rem' }}>Sessions</h2>
      {(!error || sessions) && <SummaryStrip items={sessionSummary} loading={!sessions} />}
      {!sessions && <ListLoading />}
      {sessions && sessions.length === 0 && <ListEmpty>No sessions yet.</ListEmpty>}
      {sessions && sessions.length > 0 && (
        <>
<div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
        <div style={{ flex: '1 1 20rem', minWidth: 0 }}>
        <RecordPagerBar pager={pager2} noun="sessions" />
        </div>
        <ListExportButtons
          title="Counter sessions"
          rows={pager2.filteredRows}
          criteria={pager2.query.trim() ? `Search: "${pager2.query.trim()}"` : undefined}
          columns={[
            { header: 'Counter', value: (s) => s.counter_name, width: 24 },
            { header: 'Branch', value: (s) => branchName(s.branch_id), width: 24 },
            { header: 'Status', value: (s) => (s.state === 'open' ? 'Open' : s.state === 'pending_verification' ? 'Pending verification' : 'Verified'), width: 22 },
            { header: 'Opened', value: (s) => s.opened_at, kind: 'date' },
            { header: 'Opened by', value: (s) => s.opened_by_name, width: 22 },
            { header: 'Opening gold (g)', value: (s) => Number(s.opening_gold), kind: 'gold' },
            { header: 'Opening cash (Rs)', value: (s) => Number(s.opening_cash), kind: 'money' },
            { header: 'Counted gold (g)', value: (s) => (s.closed_at && s.counted_gold != null ? Number(s.counted_gold) : null), kind: 'gold' },
            { header: 'Counted cash (Rs)', value: (s) => (s.closed_at && s.counted_cash != null ? Number(s.counted_cash) : null), kind: 'money' },
          ]}
        />
        </div>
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
                    <div data-enter-chain onKeyDown={formEnterChain} style={{ minWidth: 'min(14rem, 70vw)', whiteSpace: 'normal' }}>
                      <input autoFocus aria-label="Verify note" placeholder="Verify note (optional)" value={vf.note} onChange={(e) => setVerifyForm((st) => ({ ...st, [s.id]: { ...vf, note: e.target.value } }))} style={{ ...panelInput, marginBottom: '0.45rem' }} />
                      <input aria-label="Reject reason" placeholder="Reject reason (required to reject)" value={vf.reason} onChange={(e) => setVerifyForm((st) => ({ ...st, [s.id]: { ...vf, reason: e.target.value } }))} style={{ ...panelInput, marginBottom: '0.45rem' }} />
                      <ActionStack>
                        <ActionButton action="verify" disabled={busy} onClick={() => setPendingConfirm({
                          title: 'Verify this counter session?',
                          impact: `${s.counter_name} (${branchName(s.branch_id)}) — opened ${new Date(s.opened_at).toLocaleString()}${s.opened_by_name ? ` by ${s.opened_by_name}` : ''}, counted ${Number(s.counted_gold).toFixed(3)} g gold and Rs ${Number(s.counted_cash).toLocaleString('en-PK', { minimumFractionDigits: 0, maximumFractionDigits: 0 })} cash${s.difference_note ? `, difference note: ${s.difference_note}` : ''}${vf.note.trim() ? `. Verify note: ${vf.note.trim()}` : ''}.`,
                          confirmLabel: 'Verify',
                          busyLabel: 'Working…',
                          run: () => void verify(s),
                        })}>
                          
                          {busy ? <><VaultWheel size="sm" /> Working…</> : 'Verify'}
                        </ActionButton>
                        <ActionButton action="reject" disabled={busy} onClick={() => {
                          if (vf.reason.trim().length < 3) { setError('A reject reason of at least 3 characters is required.'); return; }
                          setPendingConfirm({
                            title: 'Reject this verification?',
                            impact: `${s.counter_name} (${branchName(s.branch_id)}) — counted ${Number(s.counted_gold).toFixed(3)} g gold and Rs ${Number(s.counted_cash).toLocaleString('en-PK', { minimumFractionDigits: 0, maximumFractionDigits: 0 })} cash. Rejecting re-opens the session. Reason: ${vf.reason.trim()}`,
                            confirmLabel: 'Reject — re-open session',
                            busyLabel: 'Working…',
                            run: () => void rejectVerification(s),
                          });
                        }}>
                          
                          Reject — re-open session
                        </ActionButton>
                        <ActionButton action="cancel" onClick={() => setPanelId(null)}>
                          
                          Cancel
                        </ActionButton>
                      </ActionStack>
                    </div>
                  ) : (
                    <>
                      <ActionButton action="details" onClick={() => setDetailsId(s.id)}>
                        
                        Details
                      </ActionButton>
                      {sessionActions(s)}
                    </>
                  )}
                </td>
              </tr>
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

      {detailsCounter && (
        <DetailsDialog
          title={detailsCounter.name}
          badge={showDeleted
            ? <DeletedBadge />
            : detailsCounter.open_session_id
              ? <ToneBadge tone="ok">Open</ToneBadge>
              : <ToneBadge tone="muted">Closed</ToneBadge>}
          onClose={() => setDetailsId(null)}
          actions={counterActions(detailsCounter)}
        >
          <div style={{ display: 'flex', gap: '0.5rem 1.25rem', flexWrap: 'wrap' }}>
            <span><span className="gv-muted">Counter: </span>{detailsCounter.name}</span>
            <span><span className="gv-muted">Branch: </span>{branchName(detailsCounter.branch_id)}</span>
            <span><span className="gv-muted">Session: </span>{showDeleted ? 'Deleted' : detailsCounter.open_session_id ? `Open since ${new Date(detailsCounter.opened_at!).toLocaleString()}${detailsCounter.opened_by_name ? ` by ${detailsCounter.opened_by_name}` : ''}` : 'Closed'}</span>
            {detailsCounter.open_session_id && (
              <>
                <span><span className="gv-muted">Opening: </span>{Number(detailsCounter.opening_gold).toFixed(3)} g / Rs {Number(detailsCounter.opening_cash).toLocaleString('en-PK')}</span>
                <span><span className="gv-muted">In hand: </span>{detailsCounter.gold_in_hand !== null && detailsCounter.gold_in_hand !== undefined ? Number(detailsCounter.gold_in_hand).toFixed(3) : '—'} g / Rs {detailsCounter.cash_in_hand !== null && detailsCounter.cash_in_hand !== undefined ? Number(detailsCounter.cash_in_hand).toLocaleString('en-PK', { minimumFractionDigits: 0, maximumFractionDigits: 0 }) : '—'}</span>
              </>
            )}
            {!showDeleted && !detailsCounter.open_session_id && !detailsCounter.i_may_open && <span className="gv-muted">You are not assigned to this counter.</span>}
            {showDeleted && detailsCounter.delete_reason && <span><span className="gv-muted">Delete reason: </span>{detailsCounter.delete_reason}</span>}
          </div>
        </DetailsDialog>
      )}
      {detailsSession && (
        <DetailsDialog
          title={detailsSession.counter_name}
          badge={stateBadge(detailsSession)}
          onClose={() => setDetailsId(null)}
          actions={sessionActions(detailsSession)}
        >
          <div style={{ display: 'flex', gap: '0.5rem 1.25rem', flexWrap: 'wrap' }}>
            <span><span className="gv-muted">Counter: </span>{detailsSession.counter_name}</span>
            <span><span className="gv-muted">Branch: </span>{branchName(detailsSession.branch_id)}</span>
            <span><span className="gv-muted">Opened: </span>{new Date(detailsSession.opened_at).toLocaleString()}{detailsSession.opened_by_name ? ` by ${detailsSession.opened_by_name}` : ''}</span>
            <span><span className="gv-muted">Opening: </span>{Number(detailsSession.opening_gold).toFixed(3)} g / Rs {Number(detailsSession.opening_cash).toLocaleString('en-PK')}</span>
            {detailsSession.closed_at && <span><span className="gv-muted">Closed: </span>{new Date(detailsSession.closed_at).toLocaleString()}{detailsSession.closed_by_name ? ` by ${detailsSession.closed_by_name}` : ''} — counted {Number(detailsSession.counted_gold).toFixed(3)} g / Rs {Number(detailsSession.counted_cash).toLocaleString('en-PK')}{detailsSession.difference_note ? ` — ${detailsSession.difference_note}` : ''}</span>}
            {detailsSession.state === 'verified' && <span><span className="gv-muted">Verified: </span>{new Date(detailsSession.verified_at!).toLocaleString()}{detailsSession.verified_by_name ? ` by ${detailsSession.verified_by_name}` : ''}{detailsSession.verify_note ? ` — ${detailsSession.verify_note}` : ''}</span>}
          </div>
        </DetailsDialog>
      )}

      {(() => {
        const t = tDetailsId ? (transfers ?? []).find((x) => x.id === tDetailsId) ?? null : null;
        if (!t) return null;
        return (
          <DetailsDialog
            title={`${t.company_doc_no ?? 'Balance transfer'} — ${t.party_name}`}
            badge={transferStatusBadge(t)}
            onClose={() => setTDetailsId(null)}
            actions={(
              <>
                {!showDeletedTransfers && t.can_approve && (
                  <ActionButton action="approve" disabled={busy} onClick={() => setPendingConfirm({
                    title: 'Approve this balance transfer?',
                    impact: `${t.company_doc_no ?? ''} — ${t.party_name}: ${fmtGoldSigned(t.gold)} / ${fmtAmountSigned(t.amount)} moves from ${t.from_counter_name} to ${t.to_counter_name} now. Overall party balance does not change.`,
                    confirmLabel: 'Approve', busyLabel: 'Approving…',
                    run: () => void transferAction(t, 'approve'),
                  })}>Approve</ActionButton>
                )}
                {!showDeletedTransfers && t.can_reject && (
                  <ActionButton action="reject" disabled={busy} onClick={() => { setTPanel({ id: t.id, mode: 'reject' }); setTReason(''); }}>Reject</ActionButton>
                )}
                {!showDeletedTransfers && t.can_cancel && (
                  <ActionButton action="cancel" disabled={busy} onClick={() => { setTPanel({ id: t.id, mode: 'cancel' }); setTReason(''); }}>Cancel</ActionButton>
                )}
                {!showDeletedTransfers && t.can_delete && (
                  <ActionButton action="delete" disabled={busy} onClick={() => { setTPanel({ id: t.id, mode: 'delete' }); setTReason(''); }}>Delete</ActionButton>
                )}
                {showDeletedTransfers && (
                  <ActionButton action="restore" disabled={busy} onClick={() => setTRestoring(t)}>Restore</ActionButton>
                )}
              </>
            )}
          >
            <div style={{ display: 'flex', gap: '0.5rem 1.25rem', flexWrap: 'wrap' }}>
              <span><span className="gv-muted">Document: </span>{t.company_doc_no ?? '—'} / {t.branch_serial_no ?? '—'}</span>
              <span><span className="gv-muted">Party: </span>{t.party_name}</span>
              <span><span className="gv-muted">Branch: </span>{t.branch_name}</span>
              <span><span className="gv-muted">From: </span>{t.from_counter_name}</span>
              <span><span className="gv-muted">To: </span>{t.to_counter_name}</span>
              <span><span className="gv-muted">Gold: </span>{fmtGoldSigned(t.gold)}</span>
              <span><span className="gv-muted">Amount: </span>{fmtAmountSigned(t.amount)}</span>
              <span><span className="gv-muted">Requested: </span>{new Date(t.requested_at).toLocaleString()}{t.requested_by_name ? ` by ${t.requested_by_name}` : ''}</span>
              {t.approved_at && <span><span className="gv-muted">Approved: </span>{new Date(t.approved_at).toLocaleString()}{t.approved_by_name ? ` by ${t.approved_by_name}` : ''}</span>}
              {t.rejected_at && <span><span className="gv-muted">Rejected: </span>{new Date(t.rejected_at).toLocaleString()}{t.rejected_by_name ? ` by ${t.rejected_by_name}` : ''}{t.reject_reason ? ` — ${t.reject_reason}` : ''}</span>}
              {t.cancelled_at && <span><span className="gv-muted">Cancelled: </span>{new Date(t.cancelled_at).toLocaleString()}{t.cancelled_by_name ? ` by ${t.cancelled_by_name}` : ''}{t.cancel_reason ? ` — ${t.cancel_reason}` : ''}</span>}
              {t.note && <span><span className="gv-muted">Note: </span>{t.note}</span>}
              {showDeletedTransfers && t.delete_reason && <span><span className="gv-muted">Delete reason: </span>{t.delete_reason}</span>}
            </div>
          </DetailsDialog>
        );
      })()}
      {tPanel && (() => {
        const t = (transfers ?? []).find((x) => x.id === tPanel.id) ?? null;
        if (!t) return null;
        const mode = tPanel.mode;
        return (
          <InlineDeleteConfirm
            title={mode === 'reject' ? 'Reject this balance transfer?' : mode === 'cancel' ? 'Cancel this balance transfer?' : 'Delete this balance transfer?'}
            impact={`${t.company_doc_no ?? ''} — ${t.party_name}: ${fmtGoldSigned(t.gold)} / ${fmtAmountSigned(t.amount)} from ${t.from_counter_name} to ${t.to_counter_name}. The balance stays at ${t.from_counter_name}.`}
            reason={tReason}
            onReasonChange={setTReason}
            onConfirm={() => {
              if (mode !== 'cancel' && tReason.trim().length < 3) {
                setError(`A ${mode} reason of at least 3 characters is required.`); return;
              }
              void transferAction(t, mode, tReason.trim() || undefined);
            }}
            onCancel={() => { setTPanel(null); setTReason(''); }}
            busy={busy}
            confirmLabel={mode === 'reject' ? 'Reject transfer' : mode === 'cancel' ? 'Cancel transfer' : 'Delete transfer'}
            busyLabel="Working…"
            reasonLabel={`Reason for ${mode === 'reject' ? 'rejecting' : mode === 'cancel' ? 'cancelling' : 'deleting'} ${t.company_doc_no ?? 'transfer'}`}
            reasonPlaceholder={mode === 'cancel' ? 'Reason (optional)' : 'Reason (required)'}
          />
        );
      })()}
      {tRestoring && (
        <ConfirmAction
          title="Restore this balance transfer?"
          impact={`${tRestoring.company_doc_no ?? ''} — ${tRestoring.party_name}: ${fmtGoldSigned(tRestoring.gold)} / ${fmtAmountSigned(tRestoring.amount)} from ${tRestoring.from_counter_name} to ${tRestoring.to_counter_name} returns to the transfer history as ${tRestoring.status}.`}
          confirmLabel="Restore"
          busyLabel="Restoring…"
          busy={busy}
          onConfirm={() => void transferAction(tRestoring, 'restore')}
          onCancel={() => setTRestoring(null)}
        />
      )}
      {restoring && (
        <ConfirmAction
          title="Restore this counter?"
          impact={`${restoring.name} (${branchName(restoring.branch_id)}) returns to the counter list. Session history stays on record.`}
          confirmLabel="Restore"
          busyLabel="Restoring…"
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
          busy={busy}
          onConfirm={() => { const run = pendingConfirm.run; setPendingConfirm(null); run(); }}
          onCancel={() => setPendingConfirm(null)}
        />
      )}
    </div>
  );
}
