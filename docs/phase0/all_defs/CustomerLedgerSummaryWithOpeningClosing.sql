
-- =============================================
-- Author:		<Author,,Name>
-- Alter date: <Alter Date,,>
-- Description:	<Description,,>
-- =============================================
CREATE PROCEDURE [dbo].[CustomerLedgerSummaryWithOpeningClosing] 
	-- Add the parameters for the stored procedure here
@fromDate datetime,
@toDate datetime ,
@cWhere varchar(2000)

AS
BEGIN
	-- SET NOCOUNT ON added to prevent extra result sets from
	-- interfering with SELECT statements.
	SET NOCOUNT ON;

--@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@

exec [openingClosingBalGoldCustomer] @fromDate,@toDate
----------------------------------------------

declare @sqlComn varchar(max) = 'SELECT ISNULL(RPT_LedgerView_CustomerRPT.Order_no, '''') AS Order_no, 
RPT_LedgerView_CustomerRPT.Order_Date, RPT_LedgerView_CustomerRPT.Trans_Type,RPT_LedgerView_CustomerRPT.Customer_ID, RPT_LedgerView_CustomerRPT.Cust_Name,
 sum(RPT_LedgerView_CustomerRPT.Cast_Weight) as Cast_Weight, 
               sum(RPT_LedgerView_CustomerRPT.Net_weight) as Net_weight , sum(RPT_LedgerView_CustomerRPT.labour) as labour, 
               sum(RPT_LedgerView_CustomerRPT.Recieve_Gold) as Recieve_Gold, 
               case when RPT_LedgerView_CustomerRPT.Trans_Type = ''JO'' then
               sum(RPT_LedgerView_CustomerRPT.Recieve_Amount)/COUNT(*) else sum(RPT_LedgerView_CustomerRPT.Recieve_Amount) end as Recieve_Amount, 
               sum(RPT_LedgerView_CustomerRPT.Amount_Paid) as Amount_Paid , sum(RPT_LedgerView_CustomerRPT.Gold_Paid) as Gold_Paid, 
               sum(RPT_LedgerView_CustomerRPT.Mul_Factor) as Mul_Factor, 
               (sum(RPT_LedgerView_CustomerRPT.Amount_Convert) - RPT_LedgerView_CustomerRPT.discount + RPT_LedgerView_CustomerRPT.otheramount) as Amount_Convert,
               sum(RPT_LedgerView_CustomerRPT.Gold_Convert) as Gold_Convert, 
               RPT_LedgerView_CustomerRPT.transdate,
               latest_OP_CL_Customer.op_bal_Amount, latest_OP_CL_Customer.op_bal_Gold, 
               latest_OP_CL_Customer.cl_bal_Amount, 
               latest_OP_CL_Customer.cl_bal_Gold, tbl_Customer.Cell, tbl_Customer.City
FROM         RPT_LedgerView_CustomerRPT INNER JOIN
                      latest_OP_CL_Customer ON RPT_LedgerView_CustomerRPT.Customer_ID = latest_OP_CL_Customer.Customer_ID INNER JOIN
                      tbl_Customer ON latest_OP_CL_Customer.Customer_ID = tbl_Customer.Cust_ID
                      
WHERE RPT_LedgerView_CustomerRPT.Order_Date >= ''' + convert(varchar, @fromDate)+ ''' AND RPT_LedgerView_CustomerRPT.Order_Date <='''+ 
convert(varchar,@toDate) +''''
+ @cWhere + '  

GROUP BY RPT_LedgerView_CustomerRPT.Order_no, RPT_LedgerView_CustomerRPT.Order_Date, RPT_LedgerView_CustomerRPT.Trans_Type, 
                      RPT_LedgerView_CustomerRPT.Customer_ID, RPT_LedgerView_CustomerRPT.Cust_Name, RPT_LedgerView_CustomerRPT.transdate, 
                      latest_OP_CL_Customer.op_bal_Amount, latest_OP_CL_Customer.op_bal_Gold, latest_OP_CL_Customer.cl_bal_Amount, latest_OP_CL_Customer.cl_bal_Gold, 
                      RPT_LedgerView_CustomerRPT.discount, RPT_LedgerView_CustomerRPT.otherAmount, tbl_Customer.Cell, tbl_Customer.City
               
order by RPT_LedgerView_CustomerRPT.Order_Date,RPT_LedgerView_CustomerRPT.transdate,RPT_LedgerView_CustomerRPT.Customer_ID asc'

--print @sqlComn
execute(@sqlComn)




end




