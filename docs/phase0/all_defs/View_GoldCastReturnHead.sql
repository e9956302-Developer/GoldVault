


create VIEW [dbo].[View_GoldCastReturnHead]
AS
SELECT     dbo.tbl_GoldCastHeadReturn.Order_no, dbo.tbl_GoldCastHeadReturn.Customer_ID, dbo.tbl_Customer.Cust_Name, dbo.tbl_GoldCastHeadReturn.Order_Date
FROM         dbo.tbl_Customer INNER JOIN
                      dbo.tbl_GoldCastHeadReturn ON dbo.tbl_Customer.Cust_ID = dbo.tbl_GoldCastHeadReturn.Customer_ID



