




CREATE VIEW [dbo].[RPT_GoldCast]
AS
SELECT        tbl_GoldCastHead.Order_no AS Order_no_orignal, 'GC-' + RIGHT('00000000' + CONVERT(varchar(10), tbl_GoldCastHead.Order_no), 7) AS Order_no, tbl_GoldCastHead.Order_Date, 'GC' AS Trans_Type, 
                         tbl_GoldCastHead.Customer_ID, tbl_Customer.Cust_Name, tbl_Customer.Cell, tbl_Product.Pro_Name, tbl_GoldCastDetail1.Cast_Weight, tbl_GoldCastDetail1.Waste, tbl_GoldCastDetail1.Impurity, tbl_GoldCastDetail1.Net_weight,
                          tbl_GoldCastDetail1.labour, tbl_GoldCastDetail1.Gold_Rate, tbl_GoldCastDetail1.Recieve_Amount, 
                         CASE WHEN tbl_GoldCastDetail1.Recieve_Amount > 0 THEN tbl_GoldCastDetail1.Recieve_Gold ELSE 0 END AS Rec_Gold_For_Amount, tbl_GoldCastDetail1.Recieve_Gold, 
                         CASE WHEN tbl_GoldCastHead.Gold_Balance < 0 THEN tbl_GoldCastDetail1.Gold_Convert ELSE - tbl_GoldCastDetail1.Gold_Convert END AS Gold_Convert, 
                         CASE WHEN tbl_GoldCastHead.Gold_Balance < 0 THEN - tbl_GoldCastDetail1.Gold_Price ELSE tbl_GoldCastDetail1.Gold_Price END AS Gold_Price, tbl_GoldCastDetail1.Recieve_Labour, tbl_GoldCastHead.Gold_Balance, 
                         tbl_GoldCastHead.Amount_Balance, tbl_Product.Pro_ID, tbl_GoldCastDetail1.Description AS comments, tbl_GoldCastHead.transdate, tbl_Customer.Transdate AS Expr1
FROM            tbl_Customer INNER JOIN
                         tbl_GoldCastHead ON tbl_Customer.Cust_ID = tbl_GoldCastHead.Customer_ID INNER JOIN
                         tbl_GoldCastDetail1 ON tbl_GoldCastHead.Order_no = tbl_GoldCastDetail1.Order_No INNER JOIN
                         tbl_Product ON tbl_GoldCastDetail1.Pro_ID = tbl_Product.Pro_ID





