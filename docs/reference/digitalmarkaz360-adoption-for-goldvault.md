# DigitalMarkaz360 → GoldVault: Adoption List

Decided by the owner, 2 Dec 2026. Source: docs/reference/digitalmarkaz360-saas-reference.md (the owner's DigitalMarkaz360 / Mobile POS SaaS, provided verbatim). This list is the standing record of what GoldVault adopts from that application, what it adapts, and what it deliberately does not take. GoldVault's own spec (v2.3, §15–§16 and the decision log) always wins where the two conflict.

## A. Adopt — build into GoldVault's admin side

1. Three-portal structure and role set: SaaS Admin (platform) / Company Admin–Owner (single company, all branches) / Branch Manager / Cashier / Technician-level branch staff, every non-admin role scoped to assigned branches. This is the shape of the GoldVault shell, menus, and dashboards.
2. Three-tier RBAC pipeline: role default permissions → company-level role permission overrides → per-user permission overrides, intersected with the subscription plan's granted modules, enforced per page AND per operation (view, create, edit, delete, close, verify, payment). The permissions screens (Company Admin "Roles & Permissions" and the SaaS package editor) only ever offer modules inside the company's active package — one shared module registry feeds packages, permissions, and menus.
3. Atomic company onboarding: a single operation creates the company, its first branch, the Company Admin (Owner) account, and the initial trial branch subscription together — no half-created companies. (GoldVault's Companies screen, deployed 2 Dec 2026, is extended to this full flow.)
4. Subscription lifecycle automation: subscription state is evaluated on login/session use — a past-due subscription is marked expired automatically and operational pages block, while renewal stays reachable for Company Admin and SaaS Admin; an hourly scheduler raises expiring-soon (7–14 days), grace-period, and expired notifications.
5. Subscription health model and lifecycle controls: statuses active / trialing / grace / suspended / expired; SaaS Admin can toggle a whole company or a single branch active/inactive, suspend, cancel, and manually extend a branch subscription.
6. Subscription payment approval mechanics: a manual payment sits pending until SaaS Admin approves or rejects it; approval atomically marks it verified, extends the branch subscription's current period end while preserving any remaining paid days, clears the grace state, writes an audit entry, and notifies the Company Admins.
7. SaaS Admin dashboard composition: platform counts (total/active/inactive companies, branches, company admins, packages), subscription health buckets (active, trialing, grace, suspended, expired, expiring soon, overdue), and subscription financials (verified revenue, pending amount and count, rejected count, recent pending payments, upcoming renewals, package distribution, revenue by month for 6 months).
8. Company Admin dashboard composition: aggregates across all branches with an optional single-branch filter (sales, collected cash, discounts, tax, purchases, expenses, stock count and valuation, due-today/overdue receivables, pending payables, notifications, profit/loss); profit and cost figures are visible only to Company Admin and SaaS Admin, never to branch roles.
9. Company Admin portal page set: Dashboard, Reports, and Admin pages — Branches & Outlets, Staff Accounts, Roles & Permissions, Company Profile & Branding.
10. Login forensics: a dedicated login-log view recording timestamp, IP address, device type, OS/browser, raw user agent, and outcome (success, failed password, account locked, rate limited, MFA failed) — alongside GoldVault's audit log, which remains the field-by-field record.
11. Brute-force protection numbers: rate limit of 5 login attempts per 15 minutes per IP + account, a captcha challenge flag from the 3rd attempt, and a 30-minute account lock after 10 failed attempts, logged as a high-severity security alert.
12. TOTP recovery codes: 10 single-use recovery codes issued at TOTP enrolment, with TOTP mandatory for the SaaS Admin (GoldVault already mandates the TOTP gate; this adds the recovery-code mechanism).
13. Session management: a persistent sessions table behind short-lived access tokens (30 minutes) and rotating 30-day refresh tokens in httpOnly cookies, refresh-token replay detection that revokes all of the user's sessions, and a screen to list and revoke active sessions.
14. Counter session lifecycle, adapted to GoldVault's multiple counters per branch: each counter opens a session, closes into pending-verification with Expected Cash = Opening + Cash In − Cash Out − Expenses and any discrepancy logged, and a manager verifies the closure.
15. Real-time in-app notifications over SSE, scoped per company and branch and persisted, plus the hourly reminder schedulers (receivables, payables, subscription states) — this gives GoldVault's CRM module an in-app channel that works before any WhatsApp/SMS provider is connected.
16. WhatsApp click-to-send reminder links for receivables and repair-ready notices, as the zero-cost first channel inside the CRM module's provider-independent interface.
17. Company branding fields: company name, code, logo, software name, tagline, and receipt footer, rendered in the app header and on printed vouchers/receipts (GoldVault already has print templates; this adds the branding fields and their placement).
18. SaaS Admin deleted-records console: a screen listing soft-deleted transactions across companies with restore, matching GoldVault's soft-deletion ruling (restore is its own right and re-posts effects).
19. Counter keyboard scheme, identical to the one the owner mandated for Mobile POS, so staff learn it once: F2 or Ctrl+Enter completes/saves, F8 jumps to the scan field, F9 jumps to Discount, F10 jumps to payment modes, Enter chains through the payment fields, Escape dismisses dropdowns.
20. Plan feature flags beyond modules: plans can gate features as well as modules (the reference gates theme selection and dual language this way) — GoldVault plans carry a feature-flag set alongside the module list and plan snapshot.
21. Test-suite categories from the reference, added to GoldVault's existing parity suite: tenant isolation, RBAC pipeline, subscription expiry/grace, TOTP robustness, login-log, and audit-log tests.
22. CNIC validation/formatting pattern (#####-#######-# or 13 digits) for Party records.

## B. Adopt later (after the core admin build)

23. Multiple layouts and themes (the reference has 3 layouts and 5 themes) gated by a plan feature flag and stored per user/branch/company — GoldVault is Next.js, so the concept transfers, not the components.
24. Bilingual English/Urdu with RTL layout, gated per package — same market, same expectation; schedule with the UI text system.
25. Demo and lead hooks: one-click demo logins per role and a public demo entry point, for the pilot/marketing phase (GoldVault Phase 6), not the core build.

## C. Do NOT adopt — GoldVault's spec is stronger or the item does not apply

26. Backups: the reference uses a manual full-database SQL dump script. GoldVault keeps §15 — nightly backups plus WAL archiving with point-in-time recovery. Not negotiable.
27. Subscription payment evidence as a text reference string: GoldVault uses its Attachments module so the payer uploads the payment screenshot/receipt image.
28. Audit depth: the reference logs actions and approvals; GoldVault keeps its stricter ruling — append-only, field-by-field old → new on header and detail lines, with who/when/device/IP/session, and no role (including platform) able to edit or delete entries.
29. Partners & Equity module (partner shares, capital/dividend/drawing vouchers): a Mobile POS business feature with no counterpart in the GoldVault spec; the jewellery domain's equivalent ground is covered by the unified Party master and party ledgers. Not adopted unless the owner asks for it.
30. Tenant isolation mechanism: the reference enforces scoping in application code on a shared MySQL database. GoldVault keeps PostgreSQL Row-Level Security plus its central posting service — the discipline (every query tenant-scoped, verified by isolation tests) is adopted, the mechanism is not.
31. IMEI-specific validation and stock logic: not applicable — GoldVault stock is tag-based jewellery, not serialized handsets.
32. The reference's missing auto-close for cash registers: GoldVault does not silently inherit this gap — counter day-close stays manual-with-manager-verification per item 14 until the owner decides otherwise.

## D. Already in GoldVault (no action — listed so nothing is rebuilt)

- Single module registry and module grant editor per company (Phase 1 + Companies screen, 2 Dec 2026).
- TOTP gate for the SaaS Admin, RLS tenant context, audit writer, platform seed (Phase 1).
- §16 SaaS operations spec: plans of 1/2/6/12 months, controlled branch counts with per-company overrides, plan snapshots, employee limit, 7-day grace default, renewal from current expiry, pro-rata upgrades, invoices with part-payments, manual payments (cash/bank/JazzCash/EasyPaisa) plus gateway plug-in, platform audit log.
- Soft deletion everywhere with mandatory reason, and restore under its own right.
- Multiple cash counters per branch and Counter Transfer (CT) documents.
- Attachments module (Phase 5) and CRM module with provider-independent messaging interface (Phase 5).
