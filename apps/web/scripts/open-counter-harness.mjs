// Open Counter link visibility harness (owner, 16 Dec 2026).
// Mirrors NoCounterSessionText: link iff a closed counter in branch has
// i_may_open (server: assigned OR counters.manage/'*' employee) AND the
// employee holds a counters right with counters.view not revoked.
const canOpen = (counters, branchId, rights, revoked) =>
  counters.some((c) => !c.open_session_id && c.i_may_open && (!branchId || c.branch_id === branchId))
  && !!rights && !revoked.includes('counters.view')
  && (rights.includes('*') || rights.some((r) => r.startsWith('counters.')));

const closed = (i_may_open) => [{ branch_id: 'br-1', open_session_id: null, i_may_open }];
const cases = [
  ['Manager manage, unassigned (server i_may_open=true)', canOpen(closed(true), 'br-1', ['counters.view', 'counters.manage'], []), true],
  ['assigned employee counters.view', canOpen(closed(true), 'br-1', ['counters.view'], []), true],
  ['no counters right', canOpen(closed(true), 'br-1', ['gold_cast.create'], []), false],
  ['counters.view revoked', canOpen(closed(true), 'br-1', ['counters.view', 'counters.manage'], ['counters.view']), false],
  ['unassigned, no manage (i_may_open=false)', canOpen(closed(false), 'br-1', ['counters.view'], []), false],
  ['counter already open', canOpen([{ branch_id: 'br-1', open_session_id: 's1', i_may_open: true }], 'br-1', ['counters.view', 'counters.manage'], []), false],
  ['other branch only', canOpen([{ branch_id: 'br-2', open_session_id: null, i_may_open: true }], 'br-1', ['counters.view', 'counters.manage'], []), false],
];
let fail = 0;
for (const [name, got, want] of cases) {
  console.log(`${got === want ? 'PASS' : 'FAIL'} ${name}: ${got}`);
  if (got !== want) fail++;
}
process.exit(fail ? 1 : 0);
