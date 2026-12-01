-- =============================================
-- Author:		<Author,,Name>
-- Create date: <Create Date,,>
-- Description:	<Description,,>
-- =============================================
Create TRIGGER [dbo].[updateStockConversionHead]
   ON  dbo.tbl_Product_Conv_Head
   AFTER UPDATE
AS 
BEGIN
	-- SET NOCOUNT ON added to prevent extra result sets from
	-- interfering with SELECT statements.
	SET NOCOUNT ON;
    -- Insert statements for trigger here
declare @Pro_ID int = (
SELECT     deleted.Pro_ID
FROM         tbl_Product_Conv_Head , deleted
where tbl_Product_Conv_Head.con_pk = deleted.con_pk
)


declare @oldProQty float = (SELECT Qty FROM [dbo].[tbl_Pro_Stock] where Pro_ID = @Pro_ID)
declare @oldProWeight float = (SELECT [Weight] FROM [dbo].[tbl_Pro_Stock] where Pro_ID = @Pro_ID)


--- OLD Values
declare @Deleted_Qty float = (SELECT QtyUp   FROM deleted )
declare @Deleted_Weight float = (SELECT Wt   FROM deleted )


-- NEW VALUES
declare @Added_Qty float = (SELECT QtyUp   FROM inserted )
declare @Added_Weight float = (SELECT Wt   FROM inserted )


UPDATE [dbo].[tbl_Pro_Stock]
   SET 
   [Qty] = (@oldProQty - @Deleted_Qty + @Added_Qty),
   [Weight] = (@oldProWeight - @Deleted_Weight + @Added_Weight)
     
 WHERE [dbo].[tbl_Pro_Stock].Pro_ID = @Pro_ID
 
END
