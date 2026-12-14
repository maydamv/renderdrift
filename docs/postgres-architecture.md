# PostgreSQL Reference for Automated Visual QA

## Executive summary

Automated Visual QA is a self-hosted visual regression platform that detects visual changes in websites by comparing fresh screenshots against approved baseline images. Its database architecture is centered on PostgreSQL and is designed to store the durable metadata required to coordinate projects, execution runs, per-page visual comparison results, reviewer decisions, and notification history.

This document focuses exclusively on PostgreSQL usage, schema, and SQL-level behavior in the Automated Visual QA project. PostgreSQL is the authoritative relational store for project metadata, run state, comparison results, approvals audit, migration tracking, and notification records.

## What PostgreSQL stores

PostgreSQL is used for all relational, queryable, and auditable data in the system, including:

- Projects and configuration (`projects`).
- Runs and their lifecycle status (`runs`).
- Per-page, per-viewport comparison observations (`page_results`).
- Cataloged approved baselines metadata (`baselines`).
- Reviewer audit log (`approvals`).
- Notification delivery attempts and payloads (`notifications`).
- Migration ledger (`_migrations`).

Binary image artifacts (screenshots, baseline files, diffs) are stored on disk and referenced by path columns in PostgreSQL rather than storing large binary objects in the database.

## Connectivity and usage

- The Node.js `pg` driver is used to connect to PostgreSQL via `DATABASE_URL`.
- The API process creates a shared connection pool and exposes it as `fastify.db`.
- The worker process maintains its own pool; both processes use the same schema.
- Migrations are run by `db/migrate.js` and recorded in `_migrations`.

Run the migrations with:

```bash
npm run migrate
```

## Logical schema (table summaries and SQL)

Below are concise table descriptions with representative SQL `CREATE` statements that mirror the project's migrations. Types and constraints are chosen to match the application's expectations.

### `projects`

Holds project-level configuration and scoping.

```sql
CREATE TABLE projects (
  id SERIAL PRIMARY KEY,
  slug VARCHAR(64) UNIQUE NOT NULL,
  name VARCHAR(128) NOT NULL,
  base_url TEXT NOT NULL,
  sitemap_url TEXT,
  quick_paths TEXT[] NOT NULL DEFAULT '{}',
  static_paths TEXT[] NOT NULL DEFAULT '{}',
  cron_quick VARCHAR(64),
  cron_full VARCHAR(64),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

### `runs`

Durable run state and provenance.

```sql
CREATE TABLE runs (
  id SERIAL PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  trigger VARCHAR(20),
  mode VARCHAR(10),
  path_segment VARCHAR(100),
  commit_sha VARCHAR(40),
  dokploy_deployment_id VARCHAR(255),
  started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ,
  status VARCHAR(20),
  error_message TEXT
);
```

Valid `status` values (enforced by application or CHECK constraints) include `queued`, `running`, `completed`, `error`, and `cancelled`.

### `page_results`

Per-page, per-viewport observations recorded for each run.

```sql
CREATE TABLE page_results (
  id SERIAL PRIMARY KEY,
  run_id INTEGER NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  path TEXT NOT NULL,
  viewport VARCHAR(20) NOT NULL,
  diff_pct REAL,
  diff_pixels INTEGER,
  status VARCHAR(20),
  screenshot_path TEXT,
  baseline_path TEXT,
  diff_image_path TEXT,
  error_message TEXT,
  linear_issue_id VARCHAR(100),
  linear_issue_identifier VARCHAR(50),
  linear_issue_url TEXT,
  linear_issue_created_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

Allowed `status` values include `auto_ok`, `pending`, `approved`, `rejected`, `new`, and `error`.

### `baselines`

Catalog of current approved baselines keyed by project, path, and viewport.

```sql
CREATE TABLE baselines (
  id SERIAL PRIMARY KEY,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  path TEXT NOT NULL,
  viewport VARCHAR(20) NOT NULL,
  current_image_path TEXT NOT NULL,
  approved_by VARCHAR(255),
  approved_at TIMESTAMPTZ,
  source_run_id INTEGER REFERENCES runs(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (project_id, path, viewport)
);
```

### `approvals`

Audit log for reviewer actions.

```sql
CREATE TABLE approvals (
  id SERIAL PRIMARY KEY,
  page_result_id INTEGER NOT NULL REFERENCES page_results(id) ON DELETE CASCADE,
  action VARCHAR(10) NOT NULL,
  reviewer VARCHAR(255),
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

### `notifications`

Records notification attempts and payloads; uses `jsonb` for payloads.

```sql
CREATE TABLE notifications (
  id SERIAL PRIMARY KEY,
  run_id INTEGER NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  channel VARCHAR(20) NOT NULL,
  payload JSONB,
  sent_at TIMESTAMPTZ,
  status VARCHAR(20)
);
```

### `_migrations`

Migration ledger preventing reapplication.

```sql
CREATE TABLE _migrations (
  id SERIAL PRIMARY KEY,
  name VARCHAR(255) UNIQUE NOT NULL,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
```

## Indexing

Representative indexes used to support common access patterns:

```sql
CREATE INDEX idx_page_results_run_id ON page_results(run_id);
CREATE INDEX idx_page_results_status ON page_results(status);
CREATE INDEX idx_baselines_path_viewport ON baselines(path, viewport);
CREATE INDEX idx_approvals_page_result_id ON approvals(page_result_id);
CREATE INDEX idx_notifications_run_id ON notifications(run_id);
CREATE INDEX idx_runs_project_id ON runs(project_id);
CREATE INDEX idx_baselines_project_id ON baselines(project_id);
```

The unique constraint on `(project_id, path, viewport)` also provides an index for fast baseline lookup.

## Transactions and approval upsert pattern

The approval workflow uses an explicit transaction to update `page_results`, upsert `baselines`, and insert an `approvals` audit record atomically. The baseline upsert uses `ON CONFLICT`:

```sql
BEGIN;
UPDATE page_results SET status='approved' WHERE id = $1;
INSERT INTO baselines (project_id, path, viewport, current_image_path, approved_by, approved_at, source_run_id)
  VALUES ($2, $3, $4, $5, $6, NOW(), $7)
  ON CONFLICT (project_id, path, viewport) DO UPDATE
  SET current_image_path = EXCLUDED.current_image_path,
      approved_by = EXCLUDED.approved_by,
      approved_at = EXCLUDED.approved_at,
      source_run_id = EXCLUDED.source_run_id;
INSERT INTO approvals (page_result_id, action, reviewer, reason) VALUES ($1, 'approve', $6, $8);
COMMIT;
```

This ensures relational state and audit history change together; application code performs filesystem copies of image artifacts outside the transaction to avoid storing binaries in the database.

## Referential integrity and delete semantics

- `ON DELETE CASCADE` is used for ownership relationships (`runs` → `page_results`, `projects` → `runs`, `projects` → `baselines`).
- `baselines.source_run_id` uses `ON DELETE SET NULL` so baseline metadata survives deletion of provenance runs.

## Migrations and operational notes

- Migrations are plain SQL files in `db/migrations` and are applied in filename order by `db/migrate.js`.
- Each migration runs inside a transaction; failures roll back the migration.
- Keep migration files idempotent where possible and rely on `_migrations` to prevent reapplication.

## Backup and restore

- Back up PostgreSQL relational metadata using `pg_dump` or equivalent.
- Restores should be coordinated with artifact storage so baseline paths referenced in the database remain valid after restore.

Example backup command:

```bash
pg_dump $DATABASE_URL -Fc -f avqa_metadata.dump
```

## Security and consistency

- Use parameterized queries (`pg` prepared statements) to avoid SQL injection.
- Consider adding CHECK constraints or enums for `status` columns if stricter validation is desired.
- Monitor references to filesystem paths stored in PostgreSQL for missing artifacts.

## Recommended future SQL-level improvements

- Add a partial unique index to ensure only one active run per project at the database level (e.g., `CREATE UNIQUE INDEX ON runs (project_id) WHERE status IN ('queued','running')`).
- Add `users` table and reference reviewer identities instead of freeform strings in `approvals`.
- Add artifact checksum and size columns to improve integrity checks.

## Conclusion

PostgreSQL is the authoritative relational component of Automated Visual QA. The schema is intentionally narrow and audit-oriented: it preserves run history and reviewer decisions, supports efficient lookups for UI and worker processes, and offloads large binary artifacts to the filesystem for operational efficiency.
