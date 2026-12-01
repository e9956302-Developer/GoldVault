/* =====================================================================
   GoldCast Return — balance & stock triggers (ADDED 2026-12-01)
   The desktop database shipped with NO triggers on the Gold Cast Return
   tables, so a Gold Cast Return document changed neither the customer's
   balance nor the stock. These six triggers mirror the GoldCast detail
   triggers (addCustomerBal / updateCustomerBal / deleteCustomerBal and
   addGoldCastProductsQty / updateGoldCastProductsQty /
   DeleteGoldCastProductsQty) with every effect INVERTED, so a Return
   undoes exactly what the original Gold Cast did:

     GoldCast INSERT : Gold   -RecvGold +NetWt -GoldConvert
                       Amount +Labour +GoldPrice -RecvLabour ; Stock Wt -CastWt
     Return  INSERT  : Gold   +RecvGold -NetWt +GoldConvert
                       Amount -Labour -GoldPrice +RecvLabour ; Stock Wt +CastWt

   Return UPDATE applies the same convention to the (new - old) deltas;
   Return DELETE applies the original GoldCast INSERT effect.
   Safe to run more than once: each trigger is dropped and recreated.
   Works on SQL Server 2014+. Run against the Jewellers database.
   ===================================================================== */
IF EXISTS (SELECT 1 FROM sys.triggers WHERE name = 'addCustomerBalReturn') DROP TRIGGER [dbo].[addCustomerBalReturn];
GO
CREATE TRIGGER [dbo].[addCustomerBalReturn]
   ON  [dbo].[tbl_GoldCastDetailReturn]
   AFTER INSERT
AS
BEGIN
	SET NOCOUNT ON;
	declare @custid int = (SELECT tbl_GoldCastHeadReturn.Customer_ID
		FROM tbl_GoldCastHeadReturn INNER JOIN tbl_GoldCastDetailReturn
		  ON tbl_GoldCastHeadReturn.Order_no = tbl_GoldCastDetailReturn.Order_No, inserted
		WHERE tbl_GoldCastDetailReturn.GC_PK = inserted.GC_PK)

	declare @oldGoldBal float = (SELECT Gold_Balance FROM [dbo].[tbl_Customer_Balance] WHERE Cust_ID = @custid)
	declare @oldAmountBal float = (SELECT Amount_Balance FROM [dbo].[tbl_Customer_Balance] WHERE Cust_ID = @custid)

	declare @newGoldBal float = (SELECT [Recieve_Gold] FROM inserted)
	declare @netWeight float = (SELECT Net_weight FROM inserted)
	declare @labour float = (SELECT labour FROM inserted)
	declare @Recieve_Labour float = (SELECT Recieve_Labour FROM inserted)
	declare @Gold_Convert float = (SELECT Gold_Convert FROM inserted)
	declare @Amount_Convert float = (SELECT Gold_Price FROM inserted)

	UPDATE [dbo].[tbl_Customer_Balance]
	   SET [Gold_Balance] = (@oldGoldBal + @newGoldBal - @netWeight + @Gold_Convert),
		   [Amount_Balance] = (@oldAmountBal - @labour - @Amount_Convert + @Recieve_Labour)
	 WHERE [dbo].[tbl_Customer_Balance].Cust_ID = @custid

	UPDATE tbl_Customer SET Transdate = getdate() WHERE Cust_ID = @custid
END
GO
IF EXISTS (SELECT 1 FROM sys.triggers WHERE name = 'updateCustomerBalReturn') DROP TRIGGER [dbo].[updateCustomerBalReturn];
GO
CREATE TRIGGER [dbo].[updateCustomerBalReturn]
   ON  [dbo].[tbl_GoldCastDetailReturn]
   AFTER UPDATE
AS
BEGIN
	SET NOCOUNT ON;
	declare @custid int = (SELECT tbl_GoldCastHeadReturn.Customer_ID
		FROM tbl_GoldCastHeadReturn INNER JOIN tbl_GoldCastDetailReturn
		  ON tbl_GoldCastHeadReturn.Order_no = tbl_GoldCastDetailReturn.Order_No, inserted
		WHERE tbl_GoldCastDetailReturn.GC_PK = inserted.GC_PK)

	declare @oldGoldBalCust float = (SELECT Gold_Balance FROM [dbo].[tbl_Customer_Balance] WHERE Cust_ID = @custid)
	declare @oldAmountBalCust float = (SELECT Amount_Balance FROM [dbo].[tbl_Customer_Balance] WHERE Cust_ID = @custid)

	declare @netGoldBal float = (SELECT [Recieve_Gold] FROM inserted) - (SELECT [Recieve_Gold] FROM deleted)
	declare @netnetWeight float = (SELECT Net_weight FROM inserted) - (SELECT Net_weight FROM deleted)
	declare @netlabour float = (SELECT labour FROM inserted) - (SELECT labour FROM deleted)
	declare @netRecieve_Labour float = (SELECT Recieve_Labour FROM inserted) - (SELECT Recieve_Labour FROM deleted)
	declare @netGold_Convert float = (SELECT Gold_Convert FROM inserted) - (SELECT Gold_Convert FROM deleted)
	declare @netGold_Price float = (SELECT Gold_Price FROM inserted) - (SELECT Gold_Price FROM deleted)

	UPDATE [dbo].[tbl_Customer_Balance]
	   SET [Gold_Balance] = (@oldGoldBalCust + @netGoldBal - @netnetWeight + @netGold_Convert),
		   [Amount_Balance] = (@oldAmountBalCust - @netlabour - @netGold_Price + @netRecieve_Labour)
	 WHERE [dbo].[tbl_Customer_Balance].Cust_ID = @custid
END
GO
IF EXISTS (SELECT 1 FROM sys.triggers WHERE name = 'deleteCustomerBalReturn') DROP TRIGGER [dbo].[deleteCustomerBalReturn];
GO
CREATE TRIGGER [dbo].[deleteCustomerBalReturn]
   ON  [dbo].[tbl_GoldCastDetailReturn]
   AFTER DELETE
AS
BEGIN
	SET NOCOUNT ON;
	declare @custid int = (SELECT DISTINCT tbl_GoldCastHeadReturn.Customer_ID
		FROM deleted INNER JOIN tbl_GoldCastHeadReturn ON deleted.Order_No = tbl_GoldCastHeadReturn.Order_no)

	declare @oldGoldBal float = (SELECT Gold_Balance FROM [dbo].[tbl_Customer_Balance] WHERE Cust_ID = @custid)
	declare @oldAmountBal float = (SELECT Amount_Balance FROM [dbo].[tbl_Customer_Balance] WHERE Cust_ID = @custid)

	declare @newGoldBal float = (SELECT [Recieve_Gold] FROM deleted)
	declare @netWeight float = (SELECT Net_weight FROM deleted)
	declare @labour float = (SELECT labour FROM deleted)
	declare @Recieve_Labour float = (SELECT Recieve_Labour FROM deleted)
	declare @Gold_Convert float = (SELECT Gold_Convert FROM deleted)
	declare @Amount_Convert float = (SELECT Gold_Price FROM deleted)

	UPDATE [dbo].[tbl_Customer_Balance]
	   SET [Gold_Balance] = (@oldGoldBal - @newGoldBal + @netWeight - @Gold_Convert),
		   [Amount_Balance] = (@oldAmountBal + @labour + @Amount_Convert - @Recieve_Labour)
	 WHERE [dbo].[tbl_Customer_Balance].Cust_ID = @custid
END
GO
IF EXISTS (SELECT 1 FROM sys.triggers WHERE name = 'addGoldCastReturnProductsQty') DROP TRIGGER [dbo].[addGoldCastReturnProductsQty];
GO
CREATE TRIGGER [dbo].[addGoldCastReturnProductsQty]
   ON  [dbo].[tbl_GoldCastDetailReturn]
   AFTER INSERT
AS
BEGIN
	SET NOCOUNT ON;
	declare @proid int = (SELECT Pro_ID FROM inserted)
	declare @weight float = (SELECT Cast_Weight FROM inserted)
	declare @oldWeight float = (SELECT [Weight] FROM [dbo].[tbl_Pro_Stock] WHERE Pro_ID = @proid)

	UPDATE [dbo].[tbl_Pro_Stock]
	   SET [Weight] = (@oldWeight + @weight)
	 WHERE Pro_Id = @proid
END
GO
IF EXISTS (SELECT 1 FROM sys.triggers WHERE name = 'updateGoldCastReturnProductsQty') DROP TRIGGER [dbo].[updateGoldCastReturnProductsQty];
GO
CREATE TRIGGER [dbo].[updateGoldCastReturnProductsQty]
   ON  [dbo].[tbl_GoldCastDetailReturn]
   AFTER UPDATE
AS
BEGIN
	SET NOCOUNT ON;
	declare @proid int = (SELECT Pro_ID FROM inserted)
	declare @netWeight float = (SELECT Cast_Weight FROM inserted) - (SELECT Cast_Weight FROM deleted)
	declare @oldWeight float = (SELECT [Weight] FROM [dbo].[tbl_Pro_Stock] WHERE Pro_ID = @proid)

	UPDATE [dbo].[tbl_Pro_Stock]
	   SET [Weight] = (@oldWeight + @netWeight)
	 WHERE Pro_Id = @proid
END
GO
IF EXISTS (SELECT 1 FROM sys.triggers WHERE name = 'DeleteGoldCastReturnProductsQty') DROP TRIGGER [dbo].[DeleteGoldCastReturnProductsQty];
GO
CREATE TRIGGER [dbo].[DeleteGoldCastReturnProductsQty]
   ON  [dbo].[tbl_GoldCastDetailReturn]
   AFTER DELETE
AS
BEGIN
	SET NOCOUNT ON;
	declare @proid int = (SELECT Pro_ID FROM deleted)
	declare @weight float = (SELECT Cast_Weight FROM deleted)
	declare @oldWeight float = (SELECT [Weight] FROM [dbo].[tbl_Pro_Stock] WHERE Pro_ID = @proid)

	UPDATE [dbo].[tbl_Pro_Stock]
	   SET [Weight] = (@oldWeight - @weight)
	 WHERE Pro_Id = @proid
END
GO
