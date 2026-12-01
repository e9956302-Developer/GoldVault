


create VIEW [dbo].[View_StockConversion]
AS
SELECT     tbl_Product_Conv_Head.con_pk, tbl_Product.Pro_Name, tbl_Product_Conv_Head.Wt, tbl_Product_Conv_Head.QtyUp, tbl_Product_Conv_Head.Pro_ID, tbl_Product_Conv_Head.conv_Date
FROM         tbl_Product INNER JOIN
                      tbl_Product_Conv_Head ON tbl_Product.Pro_ID = tbl_Product_Conv_Head.Pro_ID


