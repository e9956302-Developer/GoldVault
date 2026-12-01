
-- =============================================
-- Author:		<Author,,Name>
-- Create date: <Create Date,,>
-- Description:	<Description,,>
-- =============================================
Create TRIGGER [dbo].[addStockConversionDetail]
   ON  [dbo].[tbl_Product_Conv_Detail]
   AFTER INSERT
AS 
BEGIN
	-- SET NOCOUNT ON added to prevent extra result sets from
	-- interfering with SELECT statements.
	SET NOCOUNT ON;
    -- Insert statements for trigger here
declare @Pro_ID int = (
SELECT     inserted.Pro_ID
FROM         tbl_Product_Conv_Detail , inserted
where tbl_Product_Conv_Detail.detail_pk = inserted.detail_pk
)


declare @oldProQty float = (SELECT Qty FROM [dbo].[tbl_Pro_Stock] where Pro_ID = @Pro_ID)
declare @oldProWeight float = (SELECT [Weight] FROM [dbo].[tbl_Pro_Stock] where Pro_ID = @Pro_ID)


--- Feilds to be add/subtract  ---
declare @Added_Qty float = (SELECT Qty   FROM inserted )
declare @Added_Weight float = (SELECT ProWt   FROM inserted )



UPDATE [dbo].[tbl_Pro_Stock]
   SET 
   [Qty] = (@oldProQty - @Added_Qty),
   [Weight] = (@oldProWeight - @Added_Weight)
     
 WHERE [dbo].[tbl_Pro_Stock].Pro_ID = @Pro_ID
 
END

