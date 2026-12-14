-- Initial schema for visual regression service

CREATE TABLE IF NOT EXISTS runs (
  id            SERIAL PRIMARY KEY,
  trigger       VARCHAR(20) NOT NULL CHECK (trigger IN ('webhook', 'cron', 'manual')),
  commit_sha    VARCHAR(40),
  dokploy_deployment_id VARCHAR(255),
  started_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at   TIMESTAMPTZ,
  status        VARCHAR(20) NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'completed', 'error'))
);

CREATE TABLE IF NOT EXISTS page_results (
  id              SERIAL PRIMARY KEY,
  run_id          INTEGER NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  path            TEXT NOT NULL,
  viewport        VARCHAR(20) NOT NULL,
  diff_pct        REAL,
  diff_pixels     INTEGER,
  status          VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('auto_ok', 'pending', 'approved', 'rejected', 'new', 'error')),
  screenshot_path TEXT,
  baseline_path   TEXT,
  diff_image_path TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS baselines (
  id                 SERIAL PRIMARY KEY,
  path               TEXT NOT NULL,
  viewport           VARCHAR(20) NOT NULL,
  current_image_path TEXT NOT NULL,
  approved_by        VARCHAR(255),
  approved_at        TIMESTAMPTZ,
  source_run_id      INTEGER REFERENCES runs(id) ON DELETE SET NULL,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (path, viewport)
);

CREATE TABLE IF NOT EXISTS approvals (
  id              SERIAL PRIMARY KEY,
  page_result_id  INTEGER NOT NULL REFERENCES page_results(id) ON DELETE CASCADE,
  action          VARCHAR(10) NOT NULL CHECK (action IN ('approve', 'reject')),
  reviewer        VARCHAR(255),
  reason          TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS notifications (
  id        SERIAL PRIMARY KEY,
  run_id    INTEGER NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  channel   VARCHAR(20) NOT NULL,
  payload   JSONB,
  sent_at   TIMESTAMPTZ,
  status    VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed'))
);

-- Indexes
CREATE INDEX idx_page_results_run_id ON page_results(run_id);
CREATE INDEX idx_page_results_status ON page_results(status);
CREATE INDEX idx_baselines_path_viewport ON baselines(path, viewport);
CREATE INDEX idx_approvals_page_result_id ON approvals(page_result_id);
CREATE INDEX idx_notifications_run_id ON notifications(run_id);
