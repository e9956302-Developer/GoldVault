
-- =============================================
-- Author:		<Author,,Name>
-- Create date: <Create Date,,>
-- Description:	<Description,,>
-- =============================================
CREATE TRIGGER [dbo].[deleteStockConversionDetail]
   ON  [dbo].[tbl_Product_Conv_Detail]
   AFTER DELETE
AS 
BEGIN
	-- SET NOCOUNT ON added to prevent extra result sets from
	-- interfering with SELECT statements.
	SET NOCOUNT ON;
    -- Insert statements for trigger here



declare @Pro_ID int = (SELECT Pro_ID   FROM deleted )


declare @oldProQty float = (SELECT Qty FROM [dbo].[tbl_Pro_Stock] where Pro_ID = @Pro_ID)
declare @oldProWeight float = (SELECT [Weight] FROM [dbo].[tbl_Pro_Stock] where Pro_ID = @Pro_ID)


--- Feilds to be add/subtract  ---
declare @Deleted_Qty float = (SELECT Qty   FROM deleted )
declare @Deleted_Weight float = (SELECT ProWt   FROM deleted )


UPDATE [dbo].[tbl_Pro_Stock]
   SET 
   [Qty] = (@oldProQty + @Deleted_Qty),
   [Weight] = (@oldProWeight + @Deleted_Weight)
     
 WHERE [dbo].[tbl_Pro_Stock].Pro_ID = @Pro_ID
 
END

