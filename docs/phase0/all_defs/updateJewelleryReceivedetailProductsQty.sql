

-- =============================================
-- Author:		<Author,,Name>
-- Create date: <Create Date,,>
-- Description:	<Description,,>
-- =============================================
CREATE TRIGGER [dbo].[updateJewelleryReceivedetailProductsQty]
   ON  [dbo].[tbl_JewelleryReceivedetail]
   AFTER Update
AS 
BEGIN
	-- SET NOCOUNT ON added to prevent extra result sets from
	-- interfering with SELECT statements.
	SET NOCOUNT ON;

    -- Insert statements for trigger here

declare @proid int = (select inserted.pro_id from inserted)

declare @oldweight float = (SELECT Cast_Weight   FROM deleted)
declare @newweight float = (SELECT Cast_Weight   FROM inserted )
declare @netweight float = @newweight - @oldweight;

declare @oldQty float = (SELECT no_of_Pieces   FROM deleted)
declare @newQty float = (SELECT no_of_Pieces   FROM inserted )
declare @netQty float = @newQty - @oldQty;


declare @oldWeightStock float = (SELECT [Weight]   FROM [dbo].[tbl_Pro_Stock] where pro_id = @proid)
declare @oldQtyStock int = (SELECT Qty   FROM [dbo].[tbl_Pro_Stock] where pro_id = @proid)
 
UPDATE [Jewellers].[dbo].[tbl_Pro_Stock]
   SET Qty = ( @oldQtyStock + @netQty),
       [weight] = (@oldWeightStock + @netweight)
 WHERE Pro_Id = @proid
 
 

END
