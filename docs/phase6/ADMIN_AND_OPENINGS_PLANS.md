# Admin Batch Plan + Openings Screen Spec — agent reports, 2 Dec 2026 (condensed)

Full agent reports are in the build chat of 2 Dec 2026; this file keeps the decisions and structures the team builds from.

## Admin / packages batch (from the DigitalMarkaz360 adoption list, Section A)

Current state it builds on: `subscription_plans` + `plan_modules` exist with no API/UI; `company_subscriptions` exists but nothing writes it; `ModulesService.createCompany` is atomic (company + branch + Owner) but assigns no plan/subscription/modules; AuthGuard reads rights from `role_rights` only; no employee_branches, no recovery codes, no login log, no refresh-token columns. Attachments are generic, so payment evidence needs no schema change (`entity_table='subscription_payments'`).

### Migration 0024 — subscription core (SB1)
- `branch_subscriptions`: company_id, branch_id, company_subscription_id, plan_id (nullable), snapshot jsonb, status (trialing|active|grace|expired|suspended|cancelled), starts_on, trial_ends_on, current_period_start/end, grace_ends_on, soft-delete trio; partial unique (branch_id) where live; RLS on.
- `subscription_invoices` (§16.4 — not in DM360, mandatory for GoldVault): company_id, company_subscription_id, branch_subscription_id (nullable), invoice_no (gapless via a platform counter), plan snapshot fields, amount, adjustment + reason, period_from/to, due_date, status (unpaid|part_paid|paid|overdue|void), paid_amount; RLS on.
- `subscription_payments`: invoice_id, company_id, amount, method (cash|bank_transfer|jazzcash|easypaisa|card|other), reference (data only — evidence is an attachment), paid_on, status (pending|verified|rejected), reverses_payment_id + is_reversal (verified payments are corrected by reversal rows, never edited), submitted_by, reviewed_by/at, review_note; RLS on.
- `notifications`: company_id, branch_id?, employee_id? (NULL = all company admins), type, title, body, entity ref, read_at; RLS on. (SSE transport later; table lands now.)
- Alters: subscription_plans + trial_days (14), grace_days (7), feature_flags jsonb, is_active, soft-delete trio; company_subscriptions + status, trial_days, grace_days; companies + branding (code, logo_attachment_id, software_name, tagline, receipt_footer); branches + is_active.

### Migration 0025 — RBAC completion (SB3)
- `employee_rights` (employee_id, right_key, effect grant|revoke, granted_by; PK both) and `employee_branches` (employee_id, branch_id, is_primary). Platform role templates (Manager/Cashier/Technician defaults) seeded with company_id NULL, copied per company at onboarding. RLS on.

### Migration 0026 — security pack (SB5)
- `totp_recovery_codes` (employee_id, code_hash, used_at, revoked_at — regeneration revokes, never hard-deletes).
- `login_logs` (platform table, append-only): employee_id?, email_attempted, company_id?, outcome (success|failed_password|account_locked|rate_limited|mfa_failed), ip, user_agent, device_type, os, browser.
- employees + failed_login_count, locked_until, last_login_at (A11: 5 attempts/15 min per IP+account, captcha flag from 3rd, 30-min lock after 10).
- sessions + refresh_token_hash, refresh_expires_at, rotated_from, last_seen_at (A13: 30-min access, 30-day rotating refresh in httpOnly cookie, replay revokes all sessions).

### Conflicts resolved (GoldVault spec wins)
1. Invoices are first-class (§16.4); DM360 approve/reject mechanics settle an invoice; extension happens off the invoice's period.
2. Two-level subscriptions: company_subscriptions = commercial record; branch_subscriptions = per-branch access record derived from it.
3. Durations stay 1/2/6/12 months (§16.2) — DM360 flexible duration units NOT adopted.
4. Reminders at 15/7/1 days (§16.3); "expiring soon ≤14 days" is dashboard display only.
5. OPEN DECISION (default proposed): a part-payment approval settles partially but extends the period only when the invoice reaches `paid`.
6. Company status: store only deliberate states (active/suspended/closed); grace/expired derived from subscription dates at read time.
7. Follow-up flagged: employees.must_change_password (admin sets initial password today; §16.3 prefers first-login set).
8. OPEN DECISION (default proposed): approval without evidence allowed, with a visible warning in the queue.
9. Counter pending-verification (A14) and SSE (A15) are separate slots after this batch — not silently dropped.

### API shape
New `SubscriptionsModule` (platform `/admin/*`) and `CompanyAdminModule` (`/company/*`); ModulesService is not grown further. Plans CRUD + activate/deactivate + soft delete/restore (platform). Onboarding: POST /admin/companies gains planId — one transaction adds company_modules from the plan, company_subscriptions snapshot, first branch_subscription (trialing when trial_days > 0), first invoice. Module-grant editor stays as the per-company override path, gaining a mandatory reason. Lifecycle: extend (from max(period_end, today)), suspend/reactivate/cancel per branch; company suspend/reactivate; branch toggle-active. Payments: company submits (pending, evidence via attachments); SaaS queue approve (one transaction: verify, settle invoice, extend only when invoice paid, clear grace, audit, notify) / reject {reason} / reverse {reason}; SaaS can also record an already-verified payment. SubscriptionGuard runs after AuthGuard: suspended company → 403 COMPANY_SUSPENDED (login refused with reason); branch past grace → 403 SUBSCRIPTION_EXPIRED; in grace → allowed with X-Subscription-State: grace header. Always reachable while blocked: /auth/*, company profile, company subscription, invoices + payment submission (renewal path), notifications, data export. Status transitions evaluated lazily per request; hourly BullMQ job only raises 15/7/1-day + grace/expired notifications.

### Sub-batches (each independently deployable, gate green before push)
- SB1 Plans + atomic onboarding (migration 0024; /admin/plans; companies page gains plan picker). Acceptance: plan → company on it → modules/snapshot/trial branch subscription all correct; later plan edits never touch running snapshots; rule-9 CRUD complete for plans.
- SB2 Lifecycle + gate + payments (/admin/payments queue, /company/subscription, notification job scaffold). Acceptance: backdated-past-grace branch → 403 on operations, allowlist works; approve → invoice paid, period extended preserving remaining days, grace cleared, audit + notifications; part-pay does not extend; reject touches nothing; reversal restores prior state.
- SB3 Company Admin portal + RBAC tiers (migration 0025; guard becomes role_rights ∪ grants − revokes; package cut rejects out-of-package rights naming the keys; /company/branches|staff|roles|profile). Acceptance: staff/roles/branches full CRUD; override grant/revoke effective next request; branch limit enforced with reason; branding appears in shell header.
- SB4 SaaS dashboard + deleted-records console (/admin aggregates per A7/§16.5; restore console). Acceptance: figures reconcile to fixtures; restore reactivates + audits.
- SB5 Security pack (migration 0026; lockout, recovery codes ×10 hashed + single-use, refresh rotation + replay revocation, sessions screen, A21 test suites). Acceptance per adoption items 10–13 + 21.

## Openings screens spec (OB/OS)

Existing API (all that exists): GET /openings/balance|stock (list: id, branch_id, doc numbers nullable, as_of_date, status, is_adjustment, line_count — no totals, no filters, no deleted view); POST /openings/balance|stock (whole document incl. lines in one call; OB lines partyId/gold/amount, OS lines productId/qty/weight; rights openings.manage); POST /openings/balance|stock/:id/post (rights openings.post; allocates dual numbers from the AS_OF year; returns companyDocNo + branchSerialNo). Branch opened only when ≥1 posted OB AND ≥1 posted OS exist (profile exposes is_opened per branch).

Missing before the screen is complete (folds into the document-completeness batch): GET detail with lines + names + totals; draft PATCH (full line-set replacement); DELETE {reason} + restore + deleted list for drafts (posted openings are corrected by adjustment documents, never deleted silently); list filters (branchId/status/deleted); API validation hardening (nested line DTOs are not @ValidateNested; empty lines:[] can currently post and still count toward branch-opened; duplicate party/product lines apply additively).

Screen design (/openings): branch selector from /company/profile with Opened/Not-opened labels and a status strip (Not opened / Partially opened — naming which type is missing / Opened); OB and OS work areas each with a local line editor (add/remove rows, duplicate warning, running totals, both-zero row warning) → Create draft (whole-document submit) → list with Post action → post confirmation (shows as-of date prominently — numbering year comes from it; warns posting applies values immediately and cannot be unposted). Adjustment mode: forced when the branch is opened, reason required, copy must say "enter the correction DIFFERENCE (+/−)" — posting applies deltas, it does not set final balances. Edge cases: double-post rejected server-side ("Only a draft can be posted") + button disabled on click; duplicate drafts for the same branch/type warned (backend does not prevent them); a normal draft created before opening can still post after opening (adjustment check happens at creation) — warn before posting it.
