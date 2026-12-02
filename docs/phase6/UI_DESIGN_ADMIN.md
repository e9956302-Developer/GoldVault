# GoldVault — UI Design: Admin Portals & Openings

Designer deliverable for the Phase 6 admin build-out (adoption list Section A items 1, 2, 3, 5, 6, 7, 8, 9, 17) and the Openings screens (spec §9.11). This document designs screens; the API plan (sub-batches SB1–SB5) is the companion document. Every screen below is specified against the **existing** design system — no new visual language is introduced.

## 0. Design foundations (existing system — extend, never replace)

**Tokens (from `globals.css`, unchanged):** `--gv-bg #f6f7f9`, `--gv-surface #fff`, `--gv-ink #1c2430`, `--gv-muted #5b6675`, `--gv-line #dde2e9`, `--gv-accent #8a6d1f` (antique gold — the one brand colour), `--gv-danger #b3261e`, `--gv-radius 0.5rem`. System-ui font stack. Base font 1rem, line-height 1.45.

**Existing patterns every screen reuses:**
- Page frame: `.gv-main` (max-width 72rem, centred, 1.25rem padding); page title `<h1>` with `marginTop: 0`, one-line muted subtitle under it (Companies page pattern).
- Cards: `.gv-card` (1.25rem padding; 1rem when used as list rows, Companies/Counters pattern).
- Forms: `.gv-field` (label 0.875rem muted above input), responsive field grids `repeat(auto-fit, minmax(min(16rem, 100%), 1fr))` with `gap: 0 1rem`; selects use the Products-page select style (0.55rem 0.7rem padding, `--gv-line` border, `--gv-radius`) — promote it to a `.gv-select` class so all new screens share it.
- Buttons: `.gv-btn` (accent, primary action only, `width: auto` inside cards) and `.gv-btn-secondary` (all secondary/row actions). One primary button per card.
- Tables: `.gv-table` with `.gv-num` right-aligned tabular numbers for every gold/cash figure.
- Feedback: page-level `gv-error` line for errors, accent-coloured notice line for success (existing convention), `busy` state disables the acting button and swaps its label ("Saving…").
- Record management (rule 9 house style, from Parties/Products): inline edit-in-form (form card switches to "Edit X", row's Edit loads it and scrolls to top), inline delete-with-reason (the row's action cell swaps to a reason input + Confirm/Cancel — never a modal, never `window.confirm`), a "Show deleted (restore from here)" checkbox above lists that have soft-deleted records, Restore as a row action in that view.
- Checkbox lists: the Companies module-editor pattern (label rows, 0.5rem gap) is the standard tick-list rendering, reused for plan modules, feature flags and permission grants.

**Small additions to `globals.css` (the only new classes this design needs):**
- `.gv-badge` — inline status pill: 0.8rem, padding 0.1rem 0.55rem, border 1px solid `--gv-line`, radius 999px (a radius *value*, still relative). Variants by modifier class: `.gv-badge-ok` (accent border/text), `.gv-badge-warn` (danger border/text), `.gv-badge-muted` (muted). Used for subscription statuses, invoice/payment statuses, opened state.
- `.gv-stat` — a `.gv-card` variant for dashboard numbers: big figure 1.6rem/700, label 0.875rem muted below. Grid: reuse `.gv-grid`.
- `.gv-banner` — full-width strip inside `.gv-main` above page content: surface background, accent left border 0.25rem, 0.75rem 1rem padding. Variants `.gv-banner-warn` (danger border) for grace/blocked states.
- `.gv-thumb` — payment-evidence thumbnail: width 100%, max-width 10rem, border `--gv-line`, radius `--gv-radius`, `object-fit: cover`.
- `.gv-matrix` — permission matrix table: `.gv-table` plus centred checkbox cells (first column left-aligned module name).
- `.gv-countdown` — days-remaining figure style: 700 weight; danger colour when ≤ 7 days (class `.gv-countdown-low`).

**Sizing rules (binding):** relative units only — rem, %, flex, `clamp()`, `minmax(min(Xrem, 100%), 1fr)` grids. No fixed-pixel widths/heights anywhere. Content column stays 72rem max. Everything must remain usable at 100%–150% browser zoom on a 1024px-wide shop PC and fully usable on a phone-width viewport (cards stack, tables scroll horizontally inside their card via `overflow-x: auto` wrapper where a table has > 5 columns).

## 1. Shell, navigation and branding (adoption A1, A17)

**Portal-aware nav.** The shell's single `.gv-nav` row becomes role-shaped (server still enforces everything; nav only reflects):
- **SaaS Admin:** Dashboard (`/admin`) · Companies · Plans · Payments · (Modules home hidden — the platform company holds no shop modules; the Modules link is omitted for the platform user to end the "No modules are enabled" confusion at its root).
- **Company Admin / Owner:** Modules · Dashboard (`/company`) · Parties · Products · Counters · Openings · Branches · Staff · Roles · Subscription · Profile.
- **Branch roles (Manager/Cashier/Technician):** only their operational module links (Modules · Parties · Products · Counters · Openings as their rights allow) — no Company Admin links.
Nav remains a wrapping flex row (existing `.gv-nav`); on narrow screens it wraps to two rows — acceptable, no hamburger in this phase.

**Branding placement (A17).** The header keeps its structure; only the content changes:
- Left: company **logo** (if set; an `<img>` at height 1.75rem, width auto, radius `--gv-radius`) followed by **software name** in `.gv-brand` (falls back to "GoldVault" when unset).
- Next: `.gv-company` shows **company name — home branch name** (existing behaviour), with the company **code** appended in brackets when set, e.g. `Test Jewellers [TJ01] — Main Branch`.
- The **tagline**, when set, appears as a second muted line under the brand on the Modules home only (not on every page — the header stays one line tall for counter work).
- **Receipt footer** is print-only (voucher templates), never in the app chrome.
- SaaS Admin (platform company) always sees the plain "GoldVault" brand — platform branding is not a tenant's branding.

**Subscription banner (shell-level, all company users).** Driven by `GET /company/subscription` state fetched with the profile:
- *Grace:* `.gv-banner` — "Your subscription for {branch} is in its grace period — {n} day(s) left (until {date}). Renew from Subscription." Shown on every page.
- *Expiring soon (≤ 14 days, not grace):* muted banner, dismissible per session, links to `/company/subscription`.
- *Blocked:* no banner — the blocked state replaces page content (see §2).

## 2. The subscription-blocked state (adoption A4/A5 — one design, used everywhere)

When the API returns 403 `SUBSCRIPTION_EXPIRED` (branch past grace) or `COMPANY_SUSPENDED`, the shell swaps the page body for a single centred `.gv-card` (max-width 36rem, same centring approach as `.gv-auth-card`):

- Heading: "This branch's subscription has expired" / "This company has been suspended".
- Body (plain language): what happened, the date it expired / the suspension reason recorded by the SaaS Admin, and what still works: "Your data is safe and unchanged. You can still view your subscription, download your data export, and — if you are the company admin — submit a renewal payment."
- Actions rendered as `.gv-btn-secondary` links, matching the server allowlist exactly: **View subscription** (`/company/subscription`), **Submit payment** (same page's form), **Export my data**, **Sign out**. For a suspended company, the payment action is replaced by "Contact GoldVault support" text (renewal is a SaaS-Admin action there).
- Branch staff (Manager/Cashier/Technician) see the same card minus the payment action, plus one line: "Ask your company admin to renew — this branch will unlock automatically once the payment is approved."
- The nav collapses to Modules, Subscription, Sign out targets only (links that would 403 are not rendered).
- Login itself is never blocked by an expired *branch* (the user may belong to a healthy branch); a suspended *company* refuses login with the reason on the login page (existing `gv-error` slot).

---

## 3. SaaS Admin portal

### 3.1 `/admin` — SaaS Dashboard (A7)

- **Purpose:** one-screen platform health: how many companies, how their subscriptions stand, and what money is waiting on the admin.
- **Layout:** title + subtitle ("Platform overview"). Four stacked sections, each a heading + grid/rows:
  1. **Stat row** — `.gv-grid` of `.gv-stat` cards: Total companies · Active companies · Inactive/Suspended · Total branches · Company admins · Packages (plans). Clicking a stat card navigates to the filtered list (companies or plans).
  2. **Subscription health** — `.gv-card` containing seven labelled buckets as a wrapping flex row of badge + count pairs: Active · Trialing · Grace · Suspended · Expired · Expiring soon (≤ 14 days) · Overdue invoices. Each bucket is a link to `/admin/companies` filtered by that state.
  3. **Two-column row** (grid `repeat(auto-fit, minmax(min(20rem, 100%), 1fr))`): **Financials** card — verified revenue this month, verified revenue last 6 months as a simple `.gv-table` (Month | Rs, no chart library), pending amount + pending count, rejected count; **Package distribution** card — `.gv-table` (Package | Companies | Branches).
  4. **Two-column row:** **Upcoming renewals** — `.gv-table` (Company | Branch | Plan | Ends | Days left `.gv-countdown`), top 10 soonest, row click → company detail; **Recent pending payments** — `.gv-table` (Company | Amount | Method | Submitted | action: Review → `/admin/payments`).
  5. **Quick actions** row of `.gv-btn-secondary`: Create company · New plan · Record a payment · Deleted records.
- **States:** loading = "Loading…" muted lines per section (sections load independently; one failing section shows its own `gv-error`, the rest still render). Empty platform (no companies): stat cards show 0 and the health card reads "No subscriptions yet — create the first company."
- **Rule 9:** dashboard is read-only by nature; every figure is a doorway to the list where the records are managed.

### 3.2 `/admin/plans` — Subscription Plans (A2, A20; spec §16.2)

- **Purpose:** the package catalogue. A plan is a *template*: editing it never changes companies already running on it (their snapshot stands) — this is stated in the subtitle so the admin is never surprised.
- **Layout:** create/edit form card on top (Companies-page pattern), list of plan cards below, "Show deleted (restore from here)" checkbox above the list.
- **Form fields:** Name · Duration (select: 1 / 2 / 6 / 12 months — the only values §16 allows) · Price (Rs, numeric text) · Branch limit (number) · Employee limit (number, blank = unlimited) · Trial days (default 14) · Grace days (default 7) · **Modules** tick-list (registry-fed checkbox grid, Select all / Clear all, exactly the Companies editor pattern) · **Feature flags** tick-list (small fixed set rendered as checkboxes with plain labels, e.g. "Theme selection", "Dual language (EN/UR)" — flags are data, the list grows without redesign) · Active toggle (checkbox in the list row rather than the form).
- **Actions:** Create plan / Save changes (edit loads into the same form) · per-row: Edit · Activate/Deactivate · Delete (inline reason) · Restore (in deleted view). A plan with live subscriptions can be deactivated and deleted the same way — deletion is soft and running snapshots are unaffected; the delete confirm line says so.
- **List row content:** Name · duration · price · "≤ N branches · ≤ M employees" · module count ("14 modules") · trial/grace days · status badge (Active/Inactive) · companies-on-plan count.
- **States:** empty = "No plans yet — create the first package above." Validation errors from the API surface in the page `gv-error` (e.g. duplicate name). Module list loading = muted "Loading modules…" inside the form.

### 3.3 `/admin/companies` — Companies list (extends the existing page; A3, A5)

- **Purpose:** every tenant company, its health at a glance, and the doorway to its detail page.
- **Changes to the existing page:** the create form gains **Plan** (select of active plans; choosing one pre-ticks nothing here — modules come from the plan) and **Start date** (date, default today). On create, the success notice extends the existing text: "…created on the {plan} package — first branch is on its {trial/active} period until {date}."
- **List:** keep the card-per-company layout; each card gains: plan name, a **health badge** (worst branch state: Active/Trialing/Grace/Expired/Suspended), branch count as "used/limit" (e.g. "2/3 branches"), created date, and two buttons: **Modules** (existing editor, relabelled below) and **Open** → `/admin/companies/[id]`.
- **Module editor relabel:** heading becomes "Module overrides" with one muted line — "These override the package for this company only. Overrides are recorded with a reason." — plus a mandatory **Reason** text field beside Save (spec §16.2). Behaviour otherwise unchanged.
- **Filter row** (new, above the list): search by name (debounced, Products pattern) + status select (All / Active / Trialing / Grace / Expired / Suspended) — the dashboard buckets land here pre-filtered.
- **States:** as existing (loading line, empty line). Deleted companies appear only under a "Show deleted" toggle with Restore.

### 3.4 `/admin/companies/[id]` — Company detail (A5, A6 history)

- **Purpose:** everything about one company on one page: lifecycle, branches and their subscriptions, admins, overrides, money.
- **Layout:** header card (company name, code, status badge, created date; actions: **Suspend** / **Reactivate** — inline reason confirm like delete — and **Edit company** loading name/code into a small form card below), then stacked section cards:
  1. **Branches & subscriptions** — `.gv-table`: Branch | Code | Active toggle | Plan | Status badge | Period ends | Days left (`.gv-countdown`) | row actions: **Extend** (inline form: months select 1/2/6/12 or a date, + reason, Confirm), **Suspend/Reactivate** (reason), **Open branch** (no-op link reserved for branch detail later). Below the table: **branch-limit line** — "2 of 3 branches used (package limit 3, override —)" with an **Overrides** inline editor: branch-limit override number + reason + Save.
  2. **Company admins** — `.gv-table`: Name | Email | Roles | TOTP enrolled? | Last login | actions: Reset password (inline new-password field + Confirm), Deactivate/Reactivate. (Full staff management lives in the Company Admin portal; this is the platform-level rescue surface.)
  3. **Module overrides** — the same tick-list editor as the list page, with reason field (shared component with §3.3).
  4. **Invoices & payments** — two stacked `.gv-table`s: Invoices (No | Period | Amount | Paid | Status badge | Due) and Payments (Date | Invoice | Amount | Method | Evidence thumbnail (`.gv-thumb`, click opens full image) | Status badge | Reviewed by/at). Read-only here; decisions happen in `/admin/payments`.
- **States:** each section loads independently with its own muted loading line; a company with one branch simply shows a one-row branches table. Suspend confirm copy states the effect plainly: "Staff will be blocked at login with this reason shown. Data stays intact."
- **Rule 9:** company edit/suspend/reactivate/delete-with-restore (delete lives in the list's deleted view pattern: a Delete action with reason in the header card's action row, redirecting to the list after).

### 3.5 `/admin/payments` — Subscription Payments (A6; §16.4)

- **Purpose:** the approval queue and the full money ledger. This is the screen the SaaS Admin touches daily.
- **Layout:** two tabs as a simple button row (Queue / Ledger — local state, no routing change):
  - **Queue (default):** card per pending payment, oldest first: company + branch, invoice no + period, amount (`.gv-num`, large), method + reference, submitted by/at, **evidence thumbnail** (`.gv-thumb`; "No evidence uploaded" muted text when absent — approval is allowed but the Approve button row carries a one-line warning in danger colour: "No evidence attached — approve anyway?"). Actions: **Approve** (primary) and **Reject** (swaps to inline reason field + Confirm reject / Cancel). Approving shows an inline result line before the card leaves the list: "Approved — {company}'s {branch} now runs until {new date}." (the API returns the new period end; the UI must show it, per A6's mechanics).
  - **Ledger:** `.gv-table` with filter row (company select, status select, method select, date-from/to): Date | Company | Invoice | Amount | Method | Status badge | Reviewer | actions: **Reverse** on verified rows (inline reason; copy explains a reversal re-opens the invoice and shortens the period symmetrically), evidence thumbnail per row.
  - **Record a payment** form card (SaaS-recorded payments are verified on entry): Company (select) → Invoice (select of that company's unpaid/part-paid invoices) · Amount · Method (select: Cash / Bank transfer / JazzCash / EasyPaisa / Card / Other) · Reference · Paid-on date · evidence file upload (optional). Submit → notice with the resulting period end.
- **States:** empty queue = a single friendly card: "No payments waiting. New submissions will appear here." Ledger empty under filters = "No payments match these filters."
- **Rule 9:** payments are never edited (append-only money) — the design's "edit/delete" equivalents are Reject (pre-decision) and Reverse (post-decision), both reasoned and audited; the screen copy says this once, in the subtitle.

---

## 4. Company Admin portal

All Company Admin pages live under `(shell)/company/`. The audience is the shop Owner: plain language, no platform vocabulary ("package", never "tenant/snapshot" — the snapshot is shown as "your plan's terms").

### 4.1 `/company` — Company Dashboard (A8)

- **Purpose:** the owner's morning screen: how the whole business did, across all branches or one.
- **Layout:**
  - **Branch filter** at top: `.gv-select` — "All branches" + each branch; every figure below re-scopes. The filter is the page's only control.
  - **Subscription strip** (`.gv-banner` when grace/expiring, plain card otherwise): current plan name, worst branch state, nearest period end with `.gv-countdown`, link to `/company/subscription`.
  - **Stat grid** (`.gv-grid` of `.gv-stat`): Today's sales (Rs) · Collected cash · Discounts given · Tax · Purchases · Expenses · Stock items in hand · Stock valuation (Rs).
  - **Dues row** — two cards side by side (auto-fit grid): **Receivables** (due today count+Rs, overdue count+Rs — overdue figure in danger colour) and **Payables** (pending count+Rs).
  - **Profit block** — one card: Profit/Loss for the month (gross profit, expenses, net). Rendered **only** for Company Admin and SaaS Admin roles; branch roles never receive these figures (the API withholds them — the UI additionally does not render the card for roles outside the allowlist, matching adoption A8).
  - **Notifications** card: latest in-app notifications (subscription reminders, payment decisions) with unread emphasis; "View all" reserved.
- **States:** a branch with no trading yet shows zeros with one muted line "No activity yet today." Loading per section as §3.1.
- **Blocked state:** the dashboard is *not* on the renewal allowlist as an operational page — when the selected branch is blocked, §2's card shows instead; "All branches" with one blocked branch still renders, with the blocked branch's figures replaced by its status badge and a link to Subscription.

### 4.2 `/company/branches` — Branches & Outlets (A9)

- **Purpose:** full branch management within the plan's branch limit.
- **Layout:** create/edit form card + branch cards list + "Show deleted" toggle (Parties pattern).
- **Form fields:** Name · Code (used in branch serial numbers — helper text says so, since a code change affects future document numbers only) · Active checkbox.
- **List row:** Name (code) · Active/Inactive badge · Opened badge (Opened / Not opened — from `is_opened`) · counters count · subscription status badge + period end (from the subscription summary) · actions: Edit · Activate/Deactivate · Delete (reason) / Restore.
- **Limit behaviour (key state):** when used = limit, the form card is replaced by a `.gv-banner`: "You've used all {n} branches in your {plan} package. Ask your SaaS administrator for a limit increase, or upgrade the package." The Create button is not merely disabled — the *reason* is the UI (§16.2 returns the reason; the design always renders it).
- **States:** empty = "No branches yet — add your first branch above" (in practice onboarding creates one, so this is a rare state).

### 4.3 `/company/staff` — Staff Accounts (A9; RBAC tier 3)

- **Purpose:** everyone who can sign in: create, scope, deactivate, and fine-tune individual permissions.
- **Layout:** create/edit form card + staff table + "Show deleted" toggle.
- **Form fields:** Full name · Login email · Password (create: required, min 8; edit: blank = unchanged, with helper text) · Roles (checkbox list of company roles) · Branches (checkbox list — the employee's assigned branches; home branch radio among the ticked ones) · Active checkbox · TOTP state shown read-only on edit ("Authenticator: enrolled / not enrolled" + **Reset authenticator** action with reason — for the staff member who lost their phone; audited).
- **Table:** Name | Email | Roles | Branches | Active badge | TOTP badge | Last login | actions: Edit · **Permissions** (opens the overrides editor below the table) · Activate/Deactivate · Reset password (inline) · Delete (reason) / Restore.
- **Per-user overrides editor** (tier 3): for the selected employee, a `.gv-matrix`-style list grouped by module — only modules in the company's package are listed (A2) — each right shown as a three-way segmented control: **Inherit** (default) / **Grant** / **Revoke**, with the *effective* result shown as muted text ("Effective: allowed — from Manager role" / "Effective: blocked — revoked here"). Save is one button; the copy states overrides apply on the employee's next request.
- **Limit behaviour:** employee-limit reached → same banner pattern as branches, naming the plan limit.
- **States:** empty = "Only you so far — add your first staff account above."

### 4.4 `/company/roles` — Roles & Permissions (A2, A9)

- **Purpose:** define what each role may do, per module and per operation — offering **only** the modules in the company's active package.
- **Layout:** role list (cards or left column on wide screens) + permission matrix for the selected role; create/edit role form (name only) inline at top; "Show deleted" toggle for roles.
- **Permission matrix (`.gv-matrix`):** rows = modules **in the package only**; columns = View · Create · Edit · Delete · Close · Verify · Payment (the A2 operation set); cell = checkbox. Header row has per-column "all" toggles; each module row has a row toggle. Modules **not** in the package are not rendered at all — instead one muted line under the matrix: "Modules outside your package (e.g. Workshop) are managed by your SaaS administrator." Attempting to save a right outside the package is impossible in this UI by construction, and the API's rejection (naming keys) surfaces in `gv-error` if it ever happens.
- **Role templates:** a "Start from template" select (Manager / Cashier / Technician) pre-ticks the matrix with the platform defaults (tier 1); saving stores the company's own copy (tier 2). The Owner role is listed but its matrix is read-only with one line: "The Owner can do everything in the package. This cannot be changed." (the `*` right is Owner-only by design).
- **Actions:** Create role · Edit name · Delete (reason; refused by API if staff still hold the role — error copy names the count) · Restore · Save permissions (primary, per selected role).
- **States:** no package modules (shouldn't happen post-onboarding) = banner directing to Subscription.

### 4.5 `/company/subscription` — Subscription & Payments (A4, A6; §16.3/§16.4)

- **Purpose:** the renewal home — and one of the few pages that stays fully reachable when a branch is blocked (§2). It must therefore render complete value while blocked.
- **Layout:**
  1. **Current plan card:** plan name, terms summary (duration, price, branch limit used/total, employee limit), snapshot note ("These are the terms of your current period.").
  2. **Per-branch table:** Branch | Status badge | Current period | Ends | Days left (`.gv-countdown`; danger ≤ 7, "Expired {date}" in grace/expired) | state text (Trial ends {date} / Grace until {date}).
  3. **Invoices table:** Invoice no | Period | Amount | Paid so far | Outstanding | Status badge | Due date. Part-paid rows show both paid and outstanding figures (never a single netted number).
  4. **Submit a payment** form card: Invoice (select of unpaid/part-paid) · Amount · Method (Cash / Bank transfer / JazzCash / EasyPaisa / Card / Other) · Reference (optional text) · Paid-on date · **Evidence upload** (file input; after upload, thumbnail preview via `.gv-thumb`; the attachment is the proof — per adoption §C27 there is no text-only evidence) · Submit. Success notice: "Payment submitted — it will extend your period once the SaaS administrator approves it." Pending submissions appear in a **My submissions** mini-table (Amount | Method | Status badge: Pending/Verified/Rejected (+ reviewer note on rejection)).
- **States:** no invoices = "No invoices yet — your first invoice appears when your paid period starts." Blocked company: this page renders normally (it is the way out), with the §2 explanation as a banner on top rather than a replacement.
- **Rule 9:** payments are append-only (no edit/delete of a submission; a wrong submission is rejected by the admin or reversed — copy states this under the form).

### 4.6 `/company/profile` — Company Profile & Branding (A9, A17)

- **Purpose:** the company's identity, shown in the app header and on printed vouchers.
- **Layout:** one form card + a **live preview card** beside/below it (auto-fit grid): the preview renders a mock header (logo, software name, company name [code], tagline) and a mock voucher footer line, updating as fields change (local state only until Save).
- **Fields:** Company name · Company code · **Logo** (file upload via Attachments; preview thumbnail; Remove logo action) · Software name (the name staff see in the header; blank = "GoldVault") · Tagline · Receipt footer (multi-line text: address/phone/thanks line printed on vouchers).
- **Actions:** Save (primary). No delete on this page (the record is the company itself; lifecycle lives with the SaaS Admin).
- **States:** logo upload error surfaces inline under the field; oversized image → the API's message in `gv-error`.

---

## 5. `/openings` — Opening Balances & Opening Stock (spec §9.11; Gate 0)

**Dependency note (from the Openings API spec):** today's API supports whole-document create → list → post only. View-one, draft edit and draft delete/restore endpoints are scheduled in the document-completeness batch. This design specifies the full target screen; elements that depend on those endpoints are marked ◐ and ship in the second step — no placeholder buttons are rendered before their endpoints exist.

- **Purpose:** load a branch's starting position (party gold/cash balances, product stock) at cutover, and make later corrections — the migration's front door, so clarity beats cleverness everywhere on this page.
- **Layout (top to bottom):**
  1. **Branch selector row:** `.gv-select` of all branches, each option labelled "Main Branch (MB) — Opened / Not opened". Defaults to the first not-opened branch. The selector scopes everything below.
  2. **Branch status strip** (`.gv-card`, three states):
     - *Not opened:* "This branch has not been opened yet. Post one Opening Balance and one Opening Stock document to open it."
     - *Partially opened:* names exactly what is missing — "Opening Balance posted ✓ · Opening Stock still needed."
     - *Opened:* badge "Opened" + one line: "Corrections are made with dated adjustment documents below — posted openings are never edited."
     - An all-branches mini-table (Branch | OB posted? | OS posted? | State badge) sits under the strip when the company has > 1 branch.
  3. **Two work areas** (stacked cards, or tabs on narrow screens): **Opening Balances (OB)** and **Opening Stock (OS)**, each with a creation panel and a documents table.
- **Creation panel (shared shape):**
  - Header fields: As-of date (date input, required — helper text: "Document numbers take their year from this date") · Adjustment checkbox — forced ON and locked when the branch is opened, with the reason field required and visible ("Correction reason — be specific; it is the only link to what you are fixing") · beside the line grid in adjustment mode, a fixed helper line: **"Enter the correction difference (+ / −), not the final balance."**
  - **Line editor (local state until submit):** rows in a `.gv-table`-style grid with Add row / per-row Remove; running totals bar above the submit button.
    - *OB row:* Party (searchable select fed by `/parties`) · Gold (g, numeric text, sign preserved, 3 dp) · Amount (Rs, sign preserved, 2 dp). Use `0` for a genuine zero leg.
    - *OS row:* Product (searchable select fed by `/products`) · Qty (3 dp) · Weight (g, 3 dp).
  - **Validation (client-side, since the API's nested validation is thin):** at least one complete line; incomplete rows highlighted with a row-level `gv-error` note; duplicate party/product rows trigger an inline warning ("Same party twice — the lines will be added together") rather than a hard block; both-zero rows must be removed or explicitly confirmed; empty-document submission is impossible (Create draft disabled with the reason as helper text).
  - One muted line under the panel, until ◐ lands: "A created draft cannot yet be edited or reopened — check the lines before creating." (Removed when draft edit ships.)
  - **Create draft** (primary) → clears the editor, reloads the list, notice: "Draft created. It has no document number yet — numbers are assigned when it is posted."
- **Documents table (per type):** As-of date | Status badge (Draft/Posted) | Adjustment badge | Lines (count) | Company doc no. | Branch serial no. — both number cells show muted "Assigned on posting" for drafts | Totals ◐ (needs the detail endpoint) | Actions: **Post** (drafts only) · View ◐ · Edit draft ◐ · Delete draft (reason) ◐ / Restore ◐.
- **Post confirmation (inline panel under the table, not a modal — house style):** Document type · Branch · As-of date · Line count · Adjustment? · and three plain warnings: posting assigns the permanent numbers (shown in the OB-YYYY-… / OB-<code>-YYYY-… formats), applies the balances/stock immediately, and cannot be unposted. For a draft created in this session, its lines and totals are listed; for an older draft, the panel says lines cannot be shown yet ◐ rather than pretending. **Confirm post** disables immediately on click (double-post protection; the API also rejects a second post with "Only a draft can be posted", surfaced in `gv-error` with a list refresh). On success the row flips to Posted and the returned company + branch numbers appear in the notice and the row; if this post completes the branch opening, the status strip updates and the notice reads "Branch opened 🎉" — no emoji; plain text: "Main Branch is now opened."
- **Duplicate-safety states:** if another draft (or a posted document) already exists for the same branch + type, a `.gv-banner` warns before creation: "A {draft/posted} {OB/OS} document already exists for this branch ({as-of date}). Multiple opening documents add together — continue only if this is intentional."
- **Empty states:** no documents yet = "No opening documents for this branch yet — create the first one above." Zero-line drafts returned by the API are labelled "Empty draft — posting it assigns numbers but loads nothing" with Post styled as secondary, never primary.
- **Rule 9:** drafts get View/Edit/Delete/Restore ◐ with the completeness batch; posted openings are never edited or deleted by design (spec §9.11) — corrections are adjustment documents, and the screen copy teaches that instead of offering dead controls.

## 6. Responsive & shop-PC behaviour (all screens in this document)

- **Breakpoints are fluid, not device-named:** every multi-column region uses `repeat(auto-fit, minmax(min(Xrem, 100%), 1fr))` and collapses to one column when the viewport can't fit Xrem — this covers a 1024px shop PC, a zoomed 150% view, and a phone without any media-query forks.
- **Tables:** ≤ 5 columns render as-is at all widths. Wider tables (payments ledger, invoices, staff) wrap in a container with `overflow-x: auto` so the page never scrolls sideways; the first column (name/company) is the anchor the eye uses while scrolling.
- **Cards-as-rows** (companies, counters pattern) are preferred over tables wherever a record carries badges + several actions — they stack cleanly at any width.
- **Touch & mouse parity:** all actions are buttons ≥ the `.gv-btn-secondary` padding; checkbox rows keep the full label clickable (existing pattern).
- **Performance on basic hardware:** lists are server-paginated or capped (existing LIMIT pattern), dashboard sections load independently, no chart/animation libraries — the 6-month revenue table is text, thumbnails are the only images besides the logo.
- **Keyboard:** forms keep natural tab order; the counter keyboard scheme (adoption A19: F2/Ctrl+Enter complete, F8 scan, F9 discount, F10 payment modes) applies to transaction screens, not admin screens — admin screens only guarantee Enter submits the focused form and Escape cancels an inline edit/delete state.

## 7. Screen → build mapping (for the implementing developer)

| Screen | Sub-batch | Depends on |
|---|---|---|
| `/admin` dashboard | SB4 | SB1–SB3 aggregates |
| `/admin/plans` | SB1 | Plans API + registry |
| `/admin/companies` (plan picker, filters, overrides-with-reason) | SB1 | Onboarding extension |
| `/admin/companies/[id]` | SB1 (branches/subscriptions) + SB2 (lifecycle, invoices/payments read) | Lifecycle + payments APIs |
| `/admin/payments` | SB2 | Payments/invoices API + Attachments evidence |
| `/company` dashboard | SB3 | Company aggregates (profit gated server-side) |
| `/company/branches`, `/company/staff`, `/company/roles`, `/company/profile` | SB3 | Migration 0025 (employee_branches, employee_rights), package-cut enforcement |
| `/company/subscription` | SB2 | Company subscription/invoice/payment endpoints; renders under the blocked state |
| `/openings` | After document-completeness batch | ◐ items need view/draft-edit/draft-delete endpoints |
| Shell: portal nav, branding, subscription banner, blocked card | SB1 (nav/banner skeleton) → SB2 (blocked card wired to the gate) → SB3 (branding fields) | Profile + subscription summary endpoints |

**Design decisions worth noting:** (1) no modals anywhere — all confirmations are inline, matching the shipped pages; (2) money is never editable — reject/reverse with reasons replaces edit/delete on payments, and the copy teaches it; (3) the blocked state is a shell-level replacement, not a per-page design, so every future screen inherits it; (4) package-external modules are *absent*, not greyed, in Company Admin permissions — the one greying exception is the Modules home, which already distinguishes granted/not-granted for explanation.
