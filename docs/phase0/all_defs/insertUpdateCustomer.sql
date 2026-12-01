
-- =============================================
-- Author:		<Author,,Name>
-- Alter date: <Alter Date,,>
-- Description:	<Description,,>
-- =============================================
CREATE PROCEDURE [dbo].[insertUpdateCustomer] 
	-- Add the parameters for the stored procedure here
	@Cust_ID int,
	@Cust_Name varchar(50),
	@Cust_Type int,
	@block bit,
    @Cell varchar(20),
           @Address varchar(500),
           @City varchar(50),
           @Email varchar(20),
           @User_id varchar(20),
           @Action char(1)
	
	
AS
BEGIN
	-- SET NOCOUNT ON added to prevent extra result sets from
	-- interfering with SELECT statements.
	SET NOCOUNT ON;

    -- Insert statements for procedure here
	if @Action='I'
	begin
INSERT INTO [Jewellers].[dbo].[tbl_Customer]
           ([Cust_Name]
           ,Cust_Type
           ,block
           ,[Cell]
           ,[Address]
           ,[City]
           ,[Email]
           ,[User_id]
         )
     VALUES
           (@Cust_Name
           ,@Cust_Type
           ,@block
           ,@Cell
           ,@Address
           ,@City
           ,@Email
           ,@User_id
           )
           end
SELECT SCOPE_IDENTITY()
 
           if @Action='U'
           begin
           UPDATE [Jewellers].[dbo].[tbl_Customer]
   SET [Cust_Name] = @Cust_Name
      ,Cust_Type=@Cust_Type
      ,block=@block
      ,[Cell] = @Cell
      ,[Address] = @Address
      ,[City] = @City
      ,[Email] = @Email
      ,[User_id] = @User_id
      ,[Transdate] = GETDATE()
 WHERE [Cust_ID]=@Cust_ID
 print @@IDENTITY
 end
           if @Action='D'
           begin
           
             DELETE FROM [Jewellers].[dbo].[tbl_Customer_Balance]
      WHERE [Cust_ID]=@Cust_ID
           
           
           DELETE FROM [Jewellers].[dbo].[tbl_Customer]
      WHERE [Cust_ID]=@Cust_ID
           end
           
           
END

