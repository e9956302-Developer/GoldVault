-- =============================================
-- Author:		<Author,,Name>
-- Alter date: <Alter Date,,>
-- Description:	<Description,,>
-- =============================================
CREATE Procedure [dbo].[updateCustomerBalance]
   
@Gold_Balance float,
@Amount_Balance float,
@Cust_ID int,
@convDirection char(1)

AS 
BEGIN
	-- SET NOCOUNT ON added to prevent extra result sets from
	-- interfering with SELECT statements.
	SET NOCOUNT ON;


    -- Insert statements for trigger here
declare @old_Gold float = (SELECT [Gold_Balance] FROM [dbo].[tbl_Customer_Balance] where [Cust_ID] = @Cust_ID )
declare @old_amount float = (SELECT [Amount_Balance] FROM [dbo].[tbl_Customer_Balance] where [Cust_ID] = @Cust_ID)


if @convDirection='G'

Update  [dbo].[tbl_Customer_Balance]
    Set
          [Gold_Balance] = @old_Gold - @Gold_Balance,
    [Amount_Balance] = @old_amount + @Amount_Balance
 WHERE [Cust_ID] = @Cust_ID 

else if
@convDirection='A'
Update  [dbo].[tbl_Customer_Balance]
    Set
          [Gold_Balance] = @old_Gold + @Gold_Balance,
    [Amount_Balance] = @old_amount - @Amount_Balance
 WHERE [Cust_ID] = @Cust_ID

END
