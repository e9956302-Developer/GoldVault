-- =============================================
-- Author:		<Author,,Name>
-- Alter date: <Alter Date,,>
-- Description:	<Description,,>
-- =============================================
CREATE PROCEDURE [dbo].[insertUpdateJewelleryRecievedDetail1] 
	-- Add the parameters for the stored procedure here
	(@Voucher_No int,
	@Order_No int,
@Pro_ID int,
           @Item_Weight float,
           @No_Of_Piece float,
           @Rate float,
           
           @Net_weight float,
           @Labour float,
           @userid varchar(20),
           @Action char(1))

AS
BEGIN
	-- SET NOCOUNT ON added to prevent extra result sets from
	-- interfering with SELECT statements.
	SET NOCOUNT ON;


    -- Insert statements for procedure here
if @Action='I'
begin
INSERT INTO [Jewellers].[dbo].[tbl_JewelleryRecievedDetail1]

           ([Order_No],
          [Pro_ID]
      
           
           ,[Item_Weight]
           ,[No_Of_Piece]
           ,[Rate]
       
           ,[Net_weight]
           ,[Labour]
           ,[userid]
           )
     VALUES
           (@Order_No,
           @Pro_ID,
         
          
           @Item_Weight,
           @No_Of_Piece,
           @Rate,
          
           @Net_weight,
           @Labour,
           @userid
           )	
           Select SCOPE_IDENTITY()
end

if @Action='U'
begin
UPDATE [Jewellers].[dbo].[tbl_JewelleryRecievedDetail1]
   SET 
   [Order_No]=@Order_No ,
   [Pro_ID]=@Pro_ID,
   
      
      [Item_Weight] = @Item_Weight
      ,[No_Of_Piece] = @No_Of_Piece
      ,[Rate] = @Rate
     
      ,[Net_weight] = @Net_weight
      ,[Labour] = @Labour
      ,[userid]=@userid
 WHERE [Voucher_No]=@Voucher_No
 print @@IDENTITY
end
if @Action='D'
begin
Delete [Jewellers].[dbo].[tbl_JewelleryRecievedDetail1]
Where [Voucher_No]=@Voucher_No
end
END
