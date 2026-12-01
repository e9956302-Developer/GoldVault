
-- =============================================
-- Author:		<Author,,Name>
-- Create date: <Create Date,,>
-- Description:	<Description,,>
-- =============================================
CREATE TRIGGER [dbo].[addJewelleryReceiveDetailCustomerBal]
   ON  [dbo].[tbl_JewelleryReceivedetail]
   AFTER INSERT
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

declare @oldGoldBal float = (SELECT Gold_Balance   FROM [dbo].[tbl_Customer_Balance] where Cust_id = @custid)
declare @oldAmountBal float = (SELECT Amount_Balance   FROM [dbo].[tbl_Customer_Balance] where Cust_id = @custid)

declare @oldGoldBalfromHead float = (SELECT  distinct   tbl_JewelleryReceiveHead.Gold_Balance 
FROM         tbl_JewelleryReceiveHead INNER JOIN
             tbl_JewelleryReceivedetail ON tbl_JewelleryReceiveHead.Order_no = tbl_JewelleryReceivedetail.Order_No, inserted
where tbl_JewelleryReceivedetail.GC_PK = inserted.GC_PK)



declare @Paid_Gold float = (SELECT [Paid_Gold]   FROM inserted )
declare @Paid_Amount float = (SELECT [Paid_Amount]   FROM inserted )
declare @Net_weight float = (SELECT Net_weight   FROM inserted)
declare @Labour float = (SELECT Labour   FROM inserted)
declare @Paid_Labour float =(SELECT Paid_Labour   FROM inserted)  
declare @Gold_Convert float =(SELECT Gold_Convert   FROM inserted) 
declare @Amount_Convert float =(SELECT Gold_Price   FROM inserted) 




 

UPDATE [dbo].[tbl_Customer_Balance]
   SET [Gold_Balance] = (@oldGoldBal - @Net_Weight + @Paid_Gold - @Gold_Convert ),
   [Amount_Balance] = (@oldAmountBal  + @Amount_Convert - @Paid_Labour )
     
 WHERE [dbo].[tbl_Customer_Balance].Cust_Id = @custid
 

  UPDATE tbl_Customer set Transdate = getdate() where Cust_ID = @custid
 
END