
-- =============================================
-- Author:		<Author,,Name>
-- Alter date: <Alter Date,,>
-- Description:	<Description,,>
-- =============================================
CREATE PROCEDURE [dbo].[insertUpdateStockConversionHead] 
	-- Add the parameters for the stored procedure here

@con_pk int,
     @Pro_ID int,
     @conv_Date datetime,
     @Wt float,
     @QtyUp float,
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
	INSERT INTO [dbo].[tbl_Product_Conv_Head]
           (
			Wt 
		   ,Pro_ID
		   ,conv_Date
		   ,QtyUp
           ,userid
           )
     VALUES
           (
			@Wt 
		   ,@Pro_ID
		   ,@conv_Date
		   ,@QtyUp
           ,@userid
           )	
	
		SELECT top(1) con_pk
    FROM [Jewellers].[dbo].[tbl_Product_Conv_Head]
order by con_pk desc
--select scope_identity()
--select @@identity
SELECT SCOPE_IDENTITY() 
	end
	
	if @Action='U'
	
	begin
	UPDATE [Jewellers].[dbo].[tbl_Product_Conv_Head]
   SET 
      Wt = @Wt
     ,Pro_ID=@Pro_ID
     ,conv_Date=@conv_Date
     ,QtyUp = @QtyUp
      ,[userid] = @userid
      ,[transdate] = GETDATE()
 WHERE con_pk=@con_pk
	end
	
	if @Action='D'
	begin
	
			--- Loop to cascade delete detail entries One by One
	
	DECLARE @cnt INT = 0;

declare @totalRecords int = (select count(detail_pk) from [tbl_Product_Conv_Detail] where conv_pk=@con_pk )

WHILE @cnt < @totalRecords
BEGIN

declare @deltedPk int = (select top(1) detail_pk from [tbl_Product_Conv_Detail] where conv_pk=@con_pk order by detail_pk desc)

delete from [tbl_Product_Conv_Detail] where detail_pk = @deltedPk
   SET @cnt = @cnt + 1;
END
	
---- End loop ------

	
	Delete [Jewellers].[dbo].[tbl_Product_Conv_Head]
	Where con_pk=@con_pk
	
	end
END

