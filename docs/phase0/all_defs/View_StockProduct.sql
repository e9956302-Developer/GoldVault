
CREATE VIEW [dbo].[View_StockProduct]
AS
SELECT     tbl_Product.Pro_ID,tbl_Product.Pro_Name, ISNULL(tbl_Pro_Stock.Qty, 0) AS Qty,  convert(decimal(10,3), isnull(tbl_Pro_Stock.Weight,0)) as Weight 
FROM         tbl_Pro_Stock RIGHT OUTER JOIN
                      tbl_Product ON tbl_Pro_Stock.Pro_ID = tbl_Product.Pro_ID

