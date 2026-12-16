// Forms audit harness (Lane B, 16 Dec 2026): static regression checks
// for the owner form rules — search dropdowns, numeric kinds, save
// confirmation, Enter chain, tab/dashboard guide, suggested codes.
// Run: node scripts/forms-audit.mjs   (exit 1 on any failure)
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const src = join(fileURLToPath(new URL('.', import.meta.url)), '..', 'src');
const files = [];
(function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (name.endsWith('.tsx')) files.push(p);
  }
})(src);
const text = new Map(files.map((f) => [relative(src, f), readFileSync(f, 'utf8')]));
const all = [...text.values()].join('\n');
let failures = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures += 1;
}
const count = (re, s = all) => (s.match(re) ?? []).length;

// Numeric: no raw number inputs; every NumericInput declares a kind.
check('no <input type="number">', count(/type=["']number["']/g) === 0);
const numericBlocks = all.match(/<NumericInput\b[^>]*>/gs) ?? [];
check('every NumericInput has kind=', numericBlocks.every((b) => /\bkind=/.test(b)),
  `${numericBlocks.length} NumericInputs`);
// Product factors integer + div default 96.
const products = text.get('app/(shell)/products/page.tsx') ?? '';
check('product impurity/div/mul integer, labour amount, div default 96',
  /kind="integerFactorOrZero"[^>]*label="Impurity factor"/.test(products)
  && /kind="integerFactor" label="Div factor"/.test(products)
  && /div_factor: '96'/.test(products));
// Save guards present where numeric forms save outside validate().
const openings = text.get('app/(shell)/openings/page.tsx') ?? '';
check('openings both saveDraft call numericFieldErrors', count(/numericFieldErrors\(\)/g, openings) >= 2);
const melting = text.get('app/(shell)/melting/page.tsx') ?? '';
check('melting receipt+close call numericFieldErrors', count(/numericFieldErrors\(\)/g, melting) >= 3);
const transfers = text.get('app/(shell)/transfers/page.tsx') ?? '';
check('transfers receive calls numericFieldErrors', count(/numericFieldErrors\(\)/g, transfers) >= 3);

// Save confirmation: local line-adds must not pop the save dialog or
// hijack F2 (findSaveButton picks the first save-looking button).
check('Add to cart x5 opted out of save-confirm',
  count(/data-gv-no-save-confirm=""[\s\S]{0,160}?>Add to cart</g) === 5);
check('sales Add tag opted out of save-confirm',
  /data-gv-no-save-confirm=""[^>]*onClick=\{\(\) => addTag\(\)\}/.test(all));
check('staff local Add is "Add right" (excluded label)',
  !(text.get('app/(shell)/company/staff/page.tsx') ?? '').includes('}>Add</button>'));
// Return panels: direct-post pages label the button "Post the Return"
// (save-confirm intercepts); pages with their own confirm popup keep
// the "Confirm —" label so there is exactly one popup.
const directReturn = [
  'app/(shell)/gold-cast/page.tsx', 'app/(shell)/gold-cast-jewellery/page.tsx',
  'app/(shell)/jewellery-order/page.tsx', 'app/(shell)/jewellery-receive/page.tsx',
  'app/(shell)/stock-conversions/page.tsx', 'app/(shell)/old-gold-purchase/page.tsx',
  'app/(shell)/transfers/page.tsx', 'app/(shell)/melting/page.tsx',
  'components/gold-cash-page.tsx',
];
check('direct Return panels use "Post the Return"',
  directReturn.every((f) => (text.get(f) ?? '').includes("'Post the Return'}")));
check('gold-conversions return keeps single own popup',
  (text.get('app/(shell)/gold-conversions/page.tsx') ?? '').includes("'Confirm — post the Return'}"));
check('return date inputs are required (validation before popup)',
  count(/<input type="date" required value=\{returnDate\}/g) >= 13);
// HR bulk Apply opens its own detailed confirm: no generic popup first.
check('HR bulk Apply opted out of save-confirm',
  /data-gv-no-save-confirm=""[\s\S]{0,200}?doBulkPreview/.test(text.get('app/(shell)/hr/page.tsx') ?? ''));

// Enter chain: checkbox/radio are chain fields everywhere (Space toggles).
for (const f of ['components/shortcut-keys.tsx', 'components/employee-shortcuts.tsx',
  'app/(shell)/admin/page-shortcuts.tsx', 'app/(shell)/company/page-shortcuts.tsx']) {
  const t = text.get(f) ?? '';
  check(`${f} Enter chain includes checkbox/radio`,
    !/target instanceof HTMLInputElement && \['checkbox'/.test(t) && !t.includes(':not([type="checkbox"]):not([type="radio"]):not([disabled]), select'));
}
check('visits form registers enterChain',
  /enterChain: true/.test(text.get('app/(shell)/visits/page.tsx') ?? ''));

// Search dropdowns: dynamic/long lists are SearchSelect, not plain select.
check('products category filter is SearchSelect',
  !/<select value=\{catFilter\}/.test(products));
check('admin deleted record type is SearchSelect',
  !/<select[^>]*value=\{entity\}/.test(text.get('app/(shell)/admin/deleted/page.tsx') ?? ''));
check('registers picker is SearchSelect',
  !/<select value=\{register\}/.test(text.get('app/(shell)/reports/registers/page.tsx') ?? ''));
check('print-templates docType wires onInvalidChange',
  /onInvalidChange=\{setFormDocTypeInvalid\}/.test(text.get('app/(shell)/reports/print-templates/page.tsx') ?? ''));

// Suggested code on trial conversion branch code.
check('trial branch code uses useSuggestedCode',
  /useSuggestedCode\(branchName/.test(text.get('app/(shell)/admin/trial-requests/page.tsx') ?? ''));

// Dashboard shows no shortcut guide line.
check('admin dashboard hides guide line',
  /<ShortcutGuide variant="view" hideGuide \/>/.test(text.get('app/(shell)/admin/page.tsx') ?? ''));
check('company dashboard hides guide line',
  /hideGuide/.test(text.get('app/(shell)/company/page.tsx') ?? ''));

console.log(failures === 0 ? '\nAll forms-audit checks passed.' : `\n${failures} check(s) FAILED.`);
process.exit(failures === 0 ? 0 : 1);
