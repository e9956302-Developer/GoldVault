

CREATE VIEW [dbo].[View_OrderDetailReturn]
AS
SELECT     dbo.tbl_GoldCastDetailReturn.GC_PK, dbo.tbl_GoldCastDetailReturn.Pro_ID, dbo.tbl_Product.Pro_Name, dbo.tbl_GoldCastDetailReturn.Cast_Weight, dbo.tbl_GoldCastDetailReturn.Waste, 
                      dbo.tbl_GoldCastDetailReturn.Impurity, dbo.tbl_GoldCastDetailReturn.Net_weight, dbo.tbl_GoldCastDetailReturn.labour, dbo.tbl_GoldCastDetailReturn.Gold_Rate, dbo.tbl_GoldCastDetailReturn.Recieve_Amount, 
                      dbo.tbl_GoldCastDetailReturn.Recieve_Gold, dbo.tbl_GoldCastDetailReturn.Gold_Convert, dbo.tbl_GoldCastDetailReturn.Gold_Price, dbo.tbl_GoldCastDetailReturn.Recieve_Labour, dbo.tbl_GoldCastDetailReturn.Description, 
                      dbo.tbl_GoldCastDetailReturn.Order_No, dbo.tbl_GoldCastDetailReturn.totWt, dbo.tbl_GoldCastDetailReturn.Waste2
FROM         dbo.tbl_GoldCastDetailReturn INNER JOIN
                      dbo.tbl_Product ON dbo.tbl_GoldCastDetailReturn.Pro_ID = dbo.tbl_Product.Pro_ID


