-- =============================================
-- Author:		<Author,,Name>
-- Alter date: <Alter Date,,>
-- Description:	<Description,,>
-- =============================================
CREATE Procedure [dbo].[updateGoldJewelleryConvert]
   
@pk int,
@Gold_Rate float,  
@Recv_Amount float,
@Recv_Gold float,
@Gold_Convert float,
@Amount_Convert float,
@Cust_ID int,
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
           ,[Recv_Amount]
           ,[Recv_Gold]
           ,[Gold_Convert]
           ,[Amount_Convert]
           ,[Gold_Rate],
           [userid])
     VALUES
           (@Cust_ID
           ,@Recv_Amount 
           ,@Recv_Gold 
           ,@Gold_Convert 
           ,@Amount_Convert 
           ,@Gold_Rate 
           ,@userid
           )
end

	if @Action='U'
	
	begin
Update  [dbo].[tbl_GoldCashReceive]
    Set
    [Recv_Amount] = @Recv_Amount,
    [Recv_Gold] = @Recv_Gold,
    [Gold_Convert] = @Gold_Convert,
    [Amount_Convert] = @Amount_Convert,
    [Gold_Rate] = @Gold_Rate,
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
