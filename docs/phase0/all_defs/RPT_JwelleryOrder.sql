





CREATE VIEW [dbo].[RPT_JwelleryOrder]
AS

SELECT     tbl_JewelleryOrderHead.Order_no AS Order_no_orignal, 'JO-' + RIGHT('00000000' + CONVERT(varchar(10), tbl_JewelleryOrderHead.Order_no), 7) AS Order_no, tbl_JewelleryOrderHead.Order_Date, 
                      'JO' AS Trans_Type, tbl_JewelleryOrderHead.Customer_ID, tbl_Customer.Cust_Name, tbl_Customer.Cell, tbl_JewelleryOrderHead.Gold_Balance, tbl_JewelleryOrderHead.Amount_Balance, 
                      tbl_Product.Pro_Name, tbl_JewelleryOrderdetail.Item_Weight, tbl_JewelleryOrderdetail.No_Of_Pieces, tbl_JewelleryOrderdetail.Polish, tbl_JewelleryOrderdetail.Total_weight, 
                      tbl_JewelleryOrderdetail.Gold_Rate, tbl_JewelleryOrderdetail.Gold_Price, tbl_JewelleryOrderdetail.Labour, tbl_JewelleryOrderdetail.total_Amount, tbl_JewelleryOrderHead.Total_Bill, 
                      tbl_JewelleryOrderHead.otherAmount, ISNULL(tbl_JewelleryOrderHead.comments, '') AS comments, tbl_JewelleryOrderHead.discount, tbl_JewelleryOrderHead.Payable_Amount, 
                      tbl_JewelleryOrderHead.Receive_amount, tbl_JewelleryOrderHead.remaining_Amount, tbl_Product.Pro_ID, tbl_JewelleryOrderHead.comments AS Expr1, tbl_JewelleryOrderHead.transdate
FROM         tbl_Customer INNER JOIN
                      tbl_JewelleryOrderHead ON tbl_Customer.Cust_ID = tbl_JewelleryOrderHead.Customer_ID INNER JOIN
                      tbl_JewelleryOrderdetail ON tbl_JewelleryOrderHead.Order_no = tbl_JewelleryOrderdetail.Order_No INNER JOIN
                      tbl_Product ON tbl_JewelleryOrderdetail.Pro_ID = tbl_Product.Pro_ID



