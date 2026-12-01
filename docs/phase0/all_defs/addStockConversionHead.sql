-- =============================================
-- Author:		<Author,,Name>
-- Create date: <Create Date,,>
-- Description:	<Description,,>
-- =============================================
Create TRIGGER [dbo].[addStockConversionHead]
   ON  dbo.tbl_Product_Conv_Head
   AFTER INSERT
AS 
BEGIN
	-- SET NOCOUNT ON added to prevent extra result sets from
	-- interfering with SELECT statements.
	SET NOCOUNT ON;
    -- Insert statements for trigger here
declare @Pro_ID int = (
SELECT     inserted.Pro_ID
FROM         tbl_Product_Conv_Head , inserted
where tbl_Product_Conv_Head.con_pk = inserted.con_pk
)


declare @oldProQty float = (SELECT Qty FROM [dbo].[tbl_Pro_Stock] where Pro_ID = @Pro_ID)
declare @oldProWeight float = (SELECT [Weight] FROM [dbo].[tbl_Pro_Stock] where Pro_ID = @Pro_ID)


--- Feilds to be add/subtract  ---
declare @Added_Qty float = (SELECT QtyUp   FROM inserted )
declare @Added_Weight float = (SELECT Wt   FROM inserted )



UPDATE [dbo].[tbl_Pro_Stock]
   SET 
   [Qty] = (@oldProQty + @Added_Qty),
   [Weight] = (@oldProWeight + @Added_Weight)
     
 WHERE [dbo].[tbl_Pro_Stock].Pro_ID = @Pro_ID
 
END
