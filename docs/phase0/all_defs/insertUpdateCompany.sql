-- =============================================
-- Author:		<Author,,Name>
-- Alter date: <Alter Date,,>
-- Description:	<Description,,>
-- =============================================
CREATE PROCEDURE [dbo].[insertUpdateCompany] 
	-- Add the parameters for the stored procedure here
	@comp_code int,@comp_name varchar(50),@fax varchar(20),@phone varchar(20),@email varchar(20),
    @Address varchar(500),@NTN varchar(50),
    @Action char(1)
AS
BEGIN
	-- SET NOCOUNT ON added to prevent extra result sets from
	-- interfering with SELECT statements.
	SET NOCOUNT ON;
  if @Action = 'I'
    -- Insert statements for procedure here
    begin
INSERT INTO [dbo].[tbl_Company]
           ([comp_name],[fax],[phone],[email],[Address],[NTN])
     VALUES
           (@comp_name,@fax,@phone,@email,@Address,@NTN)
           end
           SELECT SCOPE_IDENTITY() 
if @Action='U'
begin
UPDATE [Jewellers].[dbo].[tbl_Company]
   SET [comp_name] = @comp_name,[fax] = @fax,[phone] = @phone,[email] = @email,[Address] = @Address,[NTN] = @NTN
 WHERE [comp_code]=@comp_code
 print @@IDENTITY
 
end
if @Action='D'
begin
Delete [Jewellers].[dbo].[tbl_Company]
WHERE [comp_code]=@comp_code
 SELECT  @comp_code
end
END
