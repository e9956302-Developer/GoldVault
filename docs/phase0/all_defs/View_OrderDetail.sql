
CREATE VIEW [dbo].[View_OrderDetail]
AS
SELECT     dbo.tbl_GoldCastDetail1.GC_PK, dbo.tbl_GoldCastDetail1.Pro_ID, dbo.tbl_Product.Pro_Name, dbo.tbl_GoldCastDetail1.Cast_Weight, dbo.tbl_GoldCastDetail1.Waste, 
                      dbo.tbl_GoldCastDetail1.Impurity, dbo.tbl_GoldCastDetail1.Net_weight, dbo.tbl_GoldCastDetail1.labour, dbo.tbl_GoldCastDetail1.Gold_Rate, dbo.tbl_GoldCastDetail1.Recieve_Amount, 
                      dbo.tbl_GoldCastDetail1.Recieve_Gold, dbo.tbl_GoldCastDetail1.Gold_Convert, dbo.tbl_GoldCastDetail1.Gold_Price, dbo.tbl_GoldCastDetail1.Recieve_Labour, dbo.tbl_GoldCastDetail1.Description, 
                      dbo.tbl_GoldCastDetail1.Order_No, dbo.tbl_GoldCastDetail1.totWt, dbo.tbl_GoldCastDetail1.Waste2
FROM         dbo.tbl_GoldCastDetail1 INNER JOIN
                      dbo.tbl_Product ON dbo.tbl_GoldCastDetail1.Pro_ID = dbo.tbl_Product.Pro_ID

