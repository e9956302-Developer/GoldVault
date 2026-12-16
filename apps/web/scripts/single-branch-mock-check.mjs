// Mocked local prod check: single-branch employee (16 Dec 2026).
// Mock API on :3999, next start on :3998 (spawned by caller), headless
// Chromium via CDP. Manager matrix + Owner dashboard + staff form.
import http from 'node:http';
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';

const OUT = process.env.SHOT_DIR || '/home/hatch/workspace/your_files/single-branch-shots';
mkdirSync(OUT, { recursive: true });
let failures = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures += 1;
};

const MAIN = { id: 'branch-main', name: 'Main Branch', code: 'MB-001', is_opened: true };
const SECOND = { id: 'branch-second', name: 'Second Branch', code: 'SB-002', is_opened: true };
let persona = 'manager';
const rights = [
  'dashboard.view', 'gold_cast.view', 'gold_cast.add', 'gold_cash.view', 'gold_cash.receive.add',
  'reports.view', 'reports.stock_report.view', 'company_admin.manage',
];
const me = () => persona === 'owner'
  ? {
      employeeId: 'emp-owner', id: 'emp-owner', name: 'Owner Sahib', email: 'owner@test.local',
      roles: ['Owner'], rights: ['*'], revokedRights: [], modules: ['reports', 'hr_payroll', 'gold_cast', 'gold_cash'],
      totpPending: false, branchId: null, branch: null, assignedBranches: [],
    }
  : {
      employeeId: 'emp-mgr', id: 'emp-mgr', name: 'Waqar Manager', email: 'mgr@test.local',
      roles: ['Manager'], rights, revokedRights: [], modules: ['reports', 'hr_payroll', 'gold_cast', 'gold_cash'],
      totpPending: false, branchId: MAIN.id,
      branch: { id: MAIN.id, name: MAIN.name, code: MAIN.code },
      assignedBranches: [{ ...MAIN, isPrimary: true }],
    };
const pageKeys = [
  'reports.party_balances', 'reports.party_ledger', 'reports.stock_report', 'reports.cash_in_hand',
  'reports.daily_summary', 'reports.registers', 'reports.print_templates', 'reports.print_voucher',
  'hr_payroll.salary_setup', 'hr_payroll.attendance', 'ready_made_sales.stock_items',
];
const summary = {
  boxes: {
    net: { gold: 100, amount: 500000, growth: { gold: { pct: 1 }, amount: { pct: 2 } } },
    assets: { gold: 150, amount: 700000, split: { stock: { gold: 100, amount: 400000 }, counter: { gold: 10, amount: 100000 }, receivable: { gold: 40, amount: 200000 } } },
    liabilities: { gold: 50, amount: 200000, largestPayable: null },
  },
  perBranch: [{ branchId: MAIN.id, branchName: MAIN.name, netGold: 100, netAmount: 500000 }],
  unallocatedPartyNet: null, missingRateBranchIds: [],
};
const seen = [];
const api = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const path = url.pathname.replace(/^\/api/, '');
  seen.push(`${req.method} ${path}${url.search}`);
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', '*');
  res.setHeader('Access-Control-Allow-Methods', '*');
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
  const json = (body) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  if (path === '/auth/me') return json(me());
  if (path === '/company/profile') return json({
    company: { id: 'co-1', name: 'Gujrat Jewellers', status: 'active', code: 'GJ', theme_key: null },
    branches: [MAIN, SECOND], device: null, homeBranch: MAIN,
  });
  if (path === '/modules') return json([{ module_key: 'reports', granted_to_company: true, pages: pageKeys.map((k) => ({ page_key: k, display_name: k, granted_to_company: true })) }]);
  if (path === '/auth/favourites') return json({ favourites: [], count: 0, max: 8 });
  if (path === '/dashboard/business-summary') return json(summary);
  if (path === '/dashboard/branch') return json({
    branchId: url.searchParams.get('branchId'), date: '2026-12-16',
    sales: { count: 2, amount: 1000 }, purchases: { count: 1, amount: 500 },
    cashInHand: { gold: 10, amount: 5000 }, overdueRepairs: 0, overdueWorkshop: 0,
    overdueMelting: 0, partiesWithBalances: 3, occasionsToday: 0,
  });
  if (path === '/reports/stock') return json({ branchId: url.searchParams.get('branchId'), stock: [], inTransit: [] });
  if (path === '/company/staff' && req.method === 'GET') return json([{
    id: 'emp-mgr', full_name: 'Waqar Manager', login_email: 'mgr@test.local',
    home_branch_id: null, is_active: true,
    roles: [{ id: 'role-mgr', name: 'Manager' }],
    branches: [{ id: MAIN.id, name: MAIN.name, is_primary: true }],
  }]);
  if (path === '/company/roles') return json([
    { id: 'role-owner', name: 'Owner', rights: ['*'] },
    { id: 'role-mgr', name: 'Manager', rights },
  ]);
  if (path === '/company/branches') return json([MAIN, SECOND]);
  if (path.startsWith('/gold-rates/current')) return json({ rate: '25000' });
  if (path.startsWith('/gold-rates')) return json([]);
  if (path.startsWith('/notifications')) return json({ items: [], unread: 0 });
  // Lists/pickers default to empty arrays; single-object endpoints to {}.
  if (/\/(picker|list)/.test(path) || req.method === 'GET') return json([]);
  return json({});
});
await new Promise((r) => api.listen(3999, r));

// ---- headless chromium via CDP ----
const chromeBin = '/home/hatch/.cache/ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-linux64/chrome-headless-shell';
const chrome = spawn(chromeBin, [
  '--headless', '--disable-gpu', '--no-sandbox', '--remote-debugging-port=3997',
  '--window-size=1400,1000', 'about:blank',
], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let wsUrl = null;
for (let i = 0; i < 50 && !wsUrl; i += 1) {
  try {
    const targets = await (await fetch('http://localhost:3997/json')).json();
    wsUrl = targets.find((t) => t.type === 'page')?.webSocketDebuggerUrl;
  } catch { /* not up yet */ }
  if (!wsUrl) await sleep(200);
}
const ws = new WebSocket(wsUrl);
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let msgId = 0;
const pending = new Map();
ws.addEventListener('message', (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
});
const cdp = (method, params = {}) => new Promise((resolve) => {
  msgId += 1; pending.set(msgId, resolve);
  ws.send(JSON.stringify({ id: msgId, method, params }));
});
await cdp('Page.enable');
await cdp('Runtime.enable');
const evaluate = async (expression) => {
  const m = await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (m.result?.exceptionDetails) throw new Error(JSON.stringify(m.result.exceptionDetails).slice(0, 400));
  return m.result?.result?.value;
};
const goto = async (path) => {
  await cdp('Page.navigate', { url: `http://localhost:3998${path}` });
  await sleep(3500);
};
const shot = async (name) => {
  const m = await cdp('Page.captureScreenshot', { format: 'png' });
  writeFileSync(`${OUT}/${name}.png`, Buffer.from(m.result.data, 'base64'));
  console.log(`shot ${name}.png`);
};
const branchFields = () => evaluate(`(() => {
  const els = [...document.querySelectorAll('input[aria-label="Branch"], input[aria-label="Branch filter"], input[aria-label="From branch"]')];
  return els.map((e) => ({ label: e.getAttribute('aria-label'), value: e.value, readOnly: e.readOnly, placeholder: e.placeholder }));
})()`);
const bodyText = () => evaluate(`document.body.innerText.slice(0, 4000)`);

// sign in (mock token)
await goto('/login');
await evaluate(`localStorage.setItem('gv-token', 'mock-token'); localStorage.setItem('gv-device-token', 'mock-device'); true`);

// Manager: Gold Cast
persona = 'manager';
await goto('/gold-cast');
let fields = await branchFields();
check('manager gold-cast: branch is read-only Main label, no selector',
  fields.length >= 1 && fields.every((f) => f.readOnly) && fields[0].value === 'MB-001 - Main Branch',
  JSON.stringify(fields));
check('manager gold-cast: no Second Branch option anywhere',
  !(await bodyText()).includes('SB-002'));
await shot('manager-gold-cast');

// Manager: Gold/Cash Receive
await goto('/gold-cash/receive');
fields = await branchFields();
check('manager gold-cash receive: branch read-only Main label',
  fields.length >= 1 && fields.every((f) => f.readOnly) && fields[0].value === 'MB-001 - Main Branch',
  JSON.stringify(fields));
await shot('manager-gold-cash-receive');

// Manager: dashboard
seen.length = 0;
await goto('/company');
let text = await bodyText();
check('manager dashboard: own branch label, no All branches picker',
  text.includes('MB-001 - Main Branch') && !text.includes('All branches'));
check('manager dashboard: summary requested for own branch only',
  seen.some((s) => s.includes('/dashboard/business-summary') && s.includes('branchIds=branch-main')),
  seen.filter((s) => s.includes('dashboard')).join(' | '));
await shot('manager-dashboard');

// Manager: stock report
await goto('/reports/stock');
fields = await branchFields();
check('manager stock report: branch read-only Main label',
  fields.length >= 1 && fields.every((f) => f.readOnly) && fields[0].value === 'MB-001 - Main Branch',
  JSON.stringify(fields));
await shot('manager-stock-report');

// Owner: dashboard picker retained
persona = 'owner';
await goto('/company');
text = await bodyText();
check('owner dashboard: branch picker retained (All branches + both branches)',
  text.includes('All branches') && text.includes('Main Branch') && text.includes('Second Branch'));
await shot('owner-dashboard');

// Owner: staff form single dropdown
await goto('/company/staff');
await evaluate(`(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent.includes('Create New Employee')); if (b) b.click(); return !!b; })()`);
await sleep(1200);
fields = await branchFields();
text = await bodyText();
check('staff create: exactly one Branch dropdown, no multi-select checkboxes',
  fields.length === 1 && !fields[0].readOnly && !text.includes('Branches this person may work at'),
  JSON.stringify(fields));
await shot('owner-staff-create');

console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILURE(S)`);
ws.close(); chrome.kill(); api.close();
process.exit(failures === 0 ? 0 : 1);
