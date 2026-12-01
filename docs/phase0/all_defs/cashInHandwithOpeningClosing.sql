
-- =============================================
-- Author:		<Author,,Name>
-- Alter date: <Alter Date,,>
-- Description:	<Description,,>
-- =============================================
CREATE PROCEDURE [dbo].[cashInHandwithOpeningClosing] 
	-- Add the parameters for the stored procedure here
@fromDate datetime,
@toDate datetime 

AS
BEGIN
	-- SET NOCOUNT ON added to prevent extra result sets from
	-- interfering with SELECT statements.
	SET NOCOUNT ON;

declare @newfromDate datetime = (SELECT DATEADD(day,-1,@fromDate))

---------@@@@@@@@@@ Setting Opening Closing table first @@@@@@@@@---------

exec [openingClosingBalGold] @fromDate,@toDate

---------@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@---------

SELECT     sum(View_Expsense_Paid_Received.Recieved_Amount) as Recieved_Amount, sum(View_Expsense_Paid_Received.Recieve_Gold) as Recieve_Gold, 
                      sum(View_Expsense_Paid_Received.Amount_Paid) as Amount_Paid, sum(View_Expsense_Paid_Received.Gold_Paid) as Gold_Paid, 
                      sum(View_Expsense_Paid_Received.ExpenseAmount) as ExpenseAmount, sum(View_Expsense_Paid_Received.ExpenseGold) as ExpenseGold, 
                      latest_OP_CL.op_bal_Amount, latest_OP_CL.op_bal_Gold, latest_OP_CL.cl_bal_Amount, latest_OP_CL.cl_bal_Gold
FROM         View_Expsense_Paid_Received CROSS JOIN
                      latest_OP_CL                  
where [Order_Date] >= @fromDate and [Order_Date] <= @toDate

group by latest_OP_CL.op_bal_Amount, latest_OP_CL.op_bal_Gold, latest_OP_CL.cl_bal_Amount, latest_OP_CL.cl_bal_Gold

end

