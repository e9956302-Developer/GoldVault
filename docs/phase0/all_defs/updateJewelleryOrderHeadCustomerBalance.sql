-- =============================================
-- Author:		<Author,,Name>
-- Create date: <Create Date,,>
-- Description:	<Description,,>
-- =============================================
CREATE TRIGGER [dbo].[updateJewelleryOrderHeadCustomerBalance]
   ON  [dbo].[tbl_JewelleryOrderHead]
   AFTER UPDATE
AS 
BEGIN
	-- SET NOCOUNT ON added to prevent extra result sets from
	-- interfering with SELECT statements.
	SET NOCOUNT ON;

    -- Insert statements for trigger here
declare @custid int = ( SELECT    inserted.Customer_ID FROM  inserted )


declare @oldAmountBal float = (SELECT Amount_Balance   FROM [dbo].[tbl_Customer_Balance] where Cust_id = @custid)



declare @oldremaining_Amount float = (SELECT remaining_Amount   FROM deleted )
declare @newremaining_Amount float = (SELECT remaining_Amount   FROM inserted )
declare @netremaining_Amount float = @oldremaining_Amount - @newremaining_Amount



UPDATE [dbo].[tbl_Customer_Balance]
   SET 
   [Amount_Balance] = (@oldAmountBal - @netremaining_Amount )
     
 WHERE [dbo].[tbl_Customer_Balance].Cust_Id = @custid
 
END
