-- Add 'cancelled' as a valid run status (separate from 'error')
ALTER TABLE runs DROP CONSTRAINT IF EXISTS runs_status_check;
ALTER TABLE runs ADD CONSTRAINT runs_status_check
  CHECK (status IN ('queued', 'running', 'completed', 'error', 'cancelled'));

-- Migrate existing cancelled runs (those with error_message = 'Cancelled by user')
UPDATE runs SET status = 'cancelled' WHERE error_message = 'Cancelled by user';
