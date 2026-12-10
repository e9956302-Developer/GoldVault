'use client';
import { Fragment, useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';
import { RecordTabs, type RecordTabKey } from '@/components/record-tabs';
import {
  ACTION_COLORS, ActionButton, ActionStack, ConfirmAction, ConfirmDialog, DeletedBadge, DetailsRow,
  IconEye, IconPencil, IconRestore, IconTrash, InlineDeleteConfirm, ListEmpty, ListLoading,
  ShowDeletedToggle, StatusSwitch, ToneBadge, useEscapeClose,
} from '@/components/record-actions';

interface Company {
  id: string;
  name: string;
  status: string;
  created_at: string;
  branch_count: string;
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
  owners: DetailOwner[];
  modules: string[];
  usage: { branchCount: number; branchLimit: number | null; employeeCount: number; employeeLimit: number | null };
}

function fmtDate(v: string | null | undefined): string {
  if (!v) return '—';
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleDateString();
}

// SaaS Admin portal — Companies (spec section 16). The platform admin creates
// a tenant company (with its first branch and Owner admin account) and grants
// the modules in its subscription. Access is enforced server-side
// (platform-only endpoints); this page is simply the working surface.
/** Owner password reset (lockout recovery from the SaaS side).
 *  Opens in the confirmation pop-up window (rule 14). */
function OwnerReset({ companyId, owner }: { companyId: string; owner: DetailOwner }) {
  const [open, setOpen] = useState(false);
  const [pw, setPw] = useState('');
  const [totp, setTotp] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState('');
  const [error, setError] = useState('');

  async function submit() {
    setBusy(true); setError('');
    try {
      const res = await api<{ sessionsRevoked: number }>(
        `/admin/companies/${companyId}/owners/${owner.id}/reset-password`,
        { method: 'POST', body: JSON.stringify({ newPassword: pw, resetTotp: totp }) },
      );
      setDone(`Password reset. The owner signs in with the new password${totp ? ' and re-enrols their authenticator' : ''}. ${res.sessionsRevoked} live session(s) were signed out.`);
      setOpen(false); setPw('');
    } catch (err: any) { setError(err.message); } finally { setBusy(false); }
  }

  if (done) return <span className="gv-muted"> · {done}</span>;
  if (!open) return <> · <button type="button" className="gv-btn-secondary" onClick={() => setOpen(true)}>Reset password</button></>;
  return (
    <ConfirmDialog title={`Reset password — ${owner.full_name}`} onCancel={() => setOpen(false)}>
      <p style={{ margin: '0 0 0.7rem' }}>
        Set a new password for {owner.full_name}{owner.login_email ? ` (${owner.login_email})` : ''}. All live sessions for this owner are signed out.
      </p>
      <input
        type="password"
        minLength={8}
        placeholder="New password (min 8)"
        aria-label={`New password for ${owner.full_name}`}
        value={pw}
        onChange={(e) => setPw(e.target.value)}
        style={{ width: '100%', marginBottom: '0.45rem' }}
      />
      <label style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', marginBottom: '0.9rem' }}>
        <input type="checkbox" checked={totp} onChange={(e) => setTotp(e.target.checked)} /> also reset authenticator (TOTP)
      </label>
      {error && <p className="gv-error" style={{ margin: '0 0 0.7rem' }}>{error}</p>}
      <div style={{ display: 'flex', gap: '0.6rem', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
        <ActionButton color={ACTION_COLORS.cancel} onClick={() => setOpen(false)}>
          Cancel
        </ActionButton>
        <ActionButton color={ACTION_COLORS.confirm} disabled={busy || pw.length < 8} onClick={() => void submit()}>
          {busy ? 'Resetting…' : 'Confirm reset'}
        </ActionButton>
      </div>
    </ConfirmDialog>
  );
}

export default function AdminCompaniesPage() {
  const [tab, setTab] = useState<RecordTabKey>('existing');
  const [companies, setCompanies] = useState<Company[] | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // create form
  const [form, setForm] = useState({ name: '', branchName: '', branchCode: '', adminName: '', adminEmail: '', adminPassword: '', planId: '' });
  const [creating, setCreating] = useState(false);
  const [plans, setPlans] = useState<{ id: string; name: string; duration_months: number; price: string; is_active: boolean }[]>([]);

  // Existing table (owner, 10 Dec 2026): Show-deleted view, inline delete
  // confirmation, Edit tab. Module/page access is granted only through the
  // Plans page — there is no per-company module editor here any more.
  const [showDeleted, setShowDeleted] = useState(false);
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
  const [overrideValue, setOverrideValue] = useState('');
  const [overrideReason, setOverrideReason] = useState('');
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
  const pager = useRecordPager(shownCompanies ?? [], (c) => [
    c.name, c.status, `${c.branch_count} branches`, new Date(c.created_at).toLocaleDateString(),
    c.delete_reason ?? '',
  ].join(' '));

  function set<K extends keyof typeof form>(key: K, value: string) {
    setForm((f) => ({ ...f, [key]: value }));
  }

  async function createCompany(e: React.FormEvent) {
    e.preventDefault();
    if (!form.name.trim()) { setError('Company name is required.'); return; }
    if (!form.branchName.trim()) { setError('Branch name is required.'); return; }
    if (!form.branchCode.trim()) { setError('Branch code is required.'); return; }
    if (!form.adminName.trim()) { setError('Admin name is required.'); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.adminEmail.trim())) { setError('Admin email must be a valid email address.'); return; }
    if (!form.planId) { setError('Select a subscription plan — module and page access is granted through the plan.'); return; }
    setCreating(true);
    setError('');
    setNotice('');
    try {
      const res = await api<{ companyId: string; subscription?: { status: string; periodEnds: string; invoiceNo: string | null } }>('/admin/companies', {
        method: 'POST',
        body: JSON.stringify({ ...form, planId: form.planId || undefined }),
      });
      setNotice(
        res.subscription
          ? `Company “${form.name}” created on its plan — modules and pages granted from the plan, subscription ${res.subscription.status} until ${res.subscription.periodEnds}` +
            `${res.subscription.invoiceNo ? `, invoice ${res.subscription.invoiceNo} raised` : ''}. Its admin can now sign in with ${form.adminEmail} ` +
            `and the password you set (authenticator setup on first login).`
          : `Company “${form.name}” created. Its admin can now sign in with ${form.adminEmail} and the password you set ` +
            `(they will be asked to set up an authenticator app on first login).`,
      );
      setForm({ name: '', branchName: '', branchCode: '', adminName: '', adminEmail: '', adminPassword: '', planId: '' });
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
    setOverrideValue(d.subscription?.branch_limit_override != null ? String(d.subscription.branch_limit_override) : '');
    setSuspendReason('');
    setOverrideReason('');
    setSuspendOpen(false);
    setReactivateOpen(false);
    setCancelOpen(false);
    setExtendOpen(false);
  }

  async function openManage(companyId: string) {
    if (manageId === companyId) { setManageId(null); setDetail(null); return; }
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

  async function saveOverride(e: React.FormEvent) {
    e.preventDefault();
    if (!manageId || !overrideReason.trim()) return;
    const parsed = overrideValue.trim() === '' ? null : Number.parseInt(overrideValue, 10);
    if (parsed !== null && (Number.isNaN(parsed) || parsed < 0)) {
      setError('Branch limit override must be a whole number, or blank to use the plan default.');
      return;
    }
    setManageBusy(true);
    setError('');
    setNotice('');
    try {
      await api(`/admin/companies/${manageId}/overrides`, {
        method: 'PATCH',
        body: JSON.stringify({ branchLimitOverride: parsed, reason: overrideReason.trim() }),
      });
      setNotice(parsed === null ? 'Branch limit override cleared — the plan limit applies again.' : `Branch limit override set to ${parsed}.`);
      await load();
      await refreshManage();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setManageBusy(false);
    }
  }

  async function openEdit(companyId: string) {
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
      setNotice(`Company “${company.name}” restored.`);
      await load();
      await loadDeleted();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setManageBusy(false);
    }
  }

  // Confirmatory actions open pop-up windows (rule 14) which handle
  // their own Escape; only the Details expansion needs this hook.
  useEscapeClose(manageId !== null, () => {
    setManageId(null);
    setDetail(null);
  });

  const moduleName = (key: string) => registry.find((m) => m.module_key === key)?.display_name ?? key;

  return (
    <div>
      <h1 style={{ marginTop: 0 }}>Companies</h1>

      {error && <p className="gv-error">{error}</p>}
      {notice && <p style={{ color: 'var(--gv-accent)', margin: '0.5rem 0' }}>{notice}</p>}

      <RecordTabs
        createLabel={editingCompanyId ? 'Edit Company' : 'Create New Company'}
        existingLabel={`Existing Companies${shownCompanies ? ` (${shownCompanies.length})` : ''}`}
        active={tab}
        onChange={setTab}
      />

      {tab === 'create' && !editingCompanyId && (
      <div className="gv-card" style={{ padding: '1rem', marginBottom: '1.25rem' }}>
        <form onSubmit={createCompany}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(16rem, 100%), 1fr))', gap: '0 1rem' }}>
            <div className="gv-field">
              <label>Company name</label>
              <input required value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="e.g. Test Jewellers" />
            </div>
            <div className="gv-field">
              <label>First branch name</label>
              <input required value={form.branchName} onChange={(e) => set('branchName', e.target.value)} placeholder="e.g. Main Branch" />
            </div>
            <div className="gv-field">
              <label>Branch code</label>
              <input required value={form.branchCode} onChange={(e) => set('branchCode', e.target.value)} placeholder="e.g. MB" />
            </div>
            <div className="gv-field">
              <label>Admin (Owner) full name</label>
              <input required value={form.adminName} onChange={(e) => set('adminName', e.target.value)} placeholder="e.g. Test Owner" />
            </div>
            <div className="gv-field">
              <label>Admin email (their login)</label>
              <input required type="email" value={form.adminEmail} onChange={(e) => set('adminEmail', e.target.value)} placeholder="owner@example.com" />
            </div>
            <div className="gv-field">
              <label>Admin password (min 8 characters)</label>
              <input required type="password" minLength={8} value={form.adminPassword} onChange={(e) => set('adminPassword', e.target.value)} />
            </div>
            <div className="gv-field">
              <label>Subscription plan</label>
              <select required value={form.planId} onChange={(e) => set('planId', e.target.value)}>
                <option value="">Select a plan</option>
                {plans.map((p) => (
                  <option key={p.id} value={p.id}>{p.name} — {p.duration_months} month(s), Rs {Number(p.price).toLocaleString()}</option>
                ))}
              </select>
              {(() => { const sel = plans.find((p) => p.id === form.planId); return sel?.name === 'Basic — Option 1'
                ? <p className="gv-muted" style={{ margin: '0.35rem 0 0' }}>For bullion &amp; casting counters — Gold Cast and Gold/Cash, without Jewellery Orders.</p>
                : sel?.name === 'Basic — Option 2'
                ? <p className="gv-muted" style={{ margin: '0.35rem 0 0' }}>For jewellery retail — Jewellery Orders and tagged stock, without Gold Cast.</p>
                : null; })()}
            </div>
          </div>
          <button className="gv-btn" type="submit" disabled={creating} style={{ width: 'auto' }}>
            {creating ? 'Creating…' : 'Create company'}
          </button>
        </form>
      </div>
      )}

      {tab === 'create' && editingCompanyId && (
      <div className="gv-card" style={{ padding: '1rem', marginBottom: '1.25rem' }}>
        <form onSubmit={saveBranding}>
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
              {manageBusy ? 'Saving…' : 'Save company details'}
            </button>
            <button type="button" className="gv-btn-secondary" onClick={cancelEdit}>Cancel edit</button>
          </div>
        </form>
      </div>
      )}

      {tab === 'existing' && (
      <>
      <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap', marginBottom: '1rem' }}>
        <h3 style={{ margin: 0 }}>{showDeleted ? 'Deleted Companies' : 'Existing Companies'}</h3>
        <span style={{ flex: 1 }} />
        <ShowDeletedToggle
          showDeleted={showDeleted}
          noun="companies"
          onToggle={() => {
            setShowDeleted((value) => !value);
            setManageId(null);
            setDetail(null);
            setDeletingId(null);
            setToggleId(null);
            setReactivateId(null);
            setRestoreId(null);
          }}
        />
      </div>
      {shownCompanies === null && <ListLoading />}
      {shownCompanies !== null && shownCompanies.length === 0 && (
        <ListEmpty>{showDeleted ? 'No deleted companies.' : 'No companies yet.'}</ListEmpty>
      )}
      {shownCompanies !== null && shownCompanies.length > 0 && (
        <>
          <RecordPagerBar pager={pager} noun="companies" />
          <div className="gv-table-wrap">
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
                      <td className="gv-num">{c.branch_count}</td>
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
                            <ActionButton color={ACTION_COLORS.details} onClick={() => void openManage(c.id)}>
                              <IconEye />
                              {manageId === c.id ? 'Close' : 'Details'}
                            </ActionButton>
                            {!showDeleted && (
                              <>
                                <ActionButton color={ACTION_COLORS.edit} onClick={() => void openEdit(c.id)}>
                                  <IconPencil />
                                  Edit
                                </ActionButton>
                                <ActionButton color={ACTION_COLORS.delete} onClick={() => { setDeletingId(c.id); setDeleteReason(''); }}>
                                  <IconTrash />
                                  Delete
                                </ActionButton>
                              </>
                            )}
                            {showDeleted && (
                              <ActionButton color={ACTION_COLORS.restore} disabled={manageBusy} onClick={() => setRestoreId(c.id)}>
                                <IconRestore />
                                Restore
                              </ActionButton>
                            )}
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
                            confirmColor={ACTION_COLORS.restore}
                            busy={manageBusy}
                            onConfirm={() => void doRestoreCompany(c)}
                            onCancel={() => setRestoreId(null)}
                          />
                        )}
                      </td>
                    </tr>
                    {manageId === c.id && (
                      <DetailsRow colSpan={5}>
                        {!detail && <p className="gv-muted" style={{ margin: 0 }}>Loading company detail…</p>}
                        {detail && detail.company.id === c.id && (
                          <>
                            <div style={{ display: 'flex', gap: '0.5rem 1.25rem', flexWrap: 'wrap' }}>
                              <span>
                                <span className="gv-muted">Subscription: </span>
                                {detail.subscription ? (
                                  <>
                                    {detail.subscription.snapshot?.plan_name ?? detail.subscription.snapshot?.name ?? 'Plan'}
                                    {' · '}{detail.subscription.status}
                                    {' · '}{fmtDate(detail.subscription.starts_on)} → {fmtDate(detail.subscription.expires_on)}
                                  </>
                                ) : 'none yet'}
                              </span>
                              <span>
                                <span className="gv-muted">Branches: </span>
                                {detail.usage.branchCount}
                                {detail.usage.branchLimit !== null ? ` of ${detail.usage.branchLimit}` : ' (no limit recorded)'}
                              </span>
                              <span>
                                <span className="gv-muted">Employees: </span>
                                {detail.usage.employeeCount}
                                {detail.usage.employeeLimit !== null ? ` of ${detail.usage.employeeLimit}` : ' (no limit recorded)'}
                              </span>
                              {detail.company.code && (
                                <span><span className="gv-muted">Company code: </span>{detail.company.code}</span>
                              )}
                              {showDeleted && c.delete_reason && (
                                <span><span className="gv-muted">Delete reason: </span>{c.delete_reason}</span>
                              )}
                            </div>

                            <h4 style={{ margin: '1rem 0 0.25rem' }}>Branches &amp; their subscriptions</h4>
                            {detail.branches.length === 0 && <p className="gv-muted">No branches.</p>}
                            {detail.branches.length > 0 && (
                              <div className="gv-table-wrap">
                                <table className="gv-table" style={{ width: '100%' }}>
                                  <thead>
                                    <tr><th>Branch</th><th>Status</th><th>Subscription</th><th>Current period ends</th><th>Trial ends</th></tr>
                                  </thead>
                                  <tbody>
                                    {detail.branches.map((b) => (
                                      <tr key={b.id}>
                                        <td>
                                          <strong>{b.name}</strong>
                                          <br />
                                          <span className="gv-muted">{b.code}</span>
                                        </td>
                                        <td>
                                          {b.is_active
                                            ? <ToneBadge tone="ok">Active</ToneBadge>
                                            : <ToneBadge tone="muted">Inactive</ToneBadge>}
                                          {' '}
                                          {b.is_opened
                                            ? <ToneBadge tone="ok">Opened</ToneBadge>
                                            : <ToneBadge tone="muted">Not opened</ToneBadge>}
                                        </td>
                                        <td>{b.subscription ? b.subscription.status : <span className="gv-muted">none</span>}</td>
                                        <td>{b.subscription ? fmtDate(b.subscription.current_period_end) : '—'}</td>
                                        <td>{b.subscription?.trial_ends_on ? fmtDate(b.subscription.trial_ends_on) : '—'}</td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            )}

                            <h4 style={{ margin: '1rem 0 0.25rem' }}>Admin (Owner) accounts</h4>
                            {detail.owners.length === 0 && <p className="gv-muted">No Owner accounts.</p>}
                            {detail.owners.length > 0 && (
                              <div className="gv-table-wrap">
                                <table className="gv-table" style={{ width: '100%' }}>
                                  <thead>
                                    <tr><th>Owner</th><th>Status</th><th>Action</th></tr>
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
                                        <td>
                                          <OwnerReset companyId={detail.company.id} owner={o} />
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            )}

                            <h4 style={{ margin: '1rem 0 0.25rem' }}>Plan access</h4>
                            {detail.subscription ? (
                              <>
                                <p style={{ margin: '0.25rem 0' }}>
                                  {detail.subscription.snapshot?.plan_name ?? detail.subscription.snapshot?.name ?? 'Plan'}
                                  {' — '}{(detail.subscription.snapshot?.modules ?? detail.modules).length} module(s)
                                </p>
                                <div style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap' }}>
                                  {(detail.subscription.snapshot?.modules ?? detail.modules).map((key: string) => (
                                    <span
                                      key={key}
                                      style={{
                                        border: '1px solid var(--gv-line)',
                                        borderRadius: '999px',
                                        padding: '0.1rem 0.55rem',
                                        fontSize: '0.85rem',
                                        opacity: detail.modules.includes(key) ? 1 : 0.55,
                                      }}
                                    >
                                      {moduleName(key)}{detail.modules.includes(key) ? '' : ' — not included'}
                                    </span>
                                  ))}
                                </div>
                                {(detail.subscription.snapshot?.modules ?? []).some((key: string) => !detail.modules.includes(key)) && (
                                  <p className="gv-muted" style={{ margin: '0.35rem 0 0' }}>
                                    Access is narrower than the plan (set before plan-only access) and is unchanged.
                                  </p>
                                )}
                              </>
                            ) : (
                              <p className="gv-muted" style={{ margin: '0.25rem 0' }}>No plan assigned.</p>
                            )}

                            {!showDeleted && (
                              <>
                            <h4 style={{ margin: '1rem 0 0.25rem' }}>Branch limit override</h4>
                            <form onSubmit={saveOverride}>
                              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(16rem, 100%), 1fr))', gap: '0 1rem' }}>
                                <div className="gv-field">
                                  <label>Branch limit override (blank = plan default{detail.subscription?.branch_limit_override != null ? `; currently ${detail.subscription.branch_limit_override}` : ''})</label>
                                  <input type="number" min={0} step={1} value={overrideValue} onChange={(e) => setOverrideValue(e.target.value)} placeholder="Plan default" />
                                </div>
                                <div className="gv-field">
                                  <label>Reason (required, recorded in the audit log)</label>
                                  <input required value={overrideReason} onChange={(e) => setOverrideReason(e.target.value)} placeholder="e.g. Second shop opening approved" />
                                </div>
                              </div>
                              <button className="gv-btn-secondary" type="submit" disabled={manageBusy || !detail.subscription}>
                                Save override
                              </button>
                              {!detail.subscription && <span className="gv-muted" style={{ marginLeft: '0.5rem' }}>Available once the company has a subscription.</span>}
                            </form>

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
                                    <input type="number" min={1} max={366} step={1} value={extendDays} onChange={(e) => setExtendDays(e.target.value)} placeholder="e.g. 30" />
                                  </div>
                                  <div className="gv-field">
                                    <label>Reason (recorded in the audit log)</label>
                                    <input value={extendReason} onChange={(e) => setExtendReason(e.target.value)} placeholder="e.g. Goodwill extension" />
                                  </div>
                                  <div style={{ display: 'flex', gap: '0.6rem', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                                    <ActionButton color={ACTION_COLORS.cancel} onClick={() => setExtendOpen(false)}>
                                      Cancel
                                    </ActionButton>
                                    <ActionButton
                                      color={ACTION_COLORS.confirm}
                                      disabled={manageBusy || !Number.isInteger(Number(extendDays)) || Number(extendDays) < 1 || Number(extendDays) > 366}
                                      onClick={() => void doExtend()}
                                    >
                                      {manageBusy ? 'Extending…' : 'Extend subscription'}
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
    </div>
  );
}
