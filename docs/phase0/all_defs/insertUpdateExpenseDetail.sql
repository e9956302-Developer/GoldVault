-- =============================================
-- Author:		<Author,,Name>
-- Alter date: <Alter Date,,>
-- Description:	<Description,,>
-- =============================================
CREATE PROCEDURE [dbo].[insertUpdateExpenseDetail]  
	-- Add the parameters for the stored procedure here
	
	(@Exp_Id int,
	@Exp_Date Datetime,
	@Expense_ID int
           ,@Exp_Desc varchar(50)
           ,@amount float
           ,@gold float
           ,@userid varchar(20)
           ,@Action char(1))
	
AS
BEGIN
	-- SET NOCOUNT ON added to prevent extra result sets from
	-- interfering with SELECT statements.
	SET NOCOUNT ON;

    -- Insert statements for procedure here
	if @Action ='I'
	begin
	
	INSERT INTO [Jewellers].[dbo].[tbl_expenseDetails]
           ([Exp_Date],
           [Expense_ID],
           [Exp_Desc]
           ,Amount,
           gold
           ,[userid]
           )
     VALUES
           (@Exp_Date,
           @Expense_ID,
           @Exp_Desc,
           @Amount
           ,@gold,
           @userid
           )
           
           SELECT SCOPE_IDENTITY() 
	end
	
	if @Action='U'
	begin
	UPDATE [Jewellers].[dbo].[tbl_expenseDetails]
   SET 
      [Exp_Date] = @Exp_Date
      ,[Expense_ID] = @Expense_ID
      ,[Exp_Desc] = @Exp_Desc
      ,Amount=@Amount
      ,gold=@gold
      ,[userid] = @userid
      ,[transdate] = GETDATE()
 WHERE [Exp_ID]=@Exp_ID
 print @@IDENTITY
	end


if @Action='D'
	begin
	Delete [Jewellers].[dbo].[tbl_expenseDetails] WHERE [Exp_Id]=@Exp_Id
	end
END
