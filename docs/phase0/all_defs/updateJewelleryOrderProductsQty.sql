
-- =============================================
-- Author:		<Author,,Name>
-- Create date: <Create Date,,>
-- Description:	<Description,,>
-- =============================================
CREATE TRIGGER [dbo].[updateJewelleryOrderProductsQty]
   ON  [dbo].[tbl_JewelleryOrderdetail]
   AFTER update
AS 
BEGIN
	-- SET NOCOUNT ON added to prevent extra result sets from
	-- interfering with SELECT statements.
	SET NOCOUNT ON;

    -- Insert statements for trigger here

declare @proid int = (select inserted.pro_id from inserted)

--declare @insertedQty float = (SELECT No_Of_Pieces   FROM inserted)
declare @newinsertedweight float = (SELECT Item_Weight   FROM inserted)
declare @oldinsertedweight float = (SELECT Item_Weight   FROM deleted)
declare @netinsertedweight float = @newinsertedweight - @oldinsertedweight;


declare @oldQty float = (SELECT no_of_Pieces   FROM deleted)
declare @newQty float = (SELECT no_of_Pieces   FROM inserted )
declare @netQty float = @newQty - @oldQty;

declare @oldWeightStock float = (SELECT [Weight]   FROM [dbo].[tbl_Pro_Stock] where pro_id = @proid)
 declare @oldQtyStock int = (SELECT Qty   FROM [dbo].[tbl_Pro_Stock] where pro_id = @proid)
 
UPDATE [Jewellers].[dbo].[tbl_Pro_Stock]
   SET Qty = ( @oldQtyStock - @netQty),
       [weight] = (@oldWeightStock - @netinsertedweight)
 WHERE Pro_Id = @proid
 

END

