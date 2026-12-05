-- REQ-147 (owner package update, 5 Dec 2026): the Basic split needs two
-- more gateable modules in the one registry — Products & Tagged Stock
-- (off in Basic Option 1, while Gold Cast keeps its own product field) and
-- Design Sharing (within-company Medium+, cross-company is a plan feature
-- flag on top). Plans also gain a per-branch counter limit (NULL =
-- unlimited), snapshotted like the branch/employee limits.
INSERT INTO module_registry (module_key, display_name, sort_order) VALUES
  ('products', 'Products & Tagged Stock', 135),
  ('sharing',  'Design Sharing',          205)
ON CONFLICT (module_key) DO NOTHING;

ALTER TABLE subscription_plans ADD COLUMN IF NOT EXISTS counter_limit int;
