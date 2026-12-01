-- =============================================
-- Author:		<Author,,Name>
-- Create date: <Create Date,,>
-- Description:	<Description,,>
-- =============================================
CREATE TRIGGER [dbo].[updateGoldCastJewelleryCustomerBal]
   ON  [dbo].[tbl_GoldCastJewellerydetail1]
   AFTER Update
AS 
BEGIN
	-- SET NOCOUNT ON added to prevent extra result sets from
	-- interfering with SELECT statements.
	SET NOCOUNT ON;
    -- Insert statements for trigger here
declare @custid int = (SELECT     tbl_GoldCastJewelleryHead.Customer_ID
FROM         tbl_GoldCastJewelleryHead INNER JOIN
             tbl_GoldCastJewellerydetail1 ON tbl_GoldCastJewelleryHead.Order_no = tbl_GoldCastJewellerydetail1.Order_No, inserted
where tbl_GoldCastJewellerydetail1.GC_PK = inserted.GC_PK
)

-- Balnce detail from Customer Balance table---
declare @oldGoldBalCust float = (SELECT Gold_Balance   FROM [dbo].[tbl_Customer_Balance] where Cust_id = @custid)
declare @oldAmountBalCust float = (SELECT Amount_Balance   FROM [dbo].[tbl_Customer_Balance] where Cust_id = @custid)


declare @oldGoldBalfromHead float = (SELECT  distinct   tbl_GoldCastJewelleryHead.Gold_Balance 
FROM         tbl_GoldCastJewelleryHead INNER JOIN
             tbl_GoldCastJewellerydetail1 ON tbl_GoldCastJewelleryHead.Order_no = tbl_GoldCastJewellerydetail1.Order_No, deleted
where tbl_GoldCastJewellerydetail1.GC_PK = deleted.GC_PK )



---- %%%%%% Details from Cast Detail table %%%%%%% ---------

----- Receive Gold -------
declare @newGoldBal float = (SELECT [Recieve_Gold]   FROM inserted )
declare @oldGoldBal float = (SELECT [Recieve_Gold]   FROM deleted )
declare @netGoldBal float = @newGoldBal - @oldGoldBal

declare @newRecieve_Amount float = (SELECT Recieve_Amount   FROM inserted )
declare @oldRecieve_Amount float = (SELECT Recieve_Amount   FROM deleted )
declare @netRecieve_Amount float = @newRecieve_Amount - @oldRecieve_Amount

declare @newNet_weight float = (SELECT Net_weight   FROM inserted)
declare @oldNet_weight float = (SELECT Net_weight   FROM deleted)
declare @netNet_weight float = @newNet_weight -  @oldNet_weight

declare @newLabour float = (SELECT Labour   FROM inserted)
declare @oldLabour float = (SELECT Labour   FROM deleted)
declare @netLabour float = @newLabour - @oldLabour

declare @newRecieve_Labour float =(SELECT Recieve_Labour   FROM inserted)
declare @oldRecieve_Labour float =(SELECT Recieve_Labour   FROM deleted)
declare @netRecieve_Labour float = @newRecieve_Labour - @oldRecieve_Labour
  
declare @newGold_Convert float =(SELECT Gold_Convert   FROM inserted) 
declare @oldGold_Convert float =(SELECT Gold_Convert   FROM deleted) 
declare @netGold_Convert float =  @newGold_Convert - @oldGold_Convert

declare @newGold_Price float =(SELECT Gold_Price   FROM inserted) 
declare @oldGold_Price float =(SELECT Gold_Price   FROM deleted) 
declare @netGold_Price float = @newGold_Price -  @oldGold_Price


 
 

UPDATE [dbo].[tbl_Customer_Balance]
   SET [Gold_Balance] = (@oldGoldBalCust - @netGoldBal + @netNet_Weight - @netGold_Convert),
   [Amount_Balance] = (@oldAmountBalCust + @netLabour + @netGold_Price - @netRecieve_Labour  )
     
 WHERE [dbo].[tbl_Customer_Balance].Cust_Id = @custid
 
END
