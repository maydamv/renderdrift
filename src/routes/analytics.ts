function parseProjectId(value: any): number | null {
  if (value == null || value === '') return null;
  const n = parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function clampDays(value: any, defaultDays = 14, max = 90): number {
  const n = parseInt(value, 10);
  if (!Number.isFinite(n) || n <= 0) return defaultDays;
  return Math.min(n, max);
}

export default async function analyticsRoutes(fastify) {

  // GET /analytics?project_id=...&days=14
  //
  // Server-side aggregation that powers the Analytics page. Returns:
  //   - kpis: totals, pass/error rates, avg duration, current running, audit total
  //   - statusBreakdown, modeBreakdown, triggerBreakdown: counts per category
  //   - pageOutcomes: auto_ok / approved / rejected / pending sums across all runs
  //   - runsPerDay: histogram for the requested window
  //   - baselines: total, stale (>30d), very_stale (>90d)
  fastify.get('/analytics', async (request, reply) => {
    const projectId = parseProjectId((request.query as any).project_id);
    if (!projectId) return reply.code(400).send({ error: 'project_id query param is required' });

    const days = clampDays((request.query as any).days);

    const [
      kpisRes,
      statusRes,
      modeRes,
      triggerRes,
      pageOutcomesRes,
      perDayRes,
      baselinesRes,
      auditRes,
    ] = await Promise.all([
      fastify.db.query(
        `SELECT
            COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE status = 'completed')::int AS completed,
            COUNT(*) FILTER (WHERE status = 'error')::int AS errored,
            COUNT(*) FILTER (WHERE status = 'cancelled')::int AS cancelled,
            COUNT(*) FILTER (WHERE status IN ('running','queued'))::int AS running,
            AVG(EXTRACT(EPOCH FROM (finished_at - started_at)))
              FILTER (WHERE status = 'completed' AND finished_at IS NOT NULL) AS avg_duration_sec
         FROM runs WHERE project_id = $1`,
        [projectId],
      ),
      fastify.db.query(
        `SELECT status, COUNT(*)::int AS count
         FROM runs WHERE project_id = $1 GROUP BY status`,
        [projectId],
      ),
      fastify.db.query(
        `SELECT COALESCE(mode, 'unknown') AS mode, COUNT(*)::int AS count
         FROM runs WHERE project_id = $1 GROUP BY mode`,
        [projectId],
      ),
      fastify.db.query(
        `SELECT trigger, COUNT(*)::int AS count
         FROM runs WHERE project_id = $1 GROUP BY trigger`,
        [projectId],
      ),
      fastify.db.query(
        `SELECT
            COUNT(*) FILTER (WHERE pr.status = 'auto_ok')::int AS auto_ok,
            COUNT(*) FILTER (WHERE pr.status = 'approved')::int AS approved,
            COUNT(*) FILTER (WHERE pr.status = 'rejected')::int AS rejected,
            COUNT(*) FILTER (WHERE pr.status = 'pending')::int AS pending,
            COUNT(*) FILTER (WHERE pr.status = 'new')::int AS new,
            COUNT(*) FILTER (WHERE pr.status = 'error')::int AS error
         FROM page_results pr
         JOIN runs r ON r.id = pr.run_id
         WHERE r.project_id = $1`,
        [projectId],
      ),
      fastify.db.query(
        `WITH series AS (
            SELECT generate_series(
              date_trunc('day', NOW()) - ($2::int - 1) * INTERVAL '1 day',
              date_trunc('day', NOW()),
              INTERVAL '1 day'
            )::date AS day
         )
         SELECT s.day, COALESCE(r.cnt, 0)::int AS count
         FROM series s
         LEFT JOIN (
            SELECT date_trunc('day', started_at)::date AS day, COUNT(*) AS cnt
            FROM runs
            WHERE project_id = $1
              AND started_at >= NOW() - ($2::int - 1) * INTERVAL '1 day'
            GROUP BY 1
         ) r ON r.day = s.day
         ORDER BY s.day ASC`,
        [projectId, days],
      ),
      fastify.db.query(
        `SELECT
            COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE approved_at < NOW() - INTERVAL '30 days')::int AS stale,
            COUNT(*) FILTER (WHERE approved_at < NOW() - INTERVAL '90 days')::int AS very_stale
         FROM baselines WHERE project_id = $1`,
        [projectId],
      ),
      fastify.db.query(
        `SELECT COUNT(*)::int AS total
         FROM approvals a
         JOIN page_results pr ON pr.id = a.page_result_id
         JOIN runs r ON r.id = pr.run_id
         WHERE r.project_id = $1`,
        [projectId],
      ),
    ]);

    const k = kpisRes.rows[0];
    const passRate = k.total > 0 ? Math.round((k.completed / k.total) * 100) : 0;
    const errorRate = k.total > 0 ? Math.round((k.errored / k.total) * 100) : 0;

    return {
      window_days: days,
      kpis: {
        total_runs: k.total,
        completed: k.completed,
        errored: k.errored,
        cancelled: k.cancelled,
        running: k.running,
        pass_rate: passRate,
        error_rate: errorRate,
        avg_duration_sec: k.avg_duration_sec != null ? Number(k.avg_duration_sec) : 0,
        audit_total: auditRes.rows[0]?.total ?? 0,
      },
      statusBreakdown: statusRes.rows,
      modeBreakdown: modeRes.rows,
      triggerBreakdown: triggerRes.rows,
      pageOutcomes: pageOutcomesRes.rows[0],
      runsPerDay: perDayRes.rows.map((r: any) => ({
        day: r.day,
        count: r.count,
      })),
      baselines: baselinesRes.rows[0],
    };
  });
}
