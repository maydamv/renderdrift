# Automated Visual QA — Current State vs Scale Vision

## Architectural philosophy

> "We pick the right tool for the problem we have *today*, not the one we might have tomorrow. Every component is designed to scale by being replaced, not by rewriting the whole system."

---

## 1. Job queue — `Redis + BullMQ` → `Kafka`

| | **Today** | **At scale** |
|---|---|---|
| **Technology** | Redis 7 + BullMQ | Apache Kafka |
| **Throughput** | Tens of jobs/day | Hundreds of thousands/sec |
| **Producers → Consumers** | 1 API → 1 worker | N services → M independent consumers |
| **Event persistence** | Job is deleted on completion | Permanent log, historical replay |
| **Resources** | ~50 MB RAM | ~2 GB RAM + ZooKeeper/KRaft |

**Why Redis+BullMQ now:** runs are slow (Playwright takes minutes to hours), and the bottleneck is the browser, not the queue. With tens of jobs per day, Kafka would be like hiring a freight truck to carry one grocery bag.

**Trigger to migrate:** multiple services that need to consume the same event independently (e.g. analytics dashboard + Slack notifier + audit log + ML model). That's where Kafka shines, because each consumer tracks its own offset.

---

## 2. Analytics — `internal dashboard` → `PostHog + Grafana + Sentry`

| | **Today** | **At scale** |
|---|---|---|
| **Operational metrics** | Direct Postgres queries + a `/metrics` page | Grafana + Prometheus |
| **UX behavior** | No tracking | PostHog (events, funnels, session replay) |
| **Errors** | stdout logs | Sentry (stacks, breadcrumbs, alerts) |
| **Cost** | $0, data already lives in Postgres | PostHog Cloud or self-hosted + infra |

**What we'd track today** (with the data we already have in Postgres):
- Runs per project per week
- Run duration (Quick vs Full) — detects runs drifting longer
- % of pages flagged as regressed per run — calibrates the threshold
- Approve / Reject ratio — measures false-positive rate
- Time from "regression detected" → "Linear issue closed"
- Pages that fail repeatedly (timeouts, capture errors)

**Why an internal dashboard now:** we have 2-5 reviewers. PostHog's strengths — cohorts, funnels, retention — need hundreds or thousands of users to be statistically meaningful. With three people you'll draw conclusions from noise.

**Trigger to migrate to PostHog:** when the tool opens up to many teams or external clients and we want to learn which flows they use, where they get stuck, which features they ignore. That's when session replay earns its price.

---

## 3. Hosting / Deployment — `Dokploy` → `Kubernetes` (or managed PaaS)

| | **Today (Dokploy)** | **At scale (Kubernetes)** |
|---|---|---|
| **Model** | Docker Compose on a single VPS | Managed cluster (EKS, GKE, AKS) |
| **Setup** | One click, 5 minutes | Days or weeks + dedicated DevOps |
| **Autoscaling** | Manual (bump replicas) | Horizontal Pod Autoscaler |
| **Multi-region** | No | Native |
| **Cost** | A $10-20/month VPS | Cluster + LB + storage = $200+/month minimum |

**Why Dokploy now:**
- **Zero vendor lock-in** — it's plain Docker Compose underneath, you can move anywhere
- **Self-hosted, free** — runs on any VPS (Hetzner, DigitalOcean, etc.)
- **Heroku/Vercel-style UX** — git push → deploy, no Kubernetes YAML
- **Webhooks built in** — the `/webhooks/dokploy/:slug` endpoint already triggers runs on each deploy
- **Right-sized for our team** — a single VPS handles our workloads with room to spare

**Trigger to migrate:** when we need real autoscaling (workers spinning up/down on demand), multi-region presence, or resilience to a node going down.

---

## 4. Image storage — `Docker volumes` → `S3 + CDN`

| | **Today** | **At scale** |
|---|---|---|
| **Storage** | Docker volumes on the VPS | S3 / R2 / GCS |
| **Serving** | Fastify reads from local disk | CDN (Cloudflare, CloudFront) |
| **Backup** | Manual VPS snapshot | Automatic bucket versioning |
| **Cost** | Included in the VPS | $0.02/GB stored + bandwidth |

**Why volumes now:** baselines and diffs are small files (KB), totaling a few GB. Fastify serves them quickly, the VPS has SSD.

**Trigger to migrate:** when we cross ~50 GB of baselines, or when reviewers in different regions need imagery served from a geographically nearby edge.

---

## 5. Browser execution — `Playwright in the worker` → `dedicated browser grid`

| | **Today** | **At scale** |
|---|---|---|
| **Setup** | Chromium inside the worker container | Dedicated cluster (Browserless, Playwright Grid) |
| **Isolation** | Browser and worker share resources | Browsers in a separate pool |
| **Concurrency** | `WORKER_CONCURRENCY=1`, `RUNNER_CONCURRENCY=4` | N workers, M browsers, balanced independently |
| **Memory reset** | Restart Chromium every 500 pages | Ephemeral browsers per job |

**Why embedded now:** fewer moving parts, no network hop between worker and browser, easier to debug. For a single worker on one VPS, this is the right call.

**Trigger to migrate:** when multiple parallel workers fight for browser RAM, or when we need to run captures against authenticated sites in fully isolated sessions.

---

## 6. Database — `Postgres single instance` → `Postgres managed + replicas`

| | **Today** | **At scale** |
|---|---|---|
| **Instance** | Postgres 16 in a container | Managed (RDS, Supabase, Neon, Railway) |
| **Replicas** | Primary only | Read replicas for heavy queries |
| **Backups** | Docker volume + script | Automatic point-in-time backups |
| **Partitioning** | One linear `page_results` table | Partitioned by month / project |

**Why single instance now:** thousands of rows, not millions. Queries are fast because the dataset is small.

**Trigger to migrate:** when `page_results` crosses ~10M rows (likely after months of daily full runs across many projects). At that point a read replica offloads the dashboard queries from the primary.

---

## 7. Errors and observability — `stdout logs` → `Sentry + Loki`

| | **Today** | **At scale** |
|---|---|---|
| **Errors** | `pino` → Docker logs | Sentry (stacktrace, context, alerts) |
| **Centralized logs** | `docker compose logs` | Loki / Datadog / ELK |
| **Tracing** | None | OpenTelemetry → Jaeger / Tempo |

**Why stdout now:** one VPS, one service, the logs fit in a terminal. A grep solves it.

**Trigger to migrate:** when a production error takes more than 10 minutes to diagnose, or when intermittent errors need historical context. Sentry would be the first step.

---

## 8. Authentication — `none` → `OIDC + RBAC`

| | **Today** | **At scale** |
|---|---|---|
| **Auth** | Public endpoint + secret on webhooks | OIDC (Keycloak, Clerk, Auth0) |
| **Permissions** | Everyone can do everything | RBAC: viewer / reviewer / admin per project |
| **Multi-tenancy** | A single implicit "tenant" | Per-org isolation |

**Why none now:** internal tool behind VPN / private network. Adding auth without need creates friction and bugs.

**Trigger to migrate:** opening up to external teams, audit / compliance requirements, or public exposure.

---

## One-slide summary

| Component | Today | At scale | Trigger |
|---|---|---|---|
| **Queue** | Redis + BullMQ | Kafka | Multiple consumers of the same events |
| **Analytics** | Postgres + dashboard | PostHog + Grafana + Sentry | More users or UX research needs |
| **Hosting** | Dokploy (VPS) | Kubernetes | Autoscaling, multi-region |
| **Images** | Docker volumes | S3 + CDN | >50 GB or distributed users |
| **Browser** | Playwright in worker | Browser grid | Multiple parallel workers |
| **DB** | Postgres single | Managed + replicas | >10M rows in `page_results` |
| **Errors** | stdout / pino | Sentry | Slow diagnosis in prod |
| **Auth** | None | OIDC + RBAC | External access or compliance |

---

## Closing message

> **Over-engineering is as expensive as under-engineering.** The current Automated Visual QA stack can handle 100x today's load without changes. The "at scale" tools are **evolutionary upgrades with concrete triggers**, not rewrites. That discipline is what separates a project that outlives the team that built it from one that doesn't.
