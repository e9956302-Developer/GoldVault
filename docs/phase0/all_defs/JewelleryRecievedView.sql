CREATE VIEW [dbo].[JewelleryRecievedView]
AS

SELECT     dbo.tbl_JewelleryRecievedHead.Order_no, dbo.tbl_JewelleryRecievedHead.Order_Date, dbo.tbl_Customer.Cust_Name, 'JR' AS type, dbo.tbl_Product.Pro_Name, 
                      dbo.tbl_JewelleryRecievedDetail1.Item_Weight, dbo.tbl_JewelleryRecievedDetail1.No_Of_Piece AS Qty
FROM         dbo.tbl_Customer INNER JOIN
                      dbo.tbl_JewelleryRecievedHead ON dbo.tbl_Customer.Cust_ID = dbo.tbl_JewelleryRecievedHead.Customer_ID INNER JOIN
                      dbo.tbl_JewelleryRecievedDetail1 ON dbo.tbl_JewelleryRecievedHead.Order_no = dbo.tbl_JewelleryRecievedDetail1.Order_No INNER JOIN
                      dbo.tbl_Product ON dbo.tbl_JewelleryRecievedDetail1.Pro_Id = dbo.tbl_Product.Pro_ID
