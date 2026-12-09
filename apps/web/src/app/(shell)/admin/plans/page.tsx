'use client';
import { Fragment, useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';
import { ModuleAccessSwitch, type ModuleSwitchState } from '@/components/module-access-switch';

// Module groups for the Plans form and Details view (owner, 9 Dec 2026):
// the module registry itself is a flat list ordered by sort_order; the
// groups are the product's established group names (the same groups the
// plan comparison presents), with modules in registry order inside each
// group. Any registry module not listed here falls into Business so a
// future module is never dropped from the form.
const MODULE_GROUPS: [string, string[]][] = [
  ['Counter & Sales', ['ready_made_sales', 'old_gold_purchase', 'counter_transfer']],
  ['Gold Work', ['gold_cast', 'gold_cast_jewellery', 'jewellery_order', 'jewellery_receive', 'gold_cash', 'gold_conversion', 'melting_refining']],
  ['Workshop & Repairs', ['workshop', 'repair_jobs']],
  ['Parties & Stock', ['party_accounts', 'products', 'inter_branch_transfer', 'stock_conversion']],
  ['People', ['hr_payroll']],
  ['Reports & Printing', ['reports']],
  ['Business', ['expenses', 'photos_attachments', 'crm_reminders', 'sharing']],
];

function groupModules<T extends { module_key: string }>(items: T[]): [string, T[]][] {
  const used = new Set<string>();
  const groups: [string, T[]][] = [];
  for (const [name, keys] of MODULE_GROUPS) {
    const members = items.filter((item) => keys.includes(item.module_key));
    members.forEach((item) => used.add(item.module_key));
    if (members.length > 0) groups.push([name, members]);
  }
  const rest = items.filter((item) => !used.has(item.module_key));
  if (rest.length > 0) {
    const business = groups.find(([name]) => name === 'Business');
    if (business) business[1].push(...rest);
    else groups.push(['Business', rest]);
  }
  return groups;
}

interface RegistryPage {
  page_key: string;
  display_name: string;
  granted_to_company: boolean;
}

interface RegistryModule {
  module_key: string;
  display_name: string;
  sort_order: number;
  granted_to_company: boolean;
  pages?: RegistryPage[];
}

interface PlanPageState {
  page_key: string;
  display_name: string;
  ticked: boolean;
}

interface PlanModuleState {
  module_key: string;
  display_name: string;
  sort_order: number;
  ticked: boolean;
  pages?: PlanPageState[];
}

interface SubscriptionPlan {
  id: string;
  name: string;
  duration_months: number;
  price: string;
  branch_limit: number;
  employee_limit: number | null;
  counter_limit: number | null;
  trial_days: number;
  grace_days: number;
  feature_flags: Record<string, unknown>;
  is_active: boolean;
  created_at: string;
  deleted_at: string | null;
  deleted_by: string | null;
  delete_reason: string | null;
  module_keys: string[];
  page_keys?: string[];
  company_count: number;
  active_branch_count: number;
  modules?: PlanModuleState[];
}

interface PlanForm {
  name: string;
  durationMonths: string;
  price: string;
  branchLimit: string;
  employeeLimit: string;
  counterLimit: string;
  trialDays: string;
  graceDays: string;
  featureFlags: string;
}

const emptyForm: PlanForm = {
  name: '',
  durationMonths: '12',
  price: '',
  branchLimit: '1',
  employeeLimit: '',
  counterLimit: '',
  trialDays: '14',
  graceDays: '7',
  featureFlags: '{}',
};

const controlStyle: React.CSSProperties = {
  padding: '0.55rem 0.7rem',
  border: '1px solid var(--gv-line)',
  borderRadius: 'var(--gv-radius)',
  fontSize: '1rem',
  width: '100%',
  background: 'var(--gv-surface)',
  color: 'var(--gv-ink)',
};

function Badge({ children, tone }: { children: React.ReactNode; tone: 'ok' | 'muted' | 'danger' }) {
  const color = tone === 'ok' ? 'var(--gv-accent)' : tone === 'danger' ? 'var(--gv-danger)' : 'var(--gv-muted)';
  return (
    <span
      style={{
        color,
        border: `1px solid ${color}`,
        borderRadius: '999rem',
        padding: '0.12rem 0.55rem',
        fontSize: '0.8rem',
        lineHeight: 1.3,
        whiteSpace: 'nowrap',
      }}
    >
      {children}
    </span>
  );
}

function formatPrice(price: string) {
  const value = Number(price);
  return Number.isFinite(value)
    ? `Rs ${value.toLocaleString('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    : price;
}

// Colourful action buttons (build standard rule 10): one colour language
// app-wide — Details blue, Edit amber, Delete red, Restore/Confirm green,
// Cancel neutral. Inline SVG icons + text labels, never emoji.
const ACTION_COLORS = {
  details: '#2563eb',
  edit: '#d97706',
  delete: '#dc2626',
  restore: '#16a34a',
  confirm: '#16a34a',
  cancel: '#6b7280',
} as const;

function IconEye() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

function IconPencil() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
      <path d="m15 5 4 4" />
    </svg>
  );
}

function IconTrash() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 6h18" />
      <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
      <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
    </svg>
  );
}

function IconRestore() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
      <path d="M3 3v5h5" />
    </svg>
  );
}

function ActionButton({ color, onClick, disabled, children }: {
  color: string;
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      style={{
        alignItems: 'center',
        gap: '0.35rem',
        background: color,
        color: '#fff',
        border: 'none',
        borderRadius: 'var(--gv-radius)',
        padding: '0.38rem 0.65rem',
        fontSize: '0.85rem',
        lineHeight: 1.2,
        cursor: disabled ? 'default' : 'pointer',
        opacity: disabled ? 0.55 : 1,
        whiteSpace: 'nowrap',
      }}
    >
      {children}
    </button>
  );
}

// SaaS Admin portal — subscription plan templates (spec section 16.2).
// Plans are edited as templates only; companies already on a plan keep the
// snapshot stored on their subscription. The server enforces platform-only
// access, duration values, module keys and delete restrictions.
export default function AdminPlansPage() {
  const [plans, setPlans] = useState<SubscriptionPlan[] | null>(null);
  const [registry, setRegistry] = useState<RegistryModule[]>([]);
  const [showDeleted, setShowDeleted] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [form, setForm] = useState<PlanForm>(emptyForm);
  const [selectedPages, setSelectedPages] = useState<string[]>([]);
  const [featureFlagError, setFeatureFlagError] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [loadingPlanId, setLoadingPlanId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteReason, setDeleteReason] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [busyPlanId, setBusyPlanId] = useState<string | null>(null);
  const [detailsId, setDetailsId] = useState<string | null>(null);
  const [details, setDetails] = useState<SubscriptionPlan | null>(null);
  const [detailsLoadingId, setDetailsLoadingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [planRows, moduleRows] = await Promise.all([
        api<SubscriptionPlan[]>(`/admin/plans${showDeleted ? '?deleted=1' : ''}`),
        api<RegistryModule[]>('/modules'),
      ]);
      setPlans(planRows);
      setRegistry(moduleRows);
    } catch (err: any) {
      setError(err.message);
    }
  }, [showDeleted]);

  useEffect(() => { load(); }, [load]);

  function set<K extends keyof PlanForm>(key: K, value: string) {
    setForm((current) => ({ ...current, [key]: value }));
    if (key === 'featureFlags') setFeatureFlagError('');
  }

  function resetForm() {
    setForm(emptyForm);
    setSelectedPages([]);
    setEditingId(null);
    setFeatureFlagError('');
  }

  function togglePage(key: string) {
    setSelectedPages((current) => (current.includes(key) ? current.filter((item) => item !== key) : [...current, key]));
  }

  async function openEdit(plan: SubscriptionPlan) {
    setLoadingPlanId(plan.id);
    setError('');
    setNotice('');
    try {
      const detail = await api<SubscriptionPlan>(`/admin/plans/${plan.id}`);
      setEditingId(detail.id);
      setForm({
        name: detail.name,
        durationMonths: String(detail.duration_months),
        price: String(detail.price),
        branchLimit: String(detail.branch_limit),
        employeeLimit: detail.employee_limit === null ? '' : String(detail.employee_limit),
        counterLimit: detail.counter_limit === null || detail.counter_limit === undefined ? '' : String(detail.counter_limit),
        trialDays: String(detail.trial_days),
        graceDays: String(detail.grace_days),
        featureFlags: JSON.stringify(detail.feature_flags ?? {}, null, 2),
      });
      setSelectedPages(
        detail.page_keys && detail.page_keys.length > 0
          ? detail.page_keys
          : detail.modules?.flatMap((item) => (item.pages ?? []).filter((page) => page.ticked).map((page) => page.page_key)) ?? [],
      );
      setFeatureFlagError('');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoadingPlanId(null);
    }
  }

  async function submitPlan(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setNotice('');

    let featureFlags: Record<string, unknown>;
    try {
      featureFlags = JSON.parse(form.featureFlags.trim() || '{}');
    } catch {
      setFeatureFlagError('Feature flags must be valid JSON, for example {"crm_whatsapp": true}.');
      return;
    }
    if (featureFlags === null || typeof featureFlags !== 'object' || Array.isArray(featureFlags)) {
      setFeatureFlagError('Feature flags must be a JSON object, not an array or a single value.');
      return;
    }

    if (![1, 2, 6, 12].includes(Number(form.durationMonths))) {
      setError('Duration must be 1, 2, 6 or 12 months.');
      return;
    }
    const price = Number(form.price);
    if (!Number.isFinite(price) || price < 0) {
      setError('Price cannot be negative.');
      return;
    }
    const branchLimit = Number(form.branchLimit);
    if (!Number.isInteger(branchLimit) || branchLimit < 0) {
      setError('Branch limit must be a whole number of 0 or more.');
      return;
    }
    if (form.employeeLimit.trim() !== '') {
      const employeeLimit = Number(form.employeeLimit);
      if (!Number.isInteger(employeeLimit) || employeeLimit < 0) {
        setError('Employee limit must be a whole number of 0 or more.');
        return;
      }
    }

    const payload = {
      name: form.name.trim(),
      durationMonths: Number(form.durationMonths),
      price: Number(form.price),
      branchLimit: Number(form.branchLimit),
      employeeLimit: form.employeeLimit.trim() === '' ? null : Number(form.employeeLimit),
      counterLimit: form.counterLimit.trim() === '' ? null : Number(form.counterLimit),
      trialDays: Number(form.trialDays),
      graceDays: Number(form.graceDays),
      pageKeys: selectedPages,
      featureFlags,
    };

    setSubmitting(true);
    try {
      if (editingId) {
        await api(`/admin/plans/${editingId}`, { method: 'PATCH', body: JSON.stringify(payload) });
        setNotice(`Plan “${payload.name}” updated. Companies already on this plan keep their existing subscription snapshots.`);
      } else {
        await api('/admin/plans', { method: 'POST', body: JSON.stringify(payload) });
        setNotice(`Plan “${payload.name}” created.`);
      }
      resetForm();
      await load();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSubmitting(false);
    }
  }

  async function setPlanActive(plan: SubscriptionPlan) {
    setBusyPlanId(plan.id);
    setError('');
    setNotice('');
    try {
      await api(`/admin/plans/${plan.id}/${plan.is_active ? 'deactivate' : 'activate'}`, { method: 'POST' });
      setNotice(`Plan “${plan.name}” ${plan.is_active ? 'deactivated' : 'activated'}.`);
      await load();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusyPlanId(null);
    }
  }

  async function confirmDelete(plan: SubscriptionPlan) {
    if (deleteReason.trim().length < 3) return;
    setDeleting(true);
    setError('');
    setNotice('');
    try {
      await api(`/admin/plans/${plan.id}`, {
        method: 'DELETE',
        body: JSON.stringify({ reason: deleteReason.trim() }),
      });
      setNotice(`Plan “${plan.name}” deleted.`);
      setDeletingId(null);
      setDeleteReason('');
      if (editingId === plan.id) resetForm();
      await load();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setDeleting(false);
    }
  }

  async function restorePlan(plan: SubscriptionPlan) {
    setBusyPlanId(plan.id);
    setError('');
    setNotice('');
    try {
      await api(`/admin/plans/${plan.id}/restore`, { method: 'POST' });
      setNotice(`Plan “${plan.name}” restored. Switch back to live plans to use it.`);
      await load();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusyPlanId(null);
    }
  }

  const moduleName = (key: string) => registry.find((item) => item.module_key === key)?.display_name ?? key;

  async function toggleDetails(plan: SubscriptionPlan) {
    if (detailsId === plan.id) {
      setDetailsId(null);
      setDetails(null);
      return;
    }
    setDetailsId(plan.id);
    setDetails(null);
    setDetailsLoadingId(plan.id);
    setError('');
    try {
      const detail = await api<SubscriptionPlan>(`/admin/plans/${plan.id}`);
      setDetails(detail);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setDetailsLoadingId(null);
    }
  }

  const allPageKeys = registry.flatMap((item) => (item.pages ?? []).map((page) => page.page_key));
  const totalPages = allPageKeys.length;
  const fullyIncludedCount = registry.filter((item) => {
    const pages = item.pages ?? [];
    return pages.length > 0 && pages.every((page) => selectedPages.includes(page.page_key));
  }).length;
  const fullyIncludedFor = (plan: SubscriptionPlan) => {
    const keys = plan.page_keys ?? [];
    if (keys.length === 0) return plan.module_keys.length;
    return registry.filter((item) => {
      const pages = item.pages ?? [];
      return pages.length > 0 ? pages.every((page) => keys.includes(page.page_key)) : plan.module_keys.includes(item.module_key);
    }).length;
  };

  const pager = useRecordPager(plans ?? [], (p) => [
    p.name, `${p.duration_months} months`, formatPrice(p.price),
    p.deleted_at ? 'Deleted' : p.is_active ? 'Active' : 'Inactive',
    `${p.branch_limit} branches`, p.employee_limit === null ? 'No limit' : `${p.employee_limit} employees`,
    `${p.active_branch_count ?? 0} active branches`,
    p.module_keys.map((key) => moduleName(key)).join(' '),
  ].join(' '));

  return (
    <div>
      <h1 style={{ marginTop: 0 }}>Subscription Plans</h1>
      <p className="gv-muted" style={{ marginTop: '-0.5rem' }}>
        Editing a plan affects future assignments only — existing subscriptions keep their snapshots.
      </p>

      {error && <p className="gv-error">{error}</p>}
      {notice && <p style={{ color: 'var(--gv-accent)', margin: '0.5rem 0' }}>{notice}</p>}

      <div className="gv-card" style={{ padding: '1rem', marginBottom: '1.25rem' }}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: '0.75rem', flexWrap: 'wrap' }}>
          <h3 style={{ marginTop: 0 }}>{editingId ? 'Edit plan template' : 'Create a plan'}</h3>
          {editingId && <Badge tone="muted">Editing</Badge>}
          <span style={{ flex: 1 }} />
          {editingId && (
            <button type="button" className="gv-btn-secondary" onClick={resetForm}>
              Cancel edit
            </button>
          )}
        </div>

        <form onSubmit={submitPlan}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(16rem, 100%), 1fr))', gap: '0 1rem' }}>
            <div className="gv-field">
              <label>Plan name</label>
              <input required value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="e.g. Gold — 12 months" />
            </div>
            <div className="gv-field">
              <label>Duration</label>
              <select value={form.durationMonths} onChange={(e) => set('durationMonths', e.target.value)} style={controlStyle}>
                <option value="1">1 month</option>
                <option value="2">2 months</option>
                <option value="6">6 months</option>
                <option value="12">12 months</option>
              </select>
            </div>
            <div className="gv-field">
              <label>Price (Rs)</label>
              <input required type="number" min="0" step="0.01" value={form.price} onChange={(e) => set('price', e.target.value)} placeholder="e.g. 60000" />
            </div>
            <div className="gv-field">
              <label>Branch limit</label>
              <input required type="number" min="1" step="1" value={form.branchLimit} onChange={(e) => set('branchLimit', e.target.value)} />
            </div>
            <div className="gv-field">
              <label>Employee limit (blank = no limit)</label>
              <input type="number" min="1" step="1" value={form.employeeLimit} onChange={(e) => set('employeeLimit', e.target.value)} />
            </div>
            <div className="gv-field">
              <label>Counter limit per branch (blank = no limit)</label>
              <input type="number" min="1" step="1" value={form.counterLimit} onChange={(e) => set('counterLimit', e.target.value)} />
            </div>
            <div className="gv-field">
              <label>Trial days</label>
              <input required type="number" min="0" step="1" value={form.trialDays} onChange={(e) => set('trialDays', e.target.value)} />
            </div>
            <div className="gv-field">
              <label>Grace days</label>
              <input required type="number" min="0" step="1" value={form.graceDays} onChange={(e) => set('graceDays', e.target.value)} />
            </div>
          </div>

          <div className="gv-field">
            <label>Feature flags (JSON object)</label>
            <textarea
              value={form.featureFlags}
              onChange={(e) => set('featureFlags', e.target.value)}
              rows={5}
              spellCheck={false}
              style={{ ...controlStyle, resize: 'vertical', fontFamily: 'inherit' }}
              placeholder='{"crm_whatsapp": true}'
            />
            {featureFlagError && <p className="gv-error" style={{ margin: 0 }}>{featureFlagError}</p>}
          </div>

          <div style={{ marginBottom: '1rem' }}>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '0.5rem' }}>
              <strong>Pages in this plan</strong>
              <span className="gv-muted">Pages included: {selectedPages.length} of {totalPages} · Modules fully included: {fullyIncludedCount} of {registry.length}</span>
              <span style={{ flex: 1 }} />
              <button type="button" className="gv-btn-secondary" onClick={() => setSelectedPages(allPageKeys)}>
                Select all
              </button>
              <button type="button" className="gv-btn-secondary" onClick={() => setSelectedPages([])}>
                Clear all
              </button>
            </div>
            {registry.length === 0 && <p className="gv-muted">Loading module registry…</p>}
            <div className="gv-mod-grid">
              {groupModules(registry).map(([groupName, members]) => {
                const groupPages = members.flatMap((item) => item.pages ?? []);
                const groupOn = groupPages.filter((page) => selectedPages.includes(page.page_key)).length;
                const groupState: ModuleSwitchState = groupPages.length === 0 || groupOn === 0 ? false : groupOn === groupPages.length ? true : 'mixed';
                const toggleGroup = () => {
                  if (groupState === true) {
                    setSelectedPages(selectedPages.filter((key) => !groupPages.some((page) => page.page_key === key)));
                  } else {
                    setSelectedPages([...new Set([...selectedPages, ...groupPages.map((page) => page.page_key)])]);
                  }
                };
                return (
                  <div key={groupName} className={`gv-mod-tile${groupState === true ? ' is-full' : groupState === 'mixed' ? ' is-partial' : ''}`}>
                    <div className="gv-mod-tile-head">
                      <div>
                        <div className="gv-mod-tile-name">{groupName}</div>
                        <div className="gv-mod-count">{groupOn} of {groupPages.length} pages</div>
                      </div>
                      <ModuleAccessSwitch label={groupName} checked={groupState} onToggle={toggleGroup} />
                    </div>
                    {members.map((item) => {
                      const pages = item.pages ?? [];
                      const onCount = pages.filter((page) => selectedPages.includes(page.page_key)).length;
                      const moduleState: ModuleSwitchState = pages.length === 0 || onCount === 0 ? false : onCount === pages.length ? true : 'mixed';
                      const toggleTile = () => {
                        if (moduleState === true) {
                          setSelectedPages(selectedPages.filter((key) => !pages.some((page) => page.page_key === key)));
                        } else {
                          setSelectedPages([...new Set([...selectedPages, ...pages.map((page) => page.page_key)])]);
                        }
                      };
                      // A single-page module IS its page: one row, one switch —
                      // never a module header plus a same-named page row.
                      if (pages.length === 1) {
                        const only = pages[0];
                        return (
                          <div key={item.module_key} className="gv-mod-row">
                            <span style={{ cursor: 'pointer' }} onClick={() => togglePage(only.page_key)}>
                              {item.display_name}
                            </span>
                            <ModuleAccessSwitch
                              label={item.display_name}
                              checked={selectedPages.includes(only.page_key)}
                              onToggle={() => togglePage(only.page_key)}
                            />
                          </div>
                        );
                      }
                      return (
                        <div key={item.module_key}>
                          {members.length > 1 && (
                            <div className="gv-mod-tile-mod">
                              <span>
                                <span className="gv-mod-tile-modname" style={{ cursor: 'pointer' }} onClick={toggleTile}>{item.display_name}</span>{' '}
                                <span className="gv-mod-count">{onCount} of {pages.length}</span>
                              </span>
                              <ModuleAccessSwitch label={item.display_name} checked={moduleState} onToggle={toggleTile} />
                            </div>
                          )}
                          {pages.map((page) => (
                            <div key={page.page_key} className="gv-mod-row">
                              <span style={{ cursor: 'pointer' }} onClick={() => togglePage(page.page_key)}>
                                {page.display_name}
                              </span>
                              <ModuleAccessSwitch
                                label={page.display_name}
                                checked={selectedPages.includes(page.page_key)}
                                onToggle={() => togglePage(page.page_key)}
                              />
                            </div>
                          ))}
                        </div>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </div>

          <button className="gv-btn" type="submit" disabled={submitting} style={{ width: 'auto' }}>
            {submitting ? 'Saving…' : editingId ? 'Save plan template' : 'Create plan'}
          </button>
        </form>
      </div>

      <div style={{ display: 'flex', alignItems: 'baseline', gap: '0.75rem', flexWrap: 'wrap' }}>
        <h3>{showDeleted ? 'Deleted plans' : 'Existing plans'}</h3>
        <span style={{ flex: 1 }} />
        <button
          type="button"
          className="gv-btn-secondary"
          onClick={() => {
            setShowDeleted((value) => !value);
            setDeletingId(null);
            setDeleteReason('');
            setDetailsId(null);
            setDetails(null);
          }}
        >
          {showDeleted ? 'Show live plans' : 'Show deleted'}
        </button>
      </div>

      {!plans && <p className="gv-muted">Loading…</p>}
      {plans && plans.length === 0 && (
        <p className="gv-muted">{showDeleted ? 'No deleted plans.' : 'No plans yet.'}</p>
      )}

      {plans && plans.length > 0 && (
        <>
          <RecordPagerBar pager={pager} noun="plans" />
          <div className="gv-table-wrap">
            <table className="gv-table" style={{ width: '100%' }}>
              <thead>
                <tr>
                  <th>Plan name</th>
                  <th>Status</th>
                  <th>Branches</th>
                  <th>Employees</th>
                  <th>Modules</th>
                  <th>Active branches</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {pager.pageRows.map((plan) => (
                  <Fragment key={plan.id}>
                    <tr>
                      <td>
                        <strong>{plan.name}</strong>
                        <div className="gv-muted">{plan.duration_months} month(s) · {formatPrice(plan.price)}</div>
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        {plan.deleted_at ? (
                          <Badge tone="danger">Deleted</Badge>
                        ) : (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem' }}>
                            <button
                              type="button"
                              role="switch"
                              aria-checked={plan.is_active}
                              aria-label={`${plan.name} active`}
                              disabled={busyPlanId === plan.id}
                              onClick={() => void setPlanActive(plan)}
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                width: '2.6rem',
                                height: '1.4rem',
                                padding: '0.15rem',
                                border: 'none',
                                borderRadius: '999rem',
                                background: plan.is_active ? '#16a34a' : 'var(--gv-line)',
                                justifyContent: plan.is_active ? 'flex-end' : 'flex-start',
                                cursor: busyPlanId === plan.id ? 'default' : 'pointer',
                                opacity: busyPlanId === plan.id ? 0.55 : 1,
                                flexShrink: 0,
                              }}
                            >
                              <span style={{ width: '1.1rem', height: '1.1rem', borderRadius: '50%', background: '#fff', display: 'block' }} />
                            </button>
                            {plan.is_active ? 'Active' : 'Inactive'}
                          </span>
                        )}
                      </td>
                      <td>{plan.branch_limit}</td>
                      <td>{plan.employee_limit ?? 'No limit'}</td>
                      <td>{fullyIncludedFor(plan)}/{registry.length}</td>
                      <td>{plan.active_branch_count ?? 0}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        {deletingId === plan.id && !plan.deleted_at ? (
                          <div style={{ minWidth: '16rem', maxWidth: '22rem', whiteSpace: 'normal' }}>
                            <p style={{ margin: '0 0 0.45rem', color: 'var(--gv-danger)' }}>
                              This plan has {plan.company_count} company subscription(s); {plan.active_branch_count ?? 0} branch(es) are currently on it. Existing subscriptions keep their snapshots and are not affected.
                            </p>
                            <input
                              value={deleteReason}
                              onChange={(e) => setDeleteReason(e.target.value)}
                              placeholder="Reason for deleting (required)"
                              aria-label="Reason for deleting this plan"
                              style={{ width: '100%', marginBottom: '0.45rem' }}
                            />
                            <div className="gv-action-stack">
                              <ActionButton color={ACTION_COLORS.confirm} onClick={() => void confirmDelete(plan)} disabled={deleting || deleteReason.trim().length < 3}>
                                {deleting ? 'Deleting…' : 'Confirm'}
                              </ActionButton>
                              <ActionButton
                                color={ACTION_COLORS.cancel}
                                onClick={() => {
                                  setDeletingId(null);
                                  setDeleteReason('');
                                }}
                              >
                                Cancel
                              </ActionButton>
                            </div>
                          </div>
                        ) : (
                          <>
                            <ActionButton color={ACTION_COLORS.details} onClick={() => void toggleDetails(plan)} disabled={detailsLoadingId === plan.id}>
                              <IconEye />
                              {detailsLoadingId === plan.id ? 'Loading…' : detailsId === plan.id ? 'Close' : 'Details'}
                            </ActionButton>
                            {!plan.deleted_at && (
                              <>
                                <ActionButton color={ACTION_COLORS.edit} onClick={() => void openEdit(plan)} disabled={loadingPlanId === plan.id || busyPlanId === plan.id}>
                                  <IconPencil />
                                  {loadingPlanId === plan.id ? 'Loading…' : 'Edit'}
                                </ActionButton>
                                <ActionButton
                                  color={ACTION_COLORS.delete}
                                  onClick={() => {
                                    setDeletingId(plan.id);
                                    setDeleteReason('');
                                    setError('');
                                  }}
                                >
                                  <IconTrash />
                                  Delete
                                </ActionButton>
                              </>
                            )}
                            {plan.deleted_at && (
                              <ActionButton color={ACTION_COLORS.restore} onClick={() => void restorePlan(plan)} disabled={busyPlanId === plan.id}>
                                <IconRestore />
                                {busyPlanId === plan.id ? 'Restoring…' : 'Restore'}
                              </ActionButton>
                            )}
                          </>
                        )}
                      </td>
                    </tr>
                    {detailsId === plan.id && (
                      <tr>
                        <td colSpan={7}>
                          {detailsLoadingId === plan.id && <p className="gv-muted" style={{ margin: 0 }}>Loading…</p>}
                          {details && details.id === plan.id && (
                            <div>
                              <div style={{ display: 'flex', gap: '0.5rem 1.25rem', flexWrap: 'wrap', marginBottom: '0.6rem' }}>
                                <span><span className="gv-muted">Status: </span>{details.deleted_at ? 'Deleted' : details.is_active ? 'Active' : 'Inactive'}</span>
                                <span><span className="gv-muted">Price: </span>{formatPrice(details.price)}</span>
                                <span><span className="gv-muted">Duration: </span>{details.duration_months} month(s)</span>
                                <span><span className="gv-muted">Branches: </span>{details.branch_limit}</span>
                                <span><span className="gv-muted">Employees: </span>{details.employee_limit ?? 'No limit'}</span>
                                <span><span className="gv-muted">Counters/branch: </span>{details.counter_limit ?? 'No limit'}</span>
                                <span><span className="gv-muted">Trial: </span>{details.trial_days} day(s)</span>
                                <span><span className="gv-muted">Grace: </span>{details.grace_days} day(s)</span>
                                <span><span className="gv-muted">Companies subscribed: </span>{details.company_count}</span>
                                <span><span className="gv-muted">Active branches: </span>{details.active_branch_count ?? 0}</span>
                                <span><span className="gv-muted">Created: </span>{new Date(details.created_at).toLocaleDateString()}</span>
                              </div>
                              {Object.keys(details.feature_flags ?? {}).length > 0 && (
                                <p style={{ margin: '0 0 0.6rem' }}>
                                  <span className="gv-muted">Feature flags: </span>
                                  {Object.entries(details.feature_flags).map(([key, value]) => `${key}: ${String(value)}`).join(', ')}
                                </p>
                              )}
                              {details.deleted_at && (
                                <p style={{ margin: '0 0 0.6rem' }}>
                                  <span className="gv-muted">Deleted {new Date(details.deleted_at).toLocaleDateString()}: </span>
                                  {details.delete_reason ?? 'No reason recorded'}
                                </p>
                              )}
                              <div className="gv-mod-grid">
                                {groupModules(details.modules ?? []).map(([groupName, members]) => {
                                  const groupPages = members.flatMap((item) => item.pages ?? []);
                                  const groupOn = groupPages.filter((page) => page.ticked).length;
                                  const groupState: ModuleSwitchState = groupPages.length === 0 || groupOn === 0 ? false : groupOn === groupPages.length ? true : 'mixed';
                                  return (
                                    <div key={groupName} className={`gv-mod-tile${groupState === true ? ' is-full' : groupState === 'mixed' ? ' is-partial' : ''}`}>
                                      <div className="gv-mod-tile-head">
                                        <div>
                                          <div className="gv-mod-tile-name">{groupName}</div>
                                          <div className="gv-mod-count">{groupOn} of {groupPages.length} pages</div>
                                        </div>
                                        <ModuleAccessSwitch label={groupName} checked={groupState} disabled />
                                      </div>
                                      {members.map((item) => {
                                        const pages = item.pages ?? [];
                                        const onCount = pages.filter((page) => page.ticked).length;
                                        const moduleState: ModuleSwitchState = pages.length === 0 ? item.ticked : onCount === 0 ? false : onCount === pages.length ? true : 'mixed';
                                        // A single-page module IS its page: one row, one switch.
                                        if (pages.length === 1) {
                                          return (
                                            <div key={item.module_key} className="gv-mod-row">
                                              <span>{item.display_name}</span>
                                              <ModuleAccessSwitch label={item.display_name} checked={pages[0].ticked} disabled />
                                            </div>
                                          );
                                        }
                                        return (
                                          <div key={item.module_key}>
                                            {members.length > 1 && (
                                              <div className="gv-mod-tile-mod">
                                                <span>
                                                  <span className="gv-mod-tile-modname">{item.display_name}</span>{' '}
                                                  <span className="gv-mod-count">{onCount} of {pages.length}</span>
                                                </span>
                                                <ModuleAccessSwitch label={item.display_name} checked={moduleState} disabled />
                                              </div>
                                            )}
                                            {pages.map((page) => (
                                              <div key={page.page_key} className="gv-mod-row">
                                                <span>{page.display_name}</span>
                                                <ModuleAccessSwitch label={page.display_name} checked={page.ticked} disabled />
                                              </div>
                                            ))}
                                          </div>
                                        );
                                      })}
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          )}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
