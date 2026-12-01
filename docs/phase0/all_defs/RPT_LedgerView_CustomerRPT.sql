

















CREATE VIEW [dbo].[RPT_LedgerView_CustomerRPT]
AS
----########### Gold Cast View #############----
SELECT     Order_no_orignal, Order_no, Order_Date, Trans_Type, Customer_ID, Cust_Name, Cell, Pro_Name, Cast_Weight, 1 AS no_of_Pieces, Waste, Impurity, 0 AS Polish, 0 AS Mul_Factor, Net_weight, 
labour, Gold_Rate, (Recieve_Amount + Recieve_Labour) as Recieve_Amount , CASE WHEN Recieve_Amount > 0 THEN 0 ELSE Recieve_Gold END AS Recieve_Gold, 0 AS Amount_Paid, 0 AS Gold_Paid,
case when [Gold_Balance]>=0 then 	(Recieve_Amount+Gold_Price)  else	-(Recieve_Amount+Gold_Price) end  as Amount_convert, 
case when [Gold_Balance]>=0 then 	-(Rec_Gold_For_Amount+Gold_Convert)  else	(Rec_Gold_For_Amount+Gold_Convert) end  as Gold_Convert, 
Gold_Price,  Recieve_Labour, Gold_Balance, Amount_Balance,0 as otherAmount,0 as discount, comments,transdate
FROM         RPT_GoldCast

union all



----########### Gold Cast Jewellery View #############----
SELECT Order_no_orignal,[Order_no],[Order_Date],[Trans_Type],[Customer_ID],[Cust_Name],[Cell],[Pro_Name],[Cast_Weight]
      ,[no_of_Pieces],0 as waste , 0 as impurity,0 as [Polish], Mul_Factor,[Net_weight],[labour],[GoldRate],
      (Recieve_Amount + Recieve_Labour ) as Recieve_Amount,
      [Recieve_Gold] =  CASE WHEN Recieve_Amount >  0 then 0 else Recieve_Gold end
      ,0 as Amount_Paid, 0 as Gold_Paid, 
      case when [Gold_Balance]>=0 then 	Recieve_Amount-Gold_Price  else	Recieve_Amount+Gold_Price end  as Amount_convert, 
           
      case when [Gold_Balance]>=0 then 	
			case when Recieve_Amount>0 then -Rec_Gold_For_Amount - Gold_Convert else -Gold_Convert end
			
			else	
			case when Recieve_Amount>0 then	-Rec_Gold_For_Amount + Gold_Convert else  Gold_Convert end  
			
			end  as Gold_Convert, 
            
      [Gold_Price],[Recieve_Labour],[Gold_Balance],[Amount_Balance],0 as otherAmount,0 as discount,  comments, transdate
  FROM [dbo].[RPT_GoldCastJewellery]
  
  union all
  
----########### Jewellery Order Detail #############----
SELECT Order_no_orignal,[Order_no],[Order_Date],[Trans_Type],[Customer_ID],[Cust_Name],[Cell],[Pro_Name],[Item_Weight]
,[No_Of_Pieces],0 as waste , 0 as impurity,[Polish],0 as Mul_Factor,[Total_weight],[Labour], 
[Gold_Rate],0 as [Receive_amount], 0 as [Recieve_Gold]
,0 as Amount_Paid, 0 as Gold_Paid,( total_Amount ) as Amount_convert, 0 as [Gold_Convert],[Gold_Price],
0 as  [Recieve_Labour],[Gold_Balance],[Amount_Balance],0 as otherAmount,0 as discount,  '' as comments  , transdate
FROM [dbo].[RPT_JwelleryOrder]

union all

----########### Jewellery Order Head #############----
SELECT     tbl_JewelleryOrderHead.Order_no AS Order_no_orignal, 'JO-' + RIGHT('00000000' + CONVERT(varchar(10), tbl_JewelleryOrderHead.Order_no), 7) AS Order_no, tbl_JewelleryOrderHead.Order_Date, 
                      'JO' AS Trans_Type, tbl_JewelleryOrderHead.Customer_ID, tbl_Customer.Cust_Name, tbl_Customer.Cell,  
                      tbl_JewelleryOrderHead.comments as Pro_Name, 0 as Item_Weight, 0 as No_Of_Pieces,0 as waste ,0 as impurity , 0 as Polish,0 as Mul_Factor, 0 as Total_weight, 
                      0 as Labour,0 as GoldRate,tbl_JewelleryOrderHead.Receive_amount,0 as [Recieve_Gold]
                      ,0 as Amount_Paid, 0 as Gold_Paid,0 as Amount_convert, 
                      0 as [Gold_Convert],0 as [Gold_Price],
                      0 as  [Recieve_Labour],tbl_JewelleryOrderHead.Gold_Balance,tbl_JewelleryOrderHead.Amount_Balance,tbl_JewelleryOrderHead.otherAmount, 
                      tbl_JewelleryOrderHead.discount,'' as comments,tbl_JewelleryOrderHead.transdate

FROM         tbl_Customer INNER JOIN
                      tbl_JewelleryOrderHead ON tbl_Customer.Cust_ID = tbl_JewelleryOrderHead.Customer_ID 
union all
  
----########### Jewellery Received View #############----
SELECT Order_no_orignal,[Order_no],[Order_Date],[Trans_Type],[Customer_ID] ,[Cust_Name],[Cell],[Pro_Name],[Cast_Weight],
  [no_of_Pieces],0 as waste , 0 as impurity,0 as [Polish],Mul_Factor,[Net_weight],[labour],[GoldRate],0 as Recieve_Amount, 
  0 as [Recieve_Gold], [Paid_Amount]+[Paid_Labour] as Paid_Amount,
CASE WHEN Paid_Amount >  0 then 0 else Paid_Gold end as Paid_Gold, 
      case when [Gold_Balance]>=0 then Paid_Amount-[Gold_Price] else Paid_Amount-[Gold_Price] end  as Amount_convert, 
      case when [Gold_Balance]>=0 then 
					case when Paid_Amount>0 then -Gold_Convert + Paid_Gold	else	-Gold_Convert 	end
				else 
					case when Paid_Amount>0 then Gold_Convert + Paid_Gold	else    Gold_Convert end
				end  as Gold_Convert, 
 
      [Gold_Price],[Paid_Labour]
      ,[Gold_Balance],[Amount_Balance] ,0 as otherAmount,0 as discount, comments,transdate 
      FROM [dbo].[RPT_JewelleryReceived]
      
      
      union all
      
 ----########### Sale Return View #############----
      SELECT Order_no_orignal,[Order_no],[Order_Date],[Trans_Type],[Customer_ID] ,[Cust_Name],[Cell],[Pro_Name],[Cast_Weight],
  [no_of_Pieces],0 as waste , 0 as impurity,0 as [Polish],Mul_Factor,[Net_weight],[labour],[GoldRate],0 as Recieve_Amount, 0 as [Recieve_Gold], 
  [Paid_Amount] as Paid_Amount,
CASE WHEN Paid_Amount >  0 then 0 else Paid_Gold end as Paid_Gold, 
      case when [Gold_Balance]>0 then Paid_Amount else -Paid_Amount end  as Amount_convert, 
      case when [Gold_Balance]>=0 then 
					case when Paid_Amount>0 then -Gold_Convert + Paid_Gold	else	-Gold_Convert 	end
				else 
					case when Paid_Amount>0 then Gold_Convert + Paid_Gold	else    Gold_Convert end
				end  as Gold_Convert,  
      [Gold_Price],[Paid_Labour],
      [Gold_Balance],[Amount_Balance],0 as otherAmount,0 as discount, comments,transdate
      
        FROM [dbo].[RPT_SaleReturn]

union all

----########### Gold Cash Payment #############----
SELECT Order_no_orignal, [Order_no] , [payment_Date] as [Order_Date],'PT' as [Trans_Type],[Cust_ID] as [Customer_ID],[Cust_Name],
'' as [Cell],'G:' + str( GoldForAmount,8,2) + '/'  + 'A:' + str(amountForGold,8,2) + ''  as [Pro_Name],0 as [Cast_Weight],
 0 as [no_of_Pieces],0 as waste , 0 as impurity,0 as [Polish],0 as Mul_Factor,
 0 as [Net_weight],0 as [labour],[Gold_Rate],0 as Recieve_Amount, 0 as [Recieve_Gold], 
CASE WHEN  GoldForAmount > 0 THEN Paid_Amount+amountForGold ELSE Paid_Amount+amountForGold+Paid_Amount2 END AS Paid_Amount,
CASE WHEN amountForGold > 0 THEN  paid_Gold+GoldForAmount ELSE paid_Gold+GoldForAmount+paid_Gold2 END AS Paid_Gold,
CASE 
WHEN  conv_ID = 1 then 
case WHEN  GoldForAmount > 0 THEN Paid_Amount2 - amountForGold  else - amountForGold end
when  conv_ID = 2 then 
	case WHEN  GoldForAmount > 0 THEN 
		case when [Gold_Balance] >= 0 then 
			Amount_Convert + Paid_Amount2 - amountForGold  
		else
			-Amount_Convert + Paid_Amount2 - amountForGold 
		end
		
	else 
		case when [Gold_Balance] >= 0 then 
			Amount_Convert - amountForGold 
		else
			-Amount_Convert - amountForGold 
		end
	end

when  conv_ID = 3 then 
	case WHEN  GoldForAmount > 0 THEN 
		case when [Amount_Balance] >= 0 then 
			-Amount_Convert + Paid_Amount2 - amountForGold  
		else
			Amount_Convert + Paid_Amount2 - amountForGold  
		end
		
	else 
		case when [Amount_Balance] >= 0 then 
			-Amount_Convert - amountForGold 
		else
			Amount_Convert - amountForGold 
		end
		
	end
	
End as Amount_Convert,
  
  CASE 
  WHEN  conv_ID = 1 then 
  case when amountForGold > 0 then paid_Gold2 - GoldForAmount else - GoldForAmount end 
  
  when  conv_ID = 2 then 
		case when amountForGold > 0 then 
			case when Gold_Balance >= 0 then
				[Gold_Convert] + paid_Gold2 - GoldForAmount 
			else
				-[Gold_Convert] + paid_Gold2 - GoldForAmount 
			end
			
		else 
			case when Gold_Balance >= 0 then
				-[Gold_Convert] - GoldForAmount 
			else
				[Gold_Convert] - GoldForAmount 
			end
			
		end 
  
  when  conv_ID = 3 then 
		case when amountForGold > 0 then 
			case when [Amount_Balance] >= 0 then
				[Gold_Convert] + paid_Gold2 - GoldForAmount 
			else
				-[Gold_Convert] + paid_Gold2 - GoldForAmount 
			end
			
		else 
			case when [Amount_Balance] >= 0 then
				[Gold_Convert] -  GoldForAmount 
			else
				-[Gold_Convert] -  GoldForAmount 
			end
			
		end 
  
  End as [Gold_Convert],
  
  0 as [Gold_Price],0 as [Recieve_Labour]
      ,0 as [Gold_Balance],0 as [Amount_Balance] ,0 as otherAmount,0 as discount, comments,transdate
  FROM [Jewellers].[dbo].[RPT_GoldCashPayment]

union all

----########### Gold Cash Received #############----
SELECT Order_no_orignal, [Order_no] , [receive_Date] as [Order_Date],'RT' as [Trans_Type],[Cust_ID] as [Customer_ID],[Cust_Name],
'' as [Cell],'G:' + str( GoldForAmount,8,2) + '/'  + 'A:' + str(amountForGold,8,2) + ''  as [Pro_Name],0 as [Cast_Weight],
 0 as [no_of_Pieces],0 as waste , 0 as impurity,0 as [Polish],0 as Mul_Factor,
 0 as [Net_weight],0 as [labour],[Gold_Rate],

CASE 
WHEN  GoldForAmount > 0 THEN [Recv_Amount] + amountForGold 
ELSE [Recv_Amount]+amountForGold+ [Recv_Amount2] END AS Recieve_Amount,

CASE 
WHEN amountForGold > 0 THEN [Recv_Gold] +GoldForAmount 
ELSE [Recv_Gold]  + GoldForAmount+[Recv_Gold2] END AS [Recieve_Gold],
  0 as Paid_Amount,0 as Paid_Gold,
    CASE 
  WHEN  conv_ID = 1 then  case when GoldForAmount > 0 then -[Recv_Amount2] + amountForGold else amountForGold end
  when  conv_ID = 2 then
		case when GoldForAmount > 0 then  
			case when Gold_Balance >= 0 then
				Amount_Convert - [Recv_Amount2] + amountForGold 
			else
				-Amount_Convert - [Recv_Amount2] + amountForGold 
			end
			
		else 
			case when Gold_Balance >= 0 then
				Amount_Convert + amountForGold 
			else
				-Amount_Convert + amountForGold 
			end 
			
		end   
  
  when  conv_ID = 3 then  
		case when GoldForAmount > 0 then 
			case when Amount_Balance >= 0 then
				-Amount_Convert - [Recv_Amount2] + amountForGold 
			else
				Amount_Convert - [Recv_Amount2] + amountForGold 
			end 
			
		else  
			case when Amount_Balance >= 0 then 
				-Amount_Convert + amountForGold 
			else
				Amount_Convert + amountForGold 
			end
			
		end
  
  end as Amount_Convert,

  CASE 
  WHEN  conv_ID = 1 then 
  case when amountForGold > 0 then  -[Recv_Gold2] + GoldForAmount else  GoldForAmount end
  
  when  conv_ID = 2 then 
		case when amountForGold > 0 then  
			case when Gold_Balance >= 0 then
				-[Gold_Convert]  - [Recv_Gold2] + GoldForAmount 
			else
				[Gold_Convert]  - [Recv_Gold2] + GoldForAmount 
			end
			
		else 
			case when Gold_Balance >= 0 then
				-[Gold_Convert] + GoldForAmount 
			else
				[Gold_Convert] + GoldForAmount 
			end
			
		end
  
  when  conv_ID = 3 then 
		case when amountForGold > 0 then 
			case when Amount_Balance >= 0 then
				[Gold_Convert] - [Recv_Gold2] + GoldForAmount 
			else
				-[Gold_Convert] - [Recv_Gold2] + GoldForAmount 
			end 
			
		else 
			case when Amount_Balance >= 0 then
				[Gold_Convert] + GoldForAmount 
			else
				-[Gold_Convert] + GoldForAmount 
			end
			
		end
  
  End as [Gold_Convert],
  
  0 as [Gold_Price],0 as [Recieve_Labour]
      ,0 as [Gold_Balance],0 as [Amount_Balance] ,0 as otherAmount,0 as discount, comments,transdate
  FROM [dbo].[RPT_GoldCashReceive]






