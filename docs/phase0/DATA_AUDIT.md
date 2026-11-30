# Phase 0 — Data Audit Plan (desktop "Jewellers" database)

Purpose: prove the desktop data is sound and close the 6 open items from the deep analysis, BEFORE any product code depends on it. Everything runs against a RESTORED COPY — never the customer's live database.

## Step 1 — Restore
Restore the backup (`Jewellers`, 21 MB, supplied 30 Nov 2026) as database `JewellersAudit`. ROUTE (owner, 1 Dec 2026): the owner's own laptop SQL Server — follow `LOCAL_RUNBOOK.md` (one-click `run-audit.ps1` + `restore_and_audit.sql`); the owner returns `phase0-results.zip` and the analysis is done from that output. Record: SQL Server version the backup came from (restore header), database file list, restore success/failure verbatim.

## Step 2 — Inventory (audit_queries.sql, part A)
Exact table list with row counts and sizes; column definitions for all 31 tables (closes open item 5: exact table definitions). Compare against the analysis inventory (162 dbo objects: 50 procedures, 42 triggers, 41 views recovered by text extraction).

## Step 3 — Close the open items (part B)
1. Read the REAL definitions of the INSERT triggers on tbl_GoldCashPayment / tbl_GoldCashReceive from sys.sql_modules (do they ignore the second gold/amount pair, as the text extraction suggested?).
2. Confirm whether ANY triggers exist on the Gold Cast Return tables (extraction found none).
3. Read updateConversian in full (BEGIN..END, sign of the 'G' direction).
4. Re-extract the garbled/oversized modules cleanly: CustomerLedgerWithOpeningClosing, View_JewelleryReceiveHead, DeleteStockConversionHead, RPT_LedgerView_CustomerRPT, openingClosingBalGoldCustomer (PT/RT branches), ProductLedgerSalePurchase (referenced by DAL, not recovered).
5. Table definitions (from Step 2).
6. Does tbl_GoldExpense / insertUpdateGoldExpense exist in the live database? (In code, absent from the backup extraction.)

## Step 4 — Data soundness (part C)
- Balance proof: recompute every customer's gold/cash balance from the transaction tables using the trigger mathematics in the deep analysis (TRIGGER_MAP.md) and compare with tbl_Customer_Balance. Report: customers checked, exact matches, mismatches with amounts.
- Stock proof: recompute tbl_Pro_Stock from stock-moving transactions; report mismatches.
- Orphans: detail rows whose head is missing; transactions referencing missing customers/products; negative stock rows; documents with zero/negative totals; duplicate order numbers per type.
- Users/roles inventory (for the migration mapping to the new rights system); password note: stored in plain text — during migration they are hashed as-is so logins carry over.

## Step 5 — Verdict
Publish results in this folder as DATA_AUDIT_RESULTS.md: per-item CLOSED/STILL OPEN with evidence, balance/stock match percentages, and the migration recommendation per table (full history vs opening-balance method, spec section 9.11/11). Gate 0: owner reviews before Phase 1 starts.
