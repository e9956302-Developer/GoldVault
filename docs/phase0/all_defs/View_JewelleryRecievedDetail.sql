CREATE VIEW [dbo].[View_JewelleryRecievedDetail]
AS
SELECT     dbo.tbl_JewelleryRecievedDetail1.Voucher_No, dbo.tbl_JewelleryRecievedDetail1.Pro_Id, dbo.tbl_Product.Pro_Name, dbo.tbl_JewelleryRecievedDetail1.Item_Weight, 
                      dbo.tbl_JewelleryRecievedDetail1.No_Of_Piece, dbo.tbl_JewelleryRecievedDetail1.Rate, dbo.tbl_JewelleryRecievedDetail1.Net_weight, 
                      dbo.tbl_JewelleryRecievedDetail1.Labour, dbo.tbl_JewelleryRecievedDetail1.Order_No
FROM         dbo.tbl_JewelleryRecievedDetail1 INNER JOIN
                      dbo.tbl_Product ON dbo.tbl_JewelleryRecievedDetail1.Pro_Id = dbo.tbl_Product.Pro_ID
