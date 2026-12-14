function parseProjectId(value) {
  if (value == null || value === '') return null;
  const n = parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export default async function auditRoutes(fastify) {

  // GET /audit?project_id=... — paginated approve/reject history.
  // Optional filters:
  //   ?action=approve|reject   exact match on the audit action
  //   ?path=<substring>        case-insensitive substring match on pr.path
  fastify.get('/audit', async (request, reply) => {
    const projectId = parseProjectId(request.query.project_id);
    if (!projectId) return reply.code(400).send({ error: 'project_id query param is required' });

    const limit = Math.min(parseInt(request.query.limit || '50', 10), 200);
    const offset = parseInt(request.query.offset || '0', 10);

    const action = request.query.action;
    const hasAction = action === 'approve' || action === 'reject';

    const rawPath = typeof request.query.path === 'string' ? request.query.path.trim() : '';
    const hasPath = rawPath.length > 0;
    const pathLike = hasPath ? `%${rawPath}%` : null;

    // params: $1=projectId, $2=limit, $3=offset, then optional action/path
    const listParams: any[] = [projectId, limit, offset];
    const listConditions = [`r.project_id = $1`];
    if (hasAction) {
      listParams.push(action);
      listConditions.push(`a.action = $${listParams.length}::text`);
    }
    if (hasPath) {
      listParams.push(pathLike);
      listConditions.push(`pr.path ILIKE $${listParams.length}`);
    }
    const listWhere = `WHERE ${listConditions.join(' AND ')}`;

    const countParams: any[] = [projectId];
    const countConditions = [`r.project_id = $1`];
    if (hasAction) {
      countParams.push(action);
      countConditions.push(`a.action = $${countParams.length}::text`);
    }
    if (hasPath) {
      countParams.push(pathLike);
      countConditions.push(`pr.path ILIKE $${countParams.length}`);
    }
    const countWhere = `WHERE ${countConditions.join(' AND ')}`;

    const [{ rows }, { rows: countRows }] = await Promise.all([
      fastify.db.query(
        `SELECT a.id, a.action, a.reviewer, a.reason, a.created_at,
                pr.path, pr.viewport, pr.run_id
         FROM approvals a
         JOIN page_results pr ON pr.id = a.page_result_id
         JOIN runs r ON r.id = pr.run_id
         ${listWhere}
         ORDER BY a.created_at DESC
         LIMIT $2 OFFSET $3`,
        listParams,
      ),
      fastify.db.query(
        `SELECT COUNT(*) FROM approvals a
         JOIN page_results pr ON pr.id = a.page_result_id
         JOIN runs r ON r.id = pr.run_id
         ${countWhere}`,
        countParams,
      ),
    ]);

    return { entries: rows, total: parseInt(countRows[0].count, 10), limit, offset };
  });
}
