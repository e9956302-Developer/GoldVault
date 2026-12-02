# GoldVault QA Test Plan — Phase 6

Owner of this plan: QA lead (testing expert). Sources: the existing jest suites, `docs/phase6/CRUD_AUDIT_2026-12-02.md`, adoption list item 21 (test categories: tenant isolation, RBAC pipeline, subscription expiry/grace, TOTP robustness, login-log, audit-log), the admin-batch implementation plan (sub-batches SB1–SB5), and PROGRESS.md for what is live on Railway.

## 0. What already exists (do not rebuild)

Unit suites in `apps/api/src` (60 tests, all green at last gate):

- **Formula parity** (the heart of the product): `posting/*.formula.spec.ts` for gold-cash, gold-cast, gold-cast-jewellery (incl. decision-23 truncation), jewellery-order, jewellery-receive, melting, old-gold-purchase, payroll, ready-made-sale, repair, workshop, utilities (gold/stock conversion), HR attendance, plus `posting/dec.spec.ts` (exact decimal strings, half-even rounding) and `numbering.service.spec.ts` (dual numbering formats).
- **Audit**: `audit/audit.service.spec.ts` (field-by-field logDiff, §11.2).
- **Print**: `printing/template.util.spec.ts`.
- **Boot smoke test**: `app.module.spec.ts` compiles the whole AppModule graph — this is what would have caught the live DI crash (NumberingService) before deploy.

**Not covered by any suite today**: HTTP behaviour of controllers, tenant isolation at the API level, the RBAC resolution pipeline, subscription lifecycle/gate, login pipeline (lockout, recovery codes, refresh rotation), and every web screen. Sections 1–2 close those gaps in deploy order.

---

## 1. Live-acceptance checklist — everything already deployed

Run in a browser against https://goldvault-web-production.up.railway.app after every deploy (smoke) and in full before a pilot. Each item is pass/fail; record failures with the defect format in §4. Accounts needed: the SaaS Admin login, and one test company with an Owner login (create via §1.3 if absent).

### 1.1 Login & session

| # | Step | Expected |
|---|---|---|
| L1 | Open the web URL signed out | Redirects to /login; login form renders |
| L2 | Login with a wrong password | Clean "invalid credentials" error — never a 500 |
| L3 | Login with correct SaaS Admin credentials | If TOTP not yet enrolled → taken to enrollment; if enrolled → TOTP code step appears |
| L4 | Login as the test-company Owner | Lands on the module home; header shows company name, branch name, role |
| L5 | Open `/parties` in a private window (signed out) | Redirects to /login (route is guarded) |
| L6 | Sign out, then use the browser Back button | Protected pages do not render data; API calls fail auth |
| L7 | Call `GET /api/products` and `GET /api/admin/companies` with no token (dev tools / curl) | Both return 401, not data and not 404 |

### 1.2 TOTP enrollment (incl. the QR page) & device labelling

| # | Step | Expected |
|---|---|---|
| T1 | Login with a gated-role account that has not enrolled | Enrollment page appears before any other screen; no menu/screen is reachable first |
| T2 | On the enrollment page, check the QR code | A scannable QR image is rendered on the page (not a raw link/text only) |
| T3 | Scan the QR with Google Authenticator | A "GoldVault" entry appears in the app with a 6-digit code |
| T4 | Enter a wrong 6-digit code and confirm | Rejected with a clear error; enrollment NOT completed |
| T5 | Enter the correct current code and confirm | Enrollment completes; user is signed out and must log in again |
| T6 | Log in again, entering the authenticator code at the TOTP step | Login succeeds and reaches the shell |
| T7 | Log in and skip/wrong-code the TOTP step three times | Each attempt rejected; no partial access to any screen |
| T8 | On first login from a new browser profile, complete the "Name this machine" prompt | Device label is saved; the prompt does not reappear on the next login from the same browser |
| T9 | Manual fallback: type the secret key shown under the QR into the authenticator instead of scanning | The app generates the same codes as the QR path; confirmation succeeds |

### 1.3 SaaS Admin — Companies portal

| # | Step | Expected |
|---|---|---|
| C1 | As SaaS Admin, open **Companies** from the header | Company list loads (platform company + any test companies) with branch counts |
| C2 | As the test-company Owner, look for the Companies link | Absent — admin surface is SaaS-Admin-only; direct URL `/admin/companies` is refused by the API |
| C3 | Create a company: name, first branch name + code, admin name/email, password (≥ 8 chars) | Company appears in the list with 1 branch; no error |
| C4 | Create a company with a password under 8 characters | Rejected with a validation message; no half-created company in the list |
| C5 | Create a company reusing an existing admin email | Rejected cleanly; no duplicate company created |
| C6 | In the new company's module editor, tick 3 modules → Save | Success message; reopening the editor shows exactly those 3 ticked |
| C7 | Use **Select all** → Save, then **Clear all** → Save | Grants follow exactly; reopening reflects the last save |
| C8 | Sign in as the new company's Owner (complete their TOTP enrollment) | Module home shows the granted modules as usable; ungranted modules show as not-in-subscription |
| C9 | After Clear all (C7), sign in as that Owner again | Module home shows "No modules are enabled for your company yet" — expected for a company with zero grants |

### 1.4 Parties

| # | Step | Expected |
|---|---|---|
| P1 | Open Parties; add a party with name + mobile, Customer flag on | Row appears with 0.000 g / Rs 0.00 balances |
| P2 | Add a second party with Vendor + Refiner flags | Roles column shows both flags on the one record (unified master — no duplicate record) |
| P3 | Search by part of the name, then by mobile digits | List filters to matches in both cases |
| P4 | Edit the first party's mobile and address | Saved values show after reload |
| P5 | Try to edit a balance directly | No editable balance field exists anywhere on the page (balances move only via documents) |
| P6 | Delete a party without entering a reason | Refused — reason is mandatory |
| P7 | Delete with a reason | Party disappears from the live list |
| P8 | Tick **Show deleted** | The deleted party is listed with its delete reason and a Restore button |
| P9 | Restore it | Party returns to the live list with its data intact |
| P10 | Create two parties, delete one, create another with the same name | Allowed (names are not unique); all records distinct |

### 1.5 Products & categories

| # | Step | Expected |
|---|---|---|
| PR1 | Open Products → Categories card → **Add standard categories** | Ring, Necklace, Bangle, Bracelet, Earrings, Set, Chain, Pendant, Anklet, Nose Pin, Other appear |
| PR2 | Click **Add standard categories** again | No duplicates; message says they are already there (idempotent) |
| PR3 | Add a custom category, then add the same name again | Second add is rejected as a duplicate |
| PR4 | Add a product: name, category from the dropdown, waste, purity, div/mul factors, per-gram labour | Row appears with the category name and 0 stock |
| PR5 | Add a product flagged **Scrap** | Row shows the scrap marker |
| PR6 | Filter the list by a category | Only that category's products show; clearing the filter restores all |
| PR7 | Rename a category that has products | Products immediately show the new category name (labels stay in sync) |
| PR8 | Delete a category (with reason) that has products | Category disappears; its products remain, now uncategorised |
| PR9 | Edit a product's per-gram labour | New value persists after reload |
| PR10 | Delete a product (reason required), then open **Show deleted** and Restore | Product leaves and returns intact, like parties |
| PR11 | Numeric fields: enter `7.4433` as waste on a product and save | Value is stored/displayed without float garbage (no 7.443300000000001) |

### 1.6 Counters

| # | Step | Expected |
|---|---|---|
| CT1 | Open Counters → add a counter to the branch | Counter card appears, state "Closed" |
| CT2 | Rename the counter | New name persists after reload |
| CT3 | Open a session with opening gold 10.500 g / cash Rs 50,000 | Card shows "Open since …" with those opening amounts |
| CT4 | Try to open a second session on the same counter | Refused — one open session per counter |
| CT5 | Try to delete the counter while its session is open | Refused with an explanation |
| CT6 | Close the session entering exactly the opening amounts, no note | Closes cleanly, no difference demanded |
| CT7 | Reopen, close with a counted cash amount different from expected, no difference note | Refused — a difference requires a note |
| CT8 | Repeat CT7 with a difference note | Closes and records the note |
| CT9 | Delete the (closed) counter with a reason | Counter disappears from the list |

### 1.7 Regression anchors (from live incidents — never remove)

| # | Check | Why |
|---|---|---|
| R1 | Full login with correct credentials completes (no 500) | The partial-unique-index ON CONFLICT defect (fixed 10d48de) lived exactly here |
| R2 | Login from the web origin passes CORS preflight | Login once failed with "Failed to fetch" (fixed 7064fe0) |
| R3 | After any deploy, `/api/health` returns `{"status":"ok","service":"goldvault-api"}` | First signal the API booted (DI crash, fixed 441c0a2, presented as a dead API) |
| R4 | Deployed commit on each Railway service matches the pushed commit | Railway does not auto-deploy this repo; a stale service is a silent failure mode |

---

## 2. Test suites to add per admin sub-batch

Conventions: **Unit** = jest, mocked DB (runs in the sandbox gate). **Integration** = jest against a real PostgreSQL (cannot run in the sandbox — see §3; runs in CI/staging or is verified via the §1-style live checklist after deploy). **E2E** = scripted browser flow against the deployed web app (owner's Chrome / staging). Every sub-batch gate: unit suites green + boot smoke test extended to the new module + the sub-batch's live checklist added to §1.

### SB1 — Plans + atomic onboarding (migration 0024)

| Suite | Level | Fixture | Asserts |
|---|---|---|---|
| Plan snapshot integrity | Unit | Plan with 3 modules, trial 14, grace 7 | Snapshot jsonb written to company_subscriptions equals plan terms at assignment; later plan edit leaves the snapshot byte-identical |
| Onboarding atomicity | Integration | Fault injection: duplicate admin email mid-transaction | No company, branch, employee, subscription or invoice rows survive a failed create (single TX rollback) |
| Onboarding completeness | Integration | One plan, one create call | company_modules == plan modules; branch_subscriptions row is `trialing` with trial_ends_on = start + 14d and correct current_period_end; zero-amount trial generates NO invoice |
| Plan CRUD rule-9 | Integration | — | list/view/edit/activate/deactivate/delete-with-reason/restore all work; deleting a plan never touches running subscriptions |
| Module override reason | Unit | setCompanyModules without reason | Rejected; with reason, audit entry carries it |
| Tenant isolation (adoption 21) | Integration | Two companies A/B + tokens | A's token cannot read/write B's plans-derived data; RLS blocks cross-company subscription rows even with a guessed UUID |

### SB2 — Lifecycle, subscription gate, payments

| Suite | Level | Fixture | Asserts |
|---|---|---|---|
| Gate matrix | Integration | Branch subscription in each state: trialing / active / grace / past-grace / suspended; company suspended | Operational route: 200 / 200 / 200 (+ `X-Subscription-State: grace` header) / 403 `SUBSCRIPTION_EXPIRED` / 403 `COMPANY_SUSPENDED`; suspended company also refuses login with the recorded reason |
| Gate allowlist | Integration | Past-grace branch + suspended company fixtures | `/auth/*`, `GET /company/profile`, `GET /company/subscription`, invoices read, payment submit, notifications, and export remain reachable while everything else 403s |
| Lazy state transitions | Unit | Clock-shifted subscription rows | trialing→active at trial end, active→grace at period end, grace→expired at grace_ends_on — evaluated on request, written back once |
| Payment approve (full) | Integration | Invoice Rs 10,000; payment Rs 10,000 with evidence attachment | One TX: payment `verified` (+reviewer/at), invoice `paid`, branch period_end = max(old end, today) + invoice duration (remaining days preserved), grace cleared, audit row, notification rows to company admins |
| Payment approve (part) | Integration | Invoice Rs 10,000; payment Rs 4,000 | Invoice `part_paid` with paid_amount 4,000; period does NOT extend (SB-flag-5 default) |
| Payment reject | Integration | Pending payment | Status `rejected` + reason; invoice, dates, balances untouched; notification sent |
| Payment reverse | Integration | Verified payment | Reversal row created (original never edited); invoice decremented; subscription period re-opened symmetrically |
| Payment evidence | Integration | Payment with and without attachment | Queue flags evidence presence; approval without evidence succeeds but surfaces the warning (per plan flag 8) |
| Reminder job | Unit | Subscriptions at 15/7/1 days pre-expiry, in grace, expired | Exactly one notification per threshold per subscription; no duplicates on re-run |

### SB3 — Company Admin portal + RBAC tiers (migration 0025)

| Suite | Level | Fixture | Asserts |
|---|---|---|---|
| RBAC tier resolution (adoption 21) | Unit | Role rights {a.use, b.use}; overrides: grant c.use, revoke b.use | Effective rights = {a.use, c.use}; `*` honoured only on the Owner role |
| Package cut | Integration | Company granted modules {gold_cast}; role-right write for `payroll.finalise` | API rejects the write and names the offending key; permissions screen data never offers out-of-package modules |
| Override immediacy | Integration | Staff token, then a revoke override written by Company Admin | The very next request with the staff token loses the right (rights reload per request — no stale cache) |
| Branch limit | Integration | Plan branch_limit 2 (+override case) | 3rd branch create fails with the limit reason; SaaS override raises it and creation succeeds |
| Employee limit | Integration | Plan employee_limit N | (N+1)th staff create fails with the limit reason |
| Staff lifecycle rule-9 | Integration | — | create/list/view/edit/deactivate/delete-with-reason/restore/reset-password all functional; deactivated staff cannot log in |
| Branch scoping | Integration | Staff assigned to branch 1 only | Branch-2 operational routes 403 for that staff member; Company Admin retains all-branch access |
| Branding | E2E | Save name/code/tagline/logo on /company/profile | Shell header and a printed voucher show the saved branding |

### SB4 — SaaS dashboard + deleted-records console

| Suite | Level | Fixture | Asserts |
|---|---|---|---|
| Dashboard reconciliation | Integration | Seeded set: known company/branch/plan/payment counts across all health states | Every dashboard figure (counts, health buckets, pending sum+count, verified revenue, package distribution, 6-month revenue) equals a direct SQL count/sum over the fixtures |
| Expiring-soon bucket | Unit | Subscriptions ending in 5, 13, 15 days | ≤14-day rule: 5 and 13 in bucket, 15 out (display rule; notifications still use §16's 15/7/1 points) |
| Console restore | Integration | Soft-deleted party, product, counter, plan | Restore from the console reactivates each and writes the audit entry; restore is its own right (a role without it gets 403) |
| Console scope | Integration | Company A token vs platform token | Console is platform-only; company tokens get 403 on every console route |

### SB5 — Security pack (migration 0026)

| Suite | Level | Fixture | Asserts |
|---|---|---|---|
| Lockout thresholds (adoption A11) | Integration | Login endpoint, fake clock/IPs | Attempts 1–2 normal failure; attempt 3 sets the captcha flag; 5 attempts/15 min per IP+account → rate-limited; 10 failures → account locked 30 min; correct password during lock still refused; every outcome lands in `login_logs` with the right outcome value |
| Login-log completeness (adoption 21) | Integration | One attempt of each outcome kind | Row carries timestamp, IP, parsed device/OS/browser, raw user agent, email attempted, company (when resolvable), outcome |
| Recovery codes (adoption A12) | Integration | Fresh TOTP enrollment | Exactly 10 codes issued, shown once, stored hashed (no plaintext anywhere in DB); a code signs in once; reuse of the same code fails; regenerating revokes all old codes |
| TOTP robustness (adoption 21) | Unit | otplib window cases | Code from previous/next 30s window accepted per policy; code from ±2 windows rejected; confirm with wrong code does not store the secret |
| Refresh rotation & replay (adoption A13) | Integration | Session with rotating refresh cookie | Each refresh rotates the token and invalidates the predecessor; replaying a predecessor revokes ALL of the user's sessions and forces full re-login |
| Session screen | E2E | Two browsers signed in as one user | Both sessions listed; revoking one kills only that session |
| Audit-log integrity (adoption 21) | Integration | Any create/edit/delete/restore across modules | One audit row per changed field with old→new, actor, device, IP, session; UPDATE/DELETE on audit_log as the app role fails (append-only grants) |

### Cross-cutting suites (not tied to one sub-batch)

| Suite | Level | Asserts |
|---|---|---|
| Document-completeness regression (from the CRUD audit) | Integration | For every transaction family: draft edit updates lines, draft delete removes the draft, view-one returns header + lines; OB/OS lines retrievable before and after posting; Returns still refuse non-posted documents |
| Rule-9 sweep | Integration | Every entity in the CRUD audit table exposes its L/V/C/E/D/R set or an approved by-design substitute (Return / unfinalise / reverse transfer) |
| Parity guard | Unit (existing) | The formula suites of §0 stay green on every commit — a red parity test blocks release, no exceptions (build rule 8) |

---

## 3. Known verification limits & how the plan works around them

1. **No PostgreSQL or Docker in the build sandbox.** Local verification is compile + unit only (`tsc --noEmit`, jest with mocked DB, `npm run build` for API and web). SQL, RLS policies, partial-index behaviour and transaction atomicity **cannot** be proven locally — the three live incidents so far (DI wiring, CORS, the partial-index ON CONFLICT 500) were all in exactly this unprovable-locally class.
2. **Boot smoke test pattern.** `app.module.spec.ts` compiles the entire module graph in the sandbox, catching DI/wiring breaks pre-push. Every new module (SubscriptionsModule, CompanyAdminModule, the gate) must be wired into it in the same commit — a module that boots in the smoke test can still fail on SQL, but never on wiring.
3. **First live run is Railway.** Migrations apply at API startup; the deploy is only "verified" when: the service's deployed commit matches the pushed commit, deploy logs show "Migrations complete." + listening, `/api/health` returns ok, and the §1 smoke subset (L1–L7, R1–R4) passes. A plain Railway "Redeploy" does not count (it can reuse a stale image) — deploys are forced fresh builds of the branch tip.
4. **Integration suites** (§2) are written alongside each sub-batch and run wherever a real PostgreSQL exists (CI or staging when available); until then, each integration suite has a named §1-style live checklist equivalent that is executed manually after the deploy and signed off in the batch report. No sub-batch is called "done" on unit tests alone.
5. **Trial-environment limits.** Railway trial credit/days bound how long staging can run; attachments on local disk are ephemeral across redeploys and PDF vouchers need `CHROMIUM_PATH` — tests touching evidence upload or PDF output must note environment-caused failures as such, not file them as product defects.

---

## 4. Defect-report format

Every finding is filed with all fields; a report missing Steps or Expected/Actual is returned for completion.

```
ID:            GV-<area>-<nnn>            (e.g. GV-SUB-003)
Title:         <one line, symptom-first>
Severity:      Blocker | Major | Minor | Cosmetic
  Blocker = money/balance wrong, data loss, login impossible, tenant data visible cross-company
  Major   = a core flow cannot be completed, no workaround
  Minor   = flow completes with a workaround or visible wrongness
  Cosmetic= wording/layout only
Area:          Login/TOTP | Companies | Parties | Products | Counters | Plans | Subscriptions |
               Payments | RBAC | Documents | Reports | Print | Other
Environment:   Live Railway | Local build — incl. deployed commit sha and browser/device
Account/role:  e.g. test-company Owner (never include passwords or TOTP secrets)
Steps:         1. … 2. … 3. … (exact inputs, incl. amounts/weights with units)
Expected:      <what should happen, citing the spec/acceptance item where one exists>
Actual:        <what happened, verbatim error text where shown>
Evidence:      screenshot or screen recording; API response body/status for API defects;
               Railway deploy-log excerpt for boot/migration defects
Frequency:     Always | Intermittent (n of m tries) | Once
Regression?:   Did this work in a previous deploy? Which commit?
```

Worked example (from a real incident):

```
ID: GV-LOGIN-001 — Login with correct credentials returns "Internal server error"
Severity: Blocker. Area: Login/TOTP. Environment: Live Railway, commit 7064fe0, Chrome/Windows.
Steps: 1. Open /login 2. Enter SaaS Admin email + correct password 3. Sign in.
Expected: TOTP step (or enrollment) appears. Actual: "Internal server error"; API log:
"there is no unique or exclusion constraint matching the ON CONFLICT specification".
Evidence: Railway log excerpt 16:32 PKT. Frequency: Always. Regression: Yes — worked pre-CORS deploy.
Resolution (for the record): predicate added to the device upsert ON CONFLICT; fixed in 10d48de;
regression anchor R1 added to the live checklist.
```
