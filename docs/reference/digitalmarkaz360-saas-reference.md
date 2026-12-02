# DigitalMarkaz360 (Mobile POS) — SaaS Reference for GoldVault

Provided by the owner in the main chat, 2 Dec 2026, as the reference knowledge for building GoldVault's SaaS Admin / Company Admin side ("you can use its SAAS admin, company Admin, and other related knowledge to be used here"). Verbatim below.

---

1. Overall Idea
Product: DigitalMarkaz360 ("Poora Karobar, Ek Markaz" / پورا کاروبار، ایک مرکز) — a multi-tenant, subscription-based SaaS Retail, Wholesale, Serialized IMEI Inventory, Repairs, Payroll, Partner Equity, and POS platform (README.md, ARCHITECTURE.md).
Monetization Model: Businesses subscribe per branch via configurable plans in subscription_plans (monthly, quarterly, annual, or custom duration_value + duration_unit, price, max_branches, trial_days, grace_days, and allowed_pages feature gating) tracked in branch_subscriptions (schema.sql).
2. Business Flow & Roles
Multi-Tenant Companies & Branches:
Shared-database logical multi-tenancy using businesses (business_id) and branches (branch_id).
Tenant isolation is enforced on every query via businessScopeCondition() and assertBranchAccess() in auth.js.
Partnerships (Company & Branch Level):
Implemented in partners.js using partners, partner_branch_shares, and partner_transactions.
Partners are registered at the company level (business_id) and assigned branch-level equity share percentages (partner_branch_shares), supporting capital_injection, dividend_payout, drawing, and capital_withdrawal vouchers.
Roles & Granular Rights (auth.js, roles.js):
top_admin (SaaS Top Admin): Global platform owner across all tenant companies.
business_super_admin / admin (Company Admin): Single-tenant owner/admin. Manages all company branches, staff accounts, page/action permissions, partners, company branding, and company-wide reports.
manager (Branch Manager): Scoped to an assigned branch_id. Manages sales, purchases, inventory, expenses, repairs, cash register closing & verification, employees/payroll, and branch reports.
cashier (Cashier): Scoped to an assigned branch_id. Handles counter sales, walk-in parties, cash register open/close, invoice payments, and repair ticket intake (blocked by default from purchases, expenses, employees, and reports).
technician (Technician): Scoped to an assigned branch_id. Handles device repair tickets (repairs) and read-only inventory/parties lookup.
Template comparison: Instead of separate salesman and accountant role names, the system uses manager, cashier, and technician, combined with a 3-tier RBAC pipeline (DEFAULT_ROLE_PERMISSIONS → business_role_permissions → user_permissions → subscription_plans.allowed_pages) configurable per page and per operation (view, create, edit, delete, close, verify, payment) in AdminPage.jsx and RightsManagementUI.jsx.
3. Dashboards
SaaS Super Admin (TopDashboard.jsx / GET /api/admin/dashboard-stats) (admin.js, TopDashboard.jsx):
Platform counts: Total/active/inactive businesses, branches, company admins, and subscription packages.
Subscription health: Active, trialing, grace, suspended, expired, expiring soon (within 7–14 days), and overdue branches.
Subscription financials: verifiedRevenue, pendingAmount & pendingCount, rejectedCount, recentPendingPayments, upcomingRenewals, packageDistribution, and 6-month revenueByMonth.
Company Admin (DashboardPage.jsx / GET /api/dashboard/summary) (dashboard.js, DashboardPage.jsx):
Aggregates across all branches (or filters to a single branch): sales, collected cash, discounts, tax, purchases, expenses, in-stock handset count & stock cost valuation, pending/due-today/overdue receivables, pending payables, unread notifications, and Profit/Loss (COGS, customer refunds, repair revenue, Month-to-Date profit).
Branch Manager / Branch Admin (DashboardPage.jsx scoped to branch_id):
Shows branch-level stock count/value, expenses, sales, purchases, due/overdue receivables, pending payables, and branch notifications. (Note: canViewProfit in dashboard.js restricts COGS/profit calculations to Company Admin and Top Admin.)
4. Admins & Governance
SaaS Super Admin (top_admin) (admin.js):
Onboarding: POST /api/admin/businesses atomically creates the company, its first branch, its business_super_admin owner account, and its initial trialing branch subscription.
Branch & Company Lifecycle: Can create/edit/delete branches, toggle is_active on an entire business (POST /businesses/:id/toggle) or individual branch (POST /branches/:id/toggle), suspend (.../suspend), cancel (.../cancel), or manually extend subscriptions (POST /branch-subscriptions/:branchId/extend).
Auto-Expiry & Grace Period: subscription_plans defines trial_days (default 14) and grace_days (default 7). fetchUserSubscription() in auth.js automatically marks past-due subscriptions expired and blocks operational pages; reminderScheduler.js runs hourly to generate subscription_expiring_soon, subscription_grace, and subscription_expired notifications.
Company Admin (business_super_admin / admin):
Has an executive portal (Dashboard, Reports, and Admin subpages: Branches & Outlets, Staff Accounts, Roles & Permissions, Partners & Equity, Company Profile & Logo, Brand Themes) (App.jsx).
Branch Manager (manager):
Supervises day-to-day store operations within their assigned branch.
5. UI Design
Styling & Responsiveness: Built with Vanilla CSS (styles.css) using CSS custom properties, responsive breakpoints, mobile sticky topbar/drawer, and AdaptiveTable.jsx (rather than Tailwind CSS).
Layout & Side Panel Modes:
Platform supports 3 switchable layouts via LayoutContext.jsx: ClassicLayout.jsx, ModernLayout.jsx, and ExecutiveLayout.jsx.
Side panel supports Full (icons + text) and Collapsed (icons only via isCollapsed) plus a mobile slide-over drawer (mobileMenuOpen). (A dedicated desktop hover "autohide" mode is not separately implemented.)
5 Themes (ThemeSwitcher.jsx):
dark (Obsidian Dark), emerald (Emerald Forest), cobalt (Cobalt Blue), crimson (Crimson Slate), and high-contrast (High Contrast).
Access is gated by the theme_selection feature in subscription_plans (canUseTheme in App.jsx), and stored per user/branch/company (mp_theme_biz_...). (Currently selected by users with package access in the UI rather than pushed per-company by the SaaS Top Admin.)
Single-Hand / Keyboard Shortcuts:
Implemented on Sales and Purchase counters (SalesPage.jsx, SaleCounterShortcuts.jsx, PurchaseHeaderShortcuts.jsx):
F2 / Ctrl+Enter: Complete Sale / Save Vendor Purchase
F8: Jump to Barcode / IMEI Scan Field
F9: Jump to Discount field
F10: Jump to Payment Modes (arrow-key selectable)
Enter / Tab field flow and Escape to dismiss dropdowns/popovers.
(Dedicated global hotkeys for Print, Cancel, Delete, and Find are not separately bound.)
6. Validations
Frontend: React/JS validation helpers including imei.js (isImeiFormat requiring 14–16 numeric digits), CNIC_REGEX (/^(\d{5}-\d{7}-\d{1}|\d{13})$/) and formatCnic in InvoicesPage.jsx, plus financial checks for positive amounts, valid discounts, and stock limits.
Backend: Request validation in http.js (isValidEmail, badRequest), atomic SQL transactions (withTransaction), row-level locking (SELECT ... FOR UPDATE) to prevent double-selling IMEIs, and idempotency-key support on payments.js.
7. Testing
Automated test suites use Node's built-in test runner (node --test) and puppeteer-core for browser verification:
Backend (backend/tests/, 23 files): Covers security vulnerabilities (security_vulnerabilities.test.js), multi-tenant isolation (tenant_isolation.test.js), RBAC (business_role_permissions.test.js), TOTP robustness (totp_robustness.test.js), subscription expiry (branch_subscription_expiry.test.js), all-or-nothing sales validation (sales_validation_all_or_nothing.test.js), audit logs (system_audit.test.js), and login logs (login_logs.test.js).
Frontend (frontend/tests/, 30 files): Covers page smoke tests (pages.test.js), responsive UI (ui-responsive.test.js), counter shortcuts (sale-counter-shortcuts-and-flow.test.js, purchase-shortcuts-flow.test.js), field length acceptance (field-lengths-acceptance.test.js), and rights management (rights-management.test.js).
8. Architecture Design
Multi-Tenant Logical Shared-Database 3-Tier Architecture (ARCHITECTURE.md):
Client Layer: React 18 + Vite SPA with Context providers (LanguageContext, LayoutContext), hash-based role routing, SSE notification listener, and pure JS SVG charts/QR rendering.
API Gateway & Security Layer: Express.js REST API (backend/src/app.js) with JWT verification (requireAuth), session validation (isSessionActive), tenant/branch scoping (businessScopeCondition, assertBranchAccess), and 3-stage RBAC + Subscription Entitlement gating (requirePermission).
Service & Background Layer: Transactional route modules (sales, purchases, inventory, cashRegister, repairs, employees, partners, payments, returns, transfers, reports, admin), audit/login loggers, and hourly reminderScheduler.js.
Persistence Layer: MySQL 8.x (mysql2/promise) connection pool with ACID transactions, FOR UPDATE row locks, versioned SQL migrations (backend/src/db/migrate.js), and SQL dump backups (backend/src/db/backup.js).
9. Development Tools
Backend: Node.js (ES Modules), Express (^4.19.2), mysql2 (^3.11.3), jsonwebtoken (^9.0.2), bcryptjs (^2.4.3), cors, dotenv (backend/package.json).
Frontend: React (^18.3.1), Vite (^5.4.8), lucide-react (^1.74.0), qrcode (^1.5.4), Vanilla CSS (frontend/package.json).
Database: MySQL (37+ relational tables in schema.sql + incremental migrations).
Reporting Tool: Custom SQL-backed Reporting Engine (reports.js, dashboard.js) paired with zero-dependency Pure SVG Charts (Charts.jsx), Printable A4 / 58mm & 80mm Thermal Templates (ReportTemplate.jsx, ReceiptModal.jsx), and UTF-8 BOM CSV Exports (export.js).
10. Security
Audit & Login Forensics:
audit_logs (audit.js) records timestamps, actors, edits, soft deletes, restorations, and approvals.
user_login_logs (TopLoginLogsPage.jsx) logs timestamps, IP addresses, device type, OS/browser, raw User-Agent, and status (success, failed_password, account_locked, rate_limited, mfa_failed).
Brute-Force Protection (auth.js):
Rate limits at 5 attempts per 15-minute window per IP+account (429 Too Many Requests, flags captchaRequired at 3+ attempts).
Progressive lockout locks the user account (locked_until) for 30 minutes after 10 failed attempts (423 Locked) and logs a high-severity security_alerts event.
2FA / OTP:
Implemented as TOTP Authenticator 2FA (totp.js, MfaSetupModal.jsx) using 6-digit codes from Google/Microsoft Authenticator or Bitwarden plus 10 single-use recovery codes (user_recovery_codes), enforced for top_admin when ENFORCE_TOP_ADMIN_MFA=true (rather than email-sent login OTPs).
Clean Weblinks:
SPA navigation uses clean hash routes like #dashboard, #sales_new, #inventory_imei, #top_payments (App.jsx) — no product IDs or user credentials appear in page URLs.
Session Management (sessionManager.js):
Persistent user_sessions table backing 30-minute JWT access tokens and rotating 30-day refresh tokens (httpOnly cookies), automatic refresh-token theft/replay detection (revokes all user sessions on replay), and endpoints to list/revoke active sessions.
11. Cash Register
Implemented in cashRegister.js and CashRegisterPage.jsx:
Tracks daily cash_register_sessions per branch (open → pending_verification → closed).
Calculates Expected Cash = Opening Cash + Cash In - Cash Out - Expenses and logs discrepancies upon closing, followed by manager verification (POST /:id/verify).
Template gap: There is no automated 11:59 PM auto-closing job for cash registers, products, customers, or vendors; cash register closing is performed manually per shift/date.
12. Mode of Payments / Received
Supported across sales, purchases, expenses, party payments, and partner transactions:
Cash (cash)
Bank Accounts / Transfer (bank_transfer / bank with account identifier)
JazzCash / EasyPaisa (wallet / mobile_wallet — explicitly labeled JazzCash / EasyPaisa in the POS and landing simulator)
Cheque (cheque)
13. Database Backups
Implemented in backup.js (npm run backup), which exports full table DDL and row inserts into timestamped .sql files inside backend/backups/.
Template gap: Currently a full-database CLI/programmatic backup script rather than a per-company/per-branch scheduled UI cron inside the application.
14. Subscription Payments
Implemented via subscription_payments, TopPaymentsPage.jsx, and POST /api/admin/payments/:id/approve / reject (admin.js).
Approving a payment atomically updates subscription_payments.status = 'verified', extends branch_subscriptions.current_period_ends_on (preserving remaining paid days if still active), clears grace_ends_on, logs an audit entry, and notifies Company Admins.
Template gap: evidence_reference currently stores a text/transaction reference string rather than a dedicated screenshot image file upload from the company/branch admin portal.
15. Deletion (Soft Delete)
Core financial records (sale_orders, purchase_orders, expenses) use soft deletion (is_deleted = 1, deleted_at, deleted_by) rather than permanent removal.
SaaS Top Admin can inspect and restore soft-deleted transactions via TopDeletedTransactionsPage.jsx (POST /api/admin/deleted-transactions/:type/:id/restore). Entities like businesses, branches, users, and partners also use is_active flags and relational safety checks.
16. Notifications
Real-Time In-App Popups: Uses Server-Sent Events (SSE) via GET /api/notifications/stream and broadcastNotification() in notifications.js, scoped to business_id and branch_id and persisted in notifications.
Automated Reminders: reminderScheduler.js checks hourly for due/overdue receivables, payables, and subscription expiry/grace states, and subscriptionNotifier.js notifies Company Admins of plan/payment changes.
WhatsApp: whatsapp.js generates 1-click WhatsApp reminders for receivables and repair updates.
17. Languages
Bilingual English (en, LTR) and Urdu (ur, RTL) implemented via LanguageContext.jsx, translations.js, and LanguageSwitcher.jsx, gated per subscription package via dual_language.
18. Custom Branding
businesses stores name, code, logo_url, software_name, tagline, and receipt_footer (edited via AdminPage.jsx and PUT /api/admin/company-profile).
All three layouts (ClassicLayout.jsx, ModernLayout.jsx, ExecutiveLayout.jsx) render the SaaS brand (DigitalMarkaz360) alongside the active company's companyName, companyCode, and companyLogo in the header, as well as on thermal/A4 receipts and mobile QR sticker tags.
19. Demo Account & Lead Hook
Public Website Hook (LandingPage.jsx): LandingPage.jsx includes a live interactive POS simulator, 3 product showcase videos, pricing tiers, a 1-Click Interactive Demo Modal (Company Admin, Branch Manager, Cashier, SaaS Top Admin), and direct sales/WhatsApp contact hooks (+92 (323) 232-3232, info@digitalmarkaz360.com).
Demo Profiles & Expiry Notice (LoginPage.jsx): LoginPage.jsx provides 1-click demo login buttons and displays prominent deactivation/suspension/expiry alerts (alert-inactive).
Trial Cutoff: branch_subscriptions supports trialing status with trial_ends_on; once expired, fetchUserSubscription() locks operational access. (Note: a self-service public "Create Your Own Demo" signup form that captures visitor owner details into a leads table is not yet built as a separate backend endpoint — currently visitors use the seeded demo accounts or contact sales directly.)
