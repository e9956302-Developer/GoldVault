// Branch-selector harness (16 Dec 2026): mocked /auth/me payloads for the
// "Your account is not linked to a branch" bug — a Manager assigned to
// Main Branch with no home branch was locked out of Gold Cast and the
// other home-branch-gated transaction pages.
//
// Covers, with mocked me payloads (no API, no browser):
//   1. Manager, home null, assigned Main only -> branch resolves to Main,
//      no guidance error, single assigned branch -> no selector rendered.
//   2. Multiple assigned branches -> selector rendered with code–name
//      labels, default resolved/primary, picking another branch switches
//      the selected branch (which drives sessions/list/body on the page).
//   3. Truly no branch assigned -> guidance error text.
//   4. Fallbacks: home branch object / resolved branchId only.
//   5. Static wiring on the 5 fixed pages (selector + hook, list query
//      branchId, create/update body branchId, return body branchId,
//      counter sessions from the selected branch, no home-branch gate)
//      and the assigned-default fix on the other transaction pages.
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
const { assignedBranchesOf, defaultBranchIdOf, resolveSelectedBranchId, preferredBranchId, NO_BRANCH_MESSAGE } = lib;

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

// 2. Multiple assigned: default is resolved/primary; a pick switches.
const multi = { branchId: null, branch: null, assignedBranches: [SECOND, MAIN] };
const multiBranches = assignedBranchesOf(multi);
check('multi assigned default is primary, not first listed',
  defaultBranchIdOf(multiBranches, multi) === MAIN.id);
check('multi assigned pick switches the selected branch',
  resolveSelectedBranchId(multiBranches, multi, SECOND.id) === SECOND.id);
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
check('preferredBranchId: no assignment keeps first profile branch',
  preferredBranchId(none, [{ id: 'first' }, { id: 'second' }]) === 'first');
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
  const { BranchSelector, NoBranchGuidance } = require(join(tmp, 'components', 'branch-selector.js'));
  const render = (el) => renderToStaticMarkup(el);

  const single = render(React.createElement(BranchSelector,
    { branches: [MAIN], value: MAIN.id, onChange: () => {} }));
  check('single assigned branch renders no selector', single === '', JSON.stringify(single));

  const multiHtml = render(React.createElement(BranchSelector,
    { branches: [MAIN, SECOND], value: MAIN.id, onChange: () => {} }));
  check('multiple assigned renders Branch selector with code–name value',
    multiHtml.includes('>Branch<') && multiHtml.includes('value="MB-001 - Main Branch"'), multiHtml.slice(0, 160));
  const switchedHtml = render(React.createElement(BranchSelector,
    { branches: [MAIN, SECOND], value: SECOND.id, onChange: () => {} }));
  check('selector switch shows the newly selected branch',
    switchedHtml.includes('value="SB-002 - Second Branch"'));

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
    && t.includes('<BranchSelector')
    && t.includes('<NoBranchGuidance />')
    && !t.includes('not linked to a branch')
    && !t.includes('me?.branchId') && !t.includes('!me.branchId')
    && t.includes('new URLSearchParams({ branchId })')            // list query
    && t.includes('deleted=1&branchId=')                            // deleted list query
    && t.includes('branchId: effectiveBranchId,')                   // create/update body
    && t.includes('branchId: returnFor.branch_id,')                 // return body
    && t.includes('openSessionsFor(effectiveBranchId)')             // counter sessions
    && t.includes('gold-rates/current?branchId=');                  // branch rate register
  check(`${page}: selector/hook/list/body/return/sessions wired, no home-branch gate`, ok);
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
  check(`${name}: branch selector present, default from assigned branches`,
    t.includes('preferredBranchId(me,') && !t.includes('not linked to a branch')
    && (t.includes('ariaLabel="Branch"') || t.includes('ariaLabel="From branch"')));
}

console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
