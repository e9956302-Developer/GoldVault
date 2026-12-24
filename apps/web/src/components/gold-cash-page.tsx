'use client';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { NoCounterSessionText } from '@/components/no-counter-session';
import { NO_BRANCH_MESSAGE, preferredBranchId, type MeBranchInfo } from '@/lib/assigned-branch';
import { adoptVisitFromQuery } from '@/components/visit-bar';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';
import { ListExportButtons } from '@/components/list-export-buttons';
import { usePageShortcuts } from '@/components/use-page-shortcuts';
import { ShortcutStrip } from '@/components/shortcut-strip';
import { EmployeeGuide, useExistingShortcuts } from '@/components/employee-shortcuts';
import {
  ActionButton, ActionStack, ConfirmAction, ConfirmDialog, DeletedBadge, DetailsDialog,
  InlineDeleteConfirm, ListEmpty, ListLoading,
  ShowDeletedToggle, ToneBadge,
} from '@/components/record-actions';
import { RecordTabs, type RecordTabKey } from '@/components/record-tabs';
import { SummaryStrip } from '@/components/summary-strip';
import { PrintButton } from '@/components/print-button';
import { NumericInput } from '@/components/numeric-input';
import { SearchSelect } from '@/components/search-select';
import { numericFieldErrors } from '@/lib/numeric';
import { usePartyBalance } from '@/components/use-party-balance';
import { PartyBalancePanel } from '@/components/party-balance-panel';
import { VaultWheel, WaitState } from '@/components/vault-wheel';

// Gold/Cash Receive and Gold/Cash Payment are separate pages (owner,
// 16 Dec 2026) sharing this direction-fixed component: the page fixes
// the kind, there is no direction toggle, lists filter by that kind,
// and action rights are gold_cash.receive.* / gold_cash.payment.*.
// (spec sections 4/5A; conversion decision 21).
// Documents are header-only: two gold/cash legs plus an optional conversion
// (the ONLY place gold<->cash conversion exists). Balance convention:
// positive = the party owes the shop. A RECEIVE reduces what the party owes;
// a PAYMENT increases it. Posted documents are never edited — correction is
// the paired Return (GRR/GPR), which posts the exact inverse of the original's
// recorded deltas. The balance preview below mirrors the server formula
// (posting/gold-cash.formula.ts), including its sign-flip quirk, and is
// labelled a preview — the server's posted deltas are what count.

interface Branch { id: string; name: string; code: string; is_opened: boolean }
interface PartyOpt { id: string; name: string; mobile: string | null }
interface CounterRow { id: string; branch_id: string; name: string; open_session_id: string | null; opened_at: string | null; i_may_open?: boolean }

interface DocRow {
  id: string;
  kind: 'receive' | 'payment';
  party_id: string;
  party_name: string;
  company_doc_no: string | null;
  branch_serial_no: string | null;
  doc_date: string;
  status: string;
  gold_1: string; amount_1: string; gold_2: string; amount_2: string;
  conv_type: number;
  gold_convert: string; amount_convert: string;
  is_return: boolean;
  original_document_id: string | null;
  deleted_at?: string | null;
  delete_reason?: string | null;
}
interface DocDetail extends DocRow {
  branch_id: string;
  counter_session_id: string | null;
  narration: string | null;
  posted_gold_delta: string | null;
  posted_amount_delta: string | null;
}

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

const selectStyle: React.CSSProperties = { padding: '0.55rem 0.7rem', border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)', width: '100%', background: 'var(--gv-surface)' };

function fmtDate(s: string | null | undefined): string {
  if (!s) return '—';
  const d = new Date(`${String(s).slice(0, 10)}T00:00:00`);
  return Number.isNaN(d.getTime()) ? String(s).slice(0, 10) : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}
function fmtGold(v: string | number): string {
  return Number(v).toLocaleString('en-PK', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
}
function fmtRs(v: string | number): string {
  return Number(v).toLocaleString('en-PK', { minimumFractionDigits: 0, maximumFractionDigits: 0 });
}
function today(): string {
  return new Date().toLocaleDateString('en-CA');
}
function parseNum(v: string): number | null {
  const t = v.trim();
  if (t === '') return null;
  return Number(t);
}

/** Mirror of the server posting formula — preview only. */
function previewDeltas(
  kind: 'receive' | 'payment',
  gold1: number, amount1: number, gold2: number, amount2: number,
  convType: number, goldConvert: number, amountConvert: number,
  oldGold: number, oldAmount: number,
): { dGold: number; dAmount: number } {
  const legGold = gold1 + gold2;
  const legAmount = amount1 + amount2;
  const s = (v: number) => (kind === 'receive' ? -v : v);
  if (convType === 2) {
    let gc = goldConvert; let ac = amountConvert;
    if (oldGold < 0) { gc = -gc; ac = -ac; }
    return { dGold: s(legGold) - gc, dAmount: s(legAmount) + ac };
  }
  if (convType === 3) {
    let gc = goldConvert; let ac = amountConvert;
    if (oldAmount < 0) { gc = -gc; ac = -ac; }
    return { dGold: s(legGold) + gc, dAmount: s(legAmount) - ac };
  }
  return { dGold: s(legGold), dAmount: s(legAmount) };
}

const KIND_LABEL = { receive: 'Receive (GR)', payment: 'Payment (GP)' } as const;

export type GoldCashKind = 'receive' | 'payment';

/** Direction grant: own gold_cash.<kind>.* right, or a legacy
 *  gold_cash.* right from before the split (existing holders keep
 *  both until seeded/revoked). A use/view revoke hides the page.
 *  Owner '*' is management-only — never an operations grant. */
export function hasGoldCashDirection(
  rights: string[] | null | undefined,
  revokedRights: string[] | null | undefined,
  kind: GoldCashKind,
): boolean {
  if (!rights || rights.includes('*')) return false;
  const revoked = revokedRights ?? [];
  if (revoked.includes(`gold_cash.${kind}.use`) || revoked.includes(`gold_cash.${kind}.view`)) return false;
  if (rights.some((k) => k.startsWith(`gold_cash.${kind}.`))) return true;
  return rights.some((k) => k.startsWith('gold_cash.')
    && !k.startsWith('gold_cash.receive.') && !k.startsWith('gold_cash.payment.'));
}

export function GoldCashPage({ kind }: { kind: GoldCashKind }) {
  const { markPickerInvalid, pickerError, pickerErrorKeys } = usePickerInvalid();
  const isReceive = kind === 'receive';
  const pageKey = `gold_cash.${kind}`;
  const kindName = isReceive ? 'Receive' : 'Payment';
  // Settlement naming follows the direction (Gold Cast standard):
  // Receive -> Received Amount/Gold, Payment -> Paid Amount/Gold.
  const dirWord = isReceive ? 'Received' : 'Paid';
  const kindPlural = isReceive ? 'Receives' : 'Payments';
  const [branches, setBranches] = useState<Branch[]>([]);
  const [parties, setParties] = useState<PartyOpt[]>([]);
  const [counters, setCounters] = useState<CounterRow[]>([]);
  const [docs, setDocs] = useState<DocRow[] | null>(null);
  const [deletedDocs, setDeletedDocs] = useState<DocRow[] | null>(null);
  const [statusFilter, setStatusFilter] = useState('');
  const [showDeleted, setShowDeleted] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const [tab, setTab] = useState<RecordTabKey>('create');

  // form state (preserved across tab switches)
  const [editingId, setEditingId] = useState<string | null>(null);
  const [fBranchId, setFBranchId] = useState('');
  const fKind = kind; // direction fixed by the page — no toggle
  const [fPartyId, setFPartyId] = useState('');
  // Visit Add Entry deep link: prefill party + adopt active visit.
  useEffect(() => { const pid = adoptVisitFromQuery(); if (pid) { setFPartyId(pid); } }, []);
  const [fDate, setFDate] = useState(today());
  const [fGold1, setFGold1] = useState('');
  const [fAmount1, setFAmount1] = useState('');
  const [fGold2, setFGold2] = useState('');
  const [fAmount2, setFAmount2] = useState('');
  const [fConvType, setFConvType] = useState(1);
  const [fGoldConvert, setFGoldConvert] = useState('');
  const [fAmountConvert, setFAmountConvert] = useState('');
  const [fSessionId, setFSessionId] = useState('');
  const [fNarration, setFNarration] = useState('');

  // view / confirm state
  const [view, setView] = useState<DocDetail | null>(null);
  const [detailsId, setDetailsId] = useState<string | null>(null);
  const [postConfirm, setPostConfirm] = useState<DocRow | null>(null);
  const [restoring, setRestoring] = useState<DocRow | null>(null);
  const [returnFor, setReturnFor] = useState<DocDetail | null>(null);
  const [returnDate, setReturnDate] = useState(today());
  const [returnSessionId, setReturnSessionId] = useState('');
  const [returnNarration, setReturnNarration] = useState('');
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteReason, setDeleteReason] = useState('');

  const fail = useCallback((msg: string) => { setNotice(''); setError(msg); }, []);
  const notify = useCallback((msg: string) => { setError(''); setNotice(msg); }, []);

  const loadDocs = useCallback(async () => {
    try {
      const params = new URLSearchParams({ kind });
      if (statusFilter) params.set('status', statusFilter);
      const qs = params.toString();
      setDocs(await api<DocRow[]>(`/gold-cash${qs ? `?${qs}` : ''}`));
    } catch (err: any) { fail(err.message); }
  }, [kind, statusFilter, fail]);

  const loadDeleted = useCallback(async () => {
    try {
      const params = new URLSearchParams({ deleted: '1', kind });
      setDeletedDocs(await api<DocRow[]>(`/gold-cash?${params.toString()}`));
    } catch (err: any) { fail(err.message); }
  }, [kind, fail]);

  useEffect(() => { loadDocs(); }, [loadDocs]);
  useEffect(() => { if (showDeleted) loadDeleted(); }, [showDeleted, loadDeleted]);

  useEffect(() => {
    (async () => {
      try {
        const profile = await api<{ branches: Branch[] }>('/company/profile');
        setBranches(profile.branches);
        // Default to the resolved/primary ASSIGNED branch, not simply
        // the first company branch (Manager assigned elsewhere).
        const me = await api<MeBranchInfo>('/auth/me').catch(() => null);
        const preferred = preferredBranchId(me, profile.branches);
        if (preferred) setFBranchId((cur) => cur || preferred);
      } catch (err: any) { fail(err.message); }
      try { setParties(await api<PartyOpt[]>('/parties?picker=1&limit=200')); } catch (err: any) { (/Missing right/.test(err.message ?? '') ? undefined : fail(err.message)); }
      try { setCounters(await api<CounterRow[]>('/counters?picker=1')); } catch (err: any) { (/Missing right/.test(err.message ?? '') ? undefined : fail(err.message)); }
    })();
  }, [fail]);

  const reload = useCallback(async () => {
    await loadDocs();
    if (showDeleted) await loadDeleted();
    try { setParties(await api<PartyOpt[]>('/parties?picker=1&limit=200')); } catch { /* keep stale picker on a refresh hiccup */ }
    try { setCounters(await api<CounterRow[]>('/counters?picker=1')); } catch { /* same */ }
  }, [loadDocs, loadDeleted, showDeleted]);

  const partyById = useMemo(() => new Map(parties.map((p) => [p.id, p])), [parties]);
  const shownDocs = showDeleted ? deletedDocs : docs;
  const docsPager = useRecordPager(shownDocs ?? []);
  const selectedParty = fPartyId ? partyById.get(fPartyId) : undefined;
  const partyBalance = usePartyBalance(fPartyId, fSessionId);

  // Session picker (Lane D): a plain employee sees only their
  // assigned counter's session (i_may_open); a Manager sees all.
  const openSessionsFor = useCallback((branchId: string) =>
    counters.filter((c) => c.branch_id === branchId && c.open_session_id && c.i_may_open), [counters]);

  // For edit, the branch comes from the document being edited; keep it in state:
  const [editBranchId, setEditBranchId] = useState('');
  const effectiveBranchId = editingId ? editBranchId : fBranchId;
  const effectiveSessions = openSessionsFor(effectiveBranchId);

  const preview = useMemo(() => {
    if (!selectedParty || !partyBalance) return null;
    const g1 = parseNum(fGold1); const a1 = parseNum(fAmount1);
    const g2 = parseNum(fGold2); const a2 = parseNum(fAmount2);
    const gc = parseNum(fGoldConvert); const ac = parseNum(fAmountConvert);
    if ([g1, a1, g2, a2, gc, ac].some((v) => v !== null && Number.isNaN(v))) return null;
    const oldGold = Number(partyBalance.gold_balance);
    const oldAmount = Number(partyBalance.amount_balance);
    const d = previewDeltas(fKind, g1 ?? 0, a1 ?? 0, g2 ?? 0, a2 ?? 0, fConvType, gc ?? 0, ac ?? 0, oldGold, oldAmount);
    return { oldGold, oldAmount, ...d, newGold: oldGold + d.dGold, newAmount: oldAmount + d.dAmount };
  }, [selectedParty, partyBalance, fKind, fGold1, fAmount1, fGold2, fAmount2, fConvType, fGoldConvert, fAmountConvert]);

  // Compact Balance / Expected panel (Gold Cast standard): always
  // visible above the settlement legs, zeros with no party selected;
  // Expected is the previewed post-posting balance.
  const balanceView = {
    curGold: selectedParty && partyBalance ? Number(partyBalance.gold_balance) : 0,
    curAmount: selectedParty && partyBalance ? Number(partyBalance.amount_balance) : 0,
    updGold: preview ? preview.newGold : (selectedParty && partyBalance ? Number(partyBalance.gold_balance) : 0),
    updAmount: preview ? preview.newAmount : (selectedParty && partyBalance ? Number(partyBalance.amount_balance) : 0),
  };
  function balanceColor(v: number): string {
    if (v > 0) return 'var(--gv-danger)';
    if (v < 0) return 'var(--gv-ok)';
    return 'var(--gv-ink)';
  }

  function resetForm() {
    setEditingId(null); setEditBranchId('');
    setFPartyId(''); setFDate(today());
    setFGold1(''); setFAmount1(''); setFGold2(''); setFAmount2('');
    setFConvType(1); setFGoldConvert(''); setFAmountConvert('');
    setFSessionId(''); setFNarration('');
  }

  async function openEdit(doc: DocRow) {
    setDetailsId(null);
    fail(''); setNotice('');
    try {
      const d = await api<DocDetail>(`/gold-cash/${doc.id}`);
      setEditingId(d.id); setEditBranchId(d.branch_id);
      setFPartyId(d.party_id); setFDate(String(d.doc_date).slice(0, 10));
      setFGold1(String(d.gold_1)); setFAmount1(String(d.amount_1));
      setFGold2(String(d.gold_2)); setFAmount2(String(d.amount_2));
      setFConvType(d.conv_type);
      setFGoldConvert(String(d.gold_convert)); setFAmountConvert(String(d.amount_convert));
      setFSessionId(d.counter_session_id ?? ''); setFNarration(d.narration ?? '');
      setTab('create'); setView(null); setPostConfirm(null); setReturnFor(null);
    } catch (err: any) { fail(err.message); }
  }

  async function toggleDetails(doc: DocRow) {
    setDetailsId(doc.id);
    if (showDeleted) return;
    fail('');
    try {
      setView(await api<DocDetail>(`/gold-cash/${doc.id}`));
      setPostConfirm(null); setReturnFor(null);
    } catch (err: any) { fail(err.message); }
  }

  async function openReturn(doc: DocRow) {
    fail(''); setNotice('');
    try {
      const d = await api<DocDetail>(`/gold-cash/${doc.id}`);
      setReturnFor(d);
      setReturnDate(today());
      setReturnSessionId('');
      setReturnNarration('');
      setDetailsId(null); setPostConfirm(null);
    } catch (err: any) { fail(err.message); }
  }

  function validateForm(): Record<string, unknown> | null {
    { const numErrs = numericFieldErrors(); if (numErrs.length) { fail(numErrs.join(' ')); return null; } }
    if (pickerErrorKeys(['form:party', ...(effectiveSessions.length > 0 ? ['form:session'] : [])])) { fail('A search field has typed text that is not selected from the list. Select it from the list, or clear it, before saving.'); return null; }
    if (!editingId && !fBranchId) { fail(NO_BRANCH_MESSAGE); return null; }
    if (!fPartyId) { fail('Choose the party.'); return null; }
    if (!fDate) { fail('Choose the document date.'); return null; }
    if (fDate > today()) { fail('The document date cannot be in the future.'); return null; }
    const nums: Record<string, number | null> = {
      gold1: parseNum(fGold1), amount1: parseNum(fAmount1), gold2: parseNum(fGold2), amount2: parseNum(fAmount2),
      goldConvert: parseNum(fGoldConvert), amountConvert: parseNum(fAmountConvert),
    };
    for (const [k, v] of Object.entries(nums)) {
      if (v !== null && Number.isNaN(v)) { fail(`The ${k} value is not a number.`); return null; }
    }
    for (const [label, v] of [[`${dirWord} Gold — leg 1`, nums.gold1], [`${dirWord} Amount — leg 1`, nums.amount1], [`${dirWord} Gold — leg 2`, nums.gold2], [`${dirWord} Amount — leg 2`, nums.amount2]] as const) {
      if (v !== null && v < 0) { fail(`The ${label} value cannot be negative.`); return null; }
    }
    const legGold = (nums.gold1 ?? 0) + (nums.gold2 ?? 0);
    const legAmount = (nums.amount1 ?? 0) + (nums.amount2 ?? 0);
    if (legGold === 0 && legAmount === 0 && fConvType === 1) {
      fail('Enter at least one gold or cash leg — an empty document settles nothing.');
      return null;
    }
    if (fConvType !== 1 && ((nums.goldConvert ?? 0) <= 0 || (nums.amountConvert ?? 0) <= 0)) {
      fail('A conversion needs both the gold converted and the amount converted — together they set the rate.');
      return null;
    }
    const body: Record<string, unknown> = {
      partyId: fPartyId,
      docDate: fDate,
      gold1: String(nums.gold1 ?? 0), amount1: String(nums.amount1 ?? 0),
      gold2: String(nums.gold2 ?? 0), amount2: String(nums.amount2 ?? 0),
      convType: fConvType,
      goldConvert: fConvType === 1 ? '0' : String(nums.goldConvert ?? 0),
      amountConvert: fConvType === 1 ? '0' : String(nums.amountConvert ?? 0),
      counterSessionId: fSessionId || undefined,
      narration: fNarration.trim() || undefined,
    };
    if (!editingId) { body.branchId = fBranchId; body.kind = fKind; }
    return body;
  }

  async function saveDraft(e: React.FormEvent) {
    e.preventDefault();
    const body = validateForm();
    if (!body) return;
    setBusy(true); fail(''); setNotice('');
    try {
      if (editingId) {
        await api(`/gold-cash/${editingId}`, { method: 'PATCH', body: JSON.stringify(body) });
        notify('Draft updated.');
      } else {
        await api('/gold-cash', { method: 'POST', body: JSON.stringify(body) });
        notify('Draft created. It has no document number yet — numbers are assigned when it is posted.');
      }
      resetForm(); setTab('existing');
      await reload();
    } catch (err: any) { fail(err.message); } finally { setBusy(false); }
  }

  async function doPost() {
    if (!postConfirm) return;
    setBusy(true); fail(''); setNotice('');
    try {
      const r = await api<any>(`/gold-cash/${postConfirm.id}/post`, { method: 'POST', body: '{}' });
      const companyNo = r.companyDocNo ?? r.company_doc_no ?? '';
      const serialNo = r.branchSerialNo ?? r.branch_serial_no ?? '';
      setPostConfirm(null);
      setDetailsId(null);
      notify(`Posted — Company document no. ${companyNo} · Branch serial ${serialNo}.`);
      await reload();
    } catch (err: any) { fail(err.message); setPostConfirm(null); await reload(); }
    finally { setBusy(false); }
  }

  async function doReturn() {
    if (!returnFor) return;
    if (returnSessions.length > 0 && pickerError('return:')) { fail('A search field has typed text that is not selected from the list. Select it from the list, or clear it, before saving.'); return; }
    if (!returnDate) { fail('Choose the return date.'); return; }
    setBusy(true); fail(''); setNotice('');
    try {
      const r = await api<any>(`/gold-cash/${returnFor.id}/return`, {
        method: 'POST',
        body: JSON.stringify({
          docDate: returnDate,
          counterSessionId: returnSessionId || undefined,
          narration: returnNarration.trim() || undefined,
        }),
      });
      const companyNo = r.companyDocNo ?? r.company_doc_no ?? '';
      const serialNo = r.branchSerialNo ?? r.branch_serial_no ?? '';
      setReturnFor(null);
      setDetailsId(null);
      notify(`Return posted — Company document no. ${companyNo} · Branch serial ${serialNo}. The original document is fully reversed.`);
      await reload();
    } catch (err: any) { fail(err.message); }
    finally { setBusy(false); }
  }

  async function doDelete(id: string) {
    if (deleteReason.trim().length < 1) { fail('A delete reason is required.'); return; }
    setBusy(true); fail('');
    try {
      await api(`/gold-cash/${id}`, { method: 'DELETE', body: JSON.stringify({ reason: deleteReason.trim() }) });
      setDeletingId(null); setDeleteReason('');
      setDetailsId(null);
      notify('Draft deleted (it can be restored from the deleted view).');
      if (editingId === id) resetForm();
      await reload();
    } catch (err: any) { fail(err.message); } finally { setBusy(false); }
  }

  async function restore(id: string) {
    setRestoring(null);
    setBusy(true); fail(''); setNotice('');
    try {
      await api(`/gold-cash/${id}/restore`, { method: 'POST', body: '{}' });
      setDetailsId(null);
      notify('Document restored.');
      await reload();
    } catch (err: any) { fail(err.message); } finally { setBusy(false); }
  }

  const legGoldTotal = (d: DocRow) => Number(d.gold_1) + Number(d.gold_2);
  const legAmountTotal = (d: DocRow) => Number(d.amount_1) + Number(d.amount_2);

  // The record's action set (Details excluded), rendered identically
  // in the table row and in the Details pop-up footer.
  function docActions(d: DocRow) {
    return (
      <>
        {!showDeleted && <PrintButton docType="gold_cash" id={d.id} pageKey={pageKey} />}
        {!showDeleted && d.status === 'draft' && !d.is_return && (
          <>
            <ActionButton action="edit" pageKey={pageKey} onClick={() => openEdit(d)}>
              Edit
            </ActionButton>
            <ActionButton action="post" pageKey={pageKey} disabled={busy} onClick={() => { setPostConfirm(d); setReturnFor(null); }}>
              Post
            </ActionButton>
            <ActionButton action="delete" pageKey={pageKey} onClick={() => { setDeletingId(d.id); setDeleteReason(''); }}>
              Delete
            </ActionButton>
          </>
        )}
        {!showDeleted && d.status === 'posted' && !d.is_return && (
          <ActionButton action="return" pageKey={pageKey} onClick={() => void openReturn(d)}>
            Return
          </ActionButton>
        )}
        {showDeleted && (
          <ActionButton action="restore" pageKey={pageKey} disabled={busy} onClick={() => setRestoring(d)}>
            Restore
          </ActionButton>
        )}
      </>
    );
  }

  const detailsDoc = detailsId ? (shownDocs ?? []).find((d) => d.id === detailsId) ?? null : null;

  const returnSessions = returnFor ? openSessionsFor(returnFor.branch_id) : [];

  // ---------- keyboard scheme (REQ-139, shared hook + strip) ----------
  const formRef = useRef<HTMLFormElement>(null);
  const partyRef = useRef<HTMLInputElement>(null);
  const dateRef = useRef<HTMLInputElement>(null);
  const sessionRef = useRef<HTMLInputElement>(null);
  const gold1Ref = useRef<HTMLInputElement>(null);
  const amount1Ref = useRef<HTMLInputElement>(null);
  const gold2Ref = useRef<HTMLInputElement>(null);
  const amount2Ref = useRef<HTMLInputElement>(null);
  const convRef = useRef<HTMLSelectElement>(null);
  const goldConvertRef = useRef<HTMLInputElement>(null);
  const amountConvertRef = useRef<HTMLInputElement>(null);
  const narrationRef = useRef<HTMLInputElement>(null);
  const saveRef = useRef<HTMLButtonElement>(null);

  function enterTo(next: React.RefObject<HTMLElement | null>) {
    return (e: React.KeyboardEvent) => {
      if (e.key === 'Enter') { e.preventDefault(); next.current?.focus(); }
    };
  }

  // Gold Cast shortcut scheme: F2 Save Record, F4 Party, F8 first
  // entry field (the leg-1 gold field), F9 the leg-1 amount field,
  // Enter Next field (field chains). Header-only form — no line
  // entry, so no Esc key is printed or bound.
  usePageShortcuts({
    onSave: tab === 'create' ? () => formRef.current?.requestSubmit() : undefined,
    saveEnabled: !busy,
    onF4: tab === 'create' ? () => { partyRef.current?.focus(); partyRef.current?.select(); } : undefined,
    onF8: tab === 'create' ? () => { gold1Ref.current?.focus(); gold1Ref.current?.select(); } : undefined,
    onF9: tab === 'create' ? () => { amount1Ref.current?.focus(); amount1Ref.current?.select(); } : undefined,
  });

  function changeTab(next: RecordTabKey) {
    setTab(next);
    if (next === 'create') setTimeout(() => partyRef.current?.focus(), 60);
  }
  // Existing-tab keys (owner scheme): F2 New, F8 Search, Esc Clear search.
  // Inactive while the inline Return panel is open; modal pop-ups stand aside in the helper.
  useExistingShortcuts({
    active: tab === 'existing' && !returnFor,
    onNew: () => changeTab('create'),
  });

  const existingCount = showDeleted ? deletedDocs?.length : docs?.length;

  return (
    <div>
      {error && <p className="gv-error">{error}</p>}
      {notice && <p data-gv-success style={{ color: 'var(--gv-accent)' }}>{notice}</p>}

      <RecordTabs
        createLabel={`Create New Gold/Cash ${kindName}`}
        existingLabel={`Existing Gold/Cash ${kindPlural}${existingCount !== undefined ? ` (${existingCount})` : ''}`}
        active={tab}
        onChange={changeTab}
      />
      {tab === 'create' && (
        <ShortcutStrip bold separator=" || " keys={[
          { kbd: 'F2', label: 'Save Record' },
          { kbd: 'F4', label: 'Party' },
          { kbd: 'F8', label: `${dirWord} Gold` },
          { kbd: 'F9', label: `${dirWord} Amount` },
          { kbd: 'Enter', label: 'Next field' },
        ]} />
      )}
      {tab === 'existing' && <EmployeeGuide mode="existing" />}

      {/* ================= CREATE TAB ================= */}
      <div style={{ display: tab === 'create' ? undefined : 'none' }}>
      {/* ---------- create / edit panel ---------- */}
        <form noValidate ref={formRef} onSubmit={saveDraft} className="gv-card" style={{ padding: '1.25rem', marginBottom: '1.25rem' }}>
          <h3 className="gv-visually-hidden">{editingId ? `Edit draft — ${KIND_LABEL[fKind]}` : `New Gold/Cash ${kindName}`}</h3>
          {/* Owner (24 Dec 2026): Balance/Expected is its own div on the
              right, adjacent to the Party/Date header fields. */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0 1rem', alignItems: 'flex-start', marginBottom: '0.65rem' }}>
          <div style={{ flex: '2 1 32rem', minWidth: 0, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(16rem, 100%), 1fr))', gap: '0 1rem' }}>
            <div className="gv-field">
              <label>Party</label>
              <div ref={(el) => { partyRef.current = el?.querySelector('input') ?? null; }} onKeyDown={enterTo(dateRef)}>
                <SearchSelect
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
              <label>Date</label>
              <input ref={dateRef} type="date" required value={fDate} onChange={(e) => setFDate(e.target.value)}
                onKeyDown={enterTo(effectiveSessions.length > 0 ? sessionRef : gold1Ref)} />
            </div>
            <div className="gv-field">
              <label>Counter session (physical settlement)</label>
              {effectiveSessions.length > 0 ? (
                <div ref={(el) => { sessionRef.current = el?.querySelector('input') ?? null; }} onKeyDown={enterTo(gold1Ref)}>
                  <SearchSelect
                    ariaLabel="Counter session"
                    placeholder="No counter movement"
                    emptyText="No counter found"
                    value={fSessionId}
                    options={effectiveSessions.map((c) => ({ id: c.open_session_id!, label: `${c.name} — open since ${c.opened_at ? fmtDate(c.opened_at) : ''}`, searchText: c.name }))}
                    onChange={(id) => setFSessionId(id)}
                    onInvalidChange={markPickerInvalid('form:session')}
                  />
                </div>
              ) : (
                <>
                  <select value="" disabled style={selectStyle}><option value="">No open session</option></select>
                  <span className="gv-muted" style={{ fontSize: '0.85rem' }}>
                    <NoCounterSessionText counters={counters} branchId={effectiveBranchId} onOpened={async (sid) => { await reload(); setFSessionId(sid); }} />
                  </span>
                </>
              )}
            </div>
          </div>

          <PartyBalancePanel balance={partyBalance} curGold={balanceView.curGold} curAmount={balanceView.curAmount} updGold={balanceView.updGold} updAmount={balanceView.updAmount} className="gv-goldcash-balance-side" style={{ flex: '1 1 19rem', maxWidth: '25rem', minWidth: 0, marginBottom: 0, alignSelf: 'flex-start' }} />
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(19rem, 100%), 1fr))', gap: '0 1rem' }}>
            <div className="gv-field gv-gc-paid-row">
              <label style={{ flex: '0 0 10.75rem' }}>{dirWord} Gold (g) — leg 1</label>
              <NumericInput kind="gold" label={`${dirWord} Gold (g) — leg 1`} aria-label={`${dirWord} Gold (g) — leg 1`} ref={gold1Ref} value={fGold1} onChange={(e) => setFGold1(e.target.value)} placeholder="0.000"
                onKeyDown={enterTo(amount1Ref)} />
            </div>
            <div className="gv-field gv-gc-paid-row">
              <label style={{ flex: '0 0 10.75rem' }}>{dirWord} Amount (Rs) — leg 1</label>
              <NumericInput kind="amount" label={`${dirWord} Amount (Rs) — leg 1`} aria-label={`${dirWord} Amount (Rs) — leg 1`} ref={amount1Ref} data-hotkey="received" value={fAmount1} onChange={(e) => setFAmount1(e.target.value)} placeholder="0"
                onKeyDown={enterTo(gold2Ref)} />
            </div>
            <div className="gv-field gv-gc-paid-row">
              <label style={{ flex: '0 0 10.75rem' }}>{dirWord} Gold (g) — leg 2</label>
              <NumericInput kind="gold" label={`${dirWord} Gold (g) — leg 2`} aria-label={`${dirWord} Gold (g) — leg 2`} ref={gold2Ref} value={fGold2} onChange={(e) => setFGold2(e.target.value)} placeholder="0.000"
                onKeyDown={enterTo(amount2Ref)} />
            </div>
            <div className="gv-field gv-gc-paid-row">
              <label style={{ flex: '0 0 10.75rem' }}>{dirWord} Amount (Rs) — leg 2</label>
              <NumericInput kind="amount" label={`${dirWord} Amount (Rs) — leg 2`} aria-label={`${dirWord} Amount (Rs) — leg 2`} ref={amount2Ref} value={fAmount2} onChange={(e) => setFAmount2(e.target.value)} placeholder="0"
                onKeyDown={enterTo(convRef)} />
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(16rem, 100%), 1fr))', gap: '0 1rem' }}>
            <div className="gv-field">
              <label>Conversion</label>
              <select ref={convRef} value={fConvType} onChange={(e) => setFConvType(Number(e.target.value))} style={selectStyle}
                onKeyDown={enterTo(fConvType !== 1 ? goldConvertRef : narrationRef)}>
                <option value={1}>None</option>
                <option value={2}>Gold → Amount (convert part of the gold balance into cash)</option>
                <option value={3}>Amount → Gold (convert part of the cash balance into gold)</option>
              </select>
            </div>
            {fConvType !== 1 && (
              <>
                <div className="gv-field gv-gc-paid-row">
                  <label>Gold converted (g)</label>
                  <NumericInput kind="gold" label="Gold converted (g)" aria-label="Gold converted (g)" ref={goldConvertRef} value={fGoldConvert} onChange={(e) => setFGoldConvert(e.target.value)} placeholder="0.000"
                    onKeyDown={enterTo(amountConvertRef)} />
                </div>
                <div className="gv-field gv-gc-paid-row">
                  <label>Amount converted (Rs)</label>
                  <NumericInput kind="amount" label="Amount converted (Rs)" aria-label="Amount converted (Rs)" ref={amountConvertRef} value={fAmountConvert} onChange={(e) => setFAmountConvert(e.target.value)} placeholder="0"
                    onKeyDown={enterTo(narrationRef)} />
                  {(parseNum(fGoldConvert) ?? 0) > 0 && (parseNum(fAmountConvert) ?? 0) > 0 && (
                    <span className="gv-muted" style={{ fontSize: '0.85rem' }}>
                      Implied rate: Rs {fmtRs((parseNum(fAmountConvert) ?? 0) / (parseNum(fGoldConvert) ?? 1))} per gram.
                    </span>
                  )}
                </div>
              </>
            )}
            <div className="gv-field">
              <label>Narration</label>
              <input ref={narrationRef} value={fNarration} onChange={(e) => setFNarration(e.target.value)} placeholder="Optional note on this document"
                onKeyDown={enterTo(saveRef)} />
            </div>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginTop: '0.5rem' }}>
            <button ref={saveRef} className="gv-btn" type="submit" disabled={busy} style={{ width: 'auto' }}>
              {busy ? <><VaultWheel size="sm" /> Saving…</> : editingId ? 'Save changes' : 'Create draft'}
            </button>
            <button type="button" className="gv-btn-secondary" onClick={() => { resetForm(); setTab('existing'); }}>Cancel</button>
          </div>
        </form>
      </div>

      {/* ================= EXISTING TAB ================= */}
      <div style={{ display: tab === 'existing' ? undefined : 'none' }}>
        {(() => {
          const rows = docs ?? [];
          const t = new Date().toLocaleDateString('en-CA'); const m = t.slice(0, 7);
          const live = rows.filter((r) => r.status !== 'draft');
          const isToday = (r: any) => String(r.doc_date).slice(0, 10) === t;
          const sum = (list: any[], f: (r: any) => number) => list.reduce((a, r) => a + (Number(f(r)) || 0), 0);
          const todayRows = live.filter(isToday);
          return <SummaryStrip loading={docs === null} items={[
            { label: `${kindPlural} today`, value: todayRows.length, tone: isReceive ? 'receive' : 'pay' },
            { label: isReceive ? 'Gold received today' : 'Gold paid today', value: `${fmtGold(sum(todayRows, (r) => Number(r.gold_1) + Number(r.gold_2)))} g`, tone: isReceive ? 'receive' : 'pay' },
            { label: isReceive ? 'Cash received today' : 'Cash paid today', value: `Rs ${fmtRs(sum(todayRows, (r) => Number(r.amount_1) + Number(r.amount_2)))}`, tone: isReceive ? 'receive' : 'pay' },
            { label: 'Drafts pending', value: rows.filter((r) => r.status === 'draft').length, tone: 'edit', onClick: () => setStatusFilter('draft') },
            { label: 'This month', value: live.filter((r) => String(r.doc_date).slice(0, 7) === m).length },
            ...(showDeleted && deletedDocs?.length ? [{ label: 'Deleted', value: deletedDocs.length, tone: 'delete' as const }] : []),
          ]} />;
        })()}
        <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap', marginBottom: '1rem' }}>
          <h3 className="gv-visually-hidden">{showDeleted ? `Deleted Gold/Cash ${kindPlural}` : `Existing Gold/Cash ${kindPlural}`}</h3>
          <span style={{ flex: 1 }} />
          {!showDeleted && (
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} style={{ ...selectStyle, width: 'auto' }} aria-label="Status filter">
              <option value="">All statuses</option>
              <option value="draft">Draft</option>
              <option value="posted">Posted</option>
            </select>
          )}
          <ShowDeletedToggle
            showDeleted={showDeleted}
            noun="documents"
            onToggle={() => { setShowDeleted((value) => !value); setDetailsId(null); setDeletingId(null); setPostConfirm(null); setReturnFor(null); }}
          />
        </div>

        {shownDocs === null && <ListLoading />}
        {shownDocs !== null && shownDocs.length === 0 && (
          <ListEmpty>{showDeleted ? `No deleted Gold/Cash ${kindPlural}.` : `No Gold/Cash ${kindPlural} match this filter yet.`}</ListEmpty>
        )}
        {shownDocs !== null && shownDocs.length > 0 && (
          <>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem 0.75rem', alignItems: 'center' }}>
              <div style={{ flex: '1 1 16rem', minWidth: 0 }}>
                <RecordPagerBar pager={docsPager} noun="documents" />
              </div>
              <ListExportButtons
                title={showDeleted ? `Deleted Gold/Cash ${kindPlural}` : `Existing Gold/Cash ${kindPlural}`}
                pageKey={pageKey}
                rows={docsPager.filteredRows}
                criteria={[
                  `Kind: Gold/Cash ${kindName}`,
                  docsPager.query.trim() && `Search: "${docsPager.query.trim()}"`,
                  !showDeleted && statusFilter && `Status: ${statusFilter === 'draft' ? 'Draft' : 'Posted'}`,
                  showDeleted && 'Deleted records',
                ].filter(Boolean).join(' · ') || undefined}
                columns={[
                  { header: 'Document', value: (d) => d.company_doc_no ?? 'Draft', width: 18 },
                  { header: 'Branch Serial', value: (d) => d.branch_serial_no, width: 16 },
                  { header: 'Date', value: (d) => d.doc_date, kind: 'date', width: 13 },
                  { header: 'Conversion', value: (d) => d.conv_type === 2 ? 'Gold → Amount' : d.conv_type === 3 ? 'Amount → Gold' : null, width: 18 },
                  { header: 'Party', value: (d) => d.party_name, width: 26 },
                  { header: 'Status', value: (d) => showDeleted ? 'Deleted' : d.is_return ? 'Return' : d.status === 'posted' ? 'Posted' : 'Draft', width: 13 },
                  { header: 'Gold (g)', value: (d) => legGoldTotal(d), kind: 'gold', total: true, width: 15 },
                  { header: 'Cash (Rs)', value: (d) => legAmountTotal(d), kind: 'money', total: true, width: 16 },
                ]}
              />
            </div>
            <div className="gv-table-wrap">
              <table className="gv-table" style={{ width: '100%' }}>
                <thead>
                  <tr><th>Document</th><th>Party</th><th>Status</th><th className="gv-num">Gold (g)</th><th className="gv-num">Cash (Rs)</th><th>Action</th></tr>
                </thead>
                <tbody>
                  {docsPager.pageRows.map((d) => (
                    <Fragment key={d.id}>
                      <tr>
                        <td>
                          <strong>{d.company_doc_no ?? 'Draft'}</strong>
                          <br />
                          <span className="gv-muted">{[d.branch_serial_no, fmtDate(d.doc_date), d.kind === 'receive' ? 'Receive' : 'Payment'].filter(Boolean).join(' · ')}</span>
                          {d.is_return && <><br /><span className="gv-muted">Return ({d.kind === 'receive' ? 'GRR' : 'GPR'})</span></>}
                          {d.conv_type === 2 && <><br /><span className="gv-muted">Gold → Amount · {fmtGold(d.gold_convert)} g / Rs {fmtRs(d.amount_convert)}</span></>}
                          {d.conv_type === 3 && <><br /><span className="gv-muted">Amount → Gold · {fmtGold(d.gold_convert)} g / Rs {fmtRs(d.amount_convert)}</span></>}
                        </td>
                        <td><strong>{d.party_name}</strong></td>
                        <td>
                          {showDeleted
                            ? <DeletedBadge />
                            : d.is_return
                              ? <ToneBadge tone="muted">Return</ToneBadge>
                              : d.status === 'posted'
                                ? <ToneBadge tone="ok">Posted</ToneBadge>
                                : <ToneBadge tone="muted">Draft</ToneBadge>}
                        </td>
                        <td className="gv-num">{fmtGold(legGoldTotal(d))}</td>
                        <td className="gv-num">{fmtRs(legAmountTotal(d))}</td>
                        <td>
                          {deletingId === d.id ? (
                            <InlineDeleteConfirm
                              impact={`Delete this draft — gold ${fmtGold(legGoldTotal(d))} g, cash Rs ${fmtRs(legAmountTotal(d))}. Nothing has posted, so no balances change.`}
                              reason={deleteReason}
                              onReasonChange={setDeleteReason}
                              onConfirm={() => void doDelete(d.id)}
                              onCancel={() => setDeletingId(null)}
                              busy={busy}
                              reasonLabel="Delete reason"
                            />
                          ) : (
                            <ActionStack>
                              <ActionButton action="details" onClick={() => void toggleDetails(d)}>
                                Details
                              </ActionButton>
                              {docActions(d)}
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

      {detailsDoc && (
        <DetailsDialog
          title={detailsDoc.company_doc_no ?? 'Draft'}
          badge={showDeleted
            ? <DeletedBadge />
            : detailsDoc.is_return
              ? <ToneBadge tone="muted">Return</ToneBadge>
              : detailsDoc.status === 'posted'
                ? <ToneBadge tone="ok">Posted</ToneBadge>
                : <ToneBadge tone="muted">Draft</ToneBadge>}
          onClose={() => setDetailsId(null)}
          actions={docActions(detailsDoc)}
        >
                          {showDeleted ? (
                            <div style={{ display: 'flex', gap: '0.5rem 1.25rem', flexWrap: 'wrap' }}>
                              <span><span className="gv-muted">Party: </span>{detailsDoc.party_name}</span>
                              <span><span className="gv-muted">Kind: </span>{detailsDoc.kind === 'receive' ? 'Receive' : 'Payment'}</span>
                              <span><span className="gv-muted">Date: </span>{fmtDate(detailsDoc.doc_date)}</span>
                              {detailsDoc.delete_reason && <span><span className="gv-muted">Delete reason: </span>{detailsDoc.delete_reason}</span>}
                            </div>
                          ) : view && view.id === detailsDoc.id ? (
                            <>
<p className="gv-muted" style={{ margin: '0.35rem 0' }}>
            Party: <strong style={{ color: 'var(--gv-ink)' }}>{view.party_name}</strong> ·{' '}
            {view.status === 'posted'
              ? <>Company document no. {view.company_doc_no ?? '—'} · Branch serial {view.branch_serial_no ?? '—'}</>
              : 'Draft — numbers are assigned on posting.'}
            {view.is_return && <> · Return of the original document</>}
          </p>
          <div className="gv-table-wrap">
            <table className="gv-table">
              <thead><tr><th>Leg</th><th className="gv-num">Gold (g)</th><th className="gv-num">Cash (Rs)</th></tr></thead>
              <tbody>
                <tr><td>Leg 1</td><td className="gv-num">{fmtGold(view.gold_1)}</td><td className="gv-num">{fmtRs(view.amount_1)}</td></tr>
                <tr><td>Leg 2</td><td className="gv-num">{fmtGold(view.gold_2)}</td><td className="gv-num">{fmtRs(view.amount_2)}</td></tr>
              </tbody>
              <tfoot>
                <tr><td><strong>Total legs</strong></td><td className="gv-num"><strong>{fmtGold(legGoldTotal(view))}</strong></td><td className="gv-num"><strong>{fmtRs(legAmountTotal(view))}</strong></td></tr>
              </tfoot>
            </table>
          </div>
          {view.conv_type !== 1 && (
            <p style={{ margin: '0.5rem 0 0' }}>
              Conversion: <strong>{view.conv_type === 2 ? 'Gold → Amount' : 'Amount → Gold'}</strong> — {fmtGold(view.gold_convert)} g converted for Rs {fmtRs(view.amount_convert)}.
            </p>
          )}
          {view.status === 'posted' && view.posted_gold_delta !== null && (
            <p style={{ margin: '0.5rem 0 0' }}>
              Posted effect on the party&apos;s balance — Gold: {fmtGold(view.posted_gold_delta)} g · Cash: Rs {fmtRs(view.posted_amount_delta ?? '0')}.
            </p>
          )}
          {view.narration && <p style={{ margin: '0.5rem 0 0' }}>Narration: {view.narration}</p>}
                            </>
                          ) : (
                            <WaitState size="md" />
                          )}
        </DetailsDialog>
      )}

      {/* ---------- post confirmation ---------- */}
      {postConfirm && (
        <ConfirmDialog title={`Post this ${postConfirm.kind === 'receive' ? 'Receive' : 'Payment'} document?`} onCancel={() => setPostConfirm(null)}>
          <p style={{ margin: '0.25rem 0' }}>
            Party: <strong>{postConfirm.party_name}</strong> · Date: <strong>{fmtDate(postConfirm.doc_date)}</strong> ·{' '}
            Gold: <strong>{fmtGold(legGoldTotal(postConfirm))} g</strong> · Cash: <strong>Rs {fmtRs(legAmountTotal(postConfirm))}</strong>
            {postConfirm.conv_type !== 1 && <> · Conversion: <strong>{postConfirm.conv_type === 2 ? 'Gold → Amount' : 'Amount → Gold'} — {fmtGold(postConfirm.gold_convert)} g / Rs {fmtRs(postConfirm.amount_convert)}</strong></>}
          </p>
          <p className="gv-muted" style={{ margin: '0.25rem 0' }}>
            Posting cannot be undone — a mistake is corrected with the paired Return.
          </p>
          <div className="gv-dialog-actions" style={{ marginTop: '0.9rem' }}>
            <button data-hotkey="post" className="gv-btn" style={{ width: 'auto' }} disabled={busy} onClick={doPost}>{busy ? <><VaultWheel size="sm" /> Posting…</> : 'Confirm post'}</button>
            <button className="gv-btn-secondary" disabled={busy} onClick={() => setPostConfirm(null)}>Cancel</button>
          </div>
        </ConfirmDialog>
      )}
      {/* ---------- restore confirmation (pop-up, rule 14) ---------- */}
      {restoring && (
        <ConfirmAction
          title="Restore this document?"
          impact={`Restore the deleted ${restoring.kind === 'receive' ? 'Receive' : 'Payment'} draft for ${restoring.party_name} dated ${fmtDate(restoring.doc_date)} — gold ${fmtGold(legGoldTotal(restoring))} g, cash Rs ${fmtRs(legAmountTotal(restoring))}. It returns to the Existing list as a draft; no balances change.`}
          confirmLabel="Restore"
          busyLabel="Restoring…"
          busy={busy}
          onConfirm={() => void restore(restoring.id)}
          onCancel={() => setRestoring(null)}
        />
      )}

      {/* ---------- return panel ---------- */}
      {returnFor && (
        <div style={{ border: '1px solid var(--gv-accent)', borderRadius: 'var(--gv-radius)', padding: '1rem', marginTop: '1rem' }}>
          <h4 style={{ marginTop: 0 }}>Create the Return for {returnFor.company_doc_no ?? 'this document'}?</h4>
          <p style={{ margin: '0.25rem 0' }}>
            The Return ({returnFor.kind === 'receive' ? 'GRR' : 'GPR'}) <strong>fully reverses</strong> this {returnFor.kind === 'receive' ? 'Receive' : 'Payment'} — recorded effect
            {returnFor.posted_gold_delta !== null && <> (gold {fmtGold(returnFor.posted_gold_delta)} g · cash Rs {fmtRs(returnFor.posted_amount_delta ?? '0')})</>}.
            The original stays posted.
          </p>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(16rem, 100%), 1fr))', gap: '0 1rem', marginTop: '0.5rem' }}>
            <div className="gv-field">
              <label>Return date</label>
              <input type="date" required value={returnDate} onChange={(e) => setReturnDate(e.target.value)} />
            </div>
            <div className="gv-field">
              <label>Counter session (reverses the physical settlement)</label>
              {returnSessions.length > 0 ? (
                <div onKeyDown={pickerEnterNext}>
                  <SearchSelect
                    ariaLabel="Counter session"
                    placeholder="No counter movement"
                    emptyText="No counter found"
                    value={returnSessionId}
                    options={returnSessions.map((c) => ({ id: c.open_session_id!, label: `${c.name} — open since ${c.opened_at ? fmtDate(c.opened_at) : ''}`, searchText: c.name }))}
                    onChange={(id) => setReturnSessionId(id)}
                    onInvalidChange={markPickerInvalid('return:session')}
                  />
                </div>
              ) : (
                <>
                  <select value="" disabled style={selectStyle}><option value="">No open session</option></select>
                  <span className="gv-muted" style={{ fontSize: '0.85rem' }}>
                    <NoCounterSessionText counters={counters} branchId={returnFor?.branch_id} onOpened={async (sid) => { await reload(); setReturnSessionId(sid); }} />
                  </span>
                </>
              )}
            </div>
            <div className="gv-field">
              <label>Narration</label>
              <input value={returnNarration} onChange={(e) => setReturnNarration(e.target.value)} placeholder={`Blank = "Return of ${returnFor.company_doc_no ?? ''}"`} />
            </div>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginTop: '0.75rem' }}>
            <button className="gv-btn" style={{ width: 'auto' }} disabled={busy} onClick={doReturn}>{busy ? <><VaultWheel size="sm" /> Posting return…</> : 'Post the Return'}</button>
            <button className="gv-btn-secondary" disabled={busy} onClick={() => setReturnFor(null)}>Cancel</button>
          </div>
        </div>
      )}
      </div>
    </div>
  );
}
