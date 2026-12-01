-- =============================================
-- Author:		<Author,,Name>
-- Alter date: <Alter Date,,>
-- Description:	<Description,,>
-- =============================================
CREATE Procedure [dbo].[insertupdateGoldCashReceive]
   
@pk int,
@Cust_ID int,
@receive_Date datetime,
@Gold_Rate float,  
@conv_ID int,
@Gold_Convert float,
@Amount_Convert float,
@Recv_Gold float,
@Recv_Amount float,
@Recv_Gold2 float,
@Recv_Amount2 float,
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
INSERT INTO [Jewellers].[dbo].[tbl_GoldCashReceive]
           ([Cust_ID]
           ,receive_Date
           ,[Gold_Rate]
           ,conv_ID

           ,[Gold_Convert]
           ,[Amount_Convert]
           ,[Recv_Amount]
           ,[Recv_Gold]
           ,Recv_Gold2
			,Recv_Amount2
           ,AmountForGold
			,GoldForAmount
           ,comments,
           Gold_Balance,Amount_Balance,
           [userid])
     VALUES
           (@Cust_ID
           ,@receive_Date
           ,@Gold_Rate 
           ,@conv_ID
           ,@Gold_Convert 
           ,@Amount_Convert
           ,@Recv_Amount 
           ,@Recv_Gold 
           ,@Recv_Gold2 
           ,@Recv_Amount2 

           ,@AmountForGold
			,@GoldForAmount
           ,@comments,
           @Gold_Balance,
@Amount_Balance,
           @userid)
           SELECT SCOPE_IDENTITY()
end

	if @Action='U'
	
	begin
Update  [dbo].[tbl_GoldCashReceive]
    Set
    receive_Date = @receive_Date,
    [Gold_Rate] = @Gold_Rate,
    conv_ID=@conv_ID,
    [Recv_Amount] = @Recv_Amount,
    [Recv_Gold] = @Recv_Gold,
    [Recv_Amount2] = @Recv_Amount2,
    [Recv_Gold2] = @Recv_Gold2,   
    [Gold_Convert] = @Gold_Convert,
    [Amount_Convert] = @Amount_Convert,
   AmountForGold = @AmountForGold,
    GoldForAmount = @GoldForAmount,
    comments=@comments,
     [userid]=@userid
    ,[transdate]=GETDATE()
    
where [pk] = @pk
end

if @Action='D'
begin
Delete from  [dbo].[tbl_GoldCashReceive]
where [pk] = @pk 
end 

end
