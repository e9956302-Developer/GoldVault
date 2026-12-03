-- GoldVault migration 0031 — trial requests (REQ-128).
-- Potential customers ask for a trial from the public landing page; the
-- SaaS admin works the list in /admin/trial-requests and converts a request
-- into a trial company through the standard onboarding (SB1), which links
-- back here via converted_company_id. Platform-level table (no tenant RLS),
-- soft deletion per the platform-wide rule.

CREATE TABLE IF NOT EXISTS trial_requests (
    id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    full_name            text NOT NULL,
    shop_name            text NOT NULL,
    email                text NOT NULL,
    phone                text NOT NULL,
    whatsapp             text NOT NULL,
    city                 text,
    address              text,
    branches_wanted      int,
    notes                text,
    status               text NOT NULL DEFAULT 'new'
                         CHECK (status IN ('new', 'contacted', 'converted', 'dismissed')),
    converted_company_id uuid REFERENCES companies(id),
    created_at           timestamptz NOT NULL DEFAULT now(),
    updated_at           timestamptz NOT NULL DEFAULT now(),
    deleted_at           timestamptz,
    deleted_by           uuid REFERENCES employees(id),
    delete_reason        text
);

CREATE INDEX IF NOT EXISTS idx_trial_requests_status ON trial_requests (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_trial_requests_email ON trial_requests (lower(email));
