


-- =============================================
-- Author:		<Author,,Name>
-- Alter date: <Alter Date,,>
-- Description:	<Description,,>
-- =============================================
create PROCEDURE [dbo].[insertUpdateGoldCastReturndetail]
	-- Add the parameters for the stored procedure here
@GC_PK int,
@Order_No int,
@Pro_ID int
,	

	@Cast_Weight float,
           @Waste2 float,
           @Waste float,
           @totWt float,
           @Impurity float,
           @Net_weight float,
           @labour float,
          @Gold_Rate float,
           @Recieve_Amount float,
     
           @Recieve_Gold float,
           @Gold_Convert float,
           @Gold_Price float,
           @Recieve_Labour float,
           @Description Varchar(50),
           @userid varchar(20),
	@Action Char(1)
AS
BEGIN
	-- SET NOCOUNT ON added to prevent extra result sets from
	-- interfering with SELECT statements.
	SET NOCOUNT ON;

    -- Insert statements for procedure here
    if @Action='I'
    begin
INSERT INTO [Jewellers].[dbo].[tbl_GoldCastDetailReturn]

           ([Order_No],
[Pro_ID],
           
           
           [Cast_Weight]
           ,Waste2
           ,[Waste]
           ,totWt
           ,[Impurity]
           ,[Net_weight]
       ,[labour]
           ,[Gold_Rate]
           ,[Recieve_Amount]
     
           ,[Recieve_Gold]
          
           ,[Gold_Convert]
           ,[Gold_Price]
           ,[Recieve_Labour]
           ,[Description]
           ,[userid])
     VALUES
           (@Order_No,
@Pro_ID,
           
           @Cast_Weight
           ,@Waste2
           ,@Waste
           ,@totWt
           ,@Impurity
           ,@Net_weight
           ,@labour
       ,@Gold_Rate
           ,@Recieve_Amount
        
           ,@Recieve_Gold
           
           ,@Gold_Convert
           ,@Gold_Price
           ,@Recieve_Labour
           ,@Description
           ,@userid)
           Select SCOPE_IDENTITY()
end
if @Action='U'
begin

UPDATE [Jewellers].[dbo].[tbl_GoldCastDetailReturn]
   SET [Order_No]=@Order_No,
[Pro_ID]=@Pro_ID,                 
    
   [Cast_Weight] = @Cast_Weight
      ,[Waste] = @Waste
      ,Waste2=@Waste2
       ,totWt=@totWt
      ,[Impurity] = @Impurity
      ,[Net_weight] = @Net_weight
      ,[labour] = @labour
      ,[Gold_Rate]=@Gold_Rate
            ,[Recieve_Amount] = @Recieve_Amount
     
      ,[Recieve_Gold] = @Recieve_Gold
     
      ,[Gold_Convert] = @Gold_Convert
      ,[Gold_Price] = @Gold_Price
      ,[Recieve_Labour] = @Recieve_Labour
      ,[Description]=@Description,
      [userid]=@userid
      ,[transdate]=GETDATE()
 WHERE [GC_PK]=@GC_PK
 print @@IDENTITY

end 
if @Action='D'
begin
Delete [Jewellers].[dbo].[tbl_GoldCastDetailReturn]
Where [GC_PK]=@GC_PK
end
	
END



