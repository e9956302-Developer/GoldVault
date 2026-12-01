


CREATE VIEW [dbo].[RPT_GoldCashPayment]
AS
SELECT        tbl_GoldCashPayment.pk AS Order_no_orignal, 'PT-' + RIGHT('00000000' + CONVERT(varchar(10), tbl_GoldCashPayment.pk), 7) AS Order_no, tbl_GoldCashPayment.Cust_ID, tbl_Customer.Cust_Name, 
                         tbl_GoldCashPayment.payment_Date, tbl_GoldCashPayment.Gold_Rate, tbl_GoldCashPayment.conv_ID, tbl_GoldCashPayment.Gold_Convert, tbl_GoldCashPayment.Amount_Convert, tbl_GoldCashPayment.paid_Amount, 
                         tbl_GoldCashPayment.paid_Gold, tbl_GoldCashPayment.Comments, tbl_GoldCashPayment.pk, tbl_GoldCashPayment.Gold_Balance, tbl_GoldCashPayment.Amount_Balance, tbl_ConversionType.COnversion_Name, 
                         tbl_GoldCashPayment.amountForGold, tbl_GoldCashPayment.GoldForAmount, tbl_GoldCashPayment.paid_Gold2, tbl_GoldCashPayment.paid_Amount2, tbl_Customer.Cell, tbl_GoldCashPayment.transdate, 
                         tbl_Customer.Transdate AS Expr1
FROM            tbl_Customer INNER JOIN
                         tbl_GoldCashPayment ON tbl_Customer.Cust_ID = tbl_GoldCashPayment.Cust_ID INNER JOIN
                         tbl_ConversionType ON tbl_GoldCashPayment.conv_ID = tbl_ConversionType.conv_ID

