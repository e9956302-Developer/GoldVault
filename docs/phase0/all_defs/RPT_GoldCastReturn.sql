






CREATE VIEW [dbo].[RPT_GoldCastReturn]
AS
SELECT     tbl_GoldCastHeadReturn.Order_no AS Order_no_orignal, 'CR-' + RIGHT('00000000' + CONVERT(varchar(10), tbl_GoldCastHeadReturn.Order_no), 7) AS Order_no, tbl_GoldCastHeadReturn.Order_Date, 
                      'CR' AS Trans_Type, tbl_GoldCastHeadReturn.Customer_ID, tbl_Customer.Cust_Name, tbl_Customer.Cell, tbl_Product.Pro_Name, tbl_GoldCastDetailReturn.Cast_Weight, tbl_GoldCastDetailReturn.Waste, 
                      tbl_GoldCastDetailReturn.Impurity, tbl_GoldCastDetailReturn.Net_weight, tbl_GoldCastDetailReturn.labour, tbl_GoldCastDetailReturn.Gold_Rate, tbl_GoldCastDetailReturn.Recieve_Amount, 
                      CASE WHEN tbl_GoldCastDetailReturn.Recieve_Amount > 0 THEN tbl_GoldCastDetailReturn.Recieve_Gold ELSE 0 END AS Rec_Gold_For_Amount, tbl_GoldCastDetailReturn.Recieve_Gold, 
                      CASE WHEN tbl_GoldCastHeadReturn.Gold_Balance < 0 THEN tbl_GoldCastDetailReturn.Gold_Convert ELSE - tbl_GoldCastDetailReturn.Gold_Convert END AS Gold_Convert, 
                      CASE WHEN tbl_GoldCastHeadReturn.Gold_Balance < 0 THEN - tbl_GoldCastDetailReturn.Gold_Price ELSE tbl_GoldCastDetailReturn.Gold_Price END AS Gold_Price, tbl_GoldCastDetailReturn.Recieve_Labour, 
                      tbl_GoldCastHeadReturn.Gold_Balance, tbl_GoldCastHeadReturn.Amount_Balance, tbl_Product.Pro_ID, tbl_GoldCastDetailReturn.Description AS comments, tbl_GoldCastHeadReturn.transdate, 
                      tbl_GoldCastDetailReturn.Waste2
FROM         tbl_Customer INNER JOIN
                      tbl_GoldCastHeadReturn ON tbl_Customer.Cust_ID = tbl_GoldCastHeadReturn.Customer_ID INNER JOIN
                      tbl_GoldCastDetailReturn ON tbl_GoldCastHeadReturn.Order_no = tbl_GoldCastDetailReturn.Order_No INNER JOIN
                      tbl_Product ON tbl_GoldCastDetailReturn.Pro_ID = tbl_Product.Pro_ID



