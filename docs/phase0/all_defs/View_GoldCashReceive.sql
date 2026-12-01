




CREATE VIEW [dbo].[View_GoldCashReceive]
AS
SELECT        tbl_GoldCashReceive.Cust_ID, tbl_Customer.Cust_Name, tbl_GoldCashReceive.receive_Date, tbl_GoldCashReceive.Gold_Rate, tbl_GoldCashReceive.conv_ID, tbl_GoldCashReceive.Gold_Convert, 
                         tbl_GoldCashReceive.Amount_Convert, tbl_GoldCashReceive.Recv_Gold, tbl_GoldCashReceive.Recv_Amount, tbl_GoldCashReceive.Recv_Gold2, tbl_GoldCashReceive.Recv_Amount2, tbl_GoldCashReceive.amountForGold, 
                         tbl_GoldCashReceive.GoldForAmount, tbl_GoldCashReceive.Comments, tbl_GoldCashReceive.pk, tbl_GoldCashReceive.Gold_Balance, tbl_GoldCashReceive.Amount_Balance, tbl_GoldCashReceive.transdate
FROM            tbl_Customer INNER JOIN
                         tbl_GoldCashReceive ON tbl_Customer.Cust_ID = tbl_GoldCashReceive.Cust_ID

