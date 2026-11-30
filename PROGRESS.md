# GoldVault — Progress Log

## Done
- Deep analysis of the desktop product (Irshad Jewellers POS / J_POS): full source + database, 790 event handlers, 107 DAL methods, 42 triggers, 133 SQL modules mapped.
- Product specification v2.1 (25 pp): core modules, HR, workshop, counters, 9 first-build modules, returns inversion rule, dual numbering, soft delete + full audit log, opening entries, unified Party master, SaaS admin + subscription plans (1/2/6/12 months, branch limits) + payments module, marketplace roadmap (section 14).
- Stack locked by owner (1 Dec 2026): PostgreSQL + NestJS + Next.js (spec section 15), with binding rules: central posting service, calculation-parity tests, Row-Level Security, WAL/PITR backup regime, migration by conversion tool.
- Repository created by owner; foundation files prepared (README, spec, dev stack, Phase 0 audit pack).

## In progress
- Phase 0: data audit pack prepared (docs/phase0). Restore + audit execution waits for a SQL Server host (Docker Desktop on the owner's machine or the launch VPS) — the orchestrator's sandbox has no Docker and insufficient RAM headroom for SQL Server.

## Next
1. Owner connects GitHub (Muse GitHub App on this repo) -> foundation push lands.
2. Phase 0 execution: restore Jewellers backup, run audit queries, publish DATA_AUDIT results, close the 6 open items.
3. Gate 0 review with owner -> Phase 1 foundation build (tenancy, auth/roles, audit log, numbering, counters, Party master, openings).

## Decisions (owner, Nov 30 - Dec 1 2026)
Tola = 11.664 g; labour per gram; Jewellery Order calculations stay distinct; every transaction has a paired Return that inverts it (return SQL names mirror originals); settlement fields in headers; dual numbering (company-unique + gapless branch serial); karigar excess loss charged only by authorised decision; partial workshop returns allowed; attendance manual + biometric import; advances deducted manually at payroll; employees may work multiple counters; soft delete + complete audit log; opening stock/balances mandatory; customer/vendor = one unified Party; product picture sharing between companies only under SaaS admin grant; ultimate goal = marketplace.
