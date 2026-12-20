-- GoldVault migration 0075 — SaaS Admin Support Tickets + Announcements
-- (owner plan goldvault-saas-admin-options-1-8-plan.md, Phase B, options
-- 3 and 5; 20 Dec 2026).
--
-- Platform-level tables (no tenant RLS), like trial_requests (0031): the
-- SaaS Admin works them cross-company under platform audit; the only
-- company-facing surface is the announcements read API, which scopes by
-- the signed-in user's company in the service layer. Soft deletion with
-- mandatory reason per the platform-wide rule; restore re-posts.
--
-- Announcement audience targets are join tables (plan_modules /
-- company_modules convention), not jsonb id lists, so company/plan
-- references keep FK integrity. selected_plans resolves through live
-- branch_subscriptions.plan_id (the branch is the subscription unit).

CREATE TABLE IF NOT EXISTS admin_support_tickets (
    id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id          uuid NOT NULL REFERENCES companies(id),
    branch_id           uuid REFERENCES branches(id),
    reported_by_name    text NOT NULL,
    reported_by_phone   text,
    reported_by_email   text,
    category            text NOT NULL DEFAULT 'general'
                        CHECK (category IN ('general', 'billing', 'technical',
                                            'login_access', 'training',
                                            'feature_request', 'other')),
    priority            text NOT NULL DEFAULT 'normal'
                        CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
    status              text NOT NULL DEFAULT 'open'
                        CHECK (status IN ('open', 'in_progress', 'waiting',
                                          'resolved', 'closed')),
    subject             text NOT NULL,
    description         text NOT NULL,
    assigned_admin_id   uuid REFERENCES employees(id),
    first_response_at   timestamptz,
    resolved_at         timestamptz,
    closed_at           timestamptz,
    reopened_count      int NOT NULL DEFAULT 0,
    created_by          uuid REFERENCES employees(id),
    created_at          timestamptz NOT NULL DEFAULT now(),
    updated_at          timestamptz NOT NULL DEFAULT now(),
    deleted_at          timestamptz,
    deleted_by          uuid REFERENCES employees(id),
    delete_reason       text
);

CREATE INDEX IF NOT EXISTS idx_admin_support_tickets_status
    ON admin_support_tickets (status, priority, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_admin_support_tickets_company
    ON admin_support_tickets (company_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_admin_support_tickets_assigned
    ON admin_support_tickets (assigned_admin_id, status);

CREATE TABLE IF NOT EXISTS admin_support_ticket_replies (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    ticket_id        uuid NOT NULL REFERENCES admin_support_tickets(id),
    author_admin_id  uuid NOT NULL REFERENCES employees(id),
    body             text NOT NULL,
    is_internal_note boolean NOT NULL DEFAULT false,
    created_at       timestamptz NOT NULL DEFAULT now(),
    updated_at       timestamptz NOT NULL DEFAULT now(),
    deleted_at       timestamptz,
    deleted_by       uuid REFERENCES employees(id),
    delete_reason    text
);

CREATE INDEX IF NOT EXISTS idx_admin_support_ticket_replies_ticket
    ON admin_support_ticket_replies (ticket_id, created_at);

CREATE TABLE IF NOT EXISTS admin_announcements (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    title         text NOT NULL,
    body          text NOT NULL,
    audience      text NOT NULL DEFAULT 'all'
                  CHECK (audience IN ('all', 'selected_companies', 'selected_plans')),
    starts_at     timestamptz NOT NULL DEFAULT now(),
    ends_at       timestamptz,
    priority      text NOT NULL DEFAULT 'normal'
                  CHECK (priority IN ('normal', 'important')),
    is_active     boolean NOT NULL DEFAULT true,
    created_by    uuid REFERENCES employees(id),
    created_at    timestamptz NOT NULL DEFAULT now(),
    updated_at    timestamptz NOT NULL DEFAULT now(),
    deleted_at    timestamptz,
    deleted_by    uuid REFERENCES employees(id),
    delete_reason text,
    CHECK (ends_at IS NULL OR ends_at > starts_at)
);

CREATE INDEX IF NOT EXISTS idx_admin_announcements_window
    ON admin_announcements (is_active, starts_at, ends_at);

CREATE TABLE IF NOT EXISTS admin_announcement_companies (
    announcement_id uuid NOT NULL REFERENCES admin_announcements(id),
    company_id      uuid NOT NULL REFERENCES companies(id),
    PRIMARY KEY (announcement_id, company_id)
);

CREATE TABLE IF NOT EXISTS admin_announcement_plans (
    announcement_id uuid NOT NULL REFERENCES admin_announcements(id),
    plan_id         uuid NOT NULL REFERENCES subscription_plans(id),
    PRIMARY KEY (announcement_id, plan_id)
);

CREATE TABLE IF NOT EXISTS admin_announcement_reads (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    announcement_id uuid NOT NULL REFERENCES admin_announcements(id),
    company_id      uuid NOT NULL REFERENCES companies(id),
    employee_id     uuid NOT NULL REFERENCES employees(id),
    read_at         timestamptz NOT NULL DEFAULT now(),
    UNIQUE (announcement_id, employee_id)
);

CREATE INDEX IF NOT EXISTS idx_admin_announcement_reads_announcement
    ON admin_announcement_reads (announcement_id, company_id);

-- Tenant-scoped rows carry the standard RLS policy (AGENTS.md: RLS on new
-- tenant tables); platform admin access goes through explicit service
-- predicates, same posture as branch_subscriptions (0024).
ALTER TABLE admin_support_tickets ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON admin_support_tickets;
CREATE POLICY tenant_isolation ON admin_support_tickets
    USING (company_id = current_setting('app.company_id', true)::uuid);
ALTER TABLE admin_announcement_reads ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON admin_announcement_reads;
CREATE POLICY tenant_isolation ON admin_announcement_reads
    USING (company_id = current_setting('app.company_id', true)::uuid);
