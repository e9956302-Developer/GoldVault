CREATE VIEW [dbo].[View_JewelleryOrderHead]
AS
SELECT     dbo.tbl_JewelleryOrderHead.Customer_ID, dbo.tbl_Customer.Cust_Name, dbo.tbl_JewelleryOrderHead.Order_Date, dbo.tbl_JewelleryOrderHead.Total_Bill, 
                      dbo.tbl_JewelleryOrderHead.otherAmount, dbo.tbl_JewelleryOrderHead.dis_percent, dbo.tbl_JewelleryOrderHead.discount, 
                      dbo.tbl_JewelleryOrderHead.Payable_Amount, dbo.tbl_JewelleryOrderHead.Receive_amount, dbo.tbl_JewelleryOrderHead.remaining_Amount, 
                      dbo.tbl_JewelleryOrderHead.Order_no,dbo.tbl_JewelleryOrderHead.comments
FROM         dbo.tbl_Customer INNER JOIN
                      dbo.tbl_JewelleryOrderHead ON dbo.tbl_Customer.Cust_ID = dbo.tbl_JewelleryOrderHead.Customer_ID
