// Counter plan Lane D harness (24 Dec 2026): static regression
// checks for the web counter integration — staff assignment,
// counter-wise Balance/Expected with overall separate, own-counter
// session picker, products/stock-items breakdown, opening counter
// picker, stock transfer UI, report counter filter/breakdown.
// Run: node scripts/counter-lane-d-harness.mjs (exit 1 on failure)
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const src = join(fileURLToPath(new URL('.', import.meta.url)), '..', 'src');
const read = (rel) => readFileSync(join(src, rel), 'utf8');
let failures = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures += 1;
}

// Balance preview passes the form session; counter is the basis,
// overall carried separately.
const hook = read('components/use-party-balance.ts');
check('preview passes counterSessionId', hook.includes('counterSessionId=${encodeURIComponent(counterSessionId)}'));
check('counter_* is the balance basis, overall separate',
  hook.includes('counter_gold_balance') && hook.includes('overall_gold_balance'));
const panel = read('components/party-balance-panel.tsx');
check('panel labels counter Balance + Expected + Overall',
  panel.includes('Balance${') && panel.includes("'Expected'") && panel.includes("'Overall'"));

// Every transaction page uses the shared panel; session pages pass
// their session to the preview.
const sessionPages = [
  'app/(shell)/gold-cast/page.tsx', 'app/(shell)/gold-cast-jewellery/page.tsx',
  'app/(shell)/jewellery-order/page.tsx', 'app/(shell)/jewellery-receive/page.tsx',
  'app/(shell)/old-gold-purchase/page.tsx', 'components/gold-cash-page.tsx',
  'components/sales-stock-items-page.tsx',
];
for (const rel of sessionPages) {
  const s = read(rel);
  check(`${rel} counter balance panel + session preview`,
    s.includes('<PartyBalancePanel') && s.includes('usePartyBalance(fPartyId, fSessionId)'));
}
for (const rel of [
  'app/(shell)/gold-conversions/page.tsx', 'app/(shell)/melting/page.tsx',
  'app/(shell)/workshop/page.tsx', 'app/(shell)/repairs/page.tsx',
]) {
  check(`${rel} counter balance panel`, read(rel).includes('<PartyBalancePanel'));
}
check('repairs deliver preview passes its session',
  read('app/(shell)/repairs/page.tsx').includes("usePartyBalance(deliverFor?.party_id ?? '', dSessionId)"));

// Session picker: own counter only for plain employees (i_may_open),
// all counters for a Manager — every picker page filters on it.
const pickerPages = [
  ...sessionPages,
  'app/(shell)/expenses/page.tsx', 'app/(shell)/transfers/page.tsx',
  'app/(shell)/repairs/page.tsx', 'app/(shell)/hr/page.tsx',
];
for (const rel of pickerPages) {
  check(`${rel} session picker own-counter filter`,
    read(rel).includes('c.open_session_id && c.i_may_open'));
}

// Staff form/details single counter assignment + warning.
const staff = read('app/(shell)/company/staff/page.tsx');
check('staff loads assignment options', staff.includes('/counters/assignment-options'));
check('staff create + edit assign the one counter',
  (staff.match(/\/assign`/g) ?? []).length >= 2);
check('staff reassignment open-session warning',
  staff.includes('has an open session — close it before reassigning'));
check('staff details + table show counter',
  staff.includes('assignmentOf(detailsStaff.id)?.counter_name')
  && staff.includes('<th>Counter</th>'));

// Products / Stock Items breakdown.
const products = read('app/(shell)/products/page.tsx');
check('products counter breakdown in list/details/export',
  products.includes('counter_breakdown') && products.includes('By counter:')
  && products.includes("'Counter breakdown'"));
const stockItems = read('components/sales-stock-items-page.tsx');
check('stock items counter column/filter/details/export',
  stockItems.includes('itemCounterFilter') && stockItems.includes('detailsItem.counter_name')
  && stockItems.includes("header: 'Counter'"));

// Opening Stock/Balances per-line counter picker, sent as counterId.
const openings = read('components/opening-balances-stock-page.tsx');
check('openings counter picker both sections',
  (openings.match(/lineCounterOptions\(props\.counters/g) ?? []).length === 2);
check('openings lines send counterId + details show counter',
  (openings.match(/counterId: l\.counterId \|\| undefined/g) ?? []).length === 2
  && openings.includes("l.counter_name ?? 'Branch default'"));

// Stock transfer request/approval/history on Counters, party
// transfer UI untouched beside it.
const counters = read('app/(shell)/counters/page.tsx');
check('counters page mounts stock transfers + keeps party transfers',
  counters.includes('<CounterStockTransfers') && counters.includes('Party balance transfers'));
const stockTransfers = read('components/counter-stock-transfers.tsx');
check('stock transfer request/approve/reject/history/export',
  stockTransfers.includes("api('/counter-stock-transfers'")
  && stockTransfers.includes('/${action}`')
  && stockTransfers.includes('Pending stock approvals')
  && stockTransfers.includes('Stock transfer history')
  && stockTransfers.includes('ListExportButtons'));
check('stock transfer form F2/Esc shortcuts',
  stockTransfers.includes("e.key === 'F2'") && stockTransfers.includes("e.key === 'Escape'"));

// Reports counter filter/breakdown.
const partyReport = read('app/(shell)/reports/party-balances/page.tsx');
check('party balances report counter filter + breakdown',
  partyReport.includes('/reports/counters') && partyReport.includes('counterId')
  && partyReport.includes('breakdownText') && partyReport.includes('Overall'));
const stockReport = read('app/(shell)/reports/stock/page.tsx');
check('stock report counter filter + breakdown',
  stockReport.includes('/reports/counters?branchId=') && stockReport.includes('counterId')
  && stockReport.includes('breakdownText') && stockReport.includes('Branch '));

console.log(failures ? `\n${failures} FAILURES` : '\nALL PASS');
process.exit(failures ? 1 : 0);
