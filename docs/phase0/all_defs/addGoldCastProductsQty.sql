-- =============================================
-- Author:		<Author,,Name>
-- Create date: <Create Date,,>
-- Description:	<Description,,>
-- =============================================
CREATE TRIGGER [dbo].[addGoldCastProductsQty]
   ON  dbo.tbl_GoldCastDetail1
   AFTER INSERT
AS 
BEGIN
	-- SET NOCOUNT ON added to prevent extra result sets from
	-- interfering with SELECT statements.
	SET NOCOUNT ON;

    -- Insert statements for trigger here

declare @proid int = (select inserted.pro_id from inserted)
declare @weight float = (SELECT Cast_Weight   FROM inserted)


declare @oldQty int = (SELECT [Qty]   FROM [dbo].[tbl_Pro_Stock] where pro_id = @proid)
declare @oldWeight float = (SELECT [Weight]   FROM [dbo].[tbl_Pro_Stock] where pro_id = @proid)
 

--INSERT INTO [Jewellers].[dbo].[tbl_Pro_Stock]
--           ([Pro_ID]
--           ,[Qty])
--     VALUES
--           (@proid,@proQty+ @oldQty)


UPDATE [Jewellers].[dbo].[tbl_Pro_Stock]
   SET 
       [weight] = (@oldWeight - @weight)
 WHERE Pro_Id = @proid
 
 

END
