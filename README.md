<div align="center">

<img src="docs/images/logo.svg" alt="Renderdrift logo" width="88" />

# Renderdrift

**See every pixel your deploy moved.**

Self-hosted visual regression testing for any website.<br />
Renderdrift screenshots every page after each deploy, diffs it against the version your team approved, and shows you exactly what changed.

[![License: MIT](https://img.shields.io/badge/license-MIT-2563eb.svg)](LICENSE)
[![Node 20+](https://img.shields.io/badge/node-%E2%89%A520-339933.svg?logo=node.js&logoColor=white)](package.json)
[![Playwright](https://img.shields.io/badge/captures-Playwright-2EAD33.svg?logo=playwright&logoColor=white)](https://playwright.dev)
[![Docker](https://img.shields.io/badge/run%20it-docker%20compose%20up-2496ED.svg?logo=docker&logoColor=white)](#quick-start)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-f97316.svg)](CONTRIBUTING.md)

[Quick start](#quick-start) · [How it works](#how-it-works) · [Features](#features) · [Try the demo](#try-it-in-5-minutes) · [Full guide](docs/GUIDE.md)

<br />

<img src="docs/images/hero-slider.gif" alt="Dragging the compare slider between the approved baseline and the new deploy of a pricing page" width="880" />

<sub>A real run: release v2 of the bundled demo site moved a badge, shifted the brand colour and changed a price. Renderdrift flagged all of it.</sub>

</div>

---

## Why

Unit tests tell you the code still works. They don't tell you the checkout button is now white on white, the hero image is a broken icon, or a CSS refactor pushed the footer over the pricing table.

Those bugs get caught by a customer, a screenshot in Slack, or nobody. Checking every page by hand after every deploy isn't realistic once a site has more than a handful of pages.

Renderdrift does that check for you:

1. **It reads your sitemap** and finds every page.
2. **It screenshots each page** on desktop, tablet and mobile with a real Chromium browser.
3. **It compares each screenshot** pixel by pixel with the last approved one.
4. **It flags only what changed**, so your team reviews 6 pages instead of 600.
5. **You approve or reject** in one click, and the approved version becomes the new baseline.

No SDK, no test code, nothing to add to your app. If it has a URL, Renderdrift can watch it.

## See it in action

<table>
  <tr>
    <td width="50%">
      <img src="docs/images/diff-overlay.png" alt="Diff overlay with changed pixels highlighted in red on the pricing page" />
      <p align="center"><b>Diff overlay</b><br /><sub>Changed pixels in red, with an opacity control</sub></p>
    </td>
    <td width="50%">
      <img src="docs/images/side-by-side.png" alt="Baseline, current and diff images side by side" />
      <p align="center"><b>Side by side</b><br /><sub>Baseline, current and diff in three columns</sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="docs/images/runs.png" alt="Run history with mode, trigger, duration and results" />
      <p align="center"><b>Run history</b><br /><sub>Manual, scheduled or triggered by your deploy webhook</sub></p>
    </td>
    <td width="50%">
      <img src="docs/images/analytics.png" alt="Analytics dashboard with pass rate, outcomes and run modes" />
      <p align="center"><b>Analytics</b><br /><sub>Pass rate, outcomes and baseline freshness per project</sub></p>
    </td>
  </tr>
</table>

## Features

| | |
|---|---|
| 🗺️ **Sitemap discovery** | Point it at a site and it finds every page. No list to maintain. |
| 📱 **Three viewports** | Desktop, tablet and mobile on every page, in a real Chromium. |
| 🔍 **Pixel-level diffs** | [pixelmatch](https://github.com/mapbox/pixelmatch) with anti-aliasing detection and a tunable colour tolerance. |
| 🎚️ **Three ways to review** | Slider, diff overlay or side by side. Keyboard shortcuts: `j` `k` to move, `a` to approve, `r` to reject. |
| ⚡ **Three run modes** | **Quick** for your critical paths, **Full** for the whole sitemap, **Specific** for one section like `/blog`. |
| 🚀 **Deploy webhooks** | One URL per project. Call it from your CI or PaaS and every deploy gets checked. |
| ⏰ **Schedules** | Cron per project, for example quick checks every hour and a full run every night. |
| 🔔 **Alerts** | Slack and Telegram, with the worst diff attached. |
| 🐞 **One-click bug reports** | Turn a failing page into a [Linear](https://linear.app) issue with all three screenshots. |
| 🏢 **Many sites, one instance** | Each site is a project with its own baselines, history and settings. |
| 👥 **Teams and audit trail** | Users, admin roles, and a log of who approved what and when. |
| 🛡️ **Safe by default** | Session auth on the whole API, SSRF protection on every URL, trackers blocked during capture. |

## Quick start

You need Docker. That's it.

```bash
git clone https://github.com/maydamv/renderdrift.git
cd renderdrift
docker compose up -d
```

Open <http://localhost:3050>, log in with `admin` / `Admin1234*`, and create your first project with your site's URL.

> [!IMPORTANT]
> Change the admin password before you put Renderdrift on a public URL: set `ADMIN_PASSWORD` in a `.env` file next to `docker-compose.yml`. See [`.env.example`](.env.example) for every option.

Prefer hot reload while you hack on it? `cp .env.example .env && npm run dev:local` starts Postgres and Redis in Docker and the API, worker and UI on your machine. The [full guide](docs/GUIDE.md#running-locally--the-fast-path) has the details.

## Try it in 5 minutes

The repo ships with **Fernwood**, a small fictional website with two releases. Release v2 hides a set of visual bugs: a brand colour shift on buttons, nav spacing, headline letter-spacing, a missing icon, a moved badge and a changed price.

```bash
# in .env: let Renderdrift reach localhost and catch subtle colour changes
ALLOW_PRIVATE_TARGETS=true
PIXEL_THRESHOLD=0.05

npm run demo:site            # serves the demo on http://localhost:4600
```

1. Create a project with base URL `http://localhost:4600`.
2. Click **Full Run**. The first captures become your baselines.
3. Ship the "bad" release with `npm run demo:release v2`.
4. Click **Full Run** again. Renderdrift flags the home and pricing pages on every viewport and leaves `/about` alone, because nothing changed there.

## How it works

```mermaid
flowchart LR
    A[Deploy finished] -->|webhook| B(Fastify API)
    C[Cron schedule] --> B
    D[You, in the UI] --> B
    B -->|enqueue run| E[(Redis + BullMQ)]
    E --> F[Worker]
    F -->|read sitemap| G[Your website]
    F -->|Playwright screenshots<br/>desktop · tablet · mobile| G
    F -->|pixelmatch vs baseline| H{Changed?}
    H -->|no| I[Auto OK]
    H -->|yes| J[Pending review]
    J --> K[Slack · Telegram]
    J --> L[Review UI: approve or reject]
    L -->|approved| M[New baseline]
    F <--> N[(PostgreSQL<br/>runs, results, audit)]
```

| Piece | Built with | Job |
|---|---|---|
| API | Fastify 5, TypeScript | Auth, projects, runs, reviews, webhooks, analytics |
| Worker | BullMQ, Playwright | Finds pages, takes screenshots, computes diffs |
| Database | PostgreSQL 16 | Users, projects, runs, results, baselines, audit log |
| Queue | Redis 7 | Jobs, retries, cancellation, short-lived caches |
| UI | React 19, Vite | Landing, dashboard, review screens |
| Storage | Local disk (Docker volumes) | Baseline and capture PNGs |

A page is flagged when more than `REGRESSION_THRESHOLD_PCT` of its pixels change (default `0.01` %). `PIXEL_THRESHOLD` controls how different a single pixel's colour has to be to count.

## Hook it into your deploys

Every project gets its own webhook:

```bash
curl -X POST "https://your-renderdrift.example.com/webhooks/dokploy/<project-slug>" \
  -H "X-Webhook-Secret: $DOKPLOY_WEBHOOK_SECRET"
```

Call it as the last step of your pipeline (GitHub Actions, GitLab CI, Dokploy, Coolify, a shell script…) and a full run starts as soon as the new version is live. The [full guide](docs/GUIDE.md) covers the REST API, notifications, Linear and every environment variable.

## Roadmap

- [ ] Object storage (S3, R2, MinIO) for baselines, so the worker can scale out
- [ ] Ignore regions, for dates, carousels and other content that changes on purpose
- [ ] Per-project viewports and custom devices
- [ ] GitHub check runs with the diff summary on the pull request
- [ ] Per-user project access

Have an idea or need one of these? [Open an issue](https://github.com/maydamv/renderdrift/issues) and tell us your use case.

## Contributing

Bug reports, ideas and pull requests are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md). It takes one command to get a dev environment running.

## Credits

Built by [Mayda Morales Viera](https://github.com/maydamv), with contributions from [@DanielUH2019](https://github.com/DanielUH2019) and [@sito8943](https://github.com/sito8943).

Standing on the shoulders of [Playwright](https://playwright.dev), [pixelmatch](https://github.com/mapbox/pixelmatch), [Fastify](https://fastify.dev), [BullMQ](https://bullmq.io), [PostgreSQL](https://www.postgresql.org) and [Redis](https://redis.io).

## License

[MIT](LICENSE). Use it, fork it, ship it.

<div align="center">
<br />
<b>If Renderdrift saves you from one broken deploy, consider giving it a ⭐.</b><br />
<sub>It helps other teams find it.</sub>
</div>
