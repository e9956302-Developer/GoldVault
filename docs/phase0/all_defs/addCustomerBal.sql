-- =============================================
-- Author:		<Author,,Name>
-- Create date: <Create Date,,>
-- Description:	<Description,,>
-- =============================================
CREATE TRIGGER [dbo].[addCustomerBal]
   ON  dbo.tbl_GoldCastDetail1
   AFTER INSERT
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
declare @oldGoldBal float = (SELECT Gold_Balance   FROM [dbo].[tbl_Customer_Balance] where Cust_ID = @custid)
declare @oldAmountBal float = (SELECT Amount_Balance   FROM [dbo].[tbl_Customer_Balance] where Cust_ID = @custid)

declare @oldGoldBalfromHead float = (SELECT  distinct   tbl_GoldCastHead.Gold_Balance 
from tbl_GoldCastHead INNER JOIN
             tbl_GoldCastDetail1 ON tbl_GoldCastHead.Order_no = tbl_GoldCastDetail1.Order_No, inserted
where tbl_GoldCastDetail1.GC_PK = inserted.GC_PK)




declare @newGoldBal float = (SELECT [Recieve_Gold]   FROM inserted )
--declare @newAmountBal float = (SELECT [Recieve_Amount]   FROM inserted )
declare @netWeight float = (SELECT Net_weight   FROM inserted)
declare @labour float = (SELECT labour   FROM inserted)
declare @Recieve_Labour float =(SELECT Recieve_Labour   FROM inserted)  
declare @Gold_Convert float =(SELECT Gold_Convert   FROM inserted) 
declare @Amount_Convert float =(SELECT Gold_Price   FROM inserted) 



--INSERT INTO [Jewellers].[dbo].[tbl_Pro_Stock]
--           ([Pro_ID]
--           ,[Qty])
--     VALUES
--           (@proid,@proQty+ @oldQty)



UPDATE [dbo].[tbl_Customer_Balance]
   SET [Gold_Balance] = (@oldGoldBal - @newGoldBal + @netWeight - @Gold_Convert),
   [Amount_Balance] = (@oldAmountBal  + @labour + @Amount_Convert - @Recieve_Labour )
     
 WHERE [dbo].[tbl_Customer_Balance].Cust_ID = @custid
 
  UPDATE tbl_Customer set Transdate = getdate() where Cust_ID = @custid

END
