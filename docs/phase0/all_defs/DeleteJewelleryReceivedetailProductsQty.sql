

-- =============================================
-- Author:		<Author,,Name>
-- Create date: <Create Date,,>
-- Description:	<Description,,>
-- =============================================
CREATE TRIGGER [dbo].[DeleteJewelleryReceivedetailProductsQty]
   ON  [dbo].[tbl_JewelleryReceivedetail]
   AFTER Delete
AS 
BEGIN
	-- SET NOCOUNT ON added to prevent extra result sets from
	-- interfering with SELECT statements.
	SET NOCOUNT ON;

    -- Insert statements for trigger here

declare @proid int = (select deleted.pro_id from deleted)
declare @weight float = (SELECT Cast_Weight   FROM deleted)
declare @Qty float = (SELECT no_of_Pieces   FROM deleted)



declare @oldQty int = (SELECT [Qty]   FROM [Jewellers].[dbo].[tbl_Pro_Stock] where pro_id = @proid)
declare @oldWeight float = (SELECT [Weight]   FROM [dbo].[tbl_Pro_Stock] where pro_id = @proid)

 
UPDATE [Jewellers].[dbo].[tbl_Pro_Stock]
   SET [Qty] = (@oldQty - @Qty),
   [weight] = (@oldWeight - @weight)
 WHERE Pro_Id = @proid
 

END


