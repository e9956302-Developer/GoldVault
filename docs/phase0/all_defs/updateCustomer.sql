-- =============================================
-- Author:		<Author,,Name>
-- Create date: <Create Date,,>
-- Description:	<Description,,>
-- =============================================
Create TRIGGER [dbo].[updateCustomer]
   ON  dbo.tbl_Customer_Balance 
after update

AS 
BEGIN
	-- SET NOCOUNT ON added to prevent extra result sets from
	-- interfering with SELECT statements.
	SET NOCOUNT ON;
declare @Gold_Balance float;
declare @Amount_Balance float;
declare @pk int;
    -- Insert statements for trigger here

Update  [dbo].[tbl_Customer_Balance]
    Set
          [Gold_Balance] = @Gold_Balance,
    [Amount_Balance] = @Amount_Balance
 WHERE pk = @pk

END
