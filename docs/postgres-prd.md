# Product Requirements Document — PostgreSQL-backed Automated Visual QA

## Overview

This PRD describes a Postgres-centered implementation of Automated Visual QA intended for initial development and early deployments. The system also relies on Redis as a queue/coordination layer and on S3-compatible object storage for binary image artifacts (baselines and run history). The three storage layers are intentionally specialised: each one solves a problem the others cannot solve well.

## Business Pitch

Every time a team ships a new deploy of a marketing site, a learning platform, or an internal dashboard, something visual can break: a CSS regression, a broken image, a layout that collapses on mobile, a typo on the landing page. These bugs are usually caught by a human refreshing the site — slow, error-prone, and embarrassing in front of users.

**Automated Visual QA turns that manual check into an automated, auditable workflow.**

- For each website registered as a **Project**, the system crawls the sitemap, captures screenshots at multiple viewports, and compares them pixel-by-pixel against an approved baseline.
- When the diff is below a threshold the run is marked `auto_ok`; when it exceeds the threshold the system flags it as a regression, notifies Telegram and/or Slack, and lets a human reviewer approve or reject the change in a web UI.
- An approved change becomes the new baseline. A rejected change becomes a Linear issue with the failing screenshots already attached.
- Runs can be triggered by webhook (e.g. from Dokploy on every deploy), by cron, or manually from the UI.

The value proposition is threefold:

1. **Catch visual regressions before users do.** A 0.5% pixel diff in the hero banner is invisible to a busy developer but obvious to a customer.
2. **Auditability.** Every run, every diff, every reviewer decision is recorded in PostgreSQL, so the team can later answer "which deploy broke the pricing page?" or "who approved this design change?".
3. **Self-hosted and tenant-aware.** One instance of the service can monitor many websites (a marketing site, its staging copy, a customer portal, status pages, …) without leaking baselines between projects.

The storage story is what makes this interesting: it is a system that *cannot* be built on top of a single database. It needs durable relational state, a fast in-memory queue, and cheap large-object storage — three different storage engines collaborating behind one API.

## Problem Statement

Teams need an auditable, reproducible way to detect visual regressions across websites and deployments. The system must record deterministic comparison results, preserve reviewer decisions, and scale without placing large image blobs inside the database.

## Goals

- Provide a reliable Postgres-backed store for metadata: projects, runs, page results, baselines, approvals, and notifications.
- Ensure auditability: every reviewer decision and run provenance must be queryable.
- Keep image artifacts on object storage (S3) and store only paths/metadata in Postgres.
- Use Redis as a transient queue and coordination layer; never as the system of record.
- Provide operationally safe migrations and backup/restore procedures.

## Storage Architecture — Why Three Layers

The system uses three different storage technologies on purpose. Each one is good at a different job, and forcing any of them to do another's job would produce a slow, expensive, or unreliable system.

```
                ┌───────────────────────────┐
                │        Fastify API        │
                └────┬──────────┬───────────┘
                     │          │
        enqueue jobs │          │ relational reads/writes
                     ▼          ▼
              ┌──────────┐  ┌──────────────┐
              │  Redis   │  │  PostgreSQL  │
              │ + BullMQ │  │   (metadata) │
              └────┬─────┘  └──────┬───────┘
                   │ dispatch      │ references (paths)
                   ▼               ▼
              ┌──────────┐    ┌──────────────────────┐
              │  Worker  │───►│  S3 object storage   │
              │ (Pwright)│    │  baselines + history │
              └──────────┘    └──────────────────────┘
```

### PostgreSQL — Authoritative Relational State

PostgreSQL is the **system of record**. It stores everything that needs to be queried, joined, audited, or constrained:

- `projects` — one row per website (slug, base URL, sitemap URL, cron schedules, quick/static paths).
- `runs` — every execution: trigger (`manual`, `webhook`, `cron`), mode (`quick`, `full`, `specific`), status (`queued` → `running` → `completed`/`error`/`cancelled`), timestamps, commit SHA.
- `page_results` — one row per page × viewport per run: diff percentage, pixel count, status (`auto_ok`, `pending`, `approved`, `rejected`, `new`, `error`), and **paths** to the screenshot / baseline / diff images in S3.
- `baselines` — catalog of the current approved baseline per `(project_id, path, viewport)`. The image bytes live in S3; the database holds a pointer plus reviewer metadata.
- `approvals` — audit log of every approve/reject action: who, when, why.
- `notifications` — record of every Telegram/Slack delivery attempt, including the JSONB payload.

Why Postgres (and not a NoSQL store) for this:

- **Strong relational integrity.** Foreign keys (`runs → projects`, `page_results → runs`, `approvals → page_results`) keep cascading deletes safe; baseline upserts use `ON CONFLICT (project_id, path, viewport) DO UPDATE` to atomically replace the current reference.
- **Transactions.** The approval flow updates `page_results.status`, upserts `baselines`, and inserts an `approvals` row — all in one transaction. If any step fails, none of them apply, and the audit story stays consistent.
- **Queryability.** "Which deploys introduced regressions in the last 30 days?", "Who approved the most changes on the home page?" — these are SQL joins, not key lookups.
- **JSONB where useful.** Notification payloads are semi-structured event documents, stored as `JSONB` so we can query into them without a separate schema migration per payload shape.

### Redis — In-Memory Queue and Coordination Layer

Redis (with BullMQ on top) is the **work coordinator**. It is *not* a database; it holds short-lived state that helps the API and workers cooperate:

- **Job queue.** When the API inserts a row in `runs` with status `queued`, it also enqueues a BullMQ job in Redis. One or more worker processes pop jobs and run them. Redis decouples the API (fast, synchronous) from the worker (slow — Playwright + pixelmatch can take hours for a full site).
- **Backpressure and retries.** BullMQ uses Redis to track attempt counts, delays, and stalled jobs. If a worker dies mid-run, the job becomes visible again and another worker can pick it up.
- **Run cancellation hand-off.** The API can mark a Redis job as cancelled; the worker polls that flag every few seconds and tears down the headless browser the moment it trips.
- **Rate-limited categories cache.** "Specific Run" path categories derived from the sitemap are cached in Redis for 10 minutes per project so the UI dropdown loads instantly.

Why a second store for this:

- **Postgres is the wrong tool for queues.** A polling `SELECT … FOR UPDATE SKIP LOCKED` loop works for low volume, but generates lock contention, table bloat (autovacuum has to chase tombstones), and high latency compared to in-memory pop operations. Redis dispatches jobs in microseconds.
- **Different durability profile.** A queued job that is lost on Redis restart is annoying but recoverable — the run row still says `queued` and can be re-enqueued. We do *not* want the same durability tradeoff for our audit log; that lives in Postgres.
- **Different shape.** Queue data is FIFO with delays, retries, and priorities. That is a native Redis pattern; emulating it in SQL is a known anti-pattern.

In short: **Postgres remembers, Redis coordinates.** If Redis disappears for an hour, we lose throughput but no data. If Postgres disappears for an hour, we lose the audit trail and have to restore from backup.

### Consistency Requirements — Strong vs. Eventual

Not every feature in Automated Visual QA needs the same consistency guarantee. Two features illustrate the contrast cleanly, and they justify the choice of PostgreSQL for one layer and Redis (with a cache) for another.

**Feature requiring strong consistency: baseline approvals.**

When a reviewer approves a screenshot as the new reference, the next run *must* read that approved baseline — there is no acceptable window in which an older baseline is still visible to the worker. A stale read here produces either a false positive (the worker compares against the previous baseline and flags an "regression" that was already approved) or a false negative (the worker compares against the wrong reference and silently misses a real regression). Both outcomes destroy trust in the tool.

This is why the approval flow lives inside a single PostgreSQL transaction: it updates `page_results.status`, upserts `baselines`, and inserts an `approvals` row atomically. Any subsequent worker run reads the new row immediately. Read-after-write must be guaranteed, and Postgres gives us that out of the box.

The same requirement applies to **run cancellation**: when a user cancels a run, the worker has to stop the moment it observes the new state. Continuing to drive a headless browser after cancel would waste compute, generate misleading screenshots, and (in a paid-tier scenario) bill the customer for work they explicitly stopped.

**Feature that can tolerate eventual consistency: the sitemap-derived category cache.**

The "Specific Run" mode lets a user filter the crawl by URL path segment (e.g. only run the `/apply/` pages). The dropdown of available categories is derived from the live sitemap by walking the tree and keeping segments with at least two branching children. This computation is non-trivial, so the result is cached in Redis for 10 minutes per project.

If a new page is added to the sitemap, it will not appear in the dropdown for up to 10 minutes. That is fine: nobody is making a safety- or correctness-critical decision based on the dropdown contents. The cost of always recomputing it (a few extra sitemap fetches and tree walks per UI load) outweighs the benefit of perfect freshness. A small staleness window is the right tradeoff.

The same logic applies to **recent-runs listings in the dashboard**, **aggregated regression counts**, and **diff image thumbnails served through a CDN** — all of these are "informational" surfaces where a few seconds of lag is invisible to the user and the throughput win is large.

**Why this split matters.** Mixing the two consistency models in one storage engine forces every read to pay the cost of the strictest one. By isolating strongly-consistent state in PostgreSQL and parking the staleness-tolerant state in Redis (or a CDN), each layer is tuned for its actual access pattern. This is the same principle that justifies the three-layer architecture above: pick the right tool for each consistency class, instead of forcing one engine to handle every workload.

### CAP and PACELC — Placing Real Systems on the Matrix

The previous section framed consistency at the feature level. To turn that into a vocabulary we can use when comparing storage engines, we apply two classical results: the **CAP theorem** (Brewer, 2000) and its refinement **PACELC** (Abadi, 2012).

- **CAP** says that in the presence of a network partition, a distributed system must choose between **A**vailability and **C**onsistency.
- **PACELC** adds that even when there is no partition ("Else"), a system must still choose between **L**atency and **C**onsistency.

Every PACELC label therefore has the form **"PA or PC / EL or EC"**. The first letter is what the system favours during a Partition (A = stay available, C = stay consistent); the second letter is what it favours Else, during normal operation (L = lower latency, C = stronger consistency). Four combinations are possible — `PA/EL`, `PA/EC`, `PC/EL`, `PC/EC` — but `PC/EL` is rarely chosen on purpose because it pays the cost of coordination only when the network is already broken.

#### Ten systems placed on the matrix

The order below starts with the three engines this PRD already depends on (PostgreSQL, Redis, S3), then the most commonly cited reference systems (Kafka, MongoDB, Cassandra), and finishes with four widely-deployed examples that round out both extremes.

| System | Under Partition | Else (normal) | PACELC label | Why |
| --- | --- | --- | --- | --- |
| PostgreSQL (primary + sync replica) | C | C | **PC/EC** | ACID transactions plus synchronous replication; under partition the primary blocks writes rather than letting replicas diverge. |
| Redis (async replication) | A | L | **PA/EL** | Replicas can lag the primary; on failover the latest writes may be lost in exchange for sub-millisecond reads. |
| Amazon S3 | A | L | **PA/EL** | Cross-AZ replication is asynchronous; reads may briefly miss a just-uploaded object so availability and latency stay high. |
| Apache Kafka | A | L | **PA/EL** | Independent partitions per topic; a broker outage does not stop the cluster, but cross-partition ordering is not guaranteed. |
| MongoDB (`writeConcern: majority`) | C | C | **PC/EC** | Acks from a majority of replicas; if the primary is isolated, writes are rejected until a new primary is elected. |
| Apache Cassandra | A | L | **PA/EL** | Tunable quorum, but defaults favour responding quickly and reconciling later via hinted handoff and read repair. |
| Google Spanner | C | C | **PC/EC** | TrueTime plus Paxos give externally consistent transactions globally; it explicitly trades latency for consistency. |
| Amazon DynamoDB | A | L | **PA/EL** | Multi-master, eventually consistent by default; tuned for predictable single-digit-millisecond latency at any scale. |
| etcd / ZooKeeper | C | C | **PC/EC** | Raft/ZAB consensus; the cluster refuses writes without a quorum rather than letting state diverge. |
| CockroachDB | C | C | **PC/EC** | Raft per range plus hybrid logical clocks; serializable isolation by default at the cost of higher commit latency. |

#### Mapping back to Automated Visual QA

The three storage layers chosen above line up cleanly with the matrix. This is not a coincidence — the architecture is a direct consequence of each layer carrying a different consistency requirement.

| Component | PACELC label | Justification |
| --- | --- | --- |
| PostgreSQL (baselines, approvals, audit) | **PC/EC** | Approvals require read-after-write — a stale baseline would silently corrupt every later run. |
| Redis (sitemap category cache, BullMQ queue) | **PA/EL** | A 10-minute staleness window is acceptable; dropdown latency and queue dispatch speed are not. |
| S3 (baselines and run history) | **PA/EL** | Eventual cross-AZ replication is fine because the Postgres row is the source of truth; the bucket only stores bytes. |

### S3 — Object Storage for Baselines and Run History

S3-compatible object storage holds the actual PNG files: approved baselines, current run screenshots, and diff overlays. The Postgres rows store only **paths** into S3, not the bytes.

Layout in the bucket:

```
s3://avqa-artifacts/
  baselines/{project-slug}/{viewport}/{page-slug}.png
  runs/{run-id}/screenshots/{viewport}/{page-slug}.png
  runs/{run-id}/screenshots/{viewport}/{page-slug}.diff.png
```

Why S3 instead of Postgres `BYTEA` or a Docker volume:

- **Postgres is the wrong tool for large blobs.** A full run can produce thousands of PNGs at multiple megabytes each. Stuffing them into `BYTEA` columns bloats the WAL, multiplies `pg_dump` size by orders of magnitude, and slows down every routine query — even ones that do not touch the image columns — because TOAST decompression and buffer cache pressure penalise the entire database.
- **A local Docker volume is the wrong tool for production.** Volumes are tied to one host; if the disk dies, every baseline is gone. The README already calls this out as a known limitation. S3 gives us redundancy across availability zones, lifecycle policies (e.g. expire `runs/{run-id}/…` after 90 days but keep `baselines/…` forever), and cheap egress to the worker.
- **Separation of concerns.** PostgreSQL backups stay small and fast. S3 has its own versioning + replication story. Each layer is backed up the way it was designed to be backed up.

The Postgres → S3 contract is "the path in the row is the canonical key in the bucket". The worker writes the file *before* committing the `page_results` row. The approval flow copies the current screenshot into the `baselines/` prefix *before* opening the database transaction. If either step fails, the database stays consistent and a verification job (Phase 2) detects orphan or missing keys.

## Analytics at Scale

When the platform grows from a handful of projects to hundreds of websites and tens of thousands of runs per month, the operational PostgreSQL database is no longer the right place to answer analytical questions such as "what is the regression rate per project this quarter?" or "which pages regress most often after a Tuesday deploy?". Running those queries on the live OLTP database would compete with the worker (which is inserting hundreds of `page_results` rows per run) and would slow down the UI. At scale, we need an explicit analytics path that is decoupled from the transactional workload.

### 7.1 Proposed analytics architecture

```
┌──────────────┐   CDC (Debezium)   ┌──────────────┐
│  PostgreSQL  │ ─────────────────► │   Kafka /    │
│    (OLTP)    │                    │   Redpanda   │
└──────────────┘                    └──────┬───────┘
                                           │
                                           ▼
                                  ┌───────────────────┐
                                  │    ClickHouse     │  ← columnar OLAP warehouse
                                  │  (analytics DW)   │
                                  └────────┬──────────┘
                                           │
                                  ┌────────▼──────────┐
                                  │   Metabase /      │  ← product dashboards
                                  │    Superset       │
                                  └───────────────────┘

for cold history:
                                  ┌───────────────────┐
                                  │ S3 Parquet lake   │  ← cheap retention
                                  │ (Athena / DuckDB) │
                                  └───────────────────┘
```

Each layer has a different job:

- **CDC pipeline (Debezium + Kafka).** Every row change in Postgres (`runs`, `page_results`, `approvals`) emits an event through a logical replication slot. The OLTP database is unaware that it is being shadowed; the analytics path never touches the live tables with heavy `SELECT`s.
- **Analytical warehouse (ClickHouse, BigQuery, or Snowflake).** The same data, modelled as wide denormalised fact tables (`fact_page_result`, `fact_run`, `dim_project`) with columnar storage. A query that scans 50M `page_results` rows finishes in seconds.
- **Dashboards (Metabase or Superset).** Self-service exploration for the product team and operators. No more ad-hoc SQL on production.
- **Cold storage (S3 in Parquet format).** Partitions older than one year move off the warehouse into a lake queried on demand via Athena or DuckDB. Cheap, slow, infinite retention.

### 7.3 What we measure

**Product analytics (warehouse):**

- *Regression rate per project per week* — top KPI. Is the team shipping more regressions over time?
- *Time-to-review* — distribution of seconds between `page_results.created_at` and the matching `approvals.created_at`. Detects review bottlenecks.
- *Worst-offending pages* — which `(project_id, path)` combinations regress most often. Surfaces unstable components and design hotspots.
- *Deploy correlation* — group regressions by `commit_sha`. Retroactively identifies risky deploys.
- *Viewport heatmap* — are mobile breakages disproportionately common compared to desktop?
- *Diff distribution histogram* — informs the regression threshold per project. One-size-fits-all is wrong: a marketing site tolerates more drift than a checkout page.
- *Reviewer activity* — which reviewers handle the load, for capacity planning.

**Operational metrics (Prometheus):**

- BullMQ queue depth, processing rate, stalled job count.
- Worker run duration p50/p95/p99 per project and run mode.
- API request latency and error rate.
- S3 upload latency and failure rate.

### 7.4 Where each metric lives

| Source | Sink | Why |
| --- | --- | --- |
| Postgres `runs` / `page_results` / `approvals` rows | ClickHouse (via CDC) | Product KPIs need historical aggregation across millions of rows |
| BullMQ queue counters | Prometheus | Live ops metrics; need 15-second resolution and alerting |
| Aggregated weekly snapshots | Postgres materialized views (interim) | Until ClickHouse lands, daily rollups can live in the OLTP DB |
| Cold history (>1y) | S3 Parquet lake | Cheap retention without inflating the warehouse |

## Success Metrics

- 100% of run and approval metadata stored in Postgres with no binary blobs in the DB.
- Mean time to detect (insert + diff) < 30s per page under normal worker concurrency.
- Zero data loss across migrations when following documented migration process.
- Restore process that recovers metadata and flags missing artifacts within 15 minutes.

## Target Audience

- QA engineers and developers integrating visual regression into CI.
- Site owners who need audit trails for visual changes.
- Operators responsible for backup and restore.

## Scope

In-scope (MVP):

- PostgreSQL schema and migrations (tables: `projects`, `runs`, `page_results`, `baselines`, `approvals`, `notifications`, `_migrations`).
- Redis + BullMQ queue for run dispatch, cancellation hand-off, and short-lived caches.
- API endpoints to create projects and runs, list runs and page results, and approve/reject changes.
- Worker that writes artifacts to S3 and inserts `page_results`.
- Approval transaction that upserts `baselines` and writes `approvals` atomically.
- S3 bucket layout for baselines (`baselines/{project-slug}/…`) and run history (`runs/{run-id}/…`).
- Migration scripts and `_migrations` ledger.

Out-of-scope (initial):

- Storing binary image data in Postgres.
- Multi-tenant access control beyond project scoping.
- Using Redis as a system of record or audit store.

## User Stories

- As a QA engineer, I can create a `project` and trigger a `run` so the system captures page screenshots and computes diffs.
- As a reviewer, I can view `page_results` and approve a result; approval updates the `baselines` catalog and creates an `approvals` audit entry.
- As an operator, I can run migrations reliably and see which migrations have been applied via `_migrations`.

## Functional Requirements

1. Schema: Implement tables matching the Postgres reference document and keep a migration per schema change.
2. Run lifecycle: `runs.status` must support `queued`, `running`, `completed`, `error`, `cancelled`.
3. Page results: Insert `page_results` per page/viewport per run; include `diff_pct`, `diff_pixels`, paths, status.
4. Approval flow: Approval must be transactional: update `page_results`, upsert `baselines`, insert `approvals`.
5. Notifications: Persist attempts in `notifications` using `jsonb` payloads.

## Non-Functional Requirements

- Backups: Provide `pg_dump` instructions for relational metadata and rely on S3 versioning + cross-region replication for image artifacts.
- OpEx: Migrations run inside transactions; failures must abort start-up and leave DB consistent.
- Queue resilience: Redis can be restarted without data loss for in-flight runs — `queued` rows in Postgres can be re-enqueued; completed runs are unaffected.
- Security: Use parameterized queries, validate SSRF inputs before storing URLs, and sign S3 URLs when exposing screenshots through the UI.
- Observability: Index common access patterns and expose metrics for run counts, page result statuses, and BullMQ queue depth.

## Data Model Summary

- `projects`: scope and configuration.
- `runs`: execution state and provenance.
- `page_results`: per-page observations with file path references.
- `baselines`: canonical approved baseline metadata; unique on `(project_id, path, viewport)`.
- `approvals`: audit trail of reviewer actions.
- `notifications`: delivery attempts with `jsonb` payloads.

Refer to the technical SQL layout in `docs/postgres-architecture.md` for exact column names and index guidance.

## Operational Playbook (brief)

1. Apply migrations: `npm run migrate` (migration ledger is `_migrations`).
2. Backup DB: `pg_dump $DATABASE_URL -Fc -f avqa_metadata.dump`.
3. Image artifacts: rely on S3 versioning + lifecycle rules. The `baselines/` prefix is retained indefinitely; the `runs/{run-id}/` prefix expires after the configured retention window (default 90 days).
4. Redis: no scheduled backup. On restart, re-enqueue any rows in `runs` whose status is `queued` or `running`.
5. Restore: restore Postgres first, then verify S3 keys; run the verification job that lists `baselines` rows and checks that the referenced S3 objects exist.

## Roadmap & Milestones

Phase 1 (MVP):

- Implement schema and migrations.
- Stand up Redis + BullMQ for the run queue.
- API endpoints for runs, results listing, and approvals.
- Worker writes artifacts to S3 and inserts `page_results`.

Phase 2 (Ops hardening):

- Add indexes and CHECK constraints for state columns.
- Document backup/restore (Postgres) and S3 lifecycle policies.
- Add partial unique index to enforce one active run per project.
- Add a verification job that reconciles `baselines` / `page_results` rows against S3 keys and flags drift.

Phase 3 (Product polish):

- Add `users` table and replace freeform reviewer strings.
- Add artifact checksums (SHA-256) stored next to the S3 path.
- Promote S3 to first-class with signed URL serving from the UI.

## Risks & Mitigations

- Risk: Database rows point to missing S3 objects. Mitigation: Add a verification job that scans `baselines` and `page_results` and reports missing keys; enable S3 versioning so accidental deletions are recoverable.
- Risk: Concurrent requests insert multiple active runs. Mitigation: Add a partial unique index or advisory locks.
- Risk: Redis outage leaves jobs un-dispatched. Mitigation: Redis is treated as transient — on restart, re-enqueue `runs` rows whose status is still `queued` or `running` (the Postgres status is the source of truth, not the Redis queue).
- Risk: Long migration downtime. Mitigation: Keep migrations small, test in staging with restoration rehearsals.

## Acceptance Criteria

- A Postgres instance contains the defined schema and `_migrations` shows applied migrations.
- Redis is reachable from API and worker; BullMQ jobs can be enqueued, processed, and cancelled.
- The API can create a run that results in `page_results` rows and PNGs uploaded to the S3 bucket under `runs/{run-id}/…`.
- Approving a `page_result` copies the screenshot into `baselines/{project-slug}/…` in S3, then updates `page_results.status`, upserts `baselines`, and inserts an `approvals` row within a single Postgres transaction.

## Next Steps

1. Review this PRD and flag any missing use cases.
2. Start Phase 1: wire up migrations and endpoints; implement the worker insertion flow.
3. Add a small verification script to validate baseline file presence after a restore.
