-- =============================================
-- Author:		<Author,,Name>
-- Alter date: <Alter Date,,>
-- Description:	<Description,,>
-- =============================================
CREATE PROCEDURE [dbo].[LedgerSP] 
	-- Add the parameters for the stored procedure here
@fromDate datetime,
@toDate datetime 

AS
BEGIN
	-- SET NOCOUNT ON added to prevent extra result sets from
	-- interfering with SELECT statements.
	SET NOCOUNT ON;
set @fromDate = (SELECT DATEADD(day,-1,@fromDate))

---@@@@@@ Setting Opening Closing table first @@@@@@@@@
exec [openingClosingBalGold] @fromDate,@toDate
--@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@

----########### Gold Cast View #############----
SELECT [Order_no],[Order_Date],[Trans_Type],[Customer_ID],[Cust_Name],[Cell]
      ,[Pro_Name],[Cast_Weight],1 as [no_of_Pieces],[Waste],[Impurity],0 as [Polish],[Net_weight]
      ,[labour],[Gold_Rate],[Recieve_Amount],[Recieve_Gold],[Gold_Convert],[Gold_Price],
      [Recieve_Labour],[Gold_Balance],[Amount_Balance]  
      into ##myTmp
      FROM [dbo].[RPT_GoldCast]

union all

----########### Gold Cast Jewellery View #############----
SELECT [Order_no],[Order_Date],[Trans_Type],[Customer_ID],[Cust_Name],[Cell],[Pro_Name],[Cast_Weight]
      ,[no_of_Pieces],0 as waste , 0 as impurity,0 as [Polish],[Net_weight],[labour],[GoldRate],[Recieve_Amount],[Recieve_Gold]
      ,[Gold_Convert],[Gold_Price],[Recieve_Labour],[Gold_Balance],[Amount_Balance]
  FROM [dbo].[RPT_GoldCastJewellery]
  
  union all
  
  ----########### Jewellery Order View #############----
  SELECT [Order_no],[Order_Date],[Trans_Type],[Customer_ID],[Cust_Name],[Cell],[Pro_Name],[Item_Weight]
      ,[No_Of_Pieces],0 as waste , 0 as impurity,[Polish],[Total_weight],[Labour], [Gold_Rate],[Receive_amount],0 as [Recieve_Gold]
      ,0 as [Gold_Convert],[Gold_Price],0 as  [Recieve_Labour],[Gold_Balance],[Amount_Balance]
  FROM [dbo].[RPT_JwelleryOrder]
  
  union all
  
  ----########### Jewellery Received View #############----
  SELECT [Order_no],[Order_Date],[Trans_Type],[Customer_ID] ,[Cust_Name],[Cell],[Pro_Name],[Cast_Weight],
  [no_of_Pieces],0 as waste , 0 as impurity,0 as [Polish],[Net_weight],[labour],[GoldRate],[Recieve_Amount]
      ,[Recieve_Gold],[Gold_Convert],[Gold_Price],[Recieve_Labour]
      ,[Gold_Balance],[Amount_Balance]  FROM [dbo].[RPT_JewelleryReceived]
      
      
      union all
      
      ----########### Sale Return View #############----
      SELECT [Order_no],[Order_Date],[Trans_Type],[Customer_ID] ,[Cust_Name],[Cell],[Pro_Name],[Cast_Weight],
  [no_of_Pieces],0 as waste , 0 as impurity,0 as [Polish],[Net_weight],[labour],[GoldRate],[Recieve_Amount]
      ,[Recieve_Gold],[Gold_Convert],[Gold_Price],[Recieve_Labour]
      ,[Gold_Balance],[Amount_Balance]  FROM [dbo].[RPT_SaleReturn]


SELECT     Order_no, Order_Date, Trans_Type, Customer_ID, Cust_Name, Cell, Pro_Name, Cast_Weight, no_of_Pieces, waste, impurity, Polish, Net_weight, labour, Recieve_Amount, Recieve_Gold, 
                      Gold_Convert, Gold_Price, Recieve_Labour, Gold_Balance, Amount_Balance, latest_OP_CL.op_bal_Amount ,
                       latest_OP_CL.op_bal_Gold , latest_OP_CL.cl_bal_Amount , latest_OP_CL.cl_bal_Gold 
FROM         [##myTmp] CROSS JOIN
                      latest_OP_CL
where [Order_Date] between @fromDate and @toDate


drop table ##myTmp

end
