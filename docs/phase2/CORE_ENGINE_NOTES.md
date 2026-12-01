# Phase 2 — Core engine (build notes)

## Posting service (build rule 1)
`apps/api/src/posting/` — PostingService is the ONLY writer of party_balances, branch_stock and counter_movements. Modules compute their deltas (pure formula functions), then post through it inside the document's transaction. Openings (Phase 1) were refactored onto it in batch 2.1.

Exact arithmetic: `posting/dec.ts` — decimal-string math on BigInt units (gold scale 3, money scale 2, half-up rounding beyond scale). No floats anywhere in a calculation path.

## Returns (spec section 5A)
Every posted document stores the exact deltas it applied (posted_gold_delta / posted_amount_delta, and per-line equivalents in later modules). A Return document negates the RECORDED deltas — never a re-computation against today's balance — so a reversal is exact whatever has happened since. Posted documents are never edited; correction = return + repost.

## Batch 2.1 — Gold/Cash Receive & Payment
Formula source: the desktop triggers addGoldCashReceiveCustomerBal / addGoldCashpayCustomerBal (Phase 0 extraction, replay-validated against 78,533 events). Parity cases in `posting/gold-cash.formula.spec.ts`, hand-computed from the trigger text, including the conversion sign-flip: conv 2 (Gold -> Amount) negates the conversion amounts first when the pre-posting GOLD balance is negative; conv 3 (Amount -> Gold) negates them when the pre-posting AMOUNT balance is negative. The flip is evaluated on the balance locked FOR UPDATE at posting time.

Document types: GR (Receive), GP (Payment), returns GRR / GPR. Settlement fields are header-only (section 3 rule 6); the counter session, when given, receives a counter_movements row so the session's expected closing includes the settlement (section 8).

Desktop update/delete triggers are NOT ported: the web model never edits or hard-deletes a posted document (soft delete + return/repost only, sections 5A/11).
