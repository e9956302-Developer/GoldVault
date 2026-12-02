-- GoldVault — Phase 4 batch 4.2: print templates (spec section 10)
-- Data and design are separate: a template is HTML/CSS with {{placeholders}};
-- company_id NULL = the platform default every company inherits until it
-- saves its own override for that document type.
CREATE TABLE print_templates (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id uuid REFERENCES companies(id),
    doc_type   text NOT NULL,
    name       text NOT NULL,
    html_body  text NOT NULL,
    css        text NOT NULL DEFAULT '',
    paper_size text NOT NULL DEFAULT 'A4',  -- A4 | A5 | thermal80
    is_active  boolean NOT NULL DEFAULT true,
    created_by uuid REFERENCES employees(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    deleted_at timestamptz, deleted_by uuid, delete_reason text
);
CREATE INDEX print_templates_lookup_idx ON print_templates (company_id, doc_type) WHERE deleted_at IS NULL AND is_active = true;
ALTER TABLE print_templates ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON print_templates USING (
  company_id IS NULL OR company_id = current_setting('app.company_id', true)::uuid);
