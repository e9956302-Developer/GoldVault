
create VIEW [dbo].[View_ProductList]
AS
SELECT     CONVERT(varchar, Pro_ID) + '  - ' + Pro_Name AS ProductList, PRO_ID
FROM         dbo.tbl_Product

