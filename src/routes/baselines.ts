import fs from 'fs';
import path from 'path';

const BASELINES_DIR = path.resolve('baselines');

function toImageUrl(absPath) {
  if (!absPath) return null;
  const rel = path.relative(BASELINES_DIR, absPath).replace(/\\/g, '/');
  return `/images/baselines/${rel}`;
}

function parseProjectId(value) {
  if (value == null || value === '') return null;
  const n = parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export default async function baselinesRoutes(fastify) {

  // GET /baselines?project_id=... — list baselines for a project
  fastify.get('/baselines', async (request, reply) => {
    const projectId = parseProjectId(request.query.project_id);
    if (!projectId) return reply.code(400).send({ error: 'project_id query param is required' });

    const search = request.query.search || '';
    const sortBy = request.query.sort || 'path';
    const order = request.query.order === 'desc' ? 'DESC' : 'ASC';

    const allowedSorts = ['path', 'viewport', 'approved_by', 'approved_at', 'age_days'];
    const sortCol = allowedSorts.includes(sortBy)
      ? (sortBy === 'age_days' ? 'approved_at' : sortBy)
      : 'path';
    const sortOrder = sortBy === 'age_days' ? (order === 'ASC' ? 'DESC' : 'ASC') : order;

    const params: any[] = [projectId];
    let where = `WHERE project_id = $1`;
    if (search) {
      params.push(`%${search}%`);
      where += ` AND path ILIKE $${params.length}`;
    }

    const { rows } = await fastify.db.query(
      `SELECT id, project_id, path, viewport, current_image_path, approved_by, approved_at,
              source_run_id, created_at,
              EXTRACT(DAY FROM NOW() - approved_at)::int AS age_days
       FROM baselines
       ${where}
       ORDER BY ${sortCol} ${sortOrder} NULLS LAST, path ASC`,
      params,
    );

    const baselines = rows.map(b => ({
      ...b,
      image_url: toImageUrl(b.current_image_path),
    }));
    return { baselines, total: baselines.length };
  });

  // DELETE /baselines/:id — force re-baseline
  fastify.delete('/baselines/:id', async (request, reply) => {
    const { id } = request.params;

    const { rows } = await fastify.db.query(
      `SELECT id, path, viewport, current_image_path FROM baselines WHERE id = $1`,
      [id],
    );

    if (rows.length === 0) {
      return reply.code(404).send({ error: 'Baseline not found' });
    }

    const baseline = rows[0];

    if (baseline.current_image_path) {
      try { fs.unlinkSync(baseline.current_image_path); } catch { /* already gone */ }
    }

    await fastify.db.query(`DELETE FROM baselines WHERE id = $1`, [id]);

    return { message: 'Baseline deleted', path: baseline.path, viewport: baseline.viewport };
  });

  // DELETE /baselines?project_id=... — delete ALL baselines for a project
  fastify.delete('/baselines', async (request, reply) => {
    const projectId = parseProjectId(request.query.project_id);
    if (!projectId) return reply.code(400).send({ error: 'project_id query param is required' });

    const { rows } = await fastify.db.query(
      `SELECT current_image_path FROM baselines
       WHERE project_id = $1 AND current_image_path IS NOT NULL`,
      [projectId],
    );

    for (const row of rows) {
      try { fs.unlinkSync(row.current_image_path); } catch { /* ok */ }
    }

    const { rowCount } = await fastify.db.query(
      `DELETE FROM baselines WHERE project_id = $1`,
      [projectId],
    );

    return { message: `All baselines deleted (${rowCount} removed). Next run will recapture everything as new.` };
  });
}
