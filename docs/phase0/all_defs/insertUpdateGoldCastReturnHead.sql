

-- =============================================
-- Author:		<Author,,Name>
-- Alter date: <Alter Date,,>
-- Description:	<Description,,>
-- =============================================
CREATE PROCEDURE [dbo].[insertUpdateGoldCastReturnHead] 
	-- Add the parameters for the stored procedure here

     @Order_no int,
     @Order_Date datetime,
     @Customer_ID int,
     @Gold_Balance float,
     @Amount_Balance float,
           @userid varchar(20),
           @Action char(1)
AS
BEGIN
	-- SET NOCOUNT ON added to prevent extra result sets from
	-- interfering with SELECT statements.
	SET NOCOUNT ON;

    -- Insert statements for procedure here
if @Action='I'
	begin
	INSERT INTO [dbo].[tbl_GoldCastHeadReturn]
           (
			[Customer_ID]
           ,Order_Date
           ,Gold_Balance
           ,Amount_Balance
           ,[userid]
           )
     VALUES
           (
			@Customer_ID 
		   ,@Order_Date
		   ,@Gold_Balance
		   ,@Amount_Balance
           ,@userid
           )	
	
		SELECT top(1) [Order_no]
    FROM [Jewellers].[dbo].[tbl_GoldCastHeadReturn]
order by Order_no desc
--select scope_identity()
--select @@identity
---SELECT IDENT_CURRENT('GoldCastHead');
SELECT SCOPE_IDENTITY() 
	end
	
	if @Action='U'
	
	begin
	UPDATE [Jewellers].[dbo].[tbl_GoldCastHeadReturn]
   SET 
     [Customer_ID] = @Customer_ID
     ,Order_Date=@Order_Date
    
      ,[userid] = @userid
      ,[transdate] = GETDATE()
 WHERE [Order_No]=@Order_No
	end
	
	if @Action='D'
	begin
	
	--- Loop to cascade delete detail entries One by One
	
	DECLARE @cnt INT = 0;

declare @totalRecords int = (select count(gc_pk) from [tbl_GoldCastDetailReturn] where Order_No=@Order_No)

WHILE @cnt < @totalRecords
BEGIN

declare @deltedPk int = (select top(1) gc_pk from [tbl_GoldCastDetailReturn] where Order_No=@Order_No order by GC_PK desc)

delete from [tbl_GoldCastDetailReturn] where GC_PK = @deltedPk
   SET @cnt = @cnt + 1;
END
	

	
	Delete from [Jewellers].[dbo].[tbl_GoldCastHeadReturn]
	Where [Order_No]=@Order_No
	
	
	end
END


