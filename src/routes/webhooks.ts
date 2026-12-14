/**
 * webhooks.js
 * Deployment webhook endpoint — POSTed by Dokploy (or any CI system) after
 * a deploy lands, trigger a Full-mode visual regression run for a project.
 *
 * Each project has its own webhook URL: /webhooks/dokploy/:projectSlug
 * Authentication is by shared secret (DOKPLOY_WEBHOOK_SECRET env var) sent
 * via header or query param.
 */

export default async function webhookRoutes(fastify) {
  fastify.post('/webhooks/dokploy/:projectSlug', async (request, reply) => {
    const secret = process.env.DOKPLOY_WEBHOOK_SECRET;
    if (!secret) {
      fastify.log.warn('[webhook] DOKPLOY_WEBHOOK_SECRET not set, rejecting');
      return reply.code(503).send({ error: 'Webhook not configured' });
    }

    const provided =
      request.headers['x-webhook-secret'] ||
      request.headers['x-dokploy-secret'] ||
      request.query?.secret;

    if (provided !== secret) {
      return reply.code(401).send({ error: 'Invalid webhook secret' });
    }

    const { projectSlug } = request.params;
    const { rows: projectRows } = await fastify.db.query(
      `SELECT id FROM projects WHERE slug = $1`,
      [projectSlug],
    );
    if (projectRows.length === 0) {
      return reply.code(404).send({ error: `Project "${projectSlug}" not found` });
    }
    const projectId = projectRows[0].id;

    const autoTriggerEnabled = (process.env.WEBHOOK_TRIGGERS_RUN ?? 'true').toLowerCase() !== 'false';
    if (!autoTriggerEnabled) {
      fastify.log.info('[webhook] Deploy received, but auto-trigger is disabled');
      return reply.code(200).send({
        message: 'Webhook received, but auto-trigger is disabled (WEBHOOK_TRIGGERS_RUN=false)',
      });
    }

    const body = request.body || {};
    const commitSha = body.commit_sha || body.commitHash || body.sha || null;
    const deploymentId = body.deployment_id || body.deploymentId || body.applicationId || null;

    if (deploymentId) {
      const { rows } = await fastify.db.query(
        `SELECT id, status FROM runs
         WHERE project_id = $1 AND dokploy_deployment_id = $2 AND trigger = 'webhook'
         LIMIT 1`,
        [projectId, String(deploymentId)],
      );
      if (rows.length > 0) {
        return reply.code(200).send({
          message: 'Run already exists for this deployment',
          runId: rows[0].id,
          status: rows[0].status,
        });
      }
    }

    const { rows: activeRuns } = await fastify.db.query(
      `SELECT id, status FROM runs
       WHERE project_id = $1 AND status IN ('queued', 'running')
       LIMIT 1`,
      [projectId],
    );
    if (activeRuns.length > 0) {
      fastify.log.info(`[webhook] Skipped — run #${activeRuns[0].id} is already ${activeRuns[0].status}`);
      return reply.code(200).send({
        message: `Run #${activeRuns[0].id} is already ${activeRuns[0].status}, skipping`,
      });
    }

    const { rows } = await fastify.db.query(
      `INSERT INTO runs (project_id, trigger, mode, commit_sha, dokploy_deployment_id, status)
       VALUES ($1, 'webhook', 'full', $2, $3, 'queued')
       RETURNING id`,
      [projectId, commitSha, deploymentId ? String(deploymentId) : null],
    );

    const runId = rows[0].id;

    await fastify.runsQueue.add('run', {
      runId,
      projectId,
      trigger: 'webhook',
      mode: 'full',
      commit_sha: commitSha,
      dokploy_deployment_id: deploymentId,
    }, { attempts: 1 });

    fastify.log.info(`[webhook] ${projectSlug} deploy → run #${runId} queued`);

    return reply.code(201).send({ message: 'Run queued', runId });
  });
}
