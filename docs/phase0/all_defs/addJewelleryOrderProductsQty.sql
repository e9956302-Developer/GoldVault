-- =============================================
-- Author:		<Author,,Name>
-- Create date: <Create Date,,>
-- Description:	<Description,,>
-- =============================================
CREATE TRIGGER [dbo].[addJewelleryOrderProductsQty]
   ON  [dbo].[tbl_JewelleryOrderdetail]
   AFTER INSERT
AS 
BEGIN
	-- SET NOCOUNT ON added to prevent extra result sets from
	-- interfering with SELECT statements.
	SET NOCOUNT ON;

    -- Insert statements for trigger here

declare @proid int = (select inserted.pro_id from inserted)

declare @insertedQty float = (SELECT No_Of_Pieces   FROM inserted)
declare @insertedweight float = (SELECT Item_Weight   FROM inserted)


declare @oldQty int = (SELECT [Qty]   FROM [dbo].[tbl_Pro_Stock] where pro_id = @proid)
declare @oldWeight float = (SELECT [Weight]   FROM [dbo].[tbl_Pro_Stock] where pro_id = @proid)
 

--INSERT INTO [Jewellers].[dbo].[tbl_Pro_Stock]
--           ([Pro_ID]
--           ,[Qty])
--     VALUES
--           (@proid,@proQty+ @oldQty)


UPDATE [Jewellers].[dbo].[tbl_Pro_Stock]
   SET [Qty] = (@oldQty - @insertedQty),
       [weight] = (@oldWeight - @insertedweight)
 WHERE Pro_Id = @proid
 

END
