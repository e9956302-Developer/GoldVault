

-- =============================================
-- Author:		<Author,,Name>
-- Alter date: <Alter Date,,>
-- Description:	<Description,,>
-- =============================================
CREATE PROCEDURE [dbo].[insertUpdateCustomerType]
	-- Add the parameters for the stored procedure here
	@type_ID int,
	@Cust_Type varchar(50),
	@Action char(1)
AS
BEGIN
	-- SET NOCOUNT ON added to prevent extra result sets from
	-- interfering with SELECT statements.
	SET NOCOUNT ON;

    -- Insert statements for procedure here
	if @Action='I'
	begin
	INSERT INTO [dbo].[tbl_Customer_Type]
           ([Cust_Type])
     VALUES
           (@Cust_Type)
         end
         
         SELECT SCOPE_IDENTITY() 
         
         
         if @Action='U'
         begin
         
         UPDATE [Jewellers].[dbo].[tbl_Customer_Type]
   SET [Cust_Type] = @Cust_Type
 WHERE type_ID=@type_ID
        print @@IDENTITY 
         end
if @Action='D'
begin
DELETE FROM [Jewellers].[dbo].[tbl_Customer_Type]
      WHERE type_ID=@type_ID
end         
         
         
           END


