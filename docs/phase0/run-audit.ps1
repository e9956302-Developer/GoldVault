# GoldVault Phase 0 - one-click restore + audit (see LOCAL_RUNBOOK.md)
# Finds a local SQL Server, restores database.bak as JewellersAudit (NEW database -
# a live "Jewellers" database is never touched), runs the audit queries and zips the results.
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$bak  = Join-Path $here 'database.bak'
if (-not (Test-Path $bak)) { Write-Host "STOP: database.bak not found next to this script. Put it in: $here"; exit 1 }

# --- find sqlcmd ---
$sqlcmd = (Get-Command sqlcmd -ErrorAction SilentlyContinue).Source
if (-not $sqlcmd) {
  $candidates = Get-ChildItem 'C:\Program Files\Microsoft SQL Server' -Recurse -Filter sqlcmd.exe -ErrorAction SilentlyContinue |
    Sort-Object FullName -Descending | Select-Object -First 1
  if ($candidates) { $sqlcmd = $candidates.FullName }
}
if (-not $sqlcmd) { Write-Host "STOP: sqlcmd not found. Install SSMS (free) or SQL Server 2022 Developer, then re-run."; exit 1 }
Write-Host "sqlcmd: $sqlcmd"

# --- find a reachable instance (Windows authentication) ---
$server = $null
foreach ($s in @('.', 'localhost', '.\SQLEXPRESS', 'localhost\SQLEXPRESS', '.\MSSQL2022', 'localhost\MSSQL2022')) {
  & $sqlcmd -S $s -E -Q "SELECT 1" -b -o NUL 2>$null | Out-Null
  if ($LASTEXITCODE -eq 0) { $server = $s; break }
}
if (-not $server) { Write-Host "STOP: no local SQL Server instance answered. Start the SQL Server service and re-run."; exit 1 }
Write-Host "server: $server"

$results = Join-Path $here 'results'
New-Item -ItemType Directory -Force $results | Out-Null
& $sqlcmd -S $server -E -Q "SELECT @@VERSION AS ServerVersion" -o (Join-Path $results '00_server_version.txt')

# --- restore + audit ---
$out = Join-Path $results 'audit_output.txt'
& $sqlcmd -S $server -E -v BakPath="$bak" -i (Join-Path $here 'restore_and_audit.sql') -o $out
if ($LASTEXITCODE -ne 0) {
  Write-Host ""
  Write-Host "The restore/audit run reported an error. Open results\audit_output.txt and look at the last lines."
  Write-Host "If it says the backup was created by a NEWER version of SQL Server (error 3169 or 3241),"
  Write-Host "your SQL Server 2014 cannot open it: install the free SQL Server 2022 Developer as a new"
  Write-Host "instance (see LOCAL_RUNBOOK.md) and re-run this script. Send the audit_output.txt to Muse either way."
} else {
  Write-Host "Restore + audit queries finished."
}

# --- zip the results ---
$zip = Join-Path $here 'phase0-results.zip'
if (Test-Path $zip) { Remove-Item $zip }
Compress-Archive -Path (Join-Path $results '*') -DestinationPath $zip
Write-Host ""
Write-Host "DONE. Send this file back to Muse in the chat: $zip"
