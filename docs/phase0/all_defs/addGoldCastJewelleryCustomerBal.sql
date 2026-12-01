-- =============================================
-- Author:		<Author,,Name>
-- Create date: <Create Date,,>
-- Description:	<Description,,>
-- =============================================
CREATE TRIGGER [dbo].[addGoldCastJewelleryCustomerBal]
   ON  [dbo].[tbl_GoldCastJewellerydetail1]
   AFTER INSERT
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

declare @oldGoldBal float = (SELECT Gold_Balance   FROM [dbo].[tbl_Customer_Balance] where Cust_id = @custid)
declare @oldAmountBal float = (SELECT Amount_Balance   FROM [dbo].[tbl_Customer_Balance] where Cust_id = @custid)


declare @oldGoldBalfromHead float = (SELECT  distinct   tbl_GoldCastJewelleryHead.Gold_Balance 
FROM         tbl_GoldCastJewelleryHead INNER JOIN
             tbl_GoldCastJewellerydetail1 ON tbl_GoldCastJewelleryHead.Order_no = tbl_GoldCastJewellerydetail1.Order_No, inserted
where tbl_GoldCastJewellerydetail1.GC_PK = inserted.GC_PK )





declare @newGoldBal float = (SELECT [Recieve_Gold]   FROM inserted )
declare @newAmountBal float = (SELECT [Recieve_Amount]   FROM inserted )
declare @Net_weight float = (SELECT Net_weight   FROM inserted)
declare @Labour float = (SELECT Labour   FROM inserted)
declare @Recieve_Labour float =(SELECT Recieve_Labour   FROM inserted)  
declare @Gold_Convert float =(SELECT Gold_Convert   FROM inserted) 
declare @Amount_Convert float =(SELECT Gold_Price   FROM inserted) 



--INSERT INTO [Jewellers].[dbo].[tbl_Pro_Stock]
--           ([Pro_ID]
--           ,[Qty])
--     VALUES
--           (@proid,@proQty+ @oldQty)


 
 
 

UPDATE [dbo].[tbl_Customer_Balance]
   SET [Gold_Balance] = (@oldGoldBal - @newGoldBal + @Net_Weight - @Gold_Convert),
   [Amount_Balance] = (@oldAmountBal + @Labour + @Amount_Convert - @Recieve_Labour )
     
 WHERE [dbo].[tbl_Customer_Balance].Cust_Id = @custid

  UPDATE tbl_Customer set Transdate = getdate() where Cust_ID = @custid

 
END
