# GoldVault — Team Plan (Phase 6 build-out)

Owner of this plan: **Team Lead lane**, maintained day-to-day by the **Orchestrator**. This is the forward delivery plan and status board. `PROGRESS.md` remains the historical log of what already happened; this file is the sequenced backlog of what happens next, who owns it, what it depends on, and how completion is proven.

## Sources and authority order

1. GoldVault specification v2.3 (especially §15 build rules and §16 SaaS operations) — wins every conflict.
2. `docs/reference/digitalmarkaz360-adoption-for-goldvault.md` — Section A is the build list, Section B is later-phase, Section C is never adopted, Section D is already built and must not be rebuilt.
3. `docs/phase6/CRUD_AUDIT_2026-12-02.md` — the rule-9 (full record management) gap list this plan closes.
4. Build standards (`goldvault_build_standards` skill), including rule 9: every entity ships with easy list/explore, view, edit and delete in the same batch as its create; deletes are soft, with a mandatory reason, and restorable.
5. This plan — sequencing and lane assignment only; it never overrides 1–4.

## Current baseline (2 Dec 2026)

- Deployed and verified live on Railway: Phases 1–5 (full first-build API), Companies portal (a8a2bb5), frontend batch 1 — Parties / Products / Counters screens (2b61b73), TOTP QR code (9c7f64a), product categories (52bca8d, migration 0023).
- In flight: full-record-management batch (commit 494b3d9 — deleted-record views with restore for Parties/Products, counter rename/delete) is deploying now; it is not marked deployed-verified until the Orchestrator confirms health + route checks.
- Migrations in the repo end at `0023_product_categories.sql`. Reserved next numbers: **0024** (SB1), **0025** (SB3), **0026** (SB5). No other lane may take a migration number.
- Known structural gaps this plan closes, in order: no plans/packages flow, no per-branch subscriptions, no subscription gate, no payments approval flow, no employees/branches/roles management API, no company lifecycle controls, a draft dead-end in every transaction family, and no view-one-with-lines for documents (OB/OS lines are not retrievable at all).

## Lanes

| Lane | Owns | Never does |
|---|---|---|
| Orchestrator (main agent) | Integration, shared files, migration numbering, the full local gate (tsc / jest / builds / boot smoke test), all GitHub pushes, all Railway deployments, this status board | Delegate a push or a deployment; mark anything deployed-verified without live checks |
| Company Admin Developer | Admin/packages/Company Admin API + pages in new files: subscriptions, plans, payments, branches, staff, roles, dashboards data | Edit shared files (see lane discipline); write balance/stock tables directly |
| UI Designer | Screen design and page components in new files: layout proposals, relative-sizing system (rem / % / flex / clamp, never fixed px), empty/loading/error states, keyboard scheme | Change API contracts; edit the shell layout or globals.css directly (hands back snippets) |
| QA (testing expert) | Acceptance testing per item, the parity suite, the adoption-A21 test categories (tenant isolation, RBAC pipeline, subscription expiry/grace, TOTP robustness, login-log, audit-log), defect reports with reproduction steps | Fix defects in another lane's files; sign off a batch whose acceptance checks were not run |
| PM (product manager) | Scope control against the spec + adoption list, sub-batch readiness (contract frozen before UI starts), pilot readiness, the Section B later-phase list | Add scope that is not in the spec, Section A, or an owner instruction |
| Requirements Tracker | The requirements/decision record: every owner instruction mapped to a backlog or decision ID in this file, `PROGRESS.md` cross-references, the open-decisions list below | Silently change a requirement; a change is a new dated entry, never an edit of history |

## Lane discipline rules

1. **Shared files are single-owner (Orchestrator only):** `apps/api/src/app.module.ts`, `apps/api/src/foundation.module.ts`, every feature module file that registers controllers/providers for existing modules, `apps/api/src/auth/auth.guard.ts` and the auth pipeline, `apps/api/src/posting/*` (the central posting service), `apps/web/src/app/(shell)/layout.tsx`, `apps/web/src/app/globals.css`, `apps/web/src/lib/api.ts`, `db/seeds/*`, and this file's status board.
2. **Parallel lanes work in new files only.** A lane that needs a shared-file change hands back an exact wiring snippet in its delivery note (import line, module registration, nav link, CSS class) and the Orchestrator applies it during integration. A lane never edits a shared file "just quickly".
3. **Migration numbering is reserved by the Orchestrator** in the status board before a migration is written. Numbers are never reused, renamed, or reordered after a push. A lane may draft SQL in its delivery note; the numbered file is created at integration time.
4. **One lane per module/screen at a time.** Two lanes never edit the same module or screen in parallel. Cross-lane needs go through the Orchestrator, not sideways edits.
5. **API contract freezes per sub-batch.** PM + Requirements Tracker record the endpoint list and payload shapes before the UI Designer starts that sub-batch's pages. A contract change after freeze is a dated note in this file plus a re-check by QA.
6. **No lane pushes or deploys.** Lanes deliver code + a delivery note (files changed, wiring snippets needed, tests run). The Orchestrator runs the full gate, batches one push per sub-batch (owner approval click), deploys both Railway services, and verifies live before updating the board.
7. **Rule 9 is an acceptance gate, not a wish.** A sub-batch is not "built" while any entity it touches lacks list/explore, view, edit, or delete (soft, with reason, restorable). Posted documents are the one designed exception: they are corrected by Return/adjustment documents, never edited — but their drafts must be editable and deletable, and every document must be viewable with its lines.
8. **Section C is a review checklist.** PITR backups stay, payment evidence uses Attachments, audit stays append-only field-by-field, no Partners & Equity, RLS stays, no IMEI logic, no silent counter auto-close. QA and PM flag any delivery that drifts toward a Section C item.
9. **Every delivery states its evidence.** Commit sha when pushed, deployment state when deployed, and the exact acceptance checks run. "Done" without evidence does not move the board.

## Sequenced backlog

### Phase 0 — Close the in-flight deployment

| ID | Item | Owner lane | Dependencies | Acceptance check |
|---|---|---|---|---|
| 0.1 | Verify commit 494b3d9 live (record-management batch) | Orchestrator | Browser deploy result | API health OK; /counters redirects to /login signed-out; Parties/Products deleted views and counter rename/delete spot-checked live; board updated with deployment IDs |

### SB1 — Plans + atomic onboarding (migration 0024)

| ID | Item | Owner lane | Dependencies | Acceptance check |
|---|---|---|---|---|
| 1.1 | Contract freeze: plans, onboarding, subscription data model (two-level model: `company_subscriptions` = commercial record + snapshot; `branch_subscriptions` = per-branch access record) | PM | Adoption A2/A3/A5/A20; §16 | Endpoint + payload list recorded; the only open items are decisions D-01/D-02, both with proposed defaults |
| 1.2 | Migration 0024: `branch_subscriptions`, `subscription_invoices`, `subscription_payments`, `notifications`; plan fields (trial_days 14, grace_days 7, feature_flags, is_active, soft delete); company branding columns; `branches.is_active` | Company Admin Developer | 1.1; number 0024 reserved | Applies cleanly on a fresh DB and on the live-shape DB; RLS on all tenant tables; partial unique live row per branch; no existing table renamed or retyped |
| 1.3 | Plans API: list / view / create / edit / activate / deactivate / delete-with-reason / restore, module tick-list from the one registry, feature flags | Company Admin Developer | 1.2 | Rule 9 complete for plans; editing a plan never alters a running subscription snapshot (proven by test) |
| 1.4 | Atomic onboarding v2: create company with a plan → company + first branch + Owner + `company_modules` from the plan + `company_subscriptions` snapshot + trialing `branch_subscriptions` row + first-period invoice rule | Company Admin Developer | 1.3 | One transaction: a forced failure at any step leaves no half-created company; new Owner signs in and sees the plan's modules as usable, not names only |
| 1.5 | Company lifecycle read/edit v1: company detail view (branches + subscription state + admins + overrides), rename, suspend/reactivate, branch-limit override with reason | Company Admin Developer | 1.4 | Closes CRUD-audit gap 3 for companies except hard delete (soft delete + restore included); every change audit-logged with reason |
| 1.6 | SaaS web: /admin/plans list + editor with ModuleTickList; Companies page gains plan picker, plan name + health badge per row, company detail page | UI Designer | 1.3–1.5 contracts frozen | Relative sizing throughout; tick-list renders only registry modules; create-company flow completes end-to-end in the browser |
| 1.7 | SB1 QA gate | QA | 1.2–1.6 integrated | Gate green (tsc / jest / builds / boot smoke); SB1 acceptance scenarios from 1.3–1.5 pass; tenant-isolation spot test: company B cannot read company A's plan assignment or subscription |

### SB2 — Subscription lifecycle, gate, and payments

| ID | Item | Owner lane | Dependencies | Acceptance check |
|---|---|---|---|---|
| 2.1 | Branch subscription lifecycle API: extend (from `max(current_period_end, today)`), suspend, reactivate, cancel, per-branch active toggle — all with reason + audit | Company Admin Developer | SB1 | Renewal never shortens a paid period; every transition lands in the audit log and a `notifications` row |
| 2.2 | SubscriptionGuard: lazy status evaluation on each guarded request (trialing → active → grace → expired), 403 `SUBSCRIPTION_EXPIRED` / `COMPANY_SUSPENDED`, grace response header, and the always-reachable allowlist (auth, company profile, own subscription, invoices, payment submit, notifications, export) | Orchestrator (integration) from Company Admin Developer delivery | 2.1 | Backdated-past-grace branch gets 403 on an operational endpoint while every allowlist route still answers; platform users bypass; login refused with the recorded reason for a suspended company |
| 2.3 | Invoices + payments API: company submits a payment (pending, evidence via Attachments), SaaS approve / reject / reverse; approval settles the invoice transactionally and extends the branch period only under decision D-01's rule; SaaS-recorded payments settle immediately | Company Admin Developer | 1.2, 2.1; D-01/D-02 defaults applied or owner-decided | Part-payment approval settles partially and does not extend (D-01 default); full payment extends preserving remaining days and clears grace; reject changes no dates; reversal restores the pre-payment state; audit + notification rows exist for each outcome |
| 2.4 | Hourly reminder scheduler (BullMQ): expiring-soon / grace / expired subscription notifications at the §16 points (15/7/1 days before expiry, grace start, expiry); dashboard "expiring soon ≤ 14 days" stays a display bucket only | Company Admin Developer | 1.2 (`notifications`), 2.2 | A fixture company at each threshold produces exactly one notification per threshold; re-running the job does not duplicate |
| 2.5 | Web: /admin/payments approval queue (evidence thumbnail, visible warning when evidence is missing per D-02, approve/reject with note) + payments ledger; /company/subscription (plan, per-branch countdown, invoices, submit-payment with evidence upload) | UI Designer | 2.3 contract frozen | Company Admin submits a payment with a screenshot and sees it pending; SaaS Admin approves it and the company page shows the extended period without a manual refresh |
| 2.6 | SB2 QA gate | QA | 2.1–2.5 integrated | All 2.2/2.3 acceptance scenarios scripted and passing; subscription expiry/grace test category (A21) exists and is green |

### SB3 — Company Admin portal + RBAC tiers (migration 0025)

| ID | Item | Owner lane | Dependencies | Acceptance check |
|---|---|---|---|---|
| 3.1 | Migration 0025: `employee_rights` (grant/revoke overrides), `employee_branches`, platform role templates (Manager / Cashier / Technician defaults) copied to per-company roles at onboarding | Company Admin Developer | SB1; number 0025 reserved; 0024 integrated first | Applies after 0024 with no renumbering; existing companies gain template roles without losing the Owner `*` role |
| 3.2 | Three-tier rights pipeline in the auth guard: role defaults → company role rights → per-user grant/revoke overrides, intersected with `company_modules`; writes of rights for out-of-package modules rejected server-side naming the offending keys; `*` is Owner-only | Orchestrator (integration) from Company Admin Developer delivery | 3.1; SB2 gate live (guard ordering: Auth → Subscription → rights) | A grant override adds and a revoke override removes an effective right on the very next request; an out-of-package right write fails with the keys named; no UI-only enforcement anywhere |
| 3.3 | Company Admin APIs: branches CRUD + restore (branch limit enforced with the reason returned), staff CRUD + restore + activate/deactivate + reset-password (employee limit enforced), roles CRUD, role-rights and per-user-override editors, company profile + branding | Company Admin Developer | 3.1, 3.2 | Closes CRUD-audit gaps 1–2; creating a branch or employee past the plan limit fails with a plain-language limit message; rule 9 complete for branches, staff, roles |
| 3.4 | Company Admin web portal: /company dashboard (all-branch aggregates with branch filter; profit/cost visible only to Company Admin and SaaS Admin), /company/branches, /company/staff, /company/roles with a PermissionMatrix that offers only in-package modules, /company/profile (branding reflected in the shell header via an Orchestrator wiring snippet) | UI Designer | 3.3 contract frozen | A Manager role can be built using only in-package modules; a branch-scoped user sees only their branch; branding saved here appears in the header and on a printed voucher |
| 3.5 | SB3 QA gate | QA | 3.1–3.4 integrated | RBAC-pipeline test category (A21) green; branch-limit and employee-limit scenarios pass; a Cashier cannot reach a Manager-only operation by calling the API directly |

### SB4 — SaaS dashboard + deleted-records console

| ID | Item | Owner lane | Dependencies | Acceptance check |
|---|---|---|---|---|
| 4.1 | SaaS dashboard aggregates API: platform counts, subscription health buckets (active / trialing / grace / suspended / expired / expiring soon / overdue), financials (verified revenue, pending amount + count, rejected count, revenue by month × 6), upcoming renewals, package distribution, recent pending payments | Company Admin Developer | SB1–SB3 data | Every figure reconciles against SB1–SB3 fixtures; payloads stay lean/paginated per design standards |
| 4.2 | SaaS dashboard web page (/admin home) composing 4.1 | UI Designer | 4.1 | Dashboard renders all A7 sections with loading/empty states; no figure is hard-coded |
| 4.3 | Deleted-records console v1 (platform + master records): soft-deleted companies, plans, parties, products, categories, counters listed across companies with restore | Company Admin Developer + UI Designer (API / page in separate new files) | SB1–SB3 soft-delete patterns | Restoring a record reactivates it and writes the audit entry; restore is its own right; nothing is hard-deleted |
| 4.4 | SB4 QA gate | QA | 4.1–4.3 integrated | Dashboard reconciliation re-run passes; console restore scenarios pass for each v1 entity type |

### SB5 — Security pack (migration 0026)

| ID | Item | Owner lane | Dependencies | Acceptance check |
|---|---|---|---|---|
| 5.1 | Migration 0026: `totp_recovery_codes` (hashed, single-use, regeneration revokes), `login_logs` (append-only platform table), employee lockout fields, session refresh-token columns | Company Admin Developer | SB3; number 0026 reserved; 0025 integrated first | Applies after 0025; login_logs accepts inserts from the auth path with no tenant context (pre-login attempts included) |
| 5.2 | Login forensics + brute-force: every login outcome written to `login_logs` (IP, device, OS/browser, user agent, outcome); rate limit 5 attempts / 15 min per IP + account, captcha flag from attempt 3, 30-minute lock after 10 failures logged as a high-severity alert | Orchestrator | 5.1 | Threshold scenarios pass exactly at the A11 numbers; the SaaS login-log view shows success, failed-password, locked, rate-limited and MFA-failed rows |
| 5.3 | TOTP recovery codes: exactly 10 issued at enrollment, shown once, stored hashed; a code signs in once and is dead on reuse; regeneration revokes the old set | Orchestrator | 5.1 | Code-reuse attempt fails and is logged; SaaS Admin TOTP mandate unchanged |
| 5.4 | Session hardening: 30-minute access tokens, rotating 30-day refresh tokens in httpOnly cookies, replay detection revokes all of the user's sessions | Orchestrator | 5.1 | A replayed refresh token revokes every session for that user and the event is audit-logged |
| 5.5 | Web: active-sessions screen (list + revoke) and the login-log view | UI Designer | 5.2, 5.4 | A user can see and revoke their sessions; revocation takes effect on the next request |
| 5.6 | SB5 QA gate | QA | 5.1–5.5 integrated | A21 categories complete: tenant isolation, RBAC pipeline, subscription expiry/grace, TOTP robustness, login-log, audit-log suites all exist and are green |

### DC — Document-completeness batch (closes the draft dead-end + view-with-lines)

| ID | Item | Owner lane | Dependencies | Acceptance check |
|---|---|---|---|---|
| DC.1 | Openings completeness: GET detail (header + lines with party/product names + totals + adjustment_reason), draft PATCH (header + full line-set replacement, draft only), DELETE draft with reason, deleted-list + restore, list filters (branch/status/deleted), nested-line validation hardened (non-empty lines, no blank rows) | Orchestrator | SB5 (admin complete); pattern set here is reused by DC.2/DC.3 | A saved OB/OS draft can be reopened, inspected, corrected and deleted; a posted OB/OS can be viewed with lines and totals; posting an empty document is impossible |
| DC.2 | Document completeness, core families: Gold/Cash, Gold Cast, Gold Cast Jewellery, Jewellery Order, Jewellery Receive — view-one with lines, draft edit, draft delete-with-reason | Orchestrator | DC.1 pattern | For each family: draft E/D work, posted documents refuse edit/delete (Return path unchanged and passing), view shows header + lines + recorded deltas |
| DC.3 | Document completeness, remaining families: Expenses + Gold Expense, Gold Conversion, Stock Conversion, Old Gold Purchase, Ready-made Sales, Inter-Branch Transfer, Melting & Refining, Workshop, Repair Jobs (view-one + draft edit where a draft state exists) | Orchestrator | DC.2 | Same checks per family, with designed exceptions preserved: Counter Transfer has no Return (correction = reverse transfer), Melting Return stays refused once receipts exist, Repair Return stays the cancel path |
| DC.4 | Rule-9 leftovers: categories restore + deleted-list; counters restore; expense types edit/delete/restore; stock-item tag edit/retire; HR bonuses list/view/edit/delete; HR advances full list + draft edit/delete; Payroll delete of a never-finalised draft; print templates delete/restore; attachments caption edit + restore; CRM template deactivate | Orchestrator | DC.2 pattern | The CRUD audit table is re-run and shows no remaining "blocks daily use" rows; every leftover above is either closed or explicitly reclassified with a reason |
| DC.5 | DC QA gate | QA | DC.1–DC.4 integrated | Parity suite still green (draft/view changes touched no posting path); a mistaken draft in every family can be corrected and a posted document still cannot be edited — both proven by tests |

### OS — Openings screens

| ID | Item | Owner lane | Dependencies | Acceptance check |
|---|---|---|---|---|
| OS.1 | /openings page: branch selector with per-branch status (Not opened / Partially opened — naming the missing document / Opened), OB + OS document tables (drafts show "Assigned on posting", never invented numbers) | UI Designer | DC.1 | Status matches the backend `is_opened` rule (one posted OB **and** one posted OS) for fixture branches in all three states |
| OS.2 | OB/OS line editors + create/post flow: local line editing with totals, signed values preserved, duplicate-party/product warnings, adjustment mode forces a reason and is labelled "enter the correction difference (+/−)", post confirmation shows branch, as-of date, line count and the numbering-year-comes-from-as-of-date warning | UI Designer | OS.1; Parties/Products pickers from frontend batch 1 | An operator can load a branch's full opening position and post it without touching the API directly; an empty or party-less line cannot be submitted |
| OS.3 | Cutover rehearsal (staging data only): loader drafts reviewed, corrected via DC.1, posted, reconciled | QA | OS.2; migration tooling from Phase 1 batch 5 | Rehearsal reconciles to the Phase 0 figures (547 parties; gold −918.50 g / Rs 1,250,369; 93 real balances; 81 products; 550 open orders as reference rows) |

### TX — Transaction screens (engines already live in the API)

| ID | Item | Owner lane | Dependencies | Acceptance check |
|---|---|---|---|---|
| TX.1 | Gold/Cash Receive & Payment screen (draft → edit → post → view → Return), counter physical-settlement display, conversion legs shown as book-only | UI Designer | DC.2; Counters screen | A receive and a payment post with correct party + counter effects and can be returned exactly; parity examples from Phase 2 pass through the UI |
| TX.2 | Gold Cast and Gold Cast Jewellery screens | UI Designer | TX.1 pattern; DC.2 | Desktop-parity worked examples reproduce on screen, including the GCJ truncation ruling (decision 23 — no +0.01 bump) |
| TX.3 | Jewellery Order and Jewellery Receive screens | UI Designer | TX.2; DC.2 | The distinct JO calculation chain (decision 8) is presented as-is; Receive settles by balance with the informational order reference only |
| TX.4 | Expenses + Gold Expense, Gold Conversion, Stock Conversion screens | UI Designer | DC.3 | Stock Conversion supports OUT/IN line sets (1→1, 1→N, N→1, N→M) per decision 24 |
| TX.5 | Old Gold Purchase, Ready-made Sales (tag) counter, Inter-Branch Transfer + Counter Transfer screens | UI Designer | DC.3 | A tag can never be sold twice; a transfer's in-transit stock is in neither branch; shortage receive requires the approval right |
| TX.6 | Melting & Refining, Repair Jobs, Workshop, HR (salary/attendance/advances/bonuses), Payroll screens | UI Designer | DC.3 | Each module's lifecycle completes end-to-end on screen, including workshop loss settlement by authorised decision only |
| TX.7 | Counter pending-verification: close → pending-verification with Expected Cash = Opening + Cash In − Cash Out − Expenses and discrepancy logged; manager verifies (adoption A14, multiple counters per branch) | Orchestrator (API) | TX.1–TX.6 counter usage; SB3 roles | A close with a discrepancy cannot be verified silently — the difference and its note are on the verification screen; no silent auto-close exists (Section C item 32) |
| TX.8 | Counter keyboard scheme on Sales and Purchase counters: F2 / Ctrl+Enter completes, F8 scan field, F9 Discount, F10 payment modes, Enter chains the payment fields, Escape dismisses (adoption A19) | UI Designer | TX.5 | Both counters pass the same keyboard walkthrough; the scheme matches the owner's Mobile POS mandate exactly |
| TX.9 | Notifications client (SSE stream scoped per company/branch, persisted list) + WhatsApp click-to-send reminders in CRM for receivables and repair-ready notices (adoption A15/A16) | UI Designer | SB2 notifications; CRM module | A subscription or CRM event appears in-app in real time and is still listed after re-login; a WhatsApp reminder link opens with the rendered message |

### RP — Reports and print screens

| ID | Item | Owner lane | Dependencies | Acceptance check |
|---|---|---|---|---|
| RP.1 | Reports screens for the Phase 4 endpoints (party balances/ledger, stock, cash-in-hand, daily, registers) with filters and export | UI Designer | SB4 company dashboard patterns | Every report endpoint is reachable from a screen; a party ledger ties to the party's balance to the paisa/0.001 g |
| RP.2 | Print template editor + voucher preview/print with company branding placeholders (SB3 branding) | UI Designer | DC view endpoints; SB3 branding | A voucher renders with the company's name/logo/footer; PDF works where Chromium is configured and fails with a clear message where it is not |
| RP.3 | CNIC validation/formatting in the Party form (#####-#######-# or 13 digits; adoption A22) | UI Designer | Parties screen | Both valid forms accepted and formatted consistently; an invalid CNIC is rejected inline before submit |

### Later phase and never list (tracked, not scheduled)

| ID | Item | Owner lane | Dependencies | Acceptance check |
|---|---|---|---|---|
| B.1 | Adoption Section B: multiple layouts/themes behind a plan feature flag; English/Urdu bilingual with RTL behind a package flag; demo + lead hooks for the pilot phase | PM | Core admin build (SB1–SB5) + transaction screens | Not started before the core build is deployed-verified; each item gets its own sub-batch plan when scheduled |
| C.0 | Adoption Section C guardrails (never adopted): manual CLI backups, text-only payment evidence, shallower audit, Partners & Equity, app-code tenant scoping instead of RLS, IMEI logic, silent counter auto-close | Requirements Tracker | — | Any delivery drifting toward a C item is flagged in review and does not integrate |
| R.1 | Live migration dry-run on the Railway deployment (loader drafts → owner posts OB/OS → reconcile), then one pilot jeweller | Orchestrator | OS.3, TX.1 | Dry-run reconciles to the Phase 0 figures on the live deployment; pilot entry criteria (TOTP, counters, openings, one full sale day) checked by QA before real data |

## Sequencing conflicts found and how this plan resolves them

1. **Deleted-records console (A18) vs document completeness.** SB4 promises a console with restore, but transaction restore means re-posting effects through the central posting service, and the document families do not yet have view/restore semantics — that is exactly what DC builds. Resolution: SB4.3 is v1 for platform + master records only; transaction restore enablement is sequenced inside DC (DC.2/DC.3 acceptance includes the Return/posting behaviour the console will rely on), and the console's transaction tab is enabled only after DC.5. No fake restore button ships.
2. **Payment approval vs part-payments.** Adoption A6 says approval extends the period; §16 allows part-payments. Building both literally would extend a full period for a part-payment. Resolution: decision D-01's proposed default (extension only when the invoice reaches fully paid) governs SB2.3 acceptance until the owner decides otherwise; SB2 does not freeze until the default is applied or replaced.
3. **Guard ordering.** SB2 adds a SubscriptionGuard and SB3 rewrites the rights pipeline inside the same auth path. Built in the wrong order or in parallel, they collide in a shared file. Resolution: SB2's guard lands first; SB3.2 is an Orchestrator integration built on top of it; the Company Admin Developer delivers the tier logic as new files + a wiring snippet, never a direct guard edit.
4. **Migration numbers vs parallel work.** SB3 (0025) and SB5 (0026) can be designed while SB1/SB2 build, but their numbered files can only be created in sequence at integration. Resolution: lanes draft SQL in delivery notes; the Orchestrator creates numbered files in order 0024 → 0025 → 0026.
5. **Openings screens vs DC.1.** A basic create/post openings page could be built on today's API, but it would ship without view/edit/delete and violate rule 9, then be rebuilt. Resolution: DC.1 lands first; OS screens are built once, complete.
6. **Section A items with no SB home.** Counter pending-verification (A14), SSE notifications (A15), WhatsApp reminders (A16) and the counter keyboard scheme (A19) are not inside SB1–SB5. Resolution: they are explicitly scheduled as TX.7–TX.9 so they cannot be silently dropped; the `notifications` table they need lands early in SB1 (migration 0024).
7. **Company vs branch subscription model.** §16 and the foundation model subscriptions at company level; the adoption list speaks of branch subscriptions. Resolution (recorded at 1.1): two levels — the company subscription is the commercial record and invoice basis; the branch subscription is the per-branch access window the gate enforces. Neither replaces the other.

## Open owner decisions

| ID | Decision | Proposed default (builds proceed on this until the owner says otherwise) | Needed by | Status |
|---|---|---|---|---|
| D-01 | Does approving a **part-payment** extend the subscription period, or does extension happen only when the invoice reaches **fully paid**? | Extension only when the invoice reaches fully paid; part-payments settle the invoice partially and are recorded immediately | SB2 contract freeze (item 2.3) | Open — default applied |
| D-02 | May a subscription payment be **approved without uploaded evidence** (screenshot/receipt via Attachments)? | Approval allowed, but the approval queue shows a visible "no evidence attached" warning on that payment | SB2 contract freeze (items 2.3, 2.5) | Open — default applied |

## Status board

States: **planned** / **in progress** / **built-awaiting-integration** / **pushed** / **deployed-verified**. Only the Orchestrator changes a state, and only with evidence (commit sha, deployment check, or QA sign-off) recorded in the Evidence column.

| ID | Item (short) | Owner lane | Status | Evidence |
|---|---|---|---|---|
| 0.1 | Verify 494b3d9 live | Orchestrator | in progress | Deploy dispatched 2 Dec; awaiting live confirmation |
| 1.1 | SB1 contract freeze | PM | planned | — |
| 1.2 | Migration 0024 | Company Admin Developer | planned | — |
| 1.3 | Plans API | Company Admin Developer | planned | — |
| 1.4 | Atomic onboarding v2 | Company Admin Developer | planned | — |
| 1.5 | Company lifecycle v1 | Company Admin Developer | planned | — |
| 1.6 | SaaS plans + companies web | UI Designer | planned | — |
| 1.7 | SB1 QA gate | QA | planned | — |
| 2.1 | Branch subscription lifecycle API | Company Admin Developer | planned | — |
| 2.2 | SubscriptionGuard | Orchestrator | planned | — |
| 2.3 | Invoices + payments API | Company Admin Developer | planned | — |
| 2.4 | Reminder scheduler | Company Admin Developer | planned | — |
| 2.5 | Payments + subscription web | UI Designer | planned | — |
| 2.6 | SB2 QA gate | QA | planned | — |
| 3.1 | Migration 0025 | Company Admin Developer | planned | — |
| 3.2 | Three-tier rights pipeline | Orchestrator | planned | — |
| 3.3 | Company Admin APIs | Company Admin Developer | planned | — |
| 3.4 | Company Admin web portal | UI Designer | planned | — |
| 3.5 | SB3 QA gate | QA | planned | — |
| 4.1 | SaaS dashboard aggregates API | Company Admin Developer | planned | — |
| 4.2 | SaaS dashboard web | UI Designer | planned | — |
| 4.3 | Deleted-records console v1 | Company Admin Developer + UI Designer | planned | — |
| 4.4 | SB4 QA gate | QA | planned | — |
| 5.1 | Migration 0026 | Company Admin Developer | planned | — |
| 5.2 | Login forensics + brute-force | Orchestrator | planned | — |
| 5.3 | TOTP recovery codes | Orchestrator | planned | — |
| 5.4 | Session hardening | Orchestrator | planned | — |
| 5.5 | Sessions + login-log web | UI Designer | planned | — |
| 5.6 | SB5 QA gate | QA | planned | — |
| DC.1 | Openings completeness | Orchestrator | planned | — |
| DC.2 | Document completeness — core families | Orchestrator | planned | — |
| DC.3 | Document completeness — remaining families | Orchestrator | planned | — |
| DC.4 | Rule-9 leftovers | Orchestrator | planned | — |
| DC.5 | DC QA gate | QA | planned | — |
| OS.1 | Openings page + branch status | UI Designer | planned | — |
| OS.2 | Openings editors + post flow | UI Designer | planned | — |
| OS.3 | Cutover rehearsal | QA | planned | — |
| TX.1 | Gold/Cash screen | UI Designer | planned | — |
| TX.2 | Gold Cast + GCJ screens | UI Designer | planned | — |
| TX.3 | Order + Receive screens | UI Designer | planned | — |
| TX.4 | Expenses + conversions screens | UI Designer | planned | — |
| TX.5 | Old Gold + Sales + Transfers screens | UI Designer | planned | — |
| TX.6 | Melting / Repairs / Workshop / HR / Payroll screens | UI Designer | planned | — |
| TX.7 | Counter pending-verification | Orchestrator | planned | — |
| TX.8 | Counter keyboard scheme | UI Designer | planned | — |
| TX.9 | SSE notifications + WhatsApp reminders | UI Designer | planned | — |
| RP.1 | Reports screens | UI Designer | planned | — |
| RP.2 | Print templates + branding print | UI Designer | planned | — |
| RP.3 | CNIC pattern in Party form | UI Designer | planned | — |
| B.1 | Section B later-phase items | PM | planned | — |
| C.0 | Section C guardrails | Requirements Tracker | in progress | Standing review checklist, applies to every delivery |
| R.1 | Live migration dry-run + pilot | Orchestrator | planned | — |
