












CREATE VIEW [dbo].[RPT_LedgerView]
AS
----########### Gold Cast View #############----
SELECT     Order_no_orignal, Order_no, Order_Date, Trans_Type, Customer_ID, Cust_Name, Cell, Pro_Name, Cast_Weight, 1 AS no_of_Pieces, Waste, Impurity, 0 AS Polish, 0 AS Mul_Factor, Net_weight, 
                      labour, Gold_Rate, (Recieve_Amount + Recieve_Labour) as Recieve_Amount , CASE WHEN Recieve_Amount > 0 THEN 0 ELSE Recieve_Gold END AS Recieve_Gold, 0 AS Amount_Paid, 0 AS Gold_Paid, Gold_Price as Amount_convert, -Gold_Convert as Gold_Convert, Gold_Price, 
                      Recieve_Labour, Gold_Balance, Amount_Balance, comments , transdate
FROM         RPT_GoldCast

union all

	----########### Gold Cast Jewellery View #############----
SELECT Order_no_orignal,[Order_no],[Order_Date],[Trans_Type],[Customer_ID],[Cust_Name],[Cell],[Pro_Name],[Cast_Weight]
      ,[no_of_Pieces],0 as waste , 0 as impurity,0 as [Polish],0 as Mul_Factor,[Net_weight],[labour],[GoldRate],(Recieve_Amount + Recieve_Labour) as Recieve_Amount,
      [Recieve_Gold] =  CASE WHEN Recieve_Amount >  0 then 0 else Recieve_Gold end
      ,0 as Amount_Paid, 0 as Gold_Paid, [Gold_Price] as Amount_convert,-[Gold_Convert],[Gold_Price],[Recieve_Labour],[Gold_Balance],
	  [Amount_Balance], comments, transdate
  FROM [dbo].[RPT_GoldCastJewellery]
  
  union all
  
  ----########### Jewellery Order head #############----
 
SELECT     tbl_JewelleryOrderHead.Order_no AS Order_no_orignal, 'JO-' + RIGHT('00000000' + CONVERT(varchar(10), tbl_JewelleryOrderHead.Order_no), 7) AS Order_no, tbl_JewelleryOrderHead.Order_Date, 
                      'JO' AS Trans_Type, tbl_JewelleryOrderHead.Customer_ID, tbl_Customer.Cust_Name, tbl_Customer.Cell, 
                      tbl_JewelleryOrderHead.comments as Pro_Name, 0 as Item_Weight, 0 as No_Of_Pieces, 
                      0 AS waste, 0 AS impurity,0 as [Polish], 0 AS Mul_Factor,0 as Total_weight, 0 as Labour,
                      0 as Gold_Rate,tbl_JewelleryOrderHead.Receive_amount, 
                      0 AS Recieve_Gold, 0 AS Amount_Paid, 0 AS Gold_Paid, 0 AS Amount_convert, 0 AS Gold_Convert,0 as Gold_Price, 
                      0 AS Recieve_Labour, tbl_JewelleryOrderHead.Gold_Balance, 
                      tbl_JewelleryOrderHead.Amount_Balance, tbl_JewelleryOrderHead.comments , tbl_JewelleryOrderHead.transdate
FROM         tbl_Customer INNER JOIN
                      tbl_JewelleryOrderHead ON tbl_Customer.Cust_ID = tbl_JewelleryOrderHead.Customer_ID

union all

----########### Jewellery Order Detail #############----
SELECT     tbl_JewelleryOrderHead.Order_no AS Order_no_orignal, 'JO-' + RIGHT('00000000' + CONVERT(varchar(10), tbl_JewelleryOrderHead.Order_no), 7) AS Order_no, tbl_JewelleryOrderHead.Order_Date, 
                      'JO' AS Trans_Type, tbl_JewelleryOrderHead.Customer_ID, tbl_Customer.Cust_Name, tbl_Customer.Cell, 
                      tbl_Product.Pro_Name, tbl_JewelleryOrderdetail.Item_Weight, tbl_JewelleryOrderdetail.No_Of_Pieces, 
                      0 as waste , 0 as impurity,[Polish],0 as Mul_Factor,
                      tbl_JewelleryOrderdetail.Total_weight, tbl_JewelleryOrderdetail.Labour,
                      tbl_JewelleryOrderdetail.Gold_Rate,
                      0 as Receive_amount, 0 as [Recieve_Gold],0 as Amount_Paid,
                      0 as Gold_Paid,0 as Amount_convert, 0 as [Gold_Convert],
                      tbl_JewelleryOrderdetail.Gold_Price,0 as  [Recieve_Labour],  
                      tbl_JewelleryOrderHead.Gold_Balance, tbl_JewelleryOrderHead.Amount_Balance, 
                      tbl_JewelleryOrderdetail.Description as comments, tbl_JewelleryOrderHead.transdate
FROM         tbl_Customer INNER JOIN
                      tbl_JewelleryOrderHead ON tbl_Customer.Cust_ID = tbl_JewelleryOrderHead.Customer_ID INNER JOIN
                      tbl_JewelleryOrderdetail ON tbl_JewelleryOrderHead.Order_no = tbl_JewelleryOrderdetail.Order_No INNER JOIN
                      tbl_Product ON tbl_JewelleryOrderdetail.Pro_ID = tbl_Product.Pro_ID
  union all
  
  ----########### Jewellery Received View #############----
  SELECT Order_no_orignal,[Order_no],[Order_Date],[Trans_Type],[Customer_ID] ,[Cust_Name],[Cell],[Pro_Name],[Cast_Weight],
  [no_of_Pieces],0 as waste , 0 as impurity,0 as [Polish],Mul_Factor,[Net_weight],[labour],[GoldRate],0 as Recieve_Amount, 
  0 as [Recieve_Gold], [Paid_Amount]+[Paid_Labour] as Paid_Amount,
      CASE WHEN Paid_Amount >  0 then 0 else Paid_Gold end as Paid_Gold, 
      [Gold_Price] as Amount_convert ,[Gold_Convert],[Gold_Price],[Paid_Labour]
      ,[Gold_Balance],[Amount_Balance] , comments , transdate
      
      FROM [dbo].[RPT_JewelleryReceived]
      
      
      union all
      
 ----########### Sale Return View #############----
      SELECT Order_no_orignal,[Order_no],[Order_Date],[Trans_Type],[Customer_ID] ,[Cust_Name],[Cell],[Pro_Name],[Cast_Weight],
  [no_of_Pieces],0 as waste , 0 as impurity,0 as [Polish],Mul_Factor,[Net_weight],[labour],[GoldRate],0 as Recieve_Amount, 0 as [Recieve_Gold], 
  [Paid_Amount] as Paid_Amount,
      CASE WHEN Paid_Amount >  0 then 0 else Paid_Gold end as Paid_Gold, Gold_Price as Amount_convert ,[Gold_Convert],[Gold_Price],[Paid_Labour]
      ,[Gold_Balance],[Amount_Balance], comments, transdate
      
        FROM [dbo].[RPT_SaleReturn]

union all
 ----########### Gold Cash Payment #############----
SELECT Order_no_orignal, [Order_no] , [payment_Date] as [Order_Date],'PT' as [Trans_Type],[Cust_ID] as [Customer_ID],[Cust_Name],
'' as [Cell],'G:' + str( GoldForAmount,8,2) + '/'  + 'A:' + str(amountForGold,8,2) + ''  as [Pro_Name],0 as [Cast_Weight],
 0 as [no_of_Pieces],0 as waste , 0 as impurity,0 as [Polish],0 as Mul_Factor,
 0 as [Net_weight],0 as [labour],[Gold_Rate],0 as Recieve_Amount, 0 as [Recieve_Gold], 
 
CASE WHEN  GoldForAmount > 0 THEN Paid_Amount+amountForGold ELSE Paid_Amount+Paid_Amount2+amountForGold END AS Paid_Amount,
CASE WHEN amountForGold > 0 THEN  paid_Gold+GoldForAmount ELSE paid_Gold+paid_Gold2+GoldForAmount END AS Paid_Gold,

CASE WHEN  conv_ID = 1 then 0  when  conv_ID = 2 then Amount_Convert when  conv_ID = 3 then - Amount_Convert  End as Amount_Convert,
  CASE WHEN  conv_ID = 1 then 0  when  conv_ID = 2 then -[Gold_Convert] when  conv_ID = 3 then [Gold_Convert]  End as [Gold_Convert],
  0 as [Gold_Price],0 as [Recieve_Labour]
      ,0 as [Gold_Balance],0 as [Amount_Balance] , comments, transdate
  FROM [Jewellers].[dbo].[RPT_GoldCashPayment]

union all
 ----########### Gold Cash Received #############----
SELECT Order_no_orignal, [Order_no] , [receive_Date] as [Order_Date],'RT' as [Trans_Type],[Cust_ID] as [Customer_ID],[Cust_Name],
'' as [Cell],'G:' + str( GoldForAmount,8,2) + '/'  + 'A:' + str(amountForGold,8,2) + ''  as [Pro_Name],0 as [Cast_Weight],
 0 as [no_of_Pieces],0 as waste , 0 as impurity,0 as [Polish],0 as Mul_Factor,
 0 as [Net_weight],0 as [labour],[Gold_Rate],

CASE WHEN  GoldForAmount > 0 THEN [Recv_Amount]+ amountForGold ELSE [Recv_Amount]+ [Recv_Amount2]+amountForGold END AS Recieve_Amount,
CASE WHEN amountForGold > 0 THEN [Recv_Gold] +GoldForAmount ELSE [Recv_Gold] +[Recv_Gold2] +GoldForAmount END AS [Recieve_Gold],
  0 as Paid_Amount,0 as Paid_Gold,
  CASE WHEN  conv_ID = 1 then 0  when  conv_ID = 2 then Amount_Convert when  conv_ID = 3 then - Amount_Convert  End as Amount_Convert,
  CASE WHEN  conv_ID = 1 then 0  when  conv_ID = 2 then -[Gold_Convert] when  conv_ID = 3 then [Gold_Convert]  End as [Gold_Convert],
  0 as [Gold_Price],0 as [Recieve_Labour]
      ,0 as [Gold_Balance],0 as [Amount_Balance] , comments, transdate
  FROM [dbo].[RPT_GoldCashReceive]



  union all

SELECT [Order_no_orignal] ,[Order_no] ,[Order_Date],[Trans_Type] ,[Customer_ID] ,[Cust_Name]  ,[Cell],[Pro_Name]
      ,[Cast_Weight] ,[no_of_Pieces] ,[Waste] ,[Impurity],[Polish] ,[Mul_Factor] ,[Net_weight] ,[labour] ,[Gold_Rate]
      ,[Recieve_Amount] ,[Recieve_Gold] ,[Amount_Paid] ,[Gold_Paid],[Amount_convert] ,[Gold_Convert] ,[Gold_Price]
	   ,[Recieve_Labour] ,[Gold_Balance] ,[Amount_Balance] ,[comments], transdate
	   FROM [dbo].[RPT_Expense]





