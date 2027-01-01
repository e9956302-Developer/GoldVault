'use client';
import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import { api, getToken, setToken } from '@/lib/api';
import { applyGvMode, applyGvTheme, storedGvMode } from '@/lib/theme';
import NotificationBell from '@/components/notification-bell';
import { ModeToggle } from '@/components/mode-toggle';
import { CompanyLogoMark } from '@/components/company-logo';
import { ProfileMenu, SidebarIdentity, type ProfileAction, type ShellIdentity } from '@/components/profile-menu';
import { ShortcutKeysHost } from '@/components/shortcut-keys';
import { SaveConfirmHost } from '@/components/save-confirm';
import { VisitBar } from '@/components/visit-bar';
import { AnnouncementBanner } from '@/components/announcement-banner';
import { WaitState } from '@/components/vault-wheel';
import { assignedBranchesOf, singleBranchIdOf, type MeBranchInfo } from '@/lib/assigned-branch';
import { hasActionRight } from '@/components/permission-matrix';

// Separate report pages under Insights (owner, 15 Dec 2026): one page
// per former /reports section, menu order = section order (D3), each
// link gated by its existing page-grant key. /reports itself stays as
// the overview (D2) — routable, but no longer a menu link.
const REPORT_PAGES: { href: string; label: string; pageKey: string }[] = [
  { href: '/reports/party-balances', label: 'Party Balances', pageKey: 'reports.party_balances' },
  { href: '/reports/party-ledger', label: 'Party Ledger', pageKey: 'reports.party_ledger' },
  { href: '/reports/stock', label: 'Stock Report', pageKey: 'reports.stock_report' },
  { href: '/reports/cash-in-hand', label: 'Cash in Hand', pageKey: 'reports.cash_in_hand' },
  { href: '/reports/daily-summary', label: 'Daily Summary', pageKey: 'reports.daily_summary' },
  { href: '/reports/registers', label: 'Registers', pageKey: 'reports.registers' },
  { href: '/reports/print-templates', label: 'Print Templates', pageKey: 'reports.print_templates' },
];

const MAX_FAVOURITES = 8;

// Sidebar icons (build-standards Rule 13, owner 10 Dec 2026): one
// thin-line SVG per nav link, currentColor, decorative — the label (or
// the rail tooltip) carries the name. One icon per href in one map
// beside the nav definition; a future page adds its icon here.
const NAV_ICON_PATHS: Record<string, ReactNode> = {
  '/company': <><rect x="3" y="3" width="18" height="18" rx="2" /><path d="M3 9h18" /><path d="M9 21V9" /></>,
  '/parties': <><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20c.8-3.2 3.4-5 6.5-5s5.7 1.8 6.5 5" /><path d="M16 5.2a3.5 3.5 0 0 1 0 5.9" /><path d="M17.8 15.3c2 .7 3.3 2.3 3.7 4.7" /></>,
  '/party-types': <><circle cx="8" cy="8" r="3.2" /><path d="M2.8 20c.7-3 2.7-4.6 5.2-4.6" /><path d="M14.5 5.5H21M14.5 11H21M14.5 16.5h4" /></>,
  '/products': <><path d="M12.6 2.6 21.4 11.4a2 2 0 0 1 0 2.8l-7.2 7.2a2 2 0 0 1-2.8 0L2.6 12.6A2 2 0 0 1 2 11.2V4a2 2 0 0 1 2-2h7.2a2 2 0 0 1 1.4.6Z" /><circle cx="7.5" cy="7.5" r="1" fill="currentColor" /></>,
  '/products/categories': <><path d="M4 6h16M4 12h16M4 18h10" /><circle cx="19" cy="18" r="2.2" /></>,
  '/counters': <><rect x="7" y="2.8" width="10" height="6.2" rx="1.2" /><path d="M10 6h4" /><path d="M12 9v2.5" /><path d="M2.8 11.5h18.4" /><path d="M5 11.5V21h14v-9.5" /><path d="M9 16.2h6" /></>,
  '/admin/counters': <><rect x="7" y="2.8" width="10" height="6.2" rx="1.2" /><path d="M10 6h4" /><path d="M12 9v2.5" /><path d="M2.8 11.5h18.4" /><path d="M5 11.5V21h14v-9.5" /><path d="M9 16.2h6" /></>,
  '/opening-balances': <><path d="M12 3v18" /><path d="M5 21h14" /><path d="M12 6 5 6l-2.2 5a3.4 3.4 0 0 0 6.4 0L7 6" /><path d="M12 6l7 0 2.2 5a3.4 3.4 0 0 1-6.4 0L17 6" /></>,
  '/opening-stock': <><path d="M12 2.8 21 7.5v9L12 21.2 3 16.5v-9Z" /><path d="M3 7.5 12 12l9-4.5" /><path d="M12 12v9.2" /></>,
  '/visits': <><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20c.8-3.2 3.4-5 6.5-5s5.7 1.8 6.5 5" /><path d="M16 3.5h5.5V9" /><path d="M21.5 3.5 15 10" /></>,
  '/gold-cash/receive': <><path d="M12 3v10M7.5 8.5 12 13l4.5-4.5" /><path d="M4 17v2.5A1.5 1.5 0 0 0 5.5 21h13a1.5 1.5 0 0 0 1.5-1.5V17" /></>,
  '/gold-cash/payment': <><path d="M12 13V3M7.5 7.5 12 3l4.5 4.5" /><path d="M4 17v2.5A1.5 1.5 0 0 0 5.5 21h13a1.5 1.5 0 0 0 1.5-1.5V17" /></>,
  '/gold-cast': <><path d="M12 3c1 3-2.5 4.6-2.5 7.5a2.5 2.5 0 0 0 5 0C14.5 8 13 6.5 13.8 4.6c2.3 1.7 3.7 4 3.7 6.9a5.5 5.5 0 0 1-11 0C6.5 7.6 10.2 6 12 3Z" /></>,
  '/cast-calculator': <><rect x="5" y="2.8" width="14" height="18.4" rx="2" /><path d="M8.5 6.5h7" /><path d="M8.5 11h.01M12 11h.01M15.5 11h.01M8.5 14.5h.01M12 14.5h.01M15.5 14.5h.01M8.5 18h7" /></>,
  '/gold-cast-jewellery': <><path d="M6 3h12l3.5 5.5L12 21 2.5 8.5Z" /><path d="M2.5 8.5h19" /><path d="M12 21 8.5 8.5 12 3l3.5 5.5Z" /></>,
  '/jewellery-order': <><rect x="5" y="4" width="14" height="17" rx="2" /><path d="M9 4a3 3 0 0 1 6 0" /><path d="M9 11h6M9 15h4" /></>,
  '/jewellery-receive': <><path d="M3 13h5l1.5 2.5h5L16 13h5" /><path d="M5 5h14l2 8v6a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 19v-6Z" /><path d="M12 3v6M9.5 6.5 12 9l2.5-2.5" /></>,
  '/old-gold-purchase': <><path d="M20.5 12a8.5 8.5 0 1 1-2.5-6" /><path d="M21 3v5h-5" /></>,
  '/sales': <><path d="M6 2.5h12V21l-2-1.6-2 1.6-2-1.6-2 1.6-2-1.6L6 21Z" /><path d="M9.5 8h5M9.5 12h5" /></>,
  '/stock-items': <><path d="M12.6 2.6 21.4 11.4a2 2 0 0 1 0 2.8l-7.2 7.2a2 2 0 0 1-2.8 0L2.6 12.6A2 2 0 0 1 2 11.2V4a2 2 0 0 1 2-2h7.2a2 2 0 0 1 1.4.6Z" /><circle cx="7.5" cy="7.5" r="1" fill="currentColor" /><path d="M7 12.5h6M7 16h4" /></>,
  '/expenses': <><path d="M3 7a2 2 0 0 1 2-2h13a1.5 1.5 0 0 1 1.5 1.5V8" /><path d="M3 7v10a2 2 0 0 0 2 2h14a1.5 1.5 0 0 0 1.5-1.5v-7A1.5 1.5 0 0 0 19 9H5.5A2.5 2.5 0 0 1 3 7Z" /><path d="M16.5 14h.01" /></>,
  '/gold-conversions': <><path d="M17 3.5 21 7.5l-4 4" /><path d="M21 7.5H8a5 5 0 0 0-5 5" /><path d="M7 20.5 3 16.5l4-4" /><path d="M3 16.5h13a5 5 0 0 0 5-5" /></>,
  '/stock-conversions': <><path d="M12 2.8 21 7.5v9L12 21.2 3 16.5v-9Z" /><path d="M3 7.5 12 12l9-4.5" /><path d="M12 12v9.2" /></>,
  '/transfers': <><path d="M7 20V6M7 6 3.8 9.2M7 6l3.2 3.2" /><path d="M17 4v14M17 18l-3.2-3.2M17 18l3.2-3.2" /></>,
  '/melting': <><path d="M12 3.2c2.8 3.6 5.8 7.4 5.8 11a5.8 5.8 0 1 1-11.6 0c0-3.6 3-7.4 5.8-11Z" /></>,
  '/repairs': <><path d="M14.7 6.3a4.5 4.5 0 0 0-6 6L3 18v3h3l5.7-5.7a4.5 4.5 0 0 0 6-6l-3 3-2.5-.5L11.7 9.3Z" /></>,
  '/workshop': <><path d="m13 11 8.5 8.5a2.1 2.1 0 0 1-3 3L10 14" /><path d="M15.5 5.5 18 3l3 3-2.5 2.5" /><path d="m12 8 4 4" /><path d="M8.5 9.5 11 7l4.5 4.5-2.5 2.5Z" /></>,
  '/hr': <><rect x="2.5" y="7" width="19" height="13" rx="2" /><path d="M9 7V5a2.5 2.5 0 0 1 2.5-2.5h1A2.5 2.5 0 0 1 15 5v2" /><path d="M2.5 13h19" /></>,
  '/reports': <><path d="M4 20.5h16.5" /><path d="M7 20.5v-6M12 20.5V6M17 20.5v-9" /></>,
  '/reports/party-balances': <><path d="M12 3v18" /><path d="M5 21h14" /><path d="M12 6 5 6l-2.2 5a3.4 3.4 0 0 0 6.4 0L7 6" /><path d="M12 6l7 0 2.2 5a3.4 3.4 0 0 1-6.4 0L17 6" /></>,
  '/reports/party-ledger': <><path d="M5 3.5h14v17H5Z" /><path d="M9 3.5v17" /><path d="M12.5 8H16M12.5 12H16M12.5 16H16" /></>,
  '/reports/stock': <><path d="M12 2.8 21 7.5v9L12 21.2 3 16.5v-9Z" /><path d="M3 7.5 12 12l9-4.5" /><path d="M12 12v9.2" /></>,
  '/reports/cash-in-hand': <><rect x="2.5" y="6" width="19" height="12" rx="2" /><circle cx="12" cy="12" r="2.6" /><path d="M6 12h.01M18 12h.01" /></>,
  '/reports/daily-summary': <><rect x="3.5" y="5" width="17" height="15.5" rx="2" /><path d="M3.5 10h17M8 3v4M16 3v4" /><path d="M7.5 17.5v-2M12 17.5v-4M16.5 17.5v-3" /></>,
  '/reports/registers': <><path d="M9 6h11M9 12h11M9 18h11" /><path d="M4 6h.01M4 12h.01M4 18h.01" /></>,
  '/reports/print-templates': <><path d="M7 8V3.5h10V8" /><rect x="3.5" y="8" width="17" height="8" rx="1.5" /><path d="M7 13.5h10v7H7Z" /></>,
  '/crm': <><path d="M18 15.5c-.8-.9-1.2-2-1.2-3.8V9.5a4.8 4.8 0 1 0-9.6 0v2.2c0 1.8-.4 2.9-1.2 3.8L5 17h14Z" /><path d="M10 20a2.2 2.2 0 0 0 4 0" /></>,
  '/sharing': <><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="9" cy="10" r="1.8" /><path d="m4.5 18 5-5 3 3 3.5-3.5 3.5 3.5" /></>,
  '/company/branches': <><path d="M4 21V5a1.5 1.5 0 0 1 1.5-1.5h8A1.5 1.5 0 0 1 15 5v16" /><path d="M15 9h3.5A1.5 1.5 0 0 1 20 10.5V21" /><path d="M2.5 21h19" /><path d="M7.5 7.5h.01M11 7.5h.01M7.5 11h.01M11 11h.01M7.5 14.5h.01M11 14.5h.01" /></>,
  '/company/staff': <><circle cx="10" cy="8" r="3.5" /><path d="M3.5 20c.8-3.2 3.4-5 6.5-5 1.6 0 3 .5 4.1 1.4" /><path d="M17.5 14.5 20 17l-2.5 2.5L15 17Z" /><circle cx="17.5" cy="17" r="0.6" fill="currentColor" /></>,
  '/company/roles': <><circle cx="8" cy="15.5" r="4.5" /><path d="m11.2 12.3 8.3-8.3" /><path d="M16 7.5l3 3M13.5 10l2 2" /></>,
  '/company/subscription': <><rect x="2.5" y="5.5" width="19" height="13" rx="2" /><path d="M2.5 10h19" /><path d="M6 15h4" /></>,
  '/company/sessions': <><rect x="3" y="4" width="18" height="12" rx="2" /><path d="M9 20.5h6M12 16v4.5" /></>,
  '/company/audit-log': <><path d="M9 6h11M9 12h11M9 18h11" /><path d="m3.5 6 1 1 1.8-1.8M3.5 12l1 1 1.8-1.8M3.5 18l1 1 1.8-1.8" /></>,
  '/company/branding': <><path d="M12 3a9 9 0 1 0 0 18c1.2 0 1.8-.9 1.8-1.8 0-.8-.6-1.3-.6-2.2 0-1 .8-1.8 1.9-1.8H17a4.5 4.5 0 0 0 4.5-4.5C21.5 6.3 17.2 3 12 3Z" /><circle cx="7.5" cy="10.5" r="1" fill="currentColor" /><circle cx="12" cy="7.5" r="1" fill="currentColor" /><circle cx="16.5" cy="10.5" r="1" fill="currentColor" /></>,
  '/admin': <><path d="M4 14a8 8 0 1 1 16 0" /><path d="M12 14l4-4" /><path d="M3.5 18.5h17" /></>,
  '/admin/companies': <><path d="M3 21V8l6-4.5V21" /><path d="M9 21V11l6-3.5V21" /><path d="M15 21v-8l6 3v5" /><path d="M1.5 21h21" /></>,
  '/admin/branches': <><path d="M4 21V5a1.5 1.5 0 0 1 1.5-1.5h8A1.5 1.5 0 0 1 15 5v16" /><path d="M15 9h3.5A1.5 1.5 0 0 1 20 10.5V21" /><path d="M2.5 21h19" /><path d="M7.5 7.5h.01M11 7.5h.01M7.5 11h.01M11 11h.01M7.5 14.5h.01M11 14.5h.01" /></>,
  '/admin/owner-accounts': <><path d="M3.5 18.5h17" /><path d="M4.5 18.5 3 9l5.5 4L12 5.5 15.5 13 21 9l-1.5 9.5Z" /></>,
  '/admin/plans': <><path d="m12 3 9 4.5-9 4.5-9-4.5Z" /><path d="m3.5 12.5 8.5 4.2 8.5-4.2" /><path d="m3.5 17 8.5 4.2 8.5-4.2" /></>,
  '/admin/trial-requests': <><path d="M3 13h5l1.5 2.5h5L16 13h5" /><path d="M5 5h14l2 8v6a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 19v-6Z" /></>,
  '/admin/payments': <><rect x="2.5" y="6" width="19" height="12" rx="2" /><circle cx="12" cy="12" r="2.6" /><path d="M12 9.8v4.4M13 10.8c-.3-.4-1.7-.4-1.7.4 0 1 2.4.5 2.4 1.5 0 .8-1.5.9-2 .3" /></>,
  '/admin/deleted': <><path d="M4 6.5h16" /><path d="M9.5 6V4a1.5 1.5 0 0 1 1.5-1.5h2A1.5 1.5 0 0 1 14.5 4v2" /><path d="M6 6.5l.8 13A1.5 1.5 0 0 0 8.3 21h7.4a1.5 1.5 0 0 0 1.5-1.5l.8-13" /><path d="M10 11v6M14 11v6" /></>,
  '/admin/accounts': <><path d="M12 3 5 5.5v5c0 4.6 3 8.4 7 10 4-1.6 7-5.4 7-10v-5Z" /><circle cx="12" cy="10" r="2.2" /><path d="M8.8 16.2c.7-1.4 1.9-2.1 3.2-2.1s2.5.7 3.2 2.1" /></>,
  '/admin/reminders': <><path d="M6 9a6 6 0 0 1 12 0c0 5 2 6 2 6H4s2-1 2-6" /><path d="M10 20a2.2 2.2 0 0 0 4 0" /></>,
  '/admin/leads': <><circle cx="10" cy="8" r="3.5" /><path d="M3.5 20c.8-3.2 3.4-5 6.5-5 1.6 0 3 .5 4.1 1.4" /><path d="M18.5 8v6M15.5 11h6" /></>,
  '/admin/renewals': <><path d="M20 12a8 8 0 1 1-2.3-5.6" /><path d="M20 3v4h-4" /><path d="M12 8v4.5l3 2" /></>,
  '/admin/support-tickets': <><path d="M4 5a1.5 1.5 0 0 1 1.5-1.5h13A1.5 1.5 0 0 1 20 5v9a1.5 1.5 0 0 1-1.5 1.5H9l-5 4Z" /><path d="M8 8h8M8 11.5h5" /></>,
  '/admin/announcements': <><path d="m3 11 14-5v12L3 13Z" /><path d="M7 13.5V18a1.5 1.5 0 0 0 3 0v-3.2" /><path d="M20 9.5a3.5 3.5 0 0 1 0 5" /></>,
  '/admin/platform-reports': <><path d="M4 20V10M10 20V4M16 20v-8M21 20H3" /></>,
  '/admin/activity': <><path d="M3 12h4l2.5-6 4 12 2.5-6H21" /></>,
  '/admin/backup-status': <><ellipse cx="12" cy="5.5" rx="7.5" ry="2.8" /><path d="M4.5 5.5v13c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8v-13" /><path d="M4.5 12c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8" /></>,
  '/admin/login-logs': <><path d="M4.5 12a7.5 7.5 0 1 1 2.2 5.3" /><path d="M4 20.5v-4h4" /><path d="M12 8v4.5l3 2" /></>,
};

function NavIcon({ href }: { href: string }) {
  const paths = NAV_ICON_PATHS[href];
  if (!paths) return null;
  return (
    <svg className="gv-nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {paths}
    </svg>
  );
}

// Page name in the top panel (owner, 11 Dec 2026): the header shows
// "App name · Page name", the name taken from the same route->label map
// as the sidebar so menu, header and active highlight never disagree.
// Routes with no menu entry get their name from this table; the header
// name is never blank.
const ROUTE_TITLES: Record<string, string> = {
  '/notifications': 'Notifications',
  // Legacy combined route: redirects to /opening-balances or
  // /opening-stock (owner, 17 Dec 2026); named while it redirects.
  '/openings': 'Openings',
  '/reports': 'Reports',
  ...Object.fromEntries(REPORT_PAGES.map((p) => [p.href, p.label])),
};

interface Profile {
  company: { id: string; name: string; status: string; code?: string | null; software_name?: string | null; tagline?: string | null; theme_key?: string | null; logo_attachment_id?: string | null; logo_url?: string | null } | null;
  branches: { id: string; name: string; code: string; is_opened: boolean; plan_name?: string | null }[];
  device: { id: string; label: string | null } | null;
  canSetTheme?: boolean;
  homeBranch?: { id: string; name: string; code: string } | null;
  defaultPlan?: { id: string; name: string; duration_months: number; price: string } | null;
  subscriptionAlert?: {
    branchId: string; branchName: string; status: string; periodEnd: string;
    graceEndsOn: string; trialEndsOn: string | null; daysRemaining: number; branchesAffected: number;
  } | null;
}
interface Me {
  employeeId: string; roles: string[]; totpPending: boolean; rights?: string[]; revokedRights?: string[]; modules?: string[];
  // Identity for the menu-bottom block + profile menu (owner,
  // 15 Dec 2026). Name variants tolerated until the API contract
  // settles; designation falls back to the role list.
  name?: string | null; fullName?: string | null; displayName?: string | null;
  email?: string | null; phone?: string | null;
  designation?: string | null; totpEnrolled?: boolean; totpSuspended?: boolean;
  uiMode?: string | null;
  // Single fixed branch (owner ruling, 16 Dec 2026).
  branchId?: string | null;
  branch?: { id: string; name: string; code?: string | null } | null;
  assignedBranches?: { id: string; name: string; code?: string | null; isPrimary?: boolean }[] | null;
  // Assigned counter (counter-bound employee, owner 24 Dec 2026;
  // API lane). Spellings tolerated until the payload settles.
  // Absent field = older payload (no counter line); null = unbound.
  assignedCounter?: string | {
    id?: string | null; counterId?: string | null; counter_id?: string | null;
    name?: string | null; counterName?: string | null; counter_name?: string | null;
    mayUseAnyCounter?: boolean;
  } | null;
  mayUseAnyCounter?: boolean;
}

// Landing redirector for /home (owner, 15 Dec 2026: no Modules page):
// the shell sends the account to its first granted page in menu order
// — Dashboard at the top when granted.
function HomeRedirect({ target }: { target: string }) {
  const router = useRouter();
  useEffect(() => { router.replace(target); }, [router, target]);
  return <WaitState size="md" />;
}

export default function ShellLayout({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [profile, setProfile] = useState<Profile | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  // Profile edits update the identity everywhere at once (menu bottom,
  // header button, dropdown head) without a reload.
  const [identityPatch, setIdentityPatch] = useState<Partial<ShellIdentity>>({});
  const [profileAction, setProfileAction] = useState<ProfileAction | null>(null);
  // Page-grant state for the report links/guard. Fetched shell-locally
  // AFTER sign-in (effect below): the shared useCompanyPages cache must
  // not be primed by a signed-out landing visit.
  const [reportGrants, setReportGrants] = useState<{ ready: boolean; granted: Set<string> }>({
    ready: false, granted: new Set<string>(),
  });
  const [label, setLabel] = useState('');
  const [labelSaved, setLabelSaved] = useState(false);
  const [error, setError] = useState('');
  // Sidebar open-section state. ALL hooks must sit above the public-mode
  // early return below — a hook after that return changes the hook count
  // when navigating from / into the app and crashes the shell.
  const [openGroup, setOpenGroup] = useState<string | null>(null);
  // Click-only groups (owner, 15 Dec 2026): hover NEVER expands a
  // section — it only highlights. null = resting state (the section
  // holding the current page); '' = user closed every section.
  useEffect(() => { setOpenGroup(null); }, [pathname]);
  // Favourites (owner, 15 Dec 2026): hrefs pinned by this account,
  // in pin order, loaded from the server so they follow the account.
  const [favourites, setFavourites] = useState<string[]>([]);
  const [favNotice, setFavNotice] = useState('');
  // Interactive sidebar (build-standards Rule 13, owner 10 Dec 2026):
  // collapsible icon rail on desktop (persisted), slide-over drawer at
  // <=64rem. Breakpoints override the persisted rail choice — the drawer
  // always shows labels, and returning to desktop restores the rail.
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try { return localStorage.getItem('gv-sidebar-collapsed') === '1'; } catch { return false; }
  });
  const [drawerOpen, setDrawerOpen] = useState(false);
  // Drawer breakpoint tracked in state (owner defect, 1 Jan 2027):
  // the hamburger's behaviour and aria-expanded must follow the SAME
  // <=64rem breakpoint the CSS uses. Reading matchMedia('(min-width:
  // 64.01rem)') inside the click handler left a mismatch band and an
  // aria-expanded that only ever reflected drawer state — at ~980px
  // (and in desktop rail mode) it stayed "collapsed" whatever the
  // nav actually showed, so clicks/Enter looked dead.
  const [drawerMode, setDrawerMode] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 64rem)');
    const apply = () => {
      setDrawerMode(mq.matches);
      // Leaving drawer width: the drawer state must not linger and
      // reappear open when the window narrows again.
      if (!mq.matches) setDrawerOpen(false);
    };
    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, []);
  const [railTip, setRailTip] = useState<{ label: string; top: number } | null>(null);
  const [reminderDue, setReminderDue] = useState(0);
  // Server-saved Light/Dark applies once per shell mount only
  // (owner, 22 Dec 2026: toggle stuck) — re-applying it on every
  // navigation flips the mode back whenever the per-account save
  // has not landed yet, so the switch looks dead.
  const serverModeAppliedRef = useRef(false);
  const menuBtnRef = useRef<HTMLButtonElement>(null);
  const drawerCloseRef = useRef<HTMLButtonElement>(null);
  const navScrollRef = useRef<HTMLDivElement>(null);
  const toggleCollapsed = () => {
    setCollapsed((value) => {
      try { localStorage.setItem('gv-sidebar-collapsed', value ? '0' : '1'); } catch { /* private mode */ }
      return !value;
    });
  };
  const closeDrawer = (returnFocus: boolean) => {
    setDrawerOpen(false);
    if (returnFocus) menuBtnRef.current?.focus();
  };
  useEffect(() => { setDrawerOpen(false); }, [pathname]);
  // Legacy combined-page deep link (owner, 17 Dec 2026): Stock Items
  // (Tags) used to live on /sales — ?section=stock… / ?tab=stock…
  // now lands on its own page, where the guard below still applies.
  useEffect(() => {
    if (pathname !== '/sales') return;
    const q = new URLSearchParams(window.location.search);
    const section = (q.get('section') ?? q.get('tab') ?? '').toLowerCase();
    if (['stock', 'stock-items', 'stock_items', 'tags'].includes(section)) {
      router.replace('/stock-items');
    }
  }, [pathname, router]);
  useEffect(() => {
    if (!drawerOpen) return;
    // Focus after the drawer becomes visible — focusing during the
    // visibility transition silently fails.
    const raf = requestAnimationFrame(() => drawerCloseRef.current?.focus());
    const timer = setTimeout(() => drawerCloseRef.current?.focus(), 60);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        // A modal pop-up above the drawer owns Esc first.
        if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
        // Capture phase (below): page shortcut handlers also bind
        // Esc in capture phase with stopPropagation (e.g. the Owner
        // Dashboard clear handler), which swallowed the drawer's
        // Esc entirely — the open drawer would not close.
        e.preventDefault();
        e.stopPropagation();
        closeDrawer(true);
        return;
      }
      if (e.key !== 'Tab') return;
      // Drawer is modal on small screens: Tab stays inside it.
      const drawer = document.querySelector<HTMLElement>('.gv-sidebar');
      if (!drawer) return;
      const items = Array.from(drawer.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'))
        .filter((el) => el.getClientRects().length > 0);
      if (items.length === 0) return;
      const idx = items.indexOf(document.activeElement as HTMLElement);
      if (idx < 0) { e.preventDefault(); items[e.shiftKey ? items.length - 1 : 0].focus(); }
      else if (e.shiftKey && idx === 0) { e.preventDefault(); items[items.length - 1].focus(); }
      else if (!e.shiftKey && idx === items.length - 1) { e.preventDefault(); items[0].focus(); }
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(timer);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [drawerOpen]);
  // Keep the active link visible inside the nav list on load and after
  // navigation, scrolling only the list — never the page.
  useEffect(() => {
    const box = navScrollRef.current;
    const active = box?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!box || !active) return;
    const top = active.offsetTop;
    const bottom = top + active.offsetHeight;
    if (top < box.scrollTop) box.scrollTop = top;
    else if (bottom > box.scrollTop + box.clientHeight) box.scrollTop = bottom - box.clientHeight;
  }, [pathname, profile, collapsed]);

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
    // Light/Dark mode: cached choice at once; /auth/me confirms the
    // per-account saved mode below.
    try { applyGvMode(storedGvMode()); } catch { /* ignore */ }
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
        if (!serverModeAppliedRef.current && (meRes.uiMode === 'dark' || meRes.uiMode === 'light')) {
          serverModeAppliedRef.current = true;
          applyGvMode(meRes.uiMode);
        }
        const prof = await api<Profile>('/company/profile');
        setProfile(prof);
        applyGvTheme(prof.company?.theme_key);
      } catch {
        setToken(null);
        router.replace('/login');
      }
    })();
  }, [router, pathname]);

  // Report page grants (15 Dec 2026): once signed in, resolve which
  // report pages the package grants — the Insights links and the route
  // guard for /reports/* read this. Failure = no report links (the API
  // enforces the same cut server-side regardless).
  useEffect(() => {
    if (!me || pathname === '/' || reportGrants.ready) return;
    let alive = true;
    api<{ pages?: { page_key: string; granted_to_company: boolean }[] }[]>('/modules')
      .then((modules) => {
        if (!alive) return;
        const granted = new Set<string>();
        for (const mod of modules) {
          for (const page of mod.pages ?? []) {
            if (page.granted_to_company) granted.add(page.page_key);
          }
        }
        setReportGrants({ ready: true, granted });
      })
      .catch(() => { if (alive) setReportGrants({ ready: true, granted: new Set<string>() }); });
    return () => { alive = false; };
  }, [me, pathname, reportGrants.ready]);

  useEffect(() => {
    if (!me || pathname === '/') return;
    let alive = true;
    api<any>('/auth/favourites')
      .then((res) => {
        if (!alive) return;
        // Exact contract: { favourites: [{href,label,page_key,
        // sort_order}], count, max: 8 } in pin order.
        const list = res?.favourites ?? [];
        setFavourites(list.map((f: any) => f?.href).filter(Boolean).slice(0, res?.max ?? MAX_FAVOURITES));
      })
      .catch(() => { /* favourites are an enhancement; menu works without */ });
    return () => { alive = false; };
  }, [me, pathname]);

  // Shortcut keys (owner, 15 Dec 2026): ONE global handler lives in
  // <ShortcutKeysHost/> (components/shortcut-keys.tsx), mounted in
  // <main> below — F2 New/Save, F8 Search, Enter Next field, Esc
  // Close/Clear, pop-up priority, guide line. The old shell
  // data-hotkey handler is subsumed as its legacy fallback.

  // Reminders due badge (SaaS Admin options 1, 20 Dec 2026). Hook
  // lives above every early return — below one it changed the hook
  // count once profile/me loaded (React #310, found 20 Dec 2026).
  const reminderIsAdmin = !!me?.roles.includes('SaaS Admin');
  useEffect(() => {
    if (!reminderIsAdmin) return;
    let live = true;
    const load = () => { api<{ due: number }>('/admin/reminders/due-count').then((r) => { if (live) setReminderDue(r.due ?? 0); }).catch(() => {}); };
    load();
    const t = setInterval(load, 60000);
    return () => { live = false; clearInterval(t); };
  }, [reminderIsAdmin, pathname]);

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
    return <div className="gv-center"><WaitState size="lg" label="Loading…" /></div>;
  }

  const homeBranch = profile.branches[0];
  const isAdmin = me.roles.includes('SaaS Admin');
  // Company Admin = management only (owner, 14-15 Dec 2026): an Owner
  // account manages people/access and views Reports (incl. stock status
  // and receivable/payable); employees run every operation. Owner '*'
  // is all management rights, never operations.
  const isOwner = !isAdmin && me.roles.includes('Owner');
  const MANAGEMENT_HREFS = new Set([
    '/company', '/company/branches', '/company/staff', '/company/roles',
    '/company/subscription', '/company/sessions', '/company/audit-log',
    '/company/branding', '/reports', '/hr',
    ...REPORT_PAGES.map((p) => p.href),
  ]);
  const navGroups: { title: string; flat?: boolean; links: [string, string][] }[] = [
    // Dashboard at the top, no section heading above it and no Modules
    // page (owner, 15 Dec 2026): the menu starts with Dashboard when
    // granted, then every section in its existing order. SaaS Admin's
    // Dashboard (/admin) heads the flat Admin list below.
    {
      title: '',
      flat: true,
      links: [
        ['/company', 'Dashboard'],
      ],
    },
    {
      title: 'Masters',
      links: [
        ['/parties', 'Parties'],
        ['/party-types', 'Party Types'],
        ['/products', 'Products'],
        ['/products/categories', 'Product Categories'],
        ['/stock-items', 'Stock Items (Tags)'],
        ['/counters', 'Counters'],
        ['/opening-balances', 'Opening Balances (OB)'],
        ['/opening-stock', 'Opening Stock (OS)'],
      ],
    },
    {
      title: 'Transactions',
      links: [
        ['/visits', 'Customer Visits'],
        ['/gold-cast', 'Gold Cast'],
        ['/cast-calculator', 'Cast Calculator'],
        ['/gold-cast-jewellery', 'Wholesale'],
        ['/jewellery-order', 'Jewellery Order'],
        ['/jewellery-receive', 'Jewellery Receive'],
        ['/gold-cash/receive', 'Gold/Cash Receive'],
        ['/gold-cash/payment', 'Gold/Cash Payment'],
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
        ...REPORT_PAGES.map((p) => [p.href, p.label] as [string, string]),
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
            ['/admin/branches', 'Branches'],
            ['/admin/counters', 'Counters'],
            ['/admin/owner-accounts', 'Owner Accounts'],
            ['/admin/plans', 'Plans'],
            ['/admin/trial-requests', 'Trial Requests'],
            ['/admin/leads', 'Leads'],
            ['/admin/reminders', 'Reminders'],
            ['/admin/renewals', 'Renewals'],
            ['/admin/payments', 'Payments'],
            ['/admin/support-tickets', 'Support Tickets'],
            ['/admin/announcements', 'Announcements'],
            ['/admin/platform-reports', 'Platform Reports'],
            ['/admin/activity', 'Activity'],
            ['/admin/backup-status', 'Backup Status'],
            ['/admin/deleted', 'Deleted Records'],
            ['/admin/accounts', 'SaaS Admin Accounts'],
            ['/admin/login-logs', 'Login Logs'],
          ] as [string, string][],
        }]
      : []),
  ];
  // Three-part structure (owner, 5 Dec 2026): the menu shows an employee
  // only what survives both cuts — the package cut already shaped their
  // rights, so a link appears when they hold any right in its family
  // ('*' sees everything). Dashboard is its own grantable page (owner,
  // 15 Dec 2026): the link shows only with the dashboard.view grant
  // (role or individual; a revoke removes it from effective rights) —
  // company_admin alone no longer implies it. Owner keeps it as
  // management. While rights are still loading no section heading
  // renders at all, so an empty heading can never flash.
  const myRights = me?.rights ?? null;
  const hasFam = (...fams: string[]) =>
    myRights === null || myRights.includes('*') || myRights.some((k) => fams.some((f) => k === f || k.startsWith(`${f}.`)));
  // One report page (15 Dec 2026): shown only when the package grants
  // that page (same page-grant key its section used) and the reports
  // module is in the package. Employees holding explicit reports.*
  // action rights need that page's right; employees with none keep
  // today's access (any right + page grant). Owner '*' keeps reports.
  const reportPageVisible = (page: (typeof REPORT_PAGES)[number]): boolean => {
    if (myRights === null || !reportGrants.ready) return false;
    if (!reportGrants.granted.has(page.pageKey)) return false;
    const mods = me?.modules ?? [];
    if (mods.length > 0 && !mods.includes('reports')) return false;
    // Revoke wins (audit 16 Dec 2026): a revoked report page must
    // not reappear just because the revoked key left effective rights.
    const revoked = me?.revokedRights ?? [];
    if (revoked.includes(`${page.pageKey}.view`) || revoked.includes(`${page.pageKey}.use`)
      || revoked.includes('reports.view') || revoked.includes('reports.use')
      || revoked.includes('reports.manage')) return false;
    if (isOwner || myRights.includes('*')) return true;
    const reportRights = myRights.filter((k) => k.startsWith('reports.'));
    if (reportRights.length === 0) return myRights.length > 0;
    return reportRights.some((k) =>
      k === page.pageKey || k.startsWith(`${page.pageKey}.`)
      || k === 'reports.view' || k === 'reports.use' || k === 'reports.manage'
      || (page.pageKey === 'reports.print_templates' && k.startsWith('reports.templates')));
  };
  const linkVisible = (href: string): boolean => {
    if (myRights === null) return true;
    // Owner rule (5 Dec 2026): an account sees ONLY the pages it is
    // granted. A SaaS Admin's grant is the platform — the Admin section
    // and nothing else (no shop, company or module pages).
    if (isAdmin) return href.startsWith('/admin');
    // Dashboard grant (owner, 15 Dec 2026): dashboard.view decides for
    // every company account, Owner included — an individual revoke of
    // dashboard.view wins over the Owner '*'. 
    const dashboardGranted = !(me?.revokedRights ?? []).includes('dashboard.view')
      && (myRights.includes('dashboard.view') || myRights.includes('*'));
    if (isOwner) {
      if (href === '/company') return dashboardGranted;
      if (!MANAGEMENT_HREFS.has(href)) return false;
      // Reports stand with the Owner, still inside the package cut:
      // each report page needs its page grant; the /reports overview
      // needs at least one granted report.
      const reportPage = REPORT_PAGES.find((p) => p.href === href);
      if (reportPage) return reportPageVisible(reportPage);
      if (href === '/reports') return REPORT_PAGES.some(reportPageVisible);
      // HR (Salary Setup) stands with the Owner only inside the
      // package: without hr_payroll the API refuses every salary
      // call, so the menu must not show a dead page (audit).
      if (href === '/hr') {
        const mods = me?.modules ?? [];
        return mods.length === 0 || mods.includes('hr_payroll');
      }
      return true;
    }
    if (href === '/company') return dashboardGranted;
    if (href.startsWith('/admin')) return true; // group only renders for SaaS Admin
    // Company pages need company_admin.manage exactly (the API panel
    // gate), not any company_admin.* — a view-only holder saw pages
    // that then refused to load. Audit Log also opens on audit.view
    // alone, exactly as the API allows (audit 16 Dec 2026).
    const revokedRights = me?.revokedRights ?? [];
    const hasManage = !revokedRights.includes('company_admin.manage')
      && (myRights.includes('company_admin.manage') || myRights.includes('*'));
    if (href === '/company/audit-log') {
      return hasManage || (!revokedRights.includes('audit.view') && myRights.includes('audit.view'));
    }
    if (href === '/company/branches' || href === '/company/staff' || href === '/company/roles') return hasManage;
    if (href === '/company/subscription' || href === '/company/branding') return hasManage;
    if (href === '/company/sessions') return true; // the account's own sessions
    if (href.startsWith('/company/')) return hasManage;
    const reportPage = REPORT_PAGES.find((p) => p.href === href);
    if (reportPage) return reportPageVisible(reportPage);
    if (href === '/reports') return REPORT_PAGES.some(reportPageVisible);
    // Parties / Party Types are separate pages with separate grants:
    // Party Types needs its own parties.types.* right; Parties needs
    // a parties right that is not a types right (legacy parties.use/
    // manage/create still open Parties). Module cut below (the
    // party_accounts module, as for /parties) applies to both.
    if (href === '/party-types') {
      if (!(myRights ?? []).includes('*')
        && !(myRights ?? []).some((k) => k.startsWith('parties.types.'))) return false;
    } else if (href === '/parties') {
      const partyRights = (myRights ?? []).filter((k) => k.startsWith('parties.') && !k.startsWith('parties.types.'));
      if (!(myRights ?? []).includes('*') && partyRights.length === 0) return false;
    }
    // Products / Product Categories are separate pages with separate
    // grants (owner, 15 Dec 2026): Categories needs its own
    // products.categories.* right; Products needs a products right
    // that is not a categories right (legacy products.use/manage/
    // create still open Products). Module cut below applies to both.
    if (href === '/products/categories') {
      if (!(myRights ?? []).some((k) => k.startsWith('products.categories.'))) return false;
    } else if (href === '/products') {
      const prodRights = (myRights ?? []).filter((k) => k.startsWith('products.') && !k.startsWith('products.categories.'));
      if (prodRights.length === 0) return false;
    }
    // Gold/Cash Receive / Payment are separate pages with separate
    // grants (owner, 16 Dec 2026): each needs its own
    // gold_cash.<direction>.* right (legacy gold_cash.* holders keep
    // both until seeded/revoked); a use/view revoke hides that page.
    if (href === '/gold-cash/receive' || href === '/gold-cash/payment') {
      const dir = href.endsWith('/receive') ? 'receive' : 'payment';
      const revoked = me?.revokedRights ?? [];
      if (revoked.includes(`gold_cash.${dir}.use`) || revoked.includes(`gold_cash.${dir}.view`)) return false;
      const own = (myRights ?? []).some((k) => k.startsWith(`gold_cash.${dir}.`));
      const legacy = (myRights ?? []).some((k) => k.startsWith('gold_cash.')
        && !k.startsWith('gold_cash.receive.') && !k.startsWith('gold_cash.payment.'));
      if (!own && !legacy) return false;
    }
    // Sales / Stock Items (Tags) are separate pages with separate
    // grants (owner, 17 Dec 2026): each needs its own package page
    // grant (ready_made_sales.counter / .stock_items) AND its own
    // rights family (sales.* / stock_items.*), revoke-aware — a
    // sales.view revoke hides Sales only, never Stock Items, and
    // vice versa. Until page grants load, neither link shows.
    if (href === '/sales' || href === '/stock-items') {
      const pageKey = href === '/sales' ? 'ready_made_sales.counter' : 'ready_made_sales.stock_items';
      if (!reportGrants.ready || !reportGrants.granted.has(pageKey)) return false;
      if (!hasActionRight(myRights, pageKey, 'view', me?.revokedRights ?? [])) return false;
    }
    // Opening Balances / Opening Stock are separate pages with
    // separate grants (owner, 17 Dec 2026): each needs its own
    // rights family (opening_balances.* / opening_stock.*),
    // revoke-aware — an opening_balances.view revoke hides Opening
    // Balances only, never Opening Stock, and vice versa. Owner
    // (management-only) never reaches here: neither page is in
    // MANAGEMENT_HREFS, so the menu hides both and the typed-URL
    // guard refuses both.
    if (href === '/opening-balances' || href === '/opening-stock') {
      const famKey = href === '/opening-balances' ? 'opening_balances' : 'opening_stock';
      if (!hasActionRight(myRights, famKey, 'view', me?.revokedRights ?? [])) return false;
    }
    // Cast Calculator (owner, 1 Jan 2027): separate grantable
    // cast_calculator.* rights, included with the Gold Cast package
    // module (module cut below). Any cast_calculator right opens the
    // page (view implication in hasActionRight); a view revoke hides
    // it. Owner (management-only) and SaaS Admin never reach here.
    if (href === '/cast-calculator') {
      // '*' alone is management-only in the API and never opens an
      // operation page: a real cast_calculator.* right is required.
      const revoked = me?.revokedRights ?? [];
      if (!(myRights ?? []).some((k) => k.startsWith('cast_calculator.') && !revoked.includes(k))) return false;
      if (!hasActionRight(myRights, 'cast_calculator', 'view', revoked)) return false;
    }
    const fam: Record<string, string[]> = {
      '/parties': ['parties'], '/party-types': ['parties.types'], '/counters': ['counters'], '/opening-balances': ['opening_balances'], '/opening-stock': ['opening_stock'], '/visits': ['visits'],
      '/gold-cash/receive': ['gold_cash'], '/gold-cash/payment': ['gold_cash'], '/gold-cast': ['gold_cast'], '/cast-calculator': ['cast_calculator'], '/gold-cast-jewellery': ['gold_cast_jewellery'],
      '/jewellery-order': ['jewellery_order'], '/jewellery-receive': ['jewellery_receive'],
      '/old-gold-purchase': ['old_gold_purchase'], '/sales': ['sales'], '/stock-items': ['stock_items'], '/expenses': ['expenses'],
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
        '/parties': ['party_accounts'], '/party-types': ['party_accounts'], '/products': ['products'], '/products/categories': ['products'],
        '/visits': ['gold_cast', 'gold_cast_jewellery', 'gold_cash', 'jewellery_order', 'ready_made_sales'],
        '/gold-cash/receive': ['gold_cash'], '/gold-cash/payment': ['gold_cash'], '/gold-cast': ['gold_cast'], '/cast-calculator': ['gold_cast'], '/gold-cast-jewellery': ['gold_cast_jewellery'],
        '/jewellery-order': ['jewellery_order'], '/jewellery-receive': ['jewellery_receive'],
        '/old-gold-purchase': ['old_gold_purchase'], '/sales': ['ready_made_sales'], '/stock-items': ['ready_made_sales'], '/expenses': ['expenses'],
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
  // Empty menu sections hidden (owner, 15 Dec 2026): a section heading
  // renders only when at least one of its pages is visible for this
  // account — expanded, collapsed rail and mobile drawer all read this
  // same list. While rights load (myRights null) no group renders, so
  // no heading flashes before the grants are known.
  const visibleGroups = myRights === null
    ? []
    : navGroups
      .map((g) => ({ ...g, links: g.links.filter(([href]) => linkVisible(href)) }))
      .filter((g) => g.links.length > 0);
  // Landing target for /home: first granted page in menu order
  // (Dashboard first when granted; SaaS Admin /admin). Report grants
  // must be known first, or a report-only account could be sent to a
  // later page before its Insights links resolve.
  const firstVisibleHref = visibleGroups.flatMap((g) => g.links.map(([href]) => href))[0] ?? null;
  const homeReady = myRights !== null && (isAdmin || reportGrants.ready);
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
  // Notifications (Batch 0): the bell and its full page belong to
  // every signed-in user in all three panels — there is no
  // notifications right to grant (plan §6), so /notifications is
  // exempt from the guard for SaaS Admin and company accounts alike.
  // Deep links FROM a notification still land on the guard above.
  // Report pages (15 Dec 2026): the /reports overview has no menu link
  // but is guarded like one; while page grants load, report routes
  // render neither the page nor a refusal — no data calls fire early.
  const reportPending = (!isAdmin
    && (pathname === '/reports' || pathname.startsWith('/reports/')
      || pathname === '/sales' || pathname === '/stock-items')
    && !reportGrants.ready)
    // Rights not known yet: neither page nor refusal renders.
    || myRights === null;
  const guardHref = pathname === '/reports' ? '/reports' : pageHref;
  // /home is only a landing redirector now (owner, 15 Dec 2026: no
  // Modules page): it sends the account to Dashboard when granted,
  // else its first granted page in menu order, else a plain no-access
  // notice. The guard must not refuse it before that redirect runs.
  const routeDenied = pathname === '/home'
    || pathname === '/notifications' || pathname.startsWith('/notifications/')
    ? false
    : isAdmin
      ? !pathname.startsWith('/admin')
      : !reportPending
        && (pathname.startsWith('/admin') || (guardHref !== null && !linkVisible(guardHref)));
  // Sidebar sections stay collapsed to their headings; CLICKING a
  // heading slides its pages open (hover never expands — owner,
  // 15 Dec 2026). The section holding the current page is the resting
  // state and its heading is tinted.
  const activeGroup = visibleGroups.find((g) => g.links.some(([href]) => isActive(href)))?.title ?? visibleGroups[0]?.title ?? '';
  // SaaS Admin (owner, 6 Dec 2026): the Admin menu is FLAT — every page
  // listed at all times, no hover-to-open sections. Other accounts keep
  // the collapsed hover sections.
  // Owner on Dashboard (26 Dec 2026 defect): Dashboard is the flat,
  // headingless group, so the resting state opened NO titled section
  // and the sidebar showed only the Dashboard link — the navigation
  // looked like it would not open. The Owner's first titled section
  // is the resting open section whenever the current page sits in no
  // titled section; clicking headings still toggles as before.
  const restingGroup = isOwner && !activeGroup
    ? (visibleGroups.find((g) => g.title)?.title ?? activeGroup)
    : activeGroup;
  const shownGroup = isAdmin ? (visibleGroups[0]?.title ?? '') : (openGroup === null ? restingGroup : openGroup);
  const pageName =
    visibleGroups.flatMap((g) => g.links).find(([href]) => href === activeHref)?.[1] ??
    navGroups.flatMap((g) => g.links).find(([href]) => href === pageHref)?.[1] ??
    ROUTE_TITLES[pathname] ??
    (pathname.split('/').filter(Boolean).pop() ?? 'Dashboard')
      .replace(/-/g, ' ')
      .replace(/\b\w/g, (c) => c.toUpperCase());
  const companyLine = profile.company
    ? `${profile.company.name}${profile.company.code ? ` [${profile.company.code}]` : ''}`
    : '';
  // Branch staff: the sidebar shows their single fixed branch (never
  // simply the first company branch). Management keeps the first.
  const ownBranchId = singleBranchIdOf(me as MeBranchInfo);
  const ownBranch = assignedBranchesOf(me as MeBranchInfo).find((b) => b.id === ownBranchId);
  const branchLine = isAdmin
    ? ''
    : isOwner
      ? (homeBranch?.name ?? '')
      : (profile.branches.find((b) => b.id === ownBranchId)?.name ?? ownBranch?.name ?? '');
  // Assigned counter, read-only under the branch (sidebar) and in
  // the header profile menu. Owner/SaaS Admin never operate a
  // counter, so no line for them; a Manager-authorised account
  // (counters.manage / mayUseAnyCounter) with no assigned counter
  // works any counter, so no "No counter assigned" either — that
  // clear state is for a plain unbound employee only, and only
  // once /auth/me actually carries the field.
  const assignedCounterName = (() => {
    const c = me.assignedCounter;
    if (!c || typeof c === 'string') return '';
    return c.name ?? c.counterName ?? c.counter_name ?? '';
  })();
  const assignedCounterId = (() => {
    const c = me.assignedCounter;
    if (!c) return '';
    if (typeof c === 'string') return c;
    return c.id ?? c.counterId ?? c.counter_id ?? '';
  })();
  const mayUseAnyCounter = !!me.mayUseAnyCounter
    || (typeof me.assignedCounter === 'object' && !!me.assignedCounter?.mayUseAnyCounter)
    || (me.rights ?? []).includes('*')
    || ((me.rights ?? []).includes('counters.manage')
      && !(me.revokedRights ?? []).includes('counters.manage'));
  const counterLine = isAdmin || isOwner || !('assignedCounter' in me)
    ? ''
    : assignedCounterId
      ? `Counter: ${assignedCounterName || 'Assigned counter'}`
      : mayUseAnyCounter
        ? ''
        : 'No counter assigned';
  const toggleFavourite = async (href: string, text: string) => {
    const pinned = favourites.includes(href);
    if (!pinned && favourites.length >= MAX_FAVOURITES) {
      setFavNotice(`Favourites full (${MAX_FAVOURITES}) — unpin a page first.`);
      return;
    }
    const previous = favourites;
    setFavourites(pinned ? favourites.filter((h) => h !== href) : [...favourites, href]);
    setFavNotice('');
    try {
      // Exact contract: POST {href} pins, POST /unpin {href} unpins.
      if (pinned) await api('/auth/favourites/unpin', { method: 'POST', body: JSON.stringify({ href }) });
      else await api('/auth/favourites', { method: 'POST', body: JSON.stringify({ href }) });
    } catch (err: any) {
      setFavourites(previous);
      setFavNotice(err?.message ?? `Could not ${pinned ? 'unpin' : 'pin'} ${text}.`);
    }
  };
  // Favourite rows resolve back to visible menu links: a revoked grant
  // hides the favourite automatically; Dashboard itself is never pinned
  // (it already heads the menu).
  const favouriteLinks = favourites
    .map((favHref) => navGroups.flatMap((g) => g.links).find(([href]) => href === favHref))
    .filter((l): l is [string, string] => !!l && l[0] !== '/company' && l[0] !== '/admin' && linkVisible(l[0]));
  // Package name above the user name in the side menu (owner,
  // 17 Dec 2026), every portal/theme/mode: branch staff see their
  // single branch's package; management sees the one package when
  // every branch shares it, else "Multiple packages"; SaaS Admin
  // (platform, no company package) reads "Platform".
  // Correct the stored-plan spelling "Trail" at display time so the
  // side menu reads "Trial" in every portal, even before any stored
  // plan/snapshot name is renamed.
  const normalizePackageName = (name?: string | null) =>
    name?.trim().replace(/\bTrail\b/gi, 'Trial') || null;
  const branchPackageNames = [...new Set(
    profile.branches
      .map((b) => normalizePackageName(b.plan_name))
      .filter((n): n is string => !!n),
  )];
  const ownPackageName = normalizePackageName(
    profile.branches.find((b) => b.id === ownBranchId)?.plan_name,
  );
  const packageName = isAdmin
    ? 'Platform'
    : !isOwner && ownPackageName
      ? ownPackageName
      : branchPackageNames.length === 1
        ? branchPackageNames[0]
        : branchPackageNames.length > 1
          ? 'Multiple packages'
          : 'No package';
  const identity: ShellIdentity = {
    name: identityPatch.name ?? me.name ?? me.fullName ?? me.displayName ?? me.roles[0] ?? 'My Account',
    designation: identityPatch.designation ?? me.designation ?? me.roles.join(' · '),
    packageName,
    counterLine: counterLine || null,
    email: identityPatch.email ?? me.email ?? null,
    phone: identityPatch.phone !== undefined ? identityPatch.phone : (me.phone ?? null),
    totpEnrolled: me.totpEnrolled, totpSuspended: me.totpSuspended,
  };
  // What the hamburger actually controls at this width: the slide-over
  // drawer at <=64rem, the expanded/rail sidebar above it. Label and
  // aria-expanded report that state, never a stale drawer flag.
  const navExpanded = drawerMode ? drawerOpen : !collapsed;
  return (
    <div>
      <header className="gv-header">
        <button
          ref={menuBtnRef}
          type="button"
          className="gv-menu-btn"
          aria-label={navExpanded ? 'Close navigation menu' : 'Open navigation menu'}
          aria-expanded={navExpanded}
          aria-controls="gv-primary-nav"
          onClick={() => {
            // True toggle in both modes. Drawer width: open/close the
            // slide-over. Desktop: the button is hidden and the
            // sidebar is always present; if it is invoked there
            // anyway (keyboard/assistive tech), it toggles the rail
            // both ways — never a dead click, never one-way.
            if (drawerMode) {
              setDrawerOpen((value) => !value);
              return;
            }
            setDrawerOpen(false);
            toggleCollapsed();
          }}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <path d="M4 6.5h16M4 12h16M4 17.5h16" />
          </svg>
        </button>
        {/* GoldVault icon + name above the menu (owner, 15 Dec 2026):
            block width = menu width; rail = icon only + tooltip. */}
        <span
          className={`gv-header-brand${collapsed ? ' is-rail' : ''}`}
          title={profile.company?.software_name || 'GoldVault'}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="gv-header-brand-icon" src="/brand/icon-192.webp" alt="" width={192} height={192} />
          <span className="gv-brand-text">
            <span className="gv-header-brand-name">{profile.company?.software_name || 'GoldVault'}</span>
            {!profile.company?.software_name && (
              <span className="gv-tagline">Every gram. Every rupee. Accounted.</span>
            )}
          </span>
        </span>
        <span className="gv-header-sep" aria-hidden="true">·</span>
        <h1 className="gv-page-name" title={pageName}>{pageName}</h1>
        <span className="spacer" />
        {/* Light/Dark toggle in the top bar, always visible
            (owner, 16 Dec 2026) — moved out of the profile menu. */}
        <ModeToggle saveToAccount />
        <NotificationBell />
        {/* Top-right profile menu (owner, 15 Dec 2026): Name, Edit
            Profile, Reset Password, Reset Authentication, Logout —
            where the bare Sign out button was. */}
        <ProfileMenu
          identity={identity}
          companyLine={companyLine}
          branchLine={branchLine}
          onIdentityChange={(next) => setIdentityPatch((prev) => ({ ...prev, ...next }))}
          onSignOut={signOut}
          requestedAction={profileAction}
          onRequestedHandled={() => setProfileAction(null)}
        />
      </header>
      <div className="gv-shell">
        {drawerOpen && (
          <div className="gv-nav-backdrop" aria-hidden="true" onClick={() => closeDrawer(true)} />
        )}
        <nav
          id="gv-primary-nav"
          aria-label="Primary navigation"
          className={`gv-sidebar${collapsed ? ' is-rail' : ''}${drawerOpen ? ' is-open' : ''}`}
        >
          <div className="gv-nav-drawer-head">
            <span className="gv-nav-drawer-brand">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img className="gv-nav-brand-icon" src="/brand/icon-192.webp" alt="" width={192} height={192} />
              <span className="gv-brand-text">
                <span className="gv-brand">{profile.company?.software_name || 'GoldVault'}</span>
                {!profile.company?.software_name && (
                  <span className="gv-tagline">Every gram. Every rupee. Accounted.</span>
                )}
              </span>
            </span>
            <button
              ref={drawerCloseRef}
              type="button"
              className="gv-nav-close"
              aria-label="Close navigation menu"
              onClick={() => closeDrawer(true)}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <path d="M18 6 6 18M6 6l12 12" />
              </svg>
            </button>
          </div>
          {/* Top of the menu = company icon + company name (owner,
              15 Dec 2026); empty placeholder place when the company
              has not added an icon. GoldVault brand lives in the
              header above the menu, not here. */}
          {companyLine && (
            <div
              className="gv-nav-company"
              title={[companyLine, branchLine, counterLine].filter(Boolean).join(' — ')}
              onMouseEnter={(e) => { if (collapsed) setRailTip({ label: [companyLine, branchLine, counterLine].filter(Boolean).join(' — '), top: e.currentTarget.getBoundingClientRect().top + e.currentTarget.offsetHeight / 2 }); }}
              onMouseLeave={() => setRailTip(null)}
            >
              <CompanyLogoMark company={profile.company} companyName={profile.company?.name} />
              <span className="gv-nav-company-text">
                <span className="gv-nav-company-name">{companyLine}</span>
                {branchLine && <span className="gv-nav-company-branch">{branchLine}</span>}
                {counterLine && <span className="gv-nav-company-branch">{counterLine}</span>}
              </span>
            </div>
          )}
          <div className="gv-nav-scroll" ref={navScrollRef}>
          {visibleGroups.map((g) => {
            const open = shownGroup === g.title;
            const hasActive = g.title === activeGroup;
            const renderRow = (href: string, text: string, inFavourites: boolean) => {
              const pinned = favourites.includes(href);
              const pinnable = href !== '/company' && href !== '/admin';
              return (
                <div className="gv-nav-row" key={`${inFavourites ? 'fav-' : ''}${href}`}>
                  <a
                    href={href}
                    title={text}
                    data-label={text}
                    aria-current={!inFavourites && isActive(href) ? 'page' : undefined}
                    className={`gv-nav-link${isActive(href) ? ' active' : ''}`}
                    onClick={() => setDrawerOpen(false)}
                    onMouseEnter={(e) => { if (collapsed) setRailTip({ label: text, top: e.currentTarget.getBoundingClientRect().top + e.currentTarget.offsetHeight / 2 }); }}
                    onMouseLeave={() => setRailTip(null)}
                    onFocus={(e) => { if (collapsed) setRailTip({ label: text, top: e.currentTarget.getBoundingClientRect().top + e.currentTarget.offsetHeight / 2 }); }}
                    onBlur={() => setRailTip(null)}
                  >
                    <NavIcon href={href} />
                    <span className="gv-nav-label">{text}</span>{href === '/admin/reminders' && reminderDue > 0 && <span className="gv-nav-badge" aria-label={`${reminderDue} reminders due`}>{reminderDue}</span>}
                  </a>
                  {pinnable && (
                    <button
                      type="button"
                      className={`gv-nav-pin${pinned ? ' is-pinned' : ''}`}
                      aria-pressed={pinned}
                      aria-label={pinned ? `Unpin ${text} from favourites` : `Pin ${text} to favourites`}
                      title={pinned ? 'Unpin from favourites' : 'Pin to favourites'}
                      onClick={() => toggleFavourite(href, text)}
                    >
                      <svg viewBox="0 0 24 24" fill={pinned ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <path d="M9 4h6l-1 7 3.5 3.5H6.5L10 11Z" /><path d="M12 14.5V21" />
                      </svg>
                    </button>
                  )}
                </div>
              );
            };
            const links = g.links.map(([href, text]) => renderRow(href, text, false));
            // Favourites block directly under Dashboard (owner,
            // 15 Dec 2026); empty = no block, no heading.
            const favouritesBlock = favouriteLinks.length > 0 ? (
              <div className="gv-nav-group gv-nav-favourites" key="favourites">
                <div className="gv-nav-heading gv-nav-favourites-heading" aria-hidden="true"><span>Favourites</span></div>
                <div className="gv-nav-links open">
                  <div className="gv-nav-links-inner">
                    {favouriteLinks.map(([href, text]) => renderRow(href, text, true))}
                  </div>
                </div>
              </div>
            ) : null;
            if (isAdmin || g.flat) {
              // SaaS Admin: every page is a main menu — one flat list of
              // plain names, no group heading, nothing nested. The
              // Dashboard link at the top is likewise headingless.
              // Favourites sit directly under Dashboard.
              return (
                <Fragment key={g.title || 'dashboard'}>
                  <div className="gv-nav-group">
                    <div className="gv-nav-links open">
                      <div className="gv-nav-links-inner">
                        {isAdmin ? links.slice(0, 1) : links}
                      </div>
                    </div>
                  </div>
                  {favouritesBlock}
                  {isAdmin && links.length > 1 && (
                    <div className="gv-nav-group" key={`${g.title}-rest`}>
                      <div className="gv-nav-links open">
                        <div className="gv-nav-links-inner">{links.slice(1)}</div>
                      </div>
                    </div>
                  )}
                </Fragment>
              );
            }
            return (
              <Fragment key={g.title}>
              {g === visibleGroups[0] && !visibleGroups.some((v) => v.flat) && !isAdmin && favouritesBlock}
              <div className="gv-nav-group" key={g.title}>
                <button
                  type="button"
                  className={`gv-nav-heading${hasActive ? ' has-active' : ''}`}
                  aria-expanded={open}
                  onClick={() => setOpenGroup(open ? '' : g.title)}
                >
                  <span>{g.title}</span>
                  <span className={`gv-nav-chevron${open ? ' open' : ''}`} aria-hidden="true" />
                </button>
                <div className={`gv-nav-links${open ? ' open' : ''}`}>
                  <div className="gv-nav-links-inner">{links}</div>
                </div>
              </div>
              </Fragment>
            );
          })}
          </div>
          {favNotice && <p className="gv-nav-fav-notice" role="status">{favNotice}</p>}
          {/* Separate package placeholder above the menu footer/person
              (owner, 17 Dec 2026): full menu width, reserved three-line
              height, wraps without truncation in every portal. The
              collapsed rail hides it; the person tooltip carries it. */}
          <div className="gv-nav-package" aria-label={`Package: ${packageName}`}>
            <span>{packageName}</span>
          </div>
          <div className="gv-sidebar-foot">
            {/* Name + designation at the bottom of the side menu
                (owner, 15 Dec 2026), pinned below the scrolling nav. */}
            <SidebarIdentity
              identity={identity}
              collapsed={collapsed}
              onOpen={() => { setDrawerOpen(false); setProfileAction('edit'); }}
              onHover={(label, top) => setRailTip(label && top !== undefined ? { label, top } : null)}
            />
            {/* Elegant icon toggle (owner, 15 Dec 2026): no "Collapse"
                word — a panel/chevron pill button beside the identity
                block, tooltip + aria-label name the action. */}
            <button
              type="button"
              className={`gv-nav-collapse gv-menu-toggle${collapsed ? ' is-collapsed' : ''}`}
              aria-expanded={!collapsed}
              aria-label={collapsed ? 'Expand menu' : 'Collapse menu'}
              title={collapsed ? 'Expand menu' : 'Collapse menu'}
              onClick={toggleCollapsed}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="3" y="4.5" width="18" height="15" rx="3" />
                <path d="M9.5 4.5v15" />
                <path className="gv-menu-toggle-chevron" d="m16.5 9.5-2.5 2.5 2.5 2.5" />
              </svg>
            </button>
          </div>
        </nav>
        {collapsed && railTip && (
          <div className="gv-nav-tooltip" style={{ top: railTip.top }} aria-hidden="true">{railTip.label}</div>
        )}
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
          {profile.subscriptionAlert && pathname !== '/company/subscription' && (() => {
            const a = profile.subscriptionAlert;
            const text =
              a.status === 'expired'
                ? `${a.branchName} subscription expired — grace ended ${a.graceEndsOn}.`
                : a.status === 'grace'
                  ? `${a.branchName} subscription is in its grace period until ${a.graceEndsOn}.`
                  : a.status === 'suspended'
                    ? `${a.branchName} subscription is suspended.`
                    : a.status === 'trialing'
                      ? `${a.branchName} trial ends ${a.trialEndsOn ?? a.periodEnd} — ${Math.max(a.daysRemaining, 0)} day(s) remaining.`
                      : `${a.branchName} subscription ends ${a.periodEnd} — ${Math.max(a.daysRemaining, 0)} day(s) remaining.`;
            const canRenew = isOwner || (!!myRights && !myRights.includes('*')
              ? myRights.includes('company_admin.manage')
                && !(me?.revokedRights ?? []).includes('company_admin.manage')
              : !!myRights);
            return (
              <div className="gv-main" style={{ paddingBottom: 0 }}>
                <div
                  role="alert"
                  className="gv-card"
                  style={{
                    padding: '0.7rem 1rem', display: 'flex', gap: '0.75rem', flexWrap: 'wrap', alignItems: 'center',
                    borderColor: a.status === 'expired' || a.status === 'suspended' ? 'var(--gv-danger)' : 'var(--gv-accent)',
                  }}
                >
                  <strong>{text}</strong>
                  {a.branchesAffected > 1 && <span className="gv-muted">{a.branchesAffected} branches need attention.</span>}
                  <span style={{ flex: 1 }} />
                  {canRenew && <a href="/company/subscription">Subscription</a>}
                </div>
              </div>
            );
          })()}
          <main className="gv-main">
            {!routeDenied && !reportPending && pathname !== '/home' && <ShortcutKeysHost />}
            <SaveConfirmHost />
            {!routeDenied && <AnnouncementBanner />}
            {!routeDenied && ['/gold-cash/receive', '/gold-cash/payment', '/gold-cast', '/gold-cast-jewellery', '/jewellery-order', '/jewellery-receive', '/old-gold-purchase', '/sales'].includes(pathname) && <VisitBar />}
            {pathname === '/home' ? (
              !homeReady ? (
                <WaitState size="md" />
              ) : firstVisibleHref ? (
                <HomeRedirect target={firstVisibleHref} />
              ) : (
                <div className="gv-card" style={{ padding: '1rem' }}>
                  <h2 style={{ marginTop: 0 }}>{identity.name}</h2>
                  {identity.designation && <p className="gv-muted">{identity.designation}</p>}
                  <p className="gv-muted">No pages are assigned to your account yet.</p>
                  <button type="button" className="gv-btn-secondary" onClick={signOut}>Logout</button>
                </div>
              )
            ) : reportPending ? (
              <WaitState size="md" />
            ) : routeDenied ? (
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
