-- GoldVault — Phase 5 batch 5.2: product picture sharing (spec 9.10)
ALTER TABLE companies ADD COLUMN share_within_company boolean NOT NULL DEFAULT true;
ALTER TABLE companies ADD COLUMN share_cross_company boolean NOT NULL DEFAULT false;
ALTER TABLE companies ADD COLUMN share_watermark boolean NOT NULL DEFAULT false;

ALTER TABLE products ADD COLUMN share_within boolean NOT NULL DEFAULT false;
ALTER TABLE products ADD COLUMN share_cross boolean NOT NULL DEFAULT false;
ALTER TABLE products ADD COLUMN category text;
ALTER TABLE products ADD COLUMN source_company_name text;
ALTER TABLE products ADD COLUMN imported_from_product_id uuid;

-- Platform-managed grants (no RLS: platform table, like the module registry).
-- Both directions are independent and either can be suspended at any time.
CREATE TABLE sharing_grants (
    company_id     uuid PRIMARY KEY REFERENCES companies(id),
    can_share_out  boolean NOT NULL DEFAULT false,
    can_receive_in boolean NOT NULL DEFAULT false,
    updated_by     uuid REFERENCES employees(id),
    created_at     timestamptz NOT NULL DEFAULT now(),
    updated_at     timestamptz NOT NULL DEFAULT now()
);
