function parseProjectId(value: any): number | null {
  if (value == null || value === '') return null;
  const n = parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export default async function dashboardRoutes(fastify) {

  // GET /dashboard/summary?project_id=...
  //
  // One-shot endpoint that collapses the 4–5 calls the React Dashboard
  // makes on first render. Returns counts for runs, projects, baselines
  // and audit, plus pending-review work outstanding on the project.
  fastify.get('/dashboard/summary', async (request) => {
    const projectId = parseProjectId((request.query as any).project_id);

    const [{ rows: projectCountRows }] = await Promise.all([
      fastify.db.query(`SELECT COUNT(*)::int AS count FROM projects`),
    ]);
    const totalProjects = projectCountRows[0]?.count ?? 0;

    if (!projectId) {
      return {
        project_id: null,
        projects: { total: totalProjects },
        runs: { total: 0, running: 0, queued: 0, pending_review: 0 },
        baselines: { total: 0, stale: 0 },
        audit: { total: 0 },
      };
    }

    const [runsRes, pendingRes, baselinesRes, auditRes] = await Promise.all([
      fastify.db.query(
        `SELECT
            COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE status = 'running')::int  AS running,
            COUNT(*) FILTER (WHERE status = 'queued')::int   AS queued
         FROM runs WHERE project_id = $1`,
        [projectId],
      ),
      fastify.db.query(
        `SELECT COUNT(*)::int AS pending_review
         FROM page_results pr
         JOIN runs r ON r.id = pr.run_id
         WHERE r.project_id = $1 AND pr.status = 'pending'`,
        [projectId],
      ),
      fastify.db.query(
        `SELECT
            COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE approved_at < NOW() - INTERVAL '30 days')::int AS stale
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

    return {
      project_id: projectId,
      projects: { total: totalProjects },
      runs: {
        total: runsRes.rows[0]?.total ?? 0,
        running: runsRes.rows[0]?.running ?? 0,
        queued: runsRes.rows[0]?.queued ?? 0,
        pending_review: pendingRes.rows[0]?.pending_review ?? 0,
      },
      baselines: {
        total: baselinesRes.rows[0]?.total ?? 0,
        stale: baselinesRes.rows[0]?.stale ?? 0,
      },
      audit: { total: auditRes.rows[0]?.total ?? 0 },
    };
  });
}
