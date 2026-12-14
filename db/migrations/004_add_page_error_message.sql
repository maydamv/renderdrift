-- Store the per-page failure reason so the UI can show why a page
-- ended up in the 'error' bucket (e.g. 500 from target, navigation
-- timeout, diff failure).
ALTER TABLE page_results ADD COLUMN IF NOT EXISTS error_message TEXT;
