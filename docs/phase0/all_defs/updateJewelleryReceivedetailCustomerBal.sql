
-- =============================================
-- Author:		<Author,,Name>
-- Create date: <Create Date,,>
-- Description:	<Description,,>
-- =============================================
CREATE TRIGGER [dbo].[updateJewelleryReceivedetailCustomerBal]
   ON  [dbo].[tbl_JewelleryReceivedetail]
   AFTER Update
AS 
BEGIN
	-- SET NOCOUNT ON added to prevent extra result sets from
	-- interfering with SELECT statements.
	SET NOCOUNT ON;
    -- Insert statements for trigger here
declare @custid int = (SELECT     tbl_JewelleryReceiveHead.Customer_ID
FROM         tbl_JewelleryReceiveHead INNER JOIN
             tbl_JewelleryReceivedetail ON tbl_JewelleryReceiveHead.Order_no = tbl_JewelleryReceivedetail.Order_No, inserted
where tbl_JewelleryReceivedetail.GC_PK = inserted.GC_PK
)

-- Balnce detail from Customer Balance table---
declare @oldGoldBalCust float = (SELECT Gold_Balance   FROM [dbo].[tbl_Customer_Balance] where Cust_id = @custid)
declare @oldAmountBalCust float = (SELECT Amount_Balance   FROM [dbo].[tbl_Customer_Balance] where Cust_id = @custid)

------ %%%%%% Details from Cast Detail table %%%%%%% ---------
--declare @oldGoldBalfromHead float = (SELECT  distinct   tbl_JewelleryReceiveHead.Gold_Balance 
--FROM         tbl_JewelleryReceiveHead INNER JOIN
--             tbl_JewelleryReceivedetail ON tbl_JewelleryReceiveHead.Order_no = tbl_JewelleryReceivedetail.Order_No, deleted
--where tbl_JewelleryReceivedetail.GC_PK = deleted.GC_PK)



----- Receive Gold -------
declare @newPaidGold float = (SELECT [Paid_Gold]   FROM inserted )
declare @oldPaidGold float = (SELECT [Paid_Gold]   FROM deleted )
declare @netPaidGold float = @newPaidGold - @oldPaidGold

declare @newNet_weight float = (SELECT Net_weight   FROM inserted)
declare @oldNet_weight float = (SELECT Net_weight   FROM deleted)
declare @netNet_weight float = @newNet_weight -  @oldNet_weight

declare @newLabour float = (SELECT Labour   FROM inserted)
declare @oldLabour float = (SELECT Labour   FROM deleted)
declare @netLabour float = @newLabour - @oldLabour

declare @newPaid_Labour float =(SELECT Paid_Labour   FROM inserted)
declare @oldPaid_Labour float =(SELECT Paid_Labour   FROM deleted)
declare @netPaid_Labour float = @newPaid_Labour - @oldPaid_Labour
  
declare @newGold_Convert float =(SELECT Gold_Convert   FROM inserted) 
declare @oldGold_Convert float =(SELECT Gold_Convert   FROM deleted) 
declare @netGold_Convert float =  @newGold_Convert - @oldGold_Convert

declare @newGold_Price float =(SELECT Gold_Price   FROM inserted) 
declare @oldGold_Price float =(SELECT Gold_Price   FROM deleted) 
declare @netGold_Price float = @newGold_Price -  @oldGold_Price




 

UPDATE [dbo].[tbl_Customer_Balance]
   SET [Gold_Balance] = (@oldGoldBalCust - @netNet_Weight + @netPaidGold  - @netGold_Convert),
   [Amount_Balance] = (@oldAmountBalCust  + @netGold_Price - @netPaid_Labour )
     
 WHERE [dbo].[tbl_Customer_Balance].Cust_Id = @custid
 
 
 

 
 
END

