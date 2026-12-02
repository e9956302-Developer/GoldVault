-- GoldVault — product categories (owner request, 2026-12-02).
-- Categories become a managed master per company instead of free text.
-- products.category (text) is kept as the display label the sharing/design
-- library reads; the Products API keeps it in sync with the category name.
-- products.category_id is the managed link.

CREATE TABLE product_categories (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id uuid NOT NULL REFERENCES companies(id),
    name       text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    deleted_at timestamptz, deleted_by uuid, delete_reason text
);
CREATE UNIQUE INDEX product_categories_live_name ON product_categories (company_id, name) WHERE deleted_at IS NULL;
ALTER TABLE product_categories ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON product_categories USING (company_id = current_setting('app.company_id', true)::uuid);

ALTER TABLE products ADD COLUMN category_id uuid REFERENCES product_categories(id);

-- Backfill: turn each company's existing free-text categories into managed
-- categories and link the products that carry them. Runs as the migration
-- role (RLS bypassed for table owners in this setup, as in earlier backfills).
INSERT INTO product_categories (company_id, name)
SELECT DISTINCT company_id, category FROM products
 WHERE category IS NOT NULL AND category <> '' AND deleted_at IS NULL
ON CONFLICT DO NOTHING;

UPDATE products p
   SET category_id = c.id
  FROM product_categories c
 WHERE c.company_id = p.company_id AND c.name = p.category
   AND p.category IS NOT NULL AND p.category <> '' AND c.deleted_at IS NULL;
