# Renderdrift — full guide

> Back to the [README](../README.md).

Self-hosted visual regression service for **any** website. Each site you want to QA becomes a **Project** with its own base URL, sitemap, baselines, run history, and (optionally) cron schedules. Detects visual changes between deploys, lets reviewers approve or reject diffs, and routes alerts to Telegram and/or Slack.

## Architecture

```
┌─────────────┐     webhook      ┌──────────────────────────────────────────┐
│  Deploy     │ ───────────────► │              Fastify API                 │
│  pipeline   │                  │                                          │
└─────────────┘                  │  POST /api/auth/login                    │
                                 │  POST /api/projects   POST /api/runs     │
┌─────────────┐     cron job     │  POST /webhooks/dokploy/:slug            │
│  node-cron  │ ───────────────► │  GET  /api/dashboard/summary             │
│ per-project │                  │  GET  /api/analytics                     │
└─────────────┘                  │  GET  /api/runs/:id   POST /.../approve  │
                                 │  GET  /health         GET  /images/*     │
                                 └────────┬─────────────────────┬───────────┘
                                          │ enqueue             │ read/write
                                          ▼                     │ metadata
                                ┌──────────────────┐            ▼
                                │  Redis + BullMQ  │   ┌────────────────────┐
                                │   (job queue)    │   │    PostgreSQL      │
                                └────────┬─────────┘   │  users | sessions  │
                                         │ dispatch    │  projects | runs   │
                                         ▼             │  page_results      │
                                ┌──────────────────┐   │  baselines (paths) │
                                │     Worker       │   │  approvals         │
                                │  Playwright +    │   │  notifications     │
                                │  pixelmatch      │   └────────────────────┘
                                └────────┬─────────┘
                                         │ PNGs on local disk
                                         ▼
                                ┌──────────────────────────────────────┐
                                │   ./baselines/{project-slug}/…       │
                                │   ./output/{run-id}/…                │
                                │   (mounted as Docker volumes)        │
                                └──────────────────────────────────────┘
```

### Components

| Component | Tech | Purpose |
|-----------|------|---------|
| **API** | Fastify 5 + TypeScript | HTTP endpoints for auth, projects, runs, reviews, webhooks, analytics |
| **Worker** | BullMQ + Playwright | Captures screenshots, diffs against baselines |
| **DB** | PostgreSQL 16 | Users, sessions, projects, runs, results, baseline metadata, audit log |
| **Queue** | Redis 7 + BullMQ | Job queue, retries, cancellation flags, short-lived caches |
| **Storage** | Local filesystem (Docker volumes `app-data`, `app-output`) | Approved baselines + run history (PNGs and diff overlays) |
| **UI** | React 19 + Vite | Login, dashboard, projects management, run review |
| **Notifier** | Telegram + Slack | Alerts on regressions |
| **Linear** | GraphQL client | One-click issue creation from a failing page |

## Running locally — the fast path

Everything in one go (Postgres + Redis in Docker, API/worker/UI on the host with hot reload):

```bash
cp .env.example .env
npm run dev:local
```

`npm run dev:local` calls [`scripts/dev.sh`](../scripts/dev.sh), which:

1. Verifies Node ≥ 20, Docker, and tmux are installed.
2. Creates `.env` from `.env.example` if missing, and rewrites `DATABASE_URL` / `REDIS_URL` to point at `localhost` (the file ships with the docker-internal hostnames).
3. Installs backend and UI dependencies if `node_modules` is absent.
4. Starts Postgres and Redis via `docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d postgres redis`.
5. Creates a tmux session named `visual-qa-dev` with one window per process (`api`, `worker`, `ui`) and attaches.

| URL | What it is |
|---|---|
| <http://localhost:3050> | API + production-built UI bundle |
| <http://localhost:5173> | Vite dev UI (hot reload) — talks to the API on 3050 |
| `curl http://localhost:3050/health` | health check |

Useful flags:

```bash
./scripts/dev.sh --attach     # re-attach to an already-running session (after Ctrl+B D)
./scripts/dev.sh --no-attach  # start everything but don't attach the terminal
./scripts/dev.sh --down       # kill the tmux session and stop Postgres + Redis
```

### First login

On first boot the API seeds an admin user. Defaults (override in `.env`):

| Field | Default |
|---|---|
| Username | `admin` |
| Password | `Admin1234*` |
| Email | `admin@example.com` |

Open <http://localhost:5173/login> (or `/login` on 3050 if you only ran the production bundle), enter `admin` / `Admin1234*`, and you land on the Dashboard. Existing rows are reconciled on every boot — if you change `ADMIN_EMAIL` / `ADMIN_NAME` in `.env`, restarting the API updates the seeded user.

### Manual startup (no tmux, e.g. native Windows)

The dev script needs bash + tmux. On native Windows shells, run the steps yourself:

```bash
npm install && npm --prefix ui install

docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d postgres redis

# Point host-side processes at the containers (the file ships with docker-internal
# hostnames, which only resolve inside the compose network)
echo 'DATABASE_URL=postgres://visual_regression:visual_regression@localhost:5432/visual_regression' >> .env
echo 'REDIS_URL=redis://localhost:6379' >> .env
```

Then in three terminals:

```bash
npm run dev               # API (Fastify, runs migrations + seeds admin on boot, port 3050)
npm run worker            # BullMQ worker (Playwright capture + diff)
npm --prefix ui run dev   # Vite UI dev server on :5173
```

Tear down:

```bash
docker compose -f docker-compose.yml -f docker-compose.dev.yml stop postgres redis
```

### Full Docker (no host Node)

```bash
docker compose up   # builds and runs API + worker + Postgres + Redis
```

Service comes up at <http://localhost:3050> with the prebuilt UI served from `/`. Migrations and admin seeding run on first boot.

### Try it with the bundled demo site

`demo/` contains a small fictional site (Fernwood) with two releases: **v1** is the approved look, **v2** ships five deliberate visual regressions (a brand-colour shift on buttons, nav spacing, headline letter-spacing, a missing icon, a moved badge and a changed price). The `/about` page is untouched in v2, so it should always come back *Auto OK*.

```bash
# .env — the demo runs on localhost, which the SSRF guard blocks by default
ALLOW_PRIVATE_TARGETS=true
PIXEL_THRESHOLD=0.05        # catches the subtle button colour change

npm run demo:site           # serves http://localhost:4600 (+ /sitemap.xml)
```

1. In the UI, create a project with base URL `http://localhost:4600` and sitemap `http://localhost:4600/sitemap.xml`.
2. **Full Run** → 9 results marked *New* (3 pages × 3 viewports). Approve them.
3. **Full Run** again → 9 × *Auto OK* at 0.000 % — captures are deterministic.
4. `npm run demo:release v2`, then **Full Run** → 6 × *Pending* (home + pricing), 3 × *Auto OK* (about).
5. Open the run and compare with **Slider** / **Diff overlay**. `npm run demo:release v1` rolls back.

### Prerequisites

- Node.js ≥ 20 (see `engines.node` in [`package.json`](../package.json))
- Docker (for Postgres + Redis)
- [tmux](https://github.com/tmux/tmux) for `npm run dev:local` — `brew install tmux` on macOS, `apt install tmux` on Debian/Ubuntu
- Playwright browsers — installed automatically the first time the worker runs, or eagerly with `npx playwright install chromium`

## Tests, migrations, typecheck

```bash
npm test            # unit tests under src/__tests__ (password, baseline-store, ssrf-guard, integration)
npm run migrate     # run DB migrations manually
npm run typecheck   # tsc --noEmit
npm --prefix ui run build   # production UI bundle (output: ./dist-ui)
```

## Auth

| Endpoint | Notes |
|---|---|
| `POST /api/auth/register` | `{ username, email, name, password, company?, plan? }` |
| `POST /api/auth/login` | `{ identifier, password }` — `identifier` can be username or email |
| `POST /api/auth/logout` | Invalidates the current Bearer token |
| `GET /api/auth/me` | Requires `Authorization: Bearer <token>` — used by the UI to rehydrate on reload |

Passwords are stored as `scrypt:salt:hash`. Sessions are 32-byte random hex tokens with a 30-day expiry; `last_seen_at` is touched at most every 5 minutes. There is no native dependency for hashing — it uses Node's built-in `crypto`.

The Fastify auth plugin exposes `fastify.authenticate`, `fastify.tryAuthenticate`, and `fastify.requireAdmin` decorators. A global guard ([`src/plugins/api-auth-guard.ts`](../src/plugins/api-auth-guard.ts)) requires a session on every `/api/*` route except `login`, `register` and `logout`, matching on the route pattern so new routes are protected automatically. Scripts and cron jobs call `POST /api/auth/login` once and reuse the token (30-day expiry). The UI sends the user back to `/login` when a request comes back `401`.

Still public: `/health`, `/webhooks/*` (checked against `DOKPLOY_WEBHOOK_SECRET`) and `/images/*` (loaded by `<img>` and linked from Slack/Linear, which can't send a Bearer header). `/metrics` needs a session token, or `METRICS_TOKEN` as a static Bearer for scrapers. Set `ALLOW_REGISTRATION=false` to turn off self-service sign-up: every user can see every project.

## Dashboard, projects, analytics

After login the UI lands on `/app` (Dashboard) with cards for Runs, Projects, Analytics, Baselines, Audit. Each card pulls live counts for the active project from `GET /api/dashboard/summary?project_id=…` (one request) and then deep-links into the relevant page.

| Page | Backed by |
|---|---|
| Dashboard | `GET /api/dashboard/summary` |
| Runs | `GET /api/runs`, `POST /api/runs`, `POST /api/runs/:id/cancel` |
| Projects (CRUD) | `GET/POST/PATCH/DELETE /api/projects` |
| Analytics | `GET /api/analytics?project_id=…&days=14` — server-side aggregation: KPIs, status/mode/trigger breakdowns, page outcomes, 14-day run histogram, baseline staleness |
| Baselines | `GET /api/baselines`, `DELETE /api/baselines/:id`, `DELETE /api/baselines` |
| Audit | `GET /api/audit?project_id=…&action=&path=` |

## Reviewing diffs

Each page result in a run shows the baseline it was compared against, the current capture and a pixelmatch diff (changed pixels in red/blue, anti-aliasing in yellow). The Run Detail toolbar switches every card between three views:

| View | What it's for |
|---|---|
| **Slider** (default) | Baseline and current stacked pixel-for-pixel; drag the handle (or use ← →) to sweep between them |
| **Diff overlay** | The diff layered over the current capture with an opacity control |
| **Side by side** | Baseline / current / diff in three columns |

Keyboard: `j`/`k` move between cards, `a` approves, `r` rejects (only on *Pending*/*New* cards).

Sensitivity is tuned with two env vars:

| Variable | Default | Meaning |
|---|---|---|
| `PIXEL_THRESHOLD` | `0.1` | Per-pixel colour tolerance (0 = strict, 1 = permissive). `0.1` ignores subtle colour shifts such as `#1f6f5c → #2b8a73`; `0.05` catches them. |
| `REGRESSION_THRESHOLD_PCT` | `0.01` | Share of changed pixels above which a page is flagged *Pending* instead of *Auto OK*. |

## Run modes

Runs are dispatched in one of three modes. The mode is stored on the `runs` row and surfaced in the UI and notifications.

| Mode | Scope | Typical duration | Cron knob |
|---|---|---|---|
| **Quick** | The project's `quick_paths` curated list (manage in project settings) | Minutes | `cron_quick` per project, falling back to `CRON_QUICK` env |
| **Full** | Entire sitemap (auto-discovered or explicit `sitemap_url`) | Hours — depends on page count and concurrency | `cron_full` per project, falling back to `CRON_FULL` env |
| **Specific** | Subset of the sitemap filtered by a URL path segment (e.g. `products`) | Minutes — proportional to matches | Manual only |

Quick Run is **disabled** for a project until at least one path is added to `quick_paths` — there's no useful default curated list for an arbitrary site.

Specific Run categories are derived from the live sitemap: distinct path segments that (a) appear in ≥2 URLs, (b) branch into ≥2 distinct children, and (c) are not purely numeric. The list is cached for 10 minutes per project.

### Performance notes

- **Batched persistence** — the runner processes pages in batches of `RUNNER_BATCH_SIZE` (default 25) and inserts each completed page into `page_results` incrementally so the UI shows progress mid-run.
- **Browser recycling** — Chromium is restarted every `BROWSER_RESET_EVERY` pages (default 500) to cap memory drift on long full runs.
- **Tracker blocking** — analytics and tag-manager domains (GTM, GA, FB pixel, LinkedIn Insight, Intercom, Clarity, Hotjar, etc.) are blocked via `page.route()` before navigation. These never settle `networkidle` and can stretch quick runs by many hours.
- **Instant cancellation** — the runner watches `checkCancelled` every 3s and tears down the browser the moment it trips, aborting in-flight `page.screenshot()` calls.

## Database

Migrations run automatically on service start. Run manually with `npm run migrate`.

### Tables

- **users** — login credentials (scrypt hash) and role (`admin` / `user`)
- **user_sessions** — Bearer tokens with 30-day expiry
- **projects** — one row per site under QA (`slug`, `base_url`, `sitemap_url`, `quick_paths`, `static_paths`, cron expressions)
- **runs** — each screenshot capture session (FK → `projects`)
- **page_results** — per-page, per-viewport result for a run
- **baselines** — current approved baseline per `(project_id, path, viewport)` — `current_image_path` points at a file on disk
- **approvals** — audit log of approve/reject actions
- **notifications** — record of sent alerts (Telegram and/or Slack)

### Artifact storage layout

Image artifacts live on disk and are served via `/images/*` by Fastify. In Docker they sit on the `app-data` and `app-output` volumes; locally without Docker they're under `./baselines/` and `./output/`.

```
baselines/{project-slug}/{viewport}/{slug}.png                 # approved baselines
output/{run-id}/screenshots/{viewport}/{slug}.png              # current run captures
output/{run-id}/screenshots/{viewport}/{slug}.diff.png         # diff overlays
output/{run-id}/screenshots/{viewport}/{slug}.baseline.png     # baseline the run was compared against
```

The `.baseline.png` snapshot is what a *Pending* result points at, so approving a newer run (which overwrites the file under `baselines/`) never changes what an older run or its Linear issue shows. Approving keeps the run's capture and diff as evidence; they're removed with the run.

### Baseline path slug convention

Leading slash stripped, remaining slashes replaced with `__`. Special case: `/` becomes `home`. Example: `/products/category/item` → `products__category__item`.

## SSRF protection

When a user supplies a base or sitemap URL, the server resolves DNS and rejects any host that lands on a private/loopback/link-local range (127.x, 10.x, 172.16–31.x, 192.168.x, 169.254.x, IPv6 ULA, etc.). This protects against pointing the tool at internal services. See [`src/lib/ssrf-guard.ts`](../src/lib/ssrf-guard.ts).

Self-hosted setups that need to QA a site on the same network (a localhost dev server, staging behind a VPN, the bundled demo) can set `ALLOW_PRIVATE_TARGETS=true`. Only do this on an instance that untrusted users can't reach — it turns the guard off.

## Notifications

Each run fires lifecycle events through the configured notifier:

| Event | When it fires |
|---|---|
| `started` | After page discovery, before screenshots begin |
| `completed` | Run finished with zero pending pages |
| `regression` | Run finished with ≥1 pending page — includes worst diff as a photo |
| `cancelled` | Run was cancelled via the UI or API |
| `failed` | Worker threw an error |

Select the adapter with `NOTIFIER=telegram`, `NOTIFIER=slack`, or `NOTIFIER=telegram,slack` for parallel fan-out. Every send is recorded in `notifications` with `channel` and `status`.

## Linear integration

The **Create Issue** button on a failing row in Run Detail files a Linear issue pre-populated with page path, viewport, diff %, run link, and the three screenshots inline. Configure via `LINEAR_API_KEY` and friends in `.env.example`. If `LINEAR_API_KEY` is unset, the endpoint returns 501 and the UI surfaces a friendly error.

## Webhook integration

Each project has its own webhook URL: `POST /webhooks/dokploy/<project-slug>`. Authenticate via `X-Webhook-Secret` header or `?secret=…` query param against `DOKPLOY_WEBHOOK_SECRET`. The webhook enqueues a Full-mode run for that project on every deploy.

## Known limitations

- **Full-run duration**: a full sitemap run is hours — tune via `RUNNER_CONCURRENCY` (default 4 parallel tabs) and `RUNNER_BATCH_SIZE` (default 25).
- **One run per project at a time**: the active-run lock is per-project; different projects can run in parallel as long as `WORKER_CONCURRENCY` allows.
- **API requires a session**: every `/api/*` route except `/api/auth/login`, `/api/auth/register` and `/api/auth/logout` needs a `Bearer` session token from login. Deploy webhooks use `DOKPLOY_WEBHOOK_SECRET`. Screenshots under `/images/*` stay public because `<img>` tags can't send auth headers.
- **No service tokens yet**: scripts and CI jobs log in with `POST /api/auth/login` and reuse the session token (valid for 30 days). The only static token is `METRICS_TOKEN`, and it works for `/metrics` only.
- **No per-user data scoping**: every logged-in user sees and edits every project. Set `ALLOW_REGISTRATION=false` on instances with a public URL.
- **Baselines on a single host**: PNGs live on the API/worker filesystem (Docker volumes). Loss of those volumes means baseline loss — back them up if you depend on them. Migrating to object storage is on the roadmap.
- **No rollback**: this tool detects visual changes; it doesn't roll back deploys.
