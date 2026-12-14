/**
 * metrics.js
 * Prometheus-style metrics endpoint.
 * GET /metrics — returns text/plain with counters and gauges.
 */

export default async function metricsRoutes(fastify) {

  fastify.get('/metrics', async (request, reply) => {
    const lines = [];

    // --- Runs by trigger and status ---
    const { rows: runCounts } = await fastify.db.query(
      `SELECT trigger, status, COUNT(*) AS count FROM runs GROUP BY trigger, status`
    );
    lines.push('# HELP visual_qa_runs_total Total runs by trigger and status');
    lines.push('# TYPE visual_qa_runs_total counter');
    for (const r of runCounts) {
      lines.push(`visual_qa_runs_total{trigger="${r.trigger}",status="${r.status}"} ${r.count}`);
    }

    // --- Regressions (runs with at least 1 pending result) ---
    const { rows: [{ count: regressions }] } = await fastify.db.query(
      `SELECT COUNT(DISTINCT run_id) AS count FROM page_results WHERE status = 'pending'`
    );
    lines.push('# HELP visual_qa_regressions_total Runs that had at least one regression');
    lines.push('# TYPE visual_qa_regressions_total counter');
    lines.push(`visual_qa_regressions_total ${regressions}`);

    // --- Approvals by action ---
    const { rows: approvalCounts } = await fastify.db.query(
      `SELECT action, COUNT(*) AS count FROM approvals GROUP BY action`
    );
    lines.push('# HELP visual_qa_approvals_total Approval actions by type');
    lines.push('# TYPE visual_qa_approvals_total counter');
    for (const a of approvalCounts) {
      lines.push(`visual_qa_approvals_total{action="${a.action}"} ${a.count}`);
    }

    // --- Last run duration ---
    const { rows: lastRun } = await fastify.db.query(
      `SELECT EXTRACT(EPOCH FROM (finished_at - started_at)) AS duration_seconds
       FROM runs WHERE status = 'completed' AND finished_at IS NOT NULL
       ORDER BY finished_at DESC LIMIT 1`
    );
    lines.push('# HELP visual_qa_run_duration_seconds Duration of last completed run');
    lines.push('# TYPE visual_qa_run_duration_seconds gauge');
    lines.push(`visual_qa_run_duration_seconds ${lastRun[0]?.duration_seconds ?? 0}`);

    // --- Total baselines ---
    const { rows: [{ count: totalBaselines }] } = await fastify.db.query(
      `SELECT COUNT(*) AS count FROM baselines`
    );
    lines.push('# HELP visual_qa_baselines_total Total active baselines');
    lines.push('# TYPE visual_qa_baselines_total gauge');
    lines.push(`visual_qa_baselines_total ${totalBaselines}`);

    // --- Stale baselines (>30 days) ---
    const { rows: [{ count: staleBaselines }] } = await fastify.db.query(
      `SELECT COUNT(*) AS count FROM baselines WHERE approved_at < NOW() - INTERVAL '30 days'`
    );
    lines.push('# HELP visual_qa_stale_baselines_total Baselines older than 30 days');
    lines.push('# TYPE visual_qa_stale_baselines_total gauge');
    lines.push(`visual_qa_stale_baselines_total ${staleBaselines}`);

    reply.type('text/plain; version=0.0.4').send(lines.join('\n') + '\n');
  });
}
