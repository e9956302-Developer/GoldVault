





CREATE VIEW [dbo].[RPT_LedgerSummary]
AS

SELECT     Order_no, Order_Date, Trans_Type, Customer_ID, Cust_Name, SUM(Cast_Weight) AS Cast_Weight, SUM(Net_weight) AS Net_weight, SUM(labour) AS labour, SUM(Recieve_Amount) 
                      AS Recieved_Amount, SUM(Recieve_Gold) AS Recieve_Gold, 
					  SUM(Amount_Paid) AS Amount_Paid, SUM(Gold_Paid) AS Gold_Paid, Pro_Name, transdate
FROM         RPT_LedgerView


GROUP BY Order_no, Order_Date, Trans_Type, Customer_ID, Cust_Name, Pro_Name, transdate


