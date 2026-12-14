-- Store the last error message for a run so it's visible in the UI
ALTER TABLE runs ADD COLUMN IF NOT EXISTS error_message TEXT;
