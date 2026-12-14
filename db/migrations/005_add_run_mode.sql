-- Add run mode: 'quick' (curated pages) or 'full' (sitemap crawl)
ALTER TABLE runs ADD COLUMN mode VARCHAR(10) NOT NULL DEFAULT 'full'
  CHECK (mode IN ('quick', 'full'));
