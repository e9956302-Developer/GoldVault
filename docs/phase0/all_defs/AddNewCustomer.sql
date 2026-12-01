-- =============================================
-- Author:		<Author,,Name>
-- Create date: <Create Date,,>
-- Description:	<Description,,>
-- =============================================
create TRIGGER [dbo].[AddNewCustomer]
   ON  dbo.tbl_Customer 
   After INSERT
AS 
BEGIN
	-- SET NOCOUNT ON added to prevent extra result sets from
	-- interfering with SELECT statements.
	SET NOCOUNT ON;

    -- Insert statements for trigger here

INSERT INTO [Jewellers].[dbo].[tbl_Customer_Balance]
           ([Cust_ID]
           ,[Gold_Balance]
           ,[Amount_Balance])
     VALUES
           ( (select  inserted.Cust_ID from inserted),0,0 )

END
