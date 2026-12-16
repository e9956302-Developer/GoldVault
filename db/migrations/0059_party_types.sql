-- GoldVault — Party Types as a proper master (owner, 16 Dec 2026).
-- Party types become a managed per-company master with its own page
-- (rights parties.types.<action>, page party_accounts.types in the
-- Party Accounts module — like Categories under Products). The four
-- standard types (Customer, Vendor/Supplier, Refiner, Bullion dealer)
-- are seeded as SYSTEM types: they can be renamed but never deleted,
-- and their system_key keeps driving the legacy party role flags
-- (is_customer / is_vendor / is_refiner / is_bullion_dealer), which
-- stay the synced read model every balance, picker, filter and report
-- already uses. Custom types (Karigar, Scrap Dealer, ...) carry no
-- flag. party_party_types is the many-to-many link; the API keeps it
-- and the flags in sync both ways.
-- Idempotent throughout: safe to re-run.

CREATE TABLE IF NOT EXISTS party_types (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    company_id   uuid NOT NULL REFERENCES companies(id),
    name         text NOT NULL,
    code         text NOT NULL,
    -- Set only on the four seeded standard types; immutable once set.
    system_key   text CHECK (system_key IS NULL OR system_key IN
                   ('customer', 'vendor', 'refiner', 'bullion_dealer')),
    is_system    boolean NOT NULL DEFAULT false,
    created_at   timestamptz NOT NULL DEFAULT now(),
    updated_at   timestamptz NOT NULL DEFAULT now(),
    deleted_at   timestamptz, deleted_by uuid, delete_reason text,
    CHECK (btrim(name) <> ''),
    CHECK (btrim(code) <> ''),
    CHECK (is_system = (system_key IS NOT NULL))
);
-- Live name and code are unique per company, case-insensitive; a
-- soft-deleted type frees its name/code for reuse.
CREATE UNIQUE INDEX IF NOT EXISTS party_types_live_name_idx
  ON party_types (company_id, lower(name)) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS party_types_live_code_idx
  ON party_types (company_id, lower(code)) WHERE deleted_at IS NULL;
-- One row per standard type per company, deleted or not (system types
-- cannot be deleted through the API; this keeps seeding idempotent).
CREATE UNIQUE INDEX IF NOT EXISTS party_types_system_key_idx
  ON party_types (company_id, system_key) WHERE system_key IS NOT NULL;
ALTER TABLE party_types ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  CREATE POLICY tenant_isolation ON party_types
    USING (company_id = current_setting('app.company_id', true)::uuid);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS party_party_types (
    party_id      uuid NOT NULL REFERENCES parties(id),
    party_type_id uuid NOT NULL REFERENCES party_types(id),
    company_id    uuid NOT NULL REFERENCES companies(id),
    created_at    timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (party_id, party_type_id)
);
CREATE INDEX IF NOT EXISTS party_party_types_type_idx
  ON party_party_types (company_id, party_type_id);
CREATE INDEX IF NOT EXISTS party_party_types_party_idx
  ON party_party_types (company_id, party_id);
ALTER TABLE party_party_types ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  CREATE POLICY tenant_isolation ON party_party_types
    USING (company_id = current_setting('app.company_id', true)::uuid);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Seed the standard four for every existing company (new companies
-- get them in ModulesService.createCompany). NOT EXISTS on
-- system_key: a renamed standard type is never re-seeded/duplicated.
INSERT INTO party_types (company_id, name, code, system_key, is_system)
SELECT c.id, v.name, v.code, v.system_key, true
  FROM companies c
  CROSS JOIN (VALUES
    ('Customer',        'CUS', 'customer'),
    ('Vendor/Supplier', 'VEN', 'vendor'),
    ('Refiner',         'REF', 'refiner'),
    ('Bullion dealer',  'BUL', 'bullion_dealer')
  ) AS v(name, code, system_key)
 WHERE NOT EXISTS (
   SELECT 1 FROM party_types pt
    WHERE pt.company_id = c.id AND pt.system_key = v.system_key
 );

-- Backfill the join from the existing role flags, soft-deleted
-- parties included so a restore keeps its types. Flags themselves
-- are untouched — they remain the synced read model.
INSERT INTO party_party_types (party_id, party_type_id, company_id)
SELECT p.id, pt.id, p.company_id
  FROM parties p
  JOIN party_types pt
    ON pt.company_id = p.company_id AND pt.deleted_at IS NULL
   AND ((pt.system_key = 'customer'       AND p.is_customer)
     OR (pt.system_key = 'vendor'         AND p.is_vendor)
     OR (pt.system_key = 'refiner'        AND p.is_refiner)
     OR (pt.system_key = 'bullion_dealer' AND p.is_bullion_dealer))
ON CONFLICT DO NOTHING;

-- Rights: roles that manage parties today (templates included —
-- Manager/Cashier hold parties.manage) gain Party Types management.
-- Explicit .view alongside .manage for menu/page gates that read
-- literal rights (migration 0058 lesson). Individual employee
-- grants/revokes are NOT touched: an existing parties.types revoke
-- still wins over these role grants.
INSERT INTO role_rights (role_id, right_key)
SELECT DISTINCT rr.role_id, k
  FROM role_rights rr,
       unnest(ARRAY['parties.types.manage', 'parties.types.view']) AS k
 WHERE rr.right_key = 'parties.manage'
ON CONFLICT DO NOTHING;

-- Package page grants: a plan/company holding the Parties page also
-- holds the Party Types page (same Party Accounts module, so package
-- availability is unchanged — the parties.types rights decide use).
INSERT INTO plan_pages (plan_id, page_key)
SELECT pp.plan_id, 'party_accounts.types'
  FROM plan_pages pp
 WHERE pp.page_key = 'party_accounts'
ON CONFLICT DO NOTHING;

INSERT INTO company_pages (company_id, page_key)
SELECT cp.company_id, 'party_accounts.types'
  FROM company_pages cp
 WHERE cp.page_key = 'party_accounts'
ON CONFLICT DO NOTHING;

-- Live subscription snapshots follow the same rule, so branch-staff
-- package resolution sees the page the union rows above grant.
UPDATE branch_subscriptions
   SET snapshot = jsonb_set(snapshot, '{pages}',
         (snapshot->'pages') || '"party_accounts.types"'::jsonb)
 WHERE jsonb_typeof(snapshot->'pages') = 'array'
   AND snapshot->'pages' @> '"party_accounts"'::jsonb
   AND NOT (snapshot->'pages' @> '"party_accounts.types"'::jsonb);

UPDATE company_subscriptions
   SET snapshot = jsonb_set(snapshot, '{pages}',
         (snapshot->'pages') || '"party_accounts.types"'::jsonb)
 WHERE jsonb_typeof(snapshot->'pages') = 'array'
   AND snapshot->'pages' @> '"party_accounts"'::jsonb
   AND NOT (snapshot->'pages' @> '"party_accounts.types"'::jsonb);
