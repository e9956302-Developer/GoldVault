-- =============================================
-- Author:		<Author,,Name>
-- Create date: <Create Date,,>
-- Description:	<Description,,>
-- =============================================
create TRIGGER [dbo].[DeleteGoldCastProductsQty]
   ON  dbo.tbl_GoldCastDetail1
   AFTER Delete
AS 
BEGIN
	-- SET NOCOUNT ON added to prevent extra result sets from
	-- interfering with SELECT statements.
	SET NOCOUNT ON;

    -- Insert statements for trigger here

declare @proid int = (select deleted.pro_id from deleted)
declare @weight float = (SELECT Cast_Weight   FROM deleted)


declare @oldQty int = (SELECT [Qty]   FROM [dbo].[tbl_Pro_Stock] where pro_id = @proid)
declare @oldWeight float = (SELECT [Weight]   FROM [dbo].[tbl_Pro_Stock] where pro_id = @proid)
 

--INSERT INTO [Jewellers].[dbo].[tbl_Pro_Stock]
--           ([Pro_ID]
--           ,[Qty])
--     VALUES
--           (@proid,@proQty+ @oldQty)


UPDATE [Jewellers].[dbo].[tbl_Pro_Stock]
   SET [weight] = (@oldWeight + @weight)
 WHERE Pro_Id = @proid
 
 

END
