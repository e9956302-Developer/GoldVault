-- =============================================
-- Author:		<Author,,Name>
-- Alter date: <Alter Date,,>
-- Description:	<Description,,>
-- =============================================
CREATE PROCEDURE [dbo].[DailyReportWithOpeningClosing] 
	-- Add the parameters for the stored procedure here
@fromDate datetime,
@toDate datetime 

AS
BEGIN
	-- SET NOCOUNT ON added to prevent extra result sets from
	-- interfering with SELECT statements.
	SET NOCOUNT ON;

declare @newfromDate datetime = (SELECT DATEADD(day,-1,@fromDate))

---@@@@@@ Setting Opening Closing table first @@@@@@@@@
exec [openingClosingBalGold] @fromDate,@toDate
--@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@

SELECT        @fromDate AS Expr1, @toDate AS Expr2, ISNULL(RPT_LedgerSummary.Order_no, '') AS Order_no, RPT_LedgerSummary.Order_Date, RPT_LedgerSummary.Trans_Type, isnull (RPT_LedgerSummary.Customer_ID, '-1') as Customer_ID, 
                        ISNULL( RPT_LedgerSummary.Cust_Name, 'Expenses') as Cust_Name, RPT_LedgerSummary.Cast_Weight, RPT_LedgerSummary.Net_weight, RPT_LedgerSummary.labour, RPT_LedgerSummary.Recieved_Amount, RPT_LedgerSummary.Recieve_Gold, 
                         RPT_LedgerSummary.Amount_Paid, RPT_LedgerSummary.Gold_Paid, latest_OP_CL.op_bal_Amount, latest_OP_CL.op_bal_Gold, latest_OP_CL.cl_bal_Amount, latest_OP_CL.cl_bal_Gold, tbl_Customer.Transdate, 
                         RPT_LedgerSummary.Pro_Name, RPT_LedgerSummary.Transdate
FROM            RPT_LedgerSummary Left outer JOIN
                         tbl_Customer ON RPT_LedgerSummary.Customer_ID = tbl_Customer.Cust_ID CROSS JOIN
                         latest_OP_CL
WHERE        (RPT_LedgerSummary.Order_Date >= @fromDate) AND (RPT_LedgerSummary.Order_Date <= @toDate)


end

