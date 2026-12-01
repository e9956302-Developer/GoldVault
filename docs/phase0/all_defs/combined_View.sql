CREATE VIEW [dbo].[combined_View]
AS
SELECT [Order_no]
      ,[Order_Date]
      ,[Cust_Name]
      ,[type]
      ,[Pro_Name]
      ,[Net_weight]
      ,[Qty]
  FROM [Jewellers].[dbo].[GoldCastView]
union all

SELECT [Order_no]
      ,[Order_Date]
      ,[Cust_Name]
      ,[type]
      ,[Pro_Name]
      ,[Net_weight]
      ,[Qty]
  FROM [Jewellers].[dbo].[GoldCastJewelleryView]

union all

SELECT [Order_no]
      ,[Order_Date]
      ,[Cust_Name]
      ,[type]
      ,[Pro_Name]
      ,[Item_Weight]
      ,[Qty]
  FROM [Jewellers].[dbo].[JewelleryRecievedView]
