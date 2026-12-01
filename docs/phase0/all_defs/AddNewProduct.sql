-- =============================================
-- Author:		<Author,,Name>
-- Create date: <Create Date,,>
-- Description:	<Description,,>
-- =============================================
CREATE TRIGGER [dbo].[AddNewProduct]
   ON  dbo.tbl_Product 
   After INSERT
AS 
BEGIN
	-- SET NOCOUNT ON added to prevent extra result sets from
	-- interfering with SELECT statements.
	SET NOCOUNT ON;

    -- Insert statements for trigger here

INSERT INTO [Jewellers].[dbo].[tbl_Pro_Stock]
           ([Pro_ID]
           ,[Qty],[weight])
     VALUES
           ( (select  inserted.Pro_ID from inserted),0,0 )

END
