CREATE VIEW [dbo].[View_JewelleryRecievedHead]
AS
SELECT     dbo.tbl_JewelleryRecievedHead.Order_no, dbo.tbl_JewelleryRecievedHead.Customer_ID, dbo.tbl_Customer.Cust_Name, 
                      dbo.tbl_JewelleryRecievedHead.Order_Date
FROM         dbo.tbl_Customer INNER JOIN
                      dbo.tbl_JewelleryRecievedHead ON dbo.tbl_Customer.Cust_ID = dbo.tbl_JewelleryRecievedHead.Customer_ID
