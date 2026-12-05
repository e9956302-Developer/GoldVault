# Three-Part Structure — Audit of the Current Build (5 Dec 2026)

Owner decision (5 Dec 2026, `docs/reference/three-part-application-structure.md`): the application is organised as SaaS Admin → Company Admin → Employee Account, with access flowing downward (package → roles with per-operation rights → per-employee customisation). This audit maps every clause of that structure to the build as it stands.

## Part 1 — SaaS Admin

| Clause | State |
|---|---|
| Platform dashboard + subscription health + payments | Built (SB4, `/admin`) |
| Reports for everything the panel manages | **Partial** — overview, payments queue/history and the deleted-records console exist; no dedicated platform reports pack (companies/subscriptions/revenue exports) → REQ-142 |
| Company/branch creation; Company Admin account options | Built (SB1 onboarding + lifecycle, `/admin/companies`) |
| Packages create/edit, active/inactive | Built (SB1, `/admin/plans`) |
| Module access defined per package | Built (plan tick-list from the one module registry) |
| Subscription alerts, invoicing, payments | Built (SB2 guard + reminders + payments) |
| SaaS Admin accounts management + MFA | **Partial** — TOTP MFA is mandatory and enforced; there is no dedicated platform-staff screen (platform accounts are managed as employees of the platform company) → REQ-144 |
| Theme selection options (platform level) | **Partial** — the platform company's own theme works through the company mechanism (REQ-130); a platform-level theme catalogue (which themes companies may pick) is not built → REQ-143 |

## Part 2 — Company Admin

| Clause | State |
|---|---|
| Dashboard | Built (`/company`); access rule aligned by REQ-140 (admin always; employee only with `dashboard.view`) |
| Branch creation capped by the active package | Built (SB3 limits read from the live subscription, override-aware) |
| Roles + employee accounts create/edit | Built (SB3, soft delete + restore per rule 9) |
| Page access to roles only from purchased-package modules | Built (package cut on rights writes + SubscriptionGuard) |
| Per-operation rights per role (create/edit/delete/view) | Built (operation-level right keys per family) |
| Custom per-employee access beyond the role | Built (employee_rights grant/revoke overrides) |
| Own subscription alerts, invoicing, payments | Built (`/company/subscription`, notifications) |
| Employee MFA + active/inactive management | Built (TOTP enrolment, admin password/TOTP reset, deactivation states in sign-in) |
| Deletion/editing logs of transactions per branch | **Data built, screens missing** — the append-only field-by-field audit log is written for every change, but the per-document History view and the global filterable Audit Log screen are not built → REQ-141 |

## Part 3 — Employee Account

| Clause | State |
|---|---|
| Dashboard only if the Company Admin assigns it | Aligned by REQ-140 (`dashboard.view` right; API gate + menu rule; Manager template carries it, Cashier/Technician do not) |
| Masters/transactions/reports within rights | Built for writes (server-side requireRight per operation); **menu now matches** — REQ-140 filters the sidebar by the employee's effective rights so pages outside both cuts no longer appear |
| Reads | Family list/view reads are open to any signed-in company user by design (the server gates writes per operation); the menu follows the same posture for Reports |

## REQ-140 (this batch)

- API: `GET /dashboard/branch` refuses callers without `*`, a `company_admin.*` right, or `dashboard.view` ("The company dashboard is not assigned to your account.").
- Seed: platform Manager template gains `dashboard.view` (new companies; existing companies grant it via Roles & Permissions → Add a specific right).
- Web shell: `/auth/me` already returns effective rights; the sidebar now filters every link by family rights (both cuts), hides empty groups, and applies the dashboard rule. While `/auth/me` loads, the full menu renders to avoid flicker. The server remains the enforcer — the menu is organisation, not the security boundary.
