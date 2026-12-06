'use client';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { RecordPagerBar, useRecordPager } from '@/components/record-pager';

interface TrialRequest {
  id: string;
  full_name: string;
  shop_name: string;
  email: string;
  phone: string;
  whatsapp: string;
  city: string | null;
  address: string | null;
  branches_wanted: number | null;
  notes: string | null;
  status: 'new' | 'contacted' | 'converted' | 'dismissed';
  converted_company_id: string | null;
  converted_company_name: string | null;
  created_at: string;
  deleted_at: string | null;
}

interface Plan { id: string; name: string; duration_months: number; trial_days: number; is_active: boolean }

const STATUS_LABEL: Record<string, string> = {
  new: 'New', contacted: 'Contacted', converted: 'Converted', dismissed: 'Dismissed',
};

export default function TrialRequestsPage() {
  const [rows, setRows] = useState<TrialRequest[]>([]);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [filter, setFilter] = useState<string>('');
  const [showDeleted, setShowDeleted] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [convertId, setConvertId] = useState<string | null>(null);
  const [planId, setPlanId] = useState('');
  const [branchName, setBranchName] = useState('Main Branch');
  const [branchCode, setBranchCode] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const qs = new URLSearchParams();
      if (filter) qs.set('status', filter);
      if (showDeleted) qs.set('includeDeleted', 'true');
      setRows(await api<TrialRequest[]>(`/admin/trial-requests${qs.toString() ? `?${qs}` : ''}`));
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not load trial requests'); }
  }, [filter, showDeleted]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    api<Plan[]>('/admin/plans').then((ps) => {
      const active = ps.filter((p) => p.is_active);
      setPlans(active);
      if (active[0]) setPlanId(active[0].id);
    }).catch(() => { /* convert needs a plan; picker stays empty without one */ });
  }, []);

  async function setStatus(r: TrialRequest, status: string) {
    setError(''); setNotice('');
    try {
      await api(`/admin/trial-requests/${r.id}`, { method: 'PATCH', body: JSON.stringify({ status }) });
      setNotice(`${r.shop_name} marked ${STATUS_LABEL[status]}.`);
      load();
    } catch (e) { setError(e instanceof Error ? e.message : 'Update failed'); }
  }

  async function remove(r: TrialRequest) {
    const reason = window.prompt(`Delete the trial request from ${r.shop_name}? Give a reason:`);
    if (!reason) return;
    setError(''); setNotice('');
    try {
      await api(`/admin/trial-requests/${r.id}`, { method: 'DELETE', body: JSON.stringify({ reason }) });
      setNotice(`Request from ${r.shop_name} deleted.`);
      load();
    } catch (e) { setError(e instanceof Error ? e.message : 'Delete failed'); }
  }

  async function restore(r: TrialRequest) {
    setError(''); setNotice('');
    try {
      await api(`/admin/trial-requests/${r.id}/restore`, { method: 'POST' });
      setNotice(`Request from ${r.shop_name} restored.`);
      load();
    } catch (e) { setError(e instanceof Error ? e.message : 'Restore failed'); }
  }

  function startConvert(r: TrialRequest) {
    setConvertId(r.id);
    setBranchName('Main Branch');
    setBranchCode('');
    setAdminPassword('');
    setError(''); setNotice('');
  }

  async function convert(r: TrialRequest) {
    if (!planId) { setError('Choose the plan the trial runs on first'); return; }
    if (adminPassword.length < 8) { setError('Set an Owner password of at least 8 characters — you will share it with the customer'); return; }
    setBusy(true); setError(''); setNotice('');
    try {
      const res = await api<{ companyId: string }>(`/admin/trial-requests/${r.id}/convert`, {
        method: 'POST',
        body: JSON.stringify({ planId, branchName, branchCode: branchCode || undefined, adminPassword }),
      });
      setNotice(`Trial company created for ${r.shop_name}. Owner login: ${r.email} — share the password you set with the customer. Company ID ${res.companyId}.`);
      setConvertId(null);
      load();
    } catch (e) { setError(e instanceof Error ? e.message : 'Conversion failed'); }
    finally { setBusy(false); }
  }

  const pager = useRecordPager(rows, (r) => [
    r.shop_name, r.full_name, r.email, r.phone, r.whatsapp, r.city ?? '',
    STATUS_LABEL[r.status], r.converted_company_name ?? '', r.notes ?? '', r.address ?? '',
  ].join(' '));

  const input: React.CSSProperties = { padding: '0.5rem 0.65rem', border: '1px solid var(--gv-line)', borderRadius: '0.5rem', width: '100%' };

  return (
    <div>
      <h1 style={{ marginTop: 0 }}>Trial requests</h1>
      <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'center', marginBottom: '1rem' }}>
        <label>
          Status{' '}
          <select value={filter} onChange={(e) => setFilter(e.target.value)} style={{ padding: '0.45rem 0.6rem', borderRadius: '0.5rem', border: '1px solid var(--gv-line)' }}>
            <option value="">All</option>
            <option value="new">New</option>
            <option value="contacted">Contacted</option>
            <option value="converted">Converted</option>
            <option value="dismissed">Dismissed</option>
          </select>
        </label>
        <label style={{ display: 'flex', gap: '0.4rem', alignItems: 'center' }}>
          <input type="checkbox" checked={showDeleted} onChange={(e) => setShowDeleted(e.target.checked)} /> Show deleted
        </label>
      </div>
      {error && <p role="alert" style={{ color: 'var(--gv-danger, #b3261e)' }}>{error}</p>}
      {notice && <p role="status" style={{ color: 'var(--gv-gold, #8a6d1f)' }}>{notice}</p>}
      {rows.length === 0 && !error && <p className="gv-muted">No trial requests yet. New requests from the landing page form appear here.</p>}
      {rows.length > 0 && <RecordPagerBar pager={pager} noun="trial requests" />}
      <div style={{ display: 'grid', gap: '0.75rem' }}>
        {pager.pageRows.map((r) => (
          <div key={r.id} className="gv-card" style={r.deleted_at ? { opacity: 0.65 } : undefined}>
            <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'baseline' }}>
              <strong>{r.shop_name}</strong>
              <span>{r.full_name}</span>
              <span className="gv-badge gv-badge-gold">{STATUS_LABEL[r.status]}</span>
              {r.deleted_at && <span className="gv-badge">Deleted</span>}
              <span className="spacer" />
              <span className="gv-muted">{new Date(r.created_at).toLocaleString()}</span>
            </div>
            <div style={{ display: 'flex', gap: '1rem', flexWrap: 'wrap', marginTop: '0.35rem' }}>
              <span>Email: {r.email}</span>
              <span>Phone: {r.phone}</span>
              <span>WhatsApp: {r.whatsapp}</span>
              {r.city && <span>City: {r.city}</span>}
              {r.branches_wanted != null && <span>Branches: {r.branches_wanted}</span>}
            </div>
            {openId === r.id && (
              <div style={{ marginTop: '0.6rem' }}>
                {r.address && <p style={{ margin: '0.25rem 0' }}>Address: {r.address}</p>}
                {r.notes && <p style={{ margin: '0.25rem 0' }}>Notes: {r.notes}</p>}
                {r.converted_company_id && (
                  <p style={{ margin: '0.25rem 0' }}>
                    Converted to company: <strong>{r.converted_company_name ?? r.converted_company_id}</strong>
                  </p>
                )}
              </div>
            )}
            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginTop: '0.6rem' }}>
              <button type="button" className="gv-btn-secondary" onClick={() => setOpenId(openId === r.id ? null : r.id)}>
                {openId === r.id ? 'Hide details' : 'View details'}
              </button>
              {!r.deleted_at && r.status !== 'converted' && (
                <>
                  {r.status === 'new' && (
                    <button type="button" className="gv-btn-secondary" onClick={() => setStatus(r, 'contacted')}>Mark contacted</button>
                  )}
                  {r.status !== 'dismissed' && (
                    <button type="button" className="gv-btn-secondary" onClick={() => setStatus(r, 'dismissed')}>Dismiss</button>
                  )}
                  {r.status === 'dismissed' && (
                    <button type="button" className="gv-btn-secondary" onClick={() => setStatus(r, 'new')}>Reopen</button>
                  )}
                  <button type="button" className="gv-btn" style={{ width: 'auto' }} onClick={() => startConvert(r)}>Convert to trial company</button>
                  <button type="button" className="gv-btn-secondary" onClick={() => remove(r)}>Delete</button>
                </>
              )}
              {r.deleted_at && (
                <button type="button" className="gv-btn-secondary" onClick={() => restore(r)}>Restore</button>
              )}
            </div>
            {convertId === r.id && !r.deleted_at && (
              <div style={{ marginTop: '0.9rem', borderTop: '1px solid var(--gv-line)', paddingTop: '0.9rem', display: 'grid', gap: '0.6rem', maxWidth: '34rem' }}>
                <strong>Create trial company for {r.shop_name}</strong>
                <label>
                  Plan (its trial days set the trial length)
                  <select value={planId} onChange={(e) => setPlanId(e.target.value)} style={input}>
                    {plans.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} — {p.duration_months} month{p.duration_months === 1 ? '' : 's'}, {p.trial_days}-day trial
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  First branch name
                  <input value={branchName} onChange={(e) => setBranchName(e.target.value)} style={input} />
                </label>
                <label>
                  Branch code (blank = auto)
                  <input value={branchCode} onChange={(e) => setBranchCode(e.target.value)} style={input} placeholder="Auto from shop name" />
                </label>
                <label>
                  Owner password for {r.email} (min 8 characters — share it with the customer)
                  <input type="password" value={adminPassword} onChange={(e) => setAdminPassword(e.target.value)} style={input} autoComplete="new-password" />
                </label>
                <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                  <button type="button" className="gv-btn" style={{ width: 'auto' }} disabled={busy} onClick={() => convert(r)}>
                    {busy ? 'Creating…' : 'Create trial company'}
                  </button>
                  <button type="button" className="gv-btn-secondary" onClick={() => setConvertId(null)}>Cancel</button>
                </div>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
