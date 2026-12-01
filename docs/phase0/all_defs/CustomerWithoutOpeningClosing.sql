-- =============================================
-- Author:		<Author,,Name>
-- Alter date: <Alter Date,,>
-- Description:	<Description,,>
-- =============================================
CREATE PROCEDURE [dbo].[CustomerWithoutOpeningClosing] 
	-- Add the parameters for the stored procedure here
@fromDate datetime,
@toDate datetime ,
@cWhere varchar(200)

AS
BEGIN
	-- SET NOCOUNT ON added to prevent extra result sets from
	-- interfering with SELECT statements.
	SET NOCOUNT ON;

--@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@

SELECT     ISNULL(Order_no, '') AS Order_no, Order_Date, Trans_Type, Customer_ID, Cust_Name, Cast_Weight, Net_weight, labour, Recieve_Gold, Recieve_Amount, Amount_Paid, Gold_Paid, Mul_Factor, 
                      Gold_Convert
FROM         RPT_LedgerView                
where [Order_Date] >= @fromDate and [Order_Date] <= @toDate



end
