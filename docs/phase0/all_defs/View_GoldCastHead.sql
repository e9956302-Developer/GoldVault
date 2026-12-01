
CREATE VIEW [dbo].[View_GoldCastHead]
AS
SELECT     dbo.tbl_GoldCastHead.Order_no, dbo.tbl_GoldCastHead.Customer_ID, dbo.tbl_Customer.Cust_Name, dbo.tbl_GoldCastHead.Order_Date
FROM         dbo.tbl_Customer INNER JOIN
                      dbo.tbl_GoldCastHead ON dbo.tbl_Customer.Cust_ID = dbo.tbl_GoldCastHead.Customer_ID

