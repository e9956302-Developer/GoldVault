-- =============================================
-- Author:		<Author,,Name>
-- Alter date: <Alter Date,,>
-- Description:	<Description,,>
-- =============================================
CREATE PROCEDURE [dbo].[InsertLogin]
	-- Add the parameters for the stored procedure here
	@User_ID varchar(20),
	@Password varchar(20)
	
AS
BEGIN
	-- SET NOCOUNT ON added to prevent extra result sets from
	-- interfering with SELECT statements.
	SET NOCOUNT ON;
	
	
	--set IDENTITY_INSERT [dbo].[tbl_Login]  on;
    -- Insert statements for procedure here	

	select * from tbl_Login where [User_ID] = @User_ID and [Password]=@Password
end
