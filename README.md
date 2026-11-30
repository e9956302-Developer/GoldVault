# GoldVault — Jewellers POS SaaS

A multi-tenant SaaS for jewellery businesses (the web successor of Irshad Jewellers POS), on the road to a jewellery marketplace.

**Stack (locked, spec section 15):** PostgreSQL · NestJS (TypeScript) API · Next.js (React + TypeScript) · Redis/BullMQ · S3-compatible storage · Docker everywhere.

**The contract:** `docs/specification.md` (v2.1) — modules, calculation rules, returns, numbering, audit, HR, workshop, counters, SaaS admin, subscriptions & payments, marketplace roadmap. The desktop deep analysis behind it lives with the orchestrator and is published into `docs/` as phases need it.

**Status:** see `PROGRESS.md`. Current phase: Phase 0 — verification (restore the desktop backup, data audit, close the open analysis items).

**Develop locally:** see `dev/README.md` (Docker: PostgreSQL + Redis + API + web, hot reload).
