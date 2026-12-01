-- =============================================
-- Author:		<Author,,Name>
-- Alter date: <Alter Date,,>
-- Description:	<Description,,>
-- =============================================
CREATE PROCEDURE [dbo].[insertUpdateExpenses]  
	-- Add the parameters for the stored procedure here
	
	(
	@Expense_ID int
           ,@Expense_Name varchar(20)
           ,@Total_Exp int
           ,@user_id varchar(20)
           ,@Action char(1))
	
AS
BEGIN
	-- SET NOCOUNT ON added to prevent extra result sets from
	-- interfering with SELECT statements.
	SET NOCOUNT ON;

    -- Insert statements for procedure here
	if @Action ='I'
	begin
	
	INSERT INTO [Jewellers].[dbo].[tbl_Expense]
           ([Expense_Name]
           ,[Total_Exp]
           ,[user_id]
           )
     VALUES
           (@Expense_Name
           ,@Total_Exp
           ,@user_id
           )
           Select SCOPE_IDENTITY()
	end
	
	if @Action='U'
	begin
	UPDATE [Jewellers].[dbo].[tbl_Expense]
   SET 
      [Expense_Name] = @Expense_Name,
      Total_Exp = @Total_Exp
      ,[user_id] = @user_id
      ,[transdate] = GETDATE()
 WHERE [Expense_ID]=@Expense_ID
 print @@IDENTITY
	end
	if @Action='D'
	begin

	Delete [Jewellers].[dbo].[tbl_Expense]
WHERE [Expense_ID]=@Expense_ID
	end
END
