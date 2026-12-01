

CREATE VIEW [dbo].[RPT_JewelleryReceived]
AS


SELECT        tbl_JewelleryReceiveHead.Order_no AS Order_no_orignal, 'JR-' + RIGHT('00000000' + CONVERT(varchar(10), tbl_JewelleryReceiveHead.Order_no), 7) AS Order_no, tbl_JewelleryReceiveHead.Order_Date, 'JR' AS Trans_Type, 
                         tbl_JewelleryReceiveHead.Customer_ID, tbl_Customer.Cust_Name, tbl_Customer.Cell, tbl_Product.Pro_Name, tbl_JewelleryReceivedetail.Cast_Weight, tbl_JewelleryReceivedetail.no_of_Pieces, 
                         tbl_JewelleryReceivedetail.Net_weight, tbl_JewelleryReceivedetail.Labour, tbl_JewelleryReceivedetail.GoldRate, tbl_JewelleryReceivedetail.Paid_Amount, 
                         CASE WHEN tbl_JewelleryReceivedetail.Paid_Amount > 0 THEN tbl_JewelleryReceivedetail.Paid_Gold ELSE 0 END AS Rec_Gold_For_Amount, tbl_JewelleryReceivedetail.Paid_Gold, 
                         CASE WHEN tbl_JewelleryReceiveHead.Gold_Balance < 0 THEN tbl_JewelleryReceivedetail.Gold_Convert ELSE - tbl_JewelleryReceivedetail.Gold_Convert END AS Gold_Convert, 
                         CASE WHEN tbl_JewelleryReceiveHead.Gold_Balance < 0 THEN - tbl_JewelleryReceivedetail.Gold_Price ELSE tbl_JewelleryReceivedetail.Gold_Price END AS Gold_Price, tbl_JewelleryReceivedetail.Paid_Labour, 
                         tbl_JewelleryReceiveHead.Gold_Balance, tbl_JewelleryReceiveHead.Amount_Balance, tbl_JewelleryReceivedetail.Mul_Factor, tbl_Product.Pro_ID, tbl_JewelleryReceivedetail.Description AS comments, 
                         tbl_JewelleryReceiveHead.transdate, tbl_Customer.Transdate AS Expr1
FROM            tbl_Customer INNER JOIN
                         tbl_JewelleryReceiveHead ON tbl_Customer.Cust_ID = tbl_JewelleryReceiveHead.Customer_ID INNER JOIN
                         tbl_JewelleryReceivedetail ON tbl_JewelleryReceiveHead.Order_no = tbl_JewelleryReceivedetail.Order_No INNER JOIN
                         tbl_Product ON tbl_JewelleryReceivedetail.Pro_ID = tbl_Product.Pro_ID
WHERE        (tbl_JewelleryReceiveHead.saleReturn = 0)













