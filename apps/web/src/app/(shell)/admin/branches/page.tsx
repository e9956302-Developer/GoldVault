'use client';
import { ShortcutGuide } from '../page-shortcuts';
import { LockedInput } from '@/components/locked-input';
import { ContactInput } from '@/components/contact-input';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';
import { ListExportButtons } from '@/components/list-export-buttons';
import { RecordTabs, type RecordTabKey } from '@/components/record-tabs';
import {
  ActionButton, ActionStack, ConfirmAction, ConfirmDialog, DeletedBadge, DetailsDialog,
  InlineDeleteConfirm, ListEmpty, ListLoading,
  ShowDeletedToggle, StatusSwitch, ToneBadge,
} from '@/components/record-actions';
import { useSuggestedCode } from '@/components/suggested-code';
import { CompanyPicker, type CompanyOption } from '@/components/company-picker';
import { SummaryStrip } from '@/components/summary-strip';
import { NumericInput } from '@/components/numeric-input';
import { SearchSelect } from '@/components/search-select';
import { numericFieldErrors } from '@/lib/numeric';
import { VaultWheel } from '@/components/vault-wheel';
import { formEnterChain } from '@/components/use-page-shortcuts';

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
  address?: string | null;
  phone?: string | null;
  email?: string | null;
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
  return `Rs ${n.toLocaleString('en-PK', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;
}

function statusTone(status: string): 'ok' | 'muted' | 'danger' {
  if (status === 'active' || status === 'trialing') return 'ok';
  if (status === 'cancelled' || status === 'suspended' || status === 'expired') return 'danger';
  return 'muted';
}

// Summary strip (owner, 11 Dec 2026): a live subscription (the same
// trialing/active/grace set the API counts as active branches) whose
// effective end — trial end while trialing, else period end — falls
// today through 7 days out.
function isExpiringSoon(b: AdminBranch): boolean {
  const sub = b.subscription;
  if (!sub || !['trialing', 'active', 'grace'].includes(sub.status)) return false;
  const end = (sub.status === 'trialing' && sub.trialEndsOn ? sub.trialEndsOn : sub.periodEnd)?.slice(0, 10);
  if (!end) return false;
  const now = new Date();
  const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return end >= iso(now) && end <= iso(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 7));
}

function isLiveSubscription(b: AdminBranch): boolean {
  return !!b.subscription && ['trialing', 'active', 'grace'].includes(b.subscription.status);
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
  // Summary-strip click filter; figures stay scoped by the company
  // filter (shownBranches) and are not narrowed by this filter.
  const [summaryFilter, setSummaryFilter] = useState<'all' | 'active' | 'expiring' | 'suspendedExpired' | 'noPlan'>('all');
  const [detailsId, setDetailsId] = useState<string | null>(null);

  // Create form.
  const [createCompanyId, setCreateCompanyId] = useState('');
  const [createName, setCreateName] = useState('');
  const [createAddress, setCreateAddress] = useState('');
  const [createPhone, setCreatePhone] = useState('');
  const [createEmail, setCreateEmail] = useState('');
  const [createPlanId, setCreatePlanId] = useState('');
  const [createPlanInvalid, setCreatePlanInvalid] = useState(false);
  const [actionPlanInvalid, setActionPlanInvalid] = useState(false);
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
  const [editAddress, setEditAddress] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editEmail, setEditEmail] = useState('');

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

  const filteredBranches = (shownBranches ?? []).filter((b) =>
    summaryFilter === 'all' ? true
    : summaryFilter === 'active' ? isLiveSubscription(b)
    : summaryFilter === 'expiring' ? isExpiringSoon(b)
    : summaryFilter === 'suspendedExpired' ? !!b.subscription && ['suspended', 'expired'].includes(b.subscription.status)
    : !b.subscription?.planId);
  const pager = useRecordPager(filteredBranches, (b) => [
    b.name, b.code, b.address ?? '', b.phone ?? '', b.email ?? '', b.companyName, b.subscription?.planName ?? 'No plan',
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
    if (actionPlanInvalid && (action.kind === 'assign' || action.kind === 'renew' || action.kind === 'assignAll')) { setError('Select a plan from the list.'); return; }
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
      if (branch) setDetailsId(null);
      await refresh();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function createBranch(e: React.FormEvent) {
    e.preventDefault();
    { const numErrs = numericFieldErrors(); if (numErrs.length) { setError(numErrs.join(' ')); return; } }
    e.preventDefault();
    if (createPlanInvalid) { setError('Select a plan from the list.'); return; }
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
          address: createAddress.trim() || null,
          phone: createPhone.trim() || null,
          email: createEmail.trim() || null,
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
      setCreateAddress(''); setCreatePhone(''); setCreateEmail('');
      createCode.resetCode();
      await load();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  function openEdit(branch: AdminBranch) {
    setDetailsId(null);
    setEditing(branch);
    setEditName(branch.name);
    setEditCode(branch.code);
    setEditActive(branch.isActive);
    setEditAddress(branch.address ?? '');
    setEditPhone(branch.phone ?? '');
    setEditEmail(branch.email ?? '');
    setError('');
    setTab('create');
  }

  async function saveEdit(e: React.FormEvent) {
    e.preventDefault();
    { const numErrs = numericFieldErrors(); if (numErrs.length) { setError(numErrs.join(' ')); return; } }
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
        body: JSON.stringify({
          name: editName.trim(), code: editCode.trim(), isActive: editActive,
          address: editAddress.trim() || null,
          phone: editPhone.trim() || null,
          email: editEmail.trim() || null,
        }),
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


  const createPlan = plans.find((p) => p.id === createPlanId) ?? null;
  const createDefaultPlanId = defaultPlanIdFor(createCompanyId);
  const editCodeTaken = editing !== null && (branches ?? []).some(
    (b) => b.companyId === editing.companyId && b.id !== editing.id
      && b.code.trim().toUpperCase() === editCode.trim().toUpperCase(),
  );

  // The record's action set (Details excluded), rendered identically
  // in the table row and in the Details pop-up footer.
  function branchActions(b: AdminBranch) {
    return (
      <>
      {!showDeleted && (
        <>
          <ActionButton action="edit" disabled={busy} onClick={() => openEdit(b)}>
        
            Edit
          </ActionButton>
          <ActionButton action={b.subscription ? 'changePlan' : 'assignPlan'} disabled={busy} onClick={() => openAction('assign', b)}>
            {b.subscription ? 'Change plan' : 'Assign plan'}
          </ActionButton>
          {b.subscription && (
            <>
              <ActionButton action="renew" disabled={busy} onClick={() => openAction('renew', b)}>Renew</ActionButton>
              {b.subscription.status !== 'cancelled' && (
                <ActionButton action="extend" disabled={busy} onClick={() => openAction('extend', b)}>Extend</ActionButton>
              )}
              {b.subscription.status === 'suspended'
                ? <ActionButton action="reactivate" disabled={busy} onClick={() => openAction('reactivate', b)}>Reactivate</ActionButton>
                : b.subscription.status !== 'cancelled' && (
                  <ActionButton action="suspend" disabled={busy} onClick={() => openAction('suspend', b)}>Suspend</ActionButton>
                )}
              {b.subscription.status !== 'cancelled' && (
                <ActionButton action="cancelSubscription" disabled={busy} onClick={() => openAction('cancel', b)}>Cancel subscription</ActionButton>
              )}
            </>
          )}
          <ActionButton action="delete" disabled={busy} onClick={() => openAction('delete', b)}>
        
            Delete branch
          </ActionButton>
        </>
      )}
      {showDeleted && (
        <ActionButton action="restore" disabled={busy} onClick={() => openAction('restore', b)}>
      
          Restore
        </ActionButton>
      )}
      </>
    );
  }

  const detailsBranch = detailsId ? (shownBranches ?? []).find((b) => b.id === detailsId) ?? null : null;

  return (
    <div>
      {error && <p className="gv-error">{error}</p>}
      {notice && <p data-gv-success style={{ color: 'var(--gv-accent)', margin: '0.5rem 0' }}>{notice}</p>}

      <ShortcutGuide tab={tab} setTab={setTab} />
      <RecordTabs
        createLabel={editing ? 'Edit Branch' : 'Create New Branch'}
        existingLabel={`Existing Branches${shownBranches ? ` (${shownBranches.length})` : ''}`}
        active={tab}
        onChange={(t) => { setTab(t); if (t === 'existing') setEditing(null); }}
      />

      {tab === 'create' && !editing && (
        <div className="gv-card" style={{ padding: '1rem', marginBottom: '1.25rem' }}>
          <form noValidate onSubmit={createBranch} onKeyDown={formEnterChain} data-enter-chain>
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
                <SearchSelect
                  ariaLabel="Plan"
                  placeholder={createDefaultPlanId ? 'Select a plan' : 'No plan'}
                  emptyText="No plan found"
                  value={createPlanId}
                  options={plans.map((p) => ({ id: p.id, label: `${p.name} — ${p.duration_months} month(s), Rs ${Number(p.price).toLocaleString()} per branch`, searchText: `${p.name} ${p.duration_months} months ${p.price}` }))}
                  onChange={setCreatePlanId}
                  onInvalidChange={setCreatePlanInvalid}
                />
              </div>
              <div className="gv-field" style={{ marginBottom: 0 }}>
                <label>Address</label>
                <input value={createAddress} onChange={(e) => setCreateAddress(e.target.value)} placeholder="e.g. Main Bazaar, Gujrat" />
              </div>
              <div className="gv-field" style={{ marginBottom: 0 }}>
                <label>Phone</label>
                <ContactInput kind="phone" label="Phone" value={createPhone} onChange={(e) => setCreatePhone(e.target.value)} />
              </div>
              <div className="gv-field" style={{ marginBottom: 0 }}>
                <label>Email</label>
                <ContactInput kind="email" label="Email" value={createEmail} onChange={(e) => setCreateEmail(e.target.value)} />
              </div>
            </div>
            {createCompanyId && (
              <p style={{ margin: '0.85rem 0 0' }}>
                {createPlan
                  ? <>Invoice {fmtMoney(Number(createPlan.price))} for {createPlan.duration_months} month(s) at the per-branch price, raised on creation.</>
                  : <>No plan — the branch is created without a subscription.</>}
              </p>
            )}
            <button className="gv-btn" type="submit" disabled={busy || !createCompanyId || createCode.codeTaken || createPlanInvalid} style={{ width: 'auto', marginTop: '0.85rem' }}>
              {busy ? <><VaultWheel size="sm" /> Creating…</> : 'Create branch'}
            </button>
          </form>
        </div>
      )}

      {tab === 'create' && editing && (
        <div className="gv-card" style={{ padding: '1rem', marginBottom: '1.25rem' }}>
          <form noValidate onSubmit={saveEdit} onKeyDown={formEnterChain} data-enter-chain>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(16rem, 100%), 1fr))', gap: '0.85rem 1rem' }}>
              <div className="gv-field" style={{ marginBottom: 0 }}>
                <label>Company</label>
                <LockedInput value={editing.companyName} aria-label="Company" />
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
              <div className="gv-field" style={{ marginBottom: 0 }}>
                <label>Address</label>
                <input value={editAddress} onChange={(e) => setEditAddress(e.target.value)} placeholder="e.g. Main Bazaar, Gujrat" />
              </div>
              <div className="gv-field" style={{ marginBottom: 0 }}>
                <label>Phone</label>
                <ContactInput kind="phone" label="Phone" value={editPhone} onChange={(e) => setEditPhone(e.target.value)} />
              </div>
              <div className="gv-field" style={{ marginBottom: 0 }}>
                <label>Email</label>
                <ContactInput kind="email" label="Email" value={editEmail} onChange={(e) => setEditEmail(e.target.value)} />
              </div>
            </div>
            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginTop: '0.85rem' }}>
              <button className="gv-btn" type="submit" disabled={busy || editCodeTaken} style={{ width: 'auto' }}>
                {busy ? <><VaultWheel size="sm" /> Saving…</> : 'Save branch'}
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
              <ActionButton action="assignAll" disabled={busy} onClick={() => openAction('assignAll', null)}>
                Assign plan to all branches
              </ActionButton>
            )}
            <ShowDeletedToggle
              showDeleted={showDeleted}
              noun="branches"
              onToggle={() => { setShowDeleted((v) => !v); setDetailsId(null); setSummaryFilter('all'); }}
            />
          </div>

          {!(error && shownBranches === null) && (
            <SummaryStrip
              loading={shownBranches === null}
              items={[
                { label: 'Total branches', value: shownBranches?.length ?? 0, tone: 'details', active: summaryFilter === 'all', onClick: () => setSummaryFilter('all') },
                { label: 'Active subscriptions', value: (shownBranches ?? []).filter(isLiveSubscription).length, tone: 'reactivate', active: summaryFilter === 'active', onClick: () => setSummaryFilter('active') },
                { label: 'Expiring ≤7 days', value: (shownBranches ?? []).filter(isExpiringSoon).length, tone: 'extend', active: summaryFilter === 'expiring', onClick: () => setSummaryFilter('expiring') },
                { label: 'Suspended / expired', value: (shownBranches ?? []).filter((b) => !!b.subscription && ['suspended', 'expired'].includes(b.subscription.status)).length, tone: 'suspend', active: summaryFilter === 'suspendedExpired', onClick: () => setSummaryFilter('suspendedExpired') },
                { label: 'No plan', value: (shownBranches ?? []).filter((b) => !b.subscription?.planId).length, tone: 'assignPlan', active: summaryFilter === 'noPlan', onClick: () => setSummaryFilter('noPlan') },
                ...(showDeleted ? [{ label: 'Deleted', value: shownBranches?.length ?? 0, tone: 'delete' as const }] : []),
              ]}
            />
          )}
          {shownBranches === null && <ListLoading />}
          {shownBranches !== null && filteredBranches.length === 0 && (
            <ListEmpty>{filterCompanyId && companies.length > 0 && !filterCompany ? 'No branches — the selected company was not found. Choose All companies to see all branches.' : summaryFilter !== 'all' ? 'No matching branches.' : showDeleted ? 'No deleted branches.' : filterCompany ? `No branches for ${filterCompany.name}.` : 'No branches.'}</ListEmpty>
          )}
          {shownBranches !== null && filteredBranches.length > 0 && (
            <>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem 0.75rem', alignItems: 'center' }}>
                <div style={{ flex: '1 1 16rem', minWidth: 0 }}>
                  <RecordPagerBar pager={pager} noun="branches" />
                </div>
                <ListExportButtons
                  title={showDeleted ? 'Deleted Branches' : 'Existing Branches'}
                  rows={pager.filteredRows}
                  criteria={[
                    pager.query && `Search: "${pager.query}"`,
                    filterCompany && `Company: ${filterCompany.name}`,
                    summaryFilter !== 'all' && `Filter: ${summaryFilter === 'active' ? 'Active subscriptions' : summaryFilter === 'expiring' ? 'Expiring ≤7 days' : summaryFilter === 'suspendedExpired' ? 'Suspended / expired' : 'No plan'}`,
                  ].filter(Boolean).join(' · ') || undefined}
                  columns={[
                    { header: 'Branch', value: (b) => `${b.name} (${b.code})`, width: 30 },
                    { header: 'Address', value: (b) => b.address ?? null, width: 36 },
                    { header: 'Phone', value: (b) => b.phone ?? null, width: 18 },
                    { header: 'Email', value: (b) => b.email ?? null, width: 26 },
                    { header: 'Company', value: (b) => b.companyName, width: 28 },
                    { header: 'Plan', value: (b) => (b.subscription ? `${b.subscription.planName ?? 'Plan'}${b.subscription.price !== null ? ` (Rs ${b.subscription.price}${b.subscription.durationMonths ? ` / ${b.subscription.durationMonths} month(s)` : ''})` : ''}` : 'No plan'), width: 30 },
                    { header: 'Status', value: (b) => (b.deletedAt ? 'Deleted' : `${b.subscription?.status ?? 'none'} · ${b.isActive ? 'Active' : 'Inactive'} · ${b.isOpened ? 'Opened' : 'Not opened'}`), width: 30 },
                    { header: 'Period end', value: (b) => b.subscription?.periodEnd ?? null, kind: 'date', width: 16 },
                    { header: 'Counters', value: (b) => b.counterCount, kind: 'count', total: true, width: 14 },
                  ]}
                />
              </div>
              <div className="gv-table-wrap">
                <table className="gv-table" style={{ width: '100%' }}>
                  <thead>
                    <tr>
                      <th>Branch</th><th>Company</th><th>Plan</th><th>Status</th>
                      <th>Period end</th><th className="gv-num">Counters</th><th>Action</th>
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
                            {b.address && <><br /><span className="gv-muted">{b.address}</span></>}
                            {(b.phone || b.email) && <><br /><span className="gv-muted">{[b.phone, b.email].filter(Boolean).join(' · ')}</span></>}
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
                          <td className="gv-num"><a className="gv-count-link" href={`/admin/counters?company=${encodeURIComponent(b.companyId)}&branch=${encodeURIComponent(b.id)}`} aria-label={`View ${b.counterCount} counters of ${b.name}`} title={`View counters of ${b.name}`}>{b.counterCount}</a></td>
                          <td>
                            <ActionStack>
                              <ActionButton action="details" onClick={() => setDetailsId(b.id)}>
                                Details
                              </ActionButton>
                              {branchActions(b)}
                            </ActionStack>
                          </td>
                        </tr>
                      </Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </>
      )}


      {detailsBranch && (
        <DetailsDialog
          title={`${detailsBranch.name} (${detailsBranch.code})`}
          badge={showDeleted
            ? <DeletedBadge />
            : detailsBranch.subscription
              ? <ToneBadge tone={statusTone(detailsBranch.subscription.status)}>{detailsBranch.subscription.status}</ToneBadge>
              : <ToneBadge tone="muted">none</ToneBadge>}
          onClose={() => setDetailsId(null)}
          actions={branchActions(detailsBranch)}
        >
                        <div style={{ display: 'flex', gap: '0.5rem 1.25rem', flexWrap: 'wrap' }}>
                          <span><span className="gv-muted">Branch: </span>{detailsBranch.name} ({detailsBranch.code}){detailsBranch.isFirstBranch ? ' · first branch' : ''}</span>
                          <span><span className="gv-muted">Company: </span>{detailsBranch.companyName}</span>
                          {detailsBranch.address && <span><span className="gv-muted">Address: </span>{detailsBranch.address}</span>}
                          {detailsBranch.phone && <span><span className="gv-muted">Phone: </span>{detailsBranch.phone}</span>}
                          {detailsBranch.email && <span><span className="gv-muted">Email: </span>{detailsBranch.email}</span>}
                          <span><span className="gv-muted">Status: </span>{detailsBranch.isActive ? 'Active' : 'Inactive'} · {detailsBranch.isOpened ? 'Opened' : 'Not opened'}</span>
                          <span><span className="gv-muted">Counters: </span><a className="gv-count-link" href={`/admin/counters?company=${encodeURIComponent(detailsBranch.companyId)}&branch=${encodeURIComponent(detailsBranch.id)}`}>{detailsBranch.counterCount}</a></span>
                          <span><span className="gv-muted">Staff: </span>{detailsBranch.staffCount}</span>
                          <span>
                            <span className="gv-muted">Gold rate: </span>
                            {detailsBranch.goldRate !== null ? `${fmtMoney(detailsBranch.goldRate)} / gram, set ${fmtDate(detailsBranch.goldRateSetAt)}` : 'not set'}
                          </span>
                          {detailsBranch.subscription ? (
                            <>
                              <span><span className="gv-muted">Plan: </span>{detailsBranch.subscription.planName ?? 'Plan'} ({detailsBranch.subscription.status})</span>
                              <span><span className="gv-muted">Period: </span>{fmtDate(detailsBranch.subscription.periodStart)} → {fmtDate(detailsBranch.subscription.periodEnd)}</span>
                              {detailsBranch.subscription.trialEndsOn && <span><span className="gv-muted">Trial ends: </span>{fmtDate(detailsBranch.subscription.trialEndsOn)}</span>}
                              {detailsBranch.subscription.graceEndsOn && <span><span className="gv-muted">Grace ends: </span>{fmtDate(detailsBranch.subscription.graceEndsOn)}</span>}
                            </>
                          ) : (
                            <span><span className="gv-muted">Plan: </span>none</span>
                          )}
                          {showDeleted && detailsBranch.deleteReason && (
                            <span><span className="gv-muted">Delete reason: </span>{detailsBranch.deleteReason}</span>
                          )}
                        </div>
        </DetailsDialog>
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
                <SearchSelect
                  ariaLabel="Plan"
                  placeholder="Select a plan"
                  emptyText="No plan found"
                  value={actionPlanId}
                  options={plans.map((pl) => ({ id: pl.id, label: `${pl.name} — ${pl.duration_months} month(s), Rs ${Number(pl.price).toLocaleString()} per branch`, searchText: `${pl.name} ${pl.duration_months} months ${pl.price}` }))}
                  onChange={(id) => {
                    setActionPlanId(id);
                    if ((action.kind === 'assign' || action.kind === 'renew') && action.branch) {
                      void loadPreview(action.branch, id, action.kind);
                    }
                  }}
                  onInvalidChange={setActionPlanInvalid}
                />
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
                    : null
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
                <NumericInput kind="count" label="Months to add" min={1} max={24} value={extendMonths} onChange={(e) => setExtendMonths(e.target.value)} />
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
          <div className="gv-dialog-actions">
            <ActionButton action="cancel" onClick={() => setAction(null)}>Cancel</ActionButton>
            <ActionButton
              action={action.kind === 'assignAll' ? 'assignAll' : action.kind === 'assign' ? (action.branch?.subscription ? 'changePlan' : 'assignPlan') : action.kind === 'renew' ? 'renew' : action.kind === 'extend' ? 'extend' : action.kind === 'suspend' ? 'suspend' : 'cancelSubscription'}
              disabled={busy
                || ((action.kind === 'assign' || action.kind === 'renew' || action.kind === 'assignAll') && (!actionPlanId || actionPlanInvalid || previewBusy))
                || ((action.kind === 'extend' || action.kind === 'suspend' || action.kind === 'cancel') && reason.trim().length < 3)
                || (action.kind === 'extend' && (!Number.isInteger(Number(extendMonths)) || Number(extendMonths) < 1 || Number(extendMonths) > 24))}
              onClick={() => void doAction()}
            >
              {busy ? <><VaultWheel size="sm" /> Working…</>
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
