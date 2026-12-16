-- GoldVault — owner rename (16 Dec 2026): Gold Cast Jewellery is now
-- displayed as "Wholesale" in all sections/pages/portals.
-- Display name only: module_key, page keys, rights, routes and document
-- numbering (GCJ/GCJR) are unchanged.
UPDATE module_registry
SET display_name = 'Wholesale'
WHERE module_key = 'gold_cast_jewellery'
  AND display_name <> 'Wholesale';
