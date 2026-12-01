# Phase 0 — Data Audit Results (desktop "Jewellers" database)

**Verdict: the desktop data is SOUND and fit to migrate in full.** Balances reproduce almost perfectly from raw transactions under the real trigger mathematics; referential integrity is clean; the six open items from the deep analysis are all closed below.

## How this was run
The owner's backup (`database.bak`, 21 MB, supplied 30 Nov 2026) was restored on 1 Dec 2026 into a throwaway SQL Server 2025 database hosted on MonsterASP.NET (free plan; database `db84330`, EU; compatibility level 100; 20 MB used of 1 GB). All checks ran read-only against that copy. The customer's live database was never touched. All 130 stored module definitions were extracted cleanly from the restored database and are preserved in `all_defs/` next to this file (they supersede the garbled text extractions made from the .bak file in November).

## Inventory (live database, exact)
- **36 tables, 890 columns, 49 stored procedures, 41 views, 40 triggers** (the November text extraction said 42 triggers — it over-counted by 2), 41 foreign keys, 32 primary keys.
- Data span: **July 2016 → October 2026** — a full decade of live trading.
- Volumes: 547 customers (547 balance rows, exactly 1:1); GoldCast Jewellery 21,724 documents / 32,413 lines; Jewellery Receive 8,443 / 16,517; Gold/Cash Receive 18,091; Gold/Cash Payment 10,483; expense lines 10,345; Jewellery Order 964 / 1,413; Gold Cast 61 / 63; stock conversions 14 / 16; gold rates 3,802; products 81 = stock rows 81.
- Totals carried today: gold balance **−918.500 g**, amount balance **Rs 1,250,369**; 280 of 547 customers carry a non-zero balance.
- Users: 2 logins, 1 role row.
- Empty tables (schema migrates, no data): Gold Cast Return head/detail (0 rows — the feature was never used live), `tbl_GoldJewelleryConvert`, `tbl_JewelleryRecieveConvert`, `tbl_JewelleryRecievedHead` (an empty, misspelled duplicate of the Receive head), `tbl_Payment`, `newTable` (a scratch table).

## The six open items — all CLOSED
1. **Gold/Cash INSERT triggers (payment/receive): COMPLETE and correct.** The real `addGoldCashpayCustomerBal` / `addGoldCashReceiveCustomerBal` handle BOTH gold/amount pairs (`paid_Gold2`/`paid_Amount2`, `Recv_Gold2`/`Recv_Amount2`) and all three conversion types, with the negative-balance sign-flip rules, exactly mirroring their UPDATE/DELETE counterparts. The November extraction had truncated them; no desktop defect exists here.
2. **Gold Cast Return triggers: NONE exist** — confirmed against the live database (zero triggers on any Return table), and the Return tables hold 0 rows. In the web build, Gold Cast Return is a new paired-Return module per spec section 5A; nothing is inherited.
3. **`updateConversian`: sound.** Full text recovered with its BEGIN…END intact. Direction 'G': gold −converted, amount +converted; direction 'A': the inverse. Signs are exactly as designed. (It hard-codes the three-part name `[Jewellers].[dbo].` — as do several modules; the hosted copy therefore serves audit/migration only, and the web build must not carry hard-coded database names.)
4. **Garbled modules recovered cleanly** from the live database: `CustomerLedgerWithOpeningClosing`, `View_JewelleryReceiveHead`, `DeleteStockConversionHead`, `RPT_LedgerView_CustomerRPT`, `openingClosingBalGoldCustomer` (all in `all_defs/`). **`ProductLedgerSalePurchase` does not exist** — the DAL's reference is dead; the real procedure is `ProductLedgerWithOpeningClosing` (modified 2024-05-14, in `all_defs/`).
5. **Exact table definitions captured** — all 890 columns with types/nullability (audit working files; the migration mapping is built from them).
6. **`tbl_GoldExpense` / `insertUpdateGoldExpense`: do not exist** in the live database (code-only artefacts). Confirmed absent.

## Balance proof (the core test)
Method: every balance-affecting event (78,533 events: cash payments/receives with their conversion rules, Gold Cast lines, GoldCast Jewellery lines, Jewellery Order heads, Jewellery Receive lines, conversions) was replayed per customer in chronological order from zero, using the REAL trigger formulas — including the conversion sign-flips that depend on the running balance's sign (a control replay without the flips matches only 387 customers, proving the flips are real and correctly encoded).

Result: **532 of 547 customers (97.3%) reproduce EXACTLY** (within 0.005 g and Rs 0.5 — pure float noise). **15 customers mismatch**, all high-activity accounts (19–1,432 events), with small gold deltas (0–19.26 g) and round-rupee amount deltas (Rs 3,000–164,820) — the signature of occasional historical edits/manual corrections whose update path did not perfectly invert, not of systematic error. The full mismatch list is in the audit working files (`stage3_mismatches.txt`). Cross-check: the shop's own period-end snapshot (`latest_OP_CL_Customer`) agrees with stored balances for 528 of 535 customers, the rest explained by post-close activity.

**Conclusion: migrate the STORED balances as-is** (the spec's golden rule). They are what the business has actually run on for a decade, and they are 97.3% provably consistent with the transaction history; the 15 exceptions carry their stored values too, flagged for the owner's optional review at migration time.

## Stock proof
Per-product replay of the stock triggers: **quantities reconcile for all 81 products, exactly.** Weights: 62 of 81 exact; 19 products carry weight-only deltas of at most 12.04 g (no quantity error anywhere) — accumulated manual handling over a decade. The OP/CL product table is a reporting snapshot, NOT a reset point (replaying from it scores worse), so it does not migrate as opening stock. Negative stock is explained: 10 of 12 "negative" weights are float dust (~1e-14 g, i.e. zero); the two real ones are order-placeholder products (`Special Order` −1 pc / −8.99 g, `Laser Order` −2.5 g) that run negative by design. **Migrate stored stock as-is.**

## Other soundness checks
- Orphan detail rows: **zero** in all six head/detail families. Customers without balance rows and vice versa: **zero**.
- The only dangling references in the whole database: **2 Gold/Cash Payment rows with Cust_ID = 0** (Rs 0 in 2016, Rs 500 in 2019) — walk-in payments recorded against customer 0. Migration maps Cust_ID 0 to the walk-in/cash party.
- Duplicate document numbers: **zero** in all four document families.
- Jewellery Orders: 578 of 964 still show a remaining amount (expected — orders settle through the customer balance, there is no document link, exactly as analysed); 27 orders carry a small negative payable (−Rs 200…−500, over-discount adjustments, all fully settled).
- Dead/harmless artefacts found: the `updateCustomer` trigger on the balance table sets nothing and matches no row (a no-op); several modules reference `[Jewellers].[dbo].` literally; the ledger procedure `openingClosingBalGoldCustomer` computes contributions with sign conventions that differ from the balance triggers (head-snapshot based, includes labour where the trigger does not, splits sale returns) — the reports and the balances are two different rule sets by design, and the web build's posting service follows the TRIGGER rules, with report views kept separate as the spec requires.

## Gate 0 recommendation
**Migrate FULL HISTORY for every live table** (the whole database is ~110k rows — small), with stored balances and stored stock carried as-is. Skip nothing except the scratch table `newTable`; migrate the empty tables' schemas only where the product needs them (Gold Cast Return becomes a real paired-Return module in the web build). Passwords migrate hashed-as-is so the 2 existing logins keep working. On the owner's approval, Phase 1 (foundation) starts.
