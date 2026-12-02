-- GoldVault — Phase 5 batch 5.1: Photos & Attachments (spec 9.8) + CRM (spec 9.9)
CREATE TABLE attachments (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id   uuid NOT NULL REFERENCES companies(id),
    entity_table text NOT NULL,   -- stock_items | jewellery_order_documents | repair_documents | workshop_documents | parties | products | old_gold_purchase_lines ...
    entity_id    uuid NOT NULL,
    kind         text NOT NULL DEFAULT 'photo',  -- photo | cnic_front | cnic_back | document
    file_name    text NOT NULL,
    mime_type    text NOT NULL,
    size_bytes   int NOT NULL,
    storage_key  text NOT NULL,   -- per-company key in the object store
    caption      text,
    uploaded_by  uuid REFERENCES employees(id),
    created_at   timestamptz NOT NULL DEFAULT now(),
    deleted_at   timestamptz, deleted_by uuid, delete_reason text
);
CREATE INDEX attachments_entity_idx ON attachments (entity_table, entity_id) WHERE deleted_at IS NULL;
ALTER TABLE attachments ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON attachments USING (company_id = current_setting('app.company_id', true)::uuid);

ALTER TABLE parties ADD COLUMN birthday date;
ALTER TABLE parties ADD COLUMN anniversary date;

CREATE TABLE crm_templates (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id uuid NOT NULL REFERENCES companies(id),
    kind       text NOT NULL,  -- balance_followup | order_ready | repair_ready | occasion | owner_summary
    body       text NOT NULL,
    is_active  boolean NOT NULL DEFAULT true,
    created_by uuid REFERENCES employees(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    deleted_at timestamptz, deleted_by uuid, delete_reason text
);
ALTER TABLE crm_templates ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON crm_templates USING (company_id = current_setting('app.company_id', true)::uuid);

CREATE TABLE message_log (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id    uuid NOT NULL REFERENCES companies(id),
    party_id      uuid REFERENCES parties(id),
    recipient     text,   -- number/address as sent
    channel       text NOT NULL,  -- whatsapp | sms | email
    template_kind text,
    body          text NOT NULL,
    status        text NOT NULL DEFAULT 'queued',  -- queued | sent | failed
    provider_ref  text,
    sent_by       uuid REFERENCES employees(id),
    created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX message_log_party_idx ON message_log (party_id, created_at DESC);
ALTER TABLE message_log ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON message_log USING (company_id = current_setting('app.company_id', true)::uuid);
