import fs from 'fs';
import path from 'path';
import { saveBaseline } from '../baseline-store.js';
import {
  isConfigured as isLinearConfigured,
  findTeamId,
  findLabelIds,
  findUserId,
  createIssue as createLinearIssue,
  createAttachment as createLinearAttachment,
  uploadFile as uploadLinearFile,
} from '../linear.js';

const PUBLIC_URL = (process.env.PUBLIC_URL || 'http://localhost:3050').replace(/\/$/, '');
const buildRunUrl = (runId) => `${PUBLIC_URL}/runs/${runId}`;

/**
 * Translate an absolute screenshot path on disk to a public URL served
 * by Fastify (`/images/baselines/...` or `/images/output/...`). Returns
 * null when the path is missing or doesn't live under one of the two
 * served roots — that's the signal to the caller to omit that image.
 */
function buildImageUrl(absPath) {
  if (!absPath) return null;
  if (absPath.includes('/baselines/')) {
    return `${PUBLIC_URL}/images/baselines/${absPath.split('/baselines/').pop()}`;
  }
  if (absPath.includes('/output/')) {
    return `${PUBLIC_URL}/images/output/${absPath.split('/output/').pop()}`;
  }
  return null;
}

function buildIssueMetadata(runId, page) {
  const lines = [
    `**Page:** \`${page.path}\``,
    `**Viewport:** ${page.viewport}`,
  ];
  if (page.diff_pct != null) {
    const pct = Number(page.diff_pct);
    lines.push(`**Diff:** ${Number.isFinite(pct) ? pct.toFixed(3) : page.diff_pct}%${page.diff_pixels ? ` (${page.diff_pixels} px)` : ''}`);
  }
  lines.push(`**Status:** ${page.status}`);
  lines.push(`**Run:** [#${runId}](${buildRunUrl(runId)})`);
  return lines.join('\n');
}

async function uploadScreenshotsToLinear(page) {
  const slots = [
    { key: 'baseline', label: 'Baseline', absPath: page.baseline_path },
    { key: 'current',  label: 'Current',  absPath: page.screenshot_path },
    { key: 'diff',     label: 'Diff',     absPath: page.diff_image_path },
  ];
  const safeSlug = String(page.path || 'page').replace(/[^a-z0-9-]+/gi, '_').slice(0, 40) || 'page';
  const results = [];
  for (const slot of slots) {
    if (!slot.absPath || !fs.existsSync(slot.absPath)) {
      results.push({ ...slot, assetUrl: null });
      continue;
    }
    try {
      const buffer = fs.readFileSync(slot.absPath);
      const assetUrl = await uploadLinearFile({
        buffer,
        contentType: 'image/png',
        filename: `${safeSlug}-${page.viewport}-${slot.key}.png`,
      });
      results.push({ ...slot, assetUrl });
    } catch (err) {
      console.warn(`[linear] upload ${slot.key} failed:`, err.message);
      results.push({ ...slot, assetUrl: buildImageUrl(slot.absPath) });
    }
  }
  return results;
}

function renderScreenshotTable(uploads) {
  const usable = uploads.filter((u) => u.assetUrl);
  if (!usable.length) return '';
  const header = `| ${usable.map((u) => u.label).join(' | ')} |`;
  const sep = `|${usable.map(() => '---').join('|')}|`;
  const row = `| ${usable.map((u) => `![${u.key}](${u.assetUrl})`).join(' | ')} |`;
  return ['## Screenshots', '', header, sep, row].join('\n');
}

// Who approved/rejected, for the audit log. Routes run behind authenticate,
// so request.user is set; 'api' is a fallback for direct runner calls.
function reviewerOf(request) {
  return request.user?.username || 'api';
}

function parseProjectId(value) {
  if (value == null || value === '') return null;
  const n = parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function getQueueFailureMessage(err) {
  const detail = err?.message || String(err);
  return `Run could not be queued. Check that Redis is reachable and the worker is running. Queue error: ${detail}`;
}

export default async function runsRoutes(fastify) {

  // POST /runs — enqueue a new run. project_id is required.
  fastify.post('/runs', async (request, reply) => {
    const {
      project_id,
      trigger = 'manual',
      mode = 'full',
      path_segment = null,
      commit_sha = null,
      dokploy_deployment_id = null,
    } = request.body || {};

    const projectId = parseProjectId(project_id);
    if (!projectId) {
      return reply.code(400).send({ error: 'project_id is required' });
    }

    const { rows: projectRows } = await fastify.db.query(
      `SELECT id, slug, quick_paths FROM projects WHERE id = $1`,
      [projectId],
    );
    if (projectRows.length === 0) {
      return reply.code(404).send({ error: `Project ${projectId} not found` });
    }
    const project = projectRows[0];

    const validTriggers = ['manual', 'webhook', 'cron'];
    if (!validTriggers.includes(trigger)) {
      return reply.code(400).send({ error: `Invalid trigger. Must be one of: ${validTriggers.join(', ')}` });
    }

    const validModes = ['quick', 'full', 'specific'];
    if (!validModes.includes(mode)) {
      return reply.code(400).send({ error: `Invalid mode. Must be one of: ${validModes.join(', ')}` });
    }

    if (mode === 'quick' && (!project.quick_paths || project.quick_paths.length === 0)) {
      return reply.code(400).send({
        error: 'Quick mode requires the project to have at least one curated quick path. Edit the project to add some.',
      });
    }

    let pathSegment = null;
    if (mode === 'specific') {
      if (typeof path_segment !== 'string' || !path_segment.trim()) {
        return reply.code(400).send({ error: 'path_segment is required when mode=specific' });
      }
      pathSegment = path_segment.trim().toLowerCase();
      if (!/^[a-z0-9-]{1,100}$/.test(pathSegment)) {
        return reply.code(400).send({ error: 'path_segment must be a URL slug (a-z, 0-9, -)' });
      }
    }

    // Active-run lock is per-project; different projects can run in parallel.
    const { rows: active } = await fastify.db.query(
      `SELECT id, status FROM runs
       WHERE project_id = $1 AND status IN ('queued', 'running')
       LIMIT 1`,
      [projectId],
    );
    if (active.length > 0) {
      return reply.code(409).send({
        error: `Run #${active[0].id} is already ${active[0].status} for this project. Wait for it to finish or cancel it first.`,
      });
    }

    const { rows } = await fastify.db.query(
      `INSERT INTO runs (project_id, trigger, mode, path_segment, commit_sha, dokploy_deployment_id, status)
       VALUES ($1, $2, $3, $4, $5, $6, 'queued')
       RETURNING id, project_id, trigger, mode, path_segment, commit_sha, status, started_at`,
      [projectId, trigger, mode, pathSegment, commit_sha, dokploy_deployment_id],
    );

    const run = rows[0];

    try {
      await fastify.runsQueue.add('run', {
        runId: run.id,
        projectId,
        trigger,
        mode,
        path_segment: pathSegment,
        commit_sha,
        dokploy_deployment_id,
      }, { attempts: 1 });
    } catch (err) {
      const errorMessage = getQueueFailureMessage(err);
      request.log.error({ err, runId: run.id }, '[runs] failed to enqueue run');

      try {
        await fastify.db.query(
          `UPDATE runs
             SET status = 'error',
                 finished_at = NOW(),
                 error_message = $2
           WHERE id = $1`,
          [run.id, errorMessage.slice(0, 4000)],
        );
      } catch (updateErr) {
        request.log.error({ err: updateErr, runId: run.id }, '[runs] failed to mark enqueue failure');
      }

      return reply.code(503).send({ error: errorMessage, runId: run.id });
    }

    await fastify.notifyRun(run.id, {
      type: 'queued',
      runId: run.id,
      runUrl: buildRunUrl(run.id),
      triggerType: trigger,
      runMode: mode,
      pathSegment,
    });

    reply.code(201).send({ runId: run.id });
  });

  // GET /runs — list recent runs (paginated, filterable by status, scoped by project)
  fastify.get('/runs', async (request, reply) => {
    const projectId = parseProjectId(request.query.project_id);
    if (!projectId) return reply.code(400).send({ error: 'project_id query param is required' });

    const limit = Math.min(parseInt(request.query.limit || '20', 10), 100);
    const offset = parseInt(request.query.offset || '0', 10);
    const statusFilter = request.query.status || '';

    const validStatuses = ['queued', 'running', 'completed', 'error', 'cancelled'];
    const hasFilter = validStatuses.includes(statusFilter);

    // params: $1=projectId, $2=limit, $3=offset, $4(optional)=statusFilter
    const params = [projectId, limit, offset];
    let where = `WHERE r.project_id = $1`;
    if (hasFilter) {
      params.push(statusFilter);
      where += ` AND r.status = $${params.length}`;
    }

    const countParams = [projectId];
    let countWhere = `WHERE project_id = $1`;
    if (hasFilter) {
      countParams.push(statusFilter);
      countWhere += ` AND status = $${countParams.length}`;
    }

    const [{ rows: runs }, { rows: countRows }] = await Promise.all([
      fastify.db.query(
        `SELECT r.id, r.project_id, r.trigger, r.mode, r.path_segment, r.commit_sha, r.status, r.started_at, r.finished_at,
                COUNT(pr.id) FILTER (WHERE pr.status = 'pending')  AS pending,
                COUNT(pr.id) FILTER (WHERE pr.status = 'approved') AS approved,
                COUNT(pr.id) FILTER (WHERE pr.status = 'rejected') AS rejected,
                COUNT(pr.id) FILTER (WHERE pr.status = 'auto_ok')  AS auto_ok,
                COUNT(pr.id) FILTER (WHERE pr.status = 'new')      AS new,
                COUNT(pr.id) FILTER (WHERE pr.status = 'error')    AS error,
                COUNT(pr.id) AS total
         FROM runs r
         LEFT JOIN page_results pr ON pr.run_id = r.id
         ${where}
         GROUP BY r.id
         ORDER BY r.started_at DESC
         LIMIT $2 OFFSET $3`,
        params,
      ),
      fastify.db.query(`SELECT COUNT(*) FROM runs ${countWhere}`, countParams),
    ]);

    return { runs, total: parseInt(countRows[0].count, 10), limit, offset };
  });

  // GET /runs/:id — run detail with summary counts
  fastify.get('/runs/:id', async (request, reply) => {
    const { id } = request.params;

    const { rows } = await fastify.db.query(
      `SELECT r.id, r.project_id, r.trigger, r.mode, r.path_segment, r.commit_sha, r.dokploy_deployment_id,
              r.status, r.started_at, r.finished_at, r.error_message,
              COUNT(pr.id) FILTER (WHERE pr.status = 'pending')  AS pending,
              COUNT(pr.id) FILTER (WHERE pr.status = 'approved') AS approved,
              COUNT(pr.id) FILTER (WHERE pr.status = 'rejected') AS rejected,
              COUNT(pr.id) FILTER (WHERE pr.status = 'auto_ok')  AS auto_ok,
              COUNT(pr.id) FILTER (WHERE pr.status = 'new')      AS new,
              COUNT(pr.id) FILTER (WHERE pr.status = 'error')    AS error,
              COUNT(pr.id) AS total
       FROM runs r
       LEFT JOIN page_results pr ON pr.run_id = r.id
       WHERE r.id = $1
       GROUP BY r.id`,
      [id],
    );

    if (rows.length === 0) {
      return reply.code(404).send({ error: 'Run not found' });
    }

    return rows[0];
  });

  // GET /runs/:id/pages — list page results for a run
  fastify.get('/runs/:id/pages', async (request, reply) => {
    const { id } = request.params;

    const { rows: runRows } = await fastify.db.query(
      `SELECT id, project_id FROM runs WHERE id = $1`,
      [id],
    );
    if (runRows.length === 0) {
      return reply.code(404).send({ error: 'Run not found' });
    }

    const { rows } = await fastify.db.query(
      `SELECT pr.id, pr.run_id, pr.path, pr.viewport, pr.diff_pct, pr.diff_pixels, pr.status,
              pr.screenshot_path, pr.baseline_path, pr.diff_image_path, pr.error_message, pr.created_at,
              pr.linear_issue_id, pr.linear_issue_identifier, pr.linear_issue_url, pr.linear_issue_created_at,
              EXTRACT(DAY FROM NOW() - b.approved_at)::int AS baseline_age_days
       FROM page_results pr
       LEFT JOIN baselines b
         ON b.path = pr.path AND b.viewport = pr.viewport AND b.project_id = $2
       WHERE pr.run_id = $1
       ORDER BY pr.path, pr.viewport`,
      [id, runRows[0].project_id],
    );

    return { pages: rows };
  });

  // GET /runs/:id/pages/:pageResultId — single page result detail
  fastify.get('/runs/:id/pages/:pageResultId', async (request, reply) => {
    const { id, pageResultId } = request.params;

    const { rows } = await fastify.db.query(
      `SELECT id, run_id, path, viewport, diff_pct, diff_pixels, status,
              screenshot_path, baseline_path, diff_image_path, error_message, created_at
       FROM page_results
       WHERE id = $1 AND run_id = $2`,
      [pageResultId, id],
    );

    if (rows.length === 0) {
      return reply.code(404).send({ error: 'Page result not found' });
    }

    return rows[0];
  });

  // POST /runs/:id/pages/:pageResultId/approve
  fastify.post('/runs/:id/pages/:pageResultId/approve', async (request, reply) => {
    const { id, pageResultId } = request.params;

    const { rows } = await fastify.db.query(
      `SELECT pr.id, pr.run_id, pr.path, pr.viewport, pr.screenshot_path, pr.diff_image_path, pr.status,
              r.project_id, p.slug AS project_slug
       FROM page_results pr
       JOIN runs r ON r.id = pr.run_id
       JOIN projects p ON p.id = r.project_id
       WHERE pr.id = $1 AND pr.run_id = $2`,
      [pageResultId, id],
    );

    if (rows.length === 0) {
      return reply.code(404).send({ error: 'Page result not found' });
    }

    const page = rows[0];
    const baselineDir = process.env.BASELINE_DIR || 'baselines';

    if (page.status === 'approved') {
      return reply.code(409).send({
        error: 'Page is already approved',
        pageResultId: page.id,
      });
    }

    if (!page.screenshot_path || !fs.existsSync(page.screenshot_path)) {
      return reply.code(409).send({
        error: `Screenshot is no longer on disk (expected ${page.screenshot_path || '<none>'}). Trigger a new run to recapture, then approve.`,
        pageResultId: page.id,
      });
    }

    let newBaselinePath;
    try {
      newBaselinePath = saveBaseline(baselineDir, page.project_slug, page.path, page.viewport, page.screenshot_path);
    } catch (err) {
      request.log.error({ err, page: page.path, viewport: page.viewport }, '[approve] failed to copy baseline');
      return reply.code(500).send({ error: `Failed to write baseline: ${err.message}` });
    }

    const client = await fastify.db.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `UPDATE page_results SET status = 'approved' WHERE id = $1`,
        [pageResultId],
      );
      await client.query(
        `INSERT INTO baselines (project_id, path, viewport, current_image_path, approved_by, approved_at, source_run_id)
         VALUES ($1, $2, $3, $4, $5, NOW(), $6)
         ON CONFLICT (project_id, path, viewport) DO UPDATE SET
           current_image_path = EXCLUDED.current_image_path,
           approved_by = EXCLUDED.approved_by,
           approved_at = NOW(),
           source_run_id = EXCLUDED.source_run_id`,
        [page.project_id, page.path, page.viewport, newBaselinePath, reviewerOf(request), id],
      );
      await client.query(
        `INSERT INTO approvals (page_result_id, action, reviewer, reason)
         VALUES ($1, 'approve', $2, $3)`,
        [pageResultId, reviewerOf(request), request.body?.reason || null],
      );
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => { /* connection may be dead */ });
      request.log.error({ err, page: page.path, viewport: page.viewport }, '[approve] db transaction failed');
      return reply.code(500).send({ error: `Failed to persist approval: ${err.message}` });
    } finally {
      client.release();
    }

    request.log.info(
      { runId: id, pageResultId: page.id, path: page.path, viewport: page.viewport, baselinePath: newBaselinePath },
      '[approve] baseline replaced',
    );

    // Keep the run's screenshot + diff on disk: they are the evidence for
    // what was approved. They're removed together with the run's output
    // directory when the run is deleted.

    return { status: 'approved', pageResultId: page.id, baselinePath: newBaselinePath };
  });

  // POST /runs/:id/pages/:pageResultId/reject
  fastify.post('/runs/:id/pages/:pageResultId/reject', async (request, reply) => {
    const { id, pageResultId } = request.params;

    const { rows } = await fastify.db.query(
      `SELECT id, run_id FROM page_results WHERE id = $1 AND run_id = $2`,
      [pageResultId, id],
    );

    if (rows.length === 0) {
      return reply.code(404).send({ error: 'Page result not found' });
    }

    await fastify.db.query(
      `UPDATE page_results SET status = 'rejected' WHERE id = $1`,
      [pageResultId],
    );

    await fastify.db.query(
      `INSERT INTO approvals (page_result_id, action, reviewer, reason)
       VALUES ($1, 'reject', $2, $3)`,
      [pageResultId, reviewerOf(request), request.body?.reason || null],
    );

    return { status: 'rejected', pageResultId: parseInt(pageResultId) };
  });

  // POST /runs/:id/pages/:pageResultId/linear-issue
  fastify.post('/runs/:id/pages/:pageResultId/linear-issue', async (request, reply) => {
    if (!isLinearConfigured()) {
      return reply.code(501).send({
        error: 'Linear integration is not configured on this server (LINEAR_API_KEY missing).',
      });
    }

    const { id, pageResultId } = request.params;
    const { title: customTitle, description: customDescription, priority } = request.body || {};

    const { rows } = await fastify.db.query(
      `SELECT id, path, viewport, status, diff_pct, diff_pixels, screenshot_path, baseline_path, diff_image_path,
              linear_issue_id, linear_issue_identifier, linear_issue_url
       FROM page_results WHERE id = $1 AND run_id = $2`,
      [pageResultId, id],
    );
    if (rows.length === 0) return reply.code(404).send({ error: 'Page result not found' });
    const page = rows[0];

    if (page.linear_issue_id) {
      return reply.code(409).send({
        error: 'This page already has a linked Linear issue.',
        linear_issue_id: page.linear_issue_id,
        linear_issue_identifier: page.linear_issue_identifier,
        linear_issue_url: page.linear_issue_url,
      });
    }

    const title = (customTitle && String(customTitle).trim())
      || `Visual regression on ${page.path} (${page.viewport})`;
    const userBody = customDescription && String(customDescription).trim()
      ? String(customDescription).trim()
      : buildIssueMetadata(id, page);

    if (!process.env.LINEAR_DEFAULT_TEAM) {
      return reply.code(400).send({ error: 'Set LINEAR_DEFAULT_TEAM (team key, name or UUID) to create Linear issues.' });
    }

    try {
      const teamId = await findTeamId(process.env.LINEAR_DEFAULT_TEAM);
      const labelNames = (process.env.LINEAR_DEFAULT_LABELS || '')
        .split(',').map((s) => s.trim()).filter(Boolean);
      const labelIds = await findLabelIds(teamId, labelNames);
      const assigneeId = await findUserId(process.env.LINEAR_DEFAULT_ASSIGNEE);

      const uploads = await uploadScreenshotsToLinear(page);
      const screenshotTable = renderScreenshotTable(uploads);
      const description = screenshotTable
        ? `${userBody}\n\n${screenshotTable}`
        : userBody;

      const issue = await createLinearIssue({
        title,
        description,
        teamId,
        labelIds,
        assigneeId,
        priority: priority ?? null,
      });

      await fastify.db.query(
        `UPDATE page_results
           SET linear_issue_id = $1,
               linear_issue_identifier = $2,
               linear_issue_url = $3,
               linear_issue_created_at = NOW()
         WHERE id = $4`,
        [issue.id, issue.identifier, issue.url, pageResultId],
      );

      createLinearAttachment({
        issueId: issue.id,
        url: buildRunUrl(id),
        title: `VQA Run #${id}`,
        subtitle: 'Open in Visual QA',
      });

      request.log.info(
        { runId: id, pageResultId: page.id, issue: issue.identifier },
        '[linear] issue created',
      );

      return {
        id: issue.id,
        identifier: issue.identifier,
        url: issue.url,
        title: issue.title,
      };
    } catch (err) {
      request.log.error({ err, path: page.path, viewport: page.viewport }, '[linear] issue creation failed');
      return reply.code(500).send({ error: `Failed to create Linear issue: ${err.message}` });
    }
  });

  // DELETE /runs/:id/pages/:pageResultId/linear-issue
  fastify.delete('/runs/:id/pages/:pageResultId/linear-issue', async (request, reply) => {
    const { id, pageResultId } = request.params;
    const { rowCount } = await fastify.db.query(
      `UPDATE page_results
          SET linear_issue_id = NULL,
              linear_issue_identifier = NULL,
              linear_issue_url = NULL,
              linear_issue_created_at = NULL
        WHERE id = $1 AND run_id = $2 AND linear_issue_id IS NOT NULL`,
      [pageResultId, id],
    );
    if (rowCount === 0) {
      return reply.code(404).send({ error: 'No linked Linear issue found for this page result' });
    }
    return { status: 'unlinked', pageResultId: parseInt(pageResultId) };
  });

  // POST /runs/:id/cancel — cancel a running or queued run
  fastify.post('/runs/:id/cancel', async (request, reply) => {
    const { id } = request.params;

    const { rows } = await fastify.db.query(
      `SELECT id, trigger, status, started_at FROM runs WHERE id = $1`,
      [id],
    );

    if (rows.length === 0) {
      return reply.code(404).send({ error: 'Run not found' });
    }

    const run = rows[0];
    if (run.status !== 'running' && run.status !== 'queued') {
      return reply.code(400).send({ error: `Cannot cancel run with status: ${run.status}` });
    }

    await fastify.db.query(
      `UPDATE runs SET status = 'cancelled', finished_at = NOW(), error_message = $2 WHERE id = $1`,
      [id, 'Cancelled by user'],
    );

    try {
      const jobs = await fastify.runsQueue.getJobs(['waiting', 'active']);
      for (const job of jobs) {
        if (job.data.runId === parseInt(id)) {
          await job.remove();
          break;
        }
      }
    } catch { /* job may already be processing */ }

    const durationMs = run.started_at
      ? Date.now() - new Date(run.started_at).getTime()
      : 0;

    await fastify.notifyRun(parseInt(id), {
      type: 'cancelled',
      runId: parseInt(id),
      runUrl: buildRunUrl(id),
      triggerType: run.trigger || 'manual',
      durationMs,
    });

    return { status: 'cancelled', runId: parseInt(id) };
  });

  // DELETE /runs/:id — delete a finished run and its results
  fastify.delete('/runs/:id', async (request, reply) => {
    const { id } = request.params;

    const { rows } = await fastify.db.query(
      `SELECT id, status FROM runs WHERE id = $1`,
      [id],
    );

    if (rows.length === 0) {
      return reply.code(404).send({ error: 'Run not found' });
    }

    if (rows[0].status === 'running' || rows[0].status === 'queued') {
      return reply.code(400).send({ error: 'Cannot delete a run that is still running or queued. Cancel it first.' });
    }

    const runOutputDir = path.join(process.cwd(), 'output', String(id));
    try { fs.rmSync(runOutputDir, { recursive: true, force: true }); } catch { /* ok */ }

    await fastify.db.query(`DELETE FROM runs WHERE id = $1`, [id]);

    return { message: 'Run deleted', runId: parseInt(id) };
  });

  // DELETE /runs?project_id=N — delete all finished runs for a project
  fastify.delete('/runs', async (request, reply) => {
    const projectId = parseProjectId(request.query.project_id);
    if (!projectId) return reply.code(400).send({ error: 'project_id query param is required' });

    const { rows: ids } = await fastify.db.query(
      `SELECT id FROM runs
       WHERE project_id = $1 AND status NOT IN ('running', 'queued')`,
      [projectId],
    );

    const { rowCount } = await fastify.db.query(
      `DELETE FROM runs WHERE project_id = $1 AND status NOT IN ('running', 'queued')`,
      [projectId],
    );

    for (const { id } of ids) {
      const dir = path.join(process.cwd(), 'output', String(id));
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ok */ }
    }

    return { message: `All run history deleted (${rowCount} runs removed).` };
  });
}
