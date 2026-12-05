# GoldVault — Three-Part Application Structure

Decided by the owner in the main chat, 5 Dec 2026. The whole application is organised into three parts by who signs in. This is the standing structure for menus, portals and permissions; GoldVault's spec and the DigitalMarkaz360 adoption list fill in the detail inside each part.

## Part 1 — SaaS Admin (platform)

- Dashboard: platform totals, subscription health, payments due/overdue, revenue
- Reports for everything the SaaS panel manages (companies, branches, packages, subscriptions, invoices/payments, admin activity)
- Company and branch creation; Company Admin account options
- Subscription packages: create/edit, active/inactive status
- Module access defined per package (the tick-list each package grants)
- Subscription alerts, invoicing and payments
- SaaS Admin accounts management, MFA setup
- Theme selection options (platform level)

## Part 2 — Company Admin (one company)

- Dashboard
- Branch creation, capped by the branch count in the company's active package
- Roles and employee accounts: creation and editing
- Page access assigned to roles, only from the modules in the purchased package
- Per-operation rights per role: create / edit / delete / view
- Custom access for an individual employee beyond their role's definition
- Subscription alerts, invoicing and payments (the company's own)
- Employee account management: MFA setup, active/inactive
- Deletion/editing logs of transactions of each branch

## Part 3 — Employee Account (branch operations)

- Dashboard, only if the right is assigned by the Company Admin
- All master and transaction forms, reports, and everything related to business operations, exactly as far as the employee's rights (role + custom grants, cut by the package) allow

## Rule that ties the parts together

Access flows downward: the SaaS Admin's package decides which modules a company has; the Company Admin divides those modules among roles with per-operation rights and may customise individual employees; the Employee Account sees and does only what survives both cuts.

## Options drawn from the DigitalMarkaz360 3-level architecture (owner, 5 Dec 2026)

The owner directed that ideas from the DigitalMarkaz360 architecture he provided on 2 Dec 2026 (docs/reference/digitalmarkaz360-saas-reference.md, adoption list alongside it) also be used inside this structure:

Part 1 — SaaS Admin: atomic onboarding (one step creates company + first branch + Company Admin account + trial subscription); company/branch lifecycle controls (activate/deactivate, suspend, cancel, manual subscription extension); subscription health buckets on the dashboard (active / trialing / grace / suspended / expired / expiring soon / overdue); payment approval that extends the period preserving remaining paid days, clears grace, audits and notifies; login-forensics view (IP, device, OS/browser, outcome); deleted-records restore console.

Part 2 — Company Admin: the executive portal page set (Dashboard, Reports, Branches & Outlets, Staff Accounts, Roles & Permissions, Company Profile & Branding); the three-tier rights pipeline exactly as adopted (role defaults → company role permissions → per-user overrides, cut by the package); branding fields (name, code, logo, software name, tagline, receipt footer) rendered in headers and printouts.

Part 3 — Employee Account: branch-scoped role templates (Manager / Cashier / Technician) as the starting defaults under the Company Admin's rights; branch dashboard scoped to the employee's branch, with profit/cost figures restricted to Company Admin and SaaS Admin; counter sessions (open → pending verification → manager-verified close, Expected = Opening + In − Out − Expenses); the shared counter keyboard scheme (F2/Ctrl+Enter, F8, F9, F10, Enter chain).
