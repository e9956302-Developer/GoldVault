





CREATE VIEW [dbo].[transdate_AllTrans]
AS

SELECT transdate,Customer_ID FROM dbo.tbl_GoldCastHead
union all
SELECT transdate,Customer_ID FROM dbo.tbl_GoldCastJewelleryHead 
union all
SELECT transdate,Customer_ID FROM dbo.tbl_JewelleryOrderHead  
union all
SELECT transdate,Customer_ID FROM dbo.tbl_JewelleryReceiveHead
union all
SELECT transdate,Cust_ID FROM dbo.tbl_GoldCashReceive  
union all
SELECT transdate,Cust_ID FROM dbo.tbl_GoldCashPayment  
union all
SELECT transdate,Customer_ID FROM dbo.tbl_JewelleryOrderHead 

