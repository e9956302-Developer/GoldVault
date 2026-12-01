

-- =============================================
-- Author:		<Author,,Name>
-- Alter date: <Alter Date,,>
-- Description:	<Description,,>
-- =============================================
CREATE PROCEDURE [dbo].[CustomerLedgerWithOpeningClosing] 
	-- Add the parameters for the stored procedure here
@fromDate datetime,
@toDate datetime ,
@cWhere varchar(8000)

AS
BEGIN
	-- SET NOCOUNT ON added to prevent extra result sets from
	-- interfering with SELECT statements.
	SET NOCOUNT ON;

--@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@

exec [openingClosingBalGoldCustomer] @fromDate,@toDate
----------------------------------------------

declare @sqlComn varchar(5000) = 'SELECT        ISNULL(RPT_LedgerView_CustomerRPT.Order_no, '''') AS Order_no, RPT_LedgerView_CustomerRPT.Order_Date, RPT_LedgerView_CustomerRPT.Trans_Type, RPT_LedgerView_CustomerRPT.Customer_ID, 
                         RPT_LedgerView_CustomerRPT.Cust_Name, RPT_LedgerView_CustomerRPT.Pro_Name, RPT_LedgerView_CustomerRPT.Cast_Weight, RPT_LedgerView_CustomerRPT.Net_weight, RPT_LedgerView_CustomerRPT.Gold_Rate, 
                         RPT_LedgerView_CustomerRPT.labour, RPT_LedgerView_CustomerRPT.Recieve_Gold, RPT_LedgerView_CustomerRPT.Recieve_Amount, RPT_LedgerView_CustomerRPT.Amount_Paid, 
                         RPT_LedgerView_CustomerRPT.Gold_Paid, RPT_LedgerView_CustomerRPT.Mul_Factor, 
                         RPT_LedgerView_CustomerRPT.Amount_convert - RPT_LedgerView_CustomerRPT.discount + RPT_LedgerView_CustomerRPT.otherAmount AS Amount_Convert, RPT_LedgerView_CustomerRPT.Gold_Convert, 
                         RPT_LedgerView_CustomerRPT.transdate, RPT_LedgerView_CustomerRPT.comments, latest_OP_CL_Customer.op_bal_Amount, latest_OP_CL_Customer.op_bal_Gold, latest_OP_CL_Customer.cl_bal_Amount, 
                         latest_OP_CL_Customer.cl_bal_Gold, RPT_LedgerView_CustomerRPT.Cell, tbl_Customer.City
FROM            RPT_LedgerView_CustomerRPT INNER JOIN
                         latest_OP_CL_Customer ON RPT_LedgerView_CustomerRPT.Customer_ID = latest_OP_CL_Customer.Customer_ID INNER JOIN
                         tbl_Customer ON latest_OP_CL_Customer.Customer_ID = tbl_Customer.Cust_ID
               
WHERE RPT_LedgerView_CustomerRPT.Order_Date >= ''' + convert(varchar, @fromDate)+ ''' AND RPT_LedgerView_CustomerRPT.Order_Date <='''+ 
convert(varchar,@toDate) +''''
+ @cWhere + ' order by RPT_LedgerView_CustomerRPT.Order_Date,RPT_LedgerView_CustomerRPT.transdate,
RPT_LedgerView_CustomerRPT.Customer_ID asc'

--print @sqlComn
execute(@sqlComn)




end


