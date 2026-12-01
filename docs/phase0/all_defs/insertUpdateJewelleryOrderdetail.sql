-- =============================================
-- Author:		<Author,,Name>
-- Alter date: <Alter Date,,>
-- Description:	<Description,,>
-- =============================================
CREATE PROCEDURE [dbo].[insertUpdateJewelleryOrderdetail]
	-- Add the parameters for the stored procedure here
@GC_PK int,
@Order_No int,
@Pro_ID int
,	

	@Item_Weight float,
	@no_of_Pieces int,
           @Polish float,
           @Labour float,
           @Total_weight float,
       @Gold_Rate float,
           @Gold_Price float,
           @total_Amount float,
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
INSERT INTO [Jewellers].[dbo].[tbl_JewelleryOrderdetail]

           ([Order_No],
          [Pro_ID],
       
          [Item_Weight]
           ,[Polish],
           [Total_weight],
           [Gold_Rate],
            [Gold_Price]
           
           ,[No_Of_Pieces]
           ,[Labour]
           ,[total_Amount]
           
           ,[Description]
           ,[userid])
     VALUES
           (@Order_No,
@Pro_ID,
           
          
           @Item_Weight
           ,@Polish,
            @Total_weight,
            @Gold_Rate ,
           @Gold_Price
           
           ,@No_Of_Pieces
       
           ,@Labour
         ,@total_Amount
           ,@Description
           ,@userid)
           Select SCOPE_IDENTITY()
end
if @Action='U'
begin

UPDATE [Jewellers].[dbo].[tbl_JewelleryOrderdetail]
   SET [Order_No]=@Order_No,
[Pro_ID]=@Pro_ID,                 
    
   
  [Item_Weight]=@Item_Weight
      ,[Polish] = @Polish,
      [Total_Weight] = @Total_weight,
      [Gold_Rate]=@Gold_Rate ,
      [Gold_Price] = @Gold_Price
      
      ,[No_Of_Pieces] = @No_Of_Pieces
            ,[Labour] = @Labour
      ,total_Amount=@total_Amount
      ,[Description]=@Description,
      [userid]=@userid
      ,[transdate]=GETDATE()
 WHERE [GC_PK]=@GC_PK
end 
if @Action='D'
begin
Delete [dbo].[tbl_JewelleryOrderdetail]
Where [GC_PK]=@GC_PK
end
	
END
