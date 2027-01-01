'use client';

// Cast Calculator (owner plan, 1 Jan 2027; RULES.md rule 62):
// Transactions, immediately after Gold Cast, included with the Gold
// Cast package module, separate grantable cast_calculator.* rights.
// The caster must use ALL available gold (one or many types/purities)
// to reach a target weight at a target purity; the page answers how
// much pure gold and how much impurity to add, live as they type,
// with exact decimal arithmetic (lib/cast-calculator, BigInt rational
// — no float in the calculation path). A not-possible result states
// the shortage/excess in figures, the reachable purity and the
// smallest final weight at which the target purity becomes reachable;
// a negative quantity is never shown as an instruction.
//
// Saved calculations carry full record management (Existing/search/
// Details/Edit/Delete-with-reason/Restore/Export/Print) and never
// affect balances, stock, counters or Gold Cast documents. The
// server recomputes every result from the inputs; client-sent results
// are never trusted, so the save payload carries inputs only.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/lib/api';
import {
  calculateCast, convertPurityValue, decimalPlaces, formatPurityString, formatWeightString,
  isBlankLine, purityEquivalents, purityMax, validateCastCalculator,
  PURITY_MODES, type CastLineInput, type PurityMode,
} from '@/lib/cast-calculator';
import { formatDateTime, type ListColumn } from '@/lib/list-export';
import { RecordTabs, type RecordTabKey } from '@/components/record-tabs';
import { RecordPagerBar, PAGE_SIZES, type RecordPager } from '@/components/record-pager';
import { SummaryStrip } from '@/components/summary-strip';
import {
  ActionButton, ConfirmAction, DeletedBadge, DetailsDialog,
  InlineDeleteConfirm, ListEmpty, ListLoading, ShowDeletedToggle,
} from '@/components/record-actions';
import { NumericInput } from '@/components/numeric-input';
import { useMyRevokedRights, useMyRights, useMyRoles } from '@/components/permission-matrix';
import { useShortcutKeys } from '@/components/shortcut-keys';
import { VaultWheel } from '@/components/vault-wheel';
import {
  CastCalculatorListExportButtons, CastCalculatorPrintButton, guidanceRows,
  isPossible, statusLabel, type CastCalculatorRecord,
} from '@/components/cast-calculator-print';

interface ListTotals {
  count: number;
  possible: number;
  notPossible: number;
  targetWeight: string;
  pureToAdd: string;
  impurityToAdd: string;
}

interface ListResponse {
  items: CastCalculatorRecord[];
  total: number;
  page: number;
  pageSize: number;
  totals: ListTotals;
}

type ExactSource = { mode: PurityMode; value: string } | null;

interface LineState extends CastLineInput {
  key: number;
  /** Original 3dp entry when the displayed purity is its exact
   *  mode-conversion beyond 3dp; the save payload carries this. */
  exactSource?: ExactSource;
}

/** After a mode switch: the displayed value needs an exact source
 *  only when its exact conversion runs beyond the stored 3dp. */
function nextExactSource(
  oldMode: PurityMode, oldValue: string, oldSource: ExactSource, converted: string | null,
): ExactSource {
  if (converted === null || decimalPlaces(converted) <= 3) return null;
  return oldSource ?? { mode: oldMode, value: oldValue.trim() };
}

const PAGE_SIZE_KEY = 'gv-page-size';

// Line inputs sit in table cells (outside .gv-field), so they carry
// the same field styling inline — theme tokens, relative sizing.
const lineInputStyle: React.CSSProperties = {
  padding: '0.35rem 0.6rem', minHeight: '2.25rem', boxSizing: 'border-box',
  border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)',
  fontSize: '1rem', lineHeight: 1.3, background: 'var(--gv-surface)',
  color: 'var(--gv-ink)', fontVariantNumeric: 'tabular-nums',
};
const isNegativeString = (v: string | null | undefined): boolean =>
  !!v && v.trim().startsWith('-') && !/^-0(\.0+)?$/.test(v.trim());

function PurityModeControl({ mode, onChange, label }: {
  mode: PurityMode;
  onChange: (mode: PurityMode) => void;
  label: string;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      style={{
        display: 'inline-flex', flexDirection: 'column', gap: '0.1rem',
        background: 'var(--gv-surface-2)', border: '1px solid var(--gv-line)',
        borderRadius: 'var(--gv-radius)', padding: '0.12rem', maxWidth: '100%', flexShrink: 0,
      }}
    >
      {PURITY_MODES.map(({ mode: m, label: full, short }) => (
        <button
          key={m}
          type="button"
          aria-pressed={mode === m}
          aria-label={full}
          title={full}
          onClick={() => onChange(m)}
          style={{
            border: 0, borderRadius: 'calc(var(--gv-radius) * 0.75)', cursor: 'pointer', font: 'inherit',
            fontSize: '0.75rem', fontWeight: 600, lineHeight: 1.15, textAlign: 'left',
            padding: '0.14rem 0.5rem', whiteSpace: 'nowrap',
            background: mode === m ? 'var(--gv-accent)' : 'transparent',
            color: mode === m ? 'var(--gv-accent-ink)' : 'var(--gv-muted)',
          }}
        >
          {short}
        </button>
      ))}
    </div>
  );
}

function EquivalentsText({ mode, value }: { mode: PurityMode; value: string }) {
  const eq = purityEquivalents(mode, value);
  return (
    <span style={{ fontSize: '0.85rem', color: 'var(--gv-muted)', fontVariantNumeric: 'tabular-nums' }}>
      {eq ? `${eq.carat} carat = ${eq.points} points = ${eq.impurityPoints} impurity points` : '—'}
    </span>
  );
}

function FigureRows({ rows }: { rows: [string, string][] }) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) auto', gap: '0.18rem 0.75rem', fontSize: '0.92rem', lineHeight: 1.3, fontVariantNumeric: 'tabular-nums' }}>
      {rows.map(([label, value]) => (
        <span key={label} style={{ display: 'contents' }}>
          <span className="gv-muted">{label}</span>
          <strong style={{ textAlign: 'right', overflowWrap: 'anywhere' }}>{value}</strong>
        </span>
      ))}
    </div>
  );
}

export default function CastCalculatorPage() {
  const rights = useMyRights();
  const revoked = useMyRevokedRights();
  const roles = useMyRoles();

  // Rights (plan section 2): a separate grantable family. Each button
  // follows its own cast_calculator.* right; .manage implies every
  // action and .create implies add/edit/view/print (API parity), any
  // family right implies view, and a revoke wins over everything.
  // Owner (management-only) and SaaS Admin never see the page — the
  // layout guard stops them first, this is the page's own check.
  const familyHeld = !!rights
    && rights.some((k) => k.startsWith('cast_calculator.') && !revoked.includes(k));
  const can = useCallback((action: string): boolean => {
    if (!rights || !familyHeld) return false;
    if (revoked.includes(`cast_calculator.${action}`)) return false;
    if (rights.includes(`cast_calculator.${action}`)) return true;
    if (rights.includes('cast_calculator.manage') && !revoked.includes('cast_calculator.manage')) return true;
    if (['add', 'edit', 'view', 'print'].includes(action)
      && rights.includes('cast_calculator.create') && !revoked.includes('cast_calculator.create')) return true;
    if (action === 'view') return true; // any family right opens the page
    return false;
  }, [rights, revoked, familyHeld]);
  const isOwnerOrAdmin = !!roles && (roles.includes('Owner') || roles.includes('SaaS Admin'));
  const canView: boolean | null = rights === null || roles === null
    ? null
    : !isOwnerOrAdmin && can('view');
  const canAdd = can('add');
  const canEdit = can('edit');
  const canDelete = can('delete');
  const canRestore = can('restore');
  const canPrint = can('print');
  const canExport = can('export');

  const [tab, setTab] = useState<RecordTabKey>('create');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  // ---- Calculator form -----------------------------------------------------
  const lineKeyRef = useRef(1);
  const newLine = useCallback((seed?: Partial<LineState>): LineState => ({
    key: lineKeyRef.current++,
    weight: seed?.weight ?? '',
    purityMode: seed?.purityMode ?? 'carat',
    purity: seed?.purity ?? '',
    exactSource: seed?.exactSource ?? null,
  }), []);
  const [targetWeight, setTargetWeight] = useState('');
  const [targetMode, setTargetMode] = useState<PurityMode>('carat');
  const [targetPurity, setTargetPurity] = useState('');
  const [targetExactSource, setTargetExactSource] = useState<ExactSource>(null);
  const [lines, setLines] = useState<LineState[]>(() => [
    { key: 0, weight: '', purityMode: 'carat', purity: '' },
  ]);
  const [note, setNote] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [showErrors, setShowErrors] = useState(false);

  const targetWeightRef = useRef<HTMLInputElement | null>(null);
  const targetPurityRef = useRef<HTMLInputElement | null>(null);
  const noteRef = useRef<HTMLInputElement | null>(null);
  const saveBtnRef = useRef<HTMLButtonElement | null>(null);
  const calculateBtnRef = useRef<HTMLButtonElement | null>(null);
  const lineRefs = useRef(new Map<string, HTMLInputElement | null>());

  const focusInput = useCallback((el: HTMLInputElement | null | undefined) => {
    if (!el) return;
    el.focus();
    el.select?.();
  }, []);
  const focusLineField = useCallback((lineKey: number, field: 'weight' | 'purity') => {
    focusInput(lineRefs.current.get(`${lineKey}-${field}`));
  }, [focusInput]);
  const focusSearch = useCallback(() => {
    window.setTimeout(() => {
      const el = document.querySelector<HTMLInputElement>('[data-hotkey="search"]');
      focusInput(el);
    }, 60);
  }, [focusInput]);

  const input = useMemo(() => ({
    targetWeight,
    targetPurityMode: targetMode,
    targetPurity,
    targetPurityExact: !!targetExactSource,
    lines: lines.map((line) => ({
      weight: line.weight,
      purityMode: line.purityMode,
      purity: line.purity,
      purityExact: !!line.exactSource,
    })),
  }), [targetWeight, targetMode, targetPurity, targetExactSource, lines]);
  const validation = useMemo(() => validateCastCalculator(input), [input]);
  const result = useMemo(() => calculateCast(input), [input]);
  const lineResultByIndex = useMemo(
    () => new Map((result?.lines ?? []).map((l) => [l.index, l])),
    [result],
  );

  function resetForm() {
    setTargetWeight('');
    setTargetMode('carat');
    setTargetPurity('');
    setTargetExactSource(null);
    setLines([newLine()]);
    setNote('');
    setEditingId(null);
    setShowErrors(false);
  }

  function switchTargetMode(mode: PurityMode) {
    // Changing the mode converts the same purity exactly; it never
    // changes the result (plan section 3.1).
    const converted = convertPurityValue(targetPurity, targetMode, mode);
    if (converted !== null) setTargetPurity(converted);
    setTargetExactSource(nextExactSource(targetMode, targetPurity, targetExactSource, converted));
    setTargetMode(mode);
    window.setTimeout(() => focusInput(targetPurityRef.current), 0);
  }

  function updateLine(index: number, patch: Partial<LineState>) {
    setLines((prev) => prev.map((line, i) => (i === index ? { ...line, ...patch } : line)));
  }

  function switchLineMode(index: number, mode: PurityMode) {
    const line = lines[index];
    const converted = convertPurityValue(line.purity, line.purityMode, mode);
    updateLine(index, {
      purityMode: mode,
      ...(converted !== null ? { purity: converted } : {}),
      exactSource: nextExactSource(line.purityMode, line.purity, line.exactSource ?? null, converted),
    });
    window.setTimeout(() => focusLineField(line.key, 'purity'), 0);
  }

  function addLine(afterIndex?: number, seed?: Partial<LineState>) {
    const line = newLine(seed);
    setLines((prev) => {
      const next = [...prev];
      next.splice(afterIndex === undefined ? next.length : afterIndex + 1, 0, line);
      return next;
    });
    window.setTimeout(() => focusLineField(line.key, 'weight'), 60);
    return line;
  }

  function duplicateLine(index: number) {
    const line = lines[index];
    addLine(index, {
      weight: line.weight, purityMode: line.purityMode, purity: line.purity,
      exactSource: line.exactSource ?? null,
    });
  }

  function deleteLine(index: number) {
    if (lines.length === 1) {
      // The last remaining line is cleared, never removed, so the
      // form never becomes empty (plan section 3.2).
      updateLine(index, { weight: '', purity: '', exactSource: null });
      window.setTimeout(() => focusLineField(lines[index].key, 'weight'), 0);
      return;
    }
    const focusTarget = lines[index + 1] ?? lines[index - 1];
    setLines((prev) => prev.filter((_, i) => i !== index));
    if (focusTarget) window.setTimeout(() => focusLineField(focusTarget.key, 'weight'), 60);
  }

  function clearCurrentLine() {
    const active = document.activeElement as HTMLElement | null;
    const field = active?.dataset?.ccField ?? '';
    const match = /^line-(\d+)-(weight|purity)$/.exec(field);
    if (!match) return;
    const index = Number(match[1]);
    if (!lines[index]) return;
    updateLine(index, { weight: '', purity: '', exactSource: null });
    window.setTimeout(() => focusLineField(lines[index].key, 'weight'), 0);
  }

  // Enter = next field; Enter on the last field of the last line adds
  // a new line and focuses its weight (plan section 6). Buttons keep
  // native Enter (mode switches, Duplicate/Delete/Add).
  function onFormKeyDown(e: React.KeyboardEvent) {
    if (e.key !== 'Enter' || e.ctrlKey || e.metaKey) return;
    const target = e.target as HTMLElement;
    if (!(target instanceof HTMLInputElement)) return;
    const field = target.dataset.ccField;
    if (!field) return;
    e.preventDefault();
    if (field === 'targetWeight') { focusInput(targetPurityRef.current); return; }
    if (field === 'targetPurity') {
      if (lines[0]) focusLineField(lines[0].key, 'weight');
      return;
    }
    if (field === 'note') {
      (saveBtnRef.current ?? calculateBtnRef.current)?.focus();
      return;
    }
    const match = /^line-(\d+)-(weight|purity)$/.exec(field);
    if (!match) return;
    const index = Number(match[1]);
    if (match[2] === 'weight') { focusLineField(lines[index].key, 'purity'); return; }
    // Last field of a line.
    if (index === lines.length - 1) {
      if (isBlankLine(lines[index])) { focusInput(noteRef.current); return; }
      addLine(index);
    } else {
      focusLineField(lines[index + 1].key, 'weight');
    }
  }

  function focusFirstError() {
    const keys = Object.keys(validation.fieldErrors);
    // Reveal every numeric field error together, then focus the first.
    document.querySelectorAll<HTMLInputElement>('input[data-numeric-kind]')
      .forEach((el) => el.dispatchEvent(new CustomEvent('gv-numeric-show')));
    const first = keys[0];
    if (!first) return;
    let el: HTMLInputElement | null | undefined;
    if (first === 'targetWeight') el = targetWeightRef.current;
    else if (first === 'targetPurity') el = targetPurityRef.current;
    else {
      const match = /^line-(\d+)-(weight|purity)$/.exec(first);
      if (match && lines[Number(match[1])]) {
        el = lineRefs.current.get(`${lines[Number(match[1])].key}-${match[2]}`);
      }
    }
    if (el) {
      el.focus();
      el.select?.();
      el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  }

  /** Calculate: surface all field errors together, focus the first. */
  function onCalculate() {
    if (validation.errors.length > 0) {
      setShowErrors(true);
      setError('');
      window.setTimeout(focusFirstError, 0);
      return;
    }
    setShowErrors(false);
    setError('');
  }

  async function doSave() {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const body = JSON.stringify({
        targetWeight: targetWeight.trim(),
        // An exact conversion beyond 3dp saves as its original
        // 3dp entry in the original mode — same purity, same result.
        targetPurityMode: targetExactSource?.mode ?? targetMode,
        targetPurity: targetExactSource?.value ?? targetPurity.trim(),
        note: note.trim(),
        lines: lines
          .filter((line) => !isBlankLine(line))
          .map((line) => ({
            weight: line.weight.trim(),
            purityMode: line.exactSource?.mode ?? line.purityMode,
            purity: line.exactSource?.value ?? line.purity.trim(),
          })),
      });
      const saved = editingId
        ? await api<CastCalculatorRecord>(`/cast-calculator/${encodeURIComponent(editingId)}`, { method: 'PUT', body })
        : await api<CastCalculatorRecord>('/cast-calculator', { method: 'POST', body });
      const possible = saved?.status ? isPossible(saved) : result?.status === 'possible';
      const summary = possible
        ? `Pure gold to add ${formatWeightString(saved?.pureToAdd ?? result?.pureToAdd)} g, Impurity to add ${formatWeightString(saved?.impurityToAdd ?? result?.impurityToAdd)} g.`
        : `Not possible${saved?.shortage || result?.shortage ? ` — shortage ${formatWeightString(saved?.shortage ?? result?.shortage)} g` : ''}.`;
      if (editingId) {
        resetForm();
        setTab('existing');
        setNotice(`Calculation updated — ${summary}`);
        focusSearch();
      } else {
        resetForm();
        setNotice(`Calculation saved — ${summary}`);
        window.setTimeout(() => focusInput(targetWeightRef.current), 60);
      }
      void loadListRef.current();
      void refreshLiveTotal();
    } catch (err: any) {
      setError(err?.message ?? 'Calculation could not be saved.');
    } finally {
      setBusy(false);
    }
  }

  // Save button / F2 route through here. The shell save-confirmation
  // host intercepts the click first when the form is valid and shows
  // the figures pop-up; its Confirm re-clicks this button. When the
  // form is invalid the click proceeds untouched and every error is
  // listed together with focus on the first.
  function attemptSave() {
    if (busy) return;
    if (editingId ? !canEdit : !canAdd) return;
    if (validation.errors.length > 0) {
      setShowErrors(true);
      setError('');
      window.setTimeout(focusFirstError, 0);
      return;
    }
    setShowErrors(false);
    void doSave();
  }

  // ---- Existing calculations (server-paginated) ----------------------------
  const [items, setItems] = useState<CastCalculatorRecord[] | null>(null);
  const [total, setTotal] = useState(0);
  const [totals, setTotals] = useState<ListTotals | null>(null);
  const [liveTotal, setLiveTotal] = useState<number | null>(null);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSizeState] = useState<number>(() => {
    if (typeof window === 'undefined') return 20;
    const saved = Number(window.localStorage.getItem(PAGE_SIZE_KEY));
    return (PAGE_SIZES as readonly number[]).includes(saved) ? saved : 20;
  });
  const [showDeleted, setShowDeleted] = useState(false);
  const [listLoading, setListLoading] = useState(false);
  const [details, setDetails] = useState<CastCalculatorRecord | null>(null);
  const [deleting, setDeleting] = useState<CastCalculatorRecord | null>(null);
  const [deleteReason, setDeleteReason] = useState('');
  const [restoring, setRestoring] = useState<CastCalculatorRecord | null>(null);

  const listSeqRef = useRef(0);
  const loadList = useCallback(async () => {
    const seq = ++listSeqRef.current;
    setListLoading(true);
    try {
      const params = new URLSearchParams({
        search,
        page: String(page),
        pageSize: String(pageSize),
      });
      if (showDeleted) params.set('deleted', '1');
      const res = await api<ListResponse>(`/cast-calculator?${params.toString()}`);
      if (seq !== listSeqRef.current) return;
      setItems(res.items ?? []);
      setTotal(res.total ?? 0);
      setTotals(res.totals ?? null);
      if (!showDeleted && search.trim() === '') setLiveTotal(res.total ?? 0);
    } catch (err: any) {
      if (seq !== listSeqRef.current) return;
      setError(err?.message ?? 'Calculations could not be loaded.');
      setItems((prev) => prev ?? []);
    } finally {
      if (seq === listSeqRef.current) setListLoading(false);
    }
  }, [search, page, pageSize, showDeleted]);
  const loadListRef = useRef(loadList);
  loadListRef.current = loadList;

  const refreshLiveTotal = useCallback(async () => {
    try {
      const res = await api<ListResponse>('/cast-calculator?search=&page=1&pageSize=1');
      setLiveTotal(res.total ?? 0);
    } catch { /* tab count keeps its last truthful value */ }
  }, []);

  const prevSearchRef = useRef(search);
  useEffect(() => {
    if (canView !== true) return;
    const searchChanged = prevSearchRef.current !== search;
    prevSearchRef.current = search;
    const timer = window.setTimeout(() => { void loadList(); }, searchChanged ? 300 : 0);
    return () => window.clearTimeout(timer);
  }, [canView, loadList, search]);

  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  // First focus on the page: Target weight (New Calculation opens first).
  const initialFocusRef = useRef(false);
  useEffect(() => {
    if (canView === true && !initialFocusRef.current) {
      initialFocusRef.current = true;
      window.setTimeout(() => focusInput(targetWeightRef.current), 60);
    }
  }, [canView, focusInput]);

  const pager: RecordPager<CastCalculatorRecord> = {
    query: search,
    setQuery: (q: string) => { setSearch(q); setPage(1); },
    pageSize,
    setPageSize: (n: number) => {
      setPageSizeState(n);
      setPage(1);
      try { window.localStorage.setItem(PAGE_SIZE_KEY, String(n)); } catch { /* private mode */ }
    },
    page: Math.min(page, totalPages),
    setPage,
    totalPages,
    total,
    from: total === 0 ? 0 : (Math.min(page, totalPages) - 1) * pageSize + 1,
    to: Math.min(total, Math.min(page, totalPages) * pageSize),
    pageRows: items ?? [],
    filteredRows: items ?? [],
  };

  async function fetchFilteredRows(): Promise<CastCalculatorRecord[]> {
    const params = new URLSearchParams({ search, deleted: showDeleted ? '1' : '0' });
    const res = await api<{ items: CastCalculatorRecord[] }>(
      `/cast-calculator/export?${params.toString()}`,
    );
    return res.items ?? [];
  }

  async function openDetails(record: CastCalculatorRecord) {
    setDetails(record);
    try {
      const fresh = await api<CastCalculatorRecord>(
        `/cast-calculator/${encodeURIComponent(record.id)}`,
      );
      setDetails((prev) => (prev && prev.id === record.id ? fresh : prev));
    } catch { /* the list row already carries the full record */ }
  }

  async function editRecord(record: CastCalculatorRecord) {
    setDetails(null);
    setError('');
    setNotice('');
    let full = record;
    try {
      full = await api<CastCalculatorRecord>(`/cast-calculator/${encodeURIComponent(record.id)}`);
    } catch { /* fall back to the list row */ }
    setEditingId(full.id);
    setTargetWeight(full.targetWeight ?? '');
    setTargetMode(full.targetPurityMode ?? 'carat');
    setTargetPurity(full.targetPurity ?? '');
    setTargetExactSource(null);
    setLines(full.lines && full.lines.length > 0
      ? full.lines.map((line) => newLine({
        weight: line.weight,
        purityMode: line.purityMode ?? 'carat',
        purity: line.purity,
      }))
      : [newLine()]);
    setNote(full.note ?? '');
    setShowErrors(false);
    setTab('create');
    window.setTimeout(() => focusInput(targetWeightRef.current), 60);
  }

  function cancelEdit() {
    resetForm();
    setTab('existing');
    focusSearch();
  }

  async function doDelete() {
    if (!deleting || busy) return;
    if (deleteReason.trim().length < 3) {
      setError('A delete reason of at least 3 characters is required.');
      return;
    }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api(`/cast-calculator/${encodeURIComponent(deleting.id)}`, {
        method: 'DELETE',
        body: JSON.stringify({ reason: deleteReason.trim() }),
      });
      setDeleting(null);
      setDeleteReason('');
      setDetails(null);
      setNotice('Calculation deleted.');
      void loadListRef.current();
      void refreshLiveTotal();
      focusSearch();
    } catch (err: any) {
      setError(err?.message ?? 'Calculation could not be deleted.');
    } finally {
      setBusy(false);
    }
  }

  async function doRestore() {
    if (!restoring || busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api(`/cast-calculator/${encodeURIComponent(restoring.id)}/restore`, {
        method: 'POST',
        body: '{}',
      });
      setRestoring(null);
      setDetails(null);
      setNotice('Calculation restored.');
      void loadListRef.current();
      void refreshLiveTotal();
      focusSearch();
    } catch (err: any) {
      setError(err?.message ?? 'Calculation could not be restored.');
    } finally {
      setBusy(false);
    }
  }

  // Shortcut keys (plan section 6), truthful per tab: the shell host
  // renders exactly these keys as the guide line.
  const canSave = editingId ? canEdit : canAdd;
  useShortcutKeys({
    enabled: canView === true,
    tab,
    onNew: () => {
      resetForm();
      setTab('create');
      window.setTimeout(() => focusInput(targetWeightRef.current), 60);
    },
    onSave: tab === 'create' && canSave ? attemptSave : undefined,
    saveEnabled: !busy,
    onSearch: tab === 'existing'
      ? () => focusInput(document.querySelector<HTMLInputElement>('[data-hotkey="search"]'))
      : () => { if (lines[0]) focusLineField(lines[0].key, 'weight'); },
    onF4: tab === 'create' ? () => focusInput(targetWeightRef.current) : undefined,
    onClear: tab === 'existing'
      ? () => { setSearch(''); setPage(1); focusSearch(); }
      : clearCurrentLine,
    guideKeys: tab === 'create'
      ? [
        ...(canSave ? [{ kbd: 'F2', label: 'Save Calculation' }] : []),
        { kbd: 'F4', label: 'Target weight' },
        { kbd: 'F8', label: 'First line weight' },
        { kbd: 'Enter', label: 'Next field · on the last line field, adds a line' },
        { kbd: 'Esc', label: 'Clear line / Close pop-up' },
      ]
      : [
        { kbd: 'F2', label: 'New Calculation' },
        { kbd: 'F8', label: 'Search' },
        { kbd: 'Esc', label: 'Clear search / Close pop-up' },
      ],
  });

  function recordActions(record: CastCalculatorRecord, inDetails = false) {
    const deleted = !!record.deletedAt || showDeleted;
    return (
      <>
        {!inDetails && (
          <ActionButton action="details" onClick={() => void openDetails(record)}>
            Details
          </ActionButton>
        )}
        {!deleted && canEdit && (
          <ActionButton action="edit" onClick={() => void editRecord(record)}>
            Edit
          </ActionButton>
        )}
        {canPrint && <CastCalculatorPrintButton record={record} />}
        {!deleted && canDelete && (
          <ActionButton
            action="delete"
            onClick={() => { setDeleting(record); setDeleteReason(''); setError(''); }}
          >
            Delete
          </ActionButton>
        )}
        {deleted && canRestore && (
          <ActionButton action="restore" disabled={busy} onClick={() => setRestoring(record)}>
            Restore
          </ActionButton>
        )}
      </>
    );
  }

  if (canView === false) {
    return <p className="gv-error">Access not granted</p>;
  }
  if (canView === null) {
    return <ListLoading />;
  }

  const allBlank = lines.every((line) => isBlankLine(line));
  const exportColumns: ListColumn<CastCalculatorRecord>[] = [
    {
      header: 'Date',
      value: (r) => (r.createdAt ? formatDateTime(new Date(r.createdAt)) : ''),
      width: 18,
    },
    { header: 'Note', value: (r) => r.note ?? '', width: 28 },
    { header: 'Target weight (g)', value: (r) => r.targetWeight, kind: 'gold', total: true },
    { header: 'Target carat', value: (r) => r.targetCarat ?? '', kind: 'decimal' },
    { header: 'Target points', value: (r) => r.targetPoints ?? '', kind: 'decimal' },
    { header: 'Available weight (g)', value: (r) => r.availableWeight ?? '', kind: 'gold', total: true },
    { header: 'Pure gold available (g)', value: (r) => r.pureAvailable ?? '', kind: 'gold' },
    { header: 'Pure gold to add (g)', value: (r) => (isPossible(r) ? r.pureToAdd ?? '' : ''), kind: 'gold', total: true },
    { header: 'Impurity to add (g)', value: (r) => (isPossible(r) ? r.impurityToAdd ?? '' : ''), kind: 'gold', total: true },
    { header: 'Shortage (g)', value: (r) => (r.shortage && !/^-?0(\.0+)?$/.test(r.shortage) ? r.shortage : ''), kind: 'gold' },
    { header: 'Excess pure gold (g)', value: (r) => (r.excessPure && !/^-?0(\.0+)?$/.test(r.excessPure) ? r.excessPure : ''), kind: 'gold' },
    { header: 'Excess weight (g)', value: (r) => (r.excessWeight && !/^-?0(\.0+)?$/.test(r.excessWeight) ? r.excessWeight : ''), kind: 'gold' },
    { header: 'Minimum final weight (g)', value: (r) => r.minimumFinalWeight ?? '', kind: 'gold' },
    { header: 'Status', value: (r) => statusLabel(r), width: 16 },
    { header: 'Employee', value: (r) => r.employeeName ?? '', width: 20 },
    { header: 'Branch', value: (r) => r.branchName ?? '', width: 20 },
  ];
  const criteria = [
    search.trim() ? `Search: "${search.trim()}"` : '',
    showDeleted ? 'Deleted records' : '',
  ].filter(Boolean).join(' · ') || undefined;

  return (
    <div>
      {error && <p className="gv-error" role="alert">{error}</p>}
      {notice && <p data-gv-success style={{ color: 'var(--gv-accent)' }}>{notice}</p>}

      <RecordTabs
        createLabel={editingId ? 'Edit Calculation' : 'New Calculation'}
        existingLabel={`Existing Calculations (${liveTotal ?? total})`}
        active={tab}
        onChange={setTab}
      />

      {tab === 'create' && (
        <form noValidate onSubmit={(e) => e.preventDefault()} onKeyDown={onFormKeyDown}>
          {showErrors && validation.errors.length > 0 && (
            <div className="gv-error" role="alert">
              {validation.errors.map((message) => (
                <div key={message}>{message}</div>
              ))}
            </div>
          )}
          <div className="gv-gc-wrap">
            {/* ---------- left: target, available lines, note ---------- */}
            <div className="gv-gc-left">
              <div className="gv-gc-card">
                <h3 style={{ margin: '0 0 0.6rem', fontSize: '1rem' }}>Target</h3>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0 1rem', alignItems: 'start' }}>
                  <div className="gv-field" style={{ flex: '1 1 min(12rem, 100%)', minWidth: 'min(10rem, 100%)' }}>
                    <label htmlFor="cc-target-weight">Target weight (g)</label>
                    <NumericInput
                      id="cc-target-weight"
                      ref={targetWeightRef}
                      data-autofocus
                      data-cc-field="targetWeight"
                      kind="weight"
                      label="Target weight (g)"
                      required
                      minValue={0.001}
                      value={targetWeight}
                      onChange={(e) => setTargetWeight(e.target.value)}
                    />
                  </div>
                  <div className="gv-field" style={{ flex: '2 1 min(18rem, 100%)', minWidth: 'min(16rem, 100%)' }}>
                    <label htmlFor="cc-target-purity">Target purity</label>
                    <div style={{ display: 'flex', flexWrap: 'nowrap', gap: '0.5rem', alignItems: 'center' }}>
                      <NumericInput
                        id="cc-target-purity"
                        ref={targetPurityRef}
                        data-cc-field="targetPurity"
                        kind="purity96"
                        label="Target purity"
                        required
                        minValue={0}
                        maxValue={purityMax(targetMode)}
                        decimals={targetExactSource ? 6 : 3}
                        value={targetPurity}
                        onChange={(e) => { setTargetPurity(e.target.value); setTargetExactSource(null); }}
                        style={{ flex: '1 1 min(7rem, 100%)', minWidth: 'min(6rem, 100%)', width: 'auto' }}
                      />
                      <PurityModeControl mode={targetMode} onChange={switchTargetMode} label="Target purity mode" />
                    </div>
                    <EquivalentsText mode={targetMode} value={targetPurity} />
                  </div>
                </div>
              </div>

              <div className="gv-gc-card">
                <h3 style={{ margin: '0 0 0.6rem', fontSize: '1rem' }}>Available gold</h3>
                <div className="gv-table-wrap">
                  <table className="gv-table" style={{ tableLayout: 'fixed', width: '100%', minWidth: 0 }}>
                    <colgroup>
                      <col style={{ width: '6%' }} /><col style={{ width: '17%' }} />
                      <col style={{ width: '34%' }} /><col style={{ width: '15%' }} />
                      <col style={{ width: '12%' }} /><col style={{ width: '16%' }} />
                    </colgroup>
                    <thead>
                      <tr>
                        <th>Line</th>
                        <th>Weight (g)</th>
                        <th>Purity</th>
                        <th>Equivalents</th>
                        <th className="gv-num">Pure gold (g)</th>
                        <th>Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {lines.map((line, index) => {
                        const lineResult = lineResultByIndex.get(index);
                        const eq = purityEquivalents(line.purityMode, line.purity);
                        return (
                          <tr key={line.key}>
                            <td style={{ fontWeight: 700 }}>{index + 1}</td>
                            <td>
                              <NumericInput
                                ref={(el) => { lineRefs.current.set(`${line.key}-weight`, el); }}
                                data-cc-field={`line-${index}-weight`}
                                aria-label={`Line ${index + 1} weight (g)`}
                                kind="weight"
                                label={`Line ${index + 1} weight (g)`}
                                required={line.purity.trim() !== '' || (allBlank && index === 0)}
                                minValue={0.001}
                                value={line.weight}
                                onChange={(e) => updateLine(index, { weight: e.target.value })}
                                style={{ ...lineInputStyle, width: '100%', minWidth: 0 }}
                              />
                            </td>
                            <td>
                              <div style={{ display: 'flex', flexWrap: 'nowrap', gap: '0.4rem', alignItems: 'center' }}>
                                <NumericInput
                                  ref={(el) => { lineRefs.current.set(`${line.key}-purity`, el); }}
                                  data-cc-field={`line-${index}-purity`}
                                  aria-label={`Line ${index + 1} purity`}
                                  kind="purity96"
                                  label={`Line ${index + 1} purity`}
                                  required={line.weight.trim() !== ''}
                                  minValue={0}
                                  maxValue={purityMax(line.purityMode)}
                                  decimals={line.exactSource ? 6 : 3}
                                  value={line.purity}
                                  onChange={(e) => updateLine(index, { purity: e.target.value, exactSource: null })}
                                  style={{ ...lineInputStyle, width: 'clamp(4rem, 8vw, 5.5rem)', minWidth: 0, flexShrink: 1 }}
                                />
                                <PurityModeControl
                                  mode={line.purityMode}
                                  onChange={(mode) => switchLineMode(index, mode)}
                                  label={`Line ${index + 1} purity mode`}
                                />
                              </div>
                            </td>
                            <td style={{ fontVariantNumeric: 'tabular-nums', overflowWrap: 'anywhere' }}>
                              {eq ? (
                                <>
                                  <div>{eq.carat} carat</div>
                                  <div className="gv-muted">{eq.points} points · {eq.impurityPoints} impurity</div>
                                </>
                              ) : '—'}
                            </td>
                            <td className="gv-num" style={{ fontWeight: 700 }}>
                              {lineResult ? lineResult.pureGold : '—'}
                            </td>
                            <td><div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.3rem' }}>
                              <ActionButton action="copy" noSaveConfirm onClick={() => duplicateLine(index)}>
                                Duplicate
                              </ActionButton>{' '}
                              <ActionButton action="delete" noSaveConfirm onClick={() => deleteLine(index)}>
                                Delete line
                              </ActionButton>
                              </div></td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <div style={{ marginTop: '0.75rem' }}>
                  <ActionButton action="add" noSaveConfirm onClick={() => addLine()}>
                    Add Gold Type
                  </ActionButton>
                </div>
                <div className="gv-field" style={{ marginTop: '0.75rem', marginBottom: 0 }}>
                  <label htmlFor="cc-note">Note</label>
                  <input
                    id="cc-note"
                    ref={noteRef}
                    data-cc-field="note"
                    value={note}
                    maxLength={500}
                    onChange={(e) => setNote(e.target.value)}
                  />
                </div>
              </div>
            </div>

            {/* ---------- right: live result ---------- */}
            <div className="gv-gc-right">
              <div className="gv-gc-settle" aria-live="polite" style={{ padding: '0.75rem 1rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap', marginBottom: '0.45rem' }}>
                  <h3 style={{ margin: 0, fontSize: '1rem' }}>Result</h3>
                  <span style={{ flex: 1 }} />
                  {result ? (
                    <span className={`gv-badge ${result.status === 'possible' ? 'gv-badge-ok' : 'gv-badge-danger'}`}
                      style={{ fontSize: '0.95rem', padding: '0.25rem 0.8rem' }}>
                      {result.status === 'possible' ? 'Possible' : 'Not possible'}
                    </span>
                  ) : (
                    <span className="gv-badge" style={{ fontSize: '0.95rem', padding: '0.25rem 0.8rem' }}>
                      Incomplete
                    </span>
                  )}
                </div>

                {/* Read-only figure fields: the shell save-confirmation
                    pop-up collects these exact figures before saving. */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '0.2rem', fontSize: '0.92rem' }}>
                  <label htmlFor="cc-available-weight" style={{ flex: 1 }} >Available weight (g)</label>
                  <input id="cc-available-weight" readOnly tabIndex={-1} value={result ? result.availableWeight : '—'}
                     style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums', background: 'var(--gv-surface-2)', width: 'clamp(5.25rem, 38%, 7.5rem)', padding: '0.25rem 0.5rem', minHeight: '2rem', flexShrink: 0 }} />
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '0.2rem', fontSize: '0.92rem' }}>
                  <label htmlFor="cc-pure-available" style={{ flex: 1 }} >Pure gold available (g)</label>
                  <input id="cc-pure-available" readOnly tabIndex={-1} value={result ? result.pureAvailable : '—'}
                     style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums', background: 'var(--gv-surface-2)', width: 'clamp(5.25rem, 38%, 7.5rem)', padding: '0.25rem 0.5rem', minHeight: '2rem', flexShrink: 0 }} />
                </div>
                <FigureRows rows={[['Remaining weight (g)', result ? result.remainingWeight : '—']]} />

                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', margin: '0.45rem 0 0.2rem' }}>
                  <label htmlFor="cc-pure-to-add" style={{ flex: 1, fontWeight: 700 }}>Pure gold to add (g)</label>
                  <input
                    id="cc-pure-to-add"
                    readOnly
                    tabIndex={-1}
                    value={result && !result.pureToAddNegative ? result.pureToAdd : '—'}
                    style={{
                      textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontWeight: 800,
                      fontSize: 'clamp(1.2rem, 1rem + 0.8vw, 1.55rem)', padding: '0.2rem 0.5rem', minHeight: '2.4rem',
                      background: 'var(--gv-accent-soft)', borderColor: 'var(--gv-accent)',
                      color: 'var(--gv-accent-strong)', width: 'clamp(6rem, 42%, 8.5rem)', flexShrink: 0,
                    }}
                  />
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '0.2rem' }}>
                  <label htmlFor="cc-impurity-to-add" style={{ flex: 1, fontWeight: 700 }}>Impurity to add (g)</label>
                  <input
                    id="cc-impurity-to-add"
                    readOnly
                    tabIndex={-1}
                    value={result && !result.impurityToAddNegative ? result.impurityToAdd : '—'}
                    style={{
                      textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontWeight: 800,
                      fontSize: 'clamp(1.2rem, 1rem + 0.8vw, 1.55rem)', padding: '0.2rem 0.5rem', minHeight: '2.4rem',
                      background: 'var(--gv-accent-soft)', borderColor: 'var(--gv-accent)',
                      color: 'var(--gv-accent-strong)', width: 'clamp(6rem, 42%, 8.5rem)', flexShrink: 0,
                    }}
                  />
                </div>

                {result && result.status === 'possible' && (
                  <>
                    {(result.pureToAddZero || result.impurityToAddZero) && (
                      <p style={{ margin: '0.4rem 0', fontWeight: 700, color: 'var(--gv-ok)' }}>
                        {result.pureToAddZero && result.impurityToAddZero
                          ? 'No addition needed.'
                          : result.pureToAddZero
                            ? 'Pure gold to add: 0.000 g — add impurity only.'
                            : 'Impurity to add: 0.000 g — add pure gold only.'}
                      </p>
                    )}
                    <h4 style={{ margin: '0.7rem 0 0.4rem', fontSize: '0.9rem' }}>Final check</h4>
                    <FigureRows rows={[
                      ['Final weight (g)', result.finalWeight],
                      ['Final pure gold (g)', result.finalPure],
                      ['Final purity', `${result.finalCarat} carat = ${result.finalPoints} points`],
                    ]} />
                    {result.roundingDifference && (
                      <p style={{ margin: '0.4rem 0 0', color: 'var(--gv-warn)', fontWeight: 600 }}>
                        Rounding difference: {result.roundingDifference} g
                      </p>
                    )}
                  </>
                )}

                {result && result.status === 'not_possible' && (
                  <div style={{ marginTop: '0.6rem' }}>
                    <p style={{ margin: '0 0 0.5rem', color: 'var(--gv-danger)', fontWeight: 600 }}>
                      {result.reason === 'too_impure' && (
                        <>Pure gold required {result.pureToAdd} g exceeds remaining weight {result.remainingWeight} g.</>
                      )}
                      {result.reason === 'too_pure' && (
                        <>Pure gold available exceeds the target pure gold by {result.excessPure} g.</>
                      )}
                      {result.reason === 'exceeds_target' && (
                        <>Available weight exceeds target weight by {result.excessWeight} g.</>
                      )}
                    </p>
                    <FigureRows rows={[
                      ...(result.shortage ? [['Shortage (g)', result.shortage] as [string, string]] : []),
                      ...(result.excessPure ? [['Excess pure gold (g)', result.excessPure] as [string, string]] : []),
                      ...(result.excessWeight ? [['Excess weight (g)', result.excessWeight] as [string, string]] : []),
                      ...(result.reachableCarat ? [[
                        result.reason === 'exceeds_target'
                          ? 'Available mixture purity'
                          : result.reason === 'too_pure'
                            ? 'Purity if all remaining weight is impurity'
                            : 'Highest purity at target weight',
                        `${result.reachableCarat} carat = ${result.reachablePoints} points`,
                      ] as [string, string]] : []),
                      ...(result.minimumFinalWeight ? [[
                        'Minimum final weight (g)', result.minimumFinalWeight,
                      ] as [string, string]] : []),
                      ...(result.minimumAddition && result.minimumAdditionKind ? [[
                        result.minimumAdditionKind === 'pure' ? 'Add pure gold (g)' : 'Add impurity (g)',
                        result.minimumAddition,
                      ] as [string, string]] : []),
                    ]} />
                    {result.unreachableNote && (
                      <p style={{ margin: '0.5rem 0 0', color: 'var(--gv-danger)', fontWeight: 600 }}>
                        {result.unreachableNote}
                      </p>
                    )}
                  </div>
                )}

                <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginTop: '0.9rem' }}>
                  <button
                    ref={calculateBtnRef}
                    type="button"
                    className="gv-btn-secondary"
                    onClick={onCalculate}
                    style={{ flex: '1 1 min(9rem, 100%)' }}
                  >
                    Calculate
                  </button>
                  {canSave && (
                    <button
                      ref={saveBtnRef}
                      type="button"
                      className="gv-btn"
                      disabled={busy}
                      onClick={attemptSave}
                      style={{ flex: '1 1 min(11rem, 100%)', width: 'auto' }}
                    >
                      {busy ? <><VaultWheel size="sm" /> Saving…</> : 'Save Calculation'}
                    </button>
                  )}
                  {editingId && (
                    <button type="button" className="gv-btn-secondary" onClick={cancelEdit}>
                      Cancel edit
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        </form>
      )}

      {tab === 'existing' && (
        <>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
            <h4 className="gv-visually-hidden">
              {showDeleted ? 'Deleted calculations' : 'Existing calculations'}
            </h4>
            <span style={{ flex: 1 }} />
            {listLoading && items !== null && <VaultWheel size="sm" label="Loading calculations" />}
            <ShowDeletedToggle
              showDeleted={showDeleted}
              noun="calculations"
              onToggle={() => {
                setShowDeleted((value) => !value);
                setPage(1);
                setDetails(null);
                setDeleting(null);
                setDeleteReason('');
              }}
            />
          </div>

          <SummaryStrip
            loading={totals === null}
            items={[
              { label: showDeleted ? 'Deleted calculations' : 'Calculations', value: totals?.count ?? 0 },
              { label: 'Possible', value: totals?.possible ?? 0, tone: 'markReady' },
              { label: 'Not possible', value: totals?.notPossible ?? 0, tone: 'delete' },
              { label: 'Target weight (g)', value: formatWeightString(totals?.targetWeight) },
              { label: 'Pure gold to add (g)', value: formatWeightString(totals?.pureToAdd) },
              { label: 'Impurity to add (g)', value: formatWeightString(totals?.impurityToAdd) },
            ]}
          />

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', alignItems: 'center' }}>
            <div style={{ flex: '1 1 20rem', minWidth: 0 }}>
              <RecordPagerBar pager={pager} noun="calculations" />
            </div>
            <CastCalculatorListExportButtons
              title={showDeleted ? 'Deleted calculations' : 'Existing calculations'}
              criteria={criteria}
              columns={exportColumns}
              fetchRows={fetchFilteredRows}
              canExport={canExport}
              canPrint={canPrint}
              onError={setError}
            />
          </div>

          {items === null && <ListLoading />}
          {items !== null && items.length === 0 && (
            <ListEmpty>
              {showDeleted ? 'No deleted calculations.' : 'No calculations found.'}
            </ListEmpty>
          )}
          {items !== null && items.length > 0 && (
            <div className="gv-table-wrap">
              <table className="gv-table" style={{ width: '100%' }}>
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Note</th>
                    <th className="gv-num">Target weight (g)</th>
                    <th>Target purity</th>
                    <th className="gv-num">Available (g)</th>
                    <th className="gv-num">Pure gold to add (g)</th>
                    <th className="gv-num">Impurity to add (g)</th>
                    <th>Status</th>
                    <th>Employee</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((record) => (
                    <tr key={record.id}>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        {record.createdAt ? formatDateTime(new Date(record.createdAt)) : '—'}
                        {showDeleted && <div><DeletedBadge /></div>}
                      </td>
                      <td>{record.note || '—'}</td>
                      <td className="gv-num">{formatWeightString(record.targetWeight)}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        {formatPurityString(record.targetCarat)} carat
                        <div className="gv-muted">{formatPurityString(record.targetPoints)} points</div>
                      </td>
                      <td className="gv-num">{formatWeightString(record.availableWeight)}</td>
                      <td className="gv-num">
                        {isNegativeString(record.pureToAdd) ? '—' : formatWeightString(record.pureToAdd)}
                      </td>
                      <td className="gv-num">
                        {isNegativeString(record.impurityToAdd) ? '—' : formatWeightString(record.impurityToAdd)}
                      </td>
                      <td>
                        <span className={`gv-badge ${isPossible(record) ? 'gv-badge-ok' : 'gv-badge-danger'}`}>
                          {statusLabel(record)}
                        </span>
                      </td>
                      <td>{record.employeeName || '—'}</td>
                      <td>{recordActions(record)}</td>
                    </tr>
                  ))}
                </tbody>
                {totals && (
                  <tfoot>
                    <tr>
                      <td colSpan={2}><strong>Totals ({totals.count} calculations)</strong></td>
                      <td className="gv-num"><strong>{formatWeightString(totals.targetWeight)}</strong></td>
                      <td />
                      <td />
                      <td className="gv-num"><strong>{formatWeightString(totals.pureToAdd)}</strong></td>
                      <td className="gv-num"><strong>{formatWeightString(totals.impurityToAdd)}</strong></td>
                      <td colSpan={3}>
                        <strong>{totals.possible} possible · {totals.notPossible} not possible</strong>
                      </td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          )}
        </>
      )}

      {details && (
        <DetailsDialog
          title={details.note ? `Calculation — ${details.note}` : 'Calculation'}
          badge={details.deletedAt
            ? <DeletedBadge />
            : (
              <span className={`gv-badge ${isPossible(details) ? 'gv-badge-ok' : 'gv-badge-danger'}`}>
                {statusLabel(details)}
              </span>
            )}
          onClose={() => setDetails(null)}
          actions={recordActions(details, true)}
          wide
        >
          <FigureRows rows={[
            ['Date', details.createdAt ? formatDateTime(new Date(details.createdAt)) : '—'],
            ['Branch', details.branchName || '—'],
            ['Employee', details.employeeName || '—'],
            ...(details.note ? [['Note', details.note] as [string, string]] : []),
            ['Target weight (g)', formatWeightString(details.targetWeight)],
            ['Target purity', `${formatPurityString(details.targetCarat)} carat = ${formatPurityString(details.targetPoints)} points = ${formatPurityString(details.targetImpurityPoints)} impurity points`],
            ['Available weight (g)', formatWeightString(details.availableWeight)],
            ['Pure gold available (g)', formatWeightString(details.pureAvailable)],
            ['Remaining weight (g)', formatWeightString(details.remainingWeight)],
            ...(isPossible(details) ? [
              ['Pure gold to add (g)', formatWeightString(details.pureToAdd)] as [string, string],
              ['Impurity to add (g)', formatWeightString(details.impurityToAdd)] as [string, string],
              ['Final weight (g)', formatWeightString(details.finalWeight)] as [string, string],
              ['Final pure gold (g)', formatWeightString(details.finalPure)] as [string, string],
              ['Final purity', `${formatPurityString(details.finalCarat)} carat = ${formatPurityString(details.finalPoints)} points`] as [string, string],
            ] : guidanceRows(details)),
            ...(details.deletedAt && details.deleteReason
              ? [['Delete reason', details.deleteReason] as [string, string]]
              : []),
          ]} />
          {details.lines && details.lines.length > 0 && (
            <>
              <h4 style={{ margin: '1rem 0 0.4rem', fontSize: '0.95rem' }}>Available gold</h4>
              <div className="gv-table-wrap">
                <table className="gv-table">
                  <thead>
                    <tr>
                      <th className="gv-num">Line</th>
                      <th className="gv-num">Weight (g)</th>
                      <th className="gv-num">Carat</th>
                      <th className="gv-num">Points</th>
                      <th className="gv-num">Impurity points</th>
                      <th className="gv-num">Pure gold (g)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {details.lines.map((line) => (
                      <tr key={line.lineNo}>
                        <td className="gv-num">{line.lineNo}</td>
                        <td className="gv-num">{formatWeightString(line.weight)}</td>
                        <td className="gv-num">{formatPurityString(line.carat)}</td>
                        <td className="gv-num">{formatPurityString(line.points)}</td>
                        <td className="gv-num">{formatPurityString(line.impurityPoints)}</td>
                        <td className="gv-num">{formatWeightString(line.pureGold)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </DetailsDialog>
      )}

      {deleting && (
        <InlineDeleteConfirm
          title="Delete this calculation?"
          impact={`Deleting the ${formatWeightString(deleting.targetWeight)} g at ${formatPurityString(deleting.targetCarat)} carat calculation removes it from Existing Calculations. It can be restored from Show deleted.`}
          reason={deleteReason}
          onReasonChange={setDeleteReason}
          onConfirm={() => void doDelete()}
          onCancel={() => { setDeleting(null); setDeleteReason(''); }}
          busy={busy}
          reasonLabel="Reason for deleting this calculation"
        />
      )}

      {restoring && (
        <ConfirmAction
          title="Restore this calculation?"
          impact={`The ${formatWeightString(restoring.targetWeight)} g at ${formatPurityString(restoring.targetCarat)} carat calculation returns to Existing Calculations.`}
          confirmLabel="Restore"
          busyLabel="Restoring…"
          busy={busy}
          onConfirm={() => void doRestore()}
          onCancel={() => setRestoring(null)}
        />
      )}
    </div>
  );
}
