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

## Batch 2.4 — Jewellery Order + Jewellery Receive (+ Returns)
Formula sources: JewelleryOrder.cs (txtItemWt_TextChanged + save path), JewelleryReceived.cs (txtCastWt_TextChanged), DAL getSingleProduct (SELECT * column order), and the four add* triggers.

Parity findings:
- JO chain (decision 8 — distinct by design): Polish = Round(ItemWt/12 * Waste, 2); TotalWt = Round(ItemWt + Polish, 2); Labour = Round(ItemWt/12 * ImpurityValue, 0); GoldPrice = Round(TotalWt * GoldRate, 0). The desktop picker feeds the polish rate from the product's Waste column and the labour rate from the column NAMED Impurity (getSingleProduct returns SELECT * in table order: Waste=2, Impurity=3) — the web keeps the same defaults, both editable per line. The divisor is 12, not the 11.664 tola.
- JO head: Discount = Round(pct/100 * TotalBill, 0); Payable = Round(TotalBill + Other - Discount, 0); Remaining = Payable - Received; posting = amount balance += Remaining once; stock out per line. No gold effect, no Order->Receive document link (by desktop design).
- JR chain is NOT the GCJ chain: NetWt = CastWt*(96-Mul)/Div + CastWt/11.664 * Labour / GoldRate — the line's labour amount is converted into GOLD at the gold rate and added to the net weight. No roundedDecimalUp on this screen (the call is commented out in the desktop source); the web stores NetWt at 4dp.
- JR posting: dGold = -SUM(Net) + Paid_Gold; dAmount = -Paid_Labour only (Paid_Amount and the line Labour never post directly); stock IN per line. saleReturn kept as an attribute with no posting effect (Phase 0 forensics).
- Jewellery Receive Return is new in the web build (decision 11), following the section 5A recorded-delta inversion pattern.

## Owner ruling (1 Dec 2026) — GCJ rounding changed (spec v2.4, decision 23)
The desktop's roundedDecimalUp +0.01 bump (3rd decimal digit > 1) is NOT carried into the web build, on the owner's direct instruction. gcjNetRound now truncates the Gold Cast Jewellery net weight to 2 decimal places with no addition (7.4433 -> 7.44, where the desktop produced 7.45). Tests updated; this is a deliberate deviation from parity for this one value, recorded in the specification decisions log as item 23.

## Batch 2.5 — Expenses, Gold Expense, Gold Conversion, Stock Conversion (+ Returns)
Sources: tbl_Expense / tbl_expenseDetails + insertUpdateExpenseDetail, GoldExpense.cs + DAL saveGoldExpnses (proc insertUpdateGoldExpense), GoldConversion.cs + updateConversian, tbl_Product_Conv_Head/_Detail + their add triggers.

Parity findings:
- Expenses move the COUNTER only (cash and/or gold out — the desktop expense detail carries both an Amount and a gold column); no party balance effect. Expense Return (EXPR) refunds into the counter.
- Gold Expense: the desktop form saves (date, gold qty, description) through a procedure and table that DO NOT EXIST in the owner's database backup (Phase 0 verified) — the desktop screen is dead code against the live database. The web module is built from the form's design per spec section 5's own caveat, adding an optional expense type and a rate-based amount equivalent for reporting; posting = counter gold out. Flagged to the owner for confirmation against a live database before sign-off, exactly as the spec requires.
- Gold Conversion keeps the desktop record shape (old/new balances stored on the document) and directions ('G' gold->amount, 'A' inverse); amount = gold x rate or gold = amount / rate, computed exactly and posted at 3dp gold / 2dp amount. Book-only: no counter movement.
- Stock Conversion: head product gains QtyUp/Wt, each detail (source) product loses Qty/ProWt — both sides typed manually on the desktop, no formula. Return (SCR) inverts both sides.
- With this batch the Phase 2 core engine is complete: all section 4/5 transaction families post through the one PostingService with recorded-delta Returns.

## Owner request (2 Dec 2026) — Stock Conversion generalized (spec decision 24)
At the owner's direction, Stock Conversion now covers every direction: one product into one or more products, one or more products into one, and many into many. The document carries OUT lines (stock leaving) and IN lines (stock entering), each with quantity and weight; movements aggregate per product (a product on both sides nets). The original desktop shape (single target on the head + source lines) is still accepted and stored compatibly. The Return copies both line sets and negates the aggregated movements, so inversion stays exact.

## Phase 3 batch 3.1 — Old Gold Purchase + Return (spec section 9.1)
New-module build (no desktop counterpart). Line: Net = Gross - deduction (by weight or percent); Pure = Round(Net * Purity/96, 4); Amount = Round(Pure * Rate, 2). Posting: dAmount = Paid - Total (an unpaid remainder is a balance the company owes the seller, negative under the party-owes-shop convention); stock enters under the single product flagged is_scrap at gross weight, one piece per line; counter pays out the paid amount. Walk-in sellers become parties in the same transaction (customer+vendor flags); CNIC is enforced at or above the company's cnic_threshold (companies column, default 100000). NOTE: two interim totals in the service use JS number addition for the threshold check and the return's gross sum — the authoritative posting totals always come from the exact-decimal formula (opDeltas); flagged for cleanup to full decimal helpers.

## Addendum (4 Dec 2026) — Gold Cast labour removal (decision 26, REQ-135)
Gold Cast no longer charges labour: computeGoldCastLine drops the labour computation and goldCastDeltas always returns dAmount 0.00 — a deliberate, owner-directed deviation from the desktop addCustomerBal parity chain above (the desktop moved the amount balance by labour minus labour received). Migration 0033 archived gold_cast_lines.labour_per_gram / labour_total / description and gold_cast_documents.receive_labour into gold_cast_removed_fields_archive before dropping them, and added gold_cast_documents.converted_gold: Amount received now converts to gold at the header rate (Round(amount / rate, 3), half-even, server-recomputed), receive_gold stays the total credited gold, and the posting counter movement is physical gold (receive_gold − converted_gold) plus the full cash amount. Returns invert the original's STORED posted deltas, so pre-change documents still reverse their labour-era amount deltas exactly; a return's counter reversal likewise adds back the archived receive_labour for pre-change documents. products.per_gram_lab is untouched (Gold Cast Jewellery still uses it).
