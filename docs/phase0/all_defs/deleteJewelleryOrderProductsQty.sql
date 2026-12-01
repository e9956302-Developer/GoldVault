
-- =============================================
-- Author:		<Author,,Name>
-- Create date: <Create Date,,>
-- Description:	<Description,,>
-- =============================================
CREATE TRIGGER [dbo].[deleteJewelleryOrderProductsQty]
   ON  [dbo].[tbl_JewelleryOrderdetail]
   AFTER delete
AS 
BEGIN
	-- SET NOCOUNT ON added to prevent extra result sets from
	-- interfering with SELECT statements.
	SET NOCOUNT ON;

    -- Insert statements for trigger here

declare @proid int = (select pro_id from deleted)

declare @deletedQty float = (SELECT No_Of_Pieces   FROM deleted)
declare @deletedweight float = (SELECT Item_Weight   FROM deleted)


declare @oldQty int = (SELECT [Qty]   FROM [dbo].[tbl_Pro_Stock] where pro_id = @proid)
declare @oldWeight float = (SELECT [Weight]   FROM [dbo].[tbl_Pro_Stock] where pro_id = @proid)
 


UPDATE [Jewellers].[dbo].[tbl_Pro_Stock]
   SET [Qty] = (@oldQty + @deletedQty),
       [weight] = (@oldWeight + @deletedweight)
 WHERE Pro_Id = @proid
 

END

