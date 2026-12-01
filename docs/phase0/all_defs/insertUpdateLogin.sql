-- =============================================
-- Author:		<Author,,Name>
-- Alter date: <Alter Date,,>
-- Description:	<Description,,>
-- =============================================
CREATE PROCEDURE [dbo].[insertUpdateLogin]
	-- Add the parameters for the stored procedure here
	@User_ID varchar(20),
	@Password varchar(20),
    @User_Name varchar(50),
    @Email varchar(50),
    @Cell varchar(20),
    @Address varchar(500),
    @role int,
    @Action char(1)
	
AS
BEGIN
	-- SET NOCOUNT ON added to prevent extra result sets from
	-- interfering with SELECT statements.
	SET NOCOUNT ON;
	
	
	--set IDENTITY_INSERT [dbo].[tbl_Login]  on;
    -- Insert statements for procedure here
	
	
	
	
	if @Action='I'
	
	begin
	INSERT INTO [dbo].[tbl_Login]
           ([User_ID]
           ,[Password]
           ,[User_Name]
           ,[role]
           ,[Email]
           ,[Cell]
           ,[Address])
     VALUES
           (@User_ID
           ,@Password
           ,@User_Name
           ,@role
           ,@Email
           ,@Cell
           ,@Address
           )	
           
           SELECT SCOPE_IDENTITY() 
           
           end
           if @Action='U'
           begin
           UPDATE [Jewellers].[dbo].[tbl_Login]
   SET [Password] = @Password
      ,[User_Name] = @User_Name
      ,[Role] = @Role
      ,[Email] = @Email
      ,[Cell] = @Cell
      ,[Address] = @Address
      ,[transdate] = GETDATE()
 WHERE  [User_ID] = @User_ID

           end
           
           if @Action='D'
           begin
           Delete from  [Jewellers].[dbo].[tbl_Login]
 WHERE  [User_ID] = @User_ID
           end
END
