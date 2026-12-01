



CREATE VIEW [dbo].[View_Expsense_Paid_Received]
AS
--SELECT order_Date, 0 as [Recieved_Amount] ,0 as [Recieve_Gold],0 as [Amount_Paid],0 as [Gold_Paid],[Amount_Paid] as ExpenseAmount ,[Gold_Paid] as ExpenseGold  FROM [dbo].[RPT_ExpenseSummary]

--union all


SELECT order_Date,[Recieved_Amount],[Recieve_Gold],[Amount_Paid],[Gold_Paid],0 as ExpenseAmount ,0 as ExpenseGold   FROM [RPT_LedgerSummary]




