import 'dotenv/config';
import path from 'path';
import { fileURLToPath } from 'url';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import sensible from '@fastify/sensible';
import fastifyStatic from '@fastify/static';
import dbPlugin from './plugins/db.js';
import queuePlugin from './plugins/queue.js';
import notifierPlugin from './plugins/notifier.js';
import authPlugin from './plugins/auth.js';
import apiAuthGuard from './plugins/api-auth-guard.js';
import healthRoutes from './routes/health.js';
import runsRoutes from './routes/runs.js';
import projectsRoutes from './routes/projects.js';
import imagesRoutes from './routes/images.js';
import webhookRoutes from './routes/webhooks.js';
import baselinesRoutes from './routes/baselines.js';
import auditRoutes from './routes/audit.js';
import metricsRoutes from './routes/metrics.js';
import authRoutes from './routes/auth.js';
import analyticsRoutes from './routes/analytics.js';
import dashboardRoutes from './routes/dashboard.js';
import { seedAdmin } from './lib/seed-admin.js';
import { reconcileBaselines } from './lib/reconcile-baselines.js';
import { applyMigrations } from '../db/migrate.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fastify = Fastify({ logger: true });

async function start() {
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL is not set. Refusing to start.');
  }

  // Plugins
  await fastify.register(cors);
  await fastify.register(sensible);
  await fastify.register(dbPlugin);

  // Migrations are run inline against the shared pool so failures land in
  // the Fastify log instead of crashing a child npx process with no context.
  fastify.log.info('[migrate] checking schema');
  try {
    await applyMigrations(fastify.db, fastify.log);
  } catch (err: any) {
    fastify.log.error(`[migrate] failed: ${err.message || err}`);
    throw err;
  }

  await fastify.register(queuePlugin);
  await fastify.register(notifierPlugin);
  await fastify.register(authPlugin);
  // Every /api/* route (except login/register/logout) and /metrics now
  // require a session. Must be registered before the routes.
  await fastify.register(apiAuthGuard);

  // Seed the admin user once the DB plugin is up.
  try {
    await seedAdmin(fastify.db, fastify.log);
  } catch (err: any) {
    fastify.log.error(`[seed] admin seeding failed: ${err.message || err}`);
    // Non-fatal — the server still works, the admin user just won't exist.
  }

  // Backfill any baselines that exist on disk but were never registered in
  // the DB (orphans from before the worker auto-inserted on 'new' captures).
  try {
    await reconcileBaselines(fastify.db, fastify.log);
  } catch (err: any) {
    fastify.log.error(`[reconcile] baseline reconciliation failed: ${err.message || err}`);
  }

  // Routes
  await fastify.register(healthRoutes);
  await fastify.register(metricsRoutes);
  // The runs API is mounted under /api so direct browser links like
  // /runs/:id (used in Telegram alerts) fall through to the SPA instead
  // of hitting the JSON endpoint and returning 401.
  await fastify.register(authRoutes, { prefix: '/api' });
  await fastify.register(projectsRoutes, { prefix: '/api' });
  await fastify.register(runsRoutes, { prefix: '/api' });
  await fastify.register(imagesRoutes);
  // Deploy webhooks authenticate with DOKPLOY_WEBHOOK_SECRET.
  await fastify.register(webhookRoutes);
  await fastify.register(baselinesRoutes, { prefix: '/api' });
  await fastify.register(auditRoutes, { prefix: '/api' });
  await fastify.register(analyticsRoutes, { prefix: '/api' });
  await fastify.register(dashboardRoutes, { prefix: '/api' });

  // Serve React UI (built files)
  const uiPath = path.join(__dirname, '..', 'dist-ui');
  await fastify.register(fastifyStatic, {
    root: uiPath,
    prefix: '/',
    // Resolve files per request (not a startup snapshot) so a rebuilt UI
    // bundle is served without restarting the API. Missing files fall
    // through to the not-found handler below (SPA fallback).
    wildcard: true,
  });

  // SPA fallback: any non-API route serves index.html so react-router
  // can handle the deep link client-side.
  fastify.setNotFoundHandler((request, reply) => {
    if (
      request.url.startsWith('/api/') ||
      request.url.startsWith('/images/') ||
      request.url.startsWith('/assets/') ||
      request.url.startsWith('/health') ||
      request.url.startsWith('/webhooks/') ||
      request.url.startsWith('/metrics')
    ) {
      reply.code(404).send({ error: 'Not found' });
    } else {
      reply.sendFile('index.html', uiPath);
    }
  });

  const port = parseInt(process.env.PORT || '3050', 10);
  const host = process.env.HOST || '0.0.0.0';

  await fastify.listen({ port, host });
}

start().catch((err) => {
  console.error(err);
  process.exit(1);
});
