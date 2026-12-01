-- =============================================
-- Author:		<Author,,Name>
-- Alter date: <Alter Date,,>
-- Description:	<Description,,>
-- =============================================
CREATE Procedure [dbo].[updateConversian]
   
@Gold_Balance float,
@Amount_Balance float,
@Cust_ID int,
@Gold_Rate float,

@convDirection char(1)

AS 
BEGIN
	-- SET NOCOUNT ON added to prevent extra result sets from
	-- interfering with SELECT statements.
	SET NOCOUNT ON;


    -- Insert statements for trigger here
declare @old_Gold float = (SELECT [Gold_Balance] FROM [dbo].[tbl_Customer_Balance] where [Cust_ID] = @Cust_ID )
declare @old_amount float = (SELECT [Amount_Balance] FROM [dbo].[tbl_Customer_Balance] where [Cust_ID] = @Cust_ID)

declare @new_Gold float,@new_Amount float

if @convDirection='G'
begin
 set @new_Gold = @old_Gold - @Gold_Balance
 set @new_Amount = @old_amount + @Amount_Balance
end

if @convDirection='A'
begin
 set @new_Gold = @old_Gold + @Gold_Balance
 set @new_Amount = @old_amount - @Amount_Balance
end 




INSERT INTO [Jewellers].[dbo].[tbl_Conversian]
           ([Cust_ID],[old_Gold_Balance],[old_Amount_Balance]
           ,[new_Gold_Balance],[new_Amount_Balance],conv_Gold,conv_Amount
           ,[Gold_Rate],[conversionType])
     VALUES
           (@Cust_ID,@old_Gold,@old_amount,@new_Gold,@new_Amount,@Gold_Balance,@Amount_Balance,@Gold_Rate,@convDirection)


UPDATE [Jewellers].[dbo].[tbl_Customer_Balance]
   SET [Gold_Balance] = @new_Gold,
    [Amount_Balance] = @new_amount
  WHERE [Cust_ID] = @Cust_ID 

end