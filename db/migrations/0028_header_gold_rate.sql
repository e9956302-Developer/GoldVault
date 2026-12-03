-- 0028: Gold rate lives on the document HEADER only (owner ruling, 3 Dec 2026,
-- spec decision 25). Every 1-to-many transaction family that needs a gold
-- rate stores it ONCE on the parent document; the repeated per-line column
-- is removed. Existing documents take their header rate from their first
-- line (all lines of a document were entered at one agreed rate in
-- practice; the pilot database holds test data only). Formula inputs are
-- unchanged — services now pass the header rate into the same per-line
-- computations.

-- Gold Cast
ALTER TABLE gold_cast_documents ADD COLUMN gold_rate numeric(18,2) NOT NULL DEFAULT 0;
UPDATE gold_cast_documents d SET gold_rate = COALESCE(
  (SELECT l.gold_rate FROM gold_cast_lines l WHERE l.document_id = d.id LIMIT 1), 0);
ALTER TABLE gold_cast_lines DROP COLUMN gold_rate;

-- Gold Cast Jewellery
ALTER TABLE gold_cast_jewellery_documents ADD COLUMN gold_rate numeric(18,2) NOT NULL DEFAULT 0;
UPDATE gold_cast_jewellery_documents d SET gold_rate = COALESCE(
  (SELECT l.gold_rate FROM gold_cast_jewellery_lines l WHERE l.document_id = d.id LIMIT 1), 0);
ALTER TABLE gold_cast_jewellery_lines DROP COLUMN gold_rate;

-- Jewellery Order
ALTER TABLE jewellery_order_documents ADD COLUMN gold_rate numeric(18,2) NOT NULL DEFAULT 0;
UPDATE jewellery_order_documents d SET gold_rate = COALESCE(
  (SELECT l.gold_rate FROM jewellery_order_lines l WHERE l.document_id = d.id LIMIT 1), 0);
ALTER TABLE jewellery_order_lines DROP COLUMN gold_rate;

-- Jewellery Receive
ALTER TABLE jewellery_receive_documents ADD COLUMN gold_rate numeric(18,2) NOT NULL DEFAULT 0;
UPDATE jewellery_receive_documents d SET gold_rate = COALESCE(
  (SELECT l.gold_rate FROM jewellery_receive_lines l WHERE l.document_id = d.id LIMIT 1), 0);
ALTER TABLE jewellery_receive_lines DROP COLUMN gold_rate;

-- Old Gold Purchase
ALTER TABLE old_gold_purchase_documents ADD COLUMN gold_rate numeric(18,2) NOT NULL DEFAULT 0;
UPDATE old_gold_purchase_documents d SET gold_rate = COALESCE(
  (SELECT l.gold_rate FROM old_gold_purchase_lines l WHERE l.document_id = d.id LIMIT 1), 0);
ALTER TABLE old_gold_purchase_lines DROP COLUMN gold_rate;

-- Ready-made Sales
ALTER TABLE sales_documents ADD COLUMN gold_rate numeric(18,2) NOT NULL DEFAULT 0;
UPDATE sales_documents d SET gold_rate = COALESCE(
  (SELECT l.gold_rate FROM sales_lines l WHERE l.document_id = d.id LIMIT 1), 0);
ALTER TABLE sales_lines DROP COLUMN gold_rate;
