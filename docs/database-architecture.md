# Database Architecture for Automated Visual QA

## 1. Executive Summary

Automated Visual QA is a self-hosted visual regression platform that detects visual changes in websites by comparing fresh screenshots against approved baseline images. Its database architecture is centered on PostgreSQL and is designed to store the durable metadata required to coordinate projects, execution runs, per-page visual comparison results, reviewer decisions, and notification history.

The architecture follows a hybrid persistence model:

- PostgreSQL stores relational business data, workflow state, audit history, and references to generated image artifacts.
- The filesystem stores high-volume binary image artifacts such as screenshots, baseline images, and visual diff overlays. The worker reads baseline PNG files from this layer when performing comparisons.
- Redis and BullMQ provide asynchronous job coordination, but Redis is not the system of record.

This separation is important because image files are large, frequently created, and often deleted, while the relational records are smaller, queryable, and central to auditability. The database therefore acts as the authoritative control plane for workflow state, while disk volumes act as the artifact store and the practical source for image comparison.

## 2. System Context

The application has four main runtime components:

| Component | Main technology | Database role |
| --- | --- | --- |
| Fastify API | Node.js, Fastify | Creates projects and runs, lists results, records approvals, exposes audit and metrics endpoints |
| Worker | BullMQ, Playwright, pixelmatch | Reads queued runs, captures screenshots, computes diffs, writes page results, updates run status |
| PostgreSQL | PostgreSQL 16 in Docker | Durable relational store for project metadata, run state, results, baselines, approvals, and notifications |
| Filesystem volumes | Docker volumes / local folders | Stores actual PNG screenshots, baseline images, and diff images referenced by PostgreSQL paths |

At a high level, the database supports this workflow:

1. A user creates a project for a website.
2. A run is created manually, by webhook, or by cron.
3. The run is inserted into PostgreSQL with status `queued`.
4. A BullMQ job is created for the worker.
5. The worker changes the run to `running`, discovers pages, captures screenshots, compares them to baselines, and incrementally inserts `page_results`.
6. The run is changed to `completed`, `error`, or `cancelled`.
7. Reviewers approve or reject pending results.
8. Approvals update result state, optionally replace a baseline image, and append an audit record.

## 3. Persistence Boundary

The project makes a clear distinction between relational state and binary artifacts.

### 3.1 Data Stored in PostgreSQL

PostgreSQL stores:

- Projects and their configuration.
- Run metadata and lifecycle status.
- Per-page and per-viewport comparison outcomes.
- Baseline catalog metadata for each project/path/viewport.
- Approval and rejection history.
- Notification delivery attempts and payloads.
- Linear issue metadata attached to page results.

These data are relational, queryable, and important for user workflows and auditability.

### 3.2 Data Stored on Disk

The actual PNG files are stored outside PostgreSQL:

```text
baselines/{project-slug}/{viewport}/{page-slug}.png
output/{run-id}/screenshots/{viewport}/{page-slug}.png
output/{run-id}/screenshots/{viewport}/{page-slug}.diff.png
```

The database stores paths to these files using columns such as `current_image_path`, `screenshot_path`, `baseline_path`, and `diff_image_path`.

This design avoids storing large binary objects in PostgreSQL. That keeps database rows smaller, reduces database backup size, and lets the application delete temporary run artifacts independently from historical metadata.

## 4. Database Technology and Connectivity

The application uses PostgreSQL through the Node.js `pg` package. The API registers a Fastify database plugin that creates a shared connection pool from `DATABASE_URL` and decorates the Fastify instance as `fastify.db`.

The worker also creates its own PostgreSQL connection pool. This separation is reasonable because the API process and worker process are independent runtime processes. Both use the same schema and same database URL, but they do not share memory or connections.

Migrations are executed by `db/migrate.js`. The API runs this migration script before starting the web server, and migrations can also be run manually with:

```bash
npm run migrate
```

Migration state is tracked in an internal `_migrations` table with the migration file name and the application timestamp.

## 5. Logical Data Model

The current domain model contains six application tables:

- `projects`
- `runs`
- `page_results`
- `baselines`
- `approvals`
- `notifications`

It also contains the internal migration tracking table:

- `_migrations`

### 5.1 Entity Relationship Diagram

```mermaid
erDiagram
    projects ||--o{ runs : owns
    projects ||--o{ baselines : owns
    runs ||--o{ page_results : contains
    runs ||--o{ notifications : emits
    page_results ||--o{ approvals : reviewed_by
    runs ||--o{ baselines : source_run

    projects {
        int id PK
        varchar slug UK
        varchar name
        text base_url
        text sitemap_url
        text_array quick_paths
        text_array static_paths
        varchar cron_quick
        varchar cron_full
        timestamptz created_at
    }

    runs {
        int id PK
        int project_id FK
        varchar trigger
        varchar mode
        varchar path_segment
        varchar commit_sha
        varchar dokploy_deployment_id
        timestamptz started_at
        timestamptz finished_at
        varchar status
        text error_message
    }

    page_results {
        int id PK
        int run_id FK
        text path
        varchar viewport
        real diff_pct
        int diff_pixels
        varchar status
        text screenshot_path
        text baseline_path
        text diff_image_path
        text error_message
        varchar linear_issue_id
        varchar linear_issue_identifier
        text linear_issue_url
        timestamptz linear_issue_created_at
        timestamptz created_at
    }

    baselines {
        int id PK
        int project_id FK
        text path
        varchar viewport
        text current_image_path
        varchar approved_by
        timestamptz approved_at
        int source_run_id FK
        timestamptz created_at
    }

    approvals {
        int id PK
        int page_result_id FK
        varchar action
        varchar reviewer
        text reason
        timestamptz created_at
    }

    notifications {
        int id PK
        int run_id FK
        varchar channel
        jsonb payload
        timestamptz sent_at
        varchar status
    }
```

## 6. Table-by-Table Architecture

### 6.1 `projects`

The `projects` table represents a website or target application under visual QA.

| Column | Type | Purpose |
| --- | --- | --- |
| `id` | `SERIAL PRIMARY KEY` | Internal identifier |
| `slug` | `VARCHAR(64) UNIQUE NOT NULL` | URL-safe stable identifier used in webhook paths and baseline directory partitioning |
| `name` | `VARCHAR(128) NOT NULL` | Human-readable project name |
| `base_url` | `TEXT NOT NULL` | Website root used for screenshot capture |
| `sitemap_url` | `TEXT` | Optional explicit sitemap URL |
| `quick_paths` | `TEXT[] NOT NULL DEFAULT '{}'` | Curated paths for quick runs |
| `static_paths` | `TEXT[] NOT NULL DEFAULT '{}'` | Extra paths included in discovery |
| `cron_quick` | `VARCHAR(64)` | Optional project-specific quick-run cron expression |
| `cron_full` | `VARCHAR(64)` | Optional project-specific full-run cron expression |
| `created_at` | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | Creation timestamp |

The project entity was added later in the schema evolution to generalize the system from a single website to multiple independent websites. This change is architecturally significant because it introduced multi-tenancy at the application level. Baselines and runs are scoped by `project_id`, preventing the `/about` path from one site from colliding with the `/about` path from another site.

### 6.2 `runs`

The `runs` table stores one execution of the visual regression process.

| Column | Type | Purpose |
| --- | --- | --- |
| `id` | `SERIAL PRIMARY KEY` | Run identifier |
| `project_id` | `INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE` | Project being tested |
| `trigger` | `VARCHAR(20)` | Source of the run: `manual`, `webhook`, or `cron` |
| `mode` | `VARCHAR(10)` | Scope of the run: `quick`, `full`, or `specific` |
| `path_segment` | `VARCHAR(100)` | Segment filter used by specific runs |
| `commit_sha` | `VARCHAR(40)` | Optional deployment commit |
| `dokploy_deployment_id` | `VARCHAR(255)` | Optional deployment identifier for webhook idempotency |
| `started_at` | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | Start timestamp |
| `finished_at` | `TIMESTAMPTZ` | Completion timestamp |
| `status` | `VARCHAR(20)` | Lifecycle state |
| `error_message` | `TEXT` | Last run-level error |

Allowed run statuses are:

- `queued`
- `running`
- `completed`
- `error`
- `cancelled`

The run row is the durable state machine for execution. BullMQ coordinates work, but the database status is what the API, UI, worker, cancellation flow, and cron scheduler use as the source of truth.

### 6.3 `page_results`

The `page_results` table stores the result for one page and one viewport within a run.

| Column | Type | Purpose |
| --- | --- | --- |
| `id` | `SERIAL PRIMARY KEY` | Result identifier |
| `run_id` | `INTEGER NOT NULL REFERENCES runs(id) ON DELETE CASCADE` | Parent run |
| `path` | `TEXT NOT NULL` | URL path tested |
| `viewport` | `VARCHAR(20) NOT NULL` | Viewport name from configuration |
| `diff_pct` | `REAL` | Difference percentage |
| `diff_pixels` | `INTEGER` | Number of differing pixels |
| `status` | `VARCHAR(20)` | Review/comparison status |
| `screenshot_path` | `TEXT` | Current screenshot path |
| `baseline_path` | `TEXT` | Baseline image path used for comparison |
| `diff_image_path` | `TEXT` | Generated visual diff path |
| `error_message` | `TEXT` | Per-page failure reason |
| `linear_issue_id` | `VARCHAR(100)` | Linked Linear issue id |
| `linear_issue_identifier` | `VARCHAR(50)` | Human-readable Linear issue key |
| `linear_issue_url` | `TEXT` | Linear issue URL |
| `linear_issue_created_at` | `TIMESTAMPTZ` | Time the issue was linked |
| `created_at` | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | Result creation time |

Allowed page result statuses are:

- `auto_ok`: compared against a baseline and below the configured regression threshold.
- `pending`: compared against a baseline and above the threshold, so human review is required.
- `approved`: reviewer accepted the new screenshot as the new baseline.
- `rejected`: reviewer rejected the visual change.
- `new`: no previous baseline existed, so the screenshot becomes an initial baseline.
- `error`: screenshot capture or image diff failed for that page/viewport.

This table is intentionally append-oriented per run. A new run creates new page result rows rather than rewriting earlier run history. That makes historical runs inspectable even after later approvals change the current baseline.

### 6.4 `baselines`

The `baselines` table stores catalog metadata for the current approved baseline for each project, path, and viewport.

| Column | Type | Purpose |
| --- | --- | --- |
| `id` | `SERIAL PRIMARY KEY` | Baseline identifier |
| `project_id` | `INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE` | Owning project |
| `path` | `TEXT NOT NULL` | Page path |
| `viewport` | `VARCHAR(20) NOT NULL` | Viewport |
| `current_image_path` | `TEXT NOT NULL` | Approved image file path |
| `approved_by` | `VARCHAR(255)` | Reviewer identity |
| `approved_at` | `TIMESTAMPTZ` | Approval timestamp |
| `source_run_id` | `INTEGER REFERENCES runs(id) ON DELETE SET NULL` | Run that supplied the baseline image |
| `created_at` | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | Row creation timestamp |

The key constraint is:

```sql
UNIQUE (project_id, path, viewport)
```

This unique constraint defines the business invariant: for one project, one URL path, and one viewport, there can be only one cataloged current baseline. Historical observations live in `page_results`; the baseline table represents the reviewed baseline metadata used by the UI and audit workflows.

One implementation nuance is important: screenshot comparison itself is filesystem-backed. The worker locates baseline PNG files through `baseline-store.js`, not by querying the `baselines` table. The table is therefore the relational catalog for approved baselines, while the filesystem contains the actual comparison artifact.

### 6.5 `approvals`

The `approvals` table is an audit log for review actions.

| Column | Type | Purpose |
| --- | --- | --- |
| `id` | `SERIAL PRIMARY KEY` | Approval event identifier |
| `page_result_id` | `INTEGER NOT NULL REFERENCES page_results(id) ON DELETE CASCADE` | Reviewed page result |
| `action` | `VARCHAR(10)` | `approve` or `reject` |
| `reviewer` | `VARCHAR(255)` | Reviewer identity |
| `reason` | `TEXT` | Optional explanation |
| `created_at` | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | Action timestamp |

This table is not the current state of a page result. The current state is stored in `page_results.status`. Instead, `approvals` records the history of human decisions. This distinction is important for auditability because a state column alone would not explain who made the decision or why.

### 6.6 `notifications`

The `notifications` table records notification delivery attempts.

| Column | Type | Purpose |
| --- | --- | --- |
| `id` | `SERIAL PRIMARY KEY` | Notification identifier |
| `run_id` | `INTEGER NOT NULL REFERENCES runs(id) ON DELETE CASCADE` | Related run |
| `channel` | `VARCHAR(20) NOT NULL` | Notification adapter, for example Slack or Telegram |
| `payload` | `JSONB` | Event payload sent to the notifier |
| `sent_at` | `TIMESTAMPTZ` | Delivery timestamp |
| `status` | `VARCHAR(20)` | `pending`, `sent`, or `failed` |

The use of `JSONB` is appropriate here because notification payloads are semi-structured event documents rather than core relational entities. The relational columns still preserve queryable delivery status, channel, and run association.

### 6.7 `_migrations`

The `_migrations` table tracks which SQL migration files have been applied. Its schema is:

| Column | Type | Purpose |
| --- | --- | --- |
| `id` | `SERIAL PRIMARY KEY` | Migration record identifier |
| `name` | `VARCHAR(255) UNIQUE NOT NULL` | Applied migration filename |
| `applied_at` | `TIMESTAMPTZ NOT NULL DEFAULT NOW()` | Application timestamp |

This simple migration ledger prevents repeat application of already-applied migration files.

## 7. Referential Integrity and Delete Semantics

The schema uses foreign keys to enforce ownership and cleanup behavior.

| Relationship | Foreign key behavior | Architectural meaning |
| --- | --- | --- |
| `runs.project_id -> projects.id` | `ON DELETE CASCADE` | Deleting a project deletes its run history |
| `page_results.run_id -> runs.id` | `ON DELETE CASCADE` | Deleting a run deletes its page results |
| `baselines.project_id -> projects.id` | `ON DELETE CASCADE` | Deleting a project deletes its baseline metadata |
| `baselines.source_run_id -> runs.id` | `ON DELETE SET NULL` | Deleting historical runs does not delete current baselines |
| `approvals.page_result_id -> page_results.id` | `ON DELETE CASCADE` | Deleting a page result deletes associated review events |
| `notifications.run_id -> runs.id` | `ON DELETE CASCADE` | Deleting a run deletes notification records |

The most interesting design choice is `baselines.source_run_id ON DELETE SET NULL`. This preserves active baseline metadata even if the run that originally produced it is deleted. That is correct because the baseline image remains the current reference artifact, while the historical run is optional provenance.

## 8. Indexing Strategy

The migrations define these indexes:

```sql
CREATE INDEX idx_page_results_run_id ON page_results(run_id);
CREATE INDEX idx_page_results_status ON page_results(status);
CREATE INDEX idx_baselines_path_viewport ON baselines(path, viewport);
CREATE INDEX idx_approvals_page_result_id ON approvals(page_result_id);
CREATE INDEX idx_notifications_run_id ON notifications(run_id);
CREATE INDEX idx_runs_project_id ON runs(project_id);
CREATE INDEX idx_baselines_project_id ON baselines(project_id);
```

These indexes support the application's main access patterns:

- Listing all page results for a run.
- Counting page results by status.
- Looking up baselines by page path and viewport.
- Listing audit entries for reviewed page results.
- Finding notifications for a run.
- Listing runs and baselines scoped to one project.

The unique constraint on `baselines(project_id, path, viewport)` also creates an index that supports exact catalog lookup and conflict handling during approval.

## 9. Transaction and Consistency Model

Most application operations use single SQL statements and rely on PostgreSQL's atomic statement semantics. The approval workflow is the main multi-step operation that requires an explicit transaction.

When a page result is approved, the API performs these database operations in a transaction:

1. Update `page_results.status` to `approved`.
2. Insert or update the corresponding row in `baselines`.
3. Insert an `approvals` audit record.

The baseline file is copied before the transaction starts. Then the database transaction ensures that the relational state changes together. If the database transaction fails, the page result is not marked approved and the audit record is not inserted.

The baseline upsert is implemented with:

```sql
ON CONFLICT (project_id, path, viewport) DO UPDATE
```

That statement uses the business key to atomically replace the current baseline pointer when a reviewer approves a newer screenshot.

## 10. Run Lifecycle State Machine

The `runs.status` column models run execution:

```mermaid
stateDiagram-v2
    [*] --> queued
    queued --> running: worker starts job
    queued --> cancelled: user cancels before execution
    running --> completed: worker finishes normally
    running --> error: worker fails
    running --> cancelled: user cancels during execution
    completed --> [*]
    error --> [*]
    cancelled --> [*]
```

The application enforces one active run per project by checking for existing runs with status `queued` or `running` before inserting a new run. This is an application-level lock rather than a database uniqueness constraint. It keeps the implementation simple and prevents competing runs from overwriting or confusing project-level baseline state.

Different projects may still run in parallel, subject to worker concurrency.

## 11. Page Result Lifecycle

The `page_results.status` column models the comparison and review lifecycle:

```mermaid
stateDiagram-v2
    [*] --> auto_ok: diff below threshold
    [*] --> pending: diff above threshold
    [*] --> new: no previous baseline
    [*] --> error: capture or diff failed
    pending --> approved: reviewer accepts change
    pending --> rejected: reviewer rejects change
    new --> approved: reviewer confirms initial baseline
    new --> rejected: reviewer rejects initial capture
```

In the current implementation, a missing baseline causes the runner to save the new screenshot as a baseline file and store a `new` page result. A later approval records reviewer acceptance and updates the `baselines` metadata row. This means the first baseline artifact can exist on disk before it is represented in the `baselines` table.

## 12. Data Flow: Creating and Processing a Run

```mermaid
sequenceDiagram
    participant UI as UI or Webhook
    participant API as Fastify API
    participant DB as PostgreSQL
    participant Q as BullMQ / Redis
    participant W as Worker
    participant FS as Filesystem

    UI->>API: Request run for project
    API->>DB: Check project exists
    API->>DB: Check no queued/running run exists
    API->>DB: INSERT runs(status='queued')
    API->>Q: Enqueue run job
    Q->>W: Dispatch job
    W->>DB: UPDATE runs SET status='running'
    W->>DB: DELETE old page_results for this run
    W->>FS: Capture screenshots and write artifacts
    W->>FS: Read/write baseline and diff images
    W->>DB: INSERT page_results incrementally
    W->>DB: UPDATE runs SET status='completed' or 'error'
    W->>DB: INSERT/UPDATE notifications
```

The worker inserts page results incrementally through the runner callback. This improves resilience and observability: if a long run is interrupted, already-processed page results are still visible in the database.

## 13. Data Flow: Approving a Regression

```mermaid
sequenceDiagram
    participant Reviewer
    participant API as Fastify API
    participant FS as Filesystem
    participant DB as PostgreSQL

    Reviewer->>API: Approve page result
    API->>DB: Load page_result, run, project
    API->>FS: Copy current screenshot into baseline folder
    API->>DB: BEGIN
    API->>DB: UPDATE page_results SET status='approved'
    API->>DB: INSERT baselines ... ON CONFLICT DO UPDATE
    API->>DB: INSERT approvals(action='approve')
    API->>DB: COMMIT
    API->>FS: Delete temporary screenshot and diff artifacts
```

This workflow is the strongest consistency boundary in the application. It changes current state, baseline metadata, and audit history together.

## 14. Multi-Project Isolation

The database implements project isolation through `project_id` on `runs` and `baselines`.

Baselines are unique by:

```text
project_id + path + viewport
```

The filesystem mirrors this isolation by storing baselines under:

```text
baselines/{project-slug}/...
```

This dual isolation matters because many websites share common paths such as `/`, `/about`, and `/contact`. Without project scoping, baseline catalog rows and image files would collide across projects.

## 15. Auditability

Auditability is provided by three mechanisms:

1. `runs` preserve execution history, including trigger, mode, commit SHA, deployment ID, status, timestamps, and errors.
2. `page_results` preserve per-page comparison results for each run.
3. `approvals` preserve reviewer actions, reasons, and timestamps.

Together, these tables answer important questions:

- Which deployment introduced a visual regression?
- Which pages and viewports changed?
- Was the change approved or rejected?
- Who approved or rejected it?
- Which run supplied the current cataloged baseline?

The audit design is appropriate for a QA system because visual changes are subjective: the database must preserve both measured difference and human decision.

## 16. Operational Concerns

### 16.1 Migrations

Migrations are plain SQL files in `db/migrations` and are applied in filename order. Each file is wrapped in a transaction by `db/migrate.js`. If a migration fails, the transaction is rolled back and the process exits.

Current migration history:

| Migration | Purpose |
| --- | --- |
| `001_initial_schema.sql` | Initial run, page result, baseline, approval, and notification schema |
| `002_add_error_message.sql` | Adds run-level error messages |
| `003_add_cancelled_status.sql` | Adds `cancelled` run status |
| `004_add_page_error_message.sql` | Adds per-page error messages |
| `005_add_run_mode.sql` | Adds quick/full run mode |
| `006_add_specific_run_mode.sql` | Adds specific run mode and `path_segment` |
| `007_add_page_result_linear_link.sql` | Adds Linear issue link fields |
| `008_add_projects.sql` | Adds project support and scopes runs/baselines by project |

### 16.2 Backup Strategy

A complete backup must include both PostgreSQL and artifact volumes:

- PostgreSQL database dump for relational metadata.
- `baselines` volume for approved reference images.
- Optionally `output` volume for historical current screenshots and diff overlays.

The baseline volume is essential. If it is lost, the database may still point to baseline paths, but the actual image artifacts will be missing.

### 16.3 Retention

The API supports deleting finished runs and deleting baselines. Deleting a run cascades page results, approvals, and notifications through foreign keys. The API also removes the corresponding run output directory from disk.

Baseline deletion is more sensitive because baselines define the current comparison reference. Deleting baselines causes future runs to classify pages as new and recapture initial references.

## 17. Security and Integrity Considerations

The database architecture contributes to integrity, but it does not solve all security concerns.

Current strengths:

- SQL queries use parameterized values for user-provided data.
- Check constraints restrict allowed enum-like states.
- Foreign keys maintain relational consistency.
- Project URL inputs are validated through SSRF protection before storage.
- Webhook-triggered runs can be protected by a shared secret.

Important limitations:

- The README states that the service has no built-in authentication. If exposed publicly, it should be placed behind reverse-proxy authentication or another access-control layer.
- Some active-run locking is enforced at the application level, not by a database constraint.
- Image files are outside PostgreSQL, so path/file consistency depends on application logic.
- The worker uses filesystem baseline files for comparison, while the `baselines` table stores catalog metadata. This is efficient, but it creates a consistency boundary that should be monitored in production.
- Reviewer identity is currently stored as `'api'` in approval actions, which limits accountability in a multi-user environment.

## 18. Design Evaluation

### 18.1 Strengths

The architecture is well suited to the problem domain for several reasons:

- It uses PostgreSQL for structured, durable, relational state.
- It keeps large PNG artifacts out of the relational database.
- It separates historical observations (`page_results`) from current accepted baseline metadata (`baselines`).
- It supports multi-project isolation through `project_id`.
- It uses audit records for human decisions.
- It allows asynchronous processing through BullMQ without making the queue the system of record.
- It stores notification attempts, which improves operational traceability.

### 18.2 Tradeoffs

The main tradeoff is that the database and filesystem must remain consistent. For example, a database row may reference an image path whose file has been deleted, or a baseline file may exist before it is cataloged in the `baselines` table. This is a common compromise in systems that manage large artifacts outside the database.

Another tradeoff is that active-run exclusivity is checked in application code. This is simple and readable, but under high concurrency two API requests could theoretically pass the active-run check at the same time. A stronger version would use a partial unique index or advisory locks.

### 18.3 Possible Future Improvements

For a production-grade or research-extension version, the following improvements would strengthen the architecture:

- Add a partial unique index to enforce one active run per project at the database level.
- Add a `users` table and store real reviewer identities in `approvals`.
- Add artifact integrity metadata such as file size, checksum, and storage backend.
- Move image artifacts to object storage such as S3-compatible storage while keeping database metadata.
- Add explicit retention policies for old run artifacts.
- Add a `created_at`/`updated_at` pair to more tables for better change tracking.
- Add project-level authorization if the service is shared by multiple teams.
- Use generated enums or lookup tables if state lists become larger or need richer metadata.

## 19. Conclusion

The database architecture of Automated Visual QA is a pragmatic relational design for a visual regression testing platform. PostgreSQL acts as the authoritative workflow and audit layer, while the filesystem stores large visual artifacts and supplies baseline images for comparison. The schema models the domain around projects, runs, page results, baselines, approvals, and notifications, with foreign keys and constraints enforcing the most important relationships.

The design is especially strong in its separation between historical run results and current baseline metadata. That separation allows the system to preserve what happened during each run while still maintaining one current visual reference per project, page, and viewport. For a master-level evaluation, the architecture demonstrates sensible normalization, clear workflow modeling, asynchronous processing boundaries, and practical tradeoffs between relational storage and artifact storage.
