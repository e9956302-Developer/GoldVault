


CREATE VIEW [dbo].[View_CustomerList]
AS
SELECT     CONVERT(varchar, tbl_Customer.Cust_ID) + '  - ' + tbl_Customer.Cust_Name AS CustomerList, tbl_Customer.Cust_ID, tbl_Customer_Type.Cust_Type
FROM         tbl_Customer INNER JOIN
                      tbl_Customer_Type ON tbl_Customer.cust_type = tbl_Customer_Type.type_ID



