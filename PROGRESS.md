# GoldVault — Progress Log

## Done
- Deep analysis of the desktop product (Irshad Jewellers POS / J_POS): full source + database, 790 event handlers, 107 DAL methods, 42 triggers, 133 SQL modules mapped.
- Product specification v2.2 (25 pp; v2.2 adds the owner's ruling that gold conversion exists only in the Gold/Cash Receive and Gold/Cash Payment documents — section 3 rule 7, decision 21): core modules, HR, workshop, counters, 9 first-build modules, returns inversion rule, dual numbering, soft delete + full audit log, opening entries, unified Party master, SaaS admin + subscription plans (1/2/6/12 months, branch limits) + payments module, marketplace roadmap (section 14).
- Stack locked by owner (1 Dec 2026): PostgreSQL + NestJS + Next.js (spec section 15), with binding rules: central posting service, calculation-parity tests, Row-Level Security, WAL/PITR backup regime, migration by conversion tool.
- Repository created by owner; foundation files prepared (README, spec, dev stack, Phase 0 audit pack).

## In progress
- Phase 0 COMPLETE (1 Dec 2026): the backup was restored on MonsterASP.NET (free SQL Server 2025) and the full audit ran there — see docs/phase0/DATA_AUDIT_RESULTS.md. Verdict: data is sound; all 6 open items closed; 532/547 customer balances reproduce exactly under the real trigger formulas; stock quantities reconcile 81/81. Recommendation: full-history migration, stored balances/stock as-is. Gate 0: waiting for the owner's approval to start Phase 1. Addendum (docs/phase0/AUDIT_ADDENDUM.md): on the owner's instruction, Gold Cast Return triggers were created and test-proven on the audit copy (desktop-fixes/GoldCastReturn_Triggers.sql — owner runs it once on the live desktop database to activate them there); the audit also found a two-sign defect in the desktop's GoldCast UPDATE trigger, with an optional fix script delivered (desktop-fixes/GoldCast_UpdateTrigger_SignFix.sql).

## Next
1. Owner connects GitHub (Muse GitHub App on this repo) -> foundation push lands.
2. Phase 0 execution: restore Jewellers backup, run audit queries, publish DATA_AUDIT results, close the 6 open items.
3. Gate 0 review with owner -> Phase 1 foundation build (tenancy, auth/roles, audit log, numbering, counters, Party master, openings).

## Decisions (owner, Nov 30 - Dec 1 2026)
Tola = 11.664 g; labour per gram; Jewellery Order calculations stay distinct; every transaction has a paired Return that inverts it (return SQL names mirror originals); settlement fields in headers; dual numbering (company-unique + gapless branch serial); karigar excess loss charged only by authorised decision; partial workshop returns allowed; attendance manual + biometric import; advances deducted manually at payroll; employees may work multiple counters; soft delete + complete audit log; opening stock/balances mandatory; customer/vendor = one unified Party; product picture sharing between companies only under SaaS admin grant; ultimate goal = marketplace.
