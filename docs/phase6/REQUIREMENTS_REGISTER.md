# GoldVault — Requirements Register

The single register of every requirement the owner has given or updated. If a requirement is not in this register, it is not being tracked — add it here first.

## How to update this register

- Every new owner requirement, ruling or change gets a row in this register **in the same batch** that implements or schedules it — never later, never only in chat.
- When a requirement's state changes (built, pushed, deployed, deferred, decided), update its Status in the same commit as the work.
- Statuses: **Live** (built and running on the Railway deployment) · **Built-not-deployed** (code complete/pushed, not yet live) · **In progress** (being built now) · **Planned** (scoped and scheduled in a named batch) · **Open decision** (needs an owner ruling — the default in the row applies until then) · **Deferred** (owner postponed it) · **Not adopted** (considered and deliberately rejected).
- Sources: spec = `docs/specification.md` (§12 decision log, §16); adoption = `docs/reference/digitalmarkaz360-adoption-for-goldvault.md`; audit = `docs/phase6/CRUD_AUDIT_2026-12-02.md`; standards = build-standards skill rules 1–9.

## 1. Spec decisions (§12 decision log, items 1–24)

| ID | Requirement | Source | Status | Where it lives or will live |
|---|---|---|---|---|
| REQ-001 | Workshop karigar is charged for excess loss only by an authorised person's decision per return — never automatically (waive / charge gold / charge cash options) | Decision 1 | Live | Workshop module (WR settlements) |
| REQ-002 | Workshop jobs can be returned partially, in pieces, over multiple returns | Decision 2 | Live | Workshop module (WR) |
| REQ-003 | Attendance is manual entry as the base, with machine/biometric import into the same records | Decision 3 | Live | HR module (attendance + import) |
| REQ-004 | Salary advance deduction is chosen manually by the payroll operator each month — no automatic instalment schedule | Decision 4 | Live | Payroll (PAY) |
| REQ-005 | An employee may work at multiple cash counters; counter rights are per employee | Decision 5 | Live | Counters (employee_counters) |
| REQ-006 | Reports use data/design separation with per-customer HTML/CSS print templates | Decision 6 | Live | Printing module (templates + voucher rendering) |
| REQ-007 | 1 tola = 11.664 g everywhere; labour is charged per gram everywhere | Decision 7 | Live | All calculation formulas (posting/dec.ts) |
| REQ-008 | Jewellery Order calculations stay different by design (its own /12 polish/labour chain) and are never unified with other forms | Decision 8 | Live | Jewellery Order module |
| REQ-009 | Every Return inverts its original transaction exactly (recorded deltas, never recomputed) and return tables/fields are named after the originals | Decision 9 | Live | Posting service + all Return documents (§5A) |
| REQ-010 | Every transaction type has a paired Return transaction | Decision 10 | Live | All transaction families (§5A) |
| REQ-011 | Jewellery Receive Return and Gold Cast Jewellery Return exist as modules (new vs desktop) | Decision 11 | Live | JR Return (JRR), GCJ Return (GCJR) |
| REQ-012 | Settlement fields (gold/amount received or paid) live in document headers, never in detail lines | Decision 12 | Live | All transaction document schemas |
| REQ-013 | Dual numbering: company-unique Company Document No. plus gapless Branch Serial No., both assigned atomically at successful save and both printed/searchable | Decision 13 | Live | NumberingService + all documents |
| REQ-014 | First-build module set: Old Gold Purchase, tag Sales, Inter-Branch Transfer, Party Accounts, Counter Transfer, Melting & Refining, Repair Jobs, Attachments, CRM (plus core, HR, Workshop, counters) | Decision 14 | Live | Phases 2–5 modules (API) |
| REQ-015 | Stock Audit & Valuation module | Decision 14 (deferred part) | Deferred | Future module |
| REQ-016 | Gold Loan / Girvi module | Decision 14 (deferred part) | Deferred | Future module |
| REQ-017 | Bachat / savings scheme module | Decision 14 (deferred part) | Deferred | Future module |
| REQ-018 | Rate Board Display module | Decision 14 (deferred part) | Deferred | Future module |
| REQ-019 | Soft deletion everywhere (nothing hard-deleted) with a complete append-only, field-by-field audit log (who, when, which system: IP/device/browser/session) | Decision 15 | Live | AuditService + all masters/documents |
| REQ-020 | Product/design picture sharing: within company by setting + per-item flag; between companies only under SaaS-admin grant (separate share-out / receive-in, suspendable, audit-logged, imports are attributed copies) | Decision 16 | Live | Sharing module (§9.10) |
| REQ-021 | Opening Stock and Opening Balances are mandatory dual-numbered documents; after a branch is opened, corrections only via dated Opening Adjustments with reasons | Decision 17 | Live | Openings module (OB/OS) — screens: REQ-088 |
| REQ-022 | ONE unified Party master: customer/vendor/refiner/bullion-dealer role flags in any combination, one gold + one cash balance, pickers can enable a missing role — never a duplicate record | Decision 18 | Live | Parties module + Parties screen |
| REQ-023 | Stack locked: PostgreSQL + NestJS + Next.js (Redis/BullMQ, S3-compatible storage, headless-Chromium printing, Docker) with the §15 binding rules | Decision 19 (1 Dec 2026) | Live | Whole platform |
| REQ-024 | SaaS operation is part of the product: SaaS admin manages companies, modules, plans (1/2/6/12 months), branch limits, company-admin accounts, grant/revoke; payments module with invoices; access = company modules ∩ role rights | Decision 20 / §16 | In progress | Admin batch SB1–SB4 (REQ-027 onwards) |
| REQ-025 | Gold conversion exists ONLY in Gold/Cash Receive & Payment documents and the standalone Gold Conversion utility (web build only; desktop unchanged) | Decision 21 (1 Dec 2026) | Live | Gold-Cash + Conversions modules |
| REQ-026 | Migration starts from opening balances (Gate 0): masters migrate in full, stored balances/stock become OB/OS documents, desktop history is NOT migrated, open Jewellery Orders load as reference documents | Decision 22 (1 Dec 2026) | Live | Migration tooling (tools/migration) — live dry-run on Railway: REQ-105 |
| REQ-027 | GCJ net weight is truncated to 2 decimal places with NO +0.01 bump (deliberate deviation from desktop parity for this one value) | Decision 23 (1 Dec 2026) | Live | GCJ formula (gcjNetRound) |
| REQ-028 | Stock Conversion is generalized: OUT and IN line sets in one document (one→one, one→many, many→one, many→many); Return negates the aggregated movements | Decision 24 (2 Dec 2026) | Live | Stock Conversion module (SC/SCR) |

## 2. SaaS / admin — DigitalMarkaz360 adoption list

### Section A — adopt (build into the admin side)

| ID | Requirement | Source | Status | Where it lives or will live |
|---|---|---|---|---|
| REQ-029 | Three-portal structure and role set: SaaS Admin / Company Admin–Owner / Branch Manager / Cashier / Technician-level staff, branch-scoped | Adoption A1 | In progress | Shell + portals (admin batch SB3) |
| REQ-030 | Three-tier RBAC pipeline (role defaults → company role overrides → per-user overrides) intersected with the package's modules, per page and per operation; permissions screens only offer in-package modules; one shared registry | Adoption A2 | Live | Admin batch SB3 — LIVE (commit dbb01bd, deployed-verified 2 Dec 2026) |
| REQ-031 | Atomic onboarding: one operation creates company + first branch + Owner account + initial trial branch subscription | Adoption A3 | Live | Admin batch SB1 — LIVE (commit f625638, deployed-verified 2 Dec 2026) |
| REQ-032 | Subscription lifecycle automation: state evaluated on login/session use, past-due auto-expires and blocks operations, renewal stays reachable; hourly scheduler raises expiring-soon (7–14 days), grace and expired notifications | Adoption A4 | Live | Admin batch SB2 — LIVE (commit e5a252c, deployed-verified 2 Dec 2026) |
| REQ-033 | Subscription health model and lifecycle controls: active / trialing / grace / suspended / expired; SaaS admin can toggle company or branch, suspend, cancel, manually extend | Adoption A5 | Live | Admin batch SB1–SB2 — LIVE (commit e5a252c, deployed-verified 2 Dec 2026) |
| REQ-034 | Subscription payment approval: payment sits pending until SaaS admin approves/rejects; approval marks verified, extends the period preserving remaining paid days, clears grace, audit-logs, notifies Company Admins | Adoption A6 | Planned | Admin batch SB2 (invoices + payments) |
| REQ-035 | SaaS Admin dashboard: platform counts, subscription health buckets, subscription financials (verified revenue, pending, rejected, upcoming renewals, package distribution, 6-month revenue) | Adoption A7 | Live | Admin batch SB4 — LIVE (commit 490ac34, deployed-verified 2 Dec 2026) |
| REQ-036 | Company Admin dashboard: all-branch aggregates with branch filter; profit/cost visible only to Company Admin and SaaS Admin | Adoption A8 | Planned | Admin batch SB3–SB4 (/company dashboard) |
| REQ-037 | Company Admin portal page set: Dashboard, Reports, Branches & Outlets, Staff Accounts, Roles & Permissions, Company Profile & Branding | Adoption A9 | In progress | Admin batch SB3 (/company/*) — Branches, Staff, Roles & Permissions LIVE (commit 44d3b59, deployed-verified 2 Dec 2026); Dashboard, Reports, Profile & Branding remain |
| REQ-038 | Login forensics: login-log view (timestamp, IP, device, OS/browser, user agent, outcome incl. failed/locked/rate-limited/MFA-failed) alongside the audit log | Adoption A10 | Planned | Admin batch SB5 (migration 0026: login_logs) |
| REQ-039 | Brute-force protection: 5 attempts / 15 min per IP+account, captcha flag from the 3rd attempt, 30-minute account lock after 10 failures, high-severity security alert logged | Adoption A11 | Planned | Admin batch SB5 (auth pipeline) |
| REQ-040 | TOTP recovery codes: 10 single-use codes issued at enrolment, stored hashed; TOTP mandatory for SaaS Admin | Adoption A12 | Planned | Admin batch SB5 (migration 0026) |
| REQ-041 | Session management: 30-minute access tokens + rotating 30-day refresh tokens (httpOnly), replay detection revokes all sessions, screen to list/revoke active sessions | Adoption A13 | Planned | Admin batch SB5 |
| REQ-042 | Counter session lifecycle gains pending-verification: close → pending verification with expected-cash check and discrepancy logged → manager verifies (multiple counters per branch kept) | Adoption A14 | Planned | Counters — own slot after admin batch |
| REQ-043 | Real-time in-app notifications over SSE, scoped per company/branch and persisted, plus hourly reminder schedulers (receivables, payables, subscriptions) | Adoption A15 | Planned | Notifications table in SB2; SSE transport in its own slot after the admin batch |
| REQ-044 | WhatsApp click-to-send reminder links for receivables and repair-ready notices inside the CRM module's provider-independent interface | Adoption A16 | Planned | CRM module |
| REQ-045 | Company branding fields (name, code, logo, software name, tagline, receipt footer) rendered in the app header and on printed vouchers | Adoption A17 | Planned | Admin batch SB3 (companies branding columns, migration 0024) |
| REQ-046 | SaaS Admin deleted-records console: soft-deleted records across companies listed with restore (restore is its own right and re-posts effects) | Adoption A18 | Live | Admin batch SB4 — LIVE (commit 490ac34, deployed-verified 2 Dec 2026) |
| REQ-047 | Counter keyboard scheme shared with Mobile POS: F2 / Ctrl+Enter completes, F8 scan field, F9 Discount, F10 payment modes, Enter chains payment fields, Escape dismisses | Adoption A19 | Planned | Transaction screens batch (Sales/Purchase counters) |
| REQ-048 | Plans carry feature flags as well as modules (e.g. theme selection, dual language), snapshotted with the plan | Adoption A20 | Planned | Admin batch SB1 (subscription_plans.feature_flags) |
| REQ-049 | Test-suite categories added to the parity suite: tenant isolation, RBAC pipeline, subscription expiry/grace, TOTP robustness, login-log, audit-log | Adoption A21 | Planned | Admin batch SB5 (jest suites) |
| REQ-050 | CNIC validation/formatting pattern (#####-#######-# or 13 digits) on Party records | Adoption A22 | Planned | Parties (API validation + screen) |
| REQ-051 | Subscription invoices are first-class (GoldVault §16.4 — gapless platform numbers, part-payments, paid-vs-outstanding, correction by reversal only); DM360 approve/reject mechanics settle an invoice | §16.4 + admin plan conflict note 1 | Planned | Admin batch SB1–SB2 (subscription_invoices) |
| REQ-052 | Online payment gateway is a plug-in behind a provider interface; manual recording is the complete flow until a gateway is connected | §16.4 | Planned | Payments module (interface in SB2) |
| REQ-053 | Plan upgrades apply immediately with pro-rata difference invoiced; downgrades apply from the next period; renewal extends from current expiry | §16.3 | Planned | Admin batch SB2 |
| REQ-054 | Platform audit log: every SaaS-admin action logged (who, what company, what changed, when, which system); break-glass recovery account for the platform | §16.1 | Live | Audit log (platform actions) — break-glass account: admin batch SB5 |

### Section B — adopt later

| ID | Requirement | Source | Status | Where it lives or will live |
|---|---|---|---|---|
| REQ-055 | Multiple layouts and themes, gated by a plan feature flag, stored per user/branch/company | Adoption B23 | Deferred | Later phase (after core admin build) |
| REQ-056 | Bilingual English/Urdu with RTL layout, gated per package | Adoption B24 | Deferred | Later phase (with the UI text system) |
| REQ-057 | Demo and lead hooks: one-click demo logins per role and a public demo entry point | Adoption B25 | Deferred | Phase 6 pilot/marketing |

### Section C — explicitly NOT adopted (GoldVault's spec is stronger)

| ID | Requirement | Source | Status | Where it lives or will live |
|---|---|---|---|---|
| REQ-058 | Backups stay §15: nightly + WAL archiving with point-in-time recovery — the reference's manual CLI dump is NOT adopted | Adoption C26 | Not adopted | Ops (REQ-107) |
| REQ-059 | Subscription payment evidence is a real upload via the Attachments module — a text-only reference string is NOT adopted as the evidence | Adoption C27 | Not adopted | Payments (SB2, attachments entity subscription_payments) |
| REQ-060 | Audit stays append-only and field-by-field (header + detail lines, who/when/device/IP/session; no role incl. platform can edit/delete entries) — the reference's shallower audit is NOT adopted | Adoption C28 | Not adopted | AuditService (already Live to this standard) |
| REQ-061 | No Partners & Equity module (no counterpart in the GoldVault spec; Party master + ledgers cover the ground) unless the owner asks for it | Adoption C29 | Not adopted | — |
| REQ-062 | Tenant isolation stays PostgreSQL Row-Level Security + central posting service — app-code-only scoping is NOT adopted (the discipline and isolation tests are) | Adoption C30 | Not adopted | Platform (already Live to this standard) |
| REQ-063 | No IMEI-specific validation or stock logic (GoldVault stock is tag-based jewellery) | Adoption C31 | Not adopted | — |
| REQ-064 | Counter day-close stays manual with manager verification — the reference's missing auto-close is NOT silently inherited; no silent auto-close unless the owner decides otherwise | Adoption C32 | Not adopted | Counters (REQ-042) |

### Open decisions from the admin plan

| ID | Requirement | Source | Status | Where it lives or will live |
|---|---|---|---|---|
| REQ-065 | Part-payment extension timing: default — approving a part-payment settles the invoice partially but the branch period extends ONLY when the invoice reaches fully paid | Admin plan flag 5 (2 Dec 2026) | Open decision | Payments (SB2) — default applies until the owner rules |
| REQ-066 | Evidence-less approval: default — a payment may be approved without an uploaded evidence attachment, but the approval queue shows a visible warning | Admin plan flag 8 (2 Dec 2026) | Open decision | Payments queue (SB2) — default applies until the owner rules |
| REQ-067 | Company Admin password is set by the admin on first login (§16.3) instead of being set in the create form — add must_change_password flag | Admin plan flag 7 (2 Dec 2026) | Planned | Follow-up after SB1 |

## 3. Record-management rule (view / explore / edit / delete for every record)

| ID | Requirement | Source | Status | Where it lives or will live |
|---|---|---|---|---|
| REQ-068 | RULE: whatever is added — company, admin, product, any record — ships in the same batch with an easy way to list/explore (search/filter), view, edit and delete it; no create-only screens; deletes are soft with a reason and restorable | Owner message 2 Dec 2026 (20:03 PKT) → build-standards rule 9 | In progress | Every module/screen (acceptance check per batch) |
| REQ-069 | Parties: full record management incl. deleted-records view with reason and on-screen Restore | Rule 9 (audit: compliant except view-one) | Live | Parties screen + API |
| REQ-070 | Products: full record management incl. deleted-records view with reason and on-screen Restore | Rule 9 | Live | Products screen + API (commit 494b3d9, deployed-verified 2 Dec 2026) |
| REQ-071 | Counters: rename and delete-with-reason (delete refused while a session is open) | Rule 9 (was missing entirely) | Live | Counters screen + API (commit 494b3d9, deployed-verified 2 Dec 2026) |
| REQ-072 | Employees / roles / rights management API (list, view, create, edit, delete, restore for staff accounts and permissions) | CRUD audit gap 1 (blocking) | Planned | Admin batch SB3 (Company Admin portal) |
| REQ-073 | Branches management API (create beyond the first branch, view, edit, delete, restore; branch limit enforced with the reason shown) | CRUD audit gap 2 (blocking) | Planned | Admin batch SB3 |
| REQ-074 | Companies lifecycle in the SaaS portal: view-one, edit name/status, suspend/reactivate, delete/restore | CRUD audit gap 3 (blocking) | Planned | Admin batch SB1–SB2 |
| REQ-075 | Draft edit and draft delete for every transaction family (a mistaken draft must be fixable/removable; Returns remain the delete path for posted documents) | CRUD audit gap 4 (blocking) | Built-not-deployed | DC batch (DC.1 + DC.2) — built + integrated, deploying |
| REQ-076 | View-one with lines for every document family (Payroll already has it) | CRUD audit gap 5 (blocking) | Built-not-deployed | DC batch (DC.1 + DC.2) — built + integrated, deploying |
| REQ-077 | Opening Balance/Stock lines retrievable (detail endpoint) — required for migration cutover review | CRUD audit gap 5 + Openings spec | Planned | Openings API + screens batch (REQ-088) |
| REQ-078 | Product categories: restore + deleted-records list (parties/products already have them) | CRUD audit (nice-to-have) | Planned | Products/Categories API + screen |
| REQ-079 | Counters: restore for deleted counters + view-one | CRUD audit (nice-to-have) | Planned | Counters API + screen |
| REQ-080 | Expense types: rename, delete, restore | CRUD audit (nice-to-have) | Planned | Expenses API + screen |
| REQ-081 | Stock items (tags): edit and retire/delete — a mistyped tag must not be permanent | CRUD audit (nice-to-have) | Planned | Ready-made Sales API + screens |
| REQ-082 | HR bonuses: list/view/edit/delete after creation; HR advances: full list + draft edit/delete | CRUD audit (nice-to-have) | Planned | HR API + screens |
| REQ-083 | Print templates: delete + restore; Attachments: caption edit + restore; CRM templates: deactivate; Payroll: delete a never-finalised draft | CRUD audit (nice-to-have) | Planned | Respective modules with their screens |

## 4. Frontend screens

| ID | Requirement | Source | Status | Where it lives or will live |
|---|---|---|---|---|
| REQ-084 | Login + TOTP enrolment gate (gated roles reach nothing until enrolled) | Spec §16.1 / Phase 1 | Live | /login, /totp |
| REQ-085 | TOTP setup shows a scannable QR code for Google Authenticator, generated in the browser (secret never leaves the page; manual key as fallback) | Owner message 2 Dec 2026 (19:29 PKT) | Live | /totp (commit 9c7f64a) |
| REQ-086 | App shell with navigation (Modules / Parties / Products / Counters / Companies for SaaS Admin) | Frontend batch 1 | Live | (shell) layout |
| REQ-087 | SaaS Admin Companies portal: company list, create company + first branch + Owner admin, per-company module grant editor | Phase 6 addition (owner could not create a company) | Live | /admin/companies (commit a8a2bb5) |
| REQ-088 | Opening Balances / Opening Stock screens: branch selector + opened status, local line editors with totals, draft → post flow with confirmation, adjustment mode with difference entry | Spec §9.11 + Openings build spec (2 Dec 2026) | Planned | /openings (after REQ-077 API additions) |
| REQ-089 | Transaction screens for all families (Gold/Cash first, then Gold Cast, GCJ, Orders & Receives, Expenses, Conversions, Old Gold Purchase, Sales, Transfers, Melting, Repairs, HR/Payroll, Workshop) — engines already live in the API | Frontend batches plan | Planned | (shell) module screens |
| REQ-090 | Reports screens (party balances/ledger, stock, cash-in-hand, daily, registers) — data endpoints already live | Phase 4 (API) | Planned | /reports screens |
| REQ-091 | Print screens: template management + voucher/payslip rendering (HTML; PDF when Chromium is configured) | Phase 4 (API) | Planned | /print screens |
| REQ-092 | Branch dashboard screen (today's sales/purchases, cash/gold in hand, overdue repairs/workshop/melting, occasions) — endpoint already live | Phase 5 (API) | Planned | Dashboard screen |
| REQ-093 | CRM screens (templates, balance follow-up worklist, occasions, ready notifications, owner summary) — API live, sends queued until a provider is chosen (REQ-097) | Phase 5 (API) / §9.9 | Planned | /crm screens |
| REQ-094 | Attachments/photos screens (stock items, order designs, repair items, CNIC, job cards) — API live | Phase 5 (API) / §9.8 | Planned | Entity screens |
| REQ-095 | Sharing / design-library screens (share flags, library, import with attribution) — API live | Phase 5 (API) / §9.10 | Planned | /sharing screens |
| REQ-096 | Product categories as a managed master: categories card (add/rename/delete with product counts), one-click standard set (Ring, Necklace, Bangle, Bracelet, Earrings, Set, Chain, Pendant, Anklet, Nose Pin, Other), category dropdown on the product form, category filter + column | Owner message 2 Dec 2026 (19:48 PKT) | Live | Products screen + /product-categories API (migration 0023, commit 52bca8d) |

## 5. Open product decisions (spec §13 and owner confirmations)

| ID | Requirement | Source | Status | Where it lives or will live |
|---|---|---|---|---|
| REQ-097 | WhatsApp/SMS provider for CRM sending — module is provider-independent and messages sit 'queued' until one is connected | Spec §13 item 5 | Open decision | CRM module |
| REQ-098 | Branch-level gold rates — default is company-level rates until the owner rules | Spec §13 item 4 | Open decision | Rates/settings |
| REQ-099 | Gold Expense module behaviour to be confirmed against a live desktop database before build sign-off (its desktop table/procedure do not exist; built from the form's design) | Phase 2 batch 2.5 caveat | Open decision | Gold Expense module |
| REQ-100 | Workshop wastage method is a per-company setting (per-10 g default, or percent) | Spec §13 item 2 | Live | Company setting (Workshop batch 3.8) |
| REQ-101 | Biometric import launches with the documented CSV/Excel format; device-specific exports added per customer device | Spec §13 item 3 | Live | HR attendance import |

## 6. Deployment / operations

| ID | Requirement | Source | Status | Where it lives or will live |
|---|---|---|---|---|
| REQ-102 | GoldVault deployed and live: API + Web on Railway with Postgres + Redis, migrations + seeds applied at startup, SaaS admin bootstrapped | Owner instruction 2 Dec 2026 ("deploy it on railway") | Live | Railway project GoldVault (efficacioussolutions1 workspace) |
| REQ-103 | Every push is deployed manually with a forced fresh build (plain Redeploy reuses the old image) until Railway auto-deploy works | Deploy process finding 2 Dec 2026 | Live | Deploy routine (browser task) |
| REQ-104 | Railway auto-deploy restored: owner grants the Railway GitHub App access to the GoldVault repo (needs the owner's GitHub email verification — owner-only step) | Auto-deploy gap 2 Dec 2026 | Planned | GitHub App settings (owner action) |
| REQ-105 | Live migration dry-run on the deployment: extract from the desktop staging DB, load into the live company, owner posts the OB/OS drafts, reconcile (gold −918.50 g / Rs 1,250,369 / 93 real balances / 550 open orders) | Phase 6 remainder (Gate 0, REQ-026) | Planned | tools/migration + /openings |
| REQ-106 | Attachments on S3-compatible storage (Railway local disk is ephemeral — uploads are lost on redeploy until this lands); image compression at the storage layer | Phase 5 storage note / §15 | Planned | Phase 6 hardening |
| REQ-107 | Production backup regime: nightly backups + WAL archiving with PITR on the permanent home (Railway trial is pilot-only) | Spec §15 rule 4 / Adoption C26 | Planned | Phase 6 hardening / hosting move |
| REQ-108 | PDF vouchers on the host (CHROMIUM_PATH configured); until then vouchers are HTML-only with a clear error | Phase 4 note | Planned | Phase 6 hardening |
| REQ-109 | Permanent hosting decision before real customer data: the Railway workspace is on a trial (30 days / ~$5 credit); upgrade or move before the trial ends | Deploy day finding 2 Dec 2026 | Open decision | Hosting |
| REQ-110 | GoldVault SaaS admin password changed from inside the app (the original passed through chat on its way to Railway) | Go-live note 2 Dec 2026 | Planned | Owner action in the app |
| REQ-111 | Desktop side: owner runs GoldCastReturn_Triggers.sql once on the live desktop database (after a backup) to activate Gold Cast Return triggers there | Phase 0 addendum | Planned | Owner action (desktop DB) |
| REQ-112 | Desktop side: decide whether to apply the GoldCast_UpdateTrigger_SignFix.sql sign fix on the live desktop database | Phase 0 addendum (defect found in audit) | Open decision | Owner action (desktop DB) |
| REQ-113 | One pilot jeweller onboarded after the migration dry-run | Phase 6 remainder | Planned | Pilot |
| REQ-114 | This requirements register exists and is kept current (see "How to update" above) | Owner instruction 2 Dec 2026 (20:30 PKT) | Live | docs/phase6/REQUIREMENTS_REGISTER.md |
| REQ-115 | Login: after a valid email + password, the authenticator (TOTP) code is asked in a pop-up dialog (focused code box, recovery-code hint, Back to credentials) instead of an inline field in the login form | Owner suggestion 3 Dec 2026 | Live | apps/web/src/app/login/page.tsx |
| REQ-116 | Gold rate stored ONCE on the transaction header in every 1-to-many family (Gold Cast, Gold Cast Jewellery, Jewellery Order, Jewellery Receive, Old Gold Purchase, Ready-made Sales); the per-line gold_rate column is removed and all line calculations read the header rate (spec v2.6, §3 rule 8, decision 25; migration 0028) | Owner ruling 3 Dec 2026 | Live | db/migrations/0028_header_gold_rate.sql + the six family services/controllers + the five transaction screens |
| REQ-117 | Forms and screens carry NO explanatory/helper prose describing how a field or feature works — labels, values, errors, confirmations with real figures, and mistake-preventing warnings only (full copy-cleanup pass over every screen) | Owner ruling 3 Dec 2026 | Live | apps/web (all screens, two cleanup passes) |
| REQ-118 | Re-shape the design of all previously developed pages using the UI UX Pro Max skill: persisted design system (design-system/goldvault/MASTER.md, GoldVault adaptation binding), globals.css v2 tokens (light warm theme, gold brand, Fira Sans/Fira Code, density 9, subtle motion, focus rings), grouped sidebar shell with active highlighting | Owner instruction 3 Dec 2026 | Live | design-system/goldvault/ + apps/web globals.css, root layout (fonts), (shell) layout (sidebar) |
| REQ-119 | DC.4 leftovers: expense-type rename/delete/restore; roles soft delete + restore (deleted roles grant nothing and cannot be re-assigned); employees live-email unique index created deploy-safely behind a duplicate check (migration 0029) | TEAM_PLAN DC.4 | Live | db/migrations/0029_dc4_leftovers.sql; expenses + company-admin services; auth guard; expenses + roles screens |
| REQ-120 | Counter sessions verify flow: close → pending verification → manager verify (right counters.verify) or reject back to open for recount; self-verification refused except Owner '*'; verified sessions final (migration 0030) | Adoption list (DM360 counter verification) | Live | db/migrations/0030_counter_verification.sql; counters service/controller; seed 0003 Manager template; counters screen |
| REQ-121 | Attachments UI wiring: repair intake photo upload + repair photos, product photos, subscription payment evidence upload/count — shared attachments component over the existing API | TEAM_PLAN (attachments wiring) | Live | apps/web/src/components/attachments.tsx; repairs, products, company/subscription screens |
| REQ-122 | Keyboard scheme on transaction screens: F2 post, F8 scan/search, F9 discount, F10 amount received/paid — shell handler + data-hotkey targets per screen | Adoption list (DM360 F2/F8/F9/F10) | Live | (shell) layout handler; data-hotkey attributes across transaction screens |
| REQ-123 | Public landing page at / (product overview, module groups, how it works, subscription plan structure — durations 1/2/6/12 months + 14-day trial, branch/employee limits, no hard-coded prices, security, FAQ, Login CTAs); signed-in module home moves to /home (shell renders / publicly, no auth redirect); /forgot-password recovery hub (TOTP recovery codes, Company Admin staff reset, SaaS Admin Owner reset — no email reset form, no such API exists) + Forgot password link on the login page; login success redirect / → /home | Owner instruction 3 Dec 2026 | Live | apps/web/src/app/(shell)/page.tsx (landing), (shell)/home/page.tsx, (shell)/layout.tsx, login/page.tsx, forgot-password/page.tsx |
| REQ-124 | Sidebar sections rest collapsed to headings only; hovering a heading slides its pages open; the active page's section is the resting open state with a gold-tinted heading and the active page highlighted in a different (gold wash) colour | Owner request 3 Dec 2026 | Live | apps/web (shell) layout + globals.css; design-system MASTER shell rule |
| REQ-125 | Validation checks on every field whose data affects financial calculations (or otherwise matters): shared API range validator + per-family matrix (weights > 0, money >= 0, % 0..100, purity <= 96, div factors > 0, gold rate > 0 where priced/divided, no future document dates, CNIC/mobile formats), mirrored in the web forms | Owner request 3 Dec 2026 | Live | apps/api/src/common/validate.ts; docs/phase6/VALIDATION_MATRIX.md; all services + all form pages |
| REQ-127 | Promotional video on the landing page: 84-second narrated promo (script + generated voiceover + HyperFrames render, 1080p H.264) in a "See GoldVault in action" section under the hero, with English captions (WebVTT). The MP4 ships as base64 text chunks under apps/web/public/promo/ (the snapshot push accepts text only) and is reassembled at build time by a prebuild script | Owner instruction 3 Dec 2026 | Built | apps/web/src/app/(shell)/page.tsx; apps/web/public/promo/ (captions.vtt + mp4.b64 chunks); apps/web/scripts/assemble-promo.mjs; apps/web/package.json prebuild |
| REQ-126 | Live international gold/silver rates on the landing page top: continuously updating spot (gold-api.com), USD/PKR (exchangerate-api), hourly/daily/weekly/monthly graphs (COMEX history via Yahoo Finance), currency toggle USD/PKR and unit toggle gram/tola/ounce, default gram + PKR; widget rests compact (~20% width, rates only) with Details expanding the full graph; chart is interactive (hover/touch tooltip per point) and animated (draw-in) | Owner request 3 Dec 2026 | Built | apps/api/src/market/; apps/web/src/components/market-rates.tsx; landing page |
| REQ-128 | Trial requests: public landing-page form (full name, shop/company name, email, phone, WhatsApp with same-as-phone option, city, address, branches wanted, notes) posting to a public API endpoint; requests land in the SaaS Admin panel (/admin/trial-requests) with status workflow (new → contacted → converted / dismissed), soft delete + restore, and one-click Convert that runs the standard SB1 onboarding (chosen plan — its trial days set the trial length — first branch, Owner login from the request details) and links the request to the created company, which continues as a normal company on subscription purchase | Owner instruction 3 Dec 2026 | Live | db/migrations/0031_trial_requests.sql; apps/api/src/trial-requests/; apps/web/src/app/(shell)/admin/trial-requests/page.tsx; landing page TrialForm + #trial section |
| REQ-129 | Landing rates layout (owner feedback on REQ-126): the compact gold/silver card moves into the hero row as the left column (~20%) with the hero text and sample party card filling the remaining width — no more full-width row with empty space; the Details graph no longer opens under the card — it opens in a dedicated section directly above the FAQ (widget split into MarketRatesCard + MarketRatesDetails sharing one state provider; Details scrolls the graph section into view, Hide details collapses it) | Owner instruction 3 Dec 2026 | Built | apps/web/src/components/market-rates.tsx; apps/web/src/app/(shell)/page.tsx |
| REQ-130 | Five website colour themes (Classic Gold default, Emerald, Royal Blue, Burgundy, Midnight dark): the Company Admin chooses one on Profile & Branding (preview cards, server-enforced right company_admin.manage, audit-logged); the choice is stored on the company (companies.theme_key) and applies to every user of that company at sign-in until changed; the shell paints the cached theme immediately and confirms from the profile; the public landing page always stays Classic Gold | Owner instruction 4 Dec 2026 | Built | db/migrations/0032_company_theme.sql; apps/api/src/modules/ (profile + PATCH /company/theme); apps/web/src/lib/theme.ts; apps/web/src/app/globals.css (theme token blocks); (shell)/layout.tsx; (shell)/company/branding/page.tsx |
| REQ-131 | Whole website + forms responsive: every data table sits in a sideways-scrolling .gv-table-wrap on narrow screens, form/control rows wrap, form grids collapse 3→2→1 columns at 64rem/48rem, header wraps, panels cap at 100% width; sweep applied across all app pages (masters, company admin, SaaS admin, all transaction families, reports/CRM) | Owner instruction 4 Dec 2026 | Built | apps/web/src/app/globals.css (responsive foundation); all (shell) page.tsx files |
| REQ-130-F | Focus on page open (owner rule): whenever any form/page in the application opens, keyboard focus lands on a field/control so entry can start without a mouse — one shared AutoFocusFirst component in the root layout runs on every route change: page-marked [data-autofocus] first, then the scan/search field, then the first visible enabled input/select/textarea, then the first button/link; never steals focus from a field the user is already in or from an open modal; public landing page excluded; gold :focus-visible ring already global | Owner instruction 4 Dec 2026 | Built | apps/web/src/components/auto-focus.tsx; apps/web/src/app/layout.tsx |
| REQ-132 | Enter submits the authenticator code (owner rule): on the sign-in screen's authenticator pop-up, pressing Enter in the code box acts exactly like clicking "Verify & sign in". Root cause of the old behaviour: the pop-up lives inside the sign-in form whose first submit button ("Sign in") was disabled while the pop-up was open, and a disabled default button blocks implicit submission — Enter did nothing. Fix: the Sign in button is not rendered while the pop-up is open, and the code box carries an explicit Enter handler that clicks Verify | Owner instruction 4 Dec 2026 | Built | apps/web/src/app/login/page.tsx |
