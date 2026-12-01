-- =============================================
-- Author:		<Author,,Name>
-- Alter date: <Alter Date,,>
-- Description:	<Description,,>
-- =============================================
CREATE PROCEDURE [dbo].[openingClosingBalGold] 
	-- Add the parameters for the stored procedure here
@fromDate datetime,
@toDate datetime 
AS
BEGIN
	-- SET NOCOUNT ON added to prevent extra result sets from
	-- interfering with SELECT statements.
	SET NOCOUNT ON;

    -- Insert statements for procedure here

	 --- Gold Cast  ------
 
	
SELECT tbl_GoldCastHead.Order_Date, tbl_GoldCastDetail1.Recieve_Amount + tbl_GoldCastDetail1.Recieve_Labour   AS Amount, 
case when tbl_GoldCastDetail1.Recieve_Amount>0 then 0 else tbl_GoldCastDetail1.Recieve_Gold  end AS Gold
into #tmp
FROM  tbl_GoldCastHead INNER JOIN
               tbl_GoldCastDetail1 ON tbl_GoldCastHead.Order_no = tbl_GoldCastDetail1.Order_No 
 
 union all
 
 --- Gold Cast  Jewellery ------
 
 
SELECT     tbl_GoldCastJewelleryHead.Order_Date, tbl_GoldCastJewellerydetail1.Recieve_Amount + tbl_GoldCastJewellerydetail1.Recieve_Labour  AS Amount, 
case when tbl_GoldCastJewellerydetail1.Recieve_Amount>0 then 0 else tbl_GoldCastJewellerydetail1.Recieve_Gold  end AS Gold

FROM         tbl_GoldCastJewelleryHead INNER JOIN
                      tbl_GoldCastJewellerydetail1 ON tbl_GoldCastJewelleryHead.Order_no = tbl_GoldCastJewellerydetail1.Order_No

union all

--- Jewellery Order ------


SELECT     Order_Date,  Receive_amount   as Amount, 0 as Gold FROM  tbl_JewelleryOrderHead 

union all


--- Jewellery Recive / Sale Return  ------

SELECT tbl_JewelleryReceiveHead.Order_Date,   -tbl_JewelleryReceivedetail.Paid_Amount - tbl_JewelleryReceivedetail.Paid_Labour AS Amount, 
case when tbl_JewelleryReceivedetail.Paid_Amount>0 then 0 else -tbl_JewelleryReceivedetail.Paid_Gold   end AS Gold              
FROM  tbl_JewelleryReceiveHead  INNER JOIN
 tbl_JewelleryReceivedetail ON tbl_JewelleryReceiveHead.Order_no = tbl_JewelleryReceivedetail.Order_No 
  
 
union all

--- GOld Cash Paid ------
SELECT  payment_Date as Order_Date,
case 
	when GoldForAmount = 0 then -paid_Amount - amountForGold - paid_Amount2 
	else -paid_Amount - amountForGold end
	as Amount, 
case 
	when amountForGold = 0 then - paid_Gold - GoldForAmount - paid_Gold2 
	else - paid_Gold - GoldForAmount end
as Gold
 FROM   dbo.tbl_GoldCashPayment 

union all


--- GOld Cash recived ------

SELECT  receive_Date as Order_Date,

case 
	when GoldForAmount = 0 then  Recv_Amount + amountForGold + Recv_Amount2 
	else Recv_Amount + amountForGold end
as Amount, 

case when amountForGold = 0 then  Recv_Gold + GoldForAmount + Recv_Gold2 
     else Recv_Gold + GoldForAmount end
as Gold
 FROM   dbo.tbl_GoldCashReceive

union all

------ Gold Cash Expense -----------

SELECT  Exp_Date as Order_Date,
-Amount as Amount, 
- Gold  as Gold
 FROM   tbl_expenseDetails 
 
 
 

---- ### Closing Opening balance n Gold ###### ------

select amount as Opening_Amount,Gold as Opening_Gold, 0 as Closing_Amount,0 as Closing_Gold 
into #finalTmp
from #tmp 
where order_date < @fromDate 



union all

select 0 as Opening_Amount,0 as Opening_Gold, amount as Closing_Amount,Gold as Closing_Gold 
from #tmp
where order_date <= @toDate


delete from latest_OP_CL
insert into latest_OP_CL([op_bal_Amount],[op_bal_Gold],[cl_bal_Amount],[cl_bal_Gold])
select sum(Opening_Amount) ,sum(Opening_Gold) , 
sum(Closing_Amount),SUM(Closing_Gold) 
from #finalTmp


drop table #tmp
drop table #finalTmp


END
