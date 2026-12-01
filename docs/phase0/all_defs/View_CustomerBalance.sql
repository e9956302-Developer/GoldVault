





CREATE VIEW [dbo].[View_CustomerBalance]
AS
SELECT        tbl_Customer.Cust_ID, tbl_Customer.Cust_Name, ROUND(tbl_Customer_Balance.Gold_Balance, 3) AS Gold_Balance, tbl_Customer_Balance.Amount_Balance, tbl_Customer.Cell, tbl_Customer.Address, tbl_Customer.City, 
                         tbl_Customer.Transdate
FROM            tbl_Customer INNER JOIN
                         tbl_Customer_Balance ON tbl_Customer.Cust_ID = tbl_Customer_Balance.Cust_ID






