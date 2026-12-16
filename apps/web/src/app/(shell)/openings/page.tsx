'use client';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { focusField, formEnterChain, usePageShortcuts } from '@/components/use-page-shortcuts';
import { EmployeeGuide, useExistingShortcuts } from '@/components/employee-shortcuts';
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

// Openings (spec 9.11, Gate 0): load a branch's starting position — party
// gold/cash balances (Opening Balance, OB) and product stock (Opening Stock,
// OS). A branch is OPENED once at least one OB and one OS document are posted
// for it. Drafts carry no numbers; posting allocates the dual numbers and
// applies the values immediately and cannot be unposted. After opening, the
// only corrections are dated ADJUSTMENT documents that apply a DIFFERENCE on
// top of the current balances — never a re-typed final balance.

interface Branch { id: string; name: string; code: string; is_opened: boolean }
interface PartyOpt { id: string; name: string; mobile: string | null }
interface ProductOpt { id: string; name: string; sku: string | null }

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
interface BalanceLine { id?: string; party_id: string; party_name?: string; gold: string; amount: string }
interface StockLine { id?: string; product_id: string; product_name?: string; product_sku?: string | null; qty: string; weight: string }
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
  /** Typed-but-unselected text in the page branch picker blocks saving. */
  branchPickerInvalid: boolean;
  busy: boolean;
  setBusy: (b: boolean) => void;
  notify: (msg: string) => void;
  fail: (msg: string) => void;
  reload: () => Promise<Branch | undefined>;
  /** REQ-139: sections report their draft-form panel opening/closing so
   * the page-level F8 (branch picker) yields while a form is open. */
  onFormOpenChange?: (delta: number) => void;
  /** Owner shortcut scheme: sections report their tab so the page can
   * arm F2-new on one section only (see OpeningsPage). */
  onTabChange?: (tab: RecordTabKey) => void;
  /** This section's Existing tab was clicked: it becomes the F2-new target. */
  onExistingSelected?: () => void;
  /** F2-new is armed for this section (both lists Existing, this section targeted). */
  existingNewEnabled?: boolean;
}

export default function OpeningsPage() {
  const [branchInvalid, setBranchInvalid] = useState(false);
  const [branches, setBranches] = useState<Branch[] | null>(null);
  const [branchId, setBranchId] = useState('');
  const [allBal, setAllBal] = useState<DocRow[]>([]);
  const [allStock, setAllStock] = useState<DocRow[]>([]);
  const [balDeleted, setBalDeleted] = useState<DocRow[] | null>(null);
  const [stockDeleted, setStockDeleted] = useState<DocRow[] | null>(null);
  const [showBalDeleted, setShowBalDeleted] = useState(false);
  const [showStockDeleted, setShowStockDeleted] = useState(false);
  const [parties, setParties] = useState<PartyOpt[]>([]);
  const [products, setProducts] = useState<ProductOpt[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const branchSelectRef = useRef<HTMLInputElement | null>(null);
  const [openForms, setOpenForms] = useState(0);
  // Owner shortcut scheme: Opening Balances and Opening Stock stack on
  // this page, so F2-new is single-target — it fires only while BOTH
  // lists show Existing (either Create form open keeps F2 Save / F8
  // first-field; opening both forms at once would arm two saves). The
  // target defaults to Opening Balances and follows whichever Existing
  // tab was last clicked.
  const [balTab, setBalTab] = useState<RecordTabKey>('existing');
  const [stockTab, setStockTab] = useState<RecordTabKey>('existing');
  const [newTarget, setNewTarget] = useState<'balance' | 'stock'>('balance');
  const reportFormOpen = useCallback((delta: number) => {
    setOpenForms((n) => Math.max(0, n + delta));
  }, []);

  // REQ-139: this page has no search box; its only filter control is the
  // branch picker, so F8 focuses it — but only while no section draft
  // form is open (the open form's own F8 binding wins then).
  usePageShortcuts({
    onF8: openForms === 0 ? () => focusField(branchSelectRef) : undefined,
  });

  const branch = useMemo(() => branches?.find((b) => b.id === branchId) ?? null, [branches, branchId]);
  const balDocs = useMemo(() => allBal.filter((d) => d.branch_id === branchId), [allBal, branchId]);
  const stockDocs = useMemo(() => allStock.filter((d) => d.branch_id === branchId), [allStock, branchId]);
  const branchPager = useRecordPager(branches ?? [], (b) => `${b.name} ${b.code} ${b.is_opened ? 'Opened' : 'Not opened'}`);

  const loadAll = useCallback(async (keepBranch?: string): Promise<Branch | undefined> => {
    try {
      const [profile, bal, stock] = await Promise.all([
        api<{ branches: Branch[] }>('/company/profile'),
        api<DocRow[]>('/openings/balance'),
        api<DocRow[]>('/openings/stock'),
      ]);
      setBranches(profile.branches);
      setAllBal(bal);
      setAllStock(stock);
      const wanted = keepBranch ?? branchId;
      let selected = profile.branches.find((b) => b.id === wanted);
      if (!selected) {
        selected = profile.branches.find((b) => !b.is_opened) ?? profile.branches[0];
        if (selected) setBranchId(selected.id);
      }
      return selected;
    } catch (err: any) { setError(err.message); return undefined; }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadDeleted = useCallback(async (kind: 'balance' | 'stock', forBranch: string) => {
    if (!forBranch) return;
    try {
      const rows = await api<DocRow[]>(`/openings/${kind}?branchId=${forBranch}&deleted=1`);
      if (kind === 'balance') setBalDeleted(rows); else setStockDeleted(rows);
    } catch (err: any) { setError(err.message); }
  }, []);

  useEffect(() => {
    loadAll();
    (async () => {
      try { setParties(await api<PartyOpt[]>('/parties?picker=1&limit=200')); } catch (err: any) { (/Missing right/.test(err.message ?? '') ? undefined : setError(err.message)); }
      try { setProducts(await api<ProductOpt[]>('/products?picker=1&limit=200')); } catch (err: any) { (/Missing right/.test(err.message ?? '') ? undefined : setError(err.message)); }
    })();
  }, [loadAll]);

  useEffect(() => { if (showBalDeleted && branchId) loadDeleted('balance', branchId); }, [showBalDeleted, branchId, loadDeleted]);
  useEffect(() => { if (showStockDeleted && branchId) loadDeleted('stock', branchId); }, [showStockDeleted, branchId, loadDeleted]);

  const reload = useCallback(async (): Promise<Branch | undefined> => {
    const fresh = await loadAll(branchId);
    if (showBalDeleted) loadDeleted('balance', branchId);
    if (showStockDeleted) loadDeleted('stock', branchId);
    return fresh;
  }, [loadAll, loadDeleted, branchId, showBalDeleted, showStockDeleted]);

  const notify = useCallback((msg: string) => { setError(''); setNotice(msg); }, []);
  const fail = useCallback((msg: string) => { setNotice(''); setError(msg); }, []);

  const hasPostedBal = balDocs.some((d) => d.status === 'posted');
  const hasPostedStock = stockDocs.some((d) => d.status === 'posted');
  const opened = hasPostedBal && hasPostedStock;

  const shared: SectionShared | null = branch ? { branch, branchPickerInvalid: branchInvalid, busy, setBusy, notify, fail, reload, onFormOpenChange: reportFormOpen } : null;

  return (
    <div>
      {error && <p className="gv-error">{error}</p>}
      {notice && <p style={{ color: 'var(--gv-accent)' }}>{notice}</p>}

      {!branches && <WaitState size="md" />}
      {branches && branches.length === 0 && <p className="gv-muted">No branches yet.</p>}

      {branch && shared && (
        <>
          <div className="gv-field" style={{ maxWidth: '28rem' }}>
            <label>Branch</label>
            <div ref={(el) => { branchSelectRef.current = el?.querySelector('input') ?? null; }} onKeyDown={pickerEnterNext}>
              <SearchSelect
                ariaLabel="Branch"
                placeholder="Select branch…"
                emptyText="No branch found"
                allowClear={false}
                value={branchId}
                options={branches!.map((b) => ({ id: b.id, label: `${b.code} - ${b.name}${b.is_opened ? ' — Opened' : ' — Not opened'}`, searchText: `${b.code ?? ''} ${b.name}` }))}
                onChange={(id) => { setBranchId(id); setBalDeleted(null); setStockDeleted(null); setNotice(''); setError(''); }}
                onInvalidChange={setBranchInvalid}
              />
            </div>
          </div>

          <div className="gv-card" style={{ padding: '1rem 1.25rem', marginBottom: '1.25rem', borderLeft: '0.25rem solid var(--gv-accent)' }}>
            {!opened && !hasPostedBal && !hasPostedStock && (
              <p style={{ margin: 0 }}><strong>Not opened.</strong> Opening Balance and Opening Stock documents still needed.</p>
            )}
            {!opened && (hasPostedBal || hasPostedStock) && (
              <p style={{ margin: 0 }}>
                <strong>Partially opened</strong> — {hasPostedBal ? 'Opening Balances posted' : 'Opening Stock posted'},{' '}
                {hasPostedBal ? 'Opening Stock still needed' : 'Opening Balances still needed'}.
              </p>
            )}
            {opened && (
              <p style={{ margin: 0 }}>
                <span style={{ ...badgeStyle, borderColor: 'var(--gv-accent)', color: 'var(--gv-accent)' }}>Opened</span>
              </p>
            )}
          </div>

          {branches!.length > 1 && (
            <div style={{ overflowX: 'auto', marginBottom: '1.25rem' }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
                <div style={{ flex: '1 1 20rem', minWidth: 0 }}>
                  <RecordPagerBar pager={branchPager} noun="branches" />
                </div>
                <ListExportButtons
                  title="Branch opening status"
                  rows={branchPager.filteredRows}
                  criteria={branchPager.query.trim() ? `Search: "${branchPager.query.trim()}"` : undefined}
                  columns={[
                    { header: 'Branch', value: (b) => b.name, width: 28 },
                    { header: 'Code', value: (b) => b.code, width: 14 },
                    { header: 'Opening Balances posted?', value: (b) => (allBal.some((d) => d.branch_id === b.id && d.status === 'posted') ? 'Yes' : 'No'), width: 24 },
                    { header: 'Opening Stock posted?', value: (b) => (allStock.some((d) => d.branch_id === b.id && d.status === 'posted') ? 'Yes' : 'No'), width: 24 },
                    { header: 'State', value: (b) => {
                      const ob = allBal.some((d) => d.branch_id === b.id && d.status === 'posted');
                      const os = allStock.some((d) => d.branch_id === b.id && d.status === 'posted');
                      return ob && os ? 'Opened' : ob || os ? 'Partially opened' : 'Not opened';
                    }, width: 20 },
                  ]}
                />
              </div>
              <div className="gv-table-wrap">
              <table className="gv-table">
                <thead><tr><th>Branch</th><th>Opening Balances posted?</th><th>Opening Stock posted?</th><th>State</th></tr></thead>
                <tbody>
                  {branchPager.pageRows.map((b) => {
                    const ob = allBal.some((d) => d.branch_id === b.id && d.status === 'posted');
                    const os = allStock.some((d) => d.branch_id === b.id && d.status === 'posted');
                    return (
                      <tr key={b.id}>
                        <td>{b.name} ({b.code})</td>
                        <td>{ob ? 'Yes' : 'No'}</td>
                        <td>{os ? 'Yes' : 'No'}</td>
                        <td>{ob && os ? 'Opened' : ob || os ? 'Partially opened' : 'Not opened'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              </div>
            </div>
          )}

          <BalanceSection
            {...shared}
            onTabChange={setBalTab}
            onExistingSelected={() => setNewTarget('balance')}
            existingNewEnabled={balTab === 'existing' && stockTab === 'existing' && newTarget === 'balance'}
            docs={balDocs}
            deletedDocs={balDeleted}
            showDeleted={showBalDeleted}
            onToggleDeleted={setShowBalDeleted}
            parties={parties}
          />
          <StockSection
            {...shared}
            onTabChange={setStockTab}
            onExistingSelected={() => setNewTarget('stock')}
            existingNewEnabled={balTab === 'existing' && stockTab === 'existing' && newTarget === 'stock'}
            docs={stockDocs}
            deletedDocs={stockDeleted}
            showDeleted={showStockDeleted}
            onToggleDeleted={setShowStockDeleted}
            products={products}
          />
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

/* --------------------------- Opening Balances ---------------------------- */

interface EditBalLine { key: number; partyId: string; gold: string; amount: string }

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
  const nextKey = () => ++keyRef.current;
  const blankLine = (): EditBalLine => ({ key: nextKey(), partyId: '', gold: '', amount: '' });

  const [tab, setTab] = useState<RecordTabKey>('existing');
  const panelOpen = tab === 'create';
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
    setDetailsId(null);
    props.fail(''); props.notify('');
    try {
      const detail = await api<BalanceDetail>(`/openings/balance/${doc.id}`);
      setEditingId(doc.id);
      setAsOfDate(String(detail.as_of_date).slice(0, 10));
      setIsAdjustment(detail.is_adjustment);
      setAdjustmentReason(detail.adjustment_reason ?? '');
      setLines(detail.lines.length > 0
        ? detail.lines.map((l) => ({ key: nextKey(), partyId: l.party_id, gold: String(l.gold), amount: String(l.amount) }))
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
    props.fail('');
    try {
      const detail = await api<BalanceDetail>(`/openings/balance/${doc.id}`);
      setConfirm({ doc, detail });
    } catch (err: any) { props.fail(err.message); }
  }

  function validate(): {
    partyId: string; gold: string; amount: string }[] | null {
    if (props.branchPickerInvalid || pickerErrorKeys(lines.map((l) => `form:${l.key}`))) { props.fail('A search field has typed text that is not selected from the list. Select it from the list, or clear it, before saving.'); return null; }
    if (!asOfDate) { props.fail('Choose the as-of date.'); return null; }
    if (asOfDate > today()) { props.fail('The as-of date cannot be in the future.'); return null; }
    if (effectiveAdjustment && adjustmentReason.trim().length < 3) {
      props.fail('An adjustment document needs a correction reason (at least 3 characters).');
      return null;
    }
    const out: { partyId: string; gold: string; amount: string }[] = [];
    for (const l of parsed) {
      const touched = l.partyId || l.gold.trim() !== '' || l.amount.trim() !== '';
      if (!touched) continue;
      if (!l.partyId) { props.fail('Every line needs a party — choose one, or clear the line.'); return null; }
      if (Number.isNaN(l.goldN) || Number.isNaN(l.amountN)) { props.fail(`The line for ${partyName(l.partyId)} has a value that is not a number.`); return null; }
      out.push({ partyId: l.partyId, gold: String(l.goldN ?? 0), amount: String(l.amountN ?? 0) });
    }
    if (out.length === 0) { props.fail('Add at least one complete line before saving the draft.'); return null; }
    if (zeroLines.length > 0 && !zeroConfirmed) {
      props.fail('Some lines have both gold and amount at zero. Remove them, or tick "These zero lines are genuine" below the line editor.');
      return null;
    }
    return out;
  }

  async function saveDraft(e: React.FormEvent) {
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
    setBusy(true); props.fail(''); props.notify('');
    try {
      await api(`/openings/balance/${id}/restore`, { method: 'POST', body: '{}' });
      setDetailsId(null);
      props.notify('Draft restored.');
      await props.reload();
    } catch (err: any) { props.fail(err.message); } finally { setBusy(false); }
  }

  function closePanel() { resetForm(); setTab('existing'); }

  // REQ-139: while this section's Create tab shows, F2 saves the draft
  // (the same saveDraft the submit button runs), F8 focuses its first
  // field, Esc cancels back to Existing without saving. On Existing, Esc closes
  // the post-confirm / view / delete prompts instead. (F2 on the
  // post-confirm panel stays with the shell's data-hotkey="post" click.)
  useEffect(() => {
    if (!panelOpen) return;
    props.onFormOpenChange?.(1);
    return () => { props.onFormOpenChange?.(-1); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [panelOpen]);

  usePageShortcuts({
    onSave: panelOpen ? () => { void saveDraft({ preventDefault: () => {} } as React.FormEvent); } : undefined,
    saveEnabled: !busy,
    onF8: panelOpen ? () => focusField(dateRef) : undefined,
    onEsc: panelOpen
      ? closePanel
      : confirm
        ? () => setConfirm(null)
        : view
          ? () => setView(null)
          : deletingId
            ? () => setDeletingId(null)
            : undefined,
  });

  // Existing-tab keys (owner scheme): F2 New / F8 Search / Esc Clear
  // search, armed by the page on one section at a time (see
  // OpeningsPage). Gated off while a post-confirm / view / delete /
  // details / restore panel is open, so F2-new never abandons that
  // entry and Esc keeps closing it first. Focus is re-aimed at the
  // as-of date after the helper's first-field focus, which would
  // otherwise land on the branch picker / the other list's pager.
  useEffect(() => { props.onTabChange?.(tab); }, [tab]); // eslint-disable-line react-hooks/exhaustive-deps
  useExistingShortcuts({
    active: Boolean(props.existingNewEnabled) && tab === 'existing'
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
    return (
      <>
        {!props.showDeleted && d.status === 'draft' && (
          <>
            <ActionButton action="edit" pageKey="openings" onClick={() => void openEdit(d)}>
              
              Edit
            </ActionButton>
            <ActionButton action="post" pageKey="openings" disabled={busy} onClick={() => void openPostConfirm(d)}>
              
              Post
            </ActionButton>
            <ActionButton action="delete" pageKey="openings" onClick={() => { setDeletingId(d.id); setDeleteReason(''); }}>
              
              Delete
            </ActionButton>
          </>
        )}
        {props.showDeleted && (
          <ActionButton action="restore" pageKey="openings" disabled={busy} onClick={() => setRestoring(d)}>
            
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
        <h3 style={{ margin: 0 }}>Opening Balances (OB)</h3>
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
      <p className="gv-muted" style={{ marginTop: '0.35rem' }}>Positive = the party owes the shop.</p>

      <RecordTabs
        createLabel={editingId ? 'Edit Opening Balance' : 'Create New Opening Balance'}
        existingLabel={`Existing Opening Balances (${docs.length})`}
        active={tab}
        onChange={(next) => {
          setTab(next);
          if (next === 'create') props.onToggleDeleted(false);
          if (next === 'existing') props.onExistingSelected?.();
        }}
      />
      <EmployeeGuide mode={tab === 'create' ? 'create' : 'existing'} />

      {tab === 'create' && (
            <form onSubmit={saveDraft} onKeyDown={formEnterChain} data-enter-chain style={{ border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)', padding: '1rem', marginBottom: '1rem' }}>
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
                  <thead><tr><th>Party</th><th className="gv-num">Gold (g)</th><th className="gv-num">Amount (Rs)</th><th></th></tr></thead>
                  <tbody>
                    {lines.map((l, i) => {
                      const p = parsed[i];
                      const isZero = !!l.partyId && (p.goldN ?? 0) === 0 && (p.amountN ?? 0) === 0;
                      const isDup = !!l.partyId && dupParties.has(l.partyId);
                      return (
                        <tr key={l.key}>
                          <td style={{ minWidth: '14rem' }}>
                            <div className="gv-field" style={{ marginBottom: 0 }}>
                              <SearchSelect
                                ariaLabel="Party"
                                placeholder="Select party…"
                                emptyText="No party found"
                                value={l.partyId}
                                options={props.parties.map((pt) => ({ id: pt.id, label: pt.mobile ? `${pt.name} - ${pt.mobile}` : pt.name, searchText: `${pt.name} ${pt.mobile ?? ''}` }))}
                                onChange={(id) => setLines((ls) => ls.map((x) => x.key === l.key ? { ...x, partyId: id } : x))}
                                onInvalidChange={markPickerInvalid(`form:${l.key}`)}
                              />
                            </div>
                            {isDup && <div className="gv-error" style={{ margin: '0.25rem 0 0' }}>Same party twice — the lines will be added together.</div>}
                            {isZero && <div className="gv-error" style={{ margin: '0.25rem 0 0' }}>Both values are zero — remove this line or confirm it below.</div>}
                          </td>
                          <td><NumericInput kind="signedGold" label="Opening gold (g)" value={l.gold} onChange={(e) => setLines((ls) => ls.map((x) => x.key === l.key ? { ...x, gold: e.target.value } : x))} style={{ ...cellInputStyle, textAlign: 'right' }} placeholder="0.000" /></td>
                          <td><NumericInput kind="signedAmount" label="Opening amount (Rs)" value={l.amount} onChange={(e) => setLines((ls) => ls.map((x) => x.key === l.key ? { ...x, amount: e.target.value } : x))} style={{ ...cellInputStyle, textAlign: 'right' }} placeholder="0" /></td>
                          <td><button type="button" className="gv-btn-secondary" onClick={() => setLines((ls) => ls.length > 1 ? ls.filter((x) => x.key !== l.key) : ls)}>Remove</button></td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td><strong>Totals ({complete.length} line{complete.length === 1 ? '' : 's'})</strong></td>
                      <td className="gv-num"><strong>{fmtGold(totals.gold)}</strong></td>
                      <td className="gv-num"><strong>{fmtRs(totals.amount)}</strong></td>
                      <td></td>
                    </tr>
                  </tfoot>
                </table>
                </div>
              </div>
              <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', flexWrap: 'wrap', marginTop: '0.75rem' }}>
                <button type="button" className="gv-btn-secondary" onClick={() => setLines((ls) => [...ls, blankLine()])}>Add row</button>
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

      {tab === 'existing' && (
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
                  pageKey="expenses"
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
                <thead><tr><th>Document</th><th>Status</th><th className="gv-num">Lines</th><th className="gv-num">Gold (g)</th><th className="gv-num">Amount (Rs)</th><th>Action</th></tr></thead>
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
                    <thead><tr><th>Party</th><th className="gv-num">Gold (g)</th><th className="gv-num">Amount (Rs)</th></tr></thead>
                    <tbody>
                      {view.lines.map((l) => (
                        <tr key={l.id ?? l.party_id}><td>{l.party_name ?? partyName(l.party_id)}</td><td className="gv-num">{fmtGold(l.gold)}</td><td className="gv-num">{fmtRs(l.amount)}</td></tr>
                      ))}
                      {view.lines.length === 0 && <tr><td colSpan={3} className="gv-muted">No lines.</td></tr>}
                    </tbody>
                    <tfoot><tr><td><strong>Totals</strong></td><td className="gv-num"><strong>{fmtGold(view.totals.gold)}</strong></td><td className="gv-num"><strong>{fmtRs(view.totals.amount)}</strong></td></tr></tfoot>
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

interface EditStockLine { key: number; productId: string; qty: string; weight: string }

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
  const nextKey = () => ++keyRef.current;
  const blankLine = (): EditStockLine => ({ key: nextKey(), productId: '', qty: '', weight: '' });

  const [tab, setTab] = useState<RecordTabKey>('existing');
  const panelOpen = tab === 'create';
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
    setDetailsId(null);
    props.fail(''); props.notify('');
    try {
      const detail = await api<StockDetail>(`/openings/stock/${doc.id}`);
      setEditingId(doc.id);
      setAsOfDate(String(detail.as_of_date).slice(0, 10));
      setIsAdjustment(detail.is_adjustment);
      setAdjustmentReason(detail.adjustment_reason ?? '');
      setLines(detail.lines.length > 0
        ? detail.lines.map((l) => ({ key: nextKey(), productId: l.product_id, qty: String(l.qty), weight: String(l.weight) }))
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
    props.fail('');
    try {
      const detail = await api<StockDetail>(`/openings/stock/${doc.id}`);
      setConfirm({ doc, detail });
    } catch (err: any) { props.fail(err.message); }
  }

  function validate(): {
    productId: string; qty: string; weight: string }[] | null {
    if (props.branchPickerInvalid || pickerErrorKeys(lines.map((l) => `form:${l.key}`))) { props.fail('A search field has typed text that is not selected from the list. Select it from the list, or clear it, before saving.'); return null; }
    if (!asOfDate) { props.fail('Choose the as-of date.'); return null; }
    if (asOfDate > today()) { props.fail('The as-of date cannot be in the future.'); return null; }
    if (effectiveAdjustment && adjustmentReason.trim().length < 3) {
      props.fail('An adjustment document needs a correction reason (at least 3 characters).');
      return null;
    }
    const out: { productId: string; qty: string; weight: string }[] = [];
    for (const l of parsed) {
      const touched = l.productId || l.qty.trim() !== '' || l.weight.trim() !== '';
      if (!touched) continue;
      if (!l.productId) { props.fail('Every line needs a product — choose one, or clear the line.'); return null; }
      if (Number.isNaN(l.qtyN) || Number.isNaN(l.weightN)) { props.fail(`The line for ${productName(l.productId)} has a value that is not a number.`); return null; }
      if ((l.qtyN ?? 0) < 0) { props.fail(`The line for ${productName(l.productId)} has a negative quantity.`); return null; }
      if (l.qtyN !== null && !Number.isInteger(l.qtyN)) { props.fail(`The line for ${productName(l.productId)}: the quantity must be a whole number.`); return null; }
      if ((l.weightN ?? 0) < 0) { props.fail(`The line for ${productName(l.productId)} has a negative weight.`); return null; }
      out.push({ productId: l.productId, qty: String(l.qtyN ?? 0), weight: String(l.weightN ?? 0) });
    }
    if (out.length === 0) { props.fail('Add at least one complete line before saving the draft.'); return null; }
    if (zeroLines.length > 0 && !zeroConfirmed) {
      props.fail('Some lines have both quantity and weight at zero. Remove them, or tick "These zero lines are genuine" below the line editor.');
      return null;
    }
    return out;
  }

  async function saveDraft(e: React.FormEvent) {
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
    setBusy(true); props.fail(''); props.notify('');
    try {
      await api(`/openings/stock/${id}/restore`, { method: 'POST', body: '{}' });
      setDetailsId(null);
      props.notify('Draft restored.');
      await props.reload();
    } catch (err: any) { props.fail(err.message); } finally { setBusy(false); }
  }

  function closePanel() { resetForm(); setTab('existing'); }

  // REQ-139: while this section's Create tab shows, F2 saves the draft
  // (the same saveDraft the submit button runs), F8 focuses its first
  // field, Esc cancels back to Existing without saving. On Existing, Esc closes
  // the post-confirm / view / delete prompts instead. (F2 on the
  // post-confirm panel stays with the shell's data-hotkey="post" click.)
  useEffect(() => {
    if (!panelOpen) return;
    props.onFormOpenChange?.(1);
    return () => { props.onFormOpenChange?.(-1); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [panelOpen]);

  usePageShortcuts({
    onSave: panelOpen ? () => { void saveDraft({ preventDefault: () => {} } as React.FormEvent); } : undefined,
    saveEnabled: !busy,
    onF8: panelOpen ? () => focusField(dateRef) : undefined,
    onEsc: panelOpen
      ? closePanel
      : confirm
        ? () => setConfirm(null)
        : view
          ? () => setView(null)
          : deletingId
            ? () => setDeletingId(null)
            : undefined,
  });

  // Existing-tab keys (owner scheme): F2 New / F8 Search / Esc Clear
  // search, armed by the page on one section at a time (see
  // OpeningsPage). Gated off while a post-confirm / view / delete /
  // details / restore panel is open, so F2-new never abandons that
  // entry and Esc keeps closing it first. Focus is re-aimed at the
  // as-of date after the helper's first-field focus, which would
  // otherwise land on the branch picker / the other list's pager.
  useEffect(() => { props.onTabChange?.(tab); }, [tab]); // eslint-disable-line react-hooks/exhaustive-deps
  useExistingShortcuts({
    active: Boolean(props.existingNewEnabled) && tab === 'existing'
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
    return (
      <>
        {!props.showDeleted && d.status === 'draft' && (
          <>
            <ActionButton action="edit" pageKey="openings" onClick={() => void openEdit(d)}>
              
              Edit
            </ActionButton>
            <ActionButton action="post" pageKey="openings" disabled={busy} onClick={() => void openPostConfirm(d)}>
              
              Post
            </ActionButton>
            <ActionButton action="delete" pageKey="openings" onClick={() => { setDeletingId(d.id); setDeleteReason(''); }}>
              
              Delete
            </ActionButton>
          </>
        )}
        {props.showDeleted && (
          <ActionButton action="restore" pageKey="openings" disabled={busy} onClick={() => setRestoring(d)}>
            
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
        <h3 style={{ margin: 0 }}>Opening Stock (OS)</h3>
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
      
      <RecordTabs
        createLabel={editingId ? 'Edit Opening Stock' : 'Create New Opening Stock'}
        existingLabel={`Existing Opening Stock (${docs.length})`}
        active={tab}
        onChange={(next) => {
          setTab(next);
          if (next === 'create') props.onToggleDeleted(false);
          if (next === 'existing') props.onExistingSelected?.();
        }}
      />
      <EmployeeGuide mode={tab === 'create' ? 'create' : 'existing'} />

      {tab === 'create' && (
            <form onSubmit={saveDraft} onKeyDown={formEnterChain} data-enter-chain style={{ border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)', padding: '1rem', marginBottom: '1rem' }}>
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
                  <thead><tr><th>Product</th><th className="gv-num">Qty</th><th className="gv-num">Weight (g)</th><th></th></tr></thead>
                  <tbody>
                    {lines.map((l, i) => {
                      const p = parsed[i];
                      const isZero = !!l.productId && (p.qtyN ?? 0) === 0 && (p.weightN ?? 0) === 0;
                      const isDup = !!l.productId && dupProducts.has(l.productId);
                      return (
                        <tr key={l.key}>
                          <td style={{ minWidth: '14rem' }}>
                            <div className="gv-field" style={{ marginBottom: 0 }}>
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
                            {isZero && <div className="gv-error" style={{ margin: '0.25rem 0 0' }}>Both values are zero — remove this line or confirm it below.</div>}
                          </td>
                          <td><NumericInput kind="qty" label="Quantity" value={l.qty} onChange={(e) => setLines((ls) => ls.map((x) => x.key === l.key ? { ...x, qty: e.target.value } : x))} style={{ ...cellInputStyle, textAlign: 'right' }} placeholder="0.000" /></td>
                          <td><NumericInput kind="weight" label="Weight (g)" value={l.weight} onChange={(e) => setLines((ls) => ls.map((x) => x.key === l.key ? { ...x, weight: e.target.value } : x))} style={{ ...cellInputStyle, textAlign: 'right' }} placeholder="0.000" /></td>
                          <td><button type="button" className="gv-btn-secondary" onClick={() => setLines((ls) => ls.length > 1 ? ls.filter((x) => x.key !== l.key) : ls)}>Remove</button></td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr>
                      <td><strong>Totals ({complete.length} line{complete.length === 1 ? '' : 's'})</strong></td>
                      <td className="gv-num"><strong>{fmtQty(totals.qty)}</strong></td>
                      <td className="gv-num"><strong>{fmtGold(totals.weight)}</strong></td>
                      <td></td>
                    </tr>
                  </tfoot>
                </table>
                </div>
              </div>
              <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', flexWrap: 'wrap', marginTop: '0.75rem' }}>
                <button type="button" className="gv-btn-secondary" onClick={() => setLines((ls) => [...ls, blankLine()])}>Add row</button>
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

      {tab === 'existing' && (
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
                  pageKey="expenses"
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
                    <thead><tr><th>Party</th><th className="gv-num">Qty</th><th className="gv-num">Weight (g)</th></tr></thead>
                    <tbody>
                      {view.lines.map((l) => (
                        <tr key={l.id ?? l.product_id}><td>{l.product_name ?? productName(l.product_id)}{l.product_sku ? <span className="gv-muted"> — {l.product_sku}</span> : ''}</td><td className="gv-num">{fmtQty(l.qty)}</td><td className="gv-num">{fmtGold(l.weight)}</td></tr>
                      ))}
                      {view.lines.length === 0 && <tr><td colSpan={3} className="gv-muted">No lines.</td></tr>}
                    </tbody>
                    <tfoot><tr><td><strong>Totals</strong></td><td className="gv-num"><strong>{fmtQty(view.totals.qty)}</strong></td><td className="gv-num"><strong>{fmtGold(view.totals.weight)}</strong></td></tr></tfoot>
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
