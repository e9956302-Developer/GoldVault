# Migration tooling (Gate 0: opening balances, spec section 15 rule 7)

## Cutover runbook
1. Restore the final desktop backup to the staging SQL Server (MonsterASP copy or local).
2. Extract + transform: `GV_LEGACY_SQL_USER=... GV_LEGACY_SQL_PASSWORD=... python3 extract_transform.py`
   → review `out/reconciliation.md` against the Phase 0 reference points.
3. On the target PostgreSQL: apply migrations 0001–0004 + the platform seed; create the
   company + first branch + Owner via the SaaS admin API (batch 2 endpoints).
4. Load: `DATABASE_URL=... GV_COMPANY_ID=... GV_BRANCH_ID=... GV_AS_OF_DATE=YYYY-MM-DD python3 load.py`
   (idempotent — safe to re-run; masters upsert by legacy_ref, drafts are created once per run,
   so delete a draft in the app before re-running if you need a fresh one).
5. The Owner signs in and POSTS the Opening Balance and Opening Stock documents in the app.
   Posting allocates the dual numbers, applies balances/stock atomically, and (once both are
   posted) marks the branch opened. Verify: party balance totals and stock totals in the app
   against `out/reconciliation.md`.
6. Desktop history stays in the archived desktop database; unfulfilled Jewellery Orders are
   in `migration_open_orders` as reference documents for Phase 2 to promote.
