'use client';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { focusField, formEnterChain, usePageShortcuts } from '@/components/use-page-shortcuts';
import { EmployeeGuide, useExistingShortcuts } from '@/components/employee-shortcuts';
import { ShortcutStrip } from '@/components/shortcut-strip';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';
import { ListExportButtons } from '@/components/list-export-buttons';
import { RecordTabs, type RecordTabKey } from '@/components/record-tabs';
import { SummaryStrip } from '@/components/summary-strip';
import {
  ActionButton, ConfirmAction, ConfirmDialog, DeletedBadge, DetailsDialog,
  InlineDeleteConfirm, ListEmpty, ListLoading, ShowDeletedToggle, ToneBadge,
} from '@/components/record-actions';
import { NumericInput } from '@/components/numeric-input';
import { SearchSelect } from '@/components/search-select';
import { numericFieldErrors } from '@/lib/numeric';
import { VaultWheel, WaitState } from '@/components/vault-wheel';
import { NO_BRANCH_MESSAGE, preferredBranchId, type MeBranchInfo } from '@/lib/assigned-branch';
import { hasActionRight } from '@/components/permission-matrix';
import { partyOption } from '@/lib/party-option';

// Opening Balances (OB) / Opening Stock (OS) (spec 9.11, Gate 0) —
// separate pages (owner, 17 Dec 2026): /opening-balances renders only
// the Balances section under opening_balances.* rights and
// /opening-stock only the Stock section under opening_stock.* rights
// (view/add/edit/delete/restore/print/export/post each). One shared
// component with a mode prop (the Sales/Stock Items pattern) so the
// document logic never diverges; each route loads only its own type's
// documents and picker data. A branch is OPENED once at least one OB
// and one OS document are posted for it (branch.is_opened, resolved
// server-side). Drafts carry no numbers; posting allocates the dual
// numbers and applies the values immediately and cannot be unposted.
// After opening, the only corrections are dated ADJUSTMENT documents
// that apply a DIFFERENCE on top of the current position — never a
// re-typed final balance/stock. Owner (Company Admin) is
// management-only: the shell guard keeps both pages out of the Owner
// portal, and the sections below additionally hide every
// create/edit/delete/restore/post control for an Owner account.

interface Branch { id: string; name: string; code: string; is_opened: boolean }
interface PartyOpt { id: string; party_code?: string | null; name: string; mobile: string | null }
interface ProductOpt { id: string; name: string; sku: string | null }
interface CounterOpt { id: string; branch_id: string; name: string; i_may_open?: boolean; is_my_counter?: boolean }

interface DocRow {
  id: string;
  branch_id: string;
  company_doc_no: string | null;
  branch_serial_no: string | null;
  as_of_date: string;
  status: string;
  is_adjustment: boolean;
  line_count: string | number;
  total_gold?: string | number;
  total_amount?: string | number;
  total_qty?: string | number;
  total_weight?: string | number;
  deleted_at?: string | null;
  delete_reason?: string | null;
}
interface BalanceLine { id?: string; party_id: string; party_name?: string; gold: string; amount: string; counter_id?: string | null; counter_name?: string | null }
interface StockLine { id?: string; product_id: string; product_name?: string; product_sku?: string | null; qty: string; weight: string; counter_id?: string | null; counter_name?: string | null }
interface BalanceDetail extends DocRow { adjustment_reason?: string | null; lines: BalanceLine[]; totals: { gold: string; amount: string } }
interface StockDetail extends DocRow { adjustment_reason?: string | null; lines: StockLine[]; totals: { qty: string; weight: string } }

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

const selectStyle: React.CSSProperties = { padding: '0.55rem 0.7rem', border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)', width: '100%', background: 'var(--gv-surface)' };
const cellInputStyle: React.CSSProperties = { padding: '0.45rem 0.6rem', border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)', width: '100%', fontSize: '0.95rem' };
const badgeStyle: React.CSSProperties = { display: 'inline-block', fontSize: '0.8rem', padding: '0.1rem 0.55rem', border: '1px solid var(--gv-line)', borderRadius: '999px' };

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
function fmtQty(v: string | number): string {
  return Number(v).toLocaleString('en-PK', { minimumFractionDigits: 3, maximumFractionDigits: 3 });
}
function docText(d: DocRow): string {
  return [
    fmtDate(d.as_of_date), d.status, d.is_adjustment ? 'Adjustment' : '',
    d.company_doc_no ?? '', d.branch_serial_no ?? '', String(d.line_count), d.delete_reason ?? '',
  ].join(' ');
}
function today(): string {
  return new Date().toLocaleDateString('en-CA');
}
/** Parse a numeric text field: '' -> null (blank), invalid -> NaN, else the number. */
function parseNum(v: string): number | null {
  const t = v.trim();
  if (t === '') return null;
  return Number(t);
}

interface SectionShared {
  branch: Branch;
  /** Typed-but-unselected text in a picker blocks saving. */
  branchPickerInvalid: boolean;
  busy: boolean;
  setBusy: (b: boolean) => void;
  notify: (msg: string) => void;
  fail: (msg: string) => void;
  reload: () => Promise<Branch | undefined>;
  /** Effective rights / revokes / Owner flag from /auth/me, resolved by
   * the parent before the section mounts so create/action controls
   * never flash for an account that may not use them. */
  rights: string[] | null;
  revokedRights: string[];
  /** Branch counters for the per-line counter picker (Lane D):
   *  a Manager picks any counter in the branch. A plain employee
   *  gets no picker at all (plainCounter): every line auto-allocates
   *  to their one assigned counter, shown read-only by name; an
   *  unbound plain employee reads "No counter assigned" and lines
   *  save with no counter (branch default, server-decided). */
  counters: CounterOpt[];
  ownCounter: { id: string; name: string } | null;
  plainCounter: boolean;
  isOwner: boolean;
  initialTab: RecordTabKey;
}

interface MeInfo extends MeBranchInfo {
  revokedRights?: string[] | null;
  // Assigned counter from /auth/me (API lane); spellings tolerated
  // until the payload settles. Absent field = older payload, where
  // the line picker keeps its previous behaviour; null = unbound.
  assignedCounter?: string | {
    id?: string | null; counterId?: string | null; counter_id?: string | null;
    name?: string | null; counterName?: string | null; counter_name?: string | null;
    mayUseAnyCounter?: boolean;
  } | null;
  mayUseAnyCounter?: boolean;
}

function ownCounterOf(me: MeInfo | null): { id: string; name: string } | null {
  const c = me?.assignedCounter;
  if (!c) return null;
  if (typeof c === 'string') return { id: c, name: '' };
  const id = c.id ?? c.counterId ?? c.counter_id ?? '';
  return id ? { id, name: c.name ?? c.counterName ?? c.counter_name ?? '' } : null;
}

/** Manager-authorised for every counter (counters.manage, the API's
 *  mayUseAnyCounter verdict) or a '*' employee account. */
function mayUseAnyCounterOf(me: MeInfo | null): boolean {
  if (!me) return false;
  if (me.mayUseAnyCounter || (typeof me.assignedCounter === 'object' && me.assignedCounter?.mayUseAnyCounter)) return true;
  const rights = me.rights ?? [];
  if (rights.includes('*')) return true;
  return rights.includes('counters.manage') && !(me.revokedRights ?? []).includes('counters.manage');
}

export default function OpeningBalancesStockPage({ mode }: { mode: 'balances' | 'stock' }) {
  const isBal = mode === 'balances';
  const kind = isBal ? 'balance' : 'stock';
  const ownLabel = isBal ? 'Opening Balances' : 'Opening Stock';
  const otherLabel = isBal ? 'Opening Stock' : 'Opening Balances';
  const [noBranch, setNoBranch] = useState(false);
  const [branch, setBranch] = useState<Branch | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [docs, setDocs] = useState<DocRow[]>([]);
  const [deletedDocs, setDeletedDocs] = useState<DocRow[] | null>(null);
  const [showDeleted, setShowDeleted] = useState(false);
  const [parties, setParties] = useState<PartyOpt[]>([]);
  const [products, setProducts] = useState<ProductOpt[]>([]);
  const [counters, setCounters] = useState<CounterOpt[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [rights, setRights] = useState<string[] | null>(null);
  const [revokedRights, setRevokedRights] = useState<string[]>([]);
  const [isOwner, setIsOwner] = useState(false);
  const [ownCounter, setOwnCounter] = useState<{ id: string; name: string } | null>(null);
  const [plainCounter, setPlainCounter] = useState(false);
  // ?tab=create|existing deep link (e.g. carried over by the legacy
  // /openings redirect) opens that tab; masters open on Existing.
  const [initialTab] = useState<RecordTabKey>(() => {
    if (typeof window === 'undefined') return 'existing';
    return new URLSearchParams(window.location.search).get('tab') === 'create' ? 'create' : 'existing';
  });

  const branchDocs = useMemo(
    () => (branch ? docs.filter((d) => d.branch_id === branch.id) : []),
    [docs, branch],
  );

  const loadAll = useCallback(async (keepBranch?: string): Promise<Branch | undefined> => {
    try {
      // Only this page's document type is loaded — an OB-only account
      // never fetches Opening Stock documents, and vice versa.
      const [profile, rows, me] = await Promise.all([
        api<{ branches: Branch[] }>('/company/profile'),
        api<DocRow[]>(`/openings/${kind}`),
        api<MeInfo>('/auth/me').catch(() => null),
      ]);
      setDocs(rows);
      setRights(me?.rights ?? null);
      setRevokedRights(me?.revokedRights ?? []);
      setIsOwner((me?.roles ?? []).includes('Owner'));
      setOwnCounter(ownCounterOf(me));
      setPlainCounter(!!me && 'assignedCounter' in me
        && !(me.roles ?? []).includes('Owner')
        && !(me.roles ?? []).includes('SaaS Admin')
        && !mayUseAnyCounterOf(me));
      // Single-branch employee: openings are for the fixed branch only.
      const fixedId = preferredBranchId(me, profile.branches);
      const selected = profile.branches.find((b) => b.id === (keepBranch || fixedId));
      setBranch(selected ?? null);
      setNoBranch(!selected);
      setLoaded(true);
      return selected;
    } catch (err: any) { setError(err.message); setLoaded(true); return undefined; }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind]);

  const loadDeleted = useCallback(async (forBranch: string) => {
    if (!forBranch) return;
    try {
      setDeletedDocs(await api<DocRow[]>(`/openings/${kind}?branchId=${forBranch}&deleted=1`));
    } catch (err: any) { setError(err.message); }
  }, [kind]);

  useEffect(() => {
    loadAll();
    (async () => {
      // Picker data for this page only: parties for OB, products for OS.
      try { setCounters(await api<CounterOpt[]>('/counters?picker=1')); } catch { setCounters([]); }
      if (isBal) {
        try { setParties(await api<PartyOpt[]>('/parties?picker=1&limit=200')); } catch (err: any) { (/Missing right/.test(err.message ?? '') ? undefined : setError(err.message)); }
      } else {
        try { setProducts(await api<ProductOpt[]>('/products?picker=1&limit=200')); } catch (err: any) { (/Missing right/.test(err.message ?? '') ? undefined : setError(err.message)); }
      }
    })();
  }, [loadAll, isBal]);

  useEffect(() => { if (showDeleted && branch) loadDeleted(branch.id); }, [showDeleted, branch, loadDeleted]);

  const reload = useCallback(async (): Promise<Branch | undefined> => {
    const fresh = await loadAll(branch?.id);
    if (showDeleted && branch) loadDeleted(branch.id);
    return fresh;
  }, [loadAll, loadDeleted, branch, showDeleted]);

  const notify = useCallback((msg: string) => { setError(''); setNotice(msg); }, []);
  const fail = useCallback((msg: string) => { setNotice(''); setError(msg); }, []);

  const hasPosted = branchDocs.some((d) => d.status === 'posted');
  const opened = branch?.is_opened ?? false;

  const shared: SectionShared | null = branch ? {
    branch, branchPickerInvalid: false, busy, setBusy, notify, fail, reload,
    rights, revokedRights, isOwner, initialTab, counters, ownCounter, plainCounter,
  } : null;

  return (
    <div>
      {error && <p className="gv-error">{error}</p>}
      {notice && <p data-gv-success style={{ color: 'var(--gv-accent)' }}>{notice}</p>}

      {!loaded && <WaitState size="md" />}
      {noBranch && <p className="gv-error">{NO_BRANCH_MESSAGE}</p>}

      {branch && shared && (
        <>
          <div className="gv-card" style={{ padding: '1rem 1.25rem', marginBottom: '1.25rem', borderLeft: '0.25rem solid var(--gv-accent)' }}>
            {opened ? (
              <p style={{ margin: 0 }}>
                <span style={{ ...badgeStyle, borderColor: 'var(--gv-accent)', color: 'var(--gv-accent)' }}>Opened</span>
              </p>
            ) : hasPosted ? (
              <p style={{ margin: 0 }}>
                <strong>Partially opened</strong> — {ownLabel} posted, {otherLabel} still needed.
              </p>
            ) : (
              <p style={{ margin: 0 }}><strong>Not opened.</strong> {ownLabel} document still needed.</p>
            )}
          </div>

          {isBal ? (
            <BalanceSection
              {...shared}
              docs={branchDocs}
              deletedDocs={deletedDocs}
              showDeleted={showDeleted}
              onToggleDeleted={setShowDeleted}
              parties={parties}
            />
          ) : (
            <StockSection
              {...shared}
              docs={branchDocs}
              deletedDocs={deletedDocs}
              showDeleted={showDeleted}
              onToggleDeleted={setShowDeleted}
              products={products}
            />
          )}
        </>
      )}
    </div>
  );
}

/* ------------------------------ shared bits ------------------------------ */

function StatusBadge({ doc }: { doc: DocRow }) {
  if (doc.deleted_at) return <DeletedBadge />;
  return (
    <>
      {doc.status === 'posted' ? <ToneBadge tone="ok">Posted</ToneBadge> : <ToneBadge tone="muted">Draft</ToneBadge>}
      {doc.is_adjustment && <> <ToneBadge tone="muted">Adjustment</ToneBadge></>}
    </>
  );
}

interface MathsPuzzle { a: number; b: number; op: '+' | '−' | '×'; answer: number }
function newMathsPuzzle(): MathsPuzzle {
  const ops = ['+', '−', '×'] as const;
  const op = ops[Math.floor(Math.random() * ops.length)];
  if (op === '×') {
    const a = 3 + Math.floor(Math.random() * 10);
    const b = 3 + Math.floor(Math.random() * 7);
    return { a, b, op, answer: a * b };
  }
  const a = 12 + Math.floor(Math.random() * 78);
  const b = 7 + Math.floor(Math.random() * (op === '−' ? a - 6 : 78));
  return { a, b, op, answer: op === '+' ? a + b : a - b };
}

/* --------------------------- Opening Balances ---------------------------- */

/** Counter options for one opening line: counters this employee may
 *  allocate to (own counter, or any for a Manager), plus the line's
 *  already-saved counter so an edit never silently drops it. */
function lineCounterOptions(counters: CounterOpt[], branchId: string, currentId: string) {
  return counters
    .filter((c) => c.branch_id === branchId && (c.i_may_open || c.id === currentId))
    .map((c) => ({ id: c.id, label: c.name, searchText: c.name }));
}

interface EditBalLine {
  key: number; partyId: string; gold: string; amount: string; counterId: string;
  /** Saved-record line (Edit): delete needs the maths puzzle; a line
   *  added in this unsaved session needs a plain confirm. */
  saved?: boolean;
}

function BalanceSection(props: SectionShared & {
  docs: DocRow[];
  deletedDocs: DocRow[] | null;
  showDeleted: boolean;
  onToggleDeleted: (v: boolean) => void;
  parties: PartyOpt[];
}) {
  const { branch, docs, busy, setBusy } = props;
  const { markPickerInvalid, pickerErrorKeys } = usePickerInvalid();
  const keyRef = useRef(0);
  const dateRef = useRef<HTMLInputElement | null>(null);
  const firstPartyRef = useRef<HTMLInputElement | null>(null);
  const firstGoldRef = useRef<HTMLInputElement | null>(null);
  const firstAmountRef = useRef<HTMLInputElement | null>(null);
  const nextKey = () => ++keyRef.current;
  const blankLine = (): EditBalLine => ({ key: nextKey(), partyId: '', gold: '', amount: '', counterId: props.plainCounter ? (props.ownCounter?.id ?? '') : '' });

  const [tab, setTab] = useState<RecordTabKey>(props.initialTab);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [asOfDate, setAsOfDate] = useState(today());
  const [isAdjustment, setIsAdjustment] = useState(false);
  const [adjustmentReason, setAdjustmentReason] = useState('');
  const [lines, setLines] = useState<EditBalLine[]>([blankLine()]);
  const [zeroConfirmed, setZeroConfirmed] = useState(false);
  const [view, setView] = useState<BalanceDetail | null>(null);
  const [confirm, setConfirm] = useState<{ doc: DocRow; detail: BalanceDetail } | null>(null);
  const [restoring, setRestoring] = useState<DocRow | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteReason, setDeleteReason] = useState('');
  const shownDocs = props.showDeleted ? props.deletedDocs : docs;
  const pager = useRecordPager(shownDocs ?? [], docText);
  const [detailsId, setDetailsId] = useState<string | null>(null);

  // Separate-page rights (owner, 17 Dec 2026): this section answers
  // only to opening_balances.* — a revoke here never touches the other page.
  // Owner is management-only: no create/edit/delete/restore/post UI.
  const pageKey = 'opening_balances';
  const canCreate = !props.isOwner
    && hasActionRight(props.rights, pageKey, editingId ? 'edit' : 'add', props.revokedRights);
  const effectiveTab: RecordTabKey = canCreate ? tab : 'existing';
  const panelOpen = effectiveTab === 'create';

  const branchOpened = branch.is_opened;
  const effectiveAdjustment = branchOpened ? true : isAdjustment;
  const existingDrafts = docs.filter((d) => d.status === 'draft');
  const hasPosted = docs.some((d) => d.status === 'posted');

  const parsed = lines.map((l) => ({ ...l, goldN: parseNum(l.gold), amountN: parseNum(l.amount) }));
  const complete = parsed.filter((l) => l.partyId);
  const totals = complete.reduce(
    (acc, l) => ({ gold: acc.gold + (l.goldN ?? 0), amount: acc.amount + (l.amountN ?? 0) }),
    { gold: 0, amount: 0 },
  );
  const dupParties = useMemo(() => {
    const seen = new Set<string>(); const dups = new Set<string>();
    for (const l of complete) { if (seen.has(l.partyId)) dups.add(l.partyId); seen.add(l.partyId); }
    return dups;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lines]);
  const zeroLines = complete.filter((l) => (l.goldN ?? 0) === 0 && (l.amountN ?? 0) === 0);
  const partyName = (id: string) => props.parties.find((p) => p.id === id)?.name ?? id;

  function resetForm() {
    setEditingId(null);
    setAsOfDate(today());
    setIsAdjustment(false);
    setAdjustmentReason('');
    setLines([blankLine()]);
    setZeroConfirmed(false);
  }

  async function openEdit(doc: DocRow) {
    if (props.isOwner) return;
    setDetailsId(null);
    props.fail(''); props.notify('');
    try {
      const detail = await api<BalanceDetail>(`/openings/balance/${doc.id}`);
      setEditingId(doc.id);
      setAsOfDate(String(detail.as_of_date).slice(0, 10));
      setIsAdjustment(detail.is_adjustment);
      setAdjustmentReason(detail.adjustment_reason ?? '');
      setLines(detail.lines.length > 0
        ? detail.lines.map((l) => ({ key: nextKey(), partyId: l.party_id, gold: String(l.gold), amount: String(l.amount), counterId: props.plainCounter ? (props.ownCounter?.id ?? '') : (l.counter_id ?? ''), saved: true }))
        : [blankLine()]);
      setZeroConfirmed(false);
      setView(null);
      setTab('create');
    } catch (err: any) { props.fail(err.message); }
  }

  async function toggleDetails(doc: DocRow) {
    setDetailsId(doc.id);
    if (props.showDeleted) return;
    props.fail('');
    try { setView(await api<BalanceDetail>(`/openings/balance/${doc.id}`)); setConfirm(null); }
    catch (err: any) { props.fail(err.message); }
  }

  async function openPostConfirm(doc: DocRow) {
    if (props.isOwner) return;
    props.fail('');
    try {
      const detail = await api<BalanceDetail>(`/openings/balance/${doc.id}`);
      setConfirm({ doc, detail });
    } catch (err: any) { props.fail(err.message); }
  }

  function validate(): {
    partyId: string; gold: string; amount: string; counterId?: string }[] | null {
    if (props.branchPickerInvalid || pickerErrorKeys(lines.flatMap((l) => props.plainCounter ? [`form:${l.key}`] : [`form:${l.key}`, `form:counter:${l.key}`]))) { props.fail('A search field has typed text that is not selected from the list. Select it from the list, or clear it, before saving.'); return null; }
    if (!asOfDate) { props.fail('Choose the as-of date.'); return null; }
    if (asOfDate > today()) { props.fail('The as-of date cannot be in the future.'); return null; }
    if (effectiveAdjustment && adjustmentReason.trim().length < 3) {
      props.fail('An adjustment document needs a correction reason (at least 3 characters).');
      return null;
    }
    const out: { partyId: string; gold: string; amount: string; counterId?: string }[] = [];
    for (const l of parsed) {
      const touched = l.partyId || l.gold.trim() !== '' || l.amount.trim() !== '';
      if (!touched) continue;
      if (!l.partyId) { props.fail('Every line needs a party — choose one, or clear the line.'); return null; }
      if (Number.isNaN(l.goldN) || Number.isNaN(l.amountN)) { props.fail(`The line for ${partyName(l.partyId)} has a value that is not a number.`); return null; }
      out.push({ partyId: l.partyId, gold: String(l.goldN ?? 0), amount: String(l.amountN ?? 0), counterId: props.plainCounter ? (props.ownCounter?.id || undefined) : (l.counterId || undefined) });
    }
    if (out.length === 0) { props.fail('Add at least one complete line before saving the draft.'); return null; }
    if (zeroLines.length > 0 && !zeroConfirmed) {
      props.fail('Some lines have both gold and amount at zero. Delete them, or tick "These zero lines are genuine" below the line editor.');
      return null;
    }
    return out;
  }

  async function saveDraft(e: React.FormEvent) {
    if (props.isOwner) return;
    e.preventDefault();
    { const numErrs = numericFieldErrors(); if (numErrs.length) { props.fail(numErrs.join(' ')); return; } }
    const validLines = validate();
    if (!validLines) return;
    setBusy(true); props.fail(''); props.notify('');
    const payload = {
      asOfDate,
      isAdjustment: effectiveAdjustment,
      adjustmentReason: effectiveAdjustment ? adjustmentReason.trim() : undefined,
      lines: validLines,
    };
    try {
      if (editingId) {
        await api(`/openings/balance/${editingId}`, { method: 'PATCH', body: JSON.stringify(payload) });
        props.notify('Opening Balance draft updated.');
      } else {
        await api('/openings/balance', { method: 'POST', body: JSON.stringify({ branchId: branch.id, ...payload }) });
        props.notify('Draft created.');
      }
      const wasEditing = Boolean(editingId);
      resetForm();
      await props.reload();
      if (wasEditing) setTab('existing');
    } catch (err: any) { props.fail(err.message); } finally { setBusy(false); }
  }

  async function doPost() {
    if (props.isOwner) return;
    if (!confirm) return;
    setBusy(true); props.fail(''); props.notify('');
    try {
      const r = await api<any>(`/openings/balance/${confirm.doc.id}/post`, { method: 'POST', body: '{}' });
      const companyNo = r.companyDocNo ?? r.company_doc_no ?? '';
      const serialNo = r.branchSerialNo ?? r.branch_serial_no ?? '';
      setConfirm(null);
      setDetailsId(null);
      const fresh = await props.reload();
      let msg = `Posted — Company document no. ${companyNo} · Branch serial ${serialNo}.`;
      if (fresh?.is_opened && !branchOpened) msg += ` ${branch.name} is now opened.`;
      props.notify(msg);
    } catch (err: any) {
      props.fail(err.message);
      setConfirm(null);
      await props.reload();
    } finally { setBusy(false); }
  }

  async function doDelete(id: string) {
    if (props.isOwner) return;
    if (deleteReason.trim().length < 3) { props.fail('A delete reason of at least 3 characters is required.'); return; }
    setBusy(true); props.fail('');
    try {
      await api(`/openings/balance/${id}`, { method: 'DELETE', body: JSON.stringify({ reason: deleteReason.trim() }) });
      setDeletingId(null); setDeleteReason(''); setDetailsId(null);
      props.notify('Draft deleted.');
      if (editingId === id) { resetForm(); setTab('existing'); }
      await props.reload();
    } catch (err: any) { props.fail(err.message); } finally { setBusy(false); }
  }

  async function restore(id: string) {
    if (props.isOwner) return;
    setBusy(true); props.fail(''); props.notify('');
    try {
      await api(`/openings/balance/${id}/restore`, { method: 'POST', body: '{}' });
      setDetailsId(null);
      props.notify('Draft restored.');
      await props.reload();
    } catch (err: any) { props.fail(err.message); } finally { setBusy(false); }
  }

  function closePanel() { resetForm(); setTab('existing'); }

  const [lineDelete, setLineDelete] = useState<{ key: number; puzzle: MathsPuzzle | null } | null>(null);
  const [puzzleAnswer, setPuzzleAnswer] = useState('');
  const [puzzleError, setPuzzleError] = useState('');
  function requestDeleteLine(line: EditBalLine) {
    setPuzzleAnswer(''); setPuzzleError('');
    setLineDelete({ key: line.key, puzzle: line.saved ? newMathsPuzzle() : null });
  }
  function confirmDeleteLine() {
    if (!lineDelete) return;
    if (lineDelete.puzzle) {
      const given = Number(puzzleAnswer.trim());
      if (puzzleAnswer.trim() === '' || !Number.isInteger(given) || given !== lineDelete.puzzle.answer) {
        setPuzzleError('Wrong answer — line not deleted. Solve the new puzzle.');
        setPuzzleAnswer('');
        setLineDelete({ ...lineDelete, puzzle: newMathsPuzzle() });
        return;
      }
    }
    setLines((rows) => {
      const next = rows.filter((r) => r.key !== lineDelete.key);
      return next.length > 0 ? next : [blankLine()];
    });
    setLineDelete(null); setPuzzleAnswer(''); setPuzzleError('');
  }
  function focusLineParty(key: number) {
    const input = document.querySelector<HTMLInputElement>(`tr[data-gv-line="${key}"] input`);
    input?.focus(); input?.select();
  }
  // Esc clears the line holding focus (else the first line).
  function clearFocusedLine() {
    const row = (document.activeElement as HTMLElement | null)?.closest?.('tr[data-gv-line]') as HTMLElement | null;
    const target = lines.find((l) => l.key === Number(row?.dataset.gvLine)) ?? lines[0];
    if (!target) return;
    setLines((rows) => rows.map((r) => (r.key === target.key ? { ...r, partyId: '', gold: '', amount: '' } : r)));
    setTimeout(() => focusLineParty(target.key), 0);
  }

  // Gold Cast scheme on Create: F2 Save Record, F4 Party, F8 Gold,
  // F9 Amount, Esc Clear line, Enter Next field (formEnterChain).
  // On Existing, Esc closes the post-confirm / view / delete prompts.
  usePageShortcuts({
    onSave: panelOpen ? () => { void saveDraft({ preventDefault: () => {} } as React.FormEvent); } : undefined,
    saveEnabled: !busy,
    onF4: panelOpen ? () => { firstPartyRef.current?.focus(); firstPartyRef.current?.select(); } : undefined,
    onF8: panelOpen ? () => { firstGoldRef.current?.focus(); firstGoldRef.current?.select(); } : undefined,
    onF9: panelOpen ? () => { firstAmountRef.current?.focus(); firstAmountRef.current?.select(); } : undefined,
    onEsc: panelOpen
      ? clearFocusedLine
      : confirm
        ? () => setConfirm(null)
        : view
          ? () => setView(null)
          : deletingId
            ? () => setDeletingId(null)
            : undefined,
  });

  // Existing-tab keys (owner scheme): F2 New / F8 Search / Esc Clear
  // search. Gated off while a post-confirm / view / delete / details /
  // restore panel is open, so F2-new never abandons that entry and Esc
  // keeps closing it first. Focus is re-aimed at the as-of date after
  // the helper's first-field focus.
  useExistingShortcuts({
    active: canCreate && effectiveTab === 'existing'
      && !confirm && !view && !deletingId && !detailsId && !restoring,
    onNew: () => {
      setTab('create');
      props.onToggleDeleted(false);
      setTimeout(() => focusField(dateRef), 80);
    },
  });

  // The record's action set (Details excluded), rendered identically
  // in the table row and in the Details pop-up footer. Edit closes the
  // pop-up into the form; Post/Delete/Restore stack their Rule 14
  // confirmation on top of it.
  function docActions(d: DocRow) {
    if (props.isOwner) return null;
    const can = (action: string) => hasActionRight(props.rights, pageKey, action, props.revokedRights);
    return (
      <>
        {!props.showDeleted && d.status === 'draft' && (
          <>
            {can('edit') && (<ActionButton action="edit" pageKey="opening_balances" onClick={() => void openEdit(d)}>
              
              Edit
            </ActionButton>)}

            {can('post') && (<ActionButton action="post" pageKey="opening_balances" disabled={busy} onClick={() => void openPostConfirm(d)}>
              
              Post
            </ActionButton>)}

            {can('delete') && (<ActionButton action="delete" pageKey="opening_balances" onClick={() => { setDeletingId(d.id); setDeleteReason(''); }}>
              
              Delete
            </ActionButton>)}

          </>
        )}
        {props.showDeleted && can('restore') && (
          <ActionButton action="restore" pageKey="opening_balances" disabled={busy} onClick={() => setRestoring(d)}>
            
            Restore
          </ActionButton>
        )}
      </>
    );
  }

  const detailsDoc = detailsId ? (shownDocs ?? []).find((d) => d.id === detailsId) ?? null : null;

  // Summary strip (Existing tab, this branch): whole live document set,
  // never the current page/search. Net figures sum POSTED documents
  // only (adjustments included — they are part of the net position);
  // drafts have applied nothing. Deleted joins only while Show-deleted
  // is on and the loaded deleted count is non-zero.
  const postedDocs = docs.filter((d) => d.status === 'posted');
  const deletedCount = props.deletedDocs?.length ?? 0;
  const summary = [
    {
      label: 'OB documents', value: docs.length,
      onClick: () => { props.onToggleDeleted(false); pager.setQuery(''); },
      active: !props.showDeleted && pager.query === '',
    },
    {
      label: 'Posted', value: postedDocs.length, tone: 'post',
      onClick: () => { props.onToggleDeleted(false); pager.setQuery('posted'); },
      active: !props.showDeleted && pager.query === 'posted',
    },
    {
      label: 'Drafts', value: docs.filter((d) => d.status === 'draft').length, tone: 'edit',
      onClick: () => { props.onToggleDeleted(false); pager.setQuery('draft'); },
      active: !props.showDeleted && pager.query === 'draft',
    },
    { label: 'Net gold posted (g)', value: fmtGold(postedDocs.reduce((sum, d) => sum + Number(d.total_gold ?? 0), 0)), tone: 'updateRate' },
    { label: 'Net amount posted (Rs)', value: fmtRs(postedDocs.reduce((sum, d) => sum + Number(d.total_amount ?? 0), 0)), tone: 'pay' },
    ...(props.showDeleted && deletedCount > 0
      ? [{ label: 'Deleted', value: deletedCount, tone: 'delete', onClick: () => props.onToggleDeleted(false), active: true }]
      : []),
  ];

  return (
    <div className="gv-card" style={{ padding: '1.25rem', marginBottom: '1.25rem' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
        <h3 className="gv-visually-hidden">Opening Balances (OB)</h3>
        <ShowDeletedToggle
          showDeleted={props.showDeleted}
          noun="documents"
          onToggle={() => {
            const next = !props.showDeleted;
            props.onToggleDeleted(next);
            if (next) setTab('existing');
            setDetailsId(null);
            setDeletingId(null);
          }}
        />
      </div>

      {(canCreate || editingId) && (
      <RecordTabs
        createLabel={editingId ? 'Edit Opening Balance' : 'Create New Opening Balance'}
        existingLabel={`Existing Opening Balances (${docs.length})`}
        active={tab}
        onChange={(next) => {
          setTab(next);
          if (next === 'create') props.onToggleDeleted(false);
        }}
      />
      )}
      {effectiveTab === 'create' ? (
        <ShortcutStrip bold separator=" || " keys={[
          { kbd: 'F2', label: 'Save Record' },
          { kbd: 'F4', label: 'Party' },
          { kbd: 'F8', label: 'Gold' },
          { kbd: 'F9', label: 'Amount' },
          { kbd: 'Esc', label: 'Clear line' },
          { kbd: 'Enter', label: 'Next field' },
        ]} />
      ) : (
        <EmployeeGuide mode="existing" />
      )}

      {effectiveTab === 'create' && (
            <form noValidate onSubmit={saveDraft} onKeyDown={formEnterChain} data-enter-chain style={{ border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)', padding: '1rem', marginBottom: '1rem' }}>
              {!editingId && branchOpened && <h4 style={{ marginTop: 0 }}>New adjustment document</h4>}

              {editingId === null && existingDrafts.length > 0 && (
                <p style={{ borderLeft: '0.25rem solid var(--gv-warn)', padding: '0.5rem 0.75rem', background: 'var(--gv-bg)', margin: '0 0 1rem' }}>
                  A draft Opening Balance document already exists for this branch (as of {fmtDate(existingDrafts[0].as_of_date)}).
                  Check you are not entering the same figures twice.
                </p>
              )}
              {editingId === null && !branchOpened && hasPosted && (
                <p style={{ borderLeft: '0.25rem solid var(--gv-warn)', padding: '0.5rem 0.75rem', background: 'var(--gv-bg)', margin: '0 0 1rem' }}>
                  A posted Opening Balance document already exists for this branch. Multiple opening documents add together — continue only if this is intentional.
                </p>
              )}

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(16rem, 100%), 1fr))', gap: '0 1rem' }}>
                <div className="gv-field">
                  <label>As-of date</label>
                  <input ref={dateRef} type="date" required value={asOfDate} onChange={(e) => setAsOfDate(e.target.value)} />
                </div>
                <div className="gv-field">
                  <label style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', cursor: branchOpened ? 'default' : 'pointer', color: 'var(--gv-ink)', fontSize: '1rem' }}>
                    <input type="checkbox" checked={effectiveAdjustment} disabled={branchOpened} onChange={(e) => setIsAdjustment(e.target.checked)} />
                    This is an adjustment (correction) document
                  </label>
                </div>
              </div>
              {effectiveAdjustment && (
                <>
                  <p style={{ borderLeft: '0.25rem solid var(--gv-accent)', padding: '0.5rem 0.75rem', background: 'var(--gv-bg)' }}>
                    <strong>Enter the correction DIFFERENCE (+/−), not the final balance.</strong>
                  </p>
                  <div className="gv-field">
                    <label>Correction reason (required)</label>
                    <input value={adjustmentReason} onChange={(e) => setAdjustmentReason(e.target.value)} placeholder="What is being corrected" />
                  </div>
                </>
              )}

              <div style={{ overflowX: 'auto' }}>
                <div className="gv-table-wrap">
                <table className="gv-table">
                  <thead>
                    <tr><th>Party</th><th>Counter</th><th className="gv-num">Gold (g) −/+</th><th className="gv-num">Amount (Rs) −/+</th><th></th></tr>
                    <tr className="gv-gc-cart-totals">
                      <th aria-label={`${complete.length} line(s)`}>{complete.length} line{complete.length === 1 ? '' : 's'}</th>
                      <th></th>
                      <th className="gv-num" aria-label={`Total Gold ${fmtGold(totals.gold)} g`}>{fmtGold(totals.gold)} g</th>
                      <th className="gv-num" aria-label={`Total Amount ${fmtRs(totals.amount)} PKR`}>{fmtRs(totals.amount)} PKR</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {lines.map((l, i) => {
                      const p = parsed[i];
                      const isZero = !!l.partyId && (p.goldN ?? 0) === 0 && (p.amountN ?? 0) === 0;
                      const isDup = !!l.partyId && dupParties.has(l.partyId);
                      return (
                        <tr key={l.key} data-gv-line={l.key}>
                          <td style={{ minWidth: '14rem' }}>
                            <div className="gv-field" style={{ marginBottom: 0 }} ref={i === 0 ? (el) => { firstPartyRef.current = el?.querySelector('input') ?? null; } : undefined}>
                              <SearchSelect
                                ariaLabel="Party"
                                placeholder="Select party…"
                                emptyText="No party found"
                                value={l.partyId}
                                options={props.parties.map(partyOption)}
                                onChange={(id) => setLines((ls) => ls.map((x) => x.key === l.key ? { ...x, partyId: id } : x))}
                                onInvalidChange={markPickerInvalid(`form:${l.key}`)}
                              />
                            </div>
                            {isDup && <div className="gv-error" style={{ margin: '0.25rem 0 0' }}>Same party twice — the lines will be added together.</div>}
                            {isZero && <div className="gv-error" style={{ margin: '0.25rem 0 0' }}>Both values are zero — delete this line or confirm it below.</div>}
                          </td>
                          <td style={{ minWidth: '11rem' }}>
                            {props.plainCounter ? (
                              <span aria-label={props.ownCounter ? `Counter: ${props.ownCounter.name || props.counters.find((c) => c.id === props.ownCounter?.id)?.name || 'Assigned counter'}` : 'No counter assigned'}>
                                {props.ownCounter
                                  ? (props.ownCounter.name || props.counters.find((c) => c.id === props.ownCounter?.id)?.name || 'Assigned counter')
                                  : 'No counter assigned'}
                              </span>
                            ) : (
                              <div className="gv-field" style={{ marginBottom: 0 }}>
                                <SearchSelect
                                  ariaLabel="Counter"
                                  placeholder="Branch default"
                                  emptyText="No counter in this branch"
                                  value={l.counterId}
                                  options={lineCounterOptions(props.counters, branch.id, l.counterId)}
                                  onChange={(id) => setLines((ls) => ls.map((x) => x.key === l.key ? { ...x, counterId: id } : x))}
                                  onInvalidChange={markPickerInvalid(`form:counter:${l.key}`)}
                                />
                              </div>
                            )}
                          </td>
                          <td><NumericInput kind="signedGold" label="Opening gold (g)" aria-label="Opening gold (g)" ref={i === 0 ? firstGoldRef : undefined} value={l.gold} onChange={(e) => setLines((ls) => ls.map((x) => x.key === l.key ? { ...x, gold: e.target.value } : x))} style={{ ...cellInputStyle, textAlign: 'right' }} placeholder="- advance / + we owe" /></td>
                          <td><NumericInput kind="signedAmount" label="Opening amount (Rs)" aria-label="Opening amount (Rs)" ref={i === 0 ? firstAmountRef : undefined} value={l.amount} onChange={(e) => setLines((ls) => ls.map((x) => x.key === l.key ? { ...x, amount: e.target.value } : x))} style={{ ...cellInputStyle, textAlign: 'right' }} placeholder="- advance / + we owe" /></td>
                          <td style={{ whiteSpace: 'nowrap' }}>
                            <ActionButton action="edit" noEditFocus onClick={() => focusLineParty(l.key)}>Edit</ActionButton>{' '}
                            <ActionButton action="delete" onClick={() => requestDeleteLine(l)}>Delete</ActionButton>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                </div>
              </div>
              <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', flexWrap: 'wrap', marginTop: '0.75rem' }}>
                <ActionButton action="add" noSaveConfirm onClick={() => {
                  const line = blankLine();
                  setLines((ls) => [...ls, line]);
                  setTimeout(() => focusLineParty(line.key), 0);
                }}>Add</ActionButton>
                {zeroLines.length > 0 && (
                  <label style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', cursor: 'pointer' }}>
                    <input type="checkbox" checked={zeroConfirmed} onChange={(e) => setZeroConfirmed(e.target.checked)} /> These zero lines are genuine — keep them
                  </label>
                )}
              </div>
              <div style={{ display: 'flex', gap: '0.5rem', marginTop: '1rem', flexWrap: 'wrap' }}>
                <button className="gv-btn" type="submit" disabled={busy || complete.length === 0} style={{ width: 'auto' }}>
                  {busy ? <><VaultWheel size="sm" /> Saving…</> : editingId ? 'Save changes' : 'Create draft'}
                </button>
                <button type="button" className="gv-btn-secondary" onClick={closePanel}>Cancel</button>
              </div>
            </form>
      )}

      {lineDelete && (() => {
        const l = lines.find((x) => x.key === lineDelete.key);
        if (!l) return null;
        const lineText = <><strong>{l.partyId ? partyName(l.partyId) : 'blank line'}</strong>{l.gold ? <>, Gold <strong>{fmtGold(l.gold)} g</strong></> : null}{l.amount ? <>, Amount <strong>{fmtRs(l.amount)} PKR</strong></> : null}</>;
        return (
          <ConfirmDialog
            title={lineDelete.puzzle ? 'Saved line — solve to delete' : 'Delete this line?'}
            onCancel={() => { setLineDelete(null); setPuzzleAnswer(''); setPuzzleError(''); }}
          >
            {lineDelete.puzzle ? (
              <>
                <p style={{ margin: '0 0 0.7rem' }}>This line is from the saved record: {lineText}. Solve the maths puzzle to delete it.</p>
                <div className="gv-field" style={{ marginBottom: '0.5rem' }}>
                  <label htmlFor="gv-ob-puzzle">What is {lineDelete.puzzle.a} {lineDelete.puzzle.op} {lineDelete.puzzle.b}?</label>
                  <input id="gv-ob-puzzle" aria-label="Maths puzzle answer" inputMode="numeric" autoComplete="off"
                    value={puzzleAnswer}
                    onChange={(e) => { setPuzzleAnswer(e.target.value); setPuzzleError(''); }}
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); confirmDeleteLine(); } }}
                    placeholder="Answer" />
                </div>
                {puzzleError && <p className="gv-error" role="alert" style={{ margin: '0 0 0.5rem' }}>{puzzleError}</p>}
              </>
            ) : (
              <p style={{ margin: '0 0 0.9rem' }}>Delete {lineText}? This record is not saved yet.</p>
            )}
            <div className="gv-dialog-actions">
              <ActionButton action="cancel" onClick={() => { setLineDelete(null); setPuzzleAnswer(''); setPuzzleError(''); }}>Cancel</ActionButton>
              <ActionButton action="delete" onClick={confirmDeleteLine}>Delete</ActionButton>
            </div>
          </ConfirmDialog>
        );
      })()}

      {effectiveTab === 'existing' && (
        <>
          <SummaryStrip items={summary} />
          {shownDocs === null && <ListLoading />}
          {shownDocs !== null && shownDocs.length === 0 && (
            <ListEmpty>{props.showDeleted ? 'No deleted opening balance documents for this branch.' : 'No opening balance documents for this branch yet.'}</ListEmpty>
          )}
          {shownDocs !== null && shownDocs.length > 0 && (
            <>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
                <div style={{ flex: '1 1 20rem', minWidth: 0 }}>
                  <RecordPagerBar pager={pager} noun="documents" />
                </div>
                <ListExportButtons
                  title={props.showDeleted ? 'Deleted Opening Balances (OB)' : 'Opening Balances (OB)'}
                  pageKey="opening_balances"
                  rows={pager.filteredRows}
                  criteria={[
                    `Branch: ${branch.name} (${branch.code})`,
                    props.showDeleted ? 'Deleted records' : '',
                    pager.query.trim() ? `Search: "${pager.query.trim()}"` : '',
                  ].filter(Boolean).join(' · ')}
                  columns={[
                    { header: 'Document', value: (d) => d.company_doc_no ?? 'Draft', width: 20 },
                    { header: 'Branch serial', value: (d) => d.branch_serial_no, width: 16 },
                    { header: 'As-of date', value: (d) => d.as_of_date, kind: 'date' },
                    { header: 'Status', value: (d) => (d.deleted_at ? 'Deleted' : `${d.status === 'posted' ? 'Posted' : 'Draft'}${d.is_adjustment ? ' · Adjustment' : ''}`), width: 22 },
                    { header: 'Lines', value: (d) => Number(d.line_count), kind: 'count', total: true },
                    { header: 'Gold (g)', value: (d) => Number(d.total_gold ?? 0), kind: 'gold', total: true },
                    { header: 'Amount (Rs)', value: (d) => Number(d.total_amount ?? 0), kind: 'money', total: true },
                  ]}
                />
              </div>
              <div className="gv-table-wrap">
              <table className="gv-table" style={{ width: '100%' }}>
                <thead><tr><th>Document</th><th>Status</th><th className="gv-num">Lines</th><th className="gv-num">Gold (g) −/+</th><th className="gv-num">Amount (Rs) −/+</th><th>Action</th></tr></thead>
                <tbody>
                  {pager.pageRows.map((d) => (
                    <Fragment key={d.id}>
                    <tr>
                      <td>
                        <strong>{d.company_doc_no ?? 'Draft'}</strong>
                        <div className="gv-muted">{[d.branch_serial_no, fmtDate(d.as_of_date)].filter(Boolean).join(' · ')}</div>
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}><StatusBadge doc={d} /></td>
                      <td className="gv-num">{Number(d.line_count)}</td>
                      <td className="gv-num">{fmtGold(d.total_gold ?? 0)}</td>
                      <td className="gv-num">{fmtRs(d.total_amount ?? 0)}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        {deletingId === d.id ? (
                          <InlineDeleteConfirm
                            impact={`Deleting this draft Opening Balance document (${Number(d.line_count)} line(s), ${fmtGold(d.total_gold ?? 0)} g / Rs ${fmtRs(d.total_amount ?? 0)}) removes it from the list. Nothing has posted, so no balances change.`}
                            reason={deleteReason}
                            onReasonChange={setDeleteReason}
                            onConfirm={() => void doDelete(d.id)}
                            onCancel={() => { setDeletingId(null); setDeleteReason(''); }}
                            busy={busy}
                            reasonLabel="Reason for deleting this draft"
                          />
                        ) : (
                          <>
                            <ActionButton action="details" onClick={() => void toggleDetails(d)}>
                              
                              Details
                            </ActionButton>
                            {docActions(d)}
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

          {detailsDoc && (
            <DetailsDialog
              wide
              title={detailsDoc.company_doc_no ?? 'Draft'}
              badge={<StatusBadge doc={detailsDoc} />}
              onClose={() => setDetailsId(null)}
              actions={docActions(detailsDoc)}
            >
              {props.showDeleted ? (
                <div style={{ display: 'flex', gap: '0.5rem 1.25rem', flexWrap: 'wrap' }}>
                  <span><span className="gv-muted">Document: </span>{detailsDoc.company_doc_no ?? 'Draft'}</span>
                  <span><span className="gv-muted">As-of date: </span>{fmtDate(detailsDoc.as_of_date)}</span>
                  <span><span className="gv-muted">Lines: </span>{Number(detailsDoc.line_count)}</span>
                  <span><span className="gv-muted">Totals: </span>{fmtGold(detailsDoc.total_gold ?? 0)} g / Rs {fmtRs(detailsDoc.total_amount ?? 0)}</span>
                  {detailsDoc.delete_reason && <span><span className="gv-muted">Delete reason: </span>{detailsDoc.delete_reason}</span>}
                </div>
              ) : !view || view.id !== detailsDoc.id ? (
                <VaultWheel size="sm" />
              ) : (
                <>
                  <div style={{ display: 'flex', gap: '0.5rem 1.25rem', flexWrap: 'wrap', marginBottom: '0.5rem' }}>
                    <span><span className="gv-muted">As-of date: </span>{fmtDate(view.as_of_date)}</span>
                    {view.status === 'posted' && <span><span className="gv-muted">Company document no.: </span>{view.company_doc_no ?? '—'}</span>}
                    {view.status === 'posted' && <span><span className="gv-muted">Branch serial: </span>{view.branch_serial_no ?? '—'}</span>}
                    {view.is_adjustment && <span><span className="gv-muted">Adjustment: </span>{view.adjustment_reason ?? 'Yes'}</span>}
                  </div>
                  <div className="gv-table-wrap">
                  <table className="gv-table">
                    <thead><tr><th>Party</th><th>Counter</th><th className="gv-num">Gold (g) −/+</th><th className="gv-num">Amount (Rs) −/+</th></tr></thead>
                    <tbody>
                      {view.lines.map((l) => (
                        <tr key={l.id ?? l.party_id}><td>{l.party_name ?? partyName(l.party_id)}</td><td>{l.counter_name ?? 'Branch default'}</td><td className="gv-num">{fmtGold(l.gold)}</td><td className="gv-num">{fmtRs(l.amount)}</td></tr>
                      ))}
                      {view.lines.length === 0 && <tr><td colSpan={4} className="gv-muted">No lines.</td></tr>}
                    </tbody>
                    <tfoot><tr><td colSpan={2}><strong>Totals</strong></td><td className="gv-num"><strong>{fmtGold(view.totals.gold)}</strong></td><td className="gv-num"><strong>{fmtRs(view.totals.amount)}</strong></td></tr></tfoot>
                  </table>
                  </div>
                </>
              )}
            </DetailsDialog>
          )}

          {confirm && (
            <ConfirmDialog title="Post this Opening Balance document?" onCancel={() => setConfirm(null)}>
              <p style={{ margin: '0.25rem 0' }}>Branch: <strong>{branch.name} ({branch.code})</strong> · Lines: <strong>{confirm.detail.lines.length}</strong>
                {confirm.doc.is_adjustment ? <> · <strong>Adjustment</strong>{confirm.detail.adjustment_reason ? ` — ${confirm.detail.adjustment_reason}` : ''}</> : ''}</p>
              <p style={{ margin: '0.25rem 0', fontSize: '1.15rem' }}>As-of date: <strong>{fmtDate(confirm.doc.as_of_date)}</strong></p>
              <p className="gv-muted" style={{ margin: '0.25rem 0' }}>
                Totals — Gold: {fmtGold(confirm.detail.totals.gold)} g · Amount: Rs {fmtRs(confirm.detail.totals.amount)}. Cannot be unposted.
              </p>
              {!confirm.doc.is_adjustment && branchOpened && (
                <p className="gv-error">This draft was created as a normal opening document, but the branch has since been opened. Check it does not double-count before posting.</p>
              )}
              {confirm.detail.lines.length === 0 && (
                <p className="gv-error">This draft has no lines — add lines before posting.</p>
              )}
              <div className="gv-dialog-actions" style={{ marginTop: '0.75rem' }}>
                <button data-hotkey="post" className="gv-btn" style={{ width: 'auto' }} disabled={busy} onClick={doPost}>{busy ? <><VaultWheel size="sm" /> Posting…</> : 'Confirm post'}</button>
                <button className="gv-btn-secondary" disabled={busy} onClick={() => setConfirm(null)}>Cancel</button>
              </div>
            </ConfirmDialog>
          )}

          {restoring && (
            <ConfirmAction
              title="Restore this Opening Balance draft?"
              impact={`${branch.name} (${branch.code}) · As-of date ${fmtDate(restoring.as_of_date)} · Lines: ${restoring.line_count}${restoring.is_adjustment ? ' · Adjustment' : ''}${restoring.total_gold !== undefined ? ` · Totals — Gold: ${fmtGold(restoring.total_gold)} g · Amount: Rs ${fmtRs(restoring.total_amount ?? 0)}` : ''}. The draft returns to the list, still unposted.`}
              confirmLabel="Restore"
              busyLabel="Restoring…"
              busy={busy}
              onConfirm={() => { const id = restoring.id; setRestoring(null); void restore(id); }}
              onCancel={() => setRestoring(null)}
            />
          )}
        </>
      )}
    </div>
  );
}

/* ---------------------------- Opening Stock ------------------------------ */

interface EditStockLine {
  key: number; productId: string; qty: string; weight: string; counterId: string;
  /** Saved-record line (Edit): delete needs the maths puzzle; a line
   *  added in this unsaved session needs a plain confirm. */
  saved?: boolean;
}

function StockSection(props: SectionShared & {
  docs: DocRow[];
  deletedDocs: DocRow[] | null;
  showDeleted: boolean;
  onToggleDeleted: (v: boolean) => void;
  products: ProductOpt[];
}) {
  const { branch, docs, busy, setBusy } = props;
  const { markPickerInvalid, pickerErrorKeys } = usePickerInvalid();
  const keyRef = useRef(0);
  const dateRef = useRef<HTMLInputElement | null>(null);
  const firstProductRef = useRef<HTMLInputElement | null>(null);
  const nextKey = () => ++keyRef.current;
  const blankLine = (): EditStockLine => ({ key: nextKey(), productId: '', qty: '', weight: '', counterId: props.plainCounter ? (props.ownCounter?.id ?? '') : '' });

  const [tab, setTab] = useState<RecordTabKey>(props.initialTab);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [asOfDate, setAsOfDate] = useState(today());
  const [isAdjustment, setIsAdjustment] = useState(false);
  const [adjustmentReason, setAdjustmentReason] = useState('');
  const [lines, setLines] = useState<EditStockLine[]>([blankLine()]);
  const [zeroConfirmed, setZeroConfirmed] = useState(false);
  const [view, setView] = useState<StockDetail | null>(null);
  const [confirm, setConfirm] = useState<{ doc: DocRow; detail: StockDetail } | null>(null);
  const [restoring, setRestoring] = useState<DocRow | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteReason, setDeleteReason] = useState('');
  const shownDocs = props.showDeleted ? props.deletedDocs : docs;
  const pager = useRecordPager(shownDocs ?? [], docText);
  const [detailsId, setDetailsId] = useState<string | null>(null);

  // Separate-page rights (owner, 17 Dec 2026): this section answers
  // only to opening_stock.* — a revoke here never touches the other page.
  // Owner is management-only: no create/edit/delete/restore/post UI.
  const pageKey = 'opening_stock';
  const canCreate = !props.isOwner
    && hasActionRight(props.rights, pageKey, editingId ? 'edit' : 'add', props.revokedRights);
  const effectiveTab: RecordTabKey = canCreate ? tab : 'existing';
  const panelOpen = effectiveTab === 'create';

  const branchOpened = branch.is_opened;
  const effectiveAdjustment = branchOpened ? true : isAdjustment;
  const existingDrafts = docs.filter((d) => d.status === 'draft');
  const hasPosted = docs.some((d) => d.status === 'posted');

  const parsed = lines.map((l) => ({ ...l, qtyN: parseNum(l.qty), weightN: parseNum(l.weight) }));
  const complete = parsed.filter((l) => l.productId);
  const totals = complete.reduce(
    (acc, l) => ({ qty: acc.qty + (l.qtyN ?? 0), weight: acc.weight + (l.weightN ?? 0) }),
    { qty: 0, weight: 0 },
  );
  const dupProducts = useMemo(() => {
    const seen = new Set<string>(); const dups = new Set<string>();
    for (const l of complete) { if (seen.has(l.productId)) dups.add(l.productId); seen.add(l.productId); }
    return dups;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lines]);
  const zeroLines = complete.filter((l) => (l.qtyN ?? 0) === 0 && (l.weightN ?? 0) === 0);
  const productName = (id: string) => props.products.find((p) => p.id === id)?.name ?? id;

  function resetForm() {
    setEditingId(null);
    setAsOfDate(today());
    setIsAdjustment(false);
    setAdjustmentReason('');
    setLines([blankLine()]);
    setZeroConfirmed(false);
  }

  async function openEdit(doc: DocRow) {
    if (props.isOwner) return;
    setDetailsId(null);
    props.fail(''); props.notify('');
    try {
      const detail = await api<StockDetail>(`/openings/stock/${doc.id}`);
      setEditingId(doc.id);
      setAsOfDate(String(detail.as_of_date).slice(0, 10));
      setIsAdjustment(detail.is_adjustment);
      setAdjustmentReason(detail.adjustment_reason ?? '');
      setLines(detail.lines.length > 0
        ? detail.lines.map((l) => ({ key: nextKey(), productId: l.product_id, qty: String(l.qty), weight: String(l.weight), counterId: props.plainCounter ? (props.ownCounter?.id ?? '') : (l.counter_id ?? ''), saved: true }))
        : [blankLine()]);
      setZeroConfirmed(false);
      setView(null);
      setTab('create');
    } catch (err: any) { props.fail(err.message); }
  }

  async function toggleDetails(doc: DocRow) {
    setDetailsId(doc.id);
    if (props.showDeleted) return;
    props.fail('');
    try { setView(await api<StockDetail>(`/openings/stock/${doc.id}`)); setConfirm(null); }
    catch (err: any) { props.fail(err.message); }
  }

  async function openPostConfirm(doc: DocRow) {
    if (props.isOwner) return;
    props.fail('');
    try {
      const detail = await api<StockDetail>(`/openings/stock/${doc.id}`);
      setConfirm({ doc, detail });
    } catch (err: any) { props.fail(err.message); }
  }

  function validate(): {
    productId: string; qty: string; weight: string; counterId?: string }[] | null {
    if (props.branchPickerInvalid || pickerErrorKeys(lines.flatMap((l) => props.plainCounter ? [`form:${l.key}`] : [`form:${l.key}`, `form:counter:${l.key}`]))) { props.fail('A search field has typed text that is not selected from the list. Select it from the list, or clear it, before saving.'); return null; }
    if (!asOfDate) { props.fail('Choose the as-of date.'); return null; }
    if (asOfDate > today()) { props.fail('The as-of date cannot be in the future.'); return null; }
    if (effectiveAdjustment && adjustmentReason.trim().length < 3) {
      props.fail('An adjustment document needs a correction reason (at least 3 characters).');
      return null;
    }
    const out: { productId: string; qty: string; weight: string; counterId?: string }[] = [];
    for (const l of parsed) {
      const touched = l.productId || l.qty.trim() !== '' || l.weight.trim() !== '';
      if (!touched) continue;
      if (!l.productId) { props.fail('Every line needs a product — choose one, or clear the line.'); return null; }
      if (Number.isNaN(l.qtyN) || Number.isNaN(l.weightN)) { props.fail(`The line for ${productName(l.productId)} has a value that is not a number.`); return null; }
      if ((l.qtyN ?? 0) < 0) { props.fail(`The line for ${productName(l.productId)} has a negative quantity.`); return null; }
      if (l.qtyN !== null && !Number.isInteger(l.qtyN)) { props.fail(`The line for ${productName(l.productId)}: the quantity must be a whole number.`); return null; }
      if ((l.weightN ?? 0) < 0) { props.fail(`The line for ${productName(l.productId)} has a negative weight.`); return null; }
      out.push({ productId: l.productId, qty: String(l.qtyN ?? 0), weight: String(l.weightN ?? 0), counterId: props.plainCounter ? (props.ownCounter?.id || undefined) : (l.counterId || undefined) });
    }
    if (out.length === 0) { props.fail('Add at least one complete line before saving the draft.'); return null; }
    if (zeroLines.length > 0 && !zeroConfirmed) {
      props.fail('Some lines have both quantity and weight at zero. Delete them, or tick "These zero lines are genuine" below the line editor.');
      return null;
    }
    return out;
  }

  async function saveDraft(e: React.FormEvent) {
    if (props.isOwner) return;
    e.preventDefault();
    { const numErrs = numericFieldErrors(); if (numErrs.length) { props.fail(numErrs.join(' ')); return; } }
    const validLines = validate();
    if (!validLines) return;
    setBusy(true); props.fail(''); props.notify('');
    const payload = {
      asOfDate,
      isAdjustment: effectiveAdjustment,
      adjustmentReason: effectiveAdjustment ? adjustmentReason.trim() : undefined,
      lines: validLines,
    };
    try {
      if (editingId) {
        await api(`/openings/stock/${editingId}`, { method: 'PATCH', body: JSON.stringify(payload) });
        props.notify('Opening Stock draft updated.');
      } else {
        await api('/openings/stock', { method: 'POST', body: JSON.stringify({ branchId: branch.id, ...payload }) });
        props.notify('Draft created.');
      }
      const wasEditing = Boolean(editingId);
      resetForm();
      await props.reload();
      if (wasEditing) setTab('existing');
    } catch (err: any) { props.fail(err.message); } finally { setBusy(false); }
  }

  async function doPost() {
    if (props.isOwner) return;
    if (!confirm) return;
    setBusy(true); props.fail(''); props.notify('');
    try {
      const r = await api<any>(`/openings/stock/${confirm.doc.id}/post`, { method: 'POST', body: '{}' });
      const companyNo = r.companyDocNo ?? r.company_doc_no ?? '';
      const serialNo = r.branchSerialNo ?? r.branch_serial_no ?? '';
      setConfirm(null);
      setDetailsId(null);
      const fresh = await props.reload();
      let msg = `Posted — Company document no. ${companyNo} · Branch serial ${serialNo}.`;
      if (fresh?.is_opened && !branchOpened) msg += ` ${branch.name} is now opened.`;
      props.notify(msg);
    } catch (err: any) {
      props.fail(err.message);
      setConfirm(null);
      await props.reload();
    } finally { setBusy(false); }
  }

  async function doDelete(id: string) {
    if (props.isOwner) return;
    if (deleteReason.trim().length < 3) { props.fail('A delete reason of at least 3 characters is required.'); return; }
    setBusy(true); props.fail('');
    try {
      await api(`/openings/stock/${id}`, { method: 'DELETE', body: JSON.stringify({ reason: deleteReason.trim() }) });
      setDeletingId(null); setDeleteReason(''); setDetailsId(null);
      props.notify('Draft deleted.');
      if (editingId === id) { resetForm(); setTab('existing'); }
      await props.reload();
    } catch (err: any) { props.fail(err.message); } finally { setBusy(false); }
  }

  async function restore(id: string) {
    if (props.isOwner) return;
    setBusy(true); props.fail(''); props.notify('');
    try {
      await api(`/openings/stock/${id}/restore`, { method: 'POST', body: '{}' });
      setDetailsId(null);
      props.notify('Draft restored.');
      await props.reload();
    } catch (err: any) { props.fail(err.message); } finally { setBusy(false); }
  }

  function closePanel() { resetForm(); setTab('existing'); }

  const [lineDelete, setLineDelete] = useState<{ key: number; puzzle: MathsPuzzle | null } | null>(null);
  const [puzzleAnswer, setPuzzleAnswer] = useState('');
  const [puzzleError, setPuzzleError] = useState('');
  function requestDeleteLine(line: EditStockLine) {
    setPuzzleAnswer(''); setPuzzleError('');
    setLineDelete({ key: line.key, puzzle: line.saved ? newMathsPuzzle() : null });
  }
  function confirmDeleteLine() {
    if (!lineDelete) return;
    if (lineDelete.puzzle) {
      const given = Number(puzzleAnswer.trim());
      if (puzzleAnswer.trim() === '' || !Number.isInteger(given) || given !== lineDelete.puzzle.answer) {
        setPuzzleError('Wrong answer — line not deleted. Solve the new puzzle.');
        setPuzzleAnswer('');
        setLineDelete({ ...lineDelete, puzzle: newMathsPuzzle() });
        return;
      }
    }
    setLines((rows) => {
      const next = rows.filter((r) => r.key !== lineDelete.key);
      return next.length > 0 ? next : [blankLine()];
    });
    setLineDelete(null); setPuzzleAnswer(''); setPuzzleError('');
  }
  function focusLineProduct(key: number) {
    const input = document.querySelector<HTMLInputElement>(`tr[data-gv-line="${key}"] input`);
    input?.focus(); input?.select();
  }
  // Esc clears the line holding focus (else the first line).
  function clearFocusedLine() {
    const row = (document.activeElement as HTMLElement | null)?.closest?.('tr[data-gv-line]') as HTMLElement | null;
    const target = lines.find((l) => l.key === Number(row?.dataset.gvLine)) ?? lines[0];
    if (!target) return;
    setLines((rows) => rows.map((r) => (r.key === target.key ? { ...r, productId: '', qty: '', weight: '' } : r)));
    setTimeout(() => focusLineProduct(target.key), 0);
  }

  // Gold Cast scheme on Create: F2 Save Record, F4 As-of date,
  // F8 Product, Esc Clear line, Enter Next field (formEnterChain).
  // No party/Paid Amount here. On Existing, Esc closes prompts.
  usePageShortcuts({
    onSave: panelOpen ? () => { void saveDraft({ preventDefault: () => {} } as React.FormEvent); } : undefined,
    saveEnabled: !busy,
    onF4: panelOpen ? () => focusField(dateRef) : undefined,
    onF8: panelOpen ? () => { firstProductRef.current?.focus(); firstProductRef.current?.select(); } : undefined,
    onEsc: panelOpen
      ? clearFocusedLine
      : confirm
        ? () => setConfirm(null)
        : view
          ? () => setView(null)
          : deletingId
            ? () => setDeletingId(null)
            : undefined,
  });

  // Existing-tab keys (owner scheme): F2 New / F8 Search / Esc Clear
  // search. Gated off while a post-confirm / view / delete / details /
  // restore panel is open, so F2-new never abandons that entry and Esc
  // keeps closing it first. Focus is re-aimed at the as-of date after
  // the helper's first-field focus.
  useExistingShortcuts({
    active: canCreate && effectiveTab === 'existing'
      && !confirm && !view && !deletingId && !detailsId && !restoring,
    onNew: () => {
      setTab('create');
      props.onToggleDeleted(false);
      setTimeout(() => focusField(dateRef), 80);
    },
  });

  // The record's action set (Details excluded), rendered identically
  // in the table row and in the Details pop-up footer. Edit closes the
  // pop-up into the form; Post/Delete/Restore stack their Rule 14
  // confirmation on top of it.
  function docActions(d: DocRow) {
    if (props.isOwner) return null;
    const can = (action: string) => hasActionRight(props.rights, pageKey, action, props.revokedRights);
    return (
      <>
        {!props.showDeleted && d.status === 'draft' && (
          <>
            {can('edit') && (<ActionButton action="edit" pageKey="opening_stock" onClick={() => void openEdit(d)}>
              
              Edit
            </ActionButton>)}

            {can('post') && (<ActionButton action="post" pageKey="opening_stock" disabled={busy} onClick={() => void openPostConfirm(d)}>
              
              Post
            </ActionButton>)}

            {can('delete') && (<ActionButton action="delete" pageKey="opening_stock" onClick={() => { setDeletingId(d.id); setDeleteReason(''); }}>
              
              Delete
            </ActionButton>)}

          </>
        )}
        {props.showDeleted && can('restore') && (
          <ActionButton action="restore" pageKey="opening_stock" disabled={busy} onClick={() => setRestoring(d)}>
            
            Restore
          </ActionButton>
        )}
      </>
    );
  }

  const detailsDoc = detailsId ? (shownDocs ?? []).find((d) => d.id === detailsId) ?? null : null;

  // Summary strip (Existing tab, this branch): whole live document set,
  // never the current page/search. Stock totals sum POSTED documents
  // only (adjustments included — they are part of the net stock);
  // drafts have applied nothing. Deleted joins only while Show-deleted
  // is on and the loaded deleted count is non-zero.
  const postedDocs = docs.filter((d) => d.status === 'posted');
  const deletedCount = props.deletedDocs?.length ?? 0;
  const summary = [
    {
      label: 'OS documents', value: docs.length,
      onClick: () => { props.onToggleDeleted(false); pager.setQuery(''); },
      active: !props.showDeleted && pager.query === '',
    },
    {
      label: 'Posted', value: postedDocs.length, tone: 'post',
      onClick: () => { props.onToggleDeleted(false); pager.setQuery('posted'); },
      active: !props.showDeleted && pager.query === 'posted',
    },
    {
      label: 'Drafts', value: docs.filter((d) => d.status === 'draft').length, tone: 'edit',
      onClick: () => { props.onToggleDeleted(false); pager.setQuery('draft'); },
      active: !props.showDeleted && pager.query === 'draft',
    },
    { label: 'Qty posted', value: fmtQty(postedDocs.reduce((sum, d) => sum + Number(d.total_qty ?? 0), 0)) },
    { label: 'Stock gold posted (g)', value: fmtGold(postedDocs.reduce((sum, d) => sum + Number(d.total_weight ?? 0), 0)), tone: 'updateRate' },
    ...(props.showDeleted && deletedCount > 0
      ? [{ label: 'Deleted', value: deletedCount, tone: 'delete', onClick: () => props.onToggleDeleted(false), active: true }]
      : []),
  ];

  return (
    <div className="gv-card" style={{ padding: '1.25rem', marginBottom: '1.25rem' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
        <h3 className="gv-visually-hidden">Opening Stock (OS)</h3>
        <ShowDeletedToggle
          showDeleted={props.showDeleted}
          noun="documents"
          onToggle={() => {
            const next = !props.showDeleted;
            props.onToggleDeleted(next);
            if (next) setTab('existing');
            setDetailsId(null);
            setDeletingId(null);
          }}
        />
      </div>
      
      {(canCreate || editingId) && (
      <RecordTabs
        createLabel={editingId ? 'Edit Opening Stock' : 'Create New Opening Stock'}
        existingLabel={`Existing Opening Stock (${docs.length})`}
        active={tab}
        onChange={(next) => {
          setTab(next);
          if (next === 'create') props.onToggleDeleted(false);
        }}
      />
      )}
      {effectiveTab === 'create' ? (
        <ShortcutStrip bold separator=" || " keys={[
          { kbd: 'F2', label: 'Save Record' },
          { kbd: 'F4', label: 'As-of date' },
          { kbd: 'F8', label: 'Product' },
          { kbd: 'Esc', label: 'Clear line' },
          { kbd: 'Enter', label: 'Next field' },
        ]} />
      ) : (
        <EmployeeGuide mode="existing" />
      )}

      {effectiveTab === 'create' && (
            <form noValidate onSubmit={saveDraft} onKeyDown={formEnterChain} data-enter-chain style={{ border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)', padding: '1rem', marginBottom: '1rem' }}>
              {!editingId && branchOpened && <h4 style={{ marginTop: 0 }}>New adjustment document</h4>}

              {editingId === null && existingDrafts.length > 0 && (
                <p style={{ borderLeft: '0.25rem solid var(--gv-warn)', padding: '0.5rem 0.75rem', background: 'var(--gv-bg)', margin: '0 0 1rem' }}>
                  A draft Opening Stock document already exists for this branch (as of {fmtDate(existingDrafts[0].as_of_date)}).
                  Check you are not entering the same figures twice.
                </p>
              )}
              {editingId === null && !branchOpened && hasPosted && (
                <p style={{ borderLeft: '0.25rem solid var(--gv-warn)', padding: '0.5rem 0.75rem', background: 'var(--gv-bg)', margin: '0 0 1rem' }}>
                  A posted Opening Stock document already exists for this branch. Multiple opening documents add together — continue only if this is intentional.
                </p>
              )}

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(16rem, 100%), 1fr))', gap: '0 1rem' }}>
                <div className="gv-field">
                  <label>As-of date</label>
                  <input ref={dateRef} type="date" required value={asOfDate} onChange={(e) => setAsOfDate(e.target.value)} />
                </div>
                <div className="gv-field">
                  <label style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', cursor: branchOpened ? 'default' : 'pointer', color: 'var(--gv-ink)', fontSize: '1rem' }}>
                    <input type="checkbox" checked={effectiveAdjustment} disabled={branchOpened} onChange={(e) => setIsAdjustment(e.target.checked)} />
                    This is an adjustment (correction) document
                  </label>
                </div>
              </div>
              {effectiveAdjustment && (
                <>
                  <p style={{ borderLeft: '0.25rem solid var(--gv-accent)', padding: '0.5rem 0.75rem', background: 'var(--gv-bg)' }}>
                    <strong>Enter the correction DIFFERENCE (+/−), not the final stock.</strong>
                  </p>
                  <div className="gv-field">
                    <label>Correction reason (required)</label>
                    <input value={adjustmentReason} onChange={(e) => setAdjustmentReason(e.target.value)} placeholder="What is being corrected" />
                  </div>
                </>
              )}

              <div style={{ overflowX: 'auto' }}>
                <div className="gv-table-wrap">
                <table className="gv-table">
                  <thead>
                    <tr><th>Product</th><th>Counter</th><th className="gv-num">Qty</th><th className="gv-num">Weight (g)</th><th></th></tr>
                    <tr className="gv-gc-cart-totals">
                      <th aria-label={`${complete.length} line(s)`}>{complete.length} line{complete.length === 1 ? '' : 's'}</th>
                      <th></th>
                      <th className="gv-num" aria-label={`Total Qty ${fmtQty(totals.qty)}`}>{fmtQty(totals.qty)}</th>
                      <th className="gv-num" aria-label={`Total Weight ${fmtGold(totals.weight)} g`}>{fmtGold(totals.weight)} g</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {lines.map((l, i) => {
                      const p = parsed[i];
                      const isZero = !!l.productId && (p.qtyN ?? 0) === 0 && (p.weightN ?? 0) === 0;
                      const isDup = !!l.productId && dupProducts.has(l.productId);
                      return (
                        <tr key={l.key} data-gv-line={l.key}>
                          <td style={{ minWidth: '14rem' }}>
                            <div className="gv-field" style={{ marginBottom: 0 }} ref={i === 0 ? (el) => { firstProductRef.current = el?.querySelector('input') ?? null; } : undefined}>
                              <SearchSelect
                                ariaLabel="Product"
                                placeholder="Select product…"
                                emptyText="No product found"
                                value={l.productId}
                                options={props.products.map((pr) => ({ id: pr.id, label: pr.sku ? `${pr.sku} - ${pr.name}` : pr.name, searchText: `${pr.sku ?? ''} ${pr.name}` }))}
                                onChange={(id) => setLines((ls) => ls.map((x) => x.key === l.key ? { ...x, productId: id } : x))}
                                onInvalidChange={markPickerInvalid(`form:${l.key}`)}
                              />
                            </div>
                            {isDup && <div className="gv-error" style={{ margin: '0.25rem 0 0' }}>Same product twice — the lines will be added together.</div>}
                            {isZero && <div className="gv-error" style={{ margin: '0.25rem 0 0' }}>Both values are zero — delete this line or confirm it below.</div>}
                          </td>
                          <td style={{ minWidth: '11rem' }}>
                            {props.plainCounter ? (
                              <span aria-label={props.ownCounter ? `Counter: ${props.ownCounter.name || props.counters.find((c) => c.id === props.ownCounter?.id)?.name || 'Assigned counter'}` : 'No counter assigned'}>
                                {props.ownCounter
                                  ? (props.ownCounter.name || props.counters.find((c) => c.id === props.ownCounter?.id)?.name || 'Assigned counter')
                                  : 'No counter assigned'}
                              </span>
                            ) : (
                              <div className="gv-field" style={{ marginBottom: 0 }}>
                                <SearchSelect
                                  ariaLabel="Counter"
                                  placeholder="Branch default"
                                  emptyText="No counter in this branch"
                                  value={l.counterId}
                                  options={lineCounterOptions(props.counters, branch.id, l.counterId)}
                                  onChange={(id) => setLines((ls) => ls.map((x) => x.key === l.key ? { ...x, counterId: id } : x))}
                                  onInvalidChange={markPickerInvalid(`form:counter:${l.key}`)}
                                />
                              </div>
                            )}
                          </td>
                          <td><NumericInput kind="qty" label="Quantity" value={l.qty} onChange={(e) => setLines((ls) => ls.map((x) => x.key === l.key ? { ...x, qty: e.target.value } : x))} style={{ ...cellInputStyle, textAlign: 'right' }} placeholder="0.000" /></td>
                          <td><NumericInput kind="weight" label="Weight (g)" value={l.weight} onChange={(e) => setLines((ls) => ls.map((x) => x.key === l.key ? { ...x, weight: e.target.value } : x))} style={{ ...cellInputStyle, textAlign: 'right' }} placeholder="0.000" /></td>
                          <td style={{ whiteSpace: 'nowrap' }}>
                            <ActionButton action="edit" noEditFocus onClick={() => focusLineProduct(l.key)}>Edit</ActionButton>{' '}
                            <ActionButton action="delete" onClick={() => requestDeleteLine(l)}>Delete</ActionButton>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                </div>
              </div>
              <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', flexWrap: 'wrap', marginTop: '0.75rem' }}>
                <ActionButton action="add" noSaveConfirm onClick={() => {
                  const line = blankLine();
                  setLines((ls) => [...ls, line]);
                  setTimeout(() => focusLineProduct(line.key), 0);
                }}>Add</ActionButton>
                {zeroLines.length > 0 && (
                  <label style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', cursor: 'pointer' }}>
                    <input type="checkbox" checked={zeroConfirmed} onChange={(e) => setZeroConfirmed(e.target.checked)} /> These zero lines are genuine — keep them
                  </label>
                )}
              </div>
              <div style={{ display: 'flex', gap: '0.5rem', marginTop: '1rem', flexWrap: 'wrap' }}>
                <button className="gv-btn" type="submit" disabled={busy || complete.length === 0} style={{ width: 'auto' }}>
                  {busy ? <><VaultWheel size="sm" /> Saving…</> : editingId ? 'Save changes' : 'Create draft'}
                </button>
                <button type="button" className="gv-btn-secondary" onClick={closePanel}>Cancel</button>
              </div>
            </form>
      )}

      {lineDelete && (() => {
        const l = lines.find((x) => x.key === lineDelete.key);
        if (!l) return null;
        const lineText = <><strong>{l.productId ? productName(l.productId) : 'blank line'}</strong>{l.qty ? <>, Qty <strong>{fmtQty(l.qty)}</strong></> : null}{l.weight ? <>, Weight <strong>{fmtGold(l.weight)} g</strong></> : null}</>;
        return (
          <ConfirmDialog
            title={lineDelete.puzzle ? 'Saved line — solve to delete' : 'Delete this line?'}
            onCancel={() => { setLineDelete(null); setPuzzleAnswer(''); setPuzzleError(''); }}
          >
            {lineDelete.puzzle ? (
              <>
                <p style={{ margin: '0 0 0.7rem' }}>This line is from the saved record: {lineText}. Solve the maths puzzle to delete it.</p>
                <div className="gv-field" style={{ marginBottom: '0.5rem' }}>
                  <label htmlFor="gv-os-puzzle">What is {lineDelete.puzzle.a} {lineDelete.puzzle.op} {lineDelete.puzzle.b}?</label>
                  <input id="gv-os-puzzle" aria-label="Maths puzzle answer" inputMode="numeric" autoComplete="off"
                    value={puzzleAnswer}
                    onChange={(e) => { setPuzzleAnswer(e.target.value); setPuzzleError(''); }}
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); confirmDeleteLine(); } }}
                    placeholder="Answer" />
                </div>
                {puzzleError && <p className="gv-error" role="alert" style={{ margin: '0 0 0.5rem' }}>{puzzleError}</p>}
              </>
            ) : (
              <p style={{ margin: '0 0 0.9rem' }}>Delete {lineText}? This record is not saved yet.</p>
            )}
            <div className="gv-dialog-actions">
              <ActionButton action="cancel" onClick={() => { setLineDelete(null); setPuzzleAnswer(''); setPuzzleError(''); }}>Cancel</ActionButton>
              <ActionButton action="delete" onClick={confirmDeleteLine}>Delete</ActionButton>
            </div>
          </ConfirmDialog>
        );
      })()}

      {effectiveTab === 'existing' && (
        <>
          <SummaryStrip items={summary} />
          {shownDocs === null && <ListLoading />}
          {shownDocs !== null && shownDocs.length === 0 && (
            <ListEmpty>{props.showDeleted ? 'No deleted opening stock documents for this branch.' : 'No opening stock documents for this branch yet.'}</ListEmpty>
          )}
          {shownDocs !== null && shownDocs.length > 0 && (
            <>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
                <div style={{ flex: '1 1 20rem', minWidth: 0 }}>
                  <RecordPagerBar pager={pager} noun="documents" />
                </div>
                <ListExportButtons
                  title={props.showDeleted ? 'Deleted Opening Stock (OS)' : 'Opening Stock (OS)'}
                  pageKey="opening_stock"
                  rows={pager.filteredRows}
                  criteria={[
                    `Branch: ${branch.name} (${branch.code})`,
                    props.showDeleted ? 'Deleted records' : '',
                    pager.query.trim() ? `Search: "${pager.query.trim()}"` : '',
                  ].filter(Boolean).join(' · ')}
                  columns={[
                    { header: 'Document', value: (d) => d.company_doc_no ?? 'Draft', width: 20 },
                    { header: 'Branch serial', value: (d) => d.branch_serial_no, width: 16 },
                    { header: 'As-of date', value: (d) => d.as_of_date, kind: 'date' },
                    { header: 'Status', value: (d) => (d.deleted_at ? 'Deleted' : `${d.status === 'posted' ? 'Posted' : 'Draft'}${d.is_adjustment ? ' · Adjustment' : ''}`), width: 22 },
                    { header: 'Lines', value: (d) => Number(d.line_count), kind: 'count', total: true },
                    { header: 'Qty', value: (d) => Number(d.total_qty ?? 0), kind: 'decimal', total: true },
                    { header: 'Weight (g)', value: (d) => Number(d.total_weight ?? 0), kind: 'gold', total: true },
                  ]}
                />
              </div>
              <div className="gv-table-wrap">
              <table className="gv-table" style={{ width: '100%' }}>
                <thead><tr><th>Document</th><th>Status</th><th className="gv-num">Lines</th><th className="gv-num">Qty</th><th className="gv-num">Weight (g)</th><th>Action</th></tr></thead>
                <tbody>
                  {pager.pageRows.map((d) => (
                    <Fragment key={d.id}>
                    <tr>
                      <td>
                        <strong>{d.company_doc_no ?? 'Draft'}</strong>
                        <div className="gv-muted">{[d.branch_serial_no, fmtDate(d.as_of_date)].filter(Boolean).join(' · ')}</div>
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}><StatusBadge doc={d} /></td>
                      <td className="gv-num">{Number(d.line_count)}</td>
                      <td className="gv-num">{fmtQty(d.total_qty ?? 0)}</td>
                      <td className="gv-num">{fmtGold(d.total_weight ?? 0)}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        {deletingId === d.id ? (
                          <InlineDeleteConfirm
                            impact={`Deleting this draft Opening Stock document (${Number(d.line_count)} line(s), ${fmtQty(d.total_qty ?? 0)} g / Rs ${fmtGold(d.total_weight ?? 0)}) removes it from the list. Nothing has posted, so no stock changes.`}
                            reason={deleteReason}
                            onReasonChange={setDeleteReason}
                            onConfirm={() => void doDelete(d.id)}
                            onCancel={() => { setDeletingId(null); setDeleteReason(''); }}
                            busy={busy}
                            reasonLabel="Reason for deleting this draft"
                          />
                        ) : (
                          <>
                            <ActionButton action="details" onClick={() => void toggleDetails(d)}>
                              
                              Details
                            </ActionButton>
                            {docActions(d)}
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

          {detailsDoc && (
            <DetailsDialog
              wide
              title={detailsDoc.company_doc_no ?? 'Draft'}
              badge={<StatusBadge doc={detailsDoc} />}
              onClose={() => setDetailsId(null)}
              actions={docActions(detailsDoc)}
            >
              {props.showDeleted ? (
                <div style={{ display: 'flex', gap: '0.5rem 1.25rem', flexWrap: 'wrap' }}>
                  <span><span className="gv-muted">Document: </span>{detailsDoc.company_doc_no ?? 'Draft'}</span>
                  <span><span className="gv-muted">As-of date: </span>{fmtDate(detailsDoc.as_of_date)}</span>
                  <span><span className="gv-muted">Lines: </span>{Number(detailsDoc.line_count)}</span>
                  <span><span className="gv-muted">Totals: </span>{fmtQty(detailsDoc.total_qty ?? 0)} qty / {fmtGold(detailsDoc.total_weight ?? 0)} g</span>
                  {detailsDoc.delete_reason && <span><span className="gv-muted">Delete reason: </span>{detailsDoc.delete_reason}</span>}
                </div>
              ) : !view || view.id !== detailsDoc.id ? (
                <VaultWheel size="sm" />
              ) : (
                <>
                  <div style={{ display: 'flex', gap: '0.5rem 1.25rem', flexWrap: 'wrap', marginBottom: '0.5rem' }}>
                    <span><span className="gv-muted">As-of date: </span>{fmtDate(view.as_of_date)}</span>
                    {view.status === 'posted' && <span><span className="gv-muted">Company document no.: </span>{view.company_doc_no ?? '—'}</span>}
                    {view.status === 'posted' && <span><span className="gv-muted">Branch serial: </span>{view.branch_serial_no ?? '—'}</span>}
                    {view.is_adjustment && <span><span className="gv-muted">Adjustment: </span>{view.adjustment_reason ?? 'Yes'}</span>}
                  </div>
                  <div className="gv-table-wrap">
                  <table className="gv-table">
                    <thead><tr><th>Product</th><th>Counter</th><th className="gv-num">Qty</th><th className="gv-num">Weight (g)</th></tr></thead>
                    <tbody>
                      {view.lines.map((l) => (
                        <tr key={l.id ?? l.product_id}><td>{l.product_name ?? productName(l.product_id)}{l.product_sku ? <span className="gv-muted"> — {l.product_sku}</span> : ''}</td><td>{l.counter_name ?? 'Branch default'}</td><td className="gv-num">{fmtQty(l.qty)}</td><td className="gv-num">{fmtGold(l.weight)}</td></tr>
                      ))}
                      {view.lines.length === 0 && <tr><td colSpan={4} className="gv-muted">No lines.</td></tr>}
                    </tbody>
                    <tfoot><tr><td colSpan={2}><strong>Totals</strong></td><td className="gv-num"><strong>{fmtQty(view.totals.qty)}</strong></td><td className="gv-num"><strong>{fmtGold(view.totals.weight)}</strong></td></tr></tfoot>
                  </table>
                  </div>
                </>
              )}
            </DetailsDialog>
          )}

          {confirm && (
            <ConfirmDialog title="Post this Opening Stock document?" onCancel={() => setConfirm(null)}>
              <p style={{ margin: '0.25rem 0' }}>Branch: <strong>{branch.name} ({branch.code})</strong> · Lines: <strong>{confirm.detail.lines.length}</strong>
                {confirm.doc.is_adjustment ? <> · <strong>Adjustment</strong>{confirm.detail.adjustment_reason ? ` — ${confirm.detail.adjustment_reason}` : ''}</> : ''}</p>
              <p style={{ margin: '0.25rem 0', fontSize: '1.15rem' }}>As-of date: <strong>{fmtDate(confirm.doc.as_of_date)}</strong></p>
              <p className="gv-muted" style={{ margin: '0.25rem 0' }}>
                Totals — Qty: {fmtQty(confirm.detail.totals.qty)} · Weight: {fmtGold(confirm.detail.totals.weight)} g. Cannot be unposted.
              </p>
              {!confirm.doc.is_adjustment && branchOpened && (
                <p className="gv-error">This draft was created as a normal opening document, but the branch has since been opened. Check it does not double-count before posting.</p>
              )}
              {confirm.detail.lines.length === 0 && (
                <p className="gv-error">This draft has no lines — add lines before posting.</p>
              )}
              <div className="gv-dialog-actions" style={{ marginTop: '0.75rem' }}>
                <button data-hotkey="post" className="gv-btn" style={{ width: 'auto' }} disabled={busy} onClick={doPost}>{busy ? <><VaultWheel size="sm" /> Posting…</> : 'Confirm post'}</button>
                <button className="gv-btn-secondary" disabled={busy} onClick={() => setConfirm(null)}>Cancel</button>
              </div>
            </ConfirmDialog>
          )}

          {restoring && (
            <ConfirmAction
              title="Restore this Opening Stock draft?"
              impact={`${branch.name} (${branch.code}) · As-of date ${fmtDate(restoring.as_of_date)} · Lines: ${restoring.line_count}${restoring.is_adjustment ? ' · Adjustment' : ''}${restoring.total_qty !== undefined ? ` · Totals — Qty: ${fmtQty(restoring.total_qty)} · Weight: ${fmtGold(restoring.total_weight ?? 0)} g` : ''}. The draft returns to the list, still unposted.`}
              confirmLabel="Restore"
              busyLabel="Restoring…"
              busy={busy}
              onConfirm={() => { const id = restoring.id; setRestoring(null); void restore(id); }}
              onCancel={() => setRestoring(null)}
            />
          )}
        </>
      )}
    </div>
  );
}
