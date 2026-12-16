// Single-branch employee harness (owner ruling, 16 Dec 2026): each
// employee belongs to ONE branch; the Manager/Employee portal has no
// branch selection anywhere — the branch is fixed from /auth/me and
// shown as a label. Company Admin/Owner keeps branch selection.
//
// Covers, with mocked me payloads (no API, no browser):
//   1. Manager, home null, assigned Main only -> branch resolves to Main,
//      no guidance error, branch shown as a read-only label.
//   2. Legacy multiple assigned branches -> still no selector; the
//      resolved/primary branch is the fixed branch.
//   3. Truly no branch assigned -> guidance error text; branch staff
//      never fall back to the first company branch.
//   4. Fallbacks: home branch object / resolved branchId only;
//      management accounts keep the first-profile-branch default.
//   5. Static wiring: no branch picker on employee pages (transactions,
//      dashboard, reports, lists, workshop, visits, transfers,
//      conversions, counters, openings, CRM, HR employee sections),
//      Owner pickers retained (dashboard, reports, visits filter, HR
//      salary filter, audit log), staff form single Branch dropdown.
// Run: node scripts/branch-selector-harness.mjs   (exit 1 on any failure)
import { readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const webRoot = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(webRoot, 'src');
let failures = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures += 1;
}

// ---- pure resolution logic, imported from the shipped module ----
const lib = await import(join(src, 'lib', 'assigned-branch.ts'));
const { assignedBranchesOf, defaultBranchIdOf, resolveSelectedBranchId, preferredBranchId, singleBranchIdOf, isManagementAccount, NO_BRANCH_MESSAGE } = lib;

const MAIN = { id: 'branch-main', name: 'Main Branch', code: 'MB-001', isPrimary: true };
const SECOND = { id: 'branch-second', name: 'Second Branch', code: 'SB-002', isPrimary: false };

// 1. Manager: home null, assigned Main Branch (API resolves branchId too,
//    but the web must work even while branchId is still null).
for (const me of [
  { branchId: null, branch: null, assignedBranches: [MAIN] },
  { branchId: MAIN.id, branch: null, assignedBranches: [MAIN] },
]) {
  const branches = assignedBranchesOf(me);
  check(`manager home-null assigned Main (branchId=${me.branchId}) resolves`,
    branches.length === 1 && resolveSelectedBranchId(branches, me, '') === MAIN.id,
    `branches=${branches.map((b) => b.code).join(',')}`);
}

// 2. Legacy multiple assigned: fixed branch is resolved/primary, no pick.
const multi = { branchId: null, branch: null, assignedBranches: [SECOND, MAIN] };
const multiBranches = assignedBranchesOf(multi);
check('multi assigned default is primary, not first listed',
  defaultBranchIdOf(multiBranches, multi) === MAIN.id);
check('multi assigned fixed branch is singleBranchIdOf (primary)',
  singleBranchIdOf(multi) === MAIN.id);
check('multi assigned resolved branchId wins as default',
  defaultBranchIdOf(multiBranches, { ...multi, branchId: SECOND.id }) === SECOND.id);
check('stale/cleared pick falls back to the default',
  resolveSelectedBranchId(multiBranches, multi, 'gone') === MAIN.id
  && resolveSelectedBranchId(multiBranches, multi, '') === MAIN.id);

// 3. Truly none.
const none = { branchId: null, branch: null, assignedBranches: [] };
check('no branch assigned -> no branches, no default, guidance text',
  assignedBranchesOf(none).length === 0
  && resolveSelectedBranchId([], none, '') === ''
  && NO_BRANCH_MESSAGE === 'No branch assigned — ask Company Admin to assign a branch in Staff',
  NO_BRANCH_MESSAGE);

// 4. Fallbacks for older payloads.
check('fallback: home branch object only',
  resolveSelectedBranchId(assignedBranchesOf({ branch: { id: 'b1', name: 'Main', code: 'MB-001' } }), {}, '') === 'b1');
check('fallback: resolved branchId only',
  resolveSelectedBranchId(assignedBranchesOf({ branchId: 'b2' }), { branchId: 'b2' }, '') === 'b2');
check('preferredBranchId: assigned beats first profile branch',
  preferredBranchId({ branchId: null, assignedBranches: [MAIN] }, [{ id: 'other' }, MAIN]) === MAIN.id);
check('preferredBranchId: branch staff with no assignment get NO branch (no first-branch fallback)',
  preferredBranchId(none, [{ id: 'first' }, { id: 'second' }]) === '');
check('preferredBranchId: management keeps first profile branch',
  preferredBranchId({ ...none, roles: ['Owner'] }, [{ id: 'first' }, { id: 'second' }]) === 'first'
  && isManagementAccount({ roles: ['Owner'] })
  && isManagementAccount({ rights: ['*'] })
  && !isManagementAccount({ roles: ['Manager'], rights: ['gold_cast.add'] }));
check('preferredBranchId: visits form stays unselected with no assignment',
  preferredBranchId(none, []) === '');

// ---- render the shipped selector/guidance with the mocked branches ----
const require = createRequire(join(webRoot, 'package.json'));
const ts = require('typescript');
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');
const tmp = join(webRoot, '.branch-harness-tmp');
try {
  for (const [from, to] of [
    ['lib/assigned-branch.ts', 'lib/assigned-branch.js'],
    ['components/vault-wheel.tsx', 'components/vault-wheel.js'],
    ['components/search-select.tsx', 'components/search-select.js'],
    ['components/branch-selector.tsx', 'components/branch-selector.js'],
  ]) {
    const out = ts.transpileModule(readFileSync(join(src, from), 'utf8'), {
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    mkdirSync(dirname(join(tmp, to)), { recursive: true });
    writeFileSync(join(tmp, to), out);
  }
  const { BranchLabel, BranchReadOnlyInput, NoBranchGuidance } = require(join(tmp, 'components', 'branch-selector.js'));
  const render = (el) => renderToStaticMarkup(el);

  const single = render(React.createElement(BranchLabel,
    { branches: [MAIN], value: MAIN.id }));
  check('single branch renders read-only code–name label, no dropdown',
    single.includes('>Branch<') && single.includes('value="MB-001 - Main Branch"')
    && single.includes('readonly') && !single.includes('Select branch'), single.slice(0, 200));

  const multiHtml = render(React.createElement(BranchLabel,
    { branches: [MAIN, SECOND], value: MAIN.id }));
  check('legacy multiple assigned still renders only the fixed branch label',
    multiHtml.includes('value="MB-001 - Main Branch"') && !multiHtml.includes('SB-002')
    && !multiHtml.includes('Select branch'), multiHtml.slice(0, 200));

  const inline = render(React.createElement(BranchReadOnlyInput,
    { branches: [MAIN, SECOND], value: MAIN.id, ariaLabel: 'Branch' }));
  check('inline branch field is a read-only label input',
    inline.includes('value="MB-001 - Main Branch"') && inline.includes('readonly'));

  const guidance = render(React.createElement(NoBranchGuidance));
  check('no-branch guidance renders the exact message',
    guidance.includes('No branch assigned — ask Company Admin to assign a branch in Staff'), guidance);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

// ---- static wiring: the 5 fixed pages ----
const fixedPages = ['gold-cast', 'gold-cast-jewellery', 'jewellery-order', 'jewellery-receive', 'old-gold-purchase'];
for (const page of fixedPages) {
  const t = readFileSync(join(src, 'app', '(shell)', page, 'page.tsx'), 'utf8');
  const ok =
    t.includes('useAssignedBranch(me)')
    && t.includes('<BranchLabel') && !t.includes('BranchSelector')
    && t.includes('<NoBranchGuidance />')
    && !t.includes('not linked to a branch')
    && !t.includes('me?.branchId') && !t.includes('!me.branchId')
    && t.includes('new URLSearchParams({ branchId })')            // list query
    && t.includes('deleted=1&branchId=')                            // deleted list query
    && t.includes('branchId: effectiveBranchId,')                   // create/update body
    && t.includes('branchId: returnFor.branch_id,')                 // return body
    && t.includes('openSessionsFor(effectiveBranchId)')             // counter sessions
    && t.includes('gold-rates/current?branchId=');                  // branch rate register
  check(`${page}: fixed-branch label/hook/list/body/return/sessions wired, no selector, no home-branch gate`, ok);
}

// ---- static wiring: other transaction pages default to assigned ----
const audited = {
  'gold-cash': 'components/gold-cash-page.tsx',
  sales: 'app/(shell)/sales/page.tsx',
  expenses: 'app/(shell)/expenses/page.tsx',
  melting: 'app/(shell)/melting/page.tsx',
  repairs: 'app/(shell)/repairs/page.tsx',
  workshop: 'app/(shell)/workshop/page.tsx',
  visits: 'app/(shell)/visits/page.tsx',
  transfers: 'app/(shell)/transfers/page.tsx',
  'gold-conversions': 'app/(shell)/gold-conversions/page.tsx',
  'stock-conversions': 'app/(shell)/stock-conversions/page.tsx',
};
for (const [name, rel] of Object.entries(audited)) {
  const t = readFileSync(join(src, rel), 'utf8');
  check(`${name}: no branch picker, fixed branch label from assigned branch`,
    t.includes('preferredBranchId(me,') && !t.includes('not linked to a branch')
    && t.includes('BranchReadOnlyInput')
    && !/ariaLabel="Branch"[\s\S]{0,200}options=\{branches\.map/.test(t));
}


// ---- static wiring: dashboard / reports / staff / HR / masters ----
const read = (rel) => readFileSync(join(src, rel), 'utf8');
{
  const dash = read('app/(shell)/company/page.tsx');
  check('dashboard: employee own branch label, Owner branch checkboxes retained',
    dash.includes('isManagement ? (') && dash.includes('All branches')
    && dash.includes('branchLabel(ownBranch)') && dash.includes('NO_BRANCH_MESSAGE')
    && dash.includes("branchIds: isManagement && selected === 'all' ? 'all' : selectedIds.join(',')"));
  for (const page of ['stock', 'cash-in-hand', 'daily-summary', 'registers', 'print-templates']) {
    const t = read(`app/(shell)/reports/${page}/page.tsx`);
    check(`reports/${page}: employee branch label, Owner picker retained`,
      t.includes('isManagement ? (') && t.includes('BranchReadOnlyInput'));
  }
  const staff = read('app/(shell)/company/staff/page.tsx');
  check('staff form: single Branch dropdown, no multi-select, required unless Owner, single payload',
    (staff.match(/<label>Branch<\/label>/g) ?? []).length === 2
    && !staff.includes('Branches this person may work at')
    && !staff.includes('createBranches') && !staff.includes('editBranches')
    && staff.includes('Branch is required — each employee belongs to a single branch.')
    && staff.includes('branchId: form.homeBranchId || undefined')
    && staff.includes('branchIds: form.homeBranchId ? [form.homeBranchId] : []')
    && staff.includes('branchIds: editing.home_branch_id ? [editing.home_branch_id] : []'));
  const hr = read('app/(shell)/hr/page.tsx');
  check('hr: employee sections fixed branch label, Owner salary filter retained',
    (hr.match(/BranchReadOnlyInput/g) ?? []).length >= 5
    && hr.includes('isOwner ? (') && hr.includes('ariaLabel="Filter by branch"'));
  for (const [name, rel] of Object.entries({
    counters: 'app/(shell)/counters/page.tsx',
    openings: 'app/(shell)/openings/page.tsx',
    crm: 'app/(shell)/crm/page.tsx',
  })) {
    const t = read(rel);
    check(`${name}: fixed branch label, no branch picker`,
      t.includes('BranchReadOnlyInput') && t.includes('preferredBranchId(me,')
      && !/ariaLabel="Branch"[\s\S]{0,200}options=\{branches/.test(t));
  }
  const audit = read('app/(shell)/company/audit-log/page.tsx');
  check('company admin audit log: branch selection unchanged',
    audit.includes('ariaLabel="Branch"') && audit.includes('placeholder="All branches"'));
}

console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
