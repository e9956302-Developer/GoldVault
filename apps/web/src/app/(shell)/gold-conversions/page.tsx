'use client';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { NO_BRANCH_MESSAGE, preferredBranchId, type MeBranchInfo } from '@/lib/assigned-branch';
import { useBranchGoldRatePrefill } from '@/lib/branch-gold-rate';
import { useRecordPager, RecordPagerBar } from '@/components/record-pager';
import { ListExportButtons } from '@/components/list-export-buttons';
import {
  ActionButton, ActionStack, ConfirmAction, ConfirmDialog, DeletedBadge, DetailsDialog,
  InlineDeleteConfirm, ListEmpty, ListLoading,
  ShowDeletedToggle, ToneBadge,
} from '@/components/record-actions';
import { RecordTabs, type RecordTabKey } from '@/components/record-tabs';
import { SummaryStrip } from '@/components/summary-strip';
import { PrintButton } from '@/components/print-button';
import { usePageShortcuts } from '@/components/use-page-shortcuts';
import { ShortcutStrip } from '@/components/shortcut-strip';
import { EmployeeGuide, useExistingShortcuts } from '@/components/employee-shortcuts';
import { NumericInput } from '@/components/numeric-input';
import { SearchSelect } from '@/components/search-select';
import { numericFieldErrors } from '@/lib/numeric';
import { usePartyBalance } from '@/components/use-party-balance';
import { VaultWheel, WaitState } from '@/components/vault-wheel';

// Gold Conversion (CV / CVR) — spec section 5, decision 21's standalone
// utility. A conversion reclassifies a party's OWN balances at a rate: gold
// owed becomes cash owed, or the reverse. No counter is touched — nothing
// physical moves. The server completes the missing side from the rate
// (cvComplete): given gold, amount = Round(gold x rate, 2); given amount,
// gold = Round(amount / rate, 3). This form sends only the side the user
// typed, so the server's derivation is the one that is stored; the derived
// figure below is a live preview of that exact rule.
// Direction 'G' (gold -> amount): gold balance -convGold, cash +convAmount.
// Direction 'A' (amount -> gold): the inverse. Posted documents are never
// edited — correction is the paired Return (CVR), which negates the
// original's recorded deltas exactly.

interface Branch { id: string; name: string; code: string; is_opened: boolean }
interface PartyOpt { id: string; name: string; mobile: string | null }

interface DocRow {
  id: string;
  branch_id: string;
  party_id: string;
  company_doc_no: string | null;
  branch_serial_no: string | null;
  doc_date: string;
  status: string;
  direction: 'G' | 'A';
  conv_gold: string;
  conv_amount: string;
  gold_rate: string;
  narration: string | null;
  is_return: boolean;
  original_document_id: string | null;
  deleted_at?: string | null;
  delete_reason?: string | null;
}
interface DocDetail extends DocRow {
  party_name: string;
  old_gold_balance: string | null;
  old_amount_balance: string | null;
  new_gold_balance: string | null;
  new_amount_balance: string | null;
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
/** Preview rounding — the server rounds exact decimals (half-even); this mirrors the scale of cvComplete. */
function roundTo(v: number, dp: number): number {
  const f = 10 ** dp;
  return Math.round((v + Number.EPSILON) * f) / f;
}

const DIR_LABEL = { G: 'Gold → Amount', A: 'Amount → Gold' } as const;

function balanceColor(v: number): string {
  if (v > 0) return 'var(--gv-danger)';
  if (v < 0) return 'var(--gv-ok)';
  return 'var(--gv-ink)';
}

export default function GoldConversionsPage() {
  const { markPickerInvalid, pickerError, pickerErrorKeys } = usePickerInvalid();
  const [branches, setBranches] = useState<Branch[]>([]);
  const [parties, setParties] = useState<PartyOpt[]>([]);
  const [docs, setDocs] = useState<DocRow[] | null>(null);
  const [deletedDocs, setDeletedDocs] = useState<DocRow[] | null>(null);
  const [statusFilter, setStatusFilter] = useState('');
  const [showDeleted, setShowDeleted] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  // tab state (two-tab record pattern; transaction pages open on Create)
  const [tab, setTab] = useState<RecordTabKey>('create');

  // form state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editBranchId, setEditBranchId] = useState('');
  const [fBranchId, setFBranchId] = useState('');
  const [fPartyId, setFPartyId] = useState('');
  const [fDate, setFDate] = useState(today());
  const [fDirection, setFDirection] = useState<'G' | 'A'>('G');
  const [fGiven, setFGiven] = useState(''); // the side the user types: gold for 'G', amount for 'A'
  const [fRate, setFRate] = useState('');
  const [fNarration, setFNarration] = useState('');
  // Latest branch gold rate prefilled on the create form, editable.
  const goldRatePrefill = useBranchGoldRatePrefill({
    branchId: fBranchId,
    editing: !!editingId,
    value: fRate,
    setValue: setFRate,
  });

  // view / confirm state
  const [view, setView] = useState<DocDetail | null>(null);
  const [detailsId, setDetailsId] = useState<string | null>(null);
  const [postConfirm, setPostConfirm] = useState<DocRow | null>(null);
  const [returnFor, setReturnFor] = useState<DocDetail | null>(null);
  const [returnDate, setReturnDate] = useState(today());
  const [returnNarration, setReturnNarration] = useState('');
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteReason, setDeleteReason] = useState('');
  const [restoreConfirm, setRestoreConfirm] = useState<DocRow | null>(null);
  const [returnConfirm, setReturnConfirm] = useState(false);

  const fail = useCallback((msg: string) => { setNotice(''); setError(msg); }, []);
  const notify = useCallback((msg: string) => { setError(''); setNotice(msg); }, []);

  const loadDocs = useCallback(async () => {
    try {
      const params = new URLSearchParams();
      if (statusFilter) params.set('status', statusFilter);
      const qs = params.toString();
      setDocs(await api<DocRow[]>(`/gold-conversions${qs ? `?${qs}` : ''}`));
    } catch (err: any) { fail(err.message); }
  }, [statusFilter, fail]);

  const loadDeleted = useCallback(async () => {
    try {
      setDeletedDocs(await api<DocRow[]>('/gold-conversions?deleted=1'));
    } catch (err: any) { fail(err.message); }
  }, [fail]);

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
    })();
  }, [fail]);

  const reload = useCallback(async () => {
    await loadDocs();
    if (showDeleted) await loadDeleted();
    try { setParties(await api<PartyOpt[]>('/parties?picker=1&limit=200')); } catch { /* keep stale picker on a refresh hiccup */ }
  }, [loadDocs, loadDeleted, showDeleted]);

  const partyById = useMemo(() => new Map(parties.map((p) => [p.id, p])), [parties]);
  const partyName = useCallback((id: string) => partyById.get(id)?.name ?? '—', [partyById]);
  const branchName = useMemo(() => {
    const m = new Map(branches.map((b) => [b.id, `${b.name} (${b.code})`]));
    return (id: string) => m.get(id) ?? '—';
  }, [branches]);
  const selectedParty = fPartyId ? partyById.get(fPartyId) : undefined;
  const partyBalance = usePartyBalance(fPartyId);

  const docText = useCallback((d: DocRow) => [
    d.company_doc_no ?? '', d.branch_serial_no ?? '', fmtDate(d.doc_date), partyName(d.party_id),
    DIR_LABEL[d.direction], d.conv_gold, d.conv_amount, d.gold_rate, d.status, d.is_return ? 'Return' : '',
    d.narration ?? '', d.delete_reason ?? '',
  ].join(' '), [partyName]);
  const shownDocs = showDeleted ? deletedDocs : docs;
  const docsPager = useRecordPager(shownDocs ?? [], docText);

  /** Live mirror of cvComplete + cvDeltas for the values currently in the form. */
  const preview = useMemo(() => {
    const given = parseNum(fGiven);
    const rate = parseNum(fRate);
    if (given === null || rate === null || Number.isNaN(given) || Number.isNaN(rate) || given === 0 || rate === 0) return null;
    if (fDirection === 'G') {
      const convAmount = roundTo(given * rate, 2);
      return { convGold: given, convAmount, dGold: -given, dAmount: convAmount };
    }
    const convGold = roundTo(given / rate, 3);
    return { convGold, convAmount: given, dGold: convGold, dAmount: -given };
  }, [fGiven, fRate, fDirection]);

  function resetForm() {
    setEditingId(null); setEditBranchId('');
    setFPartyId(''); setFDate(today());
    setFDirection('G'); setFGiven(''); setFRate(''); goldRatePrefill.resetPrefill();
    setFNarration('');
  }

  async function openEdit(doc: DocRow) {
    setDetailsId(null);
    fail(''); setNotice('');
    try {
      const d = await api<DocDetail>(`/gold-conversions/${doc.id}`);
      setEditingId(d.id); setEditBranchId(d.branch_id);
      setFPartyId(d.party_id); setFDate(String(d.doc_date).slice(0, 10));
      setFDirection(d.direction);
      // The editable side is the one the direction converts FROM; the other
      // side is re-derived from the rate by the server, exactly as at create.
      setFGiven(d.direction === 'G' ? String(d.conv_gold) : String(d.conv_amount));
      setFRate(String(d.gold_rate));
      goldRatePrefill.markEdited();
      setFNarration(d.narration ?? '');
      setView(null); setPostConfirm(null); setReturnFor(null); setReturnConfirm(false); setRestoreConfirm(null);
      setTab('create');
      setTimeout(() => partyRef.current?.focus(), 60);
    } catch (err: any) { fail(err.message); }
  }

  async function toggleDetails(doc: DocRow) {
    setDetailsId(doc.id);
    if (showDeleted) return;
    fail('');
    try {
      setView(await api<DocDetail>(`/gold-conversions/${doc.id}`));
      setPostConfirm(null); setReturnFor(null); setReturnConfirm(false);
    } catch (err: any) { fail(err.message); }
  }

  async function openReturn(doc: DocRow) {
    fail(''); setNotice('');
    try {
      const d = await api<DocDetail>(`/gold-conversions/${doc.id}`);
      setReturnFor(d);
      setReturnDate(today());
      setReturnNarration('');
      setDetailsId(null);
      setView(null); setPostConfirm(null); setReturnConfirm(false);
    } catch (err: any) { fail(err.message); }
  }

  function validateForm(): Record<string, unknown> | null {
    { const numErrs = numericFieldErrors(); if (numErrs.length) { fail(numErrs.join(' ')); return null; } }
    if (pickerErrorKeys(['form:party'])) { fail('A search field has typed text that is not selected from the list. Select it from the list, or clear it, before saving.'); return null; }
    if (!editingId && !fBranchId) { fail(NO_BRANCH_MESSAGE); return null; }
    if (!fPartyId) { fail('Choose the party.'); return null; }
    if (!fDate) { fail('Choose the document date.'); return null; }
    if (fDate > today()) { fail('The document date cannot be in the future.'); return null; }
    const given = parseNum(fGiven);
    const rate = parseNum(fRate);
    if (given === null || Number.isNaN(given) || given <= 0) {
      fail(fDirection === 'G' ? 'Enter the gold weight to convert (above zero).' : 'Enter the amount to convert (above zero).');
      return null;
    }
    if (rate === null || Number.isNaN(rate) || rate <= 0) { fail('Enter the gold rate (Rs per gram, above zero) — the other side is derived from it.'); return null; }
    const body: Record<string, unknown> = {
      partyId: fPartyId,
      docDate: fDate,
      direction: fDirection,
      goldRate: String(rate),
      narration: fNarration.trim() || undefined,
    };
    // Only the given side is sent: cvComplete derives the other side.
    if (fDirection === 'G') body.convGold = String(given); else body.convAmount = String(given);
    if (!editingId) body.branchId = fBranchId;
    return body;
  }

  async function saveDraft(e: React.FormEvent) {
    e.preventDefault();
    const body = validateForm();
    if (!body) return;
    setBusy(true); fail(''); setNotice('');
    try {
      if (editingId) {
        await api(`/gold-conversions/${editingId}`, { method: 'PATCH', body: JSON.stringify(body) });
        notify('Draft updated.');
      } else {
        await api('/gold-conversions', { method: 'POST', body: JSON.stringify(body) });
        notify('Draft created. It has no document number yet — numbers are assigned when it is posted.');
      }
      resetForm();
      setTab('existing');
      await reload();
    } catch (err: any) { fail(err.message); } finally { setBusy(false); }
  }

  async function doPost() {
    if (!postConfirm) return;
    setBusy(true); fail(''); setNotice('');
    try {
      const r = await api<any>(`/gold-conversions/${postConfirm.id}/post`, { method: 'POST', body: '{}' });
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
    if (!returnDate) { setReturnConfirm(false); fail('Choose the return date.'); return; }
    setBusy(true); fail(''); setNotice('');
    try {
      const r = await api<any>(`/gold-conversions/${returnFor.id}/return`, {
        method: 'POST',
        body: JSON.stringify({ docDate: returnDate, narration: returnNarration.trim() || undefined }),
      });
      const companyNo = r.companyDocNo ?? r.company_doc_no ?? '';
      const serialNo = r.branchSerialNo ?? r.branch_serial_no ?? '';
      setReturnFor(null); setReturnConfirm(false);
      notify(`Return posted — Company document no. ${companyNo} · Branch serial ${serialNo}. The conversion is fully reversed.`);
      await reload();
    } catch (err: any) { setReturnConfirm(false); fail(err.message); }
    finally { setBusy(false); }
  }

  async function doDelete(id: string) {
    if (deleteReason.trim().length < 1) { fail('A delete reason is required.'); return; }
    setBusy(true); fail('');
    try {
      await api(`/gold-conversions/${id}`, { method: 'DELETE', body: JSON.stringify({ reason: deleteReason.trim() }) });
      setDeletingId(null); setDeleteReason('');
      setDetailsId(null);
      notify('Draft deleted (it can be restored from the deleted view).');
      if (editingId === id) { resetForm(); }
      await reload();
    } catch (err: any) { fail(err.message); } finally { setBusy(false); }
  }

  async function restore(id: string) {
    setBusy(true); fail(''); setNotice('');
    try {
      await api(`/gold-conversions/${id}/restore`, { method: 'POST', body: '{}' });
      setRestoreConfirm(null);
      setDetailsId(null);
      notify('Document restored.');
      await reload();
    } catch (err: any) { setRestoreConfirm(null); fail(err.message); } finally { setBusy(false); }
  }

  // ---------- keyboard scheme (REQ-139, shared hook + strip) ----------
  const formRef = useRef<HTMLFormElement>(null);
  const partyRef = useRef<HTMLInputElement>(null);
  const dateRef = useRef<HTMLInputElement>(null);
  const givenRef = useRef<HTMLInputElement>(null);
  const rateRef = useRef<HTMLInputElement>(null);
  const narrationRef = useRef<HTMLInputElement>(null);
  const saveRef = useRef<HTMLButtonElement>(null);

  function enterTo(next: React.RefObject<HTMLElement | null>) {
    return (e: React.KeyboardEvent) => {
      if (e.key === 'Enter') { e.preventDefault(); next.current?.focus(); }
    };
  }

  // Gold Cast shortcut scheme: F2 Save Record, F4 Party, F8 the
  // Gold/Amount to convert entry field, Enter Next field. No F9 (no
  // Paid/Received Amount on a conversion) and no Esc (no line entry).
  usePageShortcuts({
    onSave: tab === 'create' ? () => formRef.current?.requestSubmit() : undefined,
    saveEnabled: !busy,
    onF4: tab === 'create' ? () => { partyRef.current?.focus(); partyRef.current?.select(); } : undefined,
    onF8: tab === 'create' ? () => { givenRef.current?.focus(); givenRef.current?.select(); } : undefined,
  });

  function changeTab(next: RecordTabKey) {
    setTab(next);
    if (next === 'create') setTimeout(() => { partyRef.current?.focus(); }, 60);
  }
  // Existing-tab keys (owner scheme): F2 New, F8 Search, Esc Clear search.
  // Inactive while the inline Return panel is open; modal pop-ups stand aside in the helper.
  useExistingShortcuts({
    active: tab === 'existing' && !returnFor,
    onNew: () => changeTab('create'),
  });

  // The record's action set (Details excluded), rendered identically
  // in the table row and in the Details pop-up footer.
  function docActions(d: DocRow) {
    return (
      <>
        {!showDeleted && <PrintButton docType="gold_conversion" id={d.id} />}
        {!showDeleted && d.status === 'draft' && !d.is_return && (
          <>
            <ActionButton action="edit" onClick={() => openEdit(d)}>
              Edit
            </ActionButton>
            <ActionButton action="post" disabled={busy} onClick={() => { setPostConfirm(d); setReturnFor(null); setReturnConfirm(false); }}>
              Post
            </ActionButton>
            <ActionButton action="delete" pageKey="gold_conversion" onClick={() => { setDeletingId(d.id); setDeleteReason(''); }}>
              Delete
            </ActionButton>
          </>
        )}
        {!showDeleted && d.status === 'posted' && !d.is_return && (
          <ActionButton action="return" onClick={() => void openReturn(d)}>
            Return
          </ActionButton>
        )}
        {showDeleted && (
          <ActionButton action="restore" disabled={busy} onClick={() => setRestoreConfirm(d)}>
            Restore
          </ActionButton>
        )}
      </>
    );
  }

  const detailsDoc = detailsId ? (shownDocs ?? []).find((d) => d.id === detailsId) ?? null : null;

  const existingCount = showDeleted ? deletedDocs?.length : docs?.length;

  return (
    <div>
      {error && <p className="gv-error">{error}</p>}
      {notice && <p data-gv-success style={{ color: 'var(--gv-accent)' }}>{notice}</p>}

      <RecordTabs
        createLabel="Create New Gold Conversion"
        existingLabel={`Existing Gold Conversions${existingCount !== undefined ? ` (${existingCount})` : ''}`}
        active={tab}
        onChange={changeTab}
      />
      {tab === 'create' && (
        <ShortcutStrip bold separator=" || " keys={[
          { kbd: 'F2', label: 'Save Record' },
          { kbd: 'F4', label: 'Party' },
          { kbd: 'F8', label: fDirection === 'G' ? 'Gold to convert' : 'Amount to convert' },
          { kbd: 'Enter', label: 'Next field' },
        ]} />
      )}
      {tab === 'existing' && <EmployeeGuide mode="existing" />}

      {/* ---------- create / edit tab ---------- */}
      <div style={{ display: tab === 'create' ? undefined : 'none' }}>
        <form noValidate ref={formRef} onSubmit={saveDraft} className="gv-card" style={{ padding: '1.25rem', marginBottom: '1.25rem' }}>
          {editingId && <h3 className="gv-visually-hidden">Edit draft — Gold Conversion</h3>}
          {(() => {
            const curGold = partyBalance ? Number(partyBalance.gold_balance) : 0;
            const curAmount = partyBalance ? Number(partyBalance.amount_balance) : 0;
            const updGold = curGold + (preview && selectedParty && partyBalance ? preview.dGold : 0);
            const updAmount = curAmount + (preview && selectedParty && partyBalance ? preview.dAmount : 0);
            return (
              <div className="gv-gc-balcompact" aria-live="polite">
                <div><strong>Balance</strong><span style={{ color: balanceColor(curGold) }}>{fmtGold(curGold)} g</span><span aria-hidden="true">|</span><span style={{ color: balanceColor(curAmount) }}>{fmtRs(curAmount)} PKR</span></div>
                <div><strong>Expected</strong><span style={{ color: balanceColor(updGold) }}>{fmtGold(updGold)} g</span><span aria-hidden="true">|</span><span style={{ color: balanceColor(updAmount) }}>{fmtRs(updAmount)} PKR</span></div>
              </div>
            );
          })()}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(16rem, 100%), 1fr))', gap: '0 1rem' }}>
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
                onKeyDown={enterTo(givenRef)} />
            </div>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(16rem, 100%), 1fr))', gap: '0 1rem' }}>
            <div className="gv-field">
              <label>Direction</label>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem' }}>
                {(Object.keys(DIR_LABEL) as Array<'G' | 'A'>).map((dir) => (
                  <button
                    key={dir}
                    type="button"
                    className={fDirection === dir ? 'gv-btn' : 'gv-btn-secondary'}
                    style={{ width: 'auto' }}
                    onClick={() => setFDirection(dir)}
                  >
                    {DIR_LABEL[dir]}
                  </button>
                ))}
              </div>
            </div>
            <div className="gv-field gv-gc-paid-row">
              <label>{fDirection === 'G' ? 'Gold to convert (g)' : 'Amount to convert (Rs)'}</label>
              <NumericInput kind={fDirection === 'G' ? 'weight' : 'amount'} label={fDirection === 'G' ? 'Gold to convert (g)' : 'Amount to convert (Rs)'} aria-label={fDirection === 'G' ? 'Gold to convert (g)' : 'Amount to convert (Rs)'} ref={givenRef} value={fGiven} onChange={(e) => setFGiven(e.target.value)} placeholder={fDirection === 'G' ? '0.000' : '0.00'}
                onKeyDown={enterTo(rateRef)} />
            </div>
            <div className="gv-field">
              <label>Gold rate (Rs per gram)</label>
              <NumericInput kind="rate" label="Gold rate (Rs per gram)" ref={rateRef} value={fRate} onChange={(e) => { setFRate(e.target.value); goldRatePrefill.markEdited(); }} placeholder="0"
                onKeyDown={enterTo(narrationRef)} />
              {preview && (
                <span className="gv-muted" style={{ fontSize: '0.85rem' }}>
                  {fDirection === 'G'
                    ? <>Derived amount: <strong style={{ color: 'var(--gv-ink)' }}>Rs {fmtRs(preview.convAmount)}</strong>.</>
                    : <>Derived gold: <strong style={{ color: 'var(--gv-ink)' }}>{fmtGold(preview.convGold)} g</strong>.</>}
                </span>
              )}
            </div>
            <div className="gv-field">
              <label>Narration</label>
              <input ref={narrationRef} value={fNarration} onChange={(e) => setFNarration(e.target.value)} placeholder="Optional note on this document" onKeyDown={enterTo(saveRef)} />
            </div>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginTop: '0.5rem' }}>
            <button ref={saveRef} className="gv-btn" type="submit" disabled={busy} style={{ width: 'auto' }}>
              {busy ? <><VaultWheel size="sm" /> Saving…</> : editingId ? 'Save changes' : 'Create draft'}
            </button>
            <button type="button" className="gv-btn-secondary" onClick={() => { const wasEditing = Boolean(editingId); resetForm(); if (wasEditing) setTab('existing'); }}>Cancel</button>
          </div>
        </form>
      </div>

      {/* ---------- existing tab ---------- */}
      <div style={{ display: tab === 'existing' ? undefined : 'none' }}>
        {(() => {
          const rows = docs ?? [];
          const t = new Date().toLocaleDateString('en-CA'); const m = t.slice(0, 7);
          const live = rows.filter((r) => r.status !== 'draft');
          const isToday = (r: any) => String(r.doc_date).slice(0, 10) === t;
          const sum = (list: any[], f: (r: any) => number) => list.reduce((a, r) => a + (Number(f(r)) || 0), 0);
          return <SummaryStrip loading={docs === null} items={[
            { label: 'Today conversions', value: live.filter(isToday).length },
            { label: 'Today gold', value: `${fmtGold(sum(live.filter(isToday), (r) => r.conv_gold))} g` },
            { label: 'Today amount', value: `Rs ${fmtRs(sum(live.filter(isToday), (r) => r.conv_amount))}` },
            { label: 'Drafts pending', value: rows.filter((r) => r.status === 'draft').length, tone: 'edit', onClick: () => setStatusFilter('draft') },
            { label: 'This month', value: live.filter((r) => String(r.doc_date).slice(0, 7) === m).length },
            ...(showDeleted && deletedDocs?.length ? [{ label: 'Deleted', value: deletedDocs.length, tone: 'delete' as const }] : []),
          ]} />;
        })()}
        <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap', marginBottom: '1rem' }}>
          <h3 className="gv-visually-hidden">{showDeleted ? `Deleted ${'Gold Conversion'} documents` : `Existing ${'Gold Conversion'} documents`}</h3>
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
            onToggle={() => { setShowDeleted((value) => !value); setDetailsId(null); setDeletingId(null); setPostConfirm(null); setReturnFor(null); setReturnConfirm(false); setRestoreConfirm(null); }}
          />
        </div>

        {shownDocs === null && <ListLoading />}
        {shownDocs !== null && shownDocs.length === 0 && (
          <ListEmpty>{showDeleted ? `No deleted ${'Gold Conversion'} documents.` : `No ${'Gold Conversion'} documents match this filter yet.`}</ListEmpty>
        )}
        {shownDocs !== null && shownDocs.length > 0 && (
          <>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem 0.75rem', alignItems: 'center' }}>
              <div style={{ flex: '1 1 16rem', minWidth: 0 }}>
                <RecordPagerBar pager={docsPager} noun="documents" />
              </div>
              <ListExportButtons
                title={showDeleted ? 'Deleted Gold Conversion documents' : 'Existing Gold Conversion documents'}
                pageKey="gold_conversion"
                rows={docsPager.filteredRows}
                criteria={[
                  docsPager.query.trim() && `Search: "${docsPager.query.trim()}"`,
                  !showDeleted && statusFilter && `Status: ${statusFilter === 'draft' ? 'Draft' : 'Posted'}`,
                  showDeleted && 'Deleted records',
                ].filter(Boolean).join(' · ') || undefined}
                columns={[
                  { header: 'Document', value: (d) => d.company_doc_no ?? 'Draft', width: 18 },
                  { header: 'Branch Serial', value: (d) => d.branch_serial_no, width: 16 },
                  { header: 'Date', value: (d) => d.doc_date, kind: 'date', width: 13 },
                  { header: 'Direction', value: (d) => DIR_LABEL[d.direction], width: 18 },
                  { header: 'Party', value: (d) => partyName(d.party_id), width: 26 },
                  { header: 'Status', value: (d) => showDeleted ? 'Deleted' : d.is_return ? 'Return' : d.status === 'posted' ? 'Posted' : 'Draft', width: 13 },
                  { header: 'Gold (g)', value: (d) => d.conv_gold, kind: 'gold', total: true, width: 15 },
                  { header: 'Amount (Rs)', value: (d) => d.conv_amount, kind: 'money', total: true, width: 16 },
                ]}
              />
            </div>
            <div className="gv-table-wrap">
              <table className="gv-table" style={{ width: '100%' }}>
                <thead>
                  <tr><th>Document</th><th>Party</th><th>Status</th><th className="gv-num">Gold (g)</th><th className="gv-num">Amount (Rs)</th><th>Action</th></tr>
                </thead>
                <tbody>
                  {docsPager.pageRows.map((d) => (
                    <Fragment key={d.id}>
                      <tr>
                        <td>
                          <strong>{d.company_doc_no ?? 'Draft'}</strong>
                          <br />
                          <span className="gv-muted">{[d.branch_serial_no, fmtDate(d.doc_date), DIR_LABEL[d.direction]].filter(Boolean).join(' · ')}</span>
                          {d.is_return && <><br /><span className="gv-muted">Return ({'CVR'})</span></>}
                          
                        </td>
                        <td><strong>{partyName(d.party_id)}</strong></td>
                        <td>
                          {showDeleted
                            ? <DeletedBadge />
                            : d.is_return
                              ? <ToneBadge tone="muted">Return</ToneBadge>
                              : d.status === 'posted'
                                ? <ToneBadge tone="ok">Posted</ToneBadge>
                                : <ToneBadge tone="muted">Draft</ToneBadge>}
                        </td>
                        <td className="gv-num">{fmtGold(d.conv_gold)}</td>
                        <td className="gv-num">{fmtRs(d.conv_amount)}</td>
                        <td>
                          {deletingId === d.id ? (
                            <InlineDeleteConfirm
                              impact={`Delete this draft — ${DIR_LABEL[d.direction]}, ${fmtGold(d.conv_gold)} g for Rs ${fmtRs(d.conv_amount)}. Nothing has posted, so no balances change.`}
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
            wide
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
                              <span><span className="gv-muted">Party: </span>{partyName(detailsDoc.party_id)}</span>
                              <span><span className="gv-muted">Direction: </span>{DIR_LABEL[detailsDoc.direction]}</span>
                              <span><span className="gv-muted">Date: </span>{fmtDate(detailsDoc.doc_date)}</span>
                              {detailsDoc.delete_reason && <span><span className="gv-muted">Delete reason: </span>{detailsDoc.delete_reason}</span>}
                            </div>
                          ) : view && view.id === detailsDoc.id ? (
                            <>
<p className="gv-muted" style={{ margin: '0.35rem 0' }}>
            Party: <strong style={{ color: 'var(--gv-ink)' }}>{view.party_name}</strong> ·{' '}
            Branch: <strong style={{ color: 'var(--gv-ink)' }}>{branchName(view.branch_id)}</strong> ·{' '}
            {view.status === 'posted'
              ? <>Company document no. {view.company_doc_no ?? '—'} · Branch serial {view.branch_serial_no ?? '—'}</>
              : 'Draft — numbers are assigned on posting.'}
            {view.is_return && <> · Return of the original document</>}
          </p>
          <div className="gv-table-wrap">
            <table className="gv-table">
              <thead><tr><th>Item</th><th className="gv-num">Value</th></tr></thead>
              <tbody>
                <tr><td>Direction</td><td>{DIR_LABEL[view.direction]}</td></tr>
                <tr><td>Gold converted</td><td className="gv-num">{fmtGold(view.conv_gold)} g</td></tr>
                <tr><td>Amount converted</td><td className="gv-num">Rs {fmtRs(view.conv_amount)}</td></tr>
                <tr><td>Gold rate</td><td className="gv-num">Rs {fmtRs(view.gold_rate)} / g</td></tr>
              </tbody>
            </table>
          </div>
          {view.status === 'posted' && view.old_gold_balance !== null && (
            <p style={{ margin: '0.5rem 0 0' }}>
              Balance at posting — Gold: {fmtGold(view.old_gold_balance)} g → {fmtGold(view.new_gold_balance ?? '0')} g ·{' '}
              Cash: Rs {fmtRs(view.old_amount_balance ?? '0')} → Rs {fmtRs(view.new_amount_balance ?? '0')}.
            </p>
          )}
          {view.narration && <p style={{ margin: '0.5rem 0 0' }}>Narration: {view.narration}</p>}
                            </>
                          ) : (
                            <WaitState size="md" />
                          )}
          </DetailsDialog>
        )}

      {/* ---------- post confirmation (pop-up, rule 14; custom content so the
          confirm button keeps data-hotkey="post" for the shell's F2) ---------- */}
      {postConfirm && (
        <ConfirmDialog title="Post this conversion?" onCancel={() => setPostConfirm(null)}>
          <p style={{ margin: '0 0 0.7rem' }}>
            Party: <strong>{partyName(postConfirm.party_id)}</strong> · Date: <strong>{fmtDate(postConfirm.doc_date)}</strong> ·{' '}
            <strong>{DIR_LABEL[postConfirm.direction]}</strong> — {fmtGold(postConfirm.conv_gold)} g for Rs {fmtRs(postConfirm.conv_amount)} @ Rs {fmtRs(postConfirm.gold_rate)}/g
          </p>
          <p className="gv-muted" style={{ margin: '0 0 0.9rem' }}>
            Posting cannot be undone — a mistake is corrected with the paired Return (CVR).
          </p>
          <div className="gv-dialog-actions">
            <button className="gv-btn-secondary" disabled={busy} onClick={() => setPostConfirm(null)}>Cancel</button>
            <button data-hotkey="post" className="gv-btn" style={{ width: 'auto' }} disabled={busy} onClick={doPost}>{busy ? <><VaultWheel size="sm" /> Posting…</> : 'Confirm post'}</button>
          </div>
        </ConfirmDialog>
      )}

      {/* ---------- restore confirmation (pop-up, rule 14) ---------- */}
      {restoreConfirm && (
        <ConfirmAction
          title="Restore this document?"
          impact={`${partyName(restoreConfirm.party_id)} · ${fmtDate(restoreConfirm.doc_date)} · ${DIR_LABEL[restoreConfirm.direction]} — ${fmtGold(restoreConfirm.conv_gold)} g for Rs ${fmtRs(restoreConfirm.conv_amount)} @ Rs ${fmtRs(restoreConfirm.gold_rate)}/g${restoreConfirm.delete_reason ? ` · Delete reason: ${restoreConfirm.delete_reason}` : ''}`}
          confirmLabel="Restore"
          busyLabel="Restoring…"
          busy={busy}
          onConfirm={() => void restore(restoreConfirm.id)}
          onCancel={() => setRestoreConfirm(null)}
        />
      )}

      {/* ---------- return panel ---------- */}
      {returnFor && (
        <div style={{ border: '1px solid var(--gv-accent)', borderRadius: 'var(--gv-radius)', padding: '1rem', marginTop: '1rem' }}>
          <h4 style={{ marginTop: 0 }}>Create the Return for {returnFor.company_doc_no ?? 'this document'}?</h4>
          <p style={{ margin: '0.25rem 0' }}>
            The Return (CVR) <strong>fully reverses</strong> this conversion — recorded effect
            {returnFor.posted_gold_delta !== null && <> (gold {fmtGold(returnFor.posted_gold_delta)} g · cash Rs {fmtRs(returnFor.posted_amount_delta ?? '0')})</>}.
            The original stays posted.
          </p>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(16rem, 100%), 1fr))', gap: '0 1rem', marginTop: '0.5rem' }}>
            <div className="gv-field">
              <label>Return date</label>
              <input type="date" required value={returnDate} onChange={(e) => setReturnDate(e.target.value)} />
            </div>
            <div className="gv-field">
              <label>Narration</label>
              <input value={returnNarration} onChange={(e) => setReturnNarration(e.target.value)} placeholder={`Blank = "Return of ${returnFor.company_doc_no ?? ''}"`} />
            </div>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginTop: '0.75rem' }}>
            <button className="gv-btn" style={{ width: 'auto' }} disabled={busy} onClick={() => { if (!returnDate) { fail('Choose the return date.'); return; } setReturnConfirm(true); }}>{busy ? <><VaultWheel size="sm" /> Posting return…</> : 'Confirm — post the Return'}</button>
            <button className="gv-btn-secondary" disabled={busy} onClick={() => { setReturnFor(null); setReturnConfirm(false); }}>Cancel</button>
          </div>
        </div>
      )}

      {/* ---------- return confirmation (pop-up, rule 14; the date/narration
          entry above stays inline) ---------- */}
      {returnFor && returnConfirm && (
        <ConfirmAction
          title={`Post the Return for ${returnFor.company_doc_no ?? 'this document'}?`}
          impact={<>
            {returnFor.party_name} · Return date: <strong>{fmtDate(returnDate)}</strong> · The Return (CVR) <strong>fully reverses</strong> this conversion — recorded effect
            {returnFor.posted_gold_delta !== null && <> (gold {fmtGold(returnFor.posted_gold_delta)} g · cash Rs {fmtRs(returnFor.posted_amount_delta ?? '0')})</>}.
            The original stays posted.
          </>}
          confirmLabel="Confirm — post the Return"
          busyLabel="Posting return…"
          busy={busy}
          onConfirm={() => void doReturn()}
          onCancel={() => setReturnConfirm(false)}
        />
      )}
      </div>
    </div>
  );
}
