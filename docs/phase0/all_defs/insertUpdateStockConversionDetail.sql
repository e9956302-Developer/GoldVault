
-- =============================================
-- Author:		<Author,,Name>
-- Alter date: <Alter Date,,>
-- Description:	<Description,,>
-- =============================================
CREATE PROCEDURE [dbo].[insertUpdateStockConversionDetail]
	-- Add the parameters for the stored procedure here
@detail_pk int,
@conv_pk int,
@Pro_ID int,	
@ProWt float,
@Qty int,
@userid varchar(20),
@Action Char(1)
AS
BEGIN
	-- SET NOCOUNT ON added to prevent extra result sets from
	-- interfering with SELECT statements.
	SET NOCOUNT ON;

    -- Insert statements for procedure here
    if @Action='I'
    begin
INSERT INTO [Jewellers].[dbo].[tbl_Product_Conv_Detail]

           ([conv_pk],
[Pro_ID],
           [Qty],
           [ProWt],
     [userid])
     VALUES
           (@conv_pk,
@Pro_ID,
           @Qty, 
           @ProWt,
          
          
           
          
           @userid)
           select SCOPE_IDENTITY()
end
if @Action='U'
begin

UPDATE [Jewellers].[dbo].[tbl_Product_Conv_Detail]
   SET [conv_pk]=@conv_pk,
[Pro_ID]=@Pro_ID,                 
    
   [ProWt] = @ProWt,
  [Qty]=@Qty,
         [userid]=@userid
      ,[transdate]=GETDATE()
 WHERE [detail_pk]=@detail_pk
print @@IDENTITY
end 
if @Action='D'
begin
Delete [Jewellers].[dbo].[tbl_Product_Conv_Detail]
Where [detail_pk]=@detail_pk
end
	
END

