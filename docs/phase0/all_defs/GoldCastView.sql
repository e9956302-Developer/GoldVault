CREATE VIEW [dbo].[GoldCastView]
AS
SELECT     dbo.tbl_GoldCastHead.Order_no, dbo.tbl_GoldCastHead.Order_Date, dbo.tbl_Customer.Cust_Name, 'GC' AS type, dbo.tbl_Product.Pro_Name, 
                      dbo.tbl_GoldCastDetail1.Net_weight, 1 AS Qty
FROM         dbo.tbl_GoldCastDetail1 INNER JOIN
                      dbo.tbl_GoldCastHead ON dbo.tbl_GoldCastDetail1.Order_No = dbo.tbl_GoldCastHead.Order_no INNER JOIN
                      dbo.tbl_Customer ON dbo.tbl_GoldCastHead.Customer_ID = dbo.tbl_Customer.Cust_ID INNER JOIN
                      dbo.tbl_Product ON dbo.tbl_GoldCastDetail1.Pro_ID = dbo.tbl_Product.Pro_ID
