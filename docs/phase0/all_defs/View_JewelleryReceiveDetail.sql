
CREATE VIEW [dbo].[View_JewelleryReceiveDetail]
AS
SELECT     dbo.tbl_JewelleryReceivedetail.GC_PK, dbo.tbl_JewelleryReceivedetail.Pro_ID, dbo.tbl_Product.Pro_Name, dbo.tbl_JewelleryReceivedetail.Cast_Weight, 
                      dbo.tbl_JewelleryReceivedetail.no_of_Pieces, dbo.tbl_JewelleryReceivedetail.Mul_Factor, dbo.tbl_JewelleryReceivedetail.Net_weight, 
                      dbo.tbl_JewelleryReceivedetail.Labour, dbo.tbl_JewelleryReceivedetail.GoldRate, dbo.tbl_JewelleryReceivedetail.Paid_Amount, 
                      dbo.tbl_JewelleryReceivedetail.Paid_Gold, dbo.tbl_JewelleryReceivedetail.Gold_Convert, dbo.tbl_JewelleryReceivedetail.Gold_Price, 
                      dbo.tbl_JewelleryReceivedetail.Paid_Labour, dbo.tbl_JewelleryReceivedetail.Description, dbo.tbl_JewelleryReceivedetail.Order_No
FROM         dbo.tbl_JewelleryReceivedetail INNER JOIN
                      dbo.tbl_Product ON dbo.tbl_JewelleryReceivedetail.Pro_ID = dbo.tbl_Product.Pro_ID

