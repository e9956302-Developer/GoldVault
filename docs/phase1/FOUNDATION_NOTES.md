# Phase 1 — Foundation (build notes)

Gate 0 was approved by the owner on 1 Dec 2026 with the **opening-balances migration strategy** (spec v2.3, §15 rule 7, decision 22). Phase 1 builds the platform foundation; no transaction modules yet.

## Batch 1 (this commit) — database foundation
`db/migrations/0001_foundation.sql`:
- Platform: companies, branches, module registry (single source of truth for module keys), subscription plans (1/2/6/12 months, branch + employee limits) with plan snapshots per company subscription, company module grants.
- Identity: employees (hashed passwords only), roles + rights, employee-role links, **devices** (named machines — the audit log's "which system"; browsers cannot provide a MAC address, spec §11.2) and sessions (IP + user agent).
- **Audit log**: append-only by design and by grant — the application role receives INSERT + SELECT only; the API writes field-by-field old → new entries inside the same transaction as the change (a change cannot exist without its log entry). Soft-delete columns (deleted_at / deleted_by / delete_reason) on every master table.
- **Dual numbering**: doc_counters holds the company-wide sequence (branch_id NULL) and per-branch sequences; allocation is a single atomic upsert at successful save, so failed saves consume nothing and branch serials stay gapless (§8A).
- Counters: cash counters, counter sessions with counted closing + difference note, employee↔counter many-to-many (decision 5).
- Parties: ONE unified master with role flags and ONE gold + ONE cash balance (decision 18); products + per-branch stock.
- Opening documents: Opening Balance (OB) and Opening Stock (OS) documents with dual numbers, draft/posted status, and dated Opening Adjustments after a branch is opened (§9.11) — these are also the migration vehicle under the Gate 0 strategy.
- Row-Level Security enabled on tenant tables with a tenant_isolation policy keyed to `app.company_id`, set by the API per connection from the session (§15 rule 2). Platform tables (companies, plans, registry) sit outside RLS and are reachable only through the SaaS-admin surface, itself audit-logged.

## Next batches
2. API (NestJS): auth + TOTP, session/device registration and labelling, tenant context middleware (sets app.company_id), module-registry and rights enforcement.
3. Web (Next.js): login, app shell with company/branch header, device labelling prompt on first login.
4. API: numbering service, counters open/close, Party master CRUD with audit diffs, opening documents posting into party_balances / branch_stock.
5. Migration loader: masters + openings from the desktop staging database (MonsterASP copy), with the §9.11 reconciliation report.
