-- =============================================
-- Author:		<Author,,Name>
-- Alter date: <Alter Date,,>
-- Description:	<Description,,>
-- =============================================
CREATE Procedure [dbo].[insertupdateGoldCashPayment]
   
@pk int,
@Cust_ID int,
@payment_Date datetime,
@Gold_Rate float,  
@conv_ID int,
@Gold_Convert float,
@Amount_Convert float,
@paid_Gold float,
@paid_Amount float,
@paid_Gold2 float,
@paid_Amount2 float,
@AmountForGold float,
@GoldForAmount float,
@comments varchar(500),
@Gold_Balance float,
@Amount_Balance float,
@userid varchar(10),
@Action char(1)

AS 
BEGIN
	-- SET NOCOUNT ON added to prevent extra result sets from
	-- interfering with SELECT statements.
	SET NOCOUNT ON;


    -- Insert statements for trigger here


if @Action='I'
begin
INSERT INTO [Jewellers].[dbo].[tbl_GoldCashPayment]
           ([Cust_ID]
           ,payment_Date
           ,[Gold_Rate]
           ,conv_ID
            ,[Gold_Convert]
           ,[Amount_Convert]
           ,[paid_Amount]
           ,[paid_Gold]
			,[paid_Amount2]
           ,[paid_Gold2]
           ,AmountForGold
			,GoldForAmount
           ,comments,
           Gold_Balance,
			Amount_Balance,
           [userid])
     VALUES
           (@Cust_ID
           ,@payment_Date
           ,@Gold_Rate 
           ,@conv_ID
           ,@Gold_Convert 
           ,@Amount_Convert 
           ,@paid_Amount 
           ,@paid_Gold 
           ,@paid_Amount2 
           ,@paid_Gold2 
           ,@AmountForGold
			,@GoldForAmount
           ,@comments
           ,@Gold_Balance ,
@Amount_Balance
           ,@userid)
           SELECT SCOPE_IDENTITY()
end

	if @Action='U'
	
	begin
Update  [dbo].[tbl_GoldCashPayment]
    Set
    payment_Date= @payment_Date,
    [Gold_Rate] = @Gold_Rate,
    conv_ID=@conv_ID,
    [Gold_Convert] = @Gold_Convert,
    [Amount_Convert] = @Amount_Convert,
    [paid_Amount] = @paid_Amount,
    [paid_Gold] = @paid_Gold,
     [paid_Amount2] = @paid_Amount2,
    [paid_Gold2] = @paid_Gold2,
    AmountForGold = @AmountForGold,
    GoldForAmount = @GoldForAmount,
    comments=@comments,
     [userid]=@userid
    ,[transdate]=GETDATE()
    
where [pk] = @pk
end

if @Action='D'
begin
Delete from  [dbo].[tbl_GoldCashPayment]
where [pk] = @pk 
end 

end
