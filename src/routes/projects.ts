import path from 'path';
import { discoverPages, extractCategories } from '../crawler.js';
import { deleteProjectBaselines } from '../baseline-store.js';
import { assertPublicUrl } from '../lib/ssrf-guard.js';

// Categories rarely change, but the sitemap fetch is slow — cache per
// project for 10 minutes so opening the Specific Run dropdown is instant.
const CATEGORIES_TTL_MS = 10 * 60 * 1000;
const categoriesCache = new Map();

const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;

function slugify(name) {
  return String(name)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

function normaliseUrl(value, { allowEmpty = false } = {}) {
  if (allowEmpty && (value == null || value === '')) return null;
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error('URL is required');
  }
  const trimmed = value.trim().replace(/\/$/, '');
  // new URL throws on malformed input; let the caller turn that into a 400.
  // We don't await assertPublicUrl here — that's an I/O step, done in the
  // route handler so we can return a 4xx with the failure reason.
  // eslint-disable-next-line no-new
  new URL(trimmed);
  return trimmed;
}

function parsePathArray(value) {
  if (value == null) return null;
  if (Array.isArray(value)) {
    return value.map((p) => String(p).trim()).filter(Boolean);
  }
  if (typeof value === 'string') {
    return value.split(/\r?\n/).map((p) => p.trim()).filter(Boolean);
  }
  throw new Error('quick_paths/static_paths must be an array or newline-separated string');
}

export default async function projectsRoutes(fastify) {

  // POST /projects — create a new project
  fastify.post('/projects', async (request, reply) => {
    const { name, base_url, sitemap_url, slug: providedSlug } = request.body || {};

    if (!name || typeof name !== 'string' || !name.trim()) {
      return reply.code(400).send({ error: 'name is required' });
    }

    let baseUrl, sitemapUrl;
    try {
      baseUrl = normaliseUrl(base_url);
      sitemapUrl = normaliseUrl(sitemap_url, { allowEmpty: true });
    } catch (err) {
      return reply.code(400).send({ error: err.message });
    }

    try {
      await assertPublicUrl(baseUrl);
      if (sitemapUrl) await assertPublicUrl(sitemapUrl);
    } catch (err) {
      return reply.code(400).send({ error: err.message });
    }

    const slug = providedSlug ? slugify(providedSlug) : slugify(name);
    if (!SLUG_RE.test(slug)) {
      return reply.code(400).send({ error: 'name must produce a url-safe slug (a-z, 0-9, -)' });
    }

    try {
      const { rows } = await fastify.db.query(
        `INSERT INTO projects (slug, name, base_url, sitemap_url)
         VALUES ($1, $2, $3, $4)
         RETURNING id, slug, name, base_url, sitemap_url, quick_paths, static_paths,
                   cron_quick, cron_full, created_at`,
        [slug, name.trim(), baseUrl, sitemapUrl],
      );
      return reply.code(201).send(rows[0]);
    } catch (err) {
      if (err.code === '23505') {
        return reply.code(409).send({ error: `A project with slug "${slug}" already exists` });
      }
      throw err;
    }
  });

  // GET /projects — list all projects with light counts
  fastify.get('/projects', async () => {
    const { rows } = await fastify.db.query(
      `SELECT p.id, p.slug, p.name, p.base_url, p.sitemap_url, p.quick_paths, p.static_paths,
              p.cron_quick, p.cron_full, p.created_at,
              COUNT(r.id) FILTER (WHERE r.status IN ('queued', 'running')) AS active_runs,
              COUNT(r.id)                                                  AS total_runs
       FROM projects p
       LEFT JOIN runs r ON r.project_id = p.id
       GROUP BY p.id
       ORDER BY p.created_at ASC`,
    );
    return { projects: rows };
  });

  // GET /projects/:id — single project detail
  fastify.get('/projects/:id', async (request, reply) => {
    const { id } = request.params;
    const { rows } = await fastify.db.query(
      `SELECT id, slug, name, base_url, sitemap_url, quick_paths, static_paths,
              cron_quick, cron_full, created_at
       FROM projects WHERE id = $1`,
      [id],
    );
    if (rows.length === 0) return reply.code(404).send({ error: 'Project not found' });
    return rows[0];
  });

  // PATCH /projects/:id — edit name, sitemap_url, quick_paths, static_paths, crons
  fastify.patch('/projects/:id', async (request, reply) => {
    const { id } = request.params;
    const body = request.body || {};

    const updates = [];
    const params = [];

    if (body.name != null) {
      if (typeof body.name !== 'string' || !body.name.trim()) {
        return reply.code(400).send({ error: 'name must be a non-empty string' });
      }
      params.push(body.name.trim());
      updates.push(`name = $${params.length}`);
    }

    if (body.sitemap_url !== undefined) {
      let sitemapUrl;
      try { sitemapUrl = normaliseUrl(body.sitemap_url, { allowEmpty: true }); }
      catch (err) { return reply.code(400).send({ error: err.message }); }
      if (sitemapUrl) {
        try { await assertPublicUrl(sitemapUrl); }
        catch (err) { return reply.code(400).send({ error: err.message }); }
      }
      params.push(sitemapUrl);
      updates.push(`sitemap_url = $${params.length}`);
    }

    if (body.base_url !== undefined) {
      let baseUrl;
      try { baseUrl = normaliseUrl(body.base_url); }
      catch (err) { return reply.code(400).send({ error: err.message }); }
      try { await assertPublicUrl(baseUrl); }
      catch (err) { return reply.code(400).send({ error: err.message }); }
      params.push(baseUrl);
      updates.push(`base_url = $${params.length}`);
    }

    for (const field of ['quick_paths', 'static_paths']) {
      if (body[field] !== undefined) {
        let arr;
        try { arr = parsePathArray(body[field]); }
        catch (err) { return reply.code(400).send({ error: err.message }); }
        params.push(arr);
        updates.push(`${field} = $${params.length}`);
      }
    }

    for (const field of ['cron_quick', 'cron_full']) {
      if (body[field] !== undefined) {
        const v = body[field] === '' ? null : body[field];
        if (v != null && typeof v !== 'string') {
          return reply.code(400).send({ error: `${field} must be a cron expression string or null` });
        }
        params.push(v);
        updates.push(`${field} = $${params.length}`);
      }
    }

    if (updates.length === 0) {
      return reply.code(400).send({ error: 'no fields to update' });
    }

    params.push(id);
    const { rows } = await fastify.db.query(
      `UPDATE projects SET ${updates.join(', ')}
       WHERE id = $${params.length}
       RETURNING id, slug, name, base_url, sitemap_url, quick_paths, static_paths,
                 cron_quick, cron_full, created_at`,
      params,
    );
    if (rows.length === 0) return reply.code(404).send({ error: 'Project not found' });
    return rows[0];
  });

  // DELETE /projects/:id — cascade-deletes runs/baselines + wipes baseline files
  fastify.delete('/projects/:id', async (request, reply) => {
    const { id } = request.params;
    const { rows } = await fastify.db.query(
      `SELECT slug FROM projects WHERE id = $1`,
      [id],
    );
    if (rows.length === 0) return reply.code(404).send({ error: 'Project not found' });

    const slug = rows[0].slug;
    await fastify.db.query(`DELETE FROM projects WHERE id = $1`, [id]);

    const baselineDir = process.env.BASELINE_DIR || path.resolve('baselines');
    try { deleteProjectBaselines(baselineDir, slug); } catch (err) {
      request.log.warn({ err, slug }, '[projects] failed to delete baseline files');
    }

    return { message: 'Project deleted', id: parseInt(id, 10), slug };
  });

  // POST /projects/:id/discover — preview discovered pages without saving
  fastify.post('/projects/:id/discover', async (request, reply) => {
    const { id } = request.params;
    const { rows } = await fastify.db.query(
      `SELECT base_url, sitemap_url, static_paths FROM projects WHERE id = $1`,
      [id],
    );
    if (rows.length === 0) return reply.code(404).send({ error: 'Project not found' });
    const project = rows[0];

    try {
      const { allPaths, sitemapUrl } = await discoverPages({
        baseUrl: project.base_url,
        sitemapUrl: project.sitemap_url,
        staticPaths: project.static_paths,
      });
      return {
        count: allPaths.length,
        samplePaths: allPaths.slice(0, 25),
        sitemapUrl,
      };
    } catch (err) {
      return reply.code(400).send({ error: err.message });
    }
  });

  // GET /projects/:id/sitemap/categories — categories cache, per project
  fastify.get('/projects/:id/sitemap/categories', async (request, reply) => {
    const { id } = request.params;
    const refresh = request.query.refresh === '1';

    const { rows } = await fastify.db.query(
      `SELECT base_url, sitemap_url, static_paths FROM projects WHERE id = $1`,
      [id],
    );
    if (rows.length === 0) return reply.code(404).send({ error: 'Project not found' });
    const project = rows[0];

    const cached = categoriesCache.get(id);
    if (!refresh && cached && Date.now() - cached.fetchedAt < CATEGORIES_TTL_MS) {
      return { categories: cached.data, cached: true };
    }

    try {
      const { allPaths } = await discoverPages({
        baseUrl: project.base_url,
        sitemapUrl: project.sitemap_url,
        staticPaths: project.static_paths,
      });
      const categories = extractCategories(allPaths);
      categoriesCache.set(id, { data: categories, fetchedAt: Date.now() });
      return { categories, cached: false };
    } catch (err) {
      return reply.code(400).send({ error: err.message });
    }
  });
}
