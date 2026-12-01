CREATE VIEW [dbo].[View_GoldCastJewelleryHead]
AS
SELECT     dbo.tbl_GoldCastJewelleryHead.Order_no, dbo.tbl_GoldCastJewelleryHead.Customer_ID, dbo.tbl_Customer.Cust_Name, 
                      dbo.tbl_GoldCastJewelleryHead.Order_Date
FROM         dbo.tbl_Customer INNER JOIN
                      dbo.tbl_GoldCastJewelleryHead ON dbo.tbl_Customer.Cust_ID = dbo.tbl_GoldCastJewelleryHead.Customer_ID
