-- =============================================
-- Author:		<Author,,Name>
-- Alter date: <Alter Date,,>
-- Description:	<Description,,>
-- =============================================
CREATE PROCEDURE [dbo].[openingClosingBalGoldCustomer] 
	-- Add the parameters for the stored procedure here
@fromDate datetime,
@toDate datetime 
AS
BEGIN
	-- SET NOCOUNT ON added to prevent extra result sets from
	-- interfering with SELECT statements.
	SET NOCOUNT ON;

    -- Insert statements for procedure here
	

--- Gold Cast ------

SELECT tbl_GoldCastHead.Order_Date,  case when tbl_GoldCastHead.Gold_Balance >= 0 then 
tbl_GoldCastDetail1.labour + tbl_GoldCastDetail1.Gold_Price - tbl_GoldCastDetail1.Recieve_Labour  
else tbl_GoldCastDetail1.labour - tbl_GoldCastDetail1.Gold_Price - tbl_GoldCastDetail1.Recieve_Labour  
end AS Amount, 
case when tbl_GoldCastHead.Gold_Balance >= 0 then 
               tbl_GoldCastDetail1.Net_weight - tbl_GoldCastDetail1.Gold_Convert - tbl_GoldCastDetail1.Recieve_Gold 
else tbl_GoldCastDetail1.Net_weight + tbl_GoldCastDetail1.Gold_Convert - tbl_GoldCastDetail1.Recieve_Gold 
end AS Gold, 
               tbl_GoldCastHead.Customer_ID
into ##cusTmp
FROM  tbl_GoldCastHead INNER JOIN
               tbl_GoldCastDetail1 ON tbl_GoldCastHead.Order_no = tbl_GoldCastDetail1.Order_No 
 
 union all
 
 --- Gold Cast  Jewellery ------
 
 
SELECT     tbl_GoldCastJewelleryHead.Order_Date, case when tbl_GoldCastJewelleryHead.Gold_Balance >= 0 then 
tbl_GoldCastJewellerydetail1.labour + tbl_GoldCastJewellerydetail1.Gold_Price - tbl_GoldCastJewellerydetail1.Recieve_Labour  
else tbl_GoldCastJewellerydetail1.labour - tbl_GoldCastJewellerydetail1.Gold_Price - tbl_GoldCastJewellerydetail1.Recieve_Labour  
end AS Amount, 
case when tbl_GoldCastJewelleryHead.Gold_Balance >= 0 then 
               tbl_GoldCastJewellerydetail1.Net_weight - tbl_GoldCastJewellerydetail1.Gold_Convert - tbl_GoldCastJewellerydetail1.Recieve_Gold 
else tbl_GoldCastJewellerydetail1.Net_weight + tbl_GoldCastJewellerydetail1.Gold_Convert - tbl_GoldCastJewellerydetail1.Recieve_Gold 
end AS Gold, 
               tbl_GoldCastJewelleryHead.Customer_ID   
FROM         tbl_GoldCastJewelleryHead INNER JOIN
                      tbl_GoldCastJewellerydetail1 ON tbl_GoldCastJewelleryHead.Order_no = tbl_GoldCastJewellerydetail1.Order_No
union all

--- Jewellery Order ------

SELECT     Order_Date,  remaining_Amount   as Amount,  
0 as Gold,Customer_ID FROM  tbl_JewelleryOrderHead 

union all


--- Jewellery Recive  ------

SELECT tbl_JewelleryReceiveHead.Order_Date,  case when tbl_JewelleryReceiveHead.Gold_Balance >= 0 then 
 -tbl_JewelleryReceivedetail.labour - tbl_JewelleryReceivedetail.Gold_Price - tbl_JewelleryReceivedetail.Paid_Labour  
else -tbl_JewelleryReceivedetail.labour + tbl_JewelleryReceivedetail.Gold_Price - tbl_JewelleryReceivedetail.Paid_Labour    
end AS Amount, 
case when tbl_JewelleryReceiveHead.Gold_Balance >= 0 then 
 -tbl_JewelleryReceivedetail.Net_weight + tbl_JewelleryReceivedetail.Gold_Convert + tbl_JewelleryReceivedetail.Paid_Gold 
else  -tbl_JewelleryReceivedetail.Net_weight - tbl_JewelleryReceivedetail.Gold_Convert + tbl_JewelleryReceivedetail.Paid_Gold 
end AS Gold, 
               tbl_JewelleryReceiveHead.Customer_ID               
FROM  tbl_JewelleryReceiveHead  INNER JOIN
 tbl_JewelleryReceivedetail ON tbl_JewelleryReceiveHead.Order_no = tbl_JewelleryReceivedetail.Order_No 
  where  tbl_JewelleryReceiveHead.saleReturn=0
  
union all

--- Sale Return  ------

SELECT tbl_JewelleryReceiveHead.Order_Date,  case when tbl_JewelleryReceiveHead.Gold_Balance >= 0 then 
 tbl_JewelleryReceivedetail.labour - tbl_JewelleryReceivedetail.Gold_Price + tbl_JewelleryReceivedetail.Paid_Labour  
else tbl_JewelleryReceivedetail.labour + tbl_JewelleryReceivedetail.Gold_Price + tbl_JewelleryReceivedetail.Paid_Labour    
end AS Amount, 
case when tbl_JewelleryReceiveHead.Gold_Balance >= 0 then 
                -tbl_JewelleryReceivedetail.Net_weight - tbl_JewelleryReceivedetail.Gold_Convert + tbl_JewelleryReceivedetail.Paid_Gold 
else  -tbl_JewelleryReceivedetail.Net_weight + tbl_JewelleryReceivedetail.Gold_Convert + tbl_JewelleryReceivedetail.Paid_Gold 
end AS Gold, 
               tbl_JewelleryReceiveHead.Customer_ID               
FROM  tbl_JewelleryReceiveHead  INNER JOIN
 tbl_JewelleryReceivedetail ON tbl_JewelleryReceiveHead.Order_no = tbl_JewelleryReceivedetail.Order_No 
 where  tbl_JewelleryReceiveHead.saleReturn=1
 
union all

--- GOld Cash Paid ------

SELECT  payment_Date as Order_Date,
--- Amount
case conv_ID
when 1 then paid_Amount + paid_Amount2
--- Gold to Amount
when 2 then 
case 
when Gold_Balance >= 0 then
	paid_Amount + paid_Amount2 + Amount_Convert
when Gold_Balance < 0 then
	paid_Amount + paid_Amount2 - Amount_Convert
end
--- Amount to Gold
when 3 then 
case 
when Amount_Balance >= 0 then
	paid_Amount + paid_Amount2 - Amount_Convert
when Amount_Balance < 0 then
	paid_Amount + paid_Amount2 + Amount_Convert
End
END as Amount, 


--Gold
case conv_ID
when 1 then paid_Gold + paid_Gold2
--- Gold to Amount
when 2 then 
case
when Gold_Balance>=0 then 
	paid_Gold + paid_Gold2 - Gold_Convert
when Gold_Balance < 0 then 
	paid_Gold + paid_Gold2 + Gold_Convert
end

when 3 then 
case 
when Amount_Balance >= 0 then
	paid_Gold + paid_Gold2 + Gold_Convert
when Amount_Balance < 0 then
	paid_Gold + paid_Gold2 - Gold_Convert
end
END as Gold,

Cust_ID as Customer_ID
FROM   dbo.tbl_GoldCashPayment 


union all


--- GOld Cash recived ------

SELECT  receive_Date as Order_Date,
case conv_ID
when 1 then -Recv_Amount - Recv_Amount2
--Gold to Amount
when 2 then 
case 
when Gold_Balance >= 0 then
-Recv_Amount - Recv_Amount2 + Amount_Convert
when Gold_Balance < 0 then
-Recv_Amount - Recv_Amount2 - Amount_Convert
end
--Amount to Gold
when 3 then 

case 
when Amount_Balance >= 0 then
-Recv_Amount - Recv_Amount2 - Amount_Convert
when Amount_Balance < 0 then
-Recv_Amount - Recv_Amount2 + Amount_Convert
end
END as Amount, 

case conv_ID
when 1 then -Recv_Gold - Recv_Gold2
--Gold to Amount
when 2 then 
case 
when Gold_Balance >= 0 then
	-Recv_Gold - Recv_Gold2 - Gold_Convert
when Gold_Balance < 0 then
	-Recv_Gold - Recv_Gold2 + Gold_Convert
end
--Amount to Gold
when 3 then 
case
when Amount_Balance >= 0 then
	-Recv_Gold - Recv_Gold2 + Gold_Convert
when Amount_Balance < 0 then
	-Recv_Gold - Recv_Gold2 - Gold_Convert
end
END as Gold,
Cust_ID as Customer_ID
FROM   dbo.tbl_GoldCashReceive


---- ### Closing Opening balance n Gold ###### ------

select amount as Opening_Amount,Gold as Opening_Gold, 0 as Closing_Amount,0 as Closing_Gold ,Customer_ID
into ##finalCustTmp
from ##cusTmp 
where order_date < @fromDate and  Customer_ID > 0



union all

select 0 as Opening_Amount,0 as Opening_Gold, amount as Closing_Amount,Gold as Closing_Gold,Customer_ID from ##cusTmp
where order_date <= @toDate and  Customer_ID > 0



delete from latest_OP_CL_Customer
insert into latest_OP_CL_Customer([op_bal_Amount],[op_bal_Gold],[cl_bal_Amount],[cl_bal_Gold],Customer_ID)
select sum(Opening_Amount) as [op_bal_Amount] ,sum(Opening_Gold) as op_bal_Gold , 
sum(Closing_Amount) as cl_bal_Amount,SUM(Closing_Gold) as cl_bal_Gold, Customer_ID
from ##finalCustTmp

group by Customer_ID


drop table ##cusTmp
drop table ##finalCustTmp

END
