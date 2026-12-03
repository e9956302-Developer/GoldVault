'use client';
import { useEffect, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { api, getToken, setToken } from '@/lib/api';

interface Profile {
  company: { id: string; name: string; status: string; code?: string | null; software_name?: string | null; tagline?: string | null } | null;
  branches: { id: string; name: string; code: string; is_opened: boolean }[];
  device: { id: string; label: string | null } | null;
}
interface Me { employeeId: string; roles: string[]; totpPending: boolean }

export default function ShellLayout({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [label, setLabel] = useState('');
  const [labelSaved, setLabelSaved] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!getToken()) {
      router.replace('/login');
      return;
    }
    (async () => {
      try {
        const meRes = await api<Me>('/auth/me');
        if (meRes.totpPending) {
          router.replace('/totp');
          return;
        }
        setMe(meRes);
        setProfile(await api<Profile>('/company/profile'));
      } catch {
        setToken(null);
        router.replace('/login');
      }
    })();
  }, [router]);

  async function saveLabel() {
    if (!profile?.device || !label.trim()) return;
    try {
      await api('/auth/device/label', { method: 'POST', body: JSON.stringify({ deviceId: profile.device.id, label: label.trim() }) });
      setLabelSaved(true);
      setProfile({ ...profile, device: { ...profile.device, label: label.trim() } });
    } catch (err: any) {
      setError(err.message);
    }
  }

  async function signOut() {
    try {
      await api('/auth/logout', { method: 'POST', body: '{}' });
    } catch {
      // token cleanup happens regardless
    }
    setToken(null);
    router.replace('/login');
  }

  if (!profile || !me) {
    return <div className="gv-center"><p className="gv-muted">Loading…</p></div>;
  }

  const homeBranch = profile.branches[0];
  return (
    <div>
      <header className="gv-header">
        <span className="gv-brand">{profile.company?.software_name || 'GoldVault'}</span>
        <span className="gv-company">
          {profile.company?.name}
          {profile.company?.code ? ` [${profile.company.code}]` : ''}
          {homeBranch ? ` — ${homeBranch.name}` : ''}
        </span>
        <span className="spacer" />
        <span className="gv-muted">{me.roles.join(', ')}</span>
        <button className="gv-btn-secondary" onClick={signOut}>Sign out</button>
      </header>
      <nav className="gv-nav">
        {!me.roles.includes('SaaS Admin') && <a href="/">Modules</a>}
        <a href="/parties">Parties</a>
        <a href="/products">Products</a>
        <a href="/counters">Counters</a>
        <a href="/openings">Openings</a>
        <a href="/gold-cash">Gold / Cash</a>
        <a href="/gold-cast">Gold Cast</a>
        <a href="/gold-cast-jewellery">Gold Cast Jewellery</a>
        <a href="/jewellery-order">Jewellery Order</a>
        <a href="/jewellery-receive">Jewellery Receive</a>
        <a href="/expenses">Expenses</a>
        <a href="/gold-conversions">Gold Conversion</a>
        <a href="/stock-conversions">Stock Conversion</a>
        <a href="/old-gold-purchase">Old Gold Purchase</a>
        <a href="/sales">Sales</a>
        <a href="/transfers">Transfers</a>
        <a href="/melting">Melting & Refining</a>
        <a href="/repairs">Repair Jobs</a>
        <a href="/workshop">Workshop</a>
        <a href="/hr">HR & Payroll</a>
        <a href="/reports">Reports</a>
        <a href="/crm">CRM</a>
        <a href="/sharing">Design Library</a>
        <a href="/company/branding">Profile & Branding</a>
        <a href="/company">Dashboard</a>
        <a href="/company/branches">Branches</a>
        <a href="/company/staff">Staff</a>
        <a href="/company/roles">Roles &amp; Permissions</a>
        <a href="/company/subscription">Subscription</a>
        <a href="/company/sessions">Sessions</a>
        {me.roles.includes('SaaS Admin') && <a href="/admin">Dashboard (Admin)</a>}
        {me.roles.includes('SaaS Admin') && <a href="/admin/companies">Companies (Admin)</a>}
        {me.roles.includes('SaaS Admin') && <a href="/admin/deleted">Deleted Records (Admin)</a>}
        {me.roles.includes('SaaS Admin') && <a href="/admin/plans">Plans (Admin)</a>}
        {me.roles.includes('SaaS Admin') && <a href="/admin/payments">Payments (Admin)</a>}
      </nav>
      {profile.device && !profile.device.label && !labelSaved && (
        <div className="gv-main" style={{ paddingBottom: 0 }}>
          <div className="gv-card">
            <strong>Name this machine</strong>
            <p className="gv-muted" style={{ margin: '0.35rem 0 0.75rem' }}>
              Audit records show which system made each change. Give this computer a name the whole shop
              recognises — for example “Main Branch — Counter 1 PC”.
            </p>
            <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
              <input
                style={{ flex: '1 1 16rem', padding: '0.55rem 0.7rem', border: '1px solid var(--gv-line)', borderRadius: 'var(--gv-radius)' }}
                placeholder="e.g. Main Branch — Counter 1 PC"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
              />
              <button className="gv-btn-secondary" onClick={saveLabel}>Save name</button>
            </div>
            {error && <p className="gv-error">{error}</p>}
          </div>
        </div>
      )}
      <main className="gv-main">{children}</main>
    </div>
  );
}
