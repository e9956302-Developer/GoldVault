CREATE VIEW [dbo].[View_GoldCastJewelleryDetail]
AS
SELECT     dbo.tbl_GoldCastJewellerydetail1.GC_PK, dbo.tbl_GoldCastJewellerydetail1.Pro_ID, dbo.tbl_Product.Pro_Name, dbo.tbl_GoldCastJewellerydetail1.Cast_Weight, 
                      dbo.tbl_GoldCastJewellerydetail1.no_of_Pieces, dbo.tbl_GoldCastJewellerydetail1.Mul_Factor, 
                      dbo.tbl_GoldCastJewellerydetail1.Net_weight, dbo.tbl_GoldCastJewellerydetail1.Labour, dbo.tbl_GoldCastJewellerydetail1.GoldRate, 
                      dbo.tbl_GoldCastJewellerydetail1.Recieve_Amount, dbo.tbl_GoldCastJewellerydetail1.Recieve_Gold, dbo.tbl_GoldCastJewellerydetail1.Gold_Convert, 
                      dbo.tbl_GoldCastJewellerydetail1.Gold_Price, dbo.tbl_GoldCastJewellerydetail1.Recieve_Labour, dbo.tbl_GoldCastJewellerydetail1.Description, 
                      dbo.tbl_GoldCastJewellerydetail1.Order_No
FROM         dbo.tbl_GoldCastJewellerydetail1 INNER JOIN
                      dbo.tbl_Product ON dbo.tbl_GoldCastJewellerydetail1.Pro_ID = dbo.tbl_Product.Pro_ID
