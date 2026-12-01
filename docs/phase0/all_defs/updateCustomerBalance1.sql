-- =============================================
-- Author:		<Author,,Name>
-- Alter date: <Alter Date,,>
-- Description:	<Description,,>
-- =============================================
CREATE Procedure [dbo].[updateCustomerBalance1]
   
 @Gold_Rate float,  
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


if @convDirection='G'

Update  [dbo].[tbl_Customer_Balance]
    Set
          [Gold_Balance] = @Gold_Balance,
    [Amount_Balance] = @Amount_Balance
    
 WHERE [Cust_ID] = @Cust_ID 

else if
@convDirection='A'
Update  [dbo].[tbl_Customer_Balance]
    Set
          [Gold_Balance] =  @Gold_Balance,
    [Amount_Balance] =  @Amount_Balance
    
 WHERE [Cust_ID] = @Cust_ID

END
