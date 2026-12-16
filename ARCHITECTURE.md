# GoldVault — Architecture

**GoldVault — Every gram. Every rupee. Accounted.**

Jewellers POS SaaS covering the full trade chain: casting first, then wholesale, jeweller-to-jeweller, jeweller-to-retailer, retailer-to-client. Ultimate goal: SaaS jewellers become sellers on a shared public marketplace, orders landing in their existing Sales/Order pipeline.

Companion files: [RULES.md](RULES.md) (binding rules) · [AGENTS.md](AGENTS.md) (agent instructions) · [SKILLS.md](SKILLS.md) (skills index) · `docs/specification.md` (the contract) · `PROGRESS.md` (status).

Last updated: 16 Dec 2026.

## Locked stack (do not reopen unless the owner does)

| Layer | Choice |
|---|---|
| Database | PostgreSQL (NUMERIC decimals, RLS, nightly + WAL backups with PITR) |
| API | NestJS (TypeScript) |
| Web | Next.js (React + TypeScript) |
| Jobs/queues | Redis + BullMQ |
| Storage | S3-compatible object storage |
| Printing | HTML/CSS templates via headless Chromium (A4/A5/thermal) |
| Packaging | Docker for every environment |

MonsterASP is only free Phase 0 / migration-staging SQL Server — never production.

## System diagram

```mermaid
flowchart TB
  subgraph Clients
    SA[SaaS Admin panel]
    CA[Company Admin panel<br/>management-only]
    EM[Employee panel<br/>operations]
    PUB[Public landing / login]
  end
  subgraph Web["Next.js web (apps/web)"]
    SHELL[Shell: side menu, top bar,<br/>light/dark, vault-wheel waits]
    PAGES[Record pages: Create/Existing tabs,<br/>search dropdowns, export/print]
  end
  subgraph API["NestJS API (apps/api)"]
    GUARD[Auth + package∩rights guard<br/>every route, server-side]
    POST[Central posting service<br/>one DB transaction per document]
    MOD[Module registry + page registry<br/>plans → roles → employee]
    PRINT[Print engine: templates,<br/>header/footer, receipts]
    AUDIT[Append-only audit log<br/>field-by-field]
  end
  subgraph Data
    PG[(PostgreSQL<br/>tenant tables, RLS)]
    RD[(Redis / BullMQ)]
    S3[(S3-compatible storage<br/>photos, attachments)]
  end
  SA & CA & EM & PUB --> SHELL --> PAGES
  PAGES -->|HTTPS API| GUARD --> MOD
  GUARD --> POST --> PG
  GUARD --> PRINT
  POST --> AUDIT --> PG
  API --> RD
  API --> S3
```

## Three-part structure

1. **SaaS Admin** — platform: companies/branches creation, packages (plans) with per-package module/page access, subscription billing/invoices/payments, admin accounts + MFA (TOTP), themes.
2. **Company Admin** — management-only: dashboard, edit existing branch details (SaaS Admin creates branches), Staff, Roles & Permissions, own subscription, sessions, branding, audit log, HR salary setup, reports (view/export). No operations — enforced in menu, typed URL and API. Owner `*` is management-only even alongside Manager or explicit operation rights; a working owner uses a separate employee account.
3. **Employee** — dashboard only if assigned; masters, transactions and reports within their rights.

Access flows **package → roles → employee**. Module/page access is granted only through Plans. Effective rights = role rights + individual grants − individual revokes; **revoke wins** over role, grant and Owner `*`; the package is the ceiling, enforced at the API on every save/post. Rights are action-based per page (view/add/edit/delete/print/post/return/restore/export ticked separately).

## Packages (per branch, no branch cap)

- **Basic** Rs 2,500/mo or Rs 25,000/yr, two same-price options: Option 1 Gold/Cash + Gold Cast; Option 2 Gold/Cash + Gold Cast Jewellery + Jewellery Order. Gold/Cash and Products/tagged stock in both.
- **Medium** Rs 4,000 / Rs 40,000. **Enterprise** Rs 6,000 / Rs 60,000.
- Staff 5 / 20 / unlimited; counters 1 / up to 2 / up to 10. Biometric attendance and cross-company design sharing are Enterprise-only.

## Domain architecture

- **Central posting:** every balance/stock effect goes through one posting service inside the same DB transaction as the document save. No module writes balance/stock tables directly. Returns post through the same service with inverted signs.
- **Paired Returns:** every transaction type has a Return that inverts the original exactly (balances, stock, counters), named after the original with `Original_Order_No` / `Original_PK` links.
- **Dual numbering:** company-unique Company Document No. + gapless Branch Serial No., both assigned atomically at successful save (drafts numberless, failed saves consume neither), both printed and searchable. Settlement gold/amount lives once in the document header, never in detail lines.
- **Unified Party master:** one Party record per company; Customer / Vendor-Supplier / Refiner / Bullion Dealer are types on the single record, one gold + one cash balance; never a duplicate record. **Party Types** is its own page (standard 4 seeded per company, custom types addable, standard 4 undeletable, in-use custom delete blocked with count); party form tick boxes come from it and flags stay synced so pickers/filters/reports work unchanged.
- **Opening Stock/Balances:** proper dual-numbered OS/OB documents; masters migrate in full, stored balances/stock become OB/OS at cutover, desktop history is not migrated.
- **Customer Visits:** one customer's multiple entries in one sitting/shift stay separate documents (own numbering, posting, return, audit, voucher) grouped under a Visit with combined running gold/cash and a combined summary print; a single transaction auto-creates a visit silently; visits auto-close at shift/day end; linking never changes posted figures.
- **Gold/Cash Receive and Gold/Cash Payment** are separate pages with separate menu links and permission grants. Gold conversion exists only there, web only.
- **Calculations:** tola = 11.664 g everywhere; labour per gram everywhere; Jewellery Order's ItemWt/12 polish/labour chain is different by design and stays as analysed. GCJ net weight truncates to 2dp, no desktop +0.01 bump. Exact decimals only (NUMERIC + decimal arithmetic, no binary float in calculation paths).
- **Numeric rule:** weights/gold and calculation factors max 3 decimal places; money integers only (no paisa); calculated money rounds to nearest rupee. Validated in form and server by field class, all errors shown together, nothing partially saved.
- **Soft delete + audit:** delete reverses effects, keeps the record with mandatory reason, restore re-posts. Append-only audit log: every create/edit/delete/restore field-by-field with who, when, which system; retained for the life of the company account.
- **Deleted-reference guard:** posting a draft whose party/branch/product was soft-deleted is blocked everywhere, message naming the deleted record.

## Tenancy and security state

- Explicit company/branch scoping in application code plus RLS policies on tenant tables keyed to the signed-in company.
- **Pending (owner-gated):** RLS completion — non-owner DB role + FORCE row security — only after a two-company staging pass and explicit owner go-ahead. Two-company staging is **paused** (Railway free-plan resource limit; staging project was deleted by owner choice 16 Dec 2026). Do not recreate staging or upgrade hosting without a new owner decision.
- Server-side enforcement of everything; hiding a button is not security. Ungranted pages are hidden in menus and refuse to render by typed URL.
- Transaction pickers use a dropdown-fields-only picker mode for transaction-grant holders; master data (CNIC, balances, full lists) stays gated behind master-page rights.
- Secrets never in the repo; credentials/passwords/codes are never entered by agents.

## Web architecture

- One shell for all panels: Dashboard first in side menu (own grantable page), no Modules page, no Overview heading, empty sections hidden, groups open click-only, Favourites pinning under Dashboard (max 8, per account), chevron menu toggle, vault-door header block, company icon+name at menu top, person name/designation at menu bottom, compact top bar with Light/Dark toggle always visible, notification bell and compact profile menu.
- Light/Dark whole website: Light = standard design, Dark = vault-navy + gold; saved per account, default Light; company theme colour stays the accent; printing always white.
- Vault-wheel wait animation everywhere wait happens (page load, login submit, save/post, search, print/export) plus animated favicon while busy.
- Export to Excel + Print on every History/Existing tab: filtered criteria exports/prints only matching records, no criteria exports/prints all records (not just the visible page), clean output with professional header/footer (company, GoldVault icon/name/tagline, title, date, criteria, record count, page numbers), no dashboard/menus/buttons.
- Design system: `design-system/goldvault/MASTER.md`.

## Deployment (current, 16 Dec 2026)

- Production on Railway: web and API as separate Docker services with PostgreSQL and Redis. Migrations apply at API boot — **deploy API first, then web**.
- Railway does **not** auto-deploy pushes; every push needs a manual deploy of the branch tip (plain redeploy may reuse the old image; a temporary `FORCE_REDEPLOY` variable may force a fresh build, then must be removed and redeployed clean).
- Final variable counts: **API 8 / web 2**, no `FORCE_REDEPLOY` remaining. Report variable names/counts only, never values.
- **Pending:** a permanent hosting home must be chosen before real customer data (Railway trial is time/credit limited). Phase 6 hardening, migration dry-run and one pilot jeweller remain future work.
- Local sandbox has no Docker/PostgreSQL: batches are compile/test-verified only; SQL shape is spec-asserted, so migration behaviour is proven at deploy + signed-in check.

## Repository layout

```
apps/api/     NestJS API (posting, modules, parties, printing, auth, …)
apps/web/     Next.js web (shell, record pages, components, lib)
db/           migrations/ + seeds/
docs/         specification.md (contract), reference/, phase notes
design-system/goldvault/MASTER.md
ARCHITECTURE.md · RULES.md · AGENTS.md · SKILLS.md · PROGRESS.md · README.md
```
