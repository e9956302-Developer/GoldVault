-- 0032: per-company website theme (owner request, 2026-12-04). The Company
-- Admin picks one of five colour themes; it is stored on the company and
-- applied for every user of that company at sign-in until changed.
-- Keys: gold (default) | emerald | royal | burgundy | midnight.
ALTER TABLE companies
  ADD COLUMN IF NOT EXISTS theme_key text NOT NULL DEFAULT 'gold';
