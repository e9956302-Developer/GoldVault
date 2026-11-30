# Phase 0 on your own laptop — runbook (local SQL Server route)

Chosen 1 Dec 2026: the restore + audit runs on YOUR laptop's SQL Server. Muse cannot run programs on your PC, so this pack is one-click: you run one script, it produces one ZIP, you send the ZIP back in chat, and Muse does all the analysis and publishes the results to this repo.

## What you need
1. Your SQL Server running (you have SQL Server 2014 installed; that is fine IF the backup was made on 2014 or older — the script checks and tells you plainly if it needs the free SQL Server 2022 Developer install instead).
2. The backup file `database.bak` (the 21 MB Jewellers backup you sent Muse on 30 Nov). If you cannot find your copy, ask Muse in chat — Muse still holds a copy and will send it back.
3. This `phase0` folder downloaded from the repo (Code -> Download ZIP on GitHub, or just this folder's 4 files in one folder).

## Run it (about 5 minutes)
1. Put `database.bak` in the SAME folder as `run-audit.ps1`.
2. Open PowerShell in that folder (Shift + right-click in the folder -> "Open PowerShell window here").
3. Paste this one line and press Enter:
   `powershell -ExecutionPolicy Bypass -File .\run-audit.ps1`
4. The script finds your SQL Server, restores the backup as a NEW database named `JewellersAudit` (your live `Jewellers` database is never touched), runs every audit query, and collects the answers.
5. When it finishes it creates `phase0-results.zip` in the same folder and prints "DONE".
6. Send `phase0-results.zip` back to Muse in the chat. That is all — Muse analyses it, closes the 6 open items, and pushes `DATA_AUDIT_RESULTS.md` to this repo.

## If the script stops with "backup is newer than your SQL Server"
Your 2014 cannot open a backup made by a newer SQL Server (backups never restore backwards). Fix, free and side-by-side with 2014 (your desktop app keeps using 2014 untouched):
1. Download "SQL Server 2022 Developer" from Microsoft (free) and install it as a NEW named instance, e.g. `MSSQL2022`, with "Mixed Mode" authentication OFF is fine (Windows auth is what the script uses) — default options otherwise.
2. Re-run the same one line. The script tries your instances in order and will find the 2022 one.

## Safety notes
- The script only READS your existing setup: it lists instances, restores to a new database `JewellersAudit`, and runs SELECT queries. It never modifies or deletes your live `Jewellers` database.
- To remove the audit copy afterwards: delete the `JewellersAudit` database in SSMS whenever you like.
- Nothing in the results ZIP is secret beyond your own business data (customer balances and stock totals) — send it only to Muse in this chat.
