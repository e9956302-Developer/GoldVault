


CREATE VIEW [dbo].[View_GoldCashPayment]
AS
SELECT        tbl_GoldCashPayment.Cust_ID, tbl_Customer.Cust_Name, tbl_GoldCashPayment.payment_Date, tbl_GoldCashPayment.Gold_Rate, tbl_GoldCashPayment.conv_ID, tbl_GoldCashPayment.Gold_Convert, 
                         tbl_GoldCashPayment.Amount_Convert, tbl_GoldCashPayment.paid_Amount, tbl_GoldCashPayment.paid_Gold, tbl_GoldCashPayment.amountForGold, tbl_GoldCashPayment.GoldForAmount, tbl_GoldCashPayment.Comments, 
                         tbl_GoldCashPayment.pk, tbl_GoldCashPayment.paid_Gold2, tbl_GoldCashPayment.paid_Amount2, tbl_GoldCashPayment.transdate
FROM            tbl_Customer INNER JOIN
                         tbl_GoldCashPayment ON tbl_Customer.Cust_ID = tbl_GoldCashPayment.Cust_ID

