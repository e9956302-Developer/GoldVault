'use client';
import { ShortcutGuide } from '../page-shortcuts';
import { ContactInput } from '@/components/contact-input';
import { Fragment, useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';
import { ListExportButtons } from '@/components/list-export-buttons';
import { RecordTabs, type RecordTabKey } from '@/components/record-tabs';
import {
  ACTION_REGISTRY, ActionButton, ActionStack, ConfirmAction, ConfirmDialog, DeletedBadge, DetailsDialog,
  InlineDeleteConfirm, ListEmpty, ListLoading,
  ShowDeletedToggle, StatusSwitch, ToneBadge,
} from '@/components/record-actions';
import { useSuggestedCode } from '@/components/suggested-code';
import { SummaryStrip } from '@/components/summary-strip';
import { NumericInput } from '@/components/numeric-input';
import { SearchSelect } from '@/components/search-select';
import { numericFieldErrors } from '@/lib/numeric';
import { VaultWheel } from '@/components/vault-wheel';

interface Company {
  id: string;
  name: string;
  code?: string | null;
  status: string;
  created_at: string;
  branch_count: string;
  trial_ends_on?: string | null;
  deleted_at?: string | null;
  delete_reason?: string | null;
}

interface BranchSubscriptionInfo {
  id: string;
  status: string;
  plan_id: string | null;
  starts_on: string;
  trial_ends_on: string | null;
  current_period_start: string;
  current_period_end: string;
  grace_ends_on: string | null;
  plan_name: string | null;
}

interface DetailBranch {
  id: string;
  name: string;
  code: string;
  is_opened: boolean;
  is_active: boolean;
  subscription: BranchSubscriptionInfo | null;
}

interface DetailOwner {
  id: string;
  full_name: string;
  login_email: string | null;
  is_active: boolean;
}

interface CompanyDetail {
  company: {
    id: string;
    name: string;
    status: string;
    code: string | null;
    software_name: string | null;
    tagline: string | null;
    receipt_footer: string | null;
    logo_attachment_id: string | null;
    created_at: string;
    default_plan_id: string | null;
    default_plan_name: string | null;
  };
  subscription: {
    id: string;
    plan_id: string | null;
    snapshot: any;
    starts_on: string;
    expires_on: string;
    branch_limit_override: number | null;
    status: string;
    trial_days: number | null;
    grace_days: number | null;
  } | null;
  branches: DetailBranch[];
  invoices?: {
    id: string; invoice_no: string; plan_name: string; amount: string; adjustment: string;
    paid_amount: string; outstanding: string; status: string; due_date: string;
    branch_name: string | null; branch_code: string | null;
  }[];
  owners: DetailOwner[];
  modules: string[];
  usage: { branchCount: number; branchLimit: number | null; employeeCount: number; employeeLimit: number | null };
}

function fmtDate(v: string | null | undefined): string {
  if (!v) return '—';
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleDateString();
}

// Readable date for the company-created pop-up (owner, 20 Dec 2026):
// "20 Jan 2027", never the raw ISO timestamp. The date part is taken
// as-is so a midnight-UTC period end never shifts a day by timezone.
function fmtReadableDate(v: string | null | undefined): string {
  if (!v) return '—';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v));
  const d = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(v);
  return Number.isNaN(d.getTime())
    ? String(v)
    : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

function fmtMoney(v: string | number | null | undefined): string {
  const n = Number(v ?? 0);
  return `Rs ${n.toLocaleString('en-PK', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;
}

// SaaS Admin portal — Companies (spec section 16). The platform admin creates
// a tenant company (with its first branch and Owner admin account) and grants
// the modules in its subscription. Access is enforced server-side
// (platform-only endpoints); this page is simply the working surface.
export default function AdminCompaniesPage() {
  const [tab, setTab] = useState<RecordTabKey>('existing');
  const [companies, setCompanies] = useState<Company[] | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  // Company-created message (owner, 20 Dec 2026): shown whole in a
  // centred pop-up, not as an inline notice line.
  const [createdMessage, setCreatedMessage] = useState('');

  // create form
  const [form, setForm] = useState({ name: '', branchName: '', adminName: '', adminEmail: '', adminPassword: '', planId: '' });
  const [creating, setCreating] = useState(false);
  const [plans, setPlans] = useState<{ id: string; name: string; duration_months: number; price: string; is_active: boolean }[]>([]);
  const [planInvalid, setPlanInvalid] = useState(false);
  // Suggested codes (owner, 11 Dec 2026): company code from the company
  // name, first branch code from the branch name — pre-filled, editable,
  // and never overwritten once the user types their own.
  const companyCode = useSuggestedCode(form.name, (companies ?? []).map((c) => c.code ?? '').filter(Boolean), 'initials');
  const branchCode = useSuggestedCode(form.branchName, [], 'word');

  // Existing table (owner, 10 Dec 2026): Show-deleted view, inline delete
  // confirmation, Edit tab. Module/page access is granted only through the
  // Plans page — there is no per-company module editor here any more.
  const [showDeleted, setShowDeleted] = useState(false);
  // Summary-strip click filter (owner, 11 Dec 2026): 'suspended' is the
  // blocked status the table's StatusSwitch shows as Inactive.
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'suspended' | 'trial'>('all');
  const [deletedCompanies, setDeletedCompanies] = useState<Company[] | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteReason, setDeleteReason] = useState('');
  const [editingCompanyId, setEditingCompanyId] = useState<string | null>(null);
  const [toggleId, setToggleId] = useState<string | null>(null);
  const [toggleReason, setToggleReason] = useState('');
  const [reactivateId, setReactivateId] = useState<string | null>(null);
  const [restoreId, setRestoreId] = useState<string | null>(null);
  const [registry, setRegistry] = useState<{ module_key: string; display_name: string }[]>([]);

  // manage panel (company lifecycle: detail, branding, suspend, overrides)
  const [manageId, setManageId] = useState<string | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [detail, setDetail] = useState<CompanyDetail | null>(null);
  const [brandForm, setBrandForm] = useState({ name: '', code: '', softwareName: '', tagline: '', receiptFooter: '' });
  const [suspendReason, setSuspendReason] = useState('');
  const [suspendOpen, setSuspendOpen] = useState(false);
  const [reactivateOpen, setReactivateOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelOpen, setCancelOpen] = useState(false);
  const [extendDays, setExtendDays] = useState('');
  const [extendReason, setExtendReason] = useState('');
  const [extendOpen, setExtendOpen] = useState(false);
  const [manageBusy, setManageBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setCompanies(await api<Company[]>('/admin/companies'));
      try {
        const ps = await api<any[]>('/admin/plans');
        setPlans(ps.filter((p) => p.is_active));
      } catch { /* the plan picker just stays empty */ }
      try {
        setRegistry(await api<{ module_key: string; display_name: string }[]>('/modules'));
      } catch { /* read-only access view falls back to module keys */ }
    } catch (err: any) {
      setError(err.message);
    }
  }, []);

  const loadDeleted = useCallback(async () => {
    try {
      setDeletedCompanies(await api<Company[]>('/admin/companies?deleted=1'));
    } catch (err: any) {
      setError(err.message);
    }
  }, []);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (showDeleted) loadDeleted(); }, [showDeleted, loadDeleted]);

  const shownCompanies = showDeleted ? deletedCompanies : companies;
  // Trial ending within 7 days (inclusive of today), from the list
  // row's trial_ends_on. Rows from an older API carry no such field:
  // then the card stays a dash with no click filter, never invented.
  const trialFieldPresent = (shownCompanies ?? []).some((c) => 'trial_ends_on' in c);
  const trialEndingSoon = (c: Company) => {
    if (!c.trial_ends_on) return false;
    const end = new Date(`${String(c.trial_ends_on).slice(0, 10)}T00:00:00`);
    if (Number.isNaN(end.getTime())) return false;
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const days = Math.round((end.getTime() - today.getTime()) / 86400000);
    return days >= 0 && days <= 7;
  };
  const filteredCompanies = (shownCompanies ?? []).filter((c) =>
    statusFilter === 'all' ? true
    : statusFilter === 'active' ? c.status === 'active'
    : statusFilter === 'trial' ? trialEndingSoon(c)
    : c.status === 'blocked' || c.status === 'suspended');
  const pager = useRecordPager(filteredCompanies, (c) => [
    c.name, c.status, `${c.branch_count} branches`, new Date(c.created_at).toLocaleDateString(),
    c.delete_reason ?? '',
  ].join(' '));

  function set<K extends keyof typeof form>(key: K, value: string) {
    setForm((f) => ({ ...f, [key]: value }));
  }

  async function createCompany(e: React.FormEvent) {
    e.preventDefault();
    { const numErrs = numericFieldErrors(); if (numErrs.length) { setError(numErrs.join(' ')); return; } }
    e.preventDefault();
    if (!form.name.trim()) { setError('Company name is required.'); return; }
    if (!form.branchName.trim()) { setError('Branch name is required.'); return; }
    if (!branchCode.code.trim()) { setError('Branch code is required.'); return; }
    if (!form.adminName.trim()) { setError('Admin name is required.'); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.adminEmail.trim())) { setError('Admin email must be a valid email address.'); return; }
    if (planInvalid) { setError('Select a plan from the list.'); return; }
    if (!form.planId) { setError('Select a plan for the first branch and company default — module and page access is granted through the plan.'); return; }
    setCreating(true);
    setError('');
    setNotice('');
    try {
      const res = await api<{ companyId: string; subscription?: { status: string; periodEnds: string; invoiceNo: string | null } }>('/admin/companies', {
        method: 'POST',
        body: JSON.stringify({ ...form, code: companyCode.code.trim() || undefined, branchCode: branchCode.code.trim(), planId: form.planId || undefined }),
      });
      setCreatedMessage(
        res.subscription
          ? `Company “${form.name}” created on its plan — modules and pages granted from the plan, subscription ${res.subscription.status} until ${fmtReadableDate(res.subscription.periodEnds)}` +
            `${res.subscription.invoiceNo ? `, invoice ${res.subscription.invoiceNo} raised` : ''}. Its admin can now sign in with ${form.adminEmail} ` +
            `and the password you set.`
          : `Company “${form.name}” created. Its admin can now sign in with ${form.adminEmail} and the password you set ` +
            `.`,
      );
      setForm({ name: '', branchName: '', adminName: '', adminEmail: '', adminPassword: '', planId: '' });
      companyCode.resetCode();
      branchCode.resetCode();
      await load();
      setTab('existing');
    } catch (err: any) {
      setError(err.message);
    } finally {
      setCreating(false);
    }
  }

  function applyDetail(d: CompanyDetail) {
    setDetail(d);
    setBrandForm({
      name: d.company.name ?? '',
      code: d.company.code ?? '',
      softwareName: d.company.software_name ?? '',
      tagline: d.company.tagline ?? '',
      receiptFooter: d.company.receipt_footer ?? '',
    });
    setSuspendReason('');
    setSuspendOpen(false);
    setReactivateOpen(false);
    setCancelOpen(false);
    setExtendOpen(false);
  }

  async function openManage(companyId: string) {
    setDetailsOpen(true);
    if (manageId === companyId && detail) return;
    setManageId(companyId);
    setDetail(null);
    setError('');
    try {
      applyDetail(await api<CompanyDetail>(`/admin/companies/${companyId}`));
    } catch (err: any) {
      setError(err.message);
    }
  }

  async function refreshManage() {
    if (!manageId) return;
    try {
      applyDetail(await api<CompanyDetail>(`/admin/companies/${manageId}`));
    } catch (err: any) {
      setError(err.message);
    }
  }

  function setBrand<K extends keyof typeof brandForm>(key: K, value: string) {
    setBrandForm((f) => ({ ...f, [key]: value }));
  }

  async function saveBranding(e: React.FormEvent) {
    e.preventDefault();
    if (!manageId) return;
    setManageBusy(true);
    setError('');
    setNotice('');
    const blankToNull = (v: string) => (v.trim() === '' ? null : v.trim());
    try {
      await api(`/admin/companies/${manageId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: brandForm.name.trim(),
          code: blankToNull(brandForm.code),
          softwareName: blankToNull(brandForm.softwareName),
          tagline: blankToNull(brandForm.tagline),
          receiptFooter: blankToNull(brandForm.receiptFooter),
        }),
      });
      setNotice('Company details saved.');
      await load();
      if (editingCompanyId) {
        setEditingCompanyId(null);
        setTab('existing');
      }
      await refreshManage();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setManageBusy(false);
    }
  }

  async function doSuspend() {
    if (!manageId || suspendReason.trim().length < 3) return;
    setManageBusy(true);
    setError('');
    setNotice('');
    try {
      await api(`/admin/companies/${manageId}/suspend`, {
        method: 'POST',
        body: JSON.stringify({ reason: suspendReason.trim() }),
      });
      setSuspendOpen(false);
      setDetailsOpen(false);
      setNotice('Company suspended — its subscription is suspended and the action is recorded in the audit log.');
      await load();
      await refreshManage();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setManageBusy(false);
    }
  }

  async function doCancel() {
    if (!manageId || cancelReason.trim().length < 3) return;
    setManageBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await api<{ subscriptionsCancelled: number }>(`/admin/companies/${manageId}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason: cancelReason.trim() }),
      });
      setCancelReason('');
      setCancelOpen(false);
      setDetailsOpen(false);
      setNotice(`Company cancelled — ${res.subscriptionsCancelled} subscription(s) cancelled and the action is recorded in the audit log. Reactivating will not revive a cancelled subscription.`);
      await load();
      await refreshManage();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setManageBusy(false);
    }
  }

  async function doExtend() {
    if (!manageId) return;
    const days = Number(extendDays);
    if (!Number.isInteger(days) || days < 1 || days > 366) { setError('Extension days must be a whole number between 1 and 366.'); return; }
    setManageBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await api<{ branchSubscriptionsExtended: number; newPeriodEnd: string | null }>(`/admin/companies/${manageId}/extend-subscription`, {
        method: 'POST',
        body: JSON.stringify({ days, reason: extendReason.trim() || undefined }),
      });
      setExtendDays('');
      setExtendReason('');
      setExtendOpen(false);
      setDetailsOpen(false);
      setNotice(`Subscription extended by ${days} day(s) — ${res.branchSubscriptionsExtended} branch subscription(s) now end ${res.newPeriodEnd ?? '—'}.`);
      await load();
      await refreshManage();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setManageBusy(false);
    }
  }

  async function doReactivate() {
    if (!manageId) return;
    setManageBusy(true);
    setError('');
    setNotice('');
    try {
      await api(`/admin/companies/${manageId}/reactivate`, { method: 'POST' });
      setReactivateOpen(false);
      setDetailsOpen(false);
      setNotice('Company reactivated.');
      await load();
      await refreshManage();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setManageBusy(false);
    }
  }

  async function doToggleSuspend(c: Company) {
    if (toggleReason.trim().length < 3) return;
    setManageBusy(true);
    setError('');
    setNotice('');
    try {
      await api(`/admin/companies/${c.id}/suspend`, {
        method: 'POST',
        body: JSON.stringify({ reason: toggleReason.trim() }),
      });
      setToggleId(null);
      setToggleReason('');
      setNotice(`${c.name} is now Inactive — operations are blocked, data intact, and the action is recorded in the audit log.`);
      await load();
      if (manageId === c.id) await refreshManage();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setManageBusy(false);
    }
  }

  async function doToggleReactivate(c: Company) {
    setManageBusy(true);
    setError('');
    setNotice('');
    try {
      await api(`/admin/companies/${c.id}/reactivate`, { method: 'POST' });
      setReactivateId(null);
      setNotice(`${c.name} is now Active.`);
      await load();
      if (manageId === c.id) await refreshManage();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setManageBusy(false);
    }
  }

  async function openEdit(companyId: string) {
    setDetailsOpen(false);
    setError('');
    try {
      applyDetail(await api<CompanyDetail>(`/admin/companies/${companyId}`));
      setManageId(companyId);
      setEditingCompanyId(companyId);
      setTab('create');
    } catch (err: any) {
      setError(err.message);
    }
  }

  function cancelEdit() {
    setEditingCompanyId(null);
    setTab('existing');
  }

  async function doDeleteCompany(company: Company) {
    if (deleteReason.trim().length < 3) { setError('A delete reason is required.'); return; }
    setManageBusy(true);
    setError('');
    setNotice('');
    try {
      await api(`/admin/companies/${company.id}`, {
        method: 'DELETE',
        body: JSON.stringify({ reason: deleteReason.trim() }),
      });
      setDeletingId(null);
      setDeleteReason('');
      setDetailsOpen(false);
      if (manageId === company.id) { setManageId(null); setDetail(null); }
      setNotice(`Company “${company.name}” deleted. It can be restored from Show deleted.`);
      await load();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setManageBusy(false);
    }
  }

  async function doRestoreCompany(company: Company) {
    setManageBusy(true);
    setError('');
    setNotice('');
    try {
      await api(`/admin/companies/${company.id}/restore`, { method: 'POST', body: '{}' });
      setRestoreId(null);
      setDetailsOpen(false);
      setNotice(`Company “${company.name}” restored.`);
      await load();
      await loadDeleted();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setManageBusy(false);
    }
  }


  // The record's action set (Details excluded), rendered identically
  // in the table row and in the Details pop-up footer.
  function companyActions(c: Company) {
    return (
      <>
    {!showDeleted && (
      <>
        <ActionButton action="edit" onClick={() => void openEdit(c.id)}>
      
          Edit
        </ActionButton>
        <ActionButton action="delete" onClick={() => { setDeletingId(c.id); setDeleteReason(''); }}>
      
          Delete
        </ActionButton>
      </>
    )}
    {showDeleted && (
      <ActionButton action="restore" disabled={manageBusy} onClick={() => setRestoreId(c.id)}>
    
        Restore
      </ActionButton>
    )}
      </>
    );
  }

  const detailsCompany = detailsOpen && manageId
    ? (shownCompanies ?? []).find((c) => c.id === manageId) ?? null
    : null;

  const moduleName = (key: string) => registry.find((m) => m.module_key === key)?.display_name ?? key;

  return (
    <div>
      {error && <p className="gv-error">{error}</p>}
      {notice && <p data-gv-success style={{ color: 'var(--gv-accent)', margin: '0.5rem 0' }}>{notice}</p>}
      {createdMessage && (
        <ConfirmDialog title="Company created" initialFocus="confirm" onCancel={() => setCreatedMessage('')}>
          <p style={{ margin: '0 0 1rem', lineHeight: 1.55, maxWidth: '34rem' }}>{createdMessage}</p>
          <div className="gv-dialog-actions">
            <button type="button" className="gv-btn" style={{ width: 'auto' }} onClick={() => setCreatedMessage('')}>
              OK
            </button>
          </div>
        </ConfirmDialog>
      )}

      <ShortcutGuide tab={tab} setTab={setTab} />
      <RecordTabs
        createLabel={editingCompanyId ? 'Edit Company' : 'Create New Company'}
        existingLabel={`Existing Companies${shownCompanies ? ` (${shownCompanies.length})` : ''}`}
        active={tab}
        onChange={setTab}
      />

      {tab === 'create' && !editingCompanyId && (
      <div className="gv-card" style={{ padding: '1rem', marginBottom: '1.25rem' }}>
        <form noValidate onSubmit={createCompany}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(16rem, 100%), 1fr))', gap: '0 1rem' }}>
            <div className="gv-field">
              <label>Company name</label>
              <input required value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="e.g. Test Jewellers" />
            </div>
            <div className="gv-field">
              <label>Company code</label>
              <input value={companyCode.code} onChange={(e) => companyCode.setCode(e.target.value)} placeholder="e.g. GJ" />
              {companyCode.codeTaken && (
                <span className="gv-error">A company with code &quot;{companyCode.code.trim()}&quot; already exists</span>
              )}
            </div>
            <div className="gv-field">
              <label>First branch name</label>
              <input required value={form.branchName} onChange={(e) => set('branchName', e.target.value)} placeholder="e.g. Main Branch" />
            </div>
            <div className="gv-field">
              <label>Branch code</label>
              <input required value={branchCode.code} onChange={(e) => branchCode.setCode(e.target.value)} placeholder="e.g. MAIN" />
            </div>
            <div className="gv-field">
              <label>Admin (Owner) full name</label>
              <input required value={form.adminName} onChange={(e) => set('adminName', e.target.value)} placeholder="e.g. Test Owner" />
            </div>
            <div className="gv-field">
              <label>Admin email (their login)</label>
              <ContactInput kind="email" label="Admin email" required value={form.adminEmail} onChange={(e) => set('adminEmail', e.target.value)} />
            </div>
            <div className="gv-field">
              <label>Admin password (min 8 characters)</label>
              <input required type="password" minLength={8} value={form.adminPassword} onChange={(e) => set('adminPassword', e.target.value)} />
            </div>
            <div className="gv-field">
              <label>Plan for first branch &amp; company default</label>
              <SearchSelect
                ariaLabel="Plan for first branch and company default"
                placeholder="Select a plan"
                emptyText="No plan found"
                value={form.planId}
                options={plans.map((p) => ({ id: p.id, label: `${p.name} — ${p.duration_months} month(s), Rs ${Number(p.price).toLocaleString()}`, searchText: `${p.name} ${p.duration_months} months ${p.price}` }))}
                onChange={(id) => set('planId', id)}
                onInvalidChange={setPlanInvalid}
              />
            </div>
          </div>
          <button className="gv-btn" type="submit" disabled={creating} style={{ width: 'auto' }}>
            {creating ? <><VaultWheel size="sm" /> Creating…</> : 'Create company'}
          </button>
        </form>
      </div>
      )}

      {tab === 'create' && editingCompanyId && (
      <div className="gv-card" style={{ padding: '1rem', marginBottom: '1.25rem' }}>
        <form noValidate onSubmit={saveBranding}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(16rem, 100%), 1fr))', gap: '0 1rem' }}>
            <div className="gv-field">
              <label>Company name</label>
              <input required value={brandForm.name} onChange={(e) => setBrand('name', e.target.value)} />
            </div>
            <div className="gv-field">
              <label>Company code</label>
              <input value={brandForm.code} onChange={(e) => setBrand('code', e.target.value)} placeholder="e.g. TJ" />
            </div>
            <div className="gv-field">
              <label>Software name (app header)</label>
              <input value={brandForm.softwareName} onChange={(e) => setBrand('softwareName', e.target.value)} placeholder="e.g. Test Jewellers POS" />
            </div>
            <div className="gv-field">
              <label>Tagline</label>
              <input value={brandForm.tagline} onChange={(e) => setBrand('tagline', e.target.value)} />
            </div>
            <div className="gv-field">
              <label>Receipt footer</label>
              <input value={brandForm.receiptFooter} onChange={(e) => setBrand('receiptFooter', e.target.value)} placeholder="e.g. Thank you for your business" />
            </div>
          </div>
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            <button className="gv-btn" type="submit" disabled={manageBusy} style={{ width: 'auto' }}>
              {manageBusy ? <><VaultWheel size="sm" /> Saving…</> : 'Save company details'}
            </button>
            <button type="button" className="gv-btn-secondary" onClick={cancelEdit}>Cancel edit</button>
          </div>
        </form>
      </div>
      )}

      {tab === 'existing' && (
      <>
      <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap', marginBottom: '1rem' }}>
        <h3 className="gv-visually-hidden">{showDeleted ? 'Deleted Companies' : 'Existing Companies'}</h3>
        <span style={{ flex: 1 }} />
        <ShowDeletedToggle
          showDeleted={showDeleted}
          noun="companies"
          onToggle={() => {
            setShowDeleted((value) => !value);
            setStatusFilter('all');
            setDetailsOpen(false);
            setManageId(null);
            setDetail(null);
            setDeletingId(null);
            setToggleId(null);
            setReactivateId(null);
            setRestoreId(null);
          }}
        />
      </div>
      {!(error && shownCompanies === null) && (
        <SummaryStrip
          loading={shownCompanies === null}
          items={[
            { label: 'Total companies', value: shownCompanies?.length ?? 0, tone: 'details', active: statusFilter === 'all', onClick: () => setStatusFilter('all') },
            { label: 'Active', value: (shownCompanies ?? []).filter((c) => c.status === 'active').length, tone: 'reactivate', active: statusFilter === 'active', onClick: () => setStatusFilter('active') },
            { label: 'Suspended', value: (shownCompanies ?? []).filter((c) => c.status === 'blocked' || c.status === 'suspended').length, tone: 'suspend', active: statusFilter === 'suspended', onClick: () => setStatusFilter('suspended') },
            trialFieldPresent
              ? { label: 'Trial ending ≤7 days', value: (shownCompanies ?? []).filter(trialEndingSoon).length, tone: 'extend' as const, active: statusFilter === 'trial', onClick: () => setStatusFilter('trial') }
              : { label: 'Trial ending ≤7 days', value: '—', tone: 'extend' as const },
            { label: 'Branches', value: (shownCompanies ?? []).reduce((sum, c) => sum + (Number(c.branch_count) || 0), 0), tone: 'open' },
            ...(showDeleted ? [{ label: 'Deleted', value: shownCompanies?.length ?? 0, tone: 'delete' as const }] : []),
          ]}
        />
      )}
      {shownCompanies === null && <ListLoading />}
      {shownCompanies !== null && filteredCompanies.length === 0 && (
        <ListEmpty>{statusFilter !== 'all' ? 'No matching companies.' : showDeleted ? 'No deleted companies.' : 'No companies yet.'}</ListEmpty>
      )}
      {shownCompanies !== null && filteredCompanies.length > 0 && (
        <>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem 0.75rem', alignItems: 'center' }}>
            <div style={{ flex: '1 1 16rem', minWidth: 0 }}>
              <RecordPagerBar pager={pager} noun="companies" />
            </div>
            <ListExportButtons
              title={showDeleted ? 'Deleted Companies' : 'Existing Companies'}
              rows={pager.filteredRows}
              criteria={[
                pager.query && `Search: "${pager.query}"`,
                statusFilter !== 'all' && `Filter: ${statusFilter === 'active' ? 'Active' : statusFilter === 'suspended' ? 'Suspended' : 'Trial ending ≤7 days'}`,
              ].filter(Boolean).join(' · ') || undefined}
              columns={[
                { header: 'Company', value: (c) => c.name, width: 34 },
                { header: 'Status', value: (c) => (c.deleted_at ? 'Deleted' : c.status === 'blocked' ? 'Inactive' : c.status.charAt(0).toUpperCase() + c.status.slice(1)), width: 16 },
                { header: 'Branches', value: (c) => Number(c.branch_count), kind: 'count', total: true, width: 14 },
                { header: 'Created', value: (c) => c.created_at, kind: 'date', width: 16 },
              ]}
            />
          </div>
          <div className="gv-table-wrap gv-actions-single-row">
            <table className="gv-table" style={{ width: '100%' }}>
              <thead>
                <tr><th>Company</th><th>Status</th><th className="gv-num">Branches</th><th>Created</th><th>Action</th></tr>
              </thead>
              <tbody>
                {pager.pageRows.map((c) => (
                  <Fragment key={c.id}>
                    <tr>
                      <td>
                        <strong>{c.name}</strong>
                        <br />
                        <span className="gv-muted">since {new Date(c.created_at).toLocaleDateString()} · {c.branch_count} branch(es)</span>
                      </td>
                      <td>
                        {showDeleted
                          ? <DeletedBadge />
                          : c.status === 'active'
                            ? <StatusSwitch checked ariaLabel={`${c.name} active`} disabled={manageBusy} onToggle={() => { setToggleId(c.id); setToggleReason(''); setDeletingId(null); }} />
                            : c.status === 'blocked'
                              ? <StatusSwitch checked={false} ariaLabel={`${c.name} inactive`} disabled={manageBusy} onToggle={() => setReactivateId(c.id)} />
                              : <ToneBadge tone="muted">{c.status.charAt(0).toUpperCase() + c.status.slice(1)}</ToneBadge>}
                      </td>
                      <td className="gv-num"><a className="gv-count-link" href={`/admin/branches?company=${encodeURIComponent(c.id)}`} aria-label={`View ${c.branch_count} branches of ${c.name}`} title={`View branches of ${c.name}`}>{c.branch_count}</a></td>
                      <td>{new Date(c.created_at).toLocaleDateString()}</td>
                      <td>
                        {toggleId === c.id ? (
                          <InlineDeleteConfirm
                            title="Make company Inactive"
                            impact={`Make ${c.name} Inactive — operations are blocked for its ${c.branch_count} branch(es), data intact.`}
                            reason={toggleReason}
                            onReasonChange={setToggleReason}
                            onConfirm={() => void doToggleSuspend(c)}
                            onCancel={() => setToggleId(null)}
                            busy={manageBusy}
                            confirmLabel="Confirm"
                            busyLabel="Suspending…"
                            reasonLabel="Reason (required, recorded in the audit log)"
                            reasonPlaceholder="e.g. Payment overdue"
                          />
                        ) : deletingId === c.id ? (
                          <InlineDeleteConfirm
                            impact={`Delete ${c.name} — ${c.branch_count} branch(es), status ${c.status}. The record is kept and can be restored from Show deleted.`}
                            reason={deleteReason}
                            onReasonChange={setDeleteReason}
                            onConfirm={() => void doDeleteCompany(c)}
                            onCancel={() => setDeletingId(null)}
                            busy={manageBusy}
                            reasonLabel="Delete reason"
                          />
                        ) : (
                          <ActionStack>
                            <ActionButton action="details" onClick={() => void openManage(c.id)}>
                              
                              Details
                            </ActionButton>
                            {companyActions(c)}
                          </ActionStack>
                        )}
                        {reactivateId === c.id && (
                          <ConfirmAction
                            title="Make company Active"
                            impact={`Make ${c.name} Active again — operations resume for its ${c.branch_count} branch(es).`}
                            confirmLabel="Reactivate"
                            busyLabel="Reactivating…"
                            busy={manageBusy}
                            onConfirm={() => void doToggleReactivate(c)}
                            onCancel={() => setReactivateId(null)}
                          />
                        )}
                        {restoreId === c.id && (
                          <ConfirmAction
                            title="Restore company"
                            impact={`Restore company “${c.name}” (${c.branch_count} branch(es), status ${c.status}) — it returns to Existing Companies.`}
                            confirmLabel="Restore"
                            busyLabel="Restoring…"
                            busy={manageBusy}
                            onConfirm={() => void doRestoreCompany(c)}
                            onCancel={() => setRestoreId(null)}
                          />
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
      </>
      )}

      {detailsCompany && (
        <DetailsDialog
          wide
          title={detailsCompany.name}
          badge={showDeleted
            ? <DeletedBadge />
            : <ToneBadge tone={detailsCompany.status === 'active' ? 'ok' : detailsCompany.status === 'blocked' ? 'danger' : 'muted'}>
                {detailsCompany.status.charAt(0).toUpperCase() + detailsCompany.status.slice(1)}
              </ToneBadge>}
          onClose={() => setDetailsOpen(false)}
          actions={companyActions(detailsCompany)}
        >
                    {!detail && <p className="gv-muted" style={{ margin: 0 }}>Loading company detail…</p>}
                    {detail && detail.company.id === detailsCompany.id && (
                      <>
                        <div style={{ display: 'flex', gap: '0.5rem 1.25rem', flexWrap: 'wrap' }}>
                          <span>
                            <span className="gv-muted">Default plan: </span>
                            {detail.company.default_plan_name ?? 'none yet'}
                          </span>
                          <span>
                            <span className="gv-muted">Branches: </span>
                            {detail.usage.branchCount}
                          </span>
                          <span>
                            <span className="gv-muted">Employees: </span>
                            {detail.usage.employeeCount}
                            {detail.usage.employeeLimit !== null ? ` of ${detail.usage.employeeLimit}` : ' (no limit recorded)'}
                          </span>
                          {detail.company.code && (
                            <span><span className="gv-muted">Company code: </span>{detail.company.code}</span>
                          )}
                          {showDeleted && detailsCompany.delete_reason && (
                            <span><span className="gv-muted">Delete reason: </span>{detailsCompany.delete_reason}</span>
                          )}
                        </div>

                        <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', flexWrap: 'wrap', margin: '1rem 0 0.25rem' }}>
                          <h4 style={{ margin: 0 }}>Branches &amp; their subscriptions</h4>
                          <span style={{ flex: 1 }} />
                          {!showDeleted && (
                            <a
                              className="gv-action-btn"
                              href={`/admin/branches?company=${detail.company.id}`}
                              style={{
                                // @ts-expect-error CSS custom property
                                '--gv-action': ACTION_REGISTRY.open.color,
                                borderRadius: 'var(--gv-radius)', padding: '0.38rem 0.65rem', fontSize: '0.85rem',
                                lineHeight: 1.2, textDecoration: 'none', whiteSpace: 'nowrap', fontWeight: 600,
                              }}
                            >
                              {ACTION_REGISTRY.open.icon} Open in Branches
                            </a>
                          )}
                        </div>
                        {detail.branches.length === 0 && <p className="gv-muted">No branches.</p>}
                        {detail.branches.length > 0 && (
                          <>
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', justifyContent: 'flex-end', margin: '0.25rem 0' }}>
                            <ListExportButtons
                              title={`${detail.company.name} — Branches & their subscriptions`}
                              rows={detail.branches}
                              criteria={`Company: ${detail.company.name}`}
                              columns={[
                                { header: 'Branch', value: (b) => `${b.name} (${b.code})`, width: 30 },
                                { header: 'Plan', value: (b) => (b.subscription ? (b.subscription.plan_name ?? 'Plan') : 'No plan'), width: 24 },
                                { header: 'Status', value: (b) => `${b.subscription?.status ?? 'none'} · ${b.is_active ? 'Active' : 'Inactive'} · ${b.is_opened ? 'Opened' : 'Not opened'}`, width: 30 },
                                { header: 'Period end', value: (b) => b.subscription?.current_period_end ?? null, kind: 'date', width: 16 },
                              ]}
                            />
                          </div>
                          <div className="gv-table-wrap">
                            <table className="gv-table" style={{ width: '100%' }}>
                              <thead>
                                <tr><th>Branch</th><th>Plan</th><th>Status</th><th>Period end</th></tr>
                              </thead>
                              <tbody>
                                {detail.branches.map((b) => (
                                  <tr key={b.id}>
                                    <td>
                                      <strong>{b.name}</strong>
                                      <br />
                                      <span className="gv-muted">{b.code}</span>
                                    </td>
                                    <td>{b.subscription ? (b.subscription.plan_name ?? 'Plan') : <span className="gv-muted">No plan</span>}</td>
                                    <td>
                                      {b.subscription
                                        ? <ToneBadge tone={b.subscription.status === 'active' || b.subscription.status === 'trialing' ? 'ok' : b.subscription.status === 'cancelled' || b.subscription.status === 'suspended' ? 'danger' : 'muted'}>{b.subscription.status}</ToneBadge>
                                        : <ToneBadge tone="muted">none</ToneBadge>}
                                      <div className="gv-muted">
                                        {b.is_active ? 'Active' : 'Inactive'} · {b.is_opened ? 'Opened' : 'Not opened'}
                                      </div>
                                    </td>
                                    <td>{b.subscription ? fmtDate(b.subscription.current_period_end) : '—'}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                          </>
                        )}

                        <h4 style={{ margin: '1rem 0 0.25rem' }}>Invoices &amp; payments</h4>
                        {(!detail.invoices || detail.invoices.length === 0) && <p className="gv-muted">No invoices.</p>}
                        {detail.invoices && detail.invoices.length > 0 && (
                          <>
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', justifyContent: 'flex-end', margin: '0.25rem 0' }}>
                            <ListExportButtons
                              title={`${detail.company.name} — Invoices & payments`}
                              rows={detail.invoices}
                              criteria={`Company: ${detail.company.name}`}
                              columns={[
                                { header: 'Invoice', value: (inv) => inv.invoice_no, width: 18 },
                                { header: 'Branch', value: (inv) => inv.branch_name ?? 'Company-level', width: 26 },
                                { header: 'Plan', value: (inv) => inv.plan_name, width: 24 },
                                { header: 'Status', value: (inv) => inv.status, width: 16 },
                                { header: 'Amount', value: (inv) => Number(inv.amount) + Number(inv.adjustment), kind: 'money', total: true, width: 16 },
                                { header: 'Outstanding', value: (inv) => Number(inv.outstanding), kind: 'money', total: true, width: 16 },
                                { header: 'Due', value: (inv) => inv.due_date, kind: 'date', width: 16 },
                              ]}
                            />
                          </div>
                          <div className="gv-table-wrap">
                            <table className="gv-table" style={{ width: '100%' }}>
                              <thead>
                                <tr><th>Invoice</th><th>Branch</th><th>Plan</th><th>Status</th><th className="gv-num">Amount</th><th className="gv-num">Outstanding</th><th>Due</th></tr>
                              </thead>
                              <tbody>
                                {detail.invoices.map((inv) => (
                                  <tr key={inv.id}>
                                    <td><strong>{inv.invoice_no}</strong></td>
                                    <td>{inv.branch_name ?? <span className="gv-muted">Company-level</span>}</td>
                                    <td>{inv.plan_name}</td>
                                    <td><ToneBadge tone={inv.status === 'paid' ? 'ok' : inv.status === 'overdue' ? 'danger' : 'muted'}>{inv.status}</ToneBadge></td>
                                    <td className="gv-num">{fmtMoney(Number(inv.amount) + Number(inv.adjustment))}</td>
                                    <td className="gv-num">{fmtMoney(inv.outstanding)}</td>
                                    <td>{fmtDate(inv.due_date)}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                          </>
                        )}

                        <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', flexWrap: 'wrap', margin: '1rem 0 0.25rem' }}>
                          <h4 style={{ margin: 0 }}>Admin (Owner) accounts</h4>
                          <span style={{ flex: 1 }} />
                          {!showDeleted && (
                            <a
                              className="gv-action-btn"
                              href={`/admin/owner-accounts?company=${detail.company.id}`}
                              style={{
                                // @ts-expect-error CSS custom property
                                '--gv-action': ACTION_REGISTRY.open.color,
                                borderRadius: 'var(--gv-radius)', padding: '0.38rem 0.65rem', fontSize: '0.85rem',
                                lineHeight: 1.2, textDecoration: 'none', whiteSpace: 'nowrap', fontWeight: 600,
                              }}
                            >
                              {ACTION_REGISTRY.open.icon} Open in Owner Accounts
                            </a>
                          )}
                        </div>
                        {detail.owners.length === 0 && <p className="gv-muted">No Owner accounts.</p>}
                        {detail.owners.length > 0 && (
                          <>
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', justifyContent: 'flex-end', margin: '0.25rem 0' }}>
                            <ListExportButtons
                              title={`${detail.company.name} — Admin (Owner) accounts`}
                              rows={detail.owners}
                              criteria={`Company: ${detail.company.name}`}
                              columns={[
                                { header: 'Owner', value: (o) => (o.login_email ? `${o.full_name} (${o.login_email})` : o.full_name), width: 36 },
                                { header: 'Status', value: (o) => (o.is_active ? 'Active' : 'Inactive'), width: 16 },
                              ]}
                            />
                          </div>
                          <div className="gv-table-wrap">
                            <table className="gv-table" style={{ width: '100%' }}>
                              <thead>
                                <tr><th>Owner</th><th>Status</th></tr>
                              </thead>
                              <tbody>
                                {detail.owners.map((o) => (
                                  <tr key={o.id}>
                                    <td>
                                      <strong>{o.full_name}</strong>
                                      <br />
                                      <span className="gv-muted">{o.login_email ?? ''}</span>
                                    </td>
                                    <td>
                                      {o.is_active
                                        ? <ToneBadge tone="ok">Active</ToneBadge>
                                        : <ToneBadge tone="muted">Inactive</ToneBadge>}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                          </>
                        )}

                        <h4 style={{ margin: '1rem 0 0.25rem' }}>Plan access (all branches)</h4>
                        {detail.modules.length > 0 ? (
                          <>
                            <p style={{ margin: '0.25rem 0' }}>{detail.modules.length} module(s) across branch plans</p>
                            <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap' }}>
                              {detail.modules.map((key: string) => (
                                <span key={key} style={{ border: '1px solid var(--gv-line)', borderRadius: '999px', padding: '0.1rem 0.55rem', fontSize: '0.85rem' }}>
                                  {moduleName(key)}
                                </span>
                              ))}
                            </div>
                          </>
                        ) : (
                          <p className="gv-muted" style={{ margin: '0.25rem 0' }}>No plan assigned.</p>
                        )}

                        {!showDeleted && (
                          <>
                        <h4 style={{ margin: '1rem 0 0.25rem' }}>Suspend / reactivate</h4>
                        {detail.company.status === 'blocked' ? (
                          <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', flexWrap: 'wrap' }}>
                            <span className="gv-error" style={{ margin: 0 }}>This company is suspended (blocked).</span>
                            <button className="gv-btn" onClick={() => setReactivateOpen(true)} disabled={manageBusy} style={{ width: 'auto' }}>
                              Reactivate company
                            </button>
                            {reactivateOpen && (
                              <ConfirmAction
                                title="Reactivate company"
                                impact={`Reactivate ${detail.company.name} — operations resume for its ${detail.usage.branchCount} branch(es) and ${detail.usage.employeeCount} employee(s).`}
                                confirmLabel="Reactivate company"
                                busyLabel="Reactivating…"
                                busy={manageBusy}
                                onConfirm={() => void doReactivate()}
                                onCancel={() => setReactivateOpen(false)}
                              />
                            )}
                          </div>
                        ) : (
                          <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', flexWrap: 'wrap' }}>
                            <button
                              className="gv-btn-secondary"
                              onClick={() => setSuspendOpen(true)}
                              disabled={manageBusy}
                              style={{ color: 'var(--gv-danger)', borderColor: 'var(--gv-danger)' }}
                            >
                              Suspend company
                            </button>
                            {suspendOpen && (
                              <InlineDeleteConfirm
                                title="Suspend company"
                                impact={`Suspend ${detail.company.name} — operations are blocked for its ${detail.usage.branchCount} branch(es) and ${detail.usage.employeeCount} employee(s), data intact.`}
                                reason={suspendReason}
                                onReasonChange={setSuspendReason}
                                onConfirm={() => void doSuspend()}
                                onCancel={() => setSuspendOpen(false)}
                                busy={manageBusy}
                                confirmLabel="Suspend company"
                                busyLabel="Suspending…"
                                reasonLabel="Reason for suspending (required, recorded in the audit log)"
                                reasonPlaceholder="e.g. Payment overdue"
                              />
                            )}
                          </div>
                        )}

                        <h4 style={{ margin: '1rem 0 0.25rem' }}>Extend subscription</h4>
                        <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', flexWrap: 'wrap' }}>
                          <button className="gv-btn-secondary" onClick={() => setExtendOpen(true)} disabled={manageBusy}>
                            Extend subscription
                          </button>
                          {extendOpen && (
                            <ConfirmDialog title="Extend subscription" onCancel={() => setExtendOpen(false)}>
                              <p style={{ margin: '0 0 0.7rem' }}>
                                Extend {detail.company.name}&rsquo;s subscription
                                {detail.subscription
                                  ? ` (${detail.subscription.snapshot?.plan_name ?? detail.subscription.snapshot?.name ?? 'Plan'}, ${detail.subscription.status}, currently ends ${fmtDate(detail.subscription.expires_on)})`
                                  : ' (no subscription recorded)'}
                                {' '}across its {detail.usage.branchCount} branch(es).
                              </p>
                              <div className="gv-field">
                                <label>Days to add</label>
                                <NumericInput kind="count" label="Days to add" min={1} max={366} value={extendDays} onChange={(e) => setExtendDays(e.target.value)} placeholder="e.g. 30" />
                              </div>
                              <div className="gv-field">
                                <label>Reason (recorded in the audit log)</label>
                                <input value={extendReason} onChange={(e) => setExtendReason(e.target.value)} placeholder="e.g. Goodwill extension" />
                              </div>
                              <div className="gv-dialog-actions">
                                <ActionButton action="cancel" onClick={() => setExtendOpen(false)}>
                                  Cancel
                                </ActionButton>
                                <ActionButton
                                  action="extend"
                                  disabled={manageBusy || !Number.isInteger(Number(extendDays)) || Number(extendDays) < 1 || Number(extendDays) > 366}
                                  onClick={() => void doExtend()}
                                >
                                  {manageBusy ? <><VaultWheel size="sm" /> Extending…</> : 'Extend subscription'}
                                </ActionButton>
                              </div>
                            </ConfirmDialog>
                          )}
                        </div>

                        <h4 style={{ margin: '1rem 0 0.25rem' }}>Cancel company</h4>
                        <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', flexWrap: 'wrap' }}>
                          <button
                            className="gv-btn-secondary"
                            onClick={() => setCancelOpen(true)}
                            disabled={manageBusy}
                            style={{ color: 'var(--gv-danger)', borderColor: 'var(--gv-danger)' }}
                          >
                            Cancel company
                          </button>
                          {cancelOpen && (
                            <InlineDeleteConfirm
                              title="Cancel company"
                              impact={`Cancel ${detail.company.name} — its ${detail.usage.branchCount} branch subscription(s) are cancelled. Reactivating will not revive a cancelled subscription.`}
                              reason={cancelReason}
                              onReasonChange={setCancelReason}
                              onConfirm={() => void doCancel()}
                              onCancel={() => setCancelOpen(false)}
                              busy={manageBusy}
                              confirmLabel="Cancel company"
                              busyLabel="Cancelling…"
                              reasonLabel="Reason for cancelling (required, recorded in the audit log)"
                              reasonPlaceholder="e.g. Customer closed the business"
                            />
                          )}
                        </div>
                          </>
                        )}
                      </>
                    )}
        </DetailsDialog>
      )}
    </div>
  );
}
