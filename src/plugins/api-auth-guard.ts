import crypto from 'crypto';
import fp from 'fastify-plugin';

/**
 * api-auth-guard
 *
 * Requires a valid session (Bearer token) on every /api/* route except the
 * ones needed to obtain or drop a session, and on /metrics.
 *
 * Before this guard only /api/auth/me checked the token: the UI's login
 * screen hid pages in the browser, but the JSON API answered anyone, so
 * `curl /api/projects` or `curl -X DELETE /api/baselines` worked without
 * credentials.
 *
 * Matching uses the *route pattern* (request.routeOptions.url), not the raw
 * URL, so encoded or duplicated slashes can't sneak past the check.
 *
 * Deliberately left public:
 *   - /health                  (container healthcheck)
 *   - /webhooks/*              (authenticated by DOKPLOY_WEBHOOK_SECRET)
 *   - /images/*                (loaded via <img> and linked from Slack/Linear,
 *                               which can't send a Bearer header)
 *   - the SPA bundle / index.html fallback
 */

const PUBLIC_API_ROUTES = new Set([
  '/api/auth/login',
  '/api/auth/register', // gated separately by ALLOW_REGISTRATION
  '/api/auth/logout',
]);

export function requiresAuth(routeUrl: string | undefined): boolean {
  if (!routeUrl) return false; // unmatched → 404 / SPA fallback, no data
  if (routeUrl === '/metrics') return true;
  return routeUrl.startsWith('/api/') && !PUBLIC_API_ROUTES.has(routeUrl);
}

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}

export default fp(async function apiAuthGuard(fastify) {
  const metricsToken = process.env.METRICS_TOKEN || '';

  fastify.addHook('onRequest', async (request, reply) => {
    const routeUrl = request.routeOptions?.url;
    if (!requiresAuth(routeUrl)) return;

    // Optional static token so a Prometheus scraper can read /metrics
    // without a user session.
    if (routeUrl === '/metrics' && metricsToken) {
      const header = request.headers['authorization'];
      if (typeof header === 'string' && safeEqual(header, `Bearer ${metricsToken}`)) return;
    }

    await fastify.authenticate(request, reply);
    if (reply.sent) return reply;
  });
}, { name: 'api-auth-guard' });
