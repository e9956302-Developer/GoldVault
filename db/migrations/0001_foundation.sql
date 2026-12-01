-- GoldVault — Phase 1 foundation schema (spec v2.3)
-- PostgreSQL 16. All money NUMERIC(18,2); all gold weights NUMERIC(16,3) grams. No floats in calculations (spec section 15 rule 3).
-- Tenant tables carry company_id and are protected by Row-Level Security keyed to the
-- per-connection setting app.company_id, set by the API from the signed-in session (section 15 rule 2).

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ============ platform (no RLS: managed by SaaS admin under platform audit) ============
CREATE TABLE companies (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name         text NOT NULL,
    status       text NOT NULL DEFAULT 'active',          -- active | grace | blocked | closed
    created_at   timestamptz NOT NULL DEFAULT now(),
    deleted_at   timestamptz, deleted_by uuid, delete_reason text
);
CREATE TABLE branches (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id   uuid NOT NULL REFERENCES companies(id),
    name         text NOT NULL,
    code         text NOT NULL,                            -- used in branch serial numbers, e.g. '01'
    is_opened    boolean NOT NULL DEFAULT false,           -- opening documents posted (spec 9.11)
    created_at   timestamptz NOT NULL DEFAULT now(),
    deleted_at   timestamptz, deleted_by uuid, delete_reason text,
    UNIQUE (company_id, code)
);
CREATE TABLE module_registry (                             -- the ONE module registry (spec 16)
    module_key   text PRIMARY KEY,                         -- e.g. 'gold_cast', 'payroll'
    display_name text NOT NULL,
    sort_order   int NOT NULL DEFAULT 0
);
CREATE TABLE subscription_plans (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name           text NOT NULL,
    duration_months int NOT NULL CHECK (duration_months IN (1, 2, 6, 12)),
    price          numeric(18,2) NOT NULL,
    branch_limit   int NOT NULL,
    employee_limit int,
    created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE plan_modules (
    plan_id    uuid NOT NULL REFERENCES subscription_plans(id),
    module_key text NOT NULL REFERENCES module_registry(module_key),
    PRIMARY KEY (plan_id, module_key)
);
CREATE TABLE company_subscriptions (                       -- terms are snapshotted at purchase (spec 16)
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id     uuid NOT NULL REFERENCES companies(id),
    plan_id        uuid REFERENCES subscription_plans(id),
    snapshot       jsonb NOT NULL,                         -- duration, price, branch limit, employee limit, modules
    starts_on      date NOT NULL,
    expires_on     date NOT NULL,
    branch_limit_override int,
    created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE company_modules (
    company_id uuid NOT NULL REFERENCES companies(id),
    module_key text NOT NULL REFERENCES module_registry(module_key),
    PRIMARY KEY (company_id, module_key)
);

-- ============ identity ============
CREATE TABLE employees (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id    uuid NOT NULL REFERENCES companies(id),
    branch_id     uuid REFERENCES branches(id),            -- home branch; counter rights are separate (spec 6/8)
    full_name     text NOT NULL,
    login_email   text,
    password_hash text,                                    -- argon2id/bcrypt only, never plain text (spec 15 rule 5)
    totp_secret   text,                                    -- mandatory for SaaS admin; optional per company policy
    is_active     boolean NOT NULL DEFAULT true,
    created_at    timestamptz NOT NULL DEFAULT now(),
    deleted_at    timestamptz, deleted_by uuid, delete_reason text
);
CREATE TABLE roles (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id uuid REFERENCES companies(id),              -- NULL = platform role (SaaS admin)
    name       text NOT NULL
);
CREATE TABLE role_rights (
    role_id   uuid NOT NULL REFERENCES roles(id),
    right_key text NOT NULL,                               -- e.g. 'gold_cast.create', 'payroll.finalise'
    PRIMARY KEY (role_id, right_key)
);
CREATE TABLE employee_roles (
    employee_id uuid NOT NULL REFERENCES employees(id),
    role_id     uuid NOT NULL REFERENCES roles(id),
    PRIMARY KEY (employee_id, role_id)
);
CREATE TABLE devices (                                     -- named machines, spec 11.2 (no MAC in a browser)
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id  uuid NOT NULL REFERENCES companies(id),
    branch_id   uuid REFERENCES branches(id),
    label       text,                                      -- 'Main Branch - Counter 1 PC'
    first_seen  timestamptz NOT NULL DEFAULT now(),
    last_seen   timestamptz
);
CREATE TABLE sessions (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    employee_id uuid NOT NULL REFERENCES employees(id),
    device_id   uuid REFERENCES devices(id),
    ip_address  inet,
    user_agent  text,
    created_at  timestamptz NOT NULL DEFAULT now(),
    revoked_at  timestamptz
);

-- ============ audit log (append-only, spec 11.2) ============
CREATE TABLE audit_log (
    id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    company_id   uuid,
    branch_id    uuid,
    employee_id  uuid,
    session_id   uuid,
    device_id    uuid,
    ip_address   inet,
    entity_table text NOT NULL,                            -- e.g. 'parties', 'gold_cast_documents'
    entity_id    uuid,
    document_no  text,                                     -- company document no. when applicable
    action       text NOT NULL,                            -- create | edit | delete | restore | login | approve | ...
    field_name   text,                                     -- NULL for whole-record actions
    old_value    text,
    new_value    text,
    reason       text,                                     -- mandatory for delete
    created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_log_entity_idx ON audit_log (entity_table, entity_id, created_at);
CREATE INDEX audit_log_company_idx ON audit_log (company_id, created_at);
-- Enforcement: the application role gets INSERT + SELECT only (applied in deployment, see FOUNDATION_NOTES).
-- No role in the application may UPDATE or DELETE this table.

-- ============ document numbering (dual, spec 8A) ============
CREATE TABLE doc_counters (
    company_id uuid NOT NULL,
    branch_id  uuid,                                       -- NULL = the company-wide sequence
    doc_type   text NOT NULL,                              -- prefix key, e.g. 'GC', 'OB', 'OS'
    year       int NOT NULL,
    last_no    bigint NOT NULL DEFAULT 0,
    PRIMARY KEY (company_id, branch_id, doc_type, year)
);
-- Allocation is one atomic statement at successful save:
--   INSERT INTO doc_counters (...) VALUES (...) ON CONFLICT (...) DO UPDATE SET last_no = doc_counters.last_no + 1 RETURNING last_no;
-- Abandoned drafts and failed saves never touch this table, so branch serials stay gapless.

-- ============ cash counters (spec 8) ============
CREATE TABLE cash_counters (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id uuid NOT NULL REFERENCES companies(id),
    branch_id  uuid NOT NULL REFERENCES branches(id),
    name       text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    deleted_at timestamptz, deleted_by uuid, delete_reason text
);
CREATE TABLE counter_sessions (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    counter_id   uuid NOT NULL REFERENCES cash_counters(id),
    company_id   uuid NOT NULL REFERENCES companies(id),
    branch_id    uuid NOT NULL REFERENCES branches(id),
    opened_by    uuid NOT NULL REFERENCES employees(id),
    opened_at    timestamptz NOT NULL DEFAULT now(),
    opening_gold numeric(16,3) NOT NULL DEFAULT 0,
    opening_cash numeric(18,2) NOT NULL DEFAULT 0,
    closed_by    uuid REFERENCES employees(id),
    closed_at    timestamptz,
    counted_gold numeric(16,3),
    counted_cash numeric(18,2),
    difference_note text                                   -- required when counted != expected (spec 8)
);
CREATE TABLE employee_counters (
    employee_id uuid NOT NULL REFERENCES employees(id),
    counter_id  uuid NOT NULL REFERENCES cash_counters(id),
    PRIMARY KEY (employee_id, counter_id)                  -- employees may work multiple counters (decision 5)
);

-- ============ parties & products ============
CREATE TABLE parties (                                     -- ONE unified master (spec 9.4, decision 18)
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id    uuid NOT NULL REFERENCES companies(id),
    name          text NOT NULL,
    mobile        text,                                    -- verified mobile = future marketplace link key (spec 14)
    cnic          text,
    address       text,
    is_customer   boolean NOT NULL DEFAULT false,
    is_vendor     boolean NOT NULL DEFAULT false,
    is_refiner    boolean NOT NULL DEFAULT false,
    is_bullion_dealer boolean NOT NULL DEFAULT false,
    created_at    timestamptz NOT NULL DEFAULT now(),
    deleted_at    timestamptz, deleted_by uuid, delete_reason text
);
CREATE TABLE party_balances (                              -- ONE gold + ONE cash balance per party
    party_id       uuid PRIMARY KEY REFERENCES parties(id),
    company_id     uuid NOT NULL REFERENCES companies(id),
    gold_balance   numeric(16,3) NOT NULL DEFAULT 0,
    amount_balance numeric(18,2) NOT NULL DEFAULT 0
);
CREATE TABLE products (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id uuid NOT NULL REFERENCES companies(id),
    name       text NOT NULL,
    sku        text,
    created_at timestamptz NOT NULL DEFAULT now(),
    deleted_at timestamptz, deleted_by uuid, delete_reason text
);
CREATE TABLE branch_stock (
    branch_id  uuid NOT NULL REFERENCES branches(id),
    product_id uuid NOT NULL REFERENCES products(id),
    company_id uuid NOT NULL REFERENCES companies(id),
    qty        numeric(16,3) NOT NULL DEFAULT 0,
    weight     numeric(16,3) NOT NULL DEFAULT 0,
    PRIMARY KEY (branch_id, product_id)
);

-- ============ opening documents (spec 9.11; Gate 0 migration strategy) ============
CREATE TABLE opening_balance_documents (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id       uuid NOT NULL REFERENCES companies(id),
    branch_id        uuid NOT NULL REFERENCES branches(id),
    company_doc_no   text NOT NULL,                        -- OB-YYYY-NNNNNN
    branch_serial_no text NOT NULL,                        -- OB-BB-YYYY-NNNNNN
    as_of_date       date NOT NULL,
    status           text NOT NULL DEFAULT 'draft',        -- draft | posted
    is_adjustment    boolean NOT NULL DEFAULT false,       -- post-opening corrections are dated adjustments
    adjustment_reason text,
    created_by       uuid REFERENCES employees(id),
    created_at       timestamptz NOT NULL DEFAULT now(),
    deleted_at       timestamptz, deleted_by uuid, delete_reason text
);
CREATE TABLE opening_balance_lines (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    document_id uuid NOT NULL REFERENCES opening_balance_documents(id),
    party_id    uuid NOT NULL REFERENCES parties(id),
    gold        numeric(16,3) NOT NULL DEFAULT 0,
    amount      numeric(18,2) NOT NULL DEFAULT 0
);
CREATE TABLE opening_stock_documents (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id       uuid NOT NULL REFERENCES companies(id),
    branch_id        uuid NOT NULL REFERENCES branches(id),
    company_doc_no   text NOT NULL,                        -- OS-YYYY-NNNNNN
    branch_serial_no text NOT NULL,
    as_of_date       date NOT NULL,
    status           text NOT NULL DEFAULT 'draft',
    is_adjustment    boolean NOT NULL DEFAULT false,
    adjustment_reason text,
    created_by       uuid REFERENCES employees(id),
    created_at       timestamptz NOT NULL DEFAULT now(),
    deleted_at       timestamptz, deleted_by uuid, delete_reason text
);
CREATE TABLE opening_stock_lines (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    document_id uuid NOT NULL REFERENCES opening_stock_documents(id),
    product_id  uuid NOT NULL REFERENCES products(id),
    qty         numeric(16,3) NOT NULL DEFAULT 0,
    weight      numeric(16,3) NOT NULL DEFAULT 0
);

-- ============ Row-Level Security (tenant tables) ============
-- Pattern per tenant table: ENABLE RLS + one policy keyed to the session's company.
-- The API sets it per connection:  SELECT set_config('app.company_id', '<uuid>', true);
ALTER TABLE branches ENABLE ROW LEVEL SECURITY;
ALTER TABLE employees ENABLE ROW LEVEL SECURITY;
ALTER TABLE devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE cash_counters ENABLE ROW LEVEL SECURITY;
ALTER TABLE counter_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE parties ENABLE ROW LEVEL SECURITY;
ALTER TABLE party_balances ENABLE ROW LEVEL SECURITY;
ALTER TABLE products ENABLE ROW LEVEL SECURITY;
ALTER TABLE branch_stock ENABLE ROW LEVEL SECURITY;
ALTER TABLE opening_balance_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE opening_balance_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE opening_stock_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE opening_stock_lines ENABLE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON branches  USING (company_id = current_setting('app.company_id', true)::uuid);
CREATE POLICY tenant_isolation ON employees USING (company_id = current_setting('app.company_id', true)::uuid);
CREATE POLICY tenant_isolation ON devices   USING (company_id = current_setting('app.company_id', true)::uuid);
CREATE POLICY tenant_isolation ON audit_log USING (company_id = current_setting('app.company_id', true)::uuid);
CREATE POLICY tenant_isolation ON cash_counters    USING (company_id = current_setting('app.company_id', true)::uuid);
CREATE POLICY tenant_isolation ON counter_sessions USING (company_id = current_setting('app.company_id', true)::uuid);
CREATE POLICY tenant_isolation ON parties          USING (company_id = current_setting('app.company_id', true)::uuid);
CREATE POLICY tenant_isolation ON party_balances   USING (company_id = current_setting('app.company_id', true)::uuid);
CREATE POLICY tenant_isolation ON products         USING (company_id = current_setting('app.company_id', true)::uuid);
CREATE POLICY tenant_isolation ON branch_stock     USING (company_id = current_setting('app.company_id', true)::uuid);
CREATE POLICY tenant_isolation ON opening_balance_documents USING (company_id = current_setting('app.company_id', true)::uuid);
CREATE POLICY tenant_isolation ON opening_stock_documents   USING (company_id = current_setting('app.company_id', true)::uuid);
-- Line tables inherit isolation through their document (checked in the posting service);
-- direct RLS via company_id is added when their company_id columns land in batch 4.
