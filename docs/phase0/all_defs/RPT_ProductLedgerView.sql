




CREATE VIEW [dbo].[RPT_ProductLedgerView]
AS

----########### Gold Cast View #############----
SELECT     Order_no_orignal, Order_no, Order_Date,Trans_Type, Customer_ID, Cust_Name,Pro_ID, Pro_Name, Cast_Weight, 
0 AS no_of_Pieces , -Cast_Weight as wWeight 
FROM         RPT_GoldCast

union all

	----########### Gold Cast Jewellery View #############----
SELECT Order_no_orignal,[Order_no],[Order_Date],Trans_Type,[Customer_ID],[Cust_Name],Pro_ID, [Pro_Name],[Cast_Weight]
      ,-[no_of_Pieces],-Cast_Weight as wWeight
  FROM [dbo].[RPT_GoldCastJewellery]
  
  union all
  
  ----########### Jewellery Order View #############----
  SELECT Order_no_orignal,[Order_no],[Order_Date],Trans_Type,[Customer_ID],[Cust_Name],Pro_ID,[Pro_Name],[Item_Weight]
      ,-[No_Of_Pieces],-[Item_Weight] as wWeight
  FROM [dbo].[RPT_JwelleryOrder]
  
  union all
  
  ----########### Jewellery Received View #############----
  SELECT Order_no_orignal,[Order_no],[Order_Date],Trans_Type,[Customer_ID] ,[Cust_Name],Pro_ID,[Pro_Name],[Cast_Weight],
  [no_of_Pieces],Cast_Weight as wWeight
      FROM [dbo].[RPT_JewelleryReceived]
      
      
      union all
      
 ----########### Sale Return View #############----
      SELECT Order_no_orignal,[Order_no],[Order_Date],Trans_Type,[Customer_ID] ,[Cust_Name],Pro_ID,[Pro_Name],[Cast_Weight],
  [no_of_Pieces],Cast_Weight as wWeight
  
  FROM [dbo].[RPT_SaleReturn]




