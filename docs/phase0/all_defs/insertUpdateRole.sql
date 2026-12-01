-- =============================================
-- Author:		<Author,,Name>
-- Alter date: <Alter Date,,>
-- Description:	<Description,,>
-- =============================================
CREATE PROCEDURE [dbo].[insertUpdateRole]
	-- Add the parameters for the stored procedure here
	@Role_ID int,
	@Role_name varchar(50),
	@Action char(1)
AS
BEGIN
	-- SET NOCOUNT ON added to prevent extra result sets from
	-- interfering with SELECT statements.
	SET NOCOUNT ON;

    -- Insert statements for procedure here
	if @Action='I'
	begin
	INSERT INTO [dbo].[tbl_Role]
           ([Role_name])
     VALUES
           (@Role_name)
         end
         
         SELECT SCOPE_IDENTITY() 
         
         
         if @Action='U'
         begin
         
         UPDATE [Jewellers].[dbo].[tbl_Role]
   SET [Role_name] = @Role_name
 WHERE Role_ID=@Role_ID
        print @@IDENTITY 
         end
if @Action='D'
begin
DELETE FROM [Jewellers].[dbo].[tbl_Role]
      WHERE Role_ID=@Role_ID
end         
         
         
           END
