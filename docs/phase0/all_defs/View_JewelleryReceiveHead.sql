
CREATE VIEW [dbo].[View_JewelleryReceiveHead]
AS


  ----########### Jewellery Received View #############----
SELECT      'JR-' + RIGHT('00000000' + CONVERT(varchar(10), tbl_JewelleryReceiveHead.Order_no), 7) AS Order_no, 
                      tbl_JewelleryReceiveHead.Order_Date,  tbl_JewelleryReceiveHead.Customer_ID, tbl_Customer.Cust_Name,
                      tbl_JewelleryReceiveHead.Order_no AS Order_no_orignal,0 as salereturn
                      FROM         tbl_Customer INNER JOIN
                      tbl_JewelleryReceiveHead ON tbl_Customer.Cust_ID = tbl_JewelleryReceiveHead.Customer_ID
WHERE     (tbl_JewelleryReceiveHead.saleReturn = 0)

      
      union all
/*--########### Sale Return View #############----*/
SELECT      'SR-' + RIGHT('00000000' + CONVERT(varchar(10), tbl_JewelleryReceiveHead.Order_no), 7) AS Order_no, 
                      tbl_JewelleryReceiveHead.Order_Date,  tbl_JewelleryReceiveHead.Customer_ID, tbl_Customer.Cust_Name,
                      tbl_JewelleryReceiveHead.Order_no AS Order_no_orignal,1 as salereturn
                      FROM         tbl_Customer INNER JOIN
                      tbl_JewelleryReceiveHead ON tbl_Customer.Cust_ID = tbl_JewelleryReceiveHead.Customer_ID
WHERE     (tbl_JewelleryReceiveHead.saleReturn = 1)



