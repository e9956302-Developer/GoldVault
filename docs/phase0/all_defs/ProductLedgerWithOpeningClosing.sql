
-- =============================================
-- Author:		<Author,,Name>
-- Alter date: <Alter Date,,>
-- Description:	<Description,,>
-- =============================================
CREATE PROCEDURE [dbo].[ProductLedgerWithOpeningClosing] 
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

exec [openingClosingProduct] @fromDate,@toDate
----------------------------------------------

declare @sqlComn varchar(8000) = '   SELECT     RPT_ProductLedgerView.Order_no, RPT_ProductLedgerView.Order_Date, RPT_ProductLedgerView.Trans_Type, RPT_ProductLedgerView.Pro_ID, RPT_ProductLedgerView.Pro_Name, 
                      RPT_ProductLedgerView.Customer_ID, RPT_ProductLedgerView.Cust_Name, RPT_ProductLedgerView.no_of_Pieces, RPT_ProductLedgerView.Cast_Weight, OP_CL_Product.op_bal_Gold, 
                      OP_CL_Product.cl_bal_Gold, RPT_ProductLedgerView.wWeight, OP_CL_Product.cl_qty, OP_CL_Product.op_qty
FROM         RPT_ProductLedgerView INNER JOIN
                      OP_CL_Product ON RPT_ProductLedgerView.Pro_ID = OP_CL_Product.Pro_ID
WHERE RPT_ProductLedgerView.Order_Date >= ''' + convert(varchar, @fromDate)+ ''' AND RPT_ProductLedgerView.Order_Date <='''+ 
convert(varchar,@toDate) +''''
+ @cWhere + ' order by RPT_ProductLedgerView.Order_Date'

--print @sqlComn
execute(@sqlComn)

end

