-- =============================================
-- Author:		<Author,,Name>
-- Alter date: <Alter Date,,>
-- Description:	<Description,,>
-- =============================================
CREATE PROCEDURE [dbo].[insertUpdateGoldCastJewellerydetail]
	-- Add the parameters for the stored procedure here
@GC_PK int,
@Order_No int,
@Pro_ID int
,	

	@Cast_Weight float,
	@no_of_Pieces int,
           @Mul_Factor float,
         
           @Net_weight float,
          @Labour float,
           @GoldRate float,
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
INSERT INTO [Jewellers].[dbo].[tbl_GoldCastJewellerydetail1]

           ([Order_No],
[Pro_ID],
           
           
           [Cast_Weight],
           [no_of_Pieces]
           ,[Mul_Factor]
          
           ,[Net_weight]
       ,[Labour]
        ,[GoldRate]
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
           
           @Cast_Weight,
           @no_of_Pieces
           ,@Mul_Factor
           
           ,@Net_weight
       ,@Labour
       ,@GoldRate
           ,@Recieve_Amount
        
           ,@Recieve_Gold
           
           ,@Gold_Convert
           ,@Gold_Price
           ,@Recieve_Labour
           ,@Description
           ,@userid)
           select SCOPE_IDENTITY()
end
if @Action='U'
begin

UPDATE [Jewellers].[dbo].[tbl_GoldCastJewellerydetail1]
   SET [Order_No]=@Order_No,
[Pro_ID]=@Pro_ID,                 
    
   [Cast_Weight] = @Cast_Weight,
  [no_of_Pieces]=@no_of_Pieces
      ,Mul_Factor = @Mul_Factor
      ,[Net_weight] = @Net_weight
      ,[Labour]=@Labour
      ,[GoldRate]=@GoldRate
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
Delete [Jewellers].[dbo].[tbl_GoldCastJewellerydetail1]
Where [GC_PK]=@GC_PK
end
	
END
