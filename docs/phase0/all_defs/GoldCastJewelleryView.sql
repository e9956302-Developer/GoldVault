CREATE VIEW [dbo].[GoldCastJewelleryView]
AS
SELECT     dbo.tbl_GoldCastJewelleryHead.Order_no, dbo.tbl_GoldCastJewelleryHead.Order_Date, dbo.tbl_Customer.Cust_Name, 'GCJ' AS type, dbo.tbl_Product.Pro_Name, 
                      dbo.tbl_GoldCastJewellerydetail1.Net_weight, dbo.tbl_GoldCastJewellerydetail1.no_of_Pieces AS Qty
FROM         dbo.tbl_Customer INNER JOIN
                      dbo.tbl_GoldCastJewelleryHead ON dbo.tbl_Customer.Cust_ID = dbo.tbl_GoldCastJewelleryHead.Customer_ID INNER JOIN
                      dbo.tbl_GoldCastJewellerydetail1 ON dbo.tbl_GoldCastJewelleryHead.Order_no = dbo.tbl_GoldCastJewellerydetail1.Order_No INNER JOIN
                      dbo.tbl_Product ON dbo.tbl_GoldCastJewellerydetail1.Pro_ID = dbo.tbl_Product.Pro_ID
