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

## Batch 2.2 — Gold Cast + Return
Formula sources: GoldCast.cs (txtCastWt_TextChanged — the chain that fills the saved fields) and the addCustomerBal / addGoldCastProductsQty triggers. Product picker mapping (ProducrForm values): WastePerTen = product.Waste, the purity multiplier = product.Impurity (the desktop column is NAMED impurity but is used as purity out of 96 — the web stores it as purity_factor per line, sourced from products.impurity), labour per gram = product.per_gram_lab.

Parity findings worth knowing:
- Desktop GoldCast's Recieve_Amount NEVER moved the balance (the trigger's amount update uses labour + Gold_Price − Recieve_Labour only; the Recieve_Amount variable is commented out in the trigger). The web keeps this exactly: receive_amount is a recorded/printed settlement field and a physical counter movement, but not a balance posting. Changing this is a behaviour change, not a port.
- Counter movements (fixed in this batch, incl. retro-fix to Gold/Cash): movements record the PHYSICAL settlement in drawer direction (legs only). The Gold/Cash conversion is book-only and creates no movement.
- Rounding is half-even everywhere (.NET decimal.Round), implemented in dec.ts; earlier half-up helper was corrected in this batch.

## Batch 2.3 — Gold Cast Jewellery + Return
Formula sources: GoldcastJewellery.cs (txtCastWt_TextChanged), BLL.roundedDecimalUp, and the addGoldCastJewelleryCustomerBal / addGoldCastJewelleryProductsQty triggers.

Parity findings:
- NetWt uses the desktop's CUSTOM rounding (roundedDecimalUp): truncate to 2dp, then +0.01 if the 3rd decimal digit of the unrounded value is greater than 1. This is not standard rounding (7.4433 -> 7.45, not 7.44) and is ported faithfully as gcjNetRound with dedicated tests — flagged to the owner; replacing it with clean rounding would be a deliberate behaviour change.
- Labour: the desktop charged labour PER TOLA (CastWt / 11.664 * labour_Jeweller). Decision 7 supersedes: the web charges PER GRAM from product per_gram_lab, editable per line. Consequence to watch at go-live: products whose per_gram_lab was never maintained (because the desktop GCJ screen used the per-tola rate) will default to 0 until set.
- Stock moves BOTH quantity (no_of_Pieces) and weight (Cast_Weight) per line, unlike Gold Cast (weight only).
- Recieve_Amount again never posts to the balance (same trigger pattern as Gold Cast).
