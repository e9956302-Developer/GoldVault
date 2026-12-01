

-- =============================================
-- Author:		<Author,,Name>
-- Alter date: <Alter Date,,>
-- Description:	<Description,,>
-- =============================================
CREATE PROCEDURE [dbo].[customerBalance]
	-- Add the parameters for the stored procedure here
	 @cust_id int
AS
BEGIN
	-- SET NOCOUNT ON added to prevent extra result sets from
	-- interfering with SELECT statements.
	SET NOCOUNT ON;

    -- Insert statements for procedure here
	
	SELECT      (convert(varchar(50), convert(decimal(18,2),isnull(Gold_Balance,0))) + '0') as Gold_Balance, 
	
	(convert(varchar(50), convert(decimal(18,0),isnull(Amount_Balance,0))) + '') as Amount_Balance
FROM         tbl_Customer_Balance


	where Cust_ID = @cust_id
END


