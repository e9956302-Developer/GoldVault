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
