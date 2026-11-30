/* GoldVault Phase 0 — restore the desktop backup as JewellersAudit and audit it.
   Run by run-audit.ps1 through sqlcmd with variables:
     :setvar BakPath "C:\...\database.bak"
   Safe: creates a NEW database; never touches a live "Jewellers" database. */
SET NOCOUNT ON;
PRINT '=== RESTORE FILE LIST ===';
CREATE TABLE #files (LogicalName nvarchar(128), PhysicalName nvarchar(260), [Type] char(1),
  FileGroupName nvarchar(128) NULL, Size numeric(20,0), MaxSize numeric(20,0), FileId bigint,
  CreateLSN numeric(25,0), DropLSN numeric(25,0) NULL, UniqueId uniqueidentifier,
  ReadOnlyLSN numeric(25,0) NULL, ReadWriteLSN numeric(25,0) NULL, BackupSizeInBytes bigint,
  SourceBlockSize int, FileGroupId int, LogGroupGuid uniqueidentifier NULL,
  DifferentialBaseLSN numeric(25,0) NULL, DifferentialBaseGuid uniqueidentifier,
  IsReadOnly bit, IsPresent bit, TDEThumbprint varbinary(32) NULL, SnapshotUrl nvarchar(360) NULL);
INSERT INTO #files EXEC('RESTORE FILELISTONLY FROM DISK = N''' + '$(BakPath)' + '''');
SELECT LogicalName, [Type], Size/1024 AS SizeKB FROM #files;

DECLARE @dataDir nvarchar(260) = CAST(SERVERPROPERTY('InstanceDefaultDataPath') AS nvarchar(260));
DECLARE @move nvarchar(max) = N'';
SELECT @move = @move + N', MOVE N''' + LogicalName + N''' TO N''' + @dataDir + N'JewellersAudit_'
  + LogicalName + CASE WHEN [Type] = 'L' THEN N'.ldf' WHEN FileId = 1 THEN N'.mdf' ELSE N'.ndf' END + N''''
FROM #files;
DECLARE @sql nvarchar(max) = N'RESTORE DATABASE [JewellersAudit] FROM DISK = N''' + '$(BakPath)'
  + N''' WITH REPLACE, RECOVERY' + @move + N';';
PRINT '=== RESTORING JewellersAudit ===';
EXEC (@sql);
PRINT '=== RESTORE DONE ===';
GO
USE [JewellersAudit];
PRINT '=== AUDIT QUERIES (audit_queries.sql) ===';
GO
-- GoldVault Phase 0 — data audit queries (T-SQL, run against the RESTORED audit copy)
-- Part A: inventory -------------------------------------------------------------
SELECT name, type_desc, create_date, modify_date FROM sys.objects WHERE schema_id = SCHEMA_ID('dbo') ORDER BY type_desc, name;
SELECT t.name AS table_name, SUM(p.rows) AS row_count
FROM sys.tables t JOIN sys.partitions p ON p.object_id = t.object_id AND p.index_id IN (0,1)
GROUP BY t.name ORDER BY t.name;
SELECT c.TABLE_NAME, c.COLUMN_NAME, c.DATA_TYPE, c.CHARACTER_MAXIMUM_LENGTH, c.NUMERIC_PRECISION, c.NUMERIC_SCALE, c.IS_NULLABLE
FROM INFORMATION_SCHEMA.COLUMNS c ORDER BY c.TABLE_NAME, c.ORDINAL_POSITION;

-- Part B: real module definitions (open items 1-4, 6) ---------------------------
SELECT name FROM sys.triggers WHERE parent_id = OBJECT_ID('dbo.tbl_GoldCastHeadReturn');
SELECT name FROM sys.triggers WHERE parent_id = OBJECT_ID('dbo.tbl_GoldCastDetailReturn');
SELECT OBJECT_DEFINITION(OBJECT_ID('dbo.updateConversian')) AS updateConversian_def;
SELECT name FROM sys.tables WHERE name LIKE '%GoldExpense%';
SELECT name FROM sys.procedures WHERE name LIKE '%GoldExpense%';
SELECT OBJECT_DEFINITION(OBJECT_ID('dbo.ProductLedgerSalePurchase')) AS product_ledger_def;

-- Part C: soundness spot checks (full recomputation is scripted per TRIGGER_MAP) -
SELECT COUNT(*) AS customers_with_balance FROM dbo.tbl_Customer_Balance;
SELECT SUM(Gold_Balance) AS total_gold_balance, SUM(Cash_Balance) AS total_cash_balance FROM dbo.tbl_Customer_Balance;
SELECT COUNT(*) AS negative_stock_rows FROM dbo.tbl_Pro_Stock WHERE Quantity < 0 OR Weight < 0;
-- Orphan details: adjust table names to the Step-2 inventory if they differ.
SELECT COUNT(*) AS orphan_goldcast_details FROM dbo.tbl_GoldCastDetail1 d
WHERE NOT EXISTS (SELECT 1 FROM dbo.tbl_GoldCastHead h WHERE h.PK_ID = d.FK_ID);
