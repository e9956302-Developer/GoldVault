-- =============================================
-- Author:		<Author,,Name>
-- Create date: <Create Date,,>
-- Description:	<Description,,>
-- =============================================
CREATE TRIGGER [dbo].[DeleteProduct]
   ON  dbo.tbl_Product 
   After Delete
AS 
BEGIN
	-- SET NOCOUNT ON added to prevent extra result sets from
	-- interfering with SELECT statements.
	SET NOCOUNT ON;

declare @proid int = (select  deleted.Pro_ID from deleted )
    -- Insert statements for trigger here

Delete from [Jewellers].[dbo].[tbl_Pro_Stock]
         where Pro_ID = @proid

         

END
