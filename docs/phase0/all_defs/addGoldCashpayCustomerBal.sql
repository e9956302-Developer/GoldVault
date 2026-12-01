-- =============================================
-- Author:		<Author,,Name>
-- Create date: <Create Date,,>
-- Description:	<Description,,>
-- =============================================
CREATE TRIGGER [dbo].[addGoldCashpayCustomerBal]
   ON  [dbo].[tbl_GoldCashPayment]
   AFTER INSERT
AS 
BEGIN
	-- SET NOCOUNT ON added to prevent extra result sets from
	-- interfering with SELECT statements.
	SET NOCOUNT ON;
    -- Insert statements for trigger here
declare @custid int = (SELECT  inserted.Cust_ID FROM inserted)

declare @oldGoldBal float = (SELECT Gold_Balance   FROM [dbo].[tbl_Customer_Balance] where Cust_id = @custid)
declare @oldAmountBal float = (SELECT Amount_Balance   FROM [dbo].[tbl_Customer_Balance] where Cust_id = @custid)

declare @Gold_Convert float =(SELECT Gold_Convert   FROM inserted) 
declare @Amount_Convert float =(SELECT Amount_Convert   FROM inserted)

declare @paid_Gold float = (SELECT [paid_Gold]   FROM inserted )
declare @paid_Amount float = (SELECT [paid_Amount]   FROM inserted )

declare @paid_Gold2 float = (SELECT [paid_Gold2]   FROM inserted )
declare @paid_Amount2 float = (SELECT [paid_Amount2]   FROM inserted ) 
 

 -- Type of conversion
 declare @conv_Type int = (SELECT conv_ID   FROM inserted) 
  
 --No conversion
 if (@conv_Type=1)
 begin
UPDATE [dbo].[tbl_Customer_Balance]
   SET 
   [Gold_Balance] = (@oldGoldBal + @paid_Gold + @paid_Gold2),
   [Amount_Balance] = (@oldAmountBal + @paid_Amount + @paid_Amount2)

 WHERE [dbo].[tbl_Customer_Balance].Cust_Id = @custid 
 end
 
 
  --case Gold Balance  is neagtive
 if (@oldGoldBal  < 0 and @conv_Type=2) 
 BEGIN
 set @Gold_Convert = -@Gold_Convert
 set @Amount_Convert = -@Amount_Convert
 END
 
 
 
 --Gold To Amount
  if (@conv_Type=2)
 begin
UPDATE [dbo].[tbl_Customer_Balance]
   SET 
   [Gold_Balance] = (@oldGoldBal + @paid_Gold + @paid_Gold2 - @Gold_Convert),
   [Amount_Balance] = (@oldAmountBal + @paid_Amount + @paid_Amount2 + @Amount_Convert)

 WHERE [dbo].[tbl_Customer_Balance].Cust_Id = @custid 
 end
 
 
   --case Amount Balance  is neagtive
 if (@oldAmountBal < 0 and @conv_Type=3) 
 BEGIN
 set @Gold_Convert = -@Gold_Convert
 set @Amount_Convert = -@Amount_Convert
 END
 
 
 --Amount to Gold
  if (@conv_Type=3)
 begin
UPDATE [dbo].[tbl_Customer_Balance]
   SET 
   [Gold_Balance] = (@oldGoldBal + @paid_Gold + @paid_Gold2 + @Gold_Convert),
   [Amount_Balance] = (@oldAmountBal + @paid_Amount + @paid_Amount2 - @Amount_Convert)

 WHERE [dbo].[tbl_Customer_Balance].Cust_Id = @custid 

   
END

UPDATE tbl_Customer set Transdate = getdate() where Cust_ID = @custid
end
