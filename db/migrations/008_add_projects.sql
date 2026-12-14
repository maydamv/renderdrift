-- Generalize the tool to support QA against any website by introducing a
-- Project entity. Each project has its own base URL, sitemap URL,
-- baselines, and run history. Existing rows are wiped — the user opted
-- for a greenfield reset rather than a backfill migration.

CREATE TABLE projects (
  id           SERIAL PRIMARY KEY,
  slug         VARCHAR(64) NOT NULL UNIQUE,
  name         VARCHAR(128) NOT NULL,
  base_url     TEXT NOT NULL,
  sitemap_url  TEXT,
  quick_paths  TEXT[] NOT NULL DEFAULT '{}',
  static_paths TEXT[] NOT NULL DEFAULT '{}',
  cron_quick   VARCHAR(64),
  cron_full    VARCHAR(64),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

TRUNCATE runs, page_results, baselines, approvals, notifications RESTART IDENTITY CASCADE;

ALTER TABLE runs      ADD COLUMN project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE;
ALTER TABLE baselines ADD COLUMN project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE;

ALTER TABLE baselines DROP CONSTRAINT baselines_path_viewport_key;
ALTER TABLE baselines ADD CONSTRAINT baselines_project_path_viewport_key
  UNIQUE (project_id, path, viewport);

CREATE INDEX idx_runs_project_id      ON runs(project_id);
CREATE INDEX idx_baselines_project_id ON baselines(project_id);
