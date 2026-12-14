-- Add 'specific' run mode: runs only URLs whose path contains a chosen segment
-- (e.g. all /bachelor/ pages). Selected segment is stored in path_segment.

ALTER TABLE runs DROP CONSTRAINT IF EXISTS runs_mode_check;
ALTER TABLE runs ADD CONSTRAINT runs_mode_check
  CHECK (mode IN ('quick', 'full', 'specific'));

ALTER TABLE runs ADD COLUMN path_segment VARCHAR(100);
