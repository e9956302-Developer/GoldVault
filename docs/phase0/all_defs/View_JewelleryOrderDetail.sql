CREATE VIEW [dbo].[View_JewelleryOrderDetail]
AS
SELECT     dbo.tbl_JewelleryOrderdetail.GC_PK, dbo.tbl_JewelleryOrderdetail.Pro_ID, dbo.tbl_Product.Pro_Name, dbo.tbl_JewelleryOrderdetail.Item_Weight, 
                      dbo.tbl_JewelleryOrderdetail.Polish, dbo.tbl_JewelleryOrderdetail.Total_weight, dbo.tbl_JewelleryOrderdetail.Gold_Rate, dbo.tbl_JewelleryOrderdetail.Gold_Price, 
                      dbo.tbl_JewelleryOrderdetail.No_Of_Pieces, dbo.tbl_JewelleryOrderdetail.Labour, dbo.tbl_JewelleryOrderdetail.total_Amount, 
                      dbo.tbl_JewelleryOrderdetail.Description, dbo.tbl_JewelleryOrderdetail.Order_No
FROM         dbo.tbl_JewelleryOrderdetail INNER JOIN
                      dbo.tbl_Product ON dbo.tbl_JewelleryOrderdetail.Pro_ID = dbo.tbl_Product.Pro_ID
