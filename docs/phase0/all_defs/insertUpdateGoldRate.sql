-- =============================================
-- Author:		<Author,,Name>
-- Alter date: <Alter Date,,>
-- Description:	<Description,,>
-- =============================================
CREATE PROCEDURE [dbo].[insertUpdateGoldRate]
	-- Add the parameters for the stored procedure here
	@GR_ID int,
	@Gold_rate float,
   
    @polish float,
    @labour float,
    @user_id varchar(20),
    @Action char(1)
	
AS
BEGIN
	-- SET NOCOUNT ON added to prevent extra result sets from
	-- interfering with SELECT statements.
	SET NOCOUNT ON;

    -- Insert statements for procedure here
	if @Action='I'
	begin
	INSERT INTO [dbo].[tbl_GoldRate]
           (
           [Gold_rate]
    
           ,[polish]
           ,[labour]
           ,[user_id]
          )
     VALUES
           (
           @Gold_rate
       
           ,@polish
           ,@labour
           ,@user_id
           )
           SELECT SCOPE_IDENTITY() 
end
if @Action='U'
begin
UPDATE [Jewellers].[dbo].[tbl_GoldRate]
   SET [Gold_rate] = @Gold_rate
 
      ,[polish] = @polish
      ,[labour] = @labour
      ,[user_id] = @user_id
      ,[transdate] = GETDATE()
 WHERE [GR_ID]=@GR_ID
 print @@IDENTITY
 end
 if @Action='D'
 begin
 
 Delete from [Jewellers].[dbo].[tbl_GoldRate]
 Where [GR_ID]=@GR_ID
 
 end

end
