-- =============================================
-- Author:		<Author,,Name>
-- Create date: <Create Date,,>
-- Description:	<Description,,>
-- =============================================
CREATE TRIGGER [dbo].[deleteJewelleryOrderHeadCustomerBalance]
   ON  [dbo].[tbl_JewelleryOrderHead]
   AFTER DELETE
AS 
BEGIN
	-- SET NOCOUNT ON added to prevent extra result sets from
	-- interfering with SELECT statements.
	SET NOCOUNT ON;

    -- Insert statements for trigger here
declare @custid int = ( SELECT    deleted.Customer_ID FROM  deleted )


declare @oldAmountBal float = (SELECT Amount_Balance   FROM [dbo].[tbl_Customer_Balance] where Cust_id = @custid)

declare @remaining_Amount float = (SELECT remaining_Amount   FROM deleted )


UPDATE [dbo].[tbl_Customer_Balance]
   SET 
   [Amount_Balance] = (@oldAmountBal - @remaining_Amount )
     
 WHERE [dbo].[tbl_Customer_Balance].Cust_Id = @custid
 
END
