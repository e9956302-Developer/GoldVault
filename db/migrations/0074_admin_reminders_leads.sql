-- GoldVault migration 0074 — SaaS Admin Reminders + Leads/Potential
-- Customers (owner-approved plan goldvault-saas-admin-options-1-8-plan.md,
-- Phase A options 1 + 2; option 4 Trial Expiry/Renewals reads the existing
-- subscription tables and adds no table).
--
-- Platform-level tables (no tenant RLS, like trial_requests 0031): these
-- belong to the SaaS admin's own working list, not to any company.
-- Soft deletion with mandatory reason + restore (platform-wide rule);
-- every mutation is field-by-field audited by the API in the same
-- transaction. Contact columns store the canonical typed forms the API
-- normalises to (mobile 03XX-XXXXXXX, phone mobile-or-landline, email
-- lower-case); the length checks mirror 0060_contact_fields.

CREATE TABLE IF NOT EXISTS admin_leads (
    id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    person               text NOT NULL,
    shop                 text,
    city                 text,
    phone                text,
    whatsapp             text,
    email                text,
    source               text,
    interested_plan_id   uuid REFERENCES subscription_plans(id),
    branches_count       int CHECK (branches_count IS NULL OR (branches_count >= 1 AND branches_count <= 1000)),
    status               text NOT NULL DEFAULT 'new'
                         CHECK (status IN ('new', 'contacted', 'demo', 'trial', 'won', 'lost')),
    notes                text,
    follow_up_at         timestamptz,
    converted_company_id uuid REFERENCES companies(id),
    created_by           uuid REFERENCES employees(id),
    created_at           timestamptz NOT NULL DEFAULT now(),
    updated_at           timestamptz NOT NULL DEFAULT now(),
    deleted_at           timestamptz,
    deleted_by           uuid REFERENCES employees(id),
    delete_reason        text
);

CREATE INDEX IF NOT EXISTS idx_admin_leads_status ON admin_leads (status, created_at DESC);
-- Duplicate-phone check compares canonical forms; index the live rows.
CREATE INDEX IF NOT EXISTS idx_admin_leads_phone ON admin_leads (phone) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_admin_leads_whatsapp ON admin_leads (whatsapp) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS admin_reminders (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    type           text NOT NULL DEFAULT 'other'
                   CHECK (type IN ('event', 'call', 'potential_customer', 'other')),
    title          text NOT NULL,
    details        text,
    person         text,
    company_name   text,
    phone          text,
    whatsapp       text,
    email          text,
    remind_at      timestamptz NOT NULL,
    repeat         text NOT NULL DEFAULT 'none'
                   CHECK (repeat IN ('none', 'daily', 'weekly', 'monthly')),
    priority       text NOT NULL DEFAULT 'normal'
                   CHECK (priority IN ('low', 'normal', 'high')),
    status         text NOT NULL DEFAULT 'pending'
                   CHECK (status IN ('pending', 'done', 'snoozed')),
    snoozed_until  timestamptz,
    lead_id        uuid REFERENCES admin_leads(id),
    created_by     uuid REFERENCES employees(id),
    created_at     timestamptz NOT NULL DEFAULT now(),
    updated_at     timestamptz NOT NULL DEFAULT now(),
    deleted_at     timestamptz,
    deleted_by     uuid REFERENCES employees(id),
    delete_reason  text
);

CREATE INDEX IF NOT EXISTS idx_admin_reminders_due ON admin_reminders (status, remind_at) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_admin_reminders_lead ON admin_reminders (lead_id) WHERE deleted_at IS NULL;

-- Contact lengths (0060 pattern): canonical values are short; the caps
-- only stop junk, they never reject a valid typed value.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'admin_leads_contact_lengths'
       AND conrelid = 'admin_leads'::regclass
  ) THEN
    ALTER TABLE admin_leads ADD CONSTRAINT admin_leads_contact_lengths CHECK (
      (phone    IS NULL OR (btrim(phone)    <> '' AND length(phone)    <= 40)) AND
      (whatsapp IS NULL OR (btrim(whatsapp) <> '' AND length(whatsapp) <= 40)) AND
      (email    IS NULL OR (btrim(email)    <> '' AND length(email)    <= 254))
    );
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'admin_reminders_contact_lengths'
       AND conrelid = 'admin_reminders'::regclass
  ) THEN
    ALTER TABLE admin_reminders ADD CONSTRAINT admin_reminders_contact_lengths CHECK (
      (phone    IS NULL OR (btrim(phone)    <> '' AND length(phone)    <= 40)) AND
      (whatsapp IS NULL OR (btrim(whatsapp) <> '' AND length(whatsapp) <= 40)) AND
      (email    IS NULL OR (btrim(email)    <> '' AND length(email)    <= 254))
    );
  END IF;
END $$;
