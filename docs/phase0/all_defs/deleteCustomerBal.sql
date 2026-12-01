-- =============================================
-- Author:		<Author,,Name>
-- Create date: <Create Date,,>
-- Description:	<Description,,>
-- =============================================
CREATE TRIGGER [dbo].[deleteCustomerBal]
   ON  dbo.tbl_GoldCastDetail1
   AFTER Delete
AS 
BEGIN
	-- SET NOCOUNT ON added to prevent extra result sets from
	-- interfering with SELECT statements.
	SET NOCOUNT ON;
    -- Insert statements for trigger here
    
declare @custid int = ( SELECT  distinct   tbl_GoldCastHead.Customer_ID
FROM         deleted INNER JOIN
                      tbl_GoldCastHead 
                      ON deleted.Order_No = tbl_GoldCastHead.Order_no 
)




-- Balnce detail from Customer Balance table---
declare @oldGoldBal float = (SELECT Gold_Balance   FROM [dbo].[tbl_Customer_Balance] where Cust_ID = @custid)
declare @oldAmountBal float = (SELECT Amount_Balance   FROM [dbo].[tbl_Customer_Balance] where Cust_ID = @custid)


declare @oldGoldBalfromHead float = (SELECT  distinct   tbl_GoldCastHead.Gold_Balance 
FROM         deleted INNER JOIN tbl_GoldCastHead ON deleted.Order_No = tbl_GoldCastHead.Order_no )




declare @newGoldBal float = (SELECT [Recieve_Gold]   FROM deleted )
declare @netWeight float = (SELECT Net_weight   FROM deleted)
declare @labour float = (SELECT labour   FROM deleted)
declare @Recieve_Labour float =(SELECT Recieve_Labour   FROM deleted)  
declare @Gold_Convert float =(SELECT Gold_Convert   FROM deleted) 
declare @Amount_Convert float =(SELECT Gold_Price   FROM deleted) 


 

UPDATE [dbo].[tbl_Customer_Balance]
   SET [Gold_Balance] = (@oldGoldBal + @newGoldBal - @netWeight + @Gold_Convert),
   [Amount_Balance] = (@oldAmountBal  - @labour - @Amount_Convert + @Recieve_Labour)
     
 WHERE [dbo].[tbl_Customer_Balance].Cust_ID = @custid
 
END
