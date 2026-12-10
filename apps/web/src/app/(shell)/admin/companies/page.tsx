'use client';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';
import { RecordTabs, type RecordTabKey } from '@/components/record-tabs';

interface Company {
  id: string;
  name: string;
  status: string;
  created_at: string;
  branch_count: string;
}

interface ModuleGrant {
  module_key: string;
  display_name: string;
  granted: boolean;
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
/** Inline Owner password reset (lockout recovery from the SaaS side).
 *  Two-step inline confirm, no modal — per the admin UI rules. */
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
    <span style={{ display: 'inline-flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap', marginLeft: '0.5rem' }}>
      <input type="password" minLength={8} placeholder="New password (min 8)" value={pw} onChange={(e) => setPw(e.target.value)} style={{ width: '13rem' }} />
      <label className="gv-muted" style={{ display: 'inline-flex', gap: '0.25rem', alignItems: 'center' }}>
        <input type="checkbox" checked={totp} onChange={(e) => setTotp(e.target.checked)} /> also reset authenticator (TOTP)
      </label>
      <button type="button" disabled={busy || pw.length < 8} onClick={submit}>{busy ? 'Resetting…' : 'Confirm reset'}</button>
      <button type="button" className="gv-btn-secondary" onClick={() => setOpen(false)}>Cancel</button>
      {error && <span className="gv-error">{error}</span>}
    </span>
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

  // module editor
  const [editingId, setEditingId] = useState<string | null>(null);
  const [grants, setGrants] = useState<ModuleGrant[] | null>(null);
  const [savingModules, setSavingModules] = useState(false);

  // manage panel (company lifecycle: detail, branding, suspend, overrides)
  const [manageId, setManageId] = useState<string | null>(null);
  const [detail, setDetail] = useState<CompanyDetail | null>(null);
  const [brandForm, setBrandForm] = useState({ name: '', code: '', softwareName: '', tagline: '', receiptFooter: '' });
  const [suspendReason, setSuspendReason] = useState('');
  const [cancelReason, setCancelReason] = useState('');
  const [extendDays, setExtendDays] = useState('');
  const [extendReason, setExtendReason] = useState('');
  const [overrideValue, setOverrideValue] = useState('');
  const [overrideReason, setOverrideReason] = useState('');
  const [manageBusy, setManageBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setCompanies(await api<Company[]>('/admin/companies'));
      try {
        const ps = await api<any[]>('/admin/plans');
        setPlans(ps.filter((p) => p.is_active));
      } catch { /* plans are optional at onboarding; the picker just stays empty */ }
    } catch (err: any) {
      setError(err.message);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const pager = useRecordPager(companies ?? [], (c) => [
    c.name, c.status, `${c.branch_count} branches`, new Date(c.created_at).toLocaleDateString(),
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
          ? `Company “${form.name}” created on its plan — modules granted from the plan, subscription ${res.subscription.status} until ${res.subscription.periodEnds}` +
            `${res.subscription.invoiceNo ? `, invoice ${res.subscription.invoiceNo} raised` : ''}. Its admin can now sign in with ${form.adminEmail} ` +
            `and the password you set (authenticator setup on first login).`
          : `Company “${form.name}” created. Its admin can now sign in with ${form.adminEmail} and the password you set ` +
            `(they will be asked to set up an authenticator app on first login). Next: grant the company its modules below.`,
      );
      setForm({ name: '', branchName: '', branchCode: '', adminName: '', adminEmail: '', adminPassword: '', planId: '' });
      await load();
      if (!res.subscription) {
        // No plan: the module-grant panel is the next step, and it lives
        // in the Existing tab — switch there so it is actually visible.
        openModules(res.companyId);
        setTab('existing');
      }
    } catch (err: any) {
      setError(err.message);
    } finally {
      setCreating(false);
    }
  }

  async function openModules(companyId: string) {
    if (editingId === companyId) { setEditingId(null); setGrants(null); return; }
    setEditingId(companyId);
    setGrants(null);
    setError('');
    try {
      setGrants(await api<ModuleGrant[]>(`/admin/companies/${companyId}/modules`));
    } catch (err: any) {
      setError(err.message);
    }
  }

  function toggleGrant(key: string) {
    setGrants((g) => (g ? g.map((m) => (m.module_key === key ? { ...m, granted: !m.granted } : m)) : g));
  }

  async function saveModules() {
    if (!editingId || !grants) return;
    setSavingModules(true);
    setError('');
    try {
      await api(`/admin/companies/${editingId}/modules`, {
        method: 'POST',
        body: JSON.stringify({ modules: grants.filter((m) => m.granted).map((m) => m.module_key) }),
      });
      setNotice('Module grants saved.');
      setEditingId(null);
      setGrants(null);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSavingModules(false);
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
      setNotice('Company reactivated.');
      await load();
      await refreshManage();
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

  return (
    <div>
      <h1 style={{ marginTop: 0 }}>Companies</h1>

      {error && <p className="gv-error">{error}</p>}
      {notice && <p style={{ color: 'var(--gv-accent)', margin: '0.5rem 0' }}>{notice}</p>}

      <RecordTabs
        createLabel="Create New Company"
        existingLabel={`Existing Companies${companies ? ` (${companies.length})` : ''}`}
        active={tab}
        onChange={setTab}
      />

      {tab === 'create' && (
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
              <label>Subscription plan (optional)</label>
              <select value={form.planId} onChange={(e) => set('planId', e.target.value)}>
                <option value="">No plan — grant modules manually</option>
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

      {tab === 'existing' && (
      <>
      {!companies && <p className="gv-muted">Loading…</p>}
      {companies && companies.length === 0 && <p className="gv-muted">No companies yet.</p>}
      {companies && companies.length > 0 && <RecordPagerBar pager={pager} noun="companies" />}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
        {pager.pageRows.map((c) => (
          <div key={c.id} className="gv-card" style={{ padding: '1rem' }}>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: '0.75rem', flexWrap: 'wrap' }}>
              <strong>{c.name}</strong>
              <span className="gv-muted">{c.status}</span>
              <span className="gv-muted">{c.branch_count} branch(es)</span>
              <span className="gv-muted">since {new Date(c.created_at).toLocaleDateString()}</span>
              <span style={{ flex: 1 }} />
              <button className="gv-btn-secondary" onClick={() => openManage(c.id)}>
                {manageId === c.id ? 'Close manage' : 'Manage'}
              </button>
              <button className="gv-btn-secondary" onClick={() => openModules(c.id)}>
                {editingId === c.id ? 'Close modules' : 'Modules'}
              </button>
            </div>
            {editingId === c.id && (
              <div style={{ marginTop: '0.75rem' }}>
                {!grants && <p className="gv-muted">Loading modules…</p>}
                {grants && (
                  <>
                    <div style={{ display: 'flex', gap: '0.5rem', marginBottom: '0.5rem', flexWrap: 'wrap' }}>
                      <button type="button" className="gv-btn-secondary" onClick={() => setGrants(grants.map((m) => ({ ...m, granted: true })))}>Select all</button>
                      <button type="button" className="gv-btn-secondary" onClick={() => setGrants(grants.map((m) => ({ ...m, granted: false })))}>Clear all</button>
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(13rem, 100%), 1fr))', gap: '0.35rem 1rem' }}>
                      {grants.map((m) => (
                        <label key={m.module_key} style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', cursor: 'pointer' }}>
                          <input type="checkbox" checked={m.granted} onChange={() => toggleGrant(m.module_key)} />
                          {m.display_name}
                        </label>
                      ))}
                    </div>
                    <button className="gv-btn" onClick={saveModules} disabled={savingModules} style={{ width: 'auto', marginTop: '0.75rem' }}>
                      {savingModules ? 'Saving…' : 'Save module grants'}
                    </button>
                  </>
                )}
              </div>
            )}
            {manageId === c.id && (
              <div style={{ marginTop: '0.75rem', borderTop: '1px solid var(--gv-line)', paddingTop: '0.75rem' }}>
                {!detail && <p className="gv-muted">Loading company detail…</p>}
                {detail && (
                  <>
                    <div style={{ display: 'flex', gap: '1.5rem', flexWrap: 'wrap', marginBottom: '0.75rem' }}>
                      <span>
                        <strong>Subscription:</strong>{' '}
                        {detail.subscription ? (
                          <>
                            {detail.subscription.status} · {fmtDate(detail.subscription.starts_on)} → {fmtDate(detail.subscription.expires_on)}
                            {detail.subscription.snapshot?.plan_name ?? detail.subscription.snapshot?.name
                              ? ` · ${detail.subscription.snapshot.plan_name ?? detail.subscription.snapshot.name}`
                              : ''}
                          </>
                        ) : (
                          <span className="gv-muted">none yet</span>
                        )}
                      </span>
                      <span>
                        <strong>Branches:</strong> {detail.usage.branchCount}
                        {detail.usage.branchLimit !== null ? ` of ${detail.usage.branchLimit}` : ' (no limit recorded)'}
                      </span>
                      <span>
                        <strong>Employees:</strong> {detail.usage.employeeCount}
                        {detail.usage.employeeLimit !== null ? ` of ${detail.usage.employeeLimit}` : ' (no limit recorded)'}
                      </span>
                    </div>

                    <h4 style={{ margin: '0.5rem 0 0.25rem' }}>Branches &amp; their subscriptions</h4>
                    {detail.branches.length === 0 && <p className="gv-muted">No branches.</p>}
                    <ul style={{ margin: '0.25rem 0 0.75rem', paddingLeft: '1.25rem' }}>
                      {detail.branches.map((b) => (
                        <li key={b.id}>
                          {b.name} <span className="gv-muted">({b.code})</span>
                          {!b.is_active && <span className="gv-muted"> · inactive</span>}
                          {b.subscription ? (
                            <span className="gv-muted">
                              {' '}· subscription {b.subscription.status}, current period ends {fmtDate(b.subscription.current_period_end)}
                              {b.subscription.trial_ends_on ? `, trial ends ${fmtDate(b.subscription.trial_ends_on)}` : ''}
                            </span>
                          ) : (
                            <span className="gv-muted"> · no branch subscription</span>
                          )}
                        </li>
                      ))}
                    </ul>

                    <h4 style={{ margin: '0.5rem 0 0.25rem' }}>Admin (Owner) accounts</h4>
                    {detail.owners.length === 0 && <p className="gv-muted">No Owner accounts.</p>}
                    <ul style={{ margin: '0.25rem 0 0.75rem', paddingLeft: '1.25rem' }}>
                      {detail.owners.map((o) => (
                        <li key={o.id}>
                          {o.full_name} <span className="gv-muted">{o.login_email ?? ''}{o.is_active ? '' : ' · inactive'}</span>
                          <OwnerReset companyId={detail.company.id} owner={o} />
                        </li>
                      ))}
                    </ul>

                    <h4 style={{ margin: '0.75rem 0 0.25rem' }}>Company name &amp; branding</h4>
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
                      <button className="gv-btn" type="submit" disabled={manageBusy} style={{ width: 'auto' }}>
                        {manageBusy ? 'Saving…' : 'Save company details'}
                      </button>
                    </form>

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
                        <button className="gv-btn" onClick={doReactivate} disabled={manageBusy} style={{ width: 'auto' }}>
                          Reactivate company
                        </button>
                      </div>
                    ) : (
                      <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'flex-end', flexWrap: 'wrap' }}>
                        <div className="gv-field" style={{ flex: '1 1 16rem', marginBottom: 0 }}>
                          <label>Reason for suspending (required, recorded in the audit log)</label>
                          <input value={suspendReason} onChange={(e) => setSuspendReason(e.target.value)} placeholder="e.g. Payment overdue" />
                        </div>
                        <button
                          className="gv-btn-secondary"
                          onClick={doSuspend}
                          disabled={manageBusy || suspendReason.trim().length < 3}
                          style={{ color: 'var(--gv-danger)', borderColor: 'var(--gv-danger)' }}
                        >
                          Suspend company
                        </button>
                      </div>
                    )}

                    <h4 style={{ margin: '1rem 0 0.25rem' }}>Extend subscription</h4>
                    <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'flex-end', flexWrap: 'wrap' }}>
                      <div className="gv-field" style={{ flex: '0 1 10rem', marginBottom: 0 }}>
                        <label>Days to add</label>
                        <input type="number" min={1} max={366} step={1} value={extendDays} onChange={(e) => setExtendDays(e.target.value)} placeholder="e.g. 30" />
                      </div>
                      <div className="gv-field" style={{ flex: '1 1 16rem', marginBottom: 0 }}>
                        <label>Reason (recorded in the audit log)</label>
                        <input value={extendReason} onChange={(e) => setExtendReason(e.target.value)} placeholder="e.g. Goodwill extension" />
                      </div>
                      <button className="gv-btn-secondary" onClick={doExtend} disabled={manageBusy || !extendDays}>
                        Extend subscription
                      </button>
                    </div>

                    <h4 style={{ margin: '1rem 0 0.25rem' }}>Cancel company</h4>
                    <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'flex-end', flexWrap: 'wrap' }}>
                      <div className="gv-field" style={{ flex: '1 1 16rem', marginBottom: 0 }}>
                        <label>Reason for cancelling (required, recorded in the audit log)</label>
                        <input value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} placeholder="e.g. Customer closed the business" />
                      </div>
                      <button
                        className="gv-btn-secondary"
                        onClick={doCancel}
                        disabled={manageBusy || cancelReason.trim().length < 3}
                        style={{ color: 'var(--gv-danger)', borderColor: 'var(--gv-danger)' }}
                      >
                        Cancel company
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        ))}
      </div>
      </>
      )}
    </div>
  );
}
