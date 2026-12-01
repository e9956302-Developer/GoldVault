


CREATE VIEW [dbo].[RPT_JewelleryReceivesaleReturn]
AS



SELECT [Order_no_orignal]
      ,[Order_no]
      ,[Order_Date]
      ,[Trans_Type]
      ,[Customer_ID]
      ,[Cust_Name]
      ,[Cell]
      ,[Pro_Name]
      ,[Cast_Weight]
      ,[no_of_Pieces]
      ,[Net_weight]
      ,[Labour]
      ,[GoldRate]
      ,[Paid_Amount]
      ,[Rec_Gold_For_Amount]
      ,[Paid_Gold]
      ,[Gold_Convert]
      ,[Gold_Price]
      ,[Paid_Labour]
      ,[Gold_Balance]
      ,[Amount_Balance]
      ,[Mul_Factor]
      ,[Pro_ID]
      ,[comments]
      ,[transdate]
      ,[Expr1]
  FROM [dbo].[RPT_SaleReturn]


union all
SELECT [Order_no_orignal]
      ,[Order_no]
      ,[Order_Date]
      ,[Trans_Type]
      ,[Customer_ID]
      ,[Cust_Name]
      ,[Cell]
      ,[Pro_Name]
      ,[Cast_Weight]
      ,[no_of_Pieces]
      ,[Net_weight]
      ,[Labour]
      ,[GoldRate]
      ,[Paid_Amount]
      ,[Rec_Gold_For_Amount]
      ,[Paid_Gold]
      ,[Gold_Convert]
      ,[Gold_Price]
      ,[Paid_Labour]
      ,[Gold_Balance]
      ,[Amount_Balance]
      ,[Mul_Factor]
      ,[Pro_ID]
      ,[comments]
      ,[transdate]
      ,[Expr1]
  FROM [dbo].[RPT_JewelleryReceived]







