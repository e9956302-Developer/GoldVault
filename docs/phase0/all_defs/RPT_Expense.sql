








CREATE VIEW [dbo].[RPT_Expense]
AS


SELECT        tbl_expenseDetails.Exp_Id AS Order_no_orignal, 'EX-' + RIGHT('00000000' + CONVERT(varchar(10), tbl_expenseDetails.Exp_Id), 7) AS Order_no, tbl_expenseDetails.Exp_Date AS Order_Date, 'EX' AS Trans_Type, 
                         - 1 AS Customer_ID, tbl_Expense.Expense_Name AS Cust_Name, 'xxxx-xxxxxxx' AS Cell, tbl_expenseDetails.Exp_Desc AS Pro_Name, 0 AS Cast_Weight, 0 AS no_of_Pieces, 0 AS Waste, 0 AS Impurity, 0 AS Polish, 0 AS Mul_Factor, 
                         0 AS Net_weight, 0 AS labour, 0 AS Gold_Rate, 0 AS Recieve_Amount, 0 AS Recieve_Gold, tbl_expenseDetails.Amount AS Amount_Paid, tbl_expenseDetails.gold AS Gold_Paid, 0 AS Amount_convert, 0 AS Gold_Convert, 
                         0 AS Gold_Price, 0 AS Recieve_Labour, 0 AS Gold_Balance, 0 AS Amount_Balance, 'Nil' AS comments, tbl_Expense.transdate
FROM            tbl_Expense INNER JOIN
                         tbl_expenseDetails ON tbl_Expense.Expense_ID = tbl_expenseDetails.Expense_ID













