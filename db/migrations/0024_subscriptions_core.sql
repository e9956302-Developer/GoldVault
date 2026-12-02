-- GoldVault — subscription core (admin batch SB1; spec section 16, adoption A3-A6).
-- Two-level model: company_subscriptions stays the COMMERCIAL record (plan
-- snapshot, invoice basis, limits); branch_subscriptions is the per-branch
-- ACCESS record the subscription gate enforces. Invoices are first-class
-- (section 16.4): gapless platform numbers, part-payments, and verified
-- payments corrected only by reversal rows, never edited.

-- Plan template gains: trial/grace defaults, feature flags (A20), an active
-- flag, and soft delete (rule 9). Editing a plan never touches running
-- subscriptions — their terms live in snapshots (section 16.2).
ALTER TABLE subscription_plans ADD COLUMN trial_days int NOT NULL DEFAULT 14;
ALTER TABLE subscription_plans ADD COLUMN grace_days int NOT NULL DEFAULT 7;
ALTER TABLE subscription_plans ADD COLUMN feature_flags jsonb NOT NULL DEFAULT '{}';
ALTER TABLE subscription_plans ADD COLUMN is_active boolean NOT NULL DEFAULT true;
ALTER TABLE subscription_plans ADD COLUMN deleted_at timestamptz;
ALTER TABLE subscription_plans ADD COLUMN deleted_by uuid;
ALTER TABLE subscription_plans ADD COLUMN delete_reason text;

-- Company subscription: lifecycle status + snapshotted trial/grace alongside
-- the jsonb snapshot, for queryability. Deliberate states only (active,
-- suspended, closed); grace/expired are derived from branch subscription
-- dates at read time, never stored.
ALTER TABLE company_subscriptions ADD COLUMN status text NOT NULL DEFAULT 'active';
ALTER TABLE company_subscriptions ADD COLUMN trial_days int;
ALTER TABLE company_subscriptions ADD COLUMN grace_days int;

-- Per-branch access window. One live row per branch.
CREATE TABLE branch_subscriptions (
    id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id             uuid NOT NULL REFERENCES companies(id),
    branch_id              uuid NOT NULL REFERENCES branches(id),
    company_subscription_id uuid NOT NULL REFERENCES company_subscriptions(id),
    plan_id                uuid REFERENCES subscription_plans(id),
    snapshot               jsonb NOT NULL,
    status                 text NOT NULL CHECK (status IN ('trialing','active','grace','expired','suspended','cancelled')),
    starts_on              date NOT NULL,
    trial_ends_on          date,
    current_period_start   date NOT NULL,
    current_period_end     date NOT NULL,
    grace_ends_on          date,
    created_at             timestamptz NOT NULL DEFAULT now(),
    updated_at             timestamptz NOT NULL DEFAULT now(),
    deleted_at             timestamptz, deleted_by uuid, delete_reason text
);
CREATE UNIQUE INDEX branch_subscriptions_live_branch ON branch_subscriptions (branch_id) WHERE deleted_at IS NULL;
CREATE INDEX branch_subscriptions_company_status ON branch_subscriptions (company_id, status);
CREATE INDEX branch_subscriptions_period_end ON branch_subscriptions (current_period_end);
ALTER TABLE branch_subscriptions ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON branch_subscriptions USING (company_id = current_setting('app.company_id', true)::uuid);

-- Gapless platform numbering for invoices (same atomic upsert pattern as
-- doc_counters, platform-scoped).
CREATE TABLE platform_counters (
    counter_key text PRIMARY KEY,
    next_value  int NOT NULL DEFAULT 0
);

CREATE TABLE subscription_invoices (
    id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id             uuid NOT NULL REFERENCES companies(id),
    company_subscription_id uuid NOT NULL REFERENCES company_subscriptions(id),
    branch_subscription_id uuid REFERENCES branch_subscriptions(id),
    invoice_no             text NOT NULL UNIQUE,
    plan_name              text NOT NULL,
    duration_months        int NOT NULL,
    amount                 numeric(18,2) NOT NULL,
    adjustment             numeric(18,2) NOT NULL DEFAULT 0,
    adjustment_reason      text,
    period_from            date NOT NULL,
    period_to              date NOT NULL,
    due_date               date NOT NULL,
    status                 text NOT NULL DEFAULT 'unpaid' CHECK (status IN ('unpaid','part_paid','paid','overdue','void')),
    paid_amount            numeric(18,2) NOT NULL DEFAULT 0,
    created_at             timestamptz NOT NULL DEFAULT now(),
    updated_at             timestamptz NOT NULL DEFAULT now(),
    deleted_at             timestamptz, deleted_by uuid, delete_reason text
);
CREATE INDEX subscription_invoices_company_status ON subscription_invoices (company_id, status);
CREATE INDEX subscription_invoices_due ON subscription_invoices (due_date);
ALTER TABLE subscription_invoices ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON subscription_invoices USING (company_id = current_setting('app.company_id', true)::uuid);

-- Payments against invoices. Evidence is an Attachments row with
-- entity_table='subscription_payments' (adoption C27 — no text-only proof).
-- A verified payment is corrected by a reversal row (is_reversal), never by
-- editing (section 16.4 append-only discipline).
CREATE TABLE subscription_payments (
    id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    invoice_id          uuid NOT NULL REFERENCES subscription_invoices(id),
    company_id          uuid NOT NULL REFERENCES companies(id),
    amount              numeric(18,2) NOT NULL,
    method              text NOT NULL CHECK (method IN ('cash','bank_transfer','jazzcash','easypaisa','card','other')),
    reference           text,
    paid_on             date NOT NULL,
    status              text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','verified','rejected')),
    reverses_payment_id uuid REFERENCES subscription_payments(id),
    is_reversal         boolean NOT NULL DEFAULT false,
    submitted_by        uuid REFERENCES employees(id),
    reviewed_by         uuid REFERENCES employees(id),
    reviewed_at         timestamptz,
    review_note         text,
    created_at          timestamptz NOT NULL DEFAULT now(),
    updated_at          timestamptz NOT NULL DEFAULT now(),
    deleted_at          timestamptz, deleted_by uuid, delete_reason text
);
CREATE INDEX subscription_payments_queue ON subscription_payments (status, created_at);
CREATE INDEX subscription_payments_invoice ON subscription_payments (invoice_id);
ALTER TABLE subscription_payments ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON subscription_payments USING (company_id = current_setting('app.company_id', true)::uuid);

-- In-app notifications (subscription reminders, payment outcomes). The CRM
-- message_log is customer-facing and is not reused. SSE transport (A15) is a
-- later batch; the table lands now so events are never lost.
CREATE TABLE notifications (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id   uuid NOT NULL REFERENCES companies(id),
    branch_id    uuid REFERENCES branches(id),
    employee_id  uuid REFERENCES employees(id),
    type         text NOT NULL,
    title        text NOT NULL,
    body         text,
    entity_table text,
    entity_id    uuid,
    read_at      timestamptz,
    created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notifications_company_unread ON notifications (company_id, read_at, created_at);
ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON notifications USING (company_id = current_setting('app.company_id', true)::uuid);

-- Company branding (adoption A17): shown in the shell header and on printed
-- vouchers. Logo is an Attachments row.
ALTER TABLE companies ADD COLUMN code text;
ALTER TABLE companies ADD COLUMN logo_attachment_id uuid REFERENCES attachments(id);
ALTER TABLE companies ADD COLUMN software_name text;
ALTER TABLE companies ADD COLUMN tagline text;
ALTER TABLE companies ADD COLUMN receipt_footer text;
