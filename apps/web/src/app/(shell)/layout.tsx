'use client';
import { useEffect, useState, type ReactNode } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import { api, getToken, setToken } from '@/lib/api';
import { applyGvTheme } from '@/lib/theme';

interface Profile {
  company: { id: string; name: string; status: string; code?: string | null; software_name?: string | null; tagline?: string | null; theme_key?: string | null } | null;
  branches: { id: string; name: string; code: string; is_opened: boolean }[];
  device: { id: string; label: string | null } | null;
  canSetTheme?: boolean;
}
interface Me { employeeId: string; roles: string[]; totpPending: boolean; rights?: string[]; modules?: string[] }

export default function ShellLayout({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [label, setLabel] = useState('');
  const [labelSaved, setLabelSaved] = useState(false);
  const [error, setError] = useState('');
  // Sidebar open-section state. ALL hooks must sit above the public-mode
  // early return below — a hook after that return changes the hook count
  // when navigating from / into the app and crashes the shell.
  const [openGroup, setOpenGroup] = useState<string | null>(null);
  useEffect(() => { setOpenGroup(null); }, [pathname]);

  useEffect(() => {
    // Public mode: the landing page at / is served with no auth redirect
    // and no profile fetch — signed-out visitors must be able to read it.
    // The public page always wears the default Classic Gold theme.
    if (pathname === '/') {
      document.documentElement.removeAttribute('data-gv-theme');
      return;
    }
    // Paint the cached company theme at once; the profile fetch below
    // confirms (or corrects) it from the server.
    try { applyGvTheme(localStorage.getItem('gv-theme')); } catch { /* ignore */ }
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
        const prof = await api<Profile>('/company/profile');
        setProfile(prof);
        applyGvTheme(prof.company?.theme_key);
      } catch {
        setToken(null);
        router.replace('/login');
      }
    })();
  }, [router, pathname]);

  // Keyboard scheme (DM360 adoption): F2 posts/saves the open document,
  // F8 focuses the scan/search field, F9 the discount field, F10 the amount
  // received/paid field — pages mark targets with data-hotkey attributes.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const map: Record<string, string> = { F2: 'post', F8: 'search', F9: 'discount', F10: 'received' };
      const target = map[e.key];
      if (!target) return;
      const el = document.querySelector<HTMLElement>(`[data-hotkey="${target}"]`);
      if (!el) return;
      e.preventDefault();
      if (target === 'post') el.click();
      else {
        el.focus();
        if (el instanceof HTMLInputElement) el.select();
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Public mode: render the landing page bare — no header, sidebar or
  // loading gate. All other routes keep the full shell below.
  if (pathname === '/') {
    return <>{children}</>;
  }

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
  const isAdmin = me.roles.includes('SaaS Admin');
  const navGroups: { title: string; links: [string, string][] }[] = [
    {
      title: 'Overview',
      links: [
        ...(isAdmin ? [] : [['/home', 'Modules']] as [string, string][]),
        ['/company', 'Dashboard'],
      ],
    },
    {
      title: 'Masters',
      links: [
        ['/parties', 'Parties'],
        ['/products', 'Products'],
        ['/counters', 'Counters'],
        ['/openings', 'Openings'],
      ],
    },
    {
      title: 'Transactions',
      links: [
        ['/gold-cash', 'Gold / Cash'],
        ['/gold-cast', 'Gold Cast'],
        ['/gold-cast-jewellery', 'Gold Cast Jewellery'],
        ['/jewellery-order', 'Jewellery Order'],
        ['/jewellery-receive', 'Jewellery Receive'],
        ['/old-gold-purchase', 'Old Gold Purchase'],
        ['/sales', 'Sales'],
        ['/expenses', 'Expenses'],
        ['/gold-conversions', 'Gold Conversion'],
        ['/stock-conversions', 'Stock Conversion'],
        ['/transfers', 'Transfers'],
      ],
    },
    {
      title: 'Workshop & Services',
      links: [
        ['/melting', 'Melting & Refining'],
        ['/repairs', 'Repair Jobs'],
        ['/workshop', 'Workshop'],
        ['/hr', 'HR & Payroll'],
      ],
    },
    {
      title: 'Insights',
      links: [
        ['/reports', 'Reports'],
        ['/crm', 'CRM'],
        ['/sharing', 'Design Library'],
      ],
    },
    {
      title: 'Company',
      links: [
        ['/company/branches', 'Branches'],
        ['/company/staff', 'Staff'],
        ['/company/roles', 'Roles & Permissions'],
        ['/company/subscription', 'Subscription'],
        ['/company/sessions', 'Sessions'],
        ['/company/audit-log', 'Audit Log'],
        ['/company/branding', 'Profile & Branding'],
      ],
    },
    ...(isAdmin
      ? [{
          title: 'Admin',
          links: [
            ['/admin', 'Dashboard'],
            ['/admin/companies', 'Companies'],
            ['/admin/plans', 'Plans'],
            ['/admin/trial-requests', 'Trial Requests'],
            ['/admin/payments', 'Payments'],
            ['/admin/deleted', 'Deleted Records'],
            ['/admin/accounts', 'Admin Accounts'],
            ['/admin/login-logs', 'Login Logs'],
          ] as [string, string][],
        }]
      : []),
  ];
  // Three-part structure (owner, 5 Dec 2026): the menu shows an employee
  // only what survives both cuts — the package cut already shaped their
  // rights, so a link appears when they hold any right in its family
  // ('*' sees everything). The company dashboard appears for company
  // admins, or for an employee only when dashboard.view is assigned.
  // While /auth/me is still loading, the full menu renders (no flicker).
  const myRights = me?.rights ?? null;
  const hasFam = (...fams: string[]) =>
    myRights === null || myRights.includes('*') || myRights.some((k) => fams.some((f) => k === f || k.startsWith(`${f}.`)));
  const linkVisible = (href: string): boolean => {
    if (myRights === null) return true;
    // Owner rule (5 Dec 2026): an account sees ONLY the pages it is
    // granted. A SaaS Admin's grant is the platform — the Admin section
    // and nothing else (no shop, company or module pages).
    if (isAdmin) return href.startsWith('/admin');
    // Company Admin accounts open on the Dashboard; the Modules page is
    // not part of their menu at all (owner, 6 Dec 2026).
    if (href === '/home') return !(myRights.includes('*') || myRights.some((k) => k.startsWith('company_admin.')));
    if (href === '/company') return hasFam('dashboard') || hasFam('company_admin');
    if (href.startsWith('/admin')) return true; // group only renders for SaaS Admin
    if (href === '/company/branches' || href === '/company/staff' || href === '/company/roles') return hasFam('company_admin');
    if (href === '/company/subscription' || href === '/company/branding') return hasFam('company_admin');
    if (href.startsWith('/company/')) return true; // sessions: the account's own
    if (href === '/reports') return myRights.includes('*') || myRights.length > 0;
    const fam: Record<string, string[]> = {
      '/parties': ['parties'], '/products': ['products'], '/counters': ['counters'], '/openings': ['openings'],
      '/gold-cash': ['gold_cash'], '/gold-cast': ['gold_cast'], '/gold-cast-jewellery': ['gold_cast_jewellery'],
      '/jewellery-order': ['jewellery_order'], '/jewellery-receive': ['jewellery_receive'],
      '/old-gold-purchase': ['old_gold_purchase'], '/sales': ['ready_made_sales'], '/expenses': ['expenses'],
      '/gold-conversions': ['gold_conversion'], '/stock-conversions': ['stock_conversion'],
      '/transfers': ['inter_branch_transfer', 'counter_transfer'],
      '/melting': ['melting_refining'], '/repairs': ['repair_jobs'], '/workshop': ['workshop'], '/hr': ['hr_payroll'],
      '/crm': ['crm'], '/sharing': ['sharing'],
    };
    const f = fam[href];
    if (f && !hasFam(...f)) return false;
    // Module cut (REQ-147; extended to '*' by REQ-153): the link also
    // needs its module in the company's package — for EVERY company
    // account, the Owner included: the API already refuses an Owner's
    // out-of-package saves, so the menu must not show those pages
    // either. Skipped only for companies with no module rows
    // (platform / legacy), mirroring the API gate.
    const mods = me?.modules ?? [];
    if (myRights !== null && mods.length > 0) {
      const modMap: Record<string, string[]> = {
        '/parties': ['party_accounts'], '/products': ['products'],
        '/gold-cash': ['gold_cash'], '/gold-cast': ['gold_cast'], '/gold-cast-jewellery': ['gold_cast_jewellery'],
        '/jewellery-order': ['jewellery_order'], '/jewellery-receive': ['jewellery_receive'],
        '/old-gold-purchase': ['old_gold_purchase'], '/sales': ['ready_made_sales'], '/expenses': ['expenses'],
        '/gold-conversions': ['gold_conversion'], '/stock-conversions': ['stock_conversion'],
        '/transfers': ['inter_branch_transfer', 'counter_transfer'],
        '/melting': ['melting_refining'], '/repairs': ['repair_jobs'], '/workshop': ['workshop'], '/hr': ['hr_payroll'],
        '/reports': ['reports'], '/crm': ['crm_reminders'], '/sharing': ['sharing'],
      };
      const need = modMap[href];
      if (need && !need.some((m) => mods.includes(m))) return false;
    }
    return true;
  };
  const visibleGroups = navGroups
    .map((g) => ({ ...g, links: g.links.filter(([href]) => linkVisible(href)) }))
    .filter((g) => g.links.length > 0);
  // Exactly ONE link is ever active: the longest href that matches the
  // current path (exact, or as a parent path for genuine sub-pages). A
  // plain prefix test left section roots lit on every child page —
  // '/admin' stayed bold on /admin/companies, /admin/plans, etc.
  const matchesPath = (href: string) =>
    pathname === href || (href !== '/' && href !== '/company' && href !== '/admin' && pathname.startsWith(`${href}/`));
  const activeHref = visibleGroups
    .flatMap((g) => g.links.map(([href]) => href))
    .filter(matchesPath)
    .sort((a, b) => b.length - a.length)[0] ?? null;
  const isActive = (href: string) => href === activeHref;
  // Route guard (owner rule, 6 Dec 2026): a page the account has no
  // right to must not render AT ALL — not even when its URL is typed
  // manually. The page component is never mounted, so none of its data
  // calls fire; the API enforces the same rights again server-side.
  // A SaaS Admin's grant is the Admin section alone; company accounts
  // are tested with the same rule that shapes their menu (linkVisible).
  const allHrefs = navGroups.flatMap((g) => g.links.map(([href]) => href));
  const pageHref = allHrefs
    .filter((href) => matchesPath(href))
    .sort((a, b) => b.length - a.length)[0] ?? null;
  const routeDenied = isAdmin
    ? !pathname.startsWith('/admin')
    : pathname.startsWith('/admin') || (pageHref !== null && !linkVisible(pageHref));
  // Sidebar sections stay collapsed to their headings; hovering (or tapping /
  // keyboard-toggling) a heading slides its pages open. The section holding
  // the current page is the resting state and its heading is tinted.
  const activeGroup = visibleGroups.find((g) => g.links.some(([href]) => isActive(href)))?.title ?? visibleGroups[0]?.title ?? '';
  // SaaS Admin (owner, 6 Dec 2026): the Admin menu is FLAT — every page
  // listed at all times, no hover-to-open sections. Other accounts keep
  // the collapsed hover sections.
  const shownGroup = isAdmin ? (visibleGroups[0]?.title ?? '') : (openGroup === null ? activeGroup : openGroup);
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
      <div className="gv-shell">
        <aside className="gv-sidebar" onMouseLeave={() => { if (!isAdmin) setOpenGroup(null); }}>
          {visibleGroups.map((g) => {
            const open = shownGroup === g.title;
            const hasActive = g.title === activeGroup;
            if (isAdmin) {
              // SaaS Admin: every page is a main menu — one flat list of
              // plain names, no group heading, nothing nested.
              return (
                <nav className="gv-nav-group" key={g.title} aria-label={g.title}>
                  <div className="gv-nav-links open">
                    <div className="gv-nav-links-inner">
                      {g.links.map(([href, text]) => (
                        <a key={href} href={href} className={isActive(href) ? 'active' : undefined}>{text}</a>
                      ))}
                    </div>
                  </div>
                </nav>
              );
            }
            return (
              <nav
                className="gv-nav-group"
                key={g.title}
                aria-label={g.title}
                onMouseEnter={() => { if (!isAdmin) setOpenGroup(g.title); }}
              >
                <button
                  type="button"
                  className={`gv-nav-heading${hasActive ? ' has-active' : ''}`}
                  aria-expanded={open}
                  onClick={() => { if (!isAdmin) setOpenGroup(open ? '' : g.title); }}
                >
                  <span>{g.title}</span>
                  <span className={`gv-nav-chevron${open ? ' open' : ''}`} aria-hidden="true" />
                </button>
                <div className={`gv-nav-links${open ? ' open' : ''}`}>
                  <div className="gv-nav-links-inner">
                    {g.links.map(([href, text]) => (
                      <a key={href} href={href} className={isActive(href) ? 'active' : undefined}>{text}</a>
                    ))}
                  </div>
                </div>
              </nav>
            );
          })}
        </aside>
        <div className="gv-content">
          {profile.device && !profile.device.label && !labelSaved && (
            <div className="gv-main" style={{ paddingBottom: 0 }}>
              <div className="gv-card">
                <strong>Name this machine</strong>
                <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginTop: '0.6rem' }}>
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
          <main className="gv-main">
            {routeDenied ? (
              <div className="gv-card" style={{ padding: '1rem' }}>
                <h2 style={{ marginTop: 0 }}>Access not granted</h2>
                <p className="gv-muted">This page is not assigned to your account.</p>
              </div>
            ) : children}
          </main>
        </div>
      </div>
    </div>
  );
}
