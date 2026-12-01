-- =============================================
-- Author:		<Author,,Name>
-- Alter date: <Alter Date,,>
-- Description:	<Description,,>
-- =============================================
CREATE PROCEDURE [dbo].[InsertUpdateProduct] 
	-- Add the parameters for the stored procedure here
	  @Pro_ID int,
	 @Pro_Name varchar(50),
	
	 @Waste float,
     @Impurity float,
     @Div_Factor float,
     @Mul_Factor float,
     @per_gram_lab float,
     @labour_Jeweller float,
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
	INSERT INTO [dbo].[tbl_Product]
           ([Pro_Name]
         
           ,[Waste]
           ,[Impurity]
           ,[Div_Factor]
           ,[Mul_Factor]
           ,[per_gram_lab]
           ,[labour_Jeweller]
           ,[user_id]
           )
     VALUES
          (@Pro_Name
       
           ,@Waste
           ,@Impurity
           ,@Div_Factor
           ,@Mul_Factor
           ,@per_gram_lab
           ,@labour_Jeweller
           ,@user_id
           )
           SELECT SCOPE_IDENTITY() 
end
if @Action='U'
begin
UPDATE [Jewellers].[dbo].[tbl_Product]
   SET [Pro_Name] = @Pro_Name
  
      ,[Waste] = @Waste
      ,[Impurity] = @Impurity
      ,[Div_Factor] = @Div_Factor
      ,[Mul_Factor] = @Mul_Factor
      ,[per_gram_lab] = @per_gram_lab
      ,labour_Jeweller = @labour_Jeweller
      ,[user_id] = @user_id
      ,[transdate] = GETDATE()
 WHERE Pro_ID=@Pro_ID
 print @@IDENTITY
end
if @Action='D'
begin


Delete from [Jewellers].[dbo].[tbl_Pro_Stock]
         where Pro_ID = @Pro_ID 

DELETE FROM [Jewellers].[dbo].[tbl_Product]
      WHERE Pro_ID=@Pro_ID
end






END
