'use client';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';

interface RegistryModule {
  module_key: string;
  display_name: string;
  sort_order: number;
  granted_to_company: boolean;
}

interface PlanModuleState extends RegistryModule {
  ticked: boolean;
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
  company_count: number;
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
  const [selectedModules, setSelectedModules] = useState<string[]>([]);
  const [featureFlagError, setFeatureFlagError] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [loadingPlanId, setLoadingPlanId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteReason, setDeleteReason] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [busyPlanId, setBusyPlanId] = useState<string | null>(null);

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
    setSelectedModules([]);
    setEditingId(null);
    setFeatureFlagError('');
  }

  function toggleModule(key: string) {
    setSelectedModules((current) => (current.includes(key) ? current.filter((item) => item !== key) : [...current, key]));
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
      setSelectedModules(detail.modules?.filter((item) => item.ticked).map((item) => item.module_key) ?? detail.module_keys);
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
      moduleKeys: selectedModules,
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

  const pager = useRecordPager(plans ?? [], (p) => [
    p.name, `${p.duration_months} months`, formatPrice(p.price),
    p.deleted_at ? 'Deleted' : p.is_active ? 'Active' : 'Inactive',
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
              <strong>Modules in this plan</strong>
              <span className="gv-muted">{selectedModules.length} selected</span>
              <span style={{ flex: 1 }} />
              <button type="button" className="gv-btn-secondary" onClick={() => setSelectedModules(registry.map((item) => item.module_key))}>
                Select all
              </button>
              <button type="button" className="gv-btn-secondary" onClick={() => setSelectedModules([])}>
                Clear all
              </button>
            </div>
            {registry.length === 0 && <p className="gv-muted">Loading module registry…</p>}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(13rem, 100%), 1fr))', gap: '0.35rem 1rem' }}>
              {registry.map((item) => (
                <label key={item.module_key} style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={selectedModules.includes(item.module_key)}
                    onChange={() => toggleModule(item.module_key)}
                  />
                  {item.display_name}
                </label>
              ))}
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
          }}
        >
          {showDeleted ? 'Show live plans' : 'Show deleted'}
        </button>
      </div>

      {!plans && <p className="gv-muted">Loading…</p>}
      {plans && plans.length === 0 && (
        <p className="gv-muted">{showDeleted ? 'No deleted plans.' : 'No plans yet.'}</p>
      )}

      {plans && plans.length > 0 && <RecordPagerBar pager={pager} noun="plans" />}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
        {pager.pageRows.map((plan) => (
          <div key={plan.id} className="gv-card" style={{ padding: '1rem' }}>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: '0.75rem', flexWrap: 'wrap' }}>
              <strong>{plan.name}</strong>
              {plan.deleted_at ? <Badge tone="danger">Deleted</Badge> : plan.is_active ? <Badge tone="ok">Active</Badge> : <Badge tone="muted">Inactive</Badge>}
              <span className="gv-muted">{plan.duration_months} month(s)</span>
              <span>{formatPrice(plan.price)}</span>
              <span className="gv-muted">{plan.company_count} company subscription(s)</span>
              <span style={{ flex: 1 }} />
              {!plan.deleted_at && (
                <>
                  <button
                    type="button"
                    className="gv-btn-secondary"
                    onClick={() => openEdit(plan)}
                    disabled={loadingPlanId === plan.id || busyPlanId === plan.id}
                  >
                    {loadingPlanId === plan.id ? 'Loading…' : 'Edit'}
                  </button>
                  <button
                    type="button"
                    className="gv-btn-secondary"
                    onClick={() => setPlanActive(plan)}
                    disabled={busyPlanId === plan.id}
                  >
                    {busyPlanId === plan.id ? 'Saving…' : plan.is_active ? 'Deactivate' : 'Activate'}
                  </button>
                  <button
                    type="button"
                    className="gv-btn-secondary"
                    onClick={() => {
                      setDeletingId(deletingId === plan.id ? null : plan.id);
                      setDeleteReason('');
                      setError('');
                    }}
                  >
                    {deletingId === plan.id ? 'Close delete' : 'Delete'}
                  </button>
                </>
              )}
              {plan.deleted_at && (
                <button
                  type="button"
                  className="gv-btn-secondary"
                  onClick={() => restorePlan(plan)}
                  disabled={busyPlanId === plan.id}
                >
                  {busyPlanId === plan.id ? 'Restoring…' : 'Restore'}
                </button>
              )}
            </div>

            <div className="gv-muted" style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', marginTop: '0.5rem' }}>
              <span>Branches: {plan.branch_limit}</span>
              <span>Employees: {plan.employee_limit ?? 'No limit'}</span>
              <span>Counters/branch: {plan.counter_limit ?? 'No limit'}</span>
              <span>Trial: {plan.trial_days} day(s)</span>
              <span>Grace: {plan.grace_days} day(s)</span>
              <span>Feature flags: {Object.keys(plan.feature_flags ?? {}).length}</span>
              <span>Created {new Date(plan.created_at).toLocaleDateString()}</span>
            </div>

            <p style={{ margin: '0.6rem 0 0' }}>
              <span className="gv-muted">Modules: </span>
              {plan.module_keys.length > 0 ? plan.module_keys.map((key) => moduleName(key)).join(', ') : 'None'}
            </p>

            {plan.deleted_at && (
              <p style={{ margin: '0.6rem 0 0' }}>
                <span className="gv-muted">Deleted {new Date(plan.deleted_at).toLocaleDateString()}: </span>
                {plan.delete_reason ?? 'No reason recorded'}
              </p>
            )}

            {deletingId === plan.id && !plan.deleted_at && (
              <div style={{ marginTop: '0.75rem', borderTop: '1px solid var(--gv-line)', paddingTop: '0.75rem' }}>
                <div className="gv-field" style={{ marginBottom: '0.75rem' }}>
                  <label>Reason for deleting this plan (required)</label>
                  <input
                    value={deleteReason}
                    onChange={(e) => setDeleteReason(e.target.value)}
                    placeholder="e.g. Replaced by the 2027 package"
                  />
                </div>
                <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="gv-btn"
                    style={{ width: 'auto' }}
                    onClick={() => confirmDelete(plan)}
                    disabled={deleting || deleteReason.trim().length < 3}
                  >
                    {deleting ? 'Deleting…' : 'Confirm delete'}
                  </button>
                  <button
                    type="button"
                    className="gv-btn-secondary"
                    onClick={() => {
                      setDeletingId(null);
                      setDeleteReason('');
                    }}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
