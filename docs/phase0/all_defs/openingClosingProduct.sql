-- =============================================
-- Author:		<Author,,Name>
-- Alter date: <Alter Date,,>
-- Description:	<Description,,>
-- =============================================
CREATE PROCEDURE [dbo].[openingClosingProduct] 
	-- Add the parameters for the stored procedure here
@fromDate datetime,
@toDate datetime 
AS
BEGIN
	-- SET NOCOUNT ON added to prevent extra result sets from
	-- interfering with SELECT statements.
	SET NOCOUNT ON;

    -- Insert statements for procedure here
	


SELECT tbl_GoldCastHead.Order_Date, 0 as no_of_pieces,   - tbl_GoldCastDetail1.Cast_Weight AS Gold, 
tbl_GoldCastDetail1.Pro_ID
into ##productTmp
FROM  tbl_GoldCastHead INNER JOIN
               tbl_GoldCastDetail1 ON tbl_GoldCastHead.Order_no = tbl_GoldCastDetail1.Order_No 
 
 
union all
 
SELECT     Order_Date, - tbl_GoldCastJewellerydetail1.no_of_Pieces,  - tbl_GoldCastJewellerydetail1.Cast_Weight as Gold,
 tbl_GoldCastJewellerydetail1.Pro_ID
FROM  tbl_GoldCastJewelleryHead INNER JOIN
tbl_GoldCastJewellerydetail1 ON tbl_GoldCastJewelleryHead.Order_no = tbl_GoldCastJewellerydetail1.Order_No 

union all

SELECT     Order_Date,- tbl_JewelleryOrderdetail.No_Of_Pieces ,  -tbl_JewelleryOrderdetail.Item_Weight as Gold, 
tbl_JewelleryOrderdetail.Pro_ID

 FROM  tbl_JewelleryOrderHead inner join tbl_JewelleryOrderdetail 
on tbl_JewelleryOrderHead.Order_no = tbl_JewelleryOrderdetail.Order_No

union all

SELECT Order_Date,  tbl_JewelleryReceivedetail.no_of_Pieces,
 tbl_JewelleryReceivedetail.Cast_Weight as Gold,  tbl_JewelleryReceivedetail.Pro_ID              

FROM  tbl_JewelleryReceiveHead  INNER JOIN
 tbl_JewelleryReceivedetail ON tbl_JewelleryReceiveHead.Order_no = tbl_JewelleryReceivedetail.Order_No 
 

------ ### Closing Opening balance n Gold ###### ------

select Gold as Opening_Gold,  no_of_Pieces as op_Qty,  0 as Closing_Gold,0 as cl_Qty ,Pro_ID
into ##finalProductTmp
from ##productTmp 
where order_date < @fromDate 



union all

select 0 as Opening_Gold,0 as op_qty, Gold as Closing_Gold,no_of_Pieces as cl_Qty,Pro_ID 
from ##productTmp 
where order_date <= @toDate 



delete from OP_CL_Product
insert into OP_CL_Product([op_bal_Gold],op_Qty,[cl_bal_Gold],cl_Qty,Pro_ID)
select sum(Opening_Gold),SUM(op_Qty) ,SUM(Closing_Gold),SUM(cl_Qty),Pro_ID
from ##finalProductTmp

group by Pro_ID





drop table ##productTmp
drop table ##finalProductTmp

END
