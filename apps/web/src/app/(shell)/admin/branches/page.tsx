'use client';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';
import { RecordTabs, type RecordTabKey } from '@/components/record-tabs';
import {
  ACTION_COLORS, ActionButton, ActionStack, ConfirmAction, ConfirmDialog, DeletedBadge, DetailsRow,
  IconEye, IconPencil, IconRestore, IconTrash, InlineDeleteConfirm, ListEmpty, ListLoading,
  ShowDeletedToggle, StatusSwitch, ToneBadge, useEscapeClose,
} from '@/components/record-actions';
import { useSuggestedCode } from '@/components/suggested-code';

// SaaS Admin portal — Branches (owner plan, 11 Dec 2026): the single
// home for adding/editing/deleting/suspending a branch against a
// company and for assigning subscription packages. Companies → Details
// keeps only a read-only branch summary linking here; Create New
// Company keeps first-branch creation + its package as the one
// exception. Access is enforced server-side (platform-only endpoints)
// and by the shell route guard (/admin/* is SaaS Admin only).

interface BranchSubscription {
  id: string;
  planId: string | null;
  planName: string | null;
  price: number | null;
  durationMonths: number | null;
  status: string;
  periodStart: string | null;
  periodEnd: string | null;
  trialEndsOn: string | null;
  graceEndsOn: string | null;
}

interface AdminBranch {
  id: string;
  name: string;
  code: string;
  isActive: boolean;
  isOpened: boolean;
  createdAt: string;
  deletedAt: string | null;
  deleteReason: string | null;
  companyId: string;
  companyName: string;
  companyDefaultPlanId: string | null;
  isFirstBranch: boolean;
  counterCount: number;
  staffCount: number;
  goldRate: number | null;
  goldRateSetAt: string | null;
  subscription: BranchSubscription | null;
}

interface CompanyOption { id: string; name: string }
interface PlanOption { id: string; name: string; duration_months: number; price: string; is_active: boolean }

interface PlanPreview {
  branchName: string; planName: string; currentPlanName: string | null;
  price: number; credit: number; total: number;
  periodStart: string; periodEnd: string; trialEndsOn: string | null;
}

type BranchActionKind = 'assign' | 'renew' | 'extend' | 'suspend' | 'reactivate' | 'cancel' | 'delete' | 'restore' | 'assignAll';

function fmtDate(v: string | null | undefined): string {
  if (!v) return '—';
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleDateString();
}

function fmtMoney(v: string | number | null | undefined): string {
  const n = Number(v ?? 0);
  return `Rs ${n.toLocaleString('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function statusTone(status: string): 'ok' | 'muted' | 'danger' {
  if (status === 'active' || status === 'trialing') return 'ok';
  if (status === 'cancelled' || status === 'suspended' || status === 'expired') return 'danger';
  return 'muted';
}

/** Searchable company picker: type to filter, click (or Enter) to pick. */
function CompanyPicker({ label, value, options, onChange, allLabel }: {
  label: string;
  value: string;
  options: CompanyOption[];
  onChange: (id: string) => void;
  allLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState<string | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const selectedLabel = value === '' ? (allLabel ?? '') : (options.find((o) => o.id === value)?.name ?? '');
  const shown = query ?? selectedLabel;
  const matches = options.filter((o) => o.name.toLowerCase().includes((query ?? '').trim().toLowerCase()));

  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) { setOpen(false); setQuery(null); }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);

  function pick(id: string) {
    onChange(id);
    setOpen(false);
    setQuery(null);
  }

  return (
    <div className="gv-field" ref={boxRef} style={{ position: 'relative', marginBottom: 0, minWidth: 'min(18rem, 100%)' }}>
      <label>{label}</label>
      <input
        role="combobox"
        aria-expanded={open}
        aria-label={label}
        value={shown}
        placeholder={allLabel ?? 'Select a company'}
        onFocus={(e) => { setOpen(true); e.currentTarget.select(); }}
        onChange={(e) => { setQuery(e.target.value); setOpen(true); }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') { setOpen(false); setQuery(null); }
          if (e.key === 'Enter' && query !== null) {
            e.preventDefault();
            if (allLabel && query.trim() === '') pick('');
            else if (matches.length > 0) pick(matches[0].id);
          }
        }}
      />
      {open && (
        <div
          role="listbox"
          aria-label={label}
          style={{
            position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 50,
            background: 'var(--gv-surface)', border: '1px solid var(--gv-line)',
            borderRadius: 'var(--gv-radius)', maxHeight: '14rem', overflowY: 'auto',
            boxShadow: '0 0.75rem 1.5rem rgba(0, 0, 0, 0.18)',
          }}
        >
          {allLabel && (
            <button type="button" role="option" aria-selected={value === ''} onClick={() => pick('')}
              style={{ display: 'block', width: '100%', textAlign: 'left', background: 'none', border: 'none', padding: '0.5rem 0.7rem', cursor: 'pointer', color: 'inherit' }}>
              {allLabel}
            </button>
          )}
          {matches.map((o) => (
            <button key={o.id} type="button" role="option" aria-selected={value === o.id} onClick={() => pick(o.id)}
              style={{ display: 'block', width: '100%', textAlign: 'left', background: 'none', border: 'none', padding: '0.5rem 0.7rem', cursor: 'pointer', color: 'inherit' }}>
              {o.name}
            </button>
          ))}
          {matches.length === 0 && <p className="gv-muted" style={{ margin: 0, padding: '0.5rem 0.7rem' }}>No companies match.</p>}
        </div>
      )}
    </div>
  );
}

export default function AdminBranchesPage() {
  const [tab, setTab] = useState<RecordTabKey>('existing');
  const [branches, setBranches] = useState<AdminBranch[] | null>(null);
  const [deletedBranches, setDeletedBranches] = useState<AdminBranch[] | null>(null);
  const [companies, setCompanies] = useState<CompanyOption[]>([]);
  const [plans, setPlans] = useState<PlanOption[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  // Company filter ('' = all companies), remembered in ?company=<id>.
  const [filterCompanyId, setFilterCompanyId] = useState('');
  const [showDeleted, setShowDeleted] = useState(false);
  const [detailsId, setDetailsId] = useState<string | null>(null);

  // Create form.
  const [createCompanyId, setCreateCompanyId] = useState('');
  const [createName, setCreateName] = useState('');
  const [createPlanId, setCreatePlanId] = useState('');
  const createTakenCodes = useMemo(
    () => (branches ?? []).filter((b) => b.companyId === createCompanyId).map((b) => b.code),
    [branches, createCompanyId],
  );
  const createCode = useSuggestedCode(createName, createTakenCodes, 'word');

  // Edit form (first tab relabelled).
  const [editing, setEditing] = useState<AdminBranch | null>(null);
  const [editName, setEditName] = useState('');
  const [editCode, setEditCode] = useState('');
  const [editActive, setEditActive] = useState(true);

  // Rule 14 action pop-ups.
  const [action, setAction] = useState<{ kind: BranchActionKind; branch: AdminBranch | null } | null>(null);
  const [actionPlanId, setActionPlanId] = useState('');
  const [preview, setPreview] = useState<PlanPreview | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [reason, setReason] = useState('');
  const [extendMonths, setExtendMonths] = useState('1');

  const load = useCallback(async () => {
    try {
      const [bs, cs, ps] = await Promise.all([
        api<AdminBranch[]>('/admin/branches'),
        api<CompanyOption[]>('/admin/companies'),
        api<PlanOption[]>('/admin/plans').catch(() => [] as PlanOption[]),
      ]);
      setBranches(bs);
      setCompanies(cs.map((c) => ({ id: c.id, name: c.name })));
      setPlans(ps.filter((p) => p.is_active));
    } catch (err: any) {
      setError(err.message);
    }
  }, []);

  const loadDeleted = useCallback(async () => {
    try {
      setDeletedBranches(await api<AdminBranch[]>('/admin/branches?deleted=1'));
    } catch (err: any) {
      setError(err.message);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (showDeleted) void loadDeleted(); }, [showDeleted, loadDeleted]);

  // Deep link: ?company=<id> preselects the filter (and the create form).
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('company');
    if (id) {
      setFilterCompanyId(id);
      setCreateCompanyId(id);
    }
  }, []);

  function changeFilter(id: string) {
    setFilterCompanyId(id);
    setDetailsId(null);
    const url = new URL(window.location.href);
    if (id) url.searchParams.set('company', id);
    else url.searchParams.delete('company');
    window.history.replaceState(null, '', url.toString());
    if (id) setCreateCompanyId(id);
  }

  // The package a new branch starts on: the first branch's current
  // package, falling back to the company default plan (owner 11 Dec).
  const defaultPlanIdFor = useCallback((companyId: string): string => {
    if (!companyId || !branches) return '';
    const rows = branches.filter((b) => b.companyId === companyId);
    const first = rows.find((b) => b.isFirstBranch);
    return first?.subscription?.planId ?? rows[0]?.companyDefaultPlanId ?? '';
  }, [branches]);

  // Changing the create company re-preselects its first branch's package.
  useEffect(() => {
    setCreatePlanId(defaultPlanIdFor(createCompanyId));
  }, [createCompanyId, defaultPlanIdFor]);

  const shownBranches = useMemo(() => {
    const rows = showDeleted ? deletedBranches : branches;
    if (!rows) return null;
    return filterCompanyId ? rows.filter((b) => b.companyId === filterCompanyId) : rows;
  }, [showDeleted, deletedBranches, branches, filterCompanyId]);

  const pager = useRecordPager(shownBranches ?? [], (b) => [
    b.name, b.code, b.companyName, b.subscription?.planName ?? 'No plan',
    b.subscription?.status ?? 'none', b.isActive ? 'Active' : 'Inactive',
    b.isOpened ? 'Opened' : 'Not opened', b.deleteReason ?? '',
  ].join(' '));

  const filterCompany = companies.find((c) => c.id === filterCompanyId) ?? null;
  const filterDefaultPlan = plans.find((p) => p.id === defaultPlanIdFor(filterCompanyId)) ?? null;
  const filterBranchCount = (branches ?? []).filter((b) => b.companyId === filterCompanyId).length;

  async function loadPreview(branch: AdminBranch, planId: string, kind: 'assign' | 'renew') {
    if (!planId) { setPreview(null); return; }
    setPreviewBusy(true);
    try {
      setPreview(await api<PlanPreview>(`/admin/branches/${branch.id}/plan-preview?planId=${encodeURIComponent(planId)}&mode=${kind}`));
    } catch (err: any) {
      setError(err.message);
      setPreview(null);
    } finally {
      setPreviewBusy(false);
    }
  }

  function openAction(kind: BranchActionKind, branch: AdminBranch | null) {
    setError('');
    setReason('');
    setExtendMonths('1');
    setPreview(null);
    const initialPlan = kind === 'renew'
      ? (branch?.subscription?.planId ?? plans[0]?.id ?? '')
      : kind === 'assignAll'
        ? (defaultPlanIdFor(filterCompanyId) || plans[0]?.id || '')
        : (plans.find((pl) => pl.id !== branch?.subscription?.planId)?.id ?? plans[0]?.id ?? '');
    setActionPlanId(initialPlan);
    setAction({ kind, branch });
    if ((kind === 'assign' || kind === 'renew') && branch && initialPlan) {
      void loadPreview(branch, initialPlan, kind);
    }
  }

  async function refresh() {
    await load();
    if (showDeleted) await loadDeleted();
  }

  async function doAction() {
    if (!action) return;
    const { kind, branch } = action;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (kind === 'assign' && branch) {
        const res = await api<any>(`/admin/branches/${branch.id}/assign-plan`, { method: 'POST', body: JSON.stringify({ planId: actionPlanId }) });
        setNotice(`${branch.name} assigned ${preview?.planName ?? 'the plan'} — invoice ${res.invoice?.invoiceNo ?? res.invoice?.invoice_no ?? ''} ${fmtMoney(res.total)}${res.credit > 0 ? ` (price ${fmtMoney(res.price)} less pro-rata credit ${fmtMoney(res.credit)})` : ''}, period ${fmtDate(res.periodStart)} → ${fmtDate(res.periodEnd)}.`);
      } else if (kind === 'renew' && branch) {
        const res = await api<any>(`/admin/branches/${branch.id}/renew`, { method: 'POST', body: JSON.stringify(actionPlanId ? { planId: actionPlanId } : {}) });
        setNotice(`${branch.name} renewed — invoice ${res.invoice?.invoiceNo ?? res.invoice?.invoice_no ?? ''} ${fmtMoney(res.total)}, period ${fmtDate(res.periodStart)} → ${fmtDate(res.periodEnd)}.`);
      } else if (kind === 'assignAll' && filterCompany) {
        const res = await api<any>(`/admin/companies/${filterCompany.id}/assign-plan-all`, { method: 'POST', body: JSON.stringify({ planId: actionPlanId }) });
        setNotice(`Plan assigned to ${res.branches?.length ?? 0} branch(es) of ${filterCompany.name} — per-branch invoices totalling ${fmtMoney(res.totalDue)}${res.totalCredit > 0 ? ` (price ${fmtMoney(res.totalPrice)} less pro-rata credit ${fmtMoney(res.totalCredit)})` : ''}. New branches start on it too.`);
      } else if (kind === 'extend' && branch?.subscription) {
        await api(`/admin/branch-subscriptions/${branch.subscription.id}/extend`, { method: 'POST', body: JSON.stringify({ months: Number(extendMonths), reason: reason.trim() }) });
        setNotice(`${branch.name} subscription extended by ${extendMonths} month(s).`);
      } else if (kind === 'suspend' && branch?.subscription) {
        await api(`/admin/branch-subscriptions/${branch.subscription.id}/suspend`, { method: 'POST', body: JSON.stringify({ reason: reason.trim() }) });
        setNotice(`${branch.name} subscription suspended — that branch is blocked, other branches unaffected.`);
      } else if (kind === 'reactivate' && branch?.subscription) {
        await api(`/admin/branch-subscriptions/${branch.subscription.id}/reactivate`, { method: 'POST', body: '{}' });
        setNotice(`${branch.name} subscription reactivated.`);
      } else if (kind === 'cancel' && branch?.subscription) {
        await api(`/admin/branch-subscriptions/${branch.subscription.id}/cancel`, { method: 'POST', body: JSON.stringify({ reason: reason.trim() }) });
        setNotice(`${branch.name} subscription cancelled.`);
      } else if (kind === 'delete' && branch) {
        await api(`/admin/branches/${branch.id}`, { method: 'DELETE', body: JSON.stringify({ reason: reason.trim() }) });
        setNotice(`Branch ${branch.name} (${branch.code}) deleted — its subscription is suspended. It can be restored from Show deleted.`);
        if (detailsId === branch.id) setDetailsId(null);
      } else if (kind === 'restore' && branch) {
        await api(`/admin/branches/${branch.id}/restore`, { method: 'POST', body: '{}' });
        setNotice(`Branch ${branch.name} (${branch.code}) restored — its subscription stays suspended until reactivated.`);
      }
      setAction(null);
      await refresh();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function createBranch(e: React.FormEvent) {
    e.preventDefault();
    if (!createCompanyId) { setError('Select a company.'); return; }
    if (!createName.trim()) { setError('Branch name is required.'); return; }
    if (!createCode.code.trim()) { setError('Branch code is required.'); return; }
    if (createCode.codeTaken) { setError(`A branch with code "${createCode.code.trim()}" already exists in this company`); return; }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await api<any>(`/admin/companies/${createCompanyId}/branches`, {
        method: 'POST',
        body: JSON.stringify({
          name: createName.trim(),
          code: createCode.code.trim(),
          planId: createPlanId || undefined,
        }),
      });
      setNotice(
        res.subscription
          ? `Branch ${res.name} (${res.code}) added on ${res.subscription.planName ?? 'the selected plan'}` +
            `${res.subscription.invoiceNo ? ` — invoice ${res.subscription.invoiceNo} for ${fmtMoney(res.subscription.total)}` : ''}` +
            `, period ends ${fmtDate(res.subscription.periodEnd)}.`
          : `Branch ${res.name} (${res.code}) added without a plan.`,
      );
      setCreateName('');
      createCode.resetCode();
      await load();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  function openEdit(branch: AdminBranch) {
    setEditing(branch);
    setEditName(branch.name);
    setEditCode(branch.code);
    setEditActive(branch.isActive);
    setError('');
    setTab('create');
  }

  async function saveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editing) return;
    if (!editName.trim()) { setError('Branch name is required.'); return; }
    if (!editCode.trim()) { setError('Branch code is required.'); return; }
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await api(`/admin/branches/${editing.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ name: editName.trim(), code: editCode.trim(), isActive: editActive }),
      });
      setNotice(`Branch ${editName.trim()} (${editCode.trim()}) saved.`);
      setEditing(null);
      setTab('existing');
      await refresh();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  useEscapeClose(detailsId !== null && action === null, () => setDetailsId(null));

  const createPlan = plans.find((p) => p.id === createPlanId) ?? null;
  const createDefaultPlanId = defaultPlanIdFor(createCompanyId);
  const editCodeTaken = editing !== null && (branches ?? []).some(
    (b) => b.companyId === editing.companyId && b.id !== editing.id
      && b.code.trim().toUpperCase() === editCode.trim().toUpperCase(),
  );

  return (
    <div>
      <h1 style={{ marginTop: 0 }}>Branches</h1>

      {error && <p className="gv-error">{error}</p>}
      {notice && <p style={{ color: 'var(--gv-accent)', margin: '0.5rem 0' }}>{notice}</p>}

      <RecordTabs
        createLabel={editing ? 'Edit Branch' : 'Create New Branch'}
        existingLabel={`Existing Branches${shownBranches ? ` (${shownBranches.length})` : ''}`}
        active={tab}
        onChange={(t) => { setTab(t); if (t === 'existing') setEditing(null); }}
      />

      {tab === 'create' && !editing && (
        <div className="gv-card" style={{ padding: '1rem', marginBottom: '1.25rem' }}>
          <form onSubmit={createBranch}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(16rem, 100%), 1fr))', gap: '0.85rem 1rem' }}>
              <CompanyPicker label="Company" value={createCompanyId} options={companies} onChange={setCreateCompanyId} />
              <div className="gv-field" style={{ marginBottom: 0 }}>
                <label>Branch name</label>
                <input required value={createName} onChange={(e) => setCreateName(e.target.value)} placeholder="e.g. Saddar Branch" />
              </div>
              <div className="gv-field" style={{ marginBottom: 0 }}>
                <label>Branch code</label>
                <input required value={createCode.code} onChange={(e) => createCode.setCode(e.target.value)} placeholder="e.g. SADDAR" />
                {createCode.codeTaken && (
                  <span className="gv-error">A branch with code &quot;{createCode.code.trim()}&quot; already exists in this company</span>
                )}
              </div>
              <div className="gv-field" style={{ marginBottom: 0 }}>
                <label>Plan</label>
                <select value={createPlanId} onChange={(e) => setCreatePlanId(e.target.value)} aria-label="Plan">
                  {!createDefaultPlanId && <option value="">No plan</option>}
                  {plans.map((p) => (
                    <option key={p.id} value={p.id}>{p.name} — {p.duration_months} month(s), Rs {Number(p.price).toLocaleString()} per branch</option>
                  ))}
                </select>
              </div>
            </div>
            {createCompanyId && (
              <p style={{ margin: '0.85rem 0 0' }}>
                {createPlan
                  ? <>Invoice {fmtMoney(Number(createPlan.price))} for {createPlan.duration_months} month(s) at the per-branch price, raised on creation.</>
                  : <>No plan — the branch is created without a subscription.</>}
              </p>
            )}
            <button className="gv-btn" type="submit" disabled={busy || !createCompanyId || createCode.codeTaken} style={{ width: 'auto', marginTop: '0.85rem' }}>
              {busy ? 'Creating…' : 'Create branch'}
            </button>
          </form>
        </div>
      )}

      {tab === 'create' && editing && (
        <div className="gv-card" style={{ padding: '1rem', marginBottom: '1.25rem' }}>
          <form onSubmit={saveEdit}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(16rem, 100%), 1fr))', gap: '0.85rem 1rem' }}>
              <div className="gv-field" style={{ marginBottom: 0 }}>
                <label>Company</label>
                <input value={editing.companyName} readOnly aria-label="Company" />
              </div>
              <div className="gv-field" style={{ marginBottom: 0 }}>
                <label>Branch name</label>
                <input required value={editName} onChange={(e) => setEditName(e.target.value)} />
              </div>
              <div className="gv-field" style={{ marginBottom: 0 }}>
                <label>Branch code</label>
                <input required value={editCode} onChange={(e) => setEditCode(e.target.value)} />
                {editCodeTaken && (
                  <span className="gv-error">A branch with code &quot;{editCode.trim()}&quot; already exists in this company</span>
                )}
              </div>
              <div className="gv-field" style={{ marginBottom: 0 }}>
                <label>Status</label>
                <span style={{ display: 'flex', gap: '1rem', alignItems: 'center', flexWrap: 'wrap' }}>
                  <StatusSwitch checked={editActive} ariaLabel={`${editing.name} active`} onToggle={() => setEditActive((v) => !v)} />
                  <span className="gv-muted">{editing.isOpened ? 'Opened' : 'Not opened'}</span>
                </span>
              </div>
            </div>
            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginTop: '0.85rem' }}>
              <button className="gv-btn" type="submit" disabled={busy || editCodeTaken} style={{ width: 'auto' }}>
                {busy ? 'Saving…' : 'Save branch'}
              </button>
              <button type="button" className="gv-btn-secondary" onClick={() => { setEditing(null); setTab('existing'); }}>Cancel</button>
            </div>
          </form>
        </div>
      )}

      {tab === 'existing' && (
        <>
          <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'flex-end', flexWrap: 'wrap', marginBottom: '1rem' }}>
            <CompanyPicker label="Company" value={filterCompanyId} options={companies} onChange={changeFilter} allLabel="All companies" />
            {filterCompany && (
              <span style={{ paddingBottom: '0.45rem' }}>
                New branches start on: {filterDefaultPlan ? `${filterDefaultPlan.name} (first branch's package)` : 'no plan yet'}
              </span>
            )}
            <span style={{ flex: 1 }} />
            {filterCompany && !showDeleted && filterBranchCount > 0 && (
              <ActionButton color={ACTION_COLORS.positive} disabled={busy} onClick={() => openAction('assignAll', null)}>
                Assign plan to all branches
              </ActionButton>
            )}
            <ShowDeletedToggle
              showDeleted={showDeleted}
              noun="branches"
              onToggle={() => { setShowDeleted((v) => !v); setDetailsId(null); }}
            />
          </div>

          {shownBranches === null && <ListLoading />}
          {shownBranches !== null && shownBranches.length === 0 && (
            <ListEmpty>{showDeleted ? 'No deleted branches.' : 'No branches.'}</ListEmpty>
          )}
          {shownBranches !== null && shownBranches.length > 0 && (
            <>
              <RecordPagerBar pager={pager} noun="branches" />
              <div className="gv-table-wrap">
                <table className="gv-table" style={{ width: '100%' }}>
                  <thead>
                    <tr>
                      <th>Branch</th><th>Company</th><th>Plan</th><th>Status</th>
                      <th>Period end</th><th className="gv-num">Counters</th><th className="gv-num">Staff</th><th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pager.pageRows.map((b) => (
                      <Fragment key={b.id}>
                        <tr>
                          <td>
                            <strong>{b.name}</strong>
                            <br />
                            <span className="gv-muted">{b.code}</span>
                          </td>
                          <td>{b.companyName}</td>
                          <td>
                            {b.subscription
                              ? <>
                                  {b.subscription.planName ?? 'Plan'}
                                  {b.subscription.price !== null && (
                                    <div className="gv-muted">
                                      {fmtMoney(b.subscription.price)}{b.subscription.durationMonths ? ` / ${b.subscription.durationMonths} month(s)` : ''}
                                    </div>
                                  )}
                                </>
                              : <span className="gv-muted">No plan</span>}
                          </td>
                          <td>
                            {showDeleted
                              ? <DeletedBadge />
                              : b.subscription
                                ? <ToneBadge tone={statusTone(b.subscription.status)}>{b.subscription.status}</ToneBadge>
                                : <ToneBadge tone="muted">none</ToneBadge>}
                            <div className="gv-muted">
                              {b.isActive ? 'Active' : 'Inactive'} · {b.isOpened ? 'Opened' : 'Not opened'}
                            </div>
                          </td>
                          <td>{b.subscription ? fmtDate(b.subscription.periodEnd) : '—'}</td>
                          <td className="gv-num">{b.counterCount}</td>
                          <td className="gv-num">{b.staffCount}</td>
                          <td>
                            <ActionStack>
                              <ActionButton color={ACTION_COLORS.details} onClick={() => setDetailsId(detailsId === b.id ? null : b.id)}>
                                <IconEye />
                                {detailsId === b.id ? 'Close' : 'Details'}
                              </ActionButton>
                              {!showDeleted && (
                                <>
                                  <ActionButton color={ACTION_COLORS.edit} disabled={busy} onClick={() => openEdit(b)}>
                                    <IconPencil />
                                    Edit
                                  </ActionButton>
                                  <ActionButton color={ACTION_COLORS.modify} disabled={busy} onClick={() => openAction('assign', b)}>
                                    {b.subscription ? 'Change plan' : 'Assign plan'}
                                  </ActionButton>
                                  {b.subscription && (
                                    <>
                                      <ActionButton color={ACTION_COLORS.positive} disabled={busy} onClick={() => openAction('renew', b)}>Renew</ActionButton>
                                      {b.subscription.status !== 'cancelled' && (
                                        <ActionButton color={ACTION_COLORS.neutral} disabled={busy} onClick={() => openAction('extend', b)}>Extend</ActionButton>
                                      )}
                                      {b.subscription.status === 'suspended'
                                        ? <ActionButton color={ACTION_COLORS.positive} disabled={busy} onClick={() => openAction('reactivate', b)}>Reactivate</ActionButton>
                                        : b.subscription.status !== 'cancelled' && (
                                          <ActionButton color={ACTION_COLORS.destructive} disabled={busy} onClick={() => openAction('suspend', b)}>Suspend</ActionButton>
                                        )}
                                      {b.subscription.status !== 'cancelled' && (
                                        <ActionButton color={ACTION_COLORS.delete} disabled={busy} onClick={() => openAction('cancel', b)}>Cancel subscription</ActionButton>
                                      )}
                                    </>
                                  )}
                                  <ActionButton color={ACTION_COLORS.delete} disabled={busy} onClick={() => openAction('delete', b)}>
                                    <IconTrash />
                                    Delete branch
                                  </ActionButton>
                                </>
                              )}
                              {showDeleted && (
                                <ActionButton color={ACTION_COLORS.restore} disabled={busy} onClick={() => openAction('restore', b)}>
                                  <IconRestore />
                                  Restore
                                </ActionButton>
                              )}
                            </ActionStack>
                          </td>
                        </tr>
                        {detailsId === b.id && (
                          <DetailsRow colSpan={8}>
                            <div style={{ display: 'flex', gap: '0.5rem 1.25rem', flexWrap: 'wrap' }}>
                              <span><span className="gv-muted">Branch: </span>{b.name} ({b.code}){b.isFirstBranch ? ' · first branch' : ''}</span>
                              <span><span className="gv-muted">Company: </span>{b.companyName}</span>
                              <span><span className="gv-muted">Status: </span>{b.isActive ? 'Active' : 'Inactive'} · {b.isOpened ? 'Opened' : 'Not opened'}</span>
                              <span><span className="gv-muted">Counters: </span>{b.counterCount}</span>
                              <span><span className="gv-muted">Staff: </span>{b.staffCount}</span>
                              <span>
                                <span className="gv-muted">Gold rate: </span>
                                {b.goldRate !== null ? `${fmtMoney(b.goldRate)} / gram, set ${fmtDate(b.goldRateSetAt)}` : 'not set'}
                              </span>
                              {b.subscription ? (
                                <>
                                  <span><span className="gv-muted">Plan: </span>{b.subscription.planName ?? 'Plan'} ({b.subscription.status})</span>
                                  <span><span className="gv-muted">Period: </span>{fmtDate(b.subscription.periodStart)} → {fmtDate(b.subscription.periodEnd)}</span>
                                  {b.subscription.trialEndsOn && <span><span className="gv-muted">Trial ends: </span>{fmtDate(b.subscription.trialEndsOn)}</span>}
                                  {b.subscription.graceEndsOn && <span><span className="gv-muted">Grace ends: </span>{fmtDate(b.subscription.graceEndsOn)}</span>}
                                </>
                              ) : (
                                <span><span className="gv-muted">Plan: </span>none</span>
                              )}
                              {showDeleted && b.deleteReason && (
                                <span><span className="gv-muted">Delete reason: </span>{b.deleteReason}</span>
                              )}
                            </div>
                          </DetailsRow>
                        )}
                      </Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </>
      )}

      {action && action.kind === 'delete' && action.branch && (
        <InlineDeleteConfirm
          title="Delete branch"
          impact={`Delete ${action.branch.name} (${action.branch.code}) of ${action.branch.companyName} — ${action.branch.counterCount} counter(s), ${action.branch.staffCount} staff, plan ${action.branch.subscription?.planName ?? 'none'}, period ends ${action.branch.subscription ? fmtDate(action.branch.subscription.periodEnd) : '—'}. Its subscription is suspended; records are kept and the branch can be restored from Show deleted.`}
          reason={reason}
          onReasonChange={setReason}
          onConfirm={() => void doAction()}
          onCancel={() => setAction(null)}
          busy={busy}
          confirmLabel="Delete branch"
          reasonLabel="Delete reason"
        />
      )}
      {action && action.kind === 'restore' && action.branch && (
        <ConfirmAction
          title="Restore branch"
          impact={`Restore ${action.branch.name} (${action.branch.code}) of ${action.branch.companyName} — it returns to Existing Branches with its subscription suspended; reactivate it explicitly to resume operations.`}
          confirmLabel="Restore"
          busyLabel="Restoring…"
          confirmColor={ACTION_COLORS.restore}
          busy={busy}
          onConfirm={() => void doAction()}
          onCancel={() => setAction(null)}
        />
      )}
      {action && action.kind === 'reactivate' && action.branch && (
        <ConfirmAction
          title={`Reactivate — ${action.branch.name}`}
          impact={`Reactivate ${action.branch.name} — operations resume for this branch.`}
          confirmLabel="Reactivate"
          busyLabel="Reactivating…"
          busy={busy}
          onConfirm={() => void doAction()}
          onCancel={() => setAction(null)}
        />
      )}
      {action && !['delete', 'restore', 'reactivate'].includes(action.kind) && (
        <ConfirmDialog
          title={
            action.kind === 'assignAll' ? 'Assign plan to all branches'
            : action.kind === 'assign' ? `${action.branch?.subscription ? 'Change' : 'Assign'} plan — ${action.branch?.name}`
            : action.kind === 'renew' ? `Renew — ${action.branch?.name}`
            : action.kind === 'extend' ? `Extend — ${action.branch?.name}`
            : action.kind === 'suspend' ? `Suspend subscription — ${action.branch?.name}`
            : `Cancel subscription — ${action.branch?.name}`
          }
          onCancel={() => setAction(null)}
        >
          {(action.kind === 'assign' || action.kind === 'renew' || action.kind === 'assignAll') && (
            <>
              <div className="gv-field">
                <label>Plan</label>
                <select
                  value={actionPlanId}
                  aria-label="Plan"
                  onChange={(e) => {
                    setActionPlanId(e.target.value);
                    if ((action.kind === 'assign' || action.kind === 'renew') && action.branch) {
                      void loadPreview(action.branch, e.target.value, action.kind);
                    }
                  }}
                >
                  <option value="">Select a plan</option>
                  {plans.map((pl) => (
                    <option key={pl.id} value={pl.id}>{pl.name} — {pl.duration_months} month(s), Rs {Number(pl.price).toLocaleString()} per branch</option>
                  ))}
                </select>
              </div>
              {action.kind === 'assignAll' && filterCompany && (() => {
                const sel = plans.find((pl) => pl.id === actionPlanId);
                return (
                  <p style={{ margin: '0 0 0.7rem' }}>
                    All {filterBranchCount} branch(es) of {filterCompany.name} get this plan, each with its own invoice
                    {sel ? <> — {fmtMoney(Number(sel.price))} per branch, {fmtMoney(Number(sel.price) * filterBranchCount)} before pro-rata credit</> : null}.
                    New branches start on it too.
                  </p>
                );
              })()}
              {(action.kind === 'assign' || action.kind === 'renew') && (
                previewBusy
                  ? <p className="gv-muted" style={{ margin: '0 0 0.7rem' }}>Loading preview…</p>
                  : preview
                    ? (
                      <div style={{ display: 'grid', gap: '0.25rem', margin: '0 0 0.7rem' }}>
                        {preview.currentPlanName && <span><span className="gv-muted">Current plan: </span>{preview.currentPlanName}</span>}
                        <span><span className="gv-muted">New plan: </span>{preview.planName}</span>
                        <span><span className="gv-muted">Price: </span>{fmtMoney(preview.price)}</span>
                        {preview.credit > 0 && <span><span className="gv-muted">Pro-rata credit: </span>−{fmtMoney(preview.credit)}</span>}
                        <span><strong>Invoice total: {fmtMoney(preview.total)}</strong></span>
                        <span><span className="gv-muted">Period: </span>{fmtDate(preview.periodStart)} → {fmtDate(preview.periodEnd)}</span>
                        {preview.trialEndsOn && <span><span className="gv-muted">Trial ends: </span>{fmtDate(preview.trialEndsOn)}</span>}
                      </div>
                    )
                    : <p className="gv-muted" style={{ margin: '0 0 0.7rem' }}>Select a plan to see the price.</p>
              )}
            </>
          )}
          {action.kind === 'extend' && action.branch && (
            <>
              <p style={{ margin: '0 0 0.7rem' }}>
                Extend {action.branch.name} ({action.branch.subscription?.planName ?? 'plan'}, currently ends {fmtDate(action.branch.subscription?.periodEnd)}).
              </p>
              <div className="gv-field">
                <label>Months to add</label>
                <input type="number" min={1} max={24} step={1} value={extendMonths} onChange={(e) => setExtendMonths(e.target.value)} />
              </div>
            </>
          )}
          {action.kind === 'suspend' && action.branch && (
            <p style={{ margin: '0 0 0.7rem' }}>Suspend {action.branch.name}&rsquo;s subscription — operations are blocked for this branch only, data intact, other branches unaffected.</p>
          )}
          {action.kind === 'cancel' && action.branch && (
            <p style={{ margin: '0 0 0.7rem' }}>Cancel {action.branch.name}&rsquo;s subscription. Reactivating will not revive a cancelled subscription.</p>
          )}
          {(action.kind === 'extend' || action.kind === 'suspend' || action.kind === 'cancel') && (
            <div className="gv-field">
              <label>Reason (required, recorded in the audit log)</label>
              <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Payment overdue" />
            </div>
          )}
          <div style={{ display: 'flex', gap: '0.6rem', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
            <ActionButton color={ACTION_COLORS.cancel} onClick={() => setAction(null)}>Cancel</ActionButton>
            <ActionButton
              color={action.kind === 'suspend' || action.kind === 'cancel' ? ACTION_COLORS.delete : ACTION_COLORS.confirm}
              disabled={busy
                || ((action.kind === 'assign' || action.kind === 'renew' || action.kind === 'assignAll') && (!actionPlanId || previewBusy))
                || ((action.kind === 'extend' || action.kind === 'suspend' || action.kind === 'cancel') && reason.trim().length < 3)
                || (action.kind === 'extend' && (!Number.isInteger(Number(extendMonths)) || Number(extendMonths) < 1 || Number(extendMonths) > 24))}
              onClick={() => void doAction()}
            >
              {busy ? 'Working…'
                : action.kind === 'assignAll' ? 'Assign to all branches'
                : action.kind === 'assign' ? (action.branch?.subscription ? 'Change plan' : 'Assign plan')
                : action.kind === 'renew' ? 'Renew'
                : action.kind === 'extend' ? 'Extend'
                : action.kind === 'suspend' ? 'Suspend subscription'
                : 'Cancel subscription'}
            </ActionButton>
          </div>
        </ConfirmDialog>
      )}
    </div>
  );
}
