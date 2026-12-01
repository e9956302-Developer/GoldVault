-- =============================================
-- Author:		<Author,,Name>
-- Alter date: <Alter Date,,>
-- Description:	<Description,,>
-- =============================================
CREATE PROCEDURE [dbo].[insertUpdateJewelleryOrderHead] 
	-- Add the parameters for the stored procedure here

     @Order_no int,
     @Order_Date datetime,
           @Customer_ID int,
           @Total_Bill float,
          @otherAmount float,
          @comments varchar(200),
          @dis_percent float,
          @discount float,
           @Payable_Amount float,
           @Receive_amount float
          ,@remaining_Amount float
          ,@Gold_Balance float,
			@Amount_Balance float
           ,@userid varchar(20),
           @Action char(1)
AS
BEGIN
	-- SET NOCOUNT ON added to prevent extra result sets from
	-- interfering with SELECT statements.
	SET NOCOUNT ON;

    -- Insert statements for procedure here
if @Action='I'
	begin
	INSERT INTO [dbo].[tbl_JewelleryOrderHead]
           ([Order_Date],
			[Customer_ID]
           ,[Total_Bill]
           ,[otherAmount]
           ,comments
           ,[dis_percent]
           ,[discount]
           ,[Payable_Amount],
           [Receive_amount]
           ,[remaining_Amount]
           ,Gold_Balance
			,Amount_Balance
           ,[userid]
           )
     VALUES
           (@Order_Date,
			@Customer_ID 
		   
		  
           ,@Total_Bill,
           @otherAmount
           ,@comments
           ,@dis_percent
           ,@discount
        ,@Payable_Amount,
        @Receive_amount,
        @remaining_Amount,
        @Gold_Balance,
     @Amount_Balance,
           @userid
           )	
	
		SELECT top(1) [Order_no]
    FROM [Jewellers].[dbo].[tbl_JewelleryOrderHead]
order by Order_no desc
--select scope_identity()
--select @@identity
SELECT SCOPE_IDENTITY() 
	end
	
	if @Action='U'
	
	begin
	UPDATE [Jewellers].[dbo].[tbl_JewelleryOrderHead]
   SET 
   [Order_Date]=@Order_Date,
     [Customer_ID] = @Customer_ID
     
     
         , [Total_Bill] = @Total_Bill
        ,[otherAmount]=@otherAmount
        ,comments=@comments
        ,[dis_percent]=@dis_percent
         ,[discount]= @discount
        ,[Payable_Amount]=@Payable_Amount,
        [Receive_amount]=@Receive_amount,
        [remaining_Amount]=@remaining_Amount
      ,[userid] = @userid
      ,[transdate] = GETDATE()
 WHERE [Order_No]=@Order_No
	end
	
	if @Action='D'
	begin
	
--- Loop to cascade delete detail entries One by One
	
DECLARE @cnt INT = 0;

declare @totalRecords int = (select count(gc_pk) from tbl_JewelleryOrderdetail where Order_No=@Order_No)

WHILE @cnt < @totalRecords
BEGIN

declare @deltedPk int = (select top(1) gc_pk from tbl_JewelleryOrderdetail where Order_No=@Order_No order by GC_PK desc)

delete from tbl_JewelleryOrderdetail where GC_PK = @deltedPk
   SET @cnt = @cnt + 1;
END
	
	
	Delete [Jewellers].[dbo].[tbl_JewelleryOrderHead]
	Where [Order_No]=@Order_No
	
	end
END
