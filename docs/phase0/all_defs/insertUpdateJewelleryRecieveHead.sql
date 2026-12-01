-- =============================================
-- Author:		<Author,,Name>
-- Alter date: <Alter Date,,>
-- Description:	<Description,,>
-- =============================================
CREATE PROCEDURE [dbo].[insertUpdateJewelleryRecieveHead] 
	-- Add the parameters for the stored procedure here

     @Order_no int,
     @Order_Date datetime,
           @Customer_ID int,
     @saleReturn bit,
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
	INSERT INTO [dbo].[tbl_JewelleryReceiveHead]
           (
			[Customer_ID]
           ,Order_Date
           ,saleReturn
           ,Gold_Balance
			,Amount_Balance
           ,[userid]
           )
     VALUES
           (
			@Customer_ID 
		   ,@Order_Date
		   ,@saleReturn
           ,@Gold_Balance
			,@Amount_Balance
           ,@userid
           )	
	
		
SELECT SCOPE_IDENTITY() 
	
end
	
	if @Action='U'
	
	begin
	UPDATE [Jewellers].[dbo].[tbl_JewelleryReceiveHead]
   SET 
     [Customer_ID] = @Customer_ID
     ,Order_Date=@Order_Date
    ,saleReturn=@saleReturn
      ,[userid] = @userid
      ,[transdate] = GETDATE()
 WHERE [Order_No]=@Order_No
	end
	
	if @Action='D'
	begin
	
	
		--- Loop to cascade delete detail entries One by One
	
	DECLARE @cnt INT = 0;

declare @totalRecords int = (select count(gc_pk) from [tbl_JewelleryReceivedetail] where Order_No=@Order_No)

WHILE @cnt < @totalRecords
BEGIN

declare @deltedPk int = (select top(1) gc_pk from [tbl_JewelleryReceivedetail] where Order_No=@Order_No order by GC_PK desc)

delete from [tbl_JewelleryReceivedetail] where GC_PK = @deltedPk
   SET @cnt = @cnt + 1;
END
	
---- End loop ------

	
	
	
	Delete [dbo].[tbl_JewelleryReceiveHead]
	Where [Order_No]=@Order_No
	
	
		
SELECT SCOPE_IDENTITY() 
	
	---- resuming foioreignKey constraint
	--Alter table [dbo].[tbl_JewelleryRecievedHead]
	--with check check constraint  FK_tbl_JewelleryRecievedDetail1_tbl_JewelleryRecievedHead
	
	
	
	end
END
