-- =============================================
-- Author:		<Author,,Name>
-- Create date: <Create Date,,>
-- Description:	<Description,,>
-- =============================================
CREATE TRIGGER [dbo].[updateCustomerBal]
   ON  dbo.tbl_GoldCastDetail1
   AFTER update
AS 
BEGIN
	-- SET NOCOUNT ON added to prevent extra result sets from
	-- interfering with SELECT statements.
	SET NOCOUNT ON;
    -- Insert statements for trigger here
declare @custid int = (SELECT     tbl_GoldCastHead.Customer_ID
FROM         tbl_GoldCastHead INNER JOIN
             tbl_GoldCastDetail1 ON tbl_GoldCastHead.Order_no = tbl_GoldCastDetail1.Order_No, inserted
where tbl_GoldCastDetail1.GC_PK = inserted.GC_PK
)

-- Balnce detail from Customer Balance table---
declare @oldGoldBalCust float = (SELECT Gold_Balance   FROM [dbo].[tbl_Customer_Balance] where Cust_ID = @custid)
declare @oldAmountBalCust float = (SELECT Amount_Balance   FROM [dbo].[tbl_Customer_Balance] where Cust_ID = @custid)


declare @oldGoldBalfromHead float = (SELECT  distinct   tbl_GoldCastHead.Gold_Balance 
FROM         deleted INNER JOIN tbl_GoldCastHead ON deleted.Order_No = tbl_GoldCastHead.Order_no )



---- %%%%%% Details from Cast Detail table %%%%%%% ---------

----- Receive Gold -------
declare @newGoldBal float = (SELECT [Recieve_Gold]   FROM inserted )
declare @oldGoldBal float = (SELECT [Recieve_Gold]   FROM deleted )
declare @netGoldBal float =  @newGoldBal - @oldGoldBal


declare @newnetWeight float = (SELECT Net_weight   FROM inserted)
declare @oldnetWeight float = (SELECT Net_weight   FROM deleted)
declare @netnetWeight float = @newnetWeight - @oldnetWeight


declare @newlabour float = (SELECT labour   FROM inserted)
declare @oldlabour float = (SELECT labour   FROM deleted)
declare @netlabour float = @newlabour - @oldlabour 


declare @newRecieve_Labour float =(SELECT Recieve_Labour   FROM inserted)  
declare @oldRecieve_Labour float =(SELECT Recieve_Labour   FROM deleted)  
declare @netRecieve_Labour float = @newRecieve_Labour - @oldRecieve_Labour 


declare @newGold_Convert float =(SELECT Gold_Convert   FROM inserted) 
declare @oldGold_Convert float =(SELECT Gold_Convert   FROM deleted) 
declare @netGold_Convert float =  @newGold_Convert - @oldGold_Convert


declare @newGold_Price float =(SELECT Gold_Price   FROM inserted) 
declare @oldGold_Price float =(SELECT Gold_Price   FROM deleted) 
declare @netGold_Price float = @newGold_Price - @oldGold_Price


 
 

UPDATE [dbo].[tbl_Customer_Balance]
   SET [Gold_Balance] = (@oldGoldBalCust - @netGoldBal + @netnetWeight + @netGold_Convert),
   [Amount_Balance] = (@oldAmountBalCust  + @netlabour - @netGold_Price - @netRecieve_Labour)
     
 WHERE [dbo].[tbl_Customer_Balance].Cust_ID = @custid
 
END
