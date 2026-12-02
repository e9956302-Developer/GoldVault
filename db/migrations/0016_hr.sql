-- GoldVault — Phase 3 batch 3.6: HR foundation (spec section 6.1/6.2/6.3/6.4)
ALTER TABLE employees ADD COLUMN cnic text;
ALTER TABLE employees ADD COLUMN phone text;
ALTER TABLE employees ADD COLUMN address text;
ALTER TABLE employees ADD COLUMN designation text;
ALTER TABLE employees ADD COLUMN joining_date date;
ALTER TABLE employees ADD COLUMN employee_code text;  -- biometric/device match key (spec 6.2)
ALTER TABLE employees ADD COLUMN pay_method text NOT NULL DEFAULT 'monthly';  -- monthly | daily (spec 6.5 step 2)

CREATE TABLE salary_history (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id     uuid NOT NULL REFERENCES companies(id),
    employee_id    uuid NOT NULL REFERENCES employees(id),
    monthly_salary numeric(18,2) NOT NULL,
    effective_from date NOT NULL,
    note           text,
    created_by     uuid REFERENCES employees(id),
    created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX salary_history_emp_idx ON salary_history (employee_id, effective_from DESC);
ALTER TABLE salary_history ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON salary_history USING (company_id = current_setting('app.company_id', true)::uuid);

CREATE TABLE attendance_records (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id  uuid NOT NULL REFERENCES companies(id),
    branch_id   uuid NOT NULL REFERENCES branches(id),
    employee_id uuid NOT NULL REFERENCES employees(id),
    att_date    date NOT NULL,
    status      text NOT NULL,  -- present | absent | leave_paid | leave_unpaid | half_day
    in_time     text,
    out_time    text,
    note        text,
    source      text NOT NULL DEFAULT 'manual',  -- manual | import
    created_at  timestamptz NOT NULL DEFAULT now(),
    UNIQUE (employee_id, att_date)
);
ALTER TABLE attendance_records ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON attendance_records USING (company_id = current_setting('app.company_id', true)::uuid);

CREATE TABLE hr_month_locks (
    company_id uuid NOT NULL REFERENCES companies(id),
    branch_id  uuid NOT NULL REFERENCES branches(id),
    month      date NOT NULL,  -- first of month
    locked_by  uuid REFERENCES employees(id),
    locked_at  timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (branch_id, month)
);
ALTER TABLE hr_month_locks ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON hr_month_locks USING (company_id = current_setting('app.company_id', true)::uuid);

CREATE TABLE advance_documents (
    id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id         uuid NOT NULL REFERENCES companies(id),
    branch_id          uuid NOT NULL REFERENCES branches(id),
    employee_id        uuid NOT NULL REFERENCES employees(id),
    company_doc_no     text,
    branch_serial_no   text,
    doc_date           date NOT NULL,
    status             text NOT NULL DEFAULT 'draft',
    amount             numeric(18,2) NOT NULL,
    counter_session_id uuid REFERENCES counter_sessions(id),
    reason             text,
    created_by         uuid REFERENCES employees(id),
    created_at         timestamptz NOT NULL DEFAULT now(),
    deleted_at         timestamptz, deleted_by uuid, delete_reason text
);
ALTER TABLE advance_documents ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON advance_documents USING (company_id = current_setting('app.company_id', true)::uuid);

CREATE TABLE bonus_entries (
    id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id         uuid NOT NULL REFERENCES companies(id),
    branch_id          uuid NOT NULL REFERENCES branches(id),
    employee_id        uuid NOT NULL REFERENCES employees(id),
    bonus_date         date NOT NULL,
    occasion           text,
    amount             numeric(18,2) NOT NULL,
    pay_mode           text NOT NULL,  -- immediate | with_salary
    counter_session_id uuid REFERENCES counter_sessions(id),
    consumed_by_payroll_id uuid,       -- set by payroll (batch 3.7) for with_salary bonuses
    created_by         uuid REFERENCES employees(id),
    created_at         timestamptz NOT NULL DEFAULT now(),
    deleted_at         timestamptz, deleted_by uuid, delete_reason text
);
ALTER TABLE bonus_entries ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON bonus_entries USING (company_id = current_setting('app.company_id', true)::uuid);
