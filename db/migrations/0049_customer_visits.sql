-- GoldVault — Customer Visit / Session grouping (owner, 16 Dec 2026;
-- plan goldvault-customer-visit-session-plan.md).
-- Every entry stays its own document (own dual numbering, posting,
-- return, audit); a visit is a GROUPING layer only and never merges
-- postings or balances. Documents link through
-- customer_visit_documents (one live link per document), so every party
-- transaction family is covered without a visit_id column per table.
-- Existing documents stay unlinked (no forced backfill).
-- Idempotent throughout: safe to re-run.

CREATE TABLE IF NOT EXISTS customer_visits (
    id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id         uuid NOT NULL REFERENCES companies(id),
    branch_id          uuid NOT NULL REFERENCES branches(id),
    party_id           uuid NOT NULL REFERENCES parties(id),
    counter_id         uuid REFERENCES cash_counters(id),
    counter_session_id uuid REFERENCES counter_sessions(id),
    visit_no           text,              -- VIS-YYYY-NNNNNN (company-wide)
    branch_serial_no   text,              -- VIS-<branch>-YYYY-NNNNNN (gapless)
    visit_date         date NOT NULL DEFAULT CURRENT_DATE,
    shift_label        text,
    status             text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
    -- Party balances captured when the visit opened; visit totals and
    -- running balances are computed from linked ledger entries, never
    -- stored as a posting.
    opening_gold       numeric(16,3) NOT NULL DEFAULT 0,
    opening_cash       numeric(18,2) NOT NULL DEFAULT 0,
    note               text,
    opened_by          uuid REFERENCES employees(id),
    opened_at          timestamptz NOT NULL DEFAULT now(),
    closed_by          uuid REFERENCES employees(id),
    closed_at          timestamptz,
    auto_closed        boolean NOT NULL DEFAULT false,
    deleted_at         timestamptz, deleted_by uuid, delete_reason text
);
CREATE UNIQUE INDEX IF NOT EXISTS customer_visits_no_idx
  ON customer_visits (company_id, visit_no) WHERE visit_no IS NOT NULL;
CREATE INDEX IF NOT EXISTS customer_visits_open_idx
  ON customer_visits (company_id, party_id, branch_id, visit_date, status)
  WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS customer_visits_list_idx
  ON customer_visits (company_id, visit_date DESC, opened_at DESC)
  WHERE deleted_at IS NULL;
ALTER TABLE customer_visits ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  CREATE POLICY tenant_isolation ON customer_visits
    USING (company_id = current_setting('app.company_id', true)::uuid);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS customer_visit_documents (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id   uuid NOT NULL REFERENCES companies(id),
    visit_id     uuid NOT NULL REFERENCES customer_visits(id),
    entity_table text NOT NULL,
    entity_id    uuid NOT NULL,
    link_source  text NOT NULL DEFAULT 'auto'
                 CHECK (link_source IN ('auto', 'explicit', 'manual')),
    linked_by    uuid REFERENCES employees(id),
    linked_at    timestamptz NOT NULL DEFAULT now(),
    deleted_at   timestamptz, deleted_by uuid, delete_reason text
);
-- One LIVE link per document: a document sits in exactly one visit at a
-- time; moving it soft-deletes the old link and writes a new one.
CREATE UNIQUE INDEX IF NOT EXISTS customer_visit_documents_live_idx
  ON customer_visit_documents (company_id, entity_table, entity_id)
  WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS customer_visit_documents_visit_idx
  ON customer_visit_documents (visit_id, linked_at) WHERE deleted_at IS NULL;
ALTER TABLE customer_visit_documents ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  CREATE POLICY tenant_isolation ON customer_visit_documents
    USING (company_id = current_setting('app.company_id', true)::uuid);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Visits page/module: grouping layer over the transaction families, in
-- EVERY plan/package like Dashboard (package availability unchanged;
-- the visits.* rights decide who uses it). Seed 0001/0004 carry the
-- same rows for fresh installs.
INSERT INTO module_registry (module_key, display_name, sort_order) VALUES
  ('visits', 'Customer Visits', 55)
ON CONFLICT (module_key) DO NOTHING;

INSERT INTO plan_modules (plan_id, module_key)
SELECT p.id, 'visits' FROM subscription_plans p
ON CONFLICT DO NOTHING;
INSERT INTO plan_pages (plan_id, page_key)
SELECT p.id, 'visits' FROM subscription_plans p
ON CONFLICT DO NOTHING;

INSERT INTO company_modules (company_id, module_key)
SELECT c.id, 'visits' FROM companies c
ON CONFLICT DO NOTHING;
INSERT INTO company_pages (company_id, page_key)
SELECT c.id, 'visits' FROM companies c
ON CONFLICT DO NOTHING;

UPDATE branch_subscriptions
   SET snapshot = jsonb_set(snapshot, '{modules}', (snapshot->'modules') || '"visits"'::jsonb)
 WHERE jsonb_typeof(snapshot->'modules') = 'array'
   AND NOT (snapshot->'modules' @> '"visits"'::jsonb);
UPDATE branch_subscriptions
   SET snapshot = jsonb_set(snapshot, '{pages}', (snapshot->'pages') || '"visits"'::jsonb)
 WHERE jsonb_typeof(snapshot->'pages') = 'array'
   AND NOT (snapshot->'pages' @> '"visits"'::jsonb);
UPDATE company_subscriptions
   SET snapshot = jsonb_set(snapshot, '{modules}', (snapshot->'modules') || '"visits"'::jsonb)
 WHERE jsonb_typeof(snapshot->'modules') = 'array'
   AND NOT (snapshot->'modules' @> '"visits"'::jsonb);
UPDATE company_subscriptions
   SET snapshot = jsonb_set(snapshot, '{pages}', (snapshot->'pages') || '"visits"'::jsonb)
 WHERE jsonb_typeof(snapshot->'pages') = 'array'
   AND NOT (snapshot->'pages' @> '"visits"'::jsonb);

-- Existing transaction roles keep working with visits from day one:
-- any role that can create a party transaction can run visits.
-- Individual revokes still win over these role grants.
INSERT INTO role_rights (role_id, right_key)
SELECT DISTINCT rr.role_id, k
  FROM role_rights rr,
       unnest(ARRAY['visits.view','visits.add','visits.edit','visits.close',
                    'visits.reopen','visits.print','visits.export']) AS k
 WHERE rr.right_key IN ('gold_cast.create','gold_cast_jewellery.create',
                        'gold_cash.create','jewellery_order.create',
                        'jewellery_receive.create','ready_made_sales.create')
ON CONFLICT DO NOTHING;

-- Platform default Visit Summary print template (branch/company copies
-- resolve first, as every doc type). Seed 0002 carries the same row.
INSERT INTO print_templates (company_id, doc_type, name, html_body, css, paper_size)
SELECT NULL, 'visit_summary', 'Customer Visit Summary',
  '<div class="head"><div class="shop">{{company_name}}</div><div class="branch">{{branch_name}}</div><div class="title">CUSTOMER VISIT SUMMARY</div></div>'
  || '<table class="meta"><tr><td><strong>Visit No:</strong> {{doc_no}}</td><td class="r"><strong>Branch Serial:</strong> {{branch_serial}}</td></tr>'
  || '<tr><td><strong>Party:</strong> {{party_name}} · {{party_mobile}}</td><td class="r"><strong>Date:</strong> {{doc_date}}</td></tr></table>'
  || '<table class="lines"><thead><tr><th>Document</th><th>Type</th><th class="r">Gold (g)</th><th class="r">Amount (Rs)</th><th class="r">Gold Balance (g)</th><th class="r">Amount Balance (Rs)</th></tr></thead>'
  || '<tbody>{{#each lines}}<tr><td>{{document_no}}</td><td>{{type_label}}</td><td class="r">{{gold_delta}}</td><td class="r">{{cash_delta}}</td><td class="r">{{running_gold}}</td><td class="r">{{running_cash}}</td></tr>{{/each}}</tbody></table>'
  || '<table class="meta"><tr><td>Opening balance</td><td class="r">{{opening_gold}} g · Rs {{opening_cash}}</td></tr>'
  || '<tr><td><strong>Closing balance</strong></td><td class="r"><strong>{{closing_gold}} g · Rs {{closing_cash}}</strong></td></tr></table>',
  'body{font-family:Arial,sans-serif;color:#111}.head{text-align:center;margin-bottom:8px}.shop{font-size:20px;font-weight:700}.branch{font-size:12px}.title{font-size:14px;font-weight:700;letter-spacing:1px;margin-top:4px}table{width:100%;border-collapse:collapse;font-size:12px}.meta td{padding:2px 0}.lines th,.lines td{border-bottom:1px solid #ccc;padding:4px 2px;text-align:left}.r{text-align:right!important}',
  'A4'
WHERE NOT EXISTS (SELECT 1 FROM print_templates t WHERE t.company_id IS NULL AND t.doc_type = 'visit_summary');
