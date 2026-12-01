


-- =============================================
-- Author:		<Author,,Name>
-- Alter date: <Alter Date,,>
-- Description:	<Description,,>
-- =============================================
create PROCEDURE [dbo].[customerBalanceReport]
	-- Add the parameters for the stored procedure here
	 @cust_id int
AS
BEGIN
	-- SET NOCOUNT ON added to prevent extra result sets from
	-- interfering with SELECT statements.
	SET NOCOUNT ON;

    -- Insert statements for procedure here
	
SELECT     CONVERT(varchar(50), CONVERT(decimal(18, 2), ISNULL(tbl_Customer_Balance.Gold_Balance, 0))) + '0' AS Gold_Balance, CONVERT(varchar(50), CONVERT(decimal(18, 0), 
                      ISNULL(tbl_Customer_Balance.Amount_Balance, 0))) + '' AS Amount_Balance, tbl_Customer.Cust_ID, tbl_Customer.Cust_Name, tbl_Customer.Cell, tbl_Customer.Address, tbl_Customer.City
FROM         tbl_Customer_Balance INNER JOIN
                      tbl_Customer ON tbl_Customer_Balance.Cust_ID = tbl_Customer.Cust_ID


	where tbl_Customer_Balance.Cust_ID = @cust_id
END



