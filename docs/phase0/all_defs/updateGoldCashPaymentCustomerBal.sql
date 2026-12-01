-- =============================================
-- Author:		<Author,,Name>
-- Create date: <Create Date,,>
-- Description:	<Description,,>
-- =============================================
CREATE TRIGGER [dbo].[updateGoldCashPaymentCustomerBal]
   ON  [dbo].[tbl_GoldCashPayment]
   AFTER update
AS 
BEGIN
	-- SET NOCOUNT ON added to prevent extra result sets from
	-- interfering with SELECT statements.
	SET NOCOUNT ON;
    -- Insert statements for trigger here
declare @custid int = (SELECT     inserted.Cust_ID FROM  inserted )

declare @oldGoldBalCust float = (SELECT Gold_Balance   FROM [dbo].[tbl_Customer_Balance] where Cust_id = @custid)
declare @oldAmountBalCust float = (SELECT Amount_Balance   FROM [dbo].[tbl_Customer_Balance] where Cust_id = @custid)

-- Gold amount Balnce from head
declare @oldGoldBalHead float = (SELECT Gold_Balance   FROM inserted)
declare @oldAmountBalHead float = (SELECT Amount_Balance   FROM inserted)

------


---------- conversion -----------
declare @newGold_Convert float =(SELECT Gold_Convert   FROM inserted) 
declare @oldGold_Convert float =(SELECT Gold_Convert   FROM deleted) 
declare @netGold_Convert float =   @newGold_Convert - @oldGold_Convert

declare @newAmount_Convert float =(SELECT Amount_Convert   FROM inserted) 
declare @oldAmount_Convert float =(SELECT Amount_Convert   FROM deleted) 
declare @netAmount_Convert float =  @newAmount_Convert - @oldAmount_Convert

------------ simple Gold Balance
declare @newAmountBal float = (SELECT paid_Amount   FROM inserted )
declare @oldAmountBal float = (SELECT paid_Amount   FROM deleted )
declare @netAmountBal float =  @newAmountBal - @oldAmountBal

declare @newGoldBal float = (SELECT [paid_Gold]   FROM inserted )
declare @oldGoldBal float = (SELECT [paid_Gold]   FROM deleted )
declare @netGoldBal float = @newGoldBal - @oldGoldBal

------- Gold Balance two
declare @newGoldBal2 float = (SELECT [paid_Gold2]   FROM inserted )
declare @oldGoldBal2 float = (SELECT [paid_Gold2]   FROM deleted )
declare @netGoldBal2 float = @newGoldBal2 - @oldGoldBal2

declare @newAmountBal2 float = (SELECT paid_Amount2   FROM inserted )
declare @oldAmountBal2 float = (SELECT paid_Amount2   FROM deleted )
declare @netAmountBal2 float =  @newAmountBal2 - @oldAmountBal2




-- Type of conversion
 declare @conv_Type int = (SELECT conv_ID   FROM inserted) 
 
 
 --No conversion
 if (@conv_Type=1)
 begin
UPDATE [dbo].[tbl_Customer_Balance]
   SET [Gold_Balance] = (@oldGoldBalCust + @netGoldBal + @netGoldBal2),
   [Amount_Balance] = (@oldAmountBalCust + @netAmountBal + @netAmountBal2 )
     
 WHERE [dbo].[tbl_Customer_Balance].Cust_Id = @custid
 end
 
  --case Gold Balance  is neagtive
 if (@oldGoldBalHead  < 0 and @conv_Type=2) 
 BEGIN
 set @netGold_Convert = -@netGold_Convert
 set @netAmount_Convert = -@netAmount_Convert
 END
 
 
 
 --Gold To Amount
  if (@conv_Type=2)
 begin
UPDATE [dbo].[tbl_Customer_Balance]
   SET [Gold_Balance] = (@oldGoldBalCust + @netGoldBal+@netGoldBal2 - @netGold_Convert),
   [Amount_Balance] = (@oldAmountBalCust + @netAmountBal+ @netAmountBal2  + @netAmount_Convert)
     
 WHERE [dbo].[tbl_Customer_Balance].Cust_Id = @custid
 end
 
 
   --case Gold Balance  is neagtive
 if (@oldAmountBalHead < 0 and @conv_Type=3) 
 BEGIN
 set @netGold_Convert = -@netGold_Convert
 set @netAmount_Convert = -@netAmount_Convert
 END
 
 
 --Amount to Gold
  if (@conv_Type=3)
 begin
UPDATE [dbo].[tbl_Customer_Balance]
   SET [Gold_Balance] = (@oldGoldBalCust + @netGoldBal+@netGoldBal2 + @netGold_Convert),
   [Amount_Balance] = (@oldAmountBalCust + @netAmountBal+ @netAmountBal2  - @netAmount_Convert)
     
 WHERE [dbo].[tbl_Customer_Balance].Cust_Id = @custid


 end

end
