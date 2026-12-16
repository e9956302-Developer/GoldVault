// Open Counter link visibility harness (owner, 16 Dec 2026; zero-counter
// fix 17 Dec 2026). Mirrors openCounterLinkVisible in
// apps/web/src/components/no-counter-session.tsx — keep in sync.
import { readFileSync } from 'node:fs';

const canOpen = (counters, branchId, rights, revoked, roles) => {
  if (!rights) return false;
  if (roles?.includes('Owner') && !roles.includes('SaaS Admin')) return false;
  if (revoked.includes('counters.view')) return false;
  const countersRight = rights.includes('*')
    || rights.some((r) => r.startsWith('counters.') && !revoked.includes(r));
  if (!countersRight) return false;
  const assignedClosed = counters.some((c) =>
    !c.open_session_id && c.i_may_open && (!branchId || c.branch_id === branchId));
  if (assignedClosed) return true;
  const canManage = rights.includes('counters.manage') && !revoked.includes('counters.manage');
  if (!canManage) return false;
  const branchMismatch = !!branchId && counters.length > 0
    && !counters.some((c) => c.branch_id === branchId);
  return !branchMismatch;
};

const closed = (i_may_open, branch_id = 'br-1') => [{ branch_id, open_session_id: null, i_may_open }];
const MGR = ['counters.view', 'counters.manage', 'counters.verify'];
const cases = [
  // The live bug: branch has NO counters at all — picker returns [],
  // so no closed row exists; Manager must still get the link.
  ['Manager manage + no counters exist', canOpen([], 'br-1', MGR, [], ['Manager']), true],
  ['Manager manage + closed counter unassigned (i_may_open=true)', canOpen(closed(true), 'br-1', MGR, [], ['Manager']), true],
  ['assigned view-only employee', canOpen(closed(true), 'br-1', ['counters.view'], [], ['Cashier']), true],
  ['no counters right, no counters', canOpen([], 'br-1', ['gold_cast.create'], [], ['Cashier']), false],
  ['no counters right, closed counter', canOpen(closed(true), 'br-1', ['gold_cast.create'], [], ['Cashier']), false],
  ['counters.view revoked (manage held)', canOpen([], 'br-1', MGR, ['counters.view'], ['Manager']), false],
  ['counters.manage revoked, no counters', canOpen([], 'br-1', MGR, ['counters.manage'], ['Manager']), false],
  ['counters.manage revoked, assigned closed counter', canOpen(closed(true), 'br-1', MGR, ['counters.manage'], ['Manager']), true],
  ['Owner account, no counters', canOpen([], 'br-1', ['*'], [], ['Owner']), false],
  ['Owner+Manager account, closed counter', canOpen(closed(true), 'br-1', ['*', ...MGR], [], ['Owner', 'Manager']), false],
  ['unassigned view-only, closed counter i_may_open=false', canOpen(closed(false), 'br-1', ['counters.view'], [], ['Cashier']), false],
  ['view-only, no counters exist', canOpen([], 'br-1', ['counters.view'], [], ['Cashier']), false],
  ['counter already open, view-only', canOpen([{ branch_id: 'br-1', open_session_id: 's1', i_may_open: true }], 'br-1', ['counters.view'], [], ['Cashier']), false],
  ['return form other branch, counters only at home', canOpen(closed(true, 'br-2'), 'br-1', MGR, [], ['Manager']), false],
  ['rights not loaded yet', canOpen([], 'br-1', null, [], ['Manager']), false],
];

// Sales and Gold Cast variants both render the shared component (the
// disabled "Counter session" select on Sales, the warning line on
// Gold Cast) and fetch the counters picker — no inline message.
for (const [name, path] of [
  ['Sales variant uses NoCounterSessionText + picker', 'apps/web/src/app/(shell)/sales/page.tsx'],
  ['Gold Cast variant uses NoCounterSessionText + picker', 'apps/web/src/app/(shell)/gold-cast/page.tsx'],
]) {
  const src = readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8');
  cases.push([name,
    src.includes('<NoCounterSessionText counters={counters}')
    && src.includes("api<CounterRow[]>('/counters?picker=1')"), true]);
}

let fail = 0;
for (const [name, got, want] of cases) {
  console.log(`${got === want ? 'PASS' : 'FAIL'} ${name}: ${got}`);
  if (got !== want) fail++;
}
process.exit(fail ? 1 : 0);
