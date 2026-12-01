-- =============================================
-- Author:		<Author,,Name>
-- Create date: <Create Date,,>
-- Description:	<Description,,>
-- =============================================
CREATE TRIGGER [dbo].[addJewelleryOrderHeadCustomerBalance]
   ON  [dbo].[tbl_JewelleryOrderHead]
   AFTER INSERT
AS 
BEGIN
	-- SET NOCOUNT ON added to prevent extra result sets from
	-- interfering with SELECT statements.
	SET NOCOUNT ON;

    -- Insert statements for trigger here
declare @custid int = ( SELECT    inserted.Customer_ID FROM  inserted )


declare @oldAmountBal float = (SELECT Amount_Balance   FROM [dbo].[tbl_Customer_Balance] where Cust_id = @custid)

declare @remaining_Amount float = (SELECT inserted.remaining_Amount   FROM inserted )


UPDATE [dbo].[tbl_Customer_Balance]
   SET 
   [Amount_Balance] = (@oldAmountBal + @remaining_Amount )
     
 WHERE [dbo].[tbl_Customer_Balance].Cust_Id = @custid

  UPDATE tbl_Customer set Transdate = getdate() where Cust_ID = @custid
 
END
