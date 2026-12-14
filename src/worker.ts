/**
 * worker.js
 * BullMQ worker that processes visual regression runs.
 * Consumes jobs from the 'runs' queue, captures screenshots,
 * diffs against baselines, and writes results to Postgres.
 */

import 'dotenv/config';
import { Worker, Queue } from 'bullmq';
import cron from 'node-cron';
import pg from 'pg';
import { runAgainstBaselines } from './runner.js';
import { discoverPages, filterPathsBySegment } from './crawler.js';
import { VIEWPORTS } from './config.js';
import { createNotifier } from './notifiers/index.js';
import path from 'path';
import { fileURLToPath } from 'url';

const { Pool } = pg;
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');

const db = new Pool({ connectionString: process.env.DATABASE_URL });
const BASELINE_DIR = path.join(ROOT, 'baselines');
const OUTPUT_DIR = path.join(ROOT, 'output');
const CONCURRENCY = parseInt(process.env.WORKER_CONCURRENCY || '1', 10);
const PUBLIC_URL = (process.env.PUBLIC_URL || 'http://localhost:3050').replace(/\/$/, '');

let notifier = null;
try {
  notifier = createNotifier();
  if (notifier.kind === 'none') {
    console.log('[worker] Notifier disabled — NOTIFIER env var not set');
    notifier = null;
  } else {
    console.log(`[worker] Notifier enabled: ${notifier.kind}`);
  }
} catch (err) {
  console.warn(`[worker] Notifier disabled: ${err.message}`);
  notifier = null;
}

function parseRedisUrl(url) {
  const u = new URL(url);
  return {
    host: u.hostname,
    port: parseInt(u.port || '6379', 10),
    password: u.password || undefined,
  };
}

const connection = parseRedisUrl(process.env.REDIS_URL || 'redis://localhost:6379');
const runsQueue = new Queue('runs', { connection });

async function loadProject(projectId) {
  const { rows } = await db.query(
    `SELECT id, slug, name, base_url, sitemap_url, quick_paths, static_paths
     FROM projects WHERE id = $1`,
    [projectId],
  );
  if (rows.length === 0) throw new Error(`Project ${projectId} not found`);
  return rows[0];
}

async function reconcileOrphanedRuns() {
  const { rows } = await db.query(
    `SELECT id FROM runs WHERE status IN ('queued', 'running')`,
  );
  if (rows.length === 0) return;

  const activeJobs = await runsQueue.getJobs(
    ['waiting', 'active', 'delayed', 'paused', 'prioritized'],
    0,
    1000,
  );
  const queuedRunIds = new Set(
    activeJobs
      .map((job) => Number(job.data?.runId))
      .filter((id) => Number.isFinite(id)),
  );
  const orphanIds = rows
    .map((row) => Number(row.id))
    .filter((id) => !queuedRunIds.has(id));

  if (orphanIds.length === 0) return;

  const message = 'Run was interrupted because the worker restarted and no matching queue job was found.';
  await db.query(
    `UPDATE runs
       SET status = 'error',
           finished_at = NOW(),
           error_message = COALESCE(NULLIF(error_message, ''), $2)
     WHERE id = ANY($1::int[]) AND status IN ('queued', 'running')`,
    [orphanIds, message],
  );
  console.warn(`[worker] Reconciled orphaned active runs: ${orphanIds.join(', ')}`);
}

async function processRun(job) {
  const { runId } = job.data;
  const triggerType = job.data.trigger || 'manual';
  const runMode = job.data.mode || 'full';
  const pathSegment = job.data.path_segment || null;
  const startTime = Date.now();

  // Always re-load project from the run row — the job.data.projectId is
  // a hint, but the run row is the source of truth (an admin could have
  // edited it between enqueue and dispatch).
  const { rows: runRows } = await db.query(
    `SELECT project_id FROM runs WHERE id = $1`, [runId],
  );
  if (runRows.length === 0) throw new Error(`Run ${runId} not found`);
  const project = await loadProject(runRows[0].project_id);

  console.log(
    `[worker] Starting run ${runId} on project "${project.slug}" `
    + `(mode: ${runMode}${pathSegment ? `, segment: ${pathSegment}` : ''})`,
  );

  await db.query(
    `UPDATE runs SET status = 'running', started_at = COALESCE(started_at, NOW()) WHERE id = $1`,
    [runId],
  );

  await db.query(`DELETE FROM page_results WHERE run_id = $1`, [runId]);

  try {
    let pagePaths;

    if (runMode === 'quick') {
      if (!project.quick_paths || project.quick_paths.length === 0) {
        throw new Error('Quick mode requires the project to have at least one curated quick path');
      }
      pagePaths = [...new Set(project.quick_paths)].sort();
      console.log(`[worker] Quick mode: ${pagePaths.length} curated pages`);
    } else if (runMode === 'specific') {
      if (!pathSegment) throw new Error('Specific run is missing path_segment');
      const { allPaths } = await discoverPages({
        baseUrl: project.base_url,
        sitemapUrl: project.sitemap_url,
        staticPaths: project.static_paths,
      });
      pagePaths = filterPathsBySegment(allPaths, pathSegment);
      console.log(`[worker] Specific mode (segment=${pathSegment}): ${pagePaths.length} matching pages`);
    } else {
      const { allPaths } = await discoverPages({
        baseUrl: project.base_url,
        sitemapUrl: project.sitemap_url,
        staticPaths: project.static_paths,
      });
      pagePaths = allPaths;
    }

    const maxPages = parseInt(process.env.MAX_PAGES || '0', 10);
    if (maxPages > 0) {
      pagePaths = pagePaths.slice(0, maxPages);
      console.log(`[worker] MAX_PAGES=${maxPages}, limiting to ${pagePaths.length} pages`);
    }

    console.log(`[worker] Run ${runId}: processing ${pagePaths.length} pages (${runMode})`);

    await sendNotification(runId, {
      type: 'started',
      runId,
      runUrl: buildRunUrl(runId),
      triggerType,
      runMode,
      pathSegment,
      totalPages: pagePaths.length,
      samplePaths: runMode === 'specific' ? pagePaths.slice(0, 10) : undefined,
      projectSlug: project.slug,
    });

    async function checkCancelled() {
      const { rows } = await db.query(
        `SELECT status FROM runs WHERE id = $1`, [runId],
      );
      return rows[0]?.status === 'cancelled';
    }

    async function persistPageResults(pageResults) {
      for (const pr of pageResults) {
        await db.query(
          `INSERT INTO page_results
           (run_id, path, viewport, diff_pct, diff_pixels, status,
            screenshot_path, baseline_path, diff_image_path, error_message)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
          [
            runId,
            pr.path,
            pr.viewport,
            pr.diffPct,
            pr.diffPixels,
            pr.status,
            pr.paths.current,
            pr.paths.baseline,
            pr.paths.diff,
            pr.errorMessage ? pr.errorMessage.slice(0, 2000) : null,
          ],
        );

        // First-time capture: auto-register the freshly written PNG as the
        // project's baseline. Without this row the Baselines UI shows nothing
        // even though the file is on disk and gets diffed against on the
        // next run. UPSERT keeps the approve flow idempotent if a reviewer
        // later approves a pending diff for the same (path, viewport).
        if (pr.status === 'new' && pr.paths.baseline) {
          await db.query(
            `INSERT INTO baselines
             (project_id, path, viewport, current_image_path, approved_by, approved_at, source_run_id)
             VALUES ($1, $2, $3, $4, 'system', NOW(), $5)
             ON CONFLICT (project_id, path, viewport) DO UPDATE SET
               current_image_path = EXCLUDED.current_image_path,
               approved_by        = EXCLUDED.approved_by,
               approved_at        = NOW(),
               source_run_id      = EXCLUDED.source_run_id`,
            [project.id, pr.path, pr.viewport, pr.paths.baseline, runId],
          );
        }
      }
    }

    const runOutputDir = path.join(OUTPUT_DIR, String(runId));
    const result = await runAgainstBaselines({
      baselineDir: BASELINE_DIR,
      projectSlug: project.slug,
      outputDir: path.join(runOutputDir, 'screenshots'),
      pages: pagePaths.map(p => ({ path: p })),
      viewports: VIEWPORTS,
      targetBase: project.base_url,
      checkCancelled,
      onPageDone: persistPageResults,
    });

    await db.query(
      `UPDATE runs
       SET status = CASE WHEN status = 'cancelled' THEN 'cancelled' ELSE 'completed' END,
           finished_at = NOW()
       WHERE id = $1`,
      [runId],
    );

    const { rows: [{ status: finalStatus }] } = await db.query(
      `SELECT status FROM runs WHERE id = $1`, [runId],
    );

    const pending = result.pages.filter(p => p.status === 'pending').length;
    const newPages = result.pages.filter(p => p.status === 'new').length;
    const autoOk = result.pages.filter(p => p.status === 'auto_ok').length;

    console.log(`[worker] Run ${runId} ${finalStatus}: ${result.pages.length} results (${pending} pending, ${newPages} new, ${autoOk} auto_ok)`);

    await notifyRunFinished({
      runId,
      triggerType,
      runMode,
      pathSegment,
      finalStatus,
      pageResults: result.pages,
      durationMs: Date.now() - startTime,
      projectSlug: project.slug,
    });

  } catch (err) {
    console.error(`[worker] Run ${runId} failed:`);
    console.error(err.stack || err.message || err);

    const errorMsg = (err.stack || err.message || String(err)).slice(0, 4000);

    await db.query(
      `UPDATE runs
       SET status = CASE WHEN status = 'cancelled' THEN 'cancelled' ELSE 'error' END,
           finished_at = NOW(),
           error_message = COALESCE(error_message, $2)
       WHERE id = $1`,
      [runId, errorMsg],
    );

    const { rows } = await db.query(`SELECT status FROM runs WHERE id = $1`, [runId]);
    const finalStatus = rows[0]?.status;

    if (finalStatus !== 'cancelled') {
      await sendNotification(runId, {
        type: 'failed',
        runId,
        runUrl: buildRunUrl(runId),
        triggerType,
        durationMs: Date.now() - startTime,
        errorMessage: err.message || String(err),
      });
    }

    throw err;
  }
}

function buildRunUrl(runId) {
  return `${PUBLIC_URL}/runs/${runId}`;
}

async function notifyRunFinished({ runId, triggerType, runMode, pathSegment, finalStatus, pageResults, durationMs, projectSlug }) {
  const runUrl = buildRunUrl(runId);

  if (finalStatus === 'cancelled') return;

  const pending = pageResults.filter((p) => p.status === 'pending');
  const counts = {
    pending: pending.length,
    approved: 0,
    autoOk: pageResults.filter((p) => p.status === 'auto_ok').length,
    new: pageResults.filter((p) => p.status === 'new').length,
    error: pageResults.filter((p) => p.status === 'error').length,
  };

  if (pending.length === 0) {
    await sendNotification(runId, {
      type: 'completed',
      runId,
      runUrl,
      triggerType,
      runMode,
      pathSegment,
      counts,
      durationMs,
      projectSlug,
    });
    return;
  }

  const worst = pending.reduce(
    (acc, p) => (p.diffPct > (acc?.diffPct ?? -1) ? p : acc),
    null,
  );
  const worstPage = worst && {
    path: worst.path,
    viewport: worst.viewport,
    diffPct: worst.diffPct,
    diffImagePath: worst.paths?.diff,
  };
  const affectedPaths = [...new Set(pending.map((p) => p.path))];

  await sendNotification(runId, {
    type: 'regression',
    runId,
    runUrl,
    triggerType,
    runMode,
    pathSegment,
    counts,
    worstPage,
    affectedPaths,
    durationMs,
    projectSlug,
  });
}

async function sendNotification(runId, event) {
  if (!notifier) return;

  const { rows } = await db.query(
    `INSERT INTO notifications (run_id, channel, payload, status)
     VALUES ($1, $2, $3, 'pending')
     RETURNING id`,
    [runId, notifier.kind, JSON.stringify(event)],
  );
  const notifId = rows[0].id;

  try {
    await notifier.sendRunEvent(event);
    await db.query(
      `UPDATE notifications SET status = 'sent', sent_at = NOW() WHERE id = $1`,
      [notifId],
    );
    console.log(`[worker] Notification '${event.type}' sent for run ${runId} via ${notifier.kind}`);
  } catch (err) {
    await db.query(
      `UPDATE notifications SET status = 'failed' WHERE id = $1`,
      [notifId],
    );
    console.error(`[worker] Notification '${event.type}' failed for run ${runId}: ${err.message}`);
  }
}

const worker = new Worker('runs', processRun, {
  connection,
  concurrency: CONCURRENCY,
  lockDuration: 600000,
  lockRenewTime: 300000,
  stalledInterval: 600000,
  settings: { backoffStrategy: () => 0 },
});

worker.on('completed', (job) => {
  console.log(`[worker] Job ${job.id} (run ${job.data.runId}) completed`);
});

worker.on('failed', (job, err) => {
  console.error(`[worker] Job ${job.id} (run ${job.data.runId}) failed:`, err.message);
});

await reconcileOrphanedRuns().catch((err) => {
  console.error('[worker] orphaned run reconciliation failed:', err.message);
});

console.log(`[worker] Listening for jobs (concurrency: ${CONCURRENCY})...`);

// --- Cron scheduler ---
// Each project may set its own cron_quick / cron_full; falls back to env defaults.
const ENV_CRON_QUICK = process.env.CRON_QUICK || 'off';
const ENV_CRON_FULL  = process.env.CRON_FULL  || 'off';

async function enqueueCronRun(projectId, projectSlug, mode) {
  try {
    const { rows: active } = await db.query(
      `SELECT id FROM runs
       WHERE project_id = $1 AND status IN ('queued', 'running')
       LIMIT 1`,
      [projectId],
    );
    if (active.length > 0) {
      console.log(`[cron:${projectSlug}:${mode}] Skipped — run #${active[0].id} is already active`);
      return;
    }

    if (mode === 'quick') {
      const { rows } = await db.query(
        `SELECT quick_paths FROM projects WHERE id = $1`, [projectId],
      );
      if (!rows[0] || !rows[0].quick_paths || rows[0].quick_paths.length === 0) {
        console.log(`[cron:${projectSlug}:${mode}] Skipped — project has no quick_paths`);
        return;
      }
    }

    const { rows } = await db.query(
      `INSERT INTO runs (project_id, trigger, mode, status)
       VALUES ($1, 'cron', $2, 'queued') RETURNING id`,
      [projectId, mode],
    );
    const runId = rows[0].id;

    await runsQueue.add('run', { runId, projectId, trigger: 'cron', mode }, { attempts: 1 });
    console.log(`[cron:${projectSlug}:${mode}] Enqueued run #${runId}`);
  } catch (err) {
    console.error(`[cron:${projectSlug}:${mode}] Failed to enqueue run:`, err.message);
  }
}

// Refresh cron schedules at boot and on a periodic tick. New projects added
// after boot get picked up on the next tick rather than requiring a worker
// restart.
const scheduledTasks = new Map(); // key=`${projectId}:${mode}` → cron task

async function syncCronSchedules() {
  const { rows: projects } = await db.query(
    `SELECT id, slug, cron_quick, cron_full FROM projects`,
  );
  const seen = new Set();

  for (const p of projects) {
    for (const mode of ['quick', 'full']) {
      const expr = mode === 'quick'
        ? (p.cron_quick || ENV_CRON_QUICK)
        : (p.cron_full  || ENV_CRON_FULL);
      const key = `${p.id}:${mode}`;
      seen.add(key);

      if (!expr || expr.toLowerCase() === 'off') {
        const existing = scheduledTasks.get(key);
        if (existing) { existing.task.stop(); scheduledTasks.delete(key); }
        continue;
      }
      if (!cron.validate(expr)) {
        console.error(`[cron:${p.slug}:${mode}] Invalid expression: "${expr}" — skipped`);
        continue;
      }

      const existing = scheduledTasks.get(key);
      if (existing && existing.expr === expr) continue;
      if (existing) existing.task.stop();

      const task = cron.schedule(expr, () => {
        console.log(`[cron:${p.slug}:${mode}] Fired at ${new Date().toISOString()}`);
        enqueueCronRun(p.id, p.slug, mode);
      });
      scheduledTasks.set(key, { task, expr });
      console.log(`[cron:${p.slug}:${mode}] Scheduled: "${expr}"`);
    }
  }

  // Stop any tasks for projects that have been deleted.
  for (const [key, { task }] of scheduledTasks) {
    if (!seen.has(key)) {
      task.stop();
      scheduledTasks.delete(key);
    }
  }
}

await syncCronSchedules().catch((err) => console.error('[cron] initial sync failed:', err.message));
// Re-sync every 60s so project edits propagate without a worker restart.
setInterval(() => {
  syncCronSchedules().catch((err) => console.error('[cron] sync failed:', err.message));
}, 60_000);
