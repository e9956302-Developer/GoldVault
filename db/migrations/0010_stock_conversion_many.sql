-- GoldVault — Stock Conversion generalized (owner request, 2 Dec 2026; spec decision 24):
-- one product into many, many into one, many into many. The document now has
-- OUT lines (stock_conversion_lines, as before) and IN lines (new table);
-- the original single-target head fields stay for backward compatibility.
ALTER TABLE stock_conversion_documents ALTER COLUMN target_product_id DROP NOT NULL;

CREATE TABLE stock_conversion_in_lines (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    document_id uuid NOT NULL REFERENCES stock_conversion_documents(id),
    product_id  uuid NOT NULL REFERENCES products(id),
    qty         numeric(16,3) NOT NULL DEFAULT 0,
    weight      numeric(16,3) NOT NULL DEFAULT 0
);
CREATE INDEX stock_conversion_in_lines_doc_idx ON stock_conversion_in_lines (document_id);
ALTER TABLE stock_conversion_in_lines ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON stock_conversion_in_lines USING (
  EXISTS (SELECT 1 FROM stock_conversion_documents d WHERE d.id = document_id AND d.company_id = current_setting('app.company_id', true)::uuid));
