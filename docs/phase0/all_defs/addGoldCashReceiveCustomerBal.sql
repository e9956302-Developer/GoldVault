-- =============================================
-- Author:		<Author,,Name>
-- Create date: <Create Date,,>
-- Description:	<Description,,>
-- =============================================
CREATE TRIGGER [dbo].[addGoldCashReceiveCustomerBal]
   ON  [dbo].[tbl_GoldCashReceive]
   AFTER INSERT
AS 
BEGIN
	-- SET NOCOUNT ON added to prevent extra result sets from
	-- interfering with SELECT statements.
	SET NOCOUNT ON;
    -- Insert statements for trigger here
declare @custid int = (SELECT  inserted.Cust_ID FROM inserted)

declare @oldGoldBal float = (SELECT Gold_Balance   FROM [dbo].[tbl_Customer_Balance] where Cust_id = @custid)
declare @oldAmountBal float = (SELECT Amount_Balance   FROM [dbo].[tbl_Customer_Balance] where Cust_id = @custid)

declare @Gold_Convert float =(SELECT Gold_Convert   FROM inserted) 
declare @Amount_Convert float =(SELECT Amount_Convert   FROM inserted)

declare @Recv_Gold float = (SELECT [Recv_Gold]   FROM inserted )
declare @Recv_Amount float = (SELECT [Recv_Amount]   FROM inserted )

declare @Recv_Gold2 float = (SELECT [Recv_Gold2]   FROM inserted )
declare @Recv_Amount2 float = (SELECT [Recv_Amount2]   FROM inserted )
 
 -- Type of conversion
 declare @conv_Type int = (SELECT conv_ID   FROM inserted) 
 
 
 --No conversion
 if (@conv_Type=1 )
 begin
UPDATE [dbo].[tbl_Customer_Balance]
   SET 
   [Gold_Balance] = (@oldGoldBal - @Recv_Gold - @Recv_Gold2),
   [Amount_Balance] = (@oldAmountBal - @Recv_Amount- @Recv_Amount2)

 WHERE [dbo].[tbl_Customer_Balance].Cust_Id = @custid 
 end
 
 --Gold To Amount
 


 --case Gold Balance is neagtive
 if (@oldGoldBal < 0 and @conv_Type=2) BEGIN
 set @Gold_Convert = -@Gold_Convert
 set @Amount_Convert = -@Amount_Convert
 END
 
 
 if (@conv_Type=2 )
 begin
UPDATE [dbo].[tbl_Customer_Balance]
   SET 
   [Gold_Balance] = (@oldGoldBal - @Recv_Gold - @Recv_Gold2 - @Gold_Convert),
   [Amount_Balance] = (@oldAmountBal - @Recv_Amount - @Recv_Amount2 + @Amount_Convert)

 WHERE [dbo].[tbl_Customer_Balance].Cust_Id = @custid 
 end
 
  
 
 
 --Amount to Gold
 --case Gold Balance is neagtive
 if (@oldAmountBal < 0 and @conv_Type=3) BEGIN
 set @Gold_Convert = -@Gold_Convert
 set @Amount_Convert = -@Amount_Convert
 END


  if (@conv_Type=3 )
 begin
UPDATE [dbo].[tbl_Customer_Balance]
   SET 
   [Gold_Balance] = (@oldGoldBal - @Recv_Gold - @Recv_Gold2 + @Gold_Convert),
   [Amount_Balance] = (@oldAmountBal - @Recv_Amount - @Recv_Amount2 - @Amount_Convert)

 WHERE [dbo].[tbl_Customer_Balance].Cust_Id = @custid 

 end

 UPDATE tbl_Customer set Transdate = getdate() where Cust_ID = @custid

 
END
