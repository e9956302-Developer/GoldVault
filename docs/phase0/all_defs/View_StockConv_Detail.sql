

create VIEW [dbo].[View_StockConv_Detail]
AS
SELECT     dbo.tbl_Product_Conv_Detail.detail_pk,dbo.tbl_Product_Conv_Detail.conv_pk,  dbo.tbl_Product_Conv_Detail.Pro_ID, dbo.tbl_Product.Pro_Name, dbo.tbl_Product_Conv_Detail.ProWt, dbo.tbl_Product_Conv_Detail.Qty
FROM         dbo.tbl_Product INNER JOIN
                      dbo.tbl_Product_Conv_Detail ON dbo.tbl_Product.Pro_ID = dbo.tbl_Product_Conv_Detail.Pro_ID


