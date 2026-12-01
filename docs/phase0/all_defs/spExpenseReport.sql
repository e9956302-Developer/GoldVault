



-- =============================================
-- Author:		<Author,,Name>
-- Alter date: <Alter Date,,>
-- Description:	<Description,,>
-- =============================================
CREATE PROCEDURE [dbo].[spExpenseReport] 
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


----------------------------------------------
declare @sqlComn varchar(1000) = 'SELECT     Exp_Id, Exp_Date, Expense_Name, Amount,gold, Exp_Desc
FROM         tbl_expenseDetails inner join tbl_Expense on tbl_expenseDetails.Expense_ID = tbl_Expense.Expense_ID
 where Exp_Date>= ''' +  convert(varchar, @fromDate) + ''' 
and Exp_Date <= ''' +  convert(varchar, @toDate) + '''' +
+ @cWhere + ' order by Exp_Date '

execute(@sqlComn)
--print(@sqlComn)

END


