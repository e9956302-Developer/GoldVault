-- =============================================
-- Author:		<Author,,Name>
-- Alter date: <Alter Date,,>
-- Description:	<Description,,>
-- =============================================
CREATE Procedure [dbo].[updateJewelleryReceiveConvert]
   
 @Gold_Rate float,  
@Paid_Amount float,
@Paid_Gold float,
@Gold_Convert float,
@Gold_Price float,
@Cust_ID int,
@convDirection char(1)

AS 
BEGIN
	-- SET NOCOUNT ON added to prevent extra result sets from
	-- interfering with SELECT statements.
	SET NOCOUNT ON;


    -- Insert statements for trigger here


if @convDirection='G'

Update  [dbo].[tbl_JewelleryRecieveConvert]
    Set
          [Paid_Amount] = @Paid_Amount,
    [Paid_Gold] = @Paid_Gold,
    [Gold_Convert] = @Gold_Convert,
    [Gold_Price] = @Gold_Price,
    [Gold_Rate] = @Gold_Rate
 WHERE [Cust_ID] = @Cust_ID 

else if
@convDirection='A'
Update  [dbo].[tbl_JewelleryRecieveConvert]
    Set
          [Paid_Amount] = @Paid_Amount,
    [Paid_Gold] = @Paid_Gold,
    [Gold_Convert] = @Gold_Convert,
    [Gold_Price] = @Gold_Price,
    [Gold_Rate] = @Gold_Rate
 WHERE [Cust_ID] = @Cust_ID 

END
