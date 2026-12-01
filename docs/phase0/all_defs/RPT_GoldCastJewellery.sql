






CREATE VIEW [dbo].[RPT_GoldCastJewellery]
AS
SELECT        tbl_GoldCastJewelleryHead.Order_no AS Order_no_orignal, 'GJ-' + RIGHT('00000000' + CONVERT(varchar(10), tbl_GoldCastJewelleryHead.Order_no), 7) AS Order_no, tbl_GoldCastJewelleryHead.Order_Date, 'GJ' AS Trans_Type,
                          tbl_GoldCastJewelleryHead.Customer_ID, tbl_Customer.Cust_Name, tbl_Customer.Cell, tbl_Product.Pro_Name, tbl_GoldCastJewellerydetail1.Cast_Weight, tbl_GoldCastJewellerydetail1.no_of_Pieces, 
                         tbl_GoldCastJewellerydetail1.Net_weight, tbl_GoldCastJewellerydetail1.Labour, tbl_GoldCastJewellerydetail1.GoldRate, tbl_GoldCastJewellerydetail1.Recieve_Amount, 
                         CASE WHEN tbl_GoldCastJewellerydetail1.Recieve_Amount > 0 THEN tbl_GoldCastJewellerydetail1.Recieve_Gold ELSE 0 END AS Rec_Gold_For_Amount, tbl_GoldCastJewellerydetail1.Recieve_Gold, 
                         CASE WHEN tbl_GoldCastJewelleryHead.Gold_Balance < 0 THEN - tbl_GoldCastJewellerydetail1.Gold_Convert ELSE tbl_GoldCastJewellerydetail1.Gold_Convert END AS Gold_Convert, 
                         CASE WHEN tbl_GoldCastJewelleryHead.Gold_Balance < 0 THEN tbl_GoldCastJewellerydetail1.Gold_Price ELSE - tbl_GoldCastJewellerydetail1.Gold_Price END AS Gold_Price, tbl_GoldCastJewellerydetail1.Recieve_Labour, 
                         tbl_GoldCastJewelleryHead.Gold_Balance, tbl_GoldCastJewelleryHead.Amount_Balance, tbl_GoldCastJewellerydetail1.Mul_Factor, tbl_Product.Pro_ID, tbl_GoldCastJewellerydetail1.Description AS comments, 
                         tbl_GoldCastJewelleryHead.transdate, tbl_Customer.Transdate AS Expr1
FROM            tbl_Customer INNER JOIN
                         tbl_GoldCastJewelleryHead ON tbl_Customer.Cust_ID = tbl_GoldCastJewelleryHead.Customer_ID INNER JOIN
                         tbl_GoldCastJewellerydetail1 ON tbl_GoldCastJewelleryHead.Order_no = tbl_GoldCastJewellerydetail1.Order_No INNER JOIN
                         tbl_Product ON tbl_GoldCastJewellerydetail1.Pro_ID = tbl_Product.Pro_ID














