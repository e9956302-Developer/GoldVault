'use client';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';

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

// SaaS Admin portal — Companies (spec section 16). The platform admin creates
// a tenant company (with its first branch and Owner admin account) and grants
// the modules in its subscription. Access is enforced server-side
// (platform-only endpoints); this page is simply the working surface.
export default function AdminCompaniesPage() {
  const [companies, setCompanies] = useState<Company[] | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // create form
  const [form, setForm] = useState({ name: '', branchName: '', branchCode: '', adminName: '', adminEmail: '', adminPassword: '' });
  const [creating, setCreating] = useState(false);

  // module editor
  const [editingId, setEditingId] = useState<string | null>(null);
  const [grants, setGrants] = useState<ModuleGrant[] | null>(null);
  const [savingModules, setSavingModules] = useState(false);

  const load = useCallback(async () => {
    try {
      setCompanies(await api<Company[]>('/admin/companies'));
    } catch (err: any) {
      setError(err.message);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  function set<K extends keyof typeof form>(key: K, value: string) {
    setForm((f) => ({ ...f, [key]: value }));
  }

  async function createCompany(e: React.FormEvent) {
    e.preventDefault();
    setCreating(true);
    setError('');
    setNotice('');
    try {
      const res = await api<{ companyId: string }>('/admin/companies', {
        method: 'POST',
        body: JSON.stringify(form),
      });
      setNotice(
        `Company “${form.name}” created. Its admin can now sign in with ${form.adminEmail} and the password you set ` +
        `(they will be asked to set up an authenticator app on first login). Next: grant the company its modules below.`,
      );
      setForm({ name: '', branchName: '', branchCode: '', adminName: '', adminEmail: '', adminPassword: '' });
      await load();
      openModules(res.companyId);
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

  return (
    <div>
      <h1 style={{ marginTop: 0 }}>Companies</h1>
      <p className="gv-muted" style={{ marginTop: '-0.5rem' }}>
        Every jeweller business on GoldVault is a company. Create one here, then grant the modules in its subscription.
      </p>

      {error && <p className="gv-error">{error}</p>}
      {notice && <p style={{ color: 'var(--gv-accent)', margin: '0.5rem 0' }}>{notice}</p>}

      <div className="gv-card" style={{ padding: '1rem', marginBottom: '1.25rem' }}>
        <h3 style={{ marginTop: 0 }}>Create a company</h3>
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
          </div>
          <button className="gv-btn" type="submit" disabled={creating} style={{ width: 'auto' }}>
            {creating ? 'Creating…' : 'Create company'}
          </button>
        </form>
      </div>

      <h3>Existing companies</h3>
      {!companies && <p className="gv-muted">Loading…</p>}
      {companies && companies.length === 0 && <p className="gv-muted">No companies yet — create the first one above.</p>}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
        {companies?.map((c) => (
          <div key={c.id} className="gv-card" style={{ padding: '1rem' }}>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: '0.75rem', flexWrap: 'wrap' }}>
              <strong>{c.name}</strong>
              <span className="gv-muted">{c.status}</span>
              <span className="gv-muted">{c.branch_count} branch(es)</span>
              <span className="gv-muted">since {new Date(c.created_at).toLocaleDateString()}</span>
              <span style={{ flex: 1 }} />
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
          </div>
        ))}
      </div>
    </div>
  );
}
