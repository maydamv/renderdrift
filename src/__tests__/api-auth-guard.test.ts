import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import apiAuthGuard, { requiresAuth } from '../plugins/api-auth-guard.js';

describe('requiresAuth', () => {
  it('gates data API routes and /metrics', () => {
    assert.equal(requiresAuth('/api/projects'), true);
    assert.equal(requiresAuth('/api/runs/:id'), true);
    assert.equal(requiresAuth('/api/auth/me'), true);
    assert.equal(requiresAuth('/metrics'), true);
  });

  it('leaves session endpoints, health, webhooks, images and the SPA public', () => {
    assert.equal(requiresAuth('/api/auth/login'), false);
    assert.equal(requiresAuth('/api/auth/register'), false);
    assert.equal(requiresAuth('/api/auth/logout'), false);
    assert.equal(requiresAuth('/health'), false);
    assert.equal(requiresAuth('/webhooks/dokploy/:projectSlug'), false);
    assert.equal(requiresAuth('/images/output/*'), false);
    assert.equal(requiresAuth('/*'), false);
    assert.equal(requiresAuth(undefined), false);
  });
});

describe('api-auth-guard hook', () => {
  const app = Fastify();
  const ok = async () => ({ ok: true });

  before(async () => {
    process.env.METRICS_TOKEN = 'scrape-secret';
    // Stand-in for the real auth plugin: accepts one fixed token.
    app.decorate('authenticate', async (request: any, reply: any) => {
      if (request.headers.authorization !== 'Bearer good') {
        return reply.code(401).send({ error: 'Authentication required' });
      }
    });
    await app.register(apiAuthGuard);
    app.get('/api/projects', ok);
    app.delete('/api/baselines', ok);
    app.post('/api/auth/login', ok);
    app.get('/metrics', ok);
    app.get('/health', ok);
    app.post('/webhooks/dokploy/:projectSlug', ok);
    await app.ready();
  });

  after(async () => {
    delete process.env.METRICS_TOKEN;
    await app.close();
  });

  const hit = (method: any, url: string, token?: string) =>
    app.inject({ method, url, headers: token ? { authorization: `Bearer ${token}` } : {} });

  it('rejects data routes without a token', async () => {
    assert.equal((await hit('GET', '/api/projects')).statusCode, 401);
    assert.equal((await hit('DELETE', '/api/baselines')).statusCode, 401);
    assert.equal((await hit('GET', '/api/projects', 'bad')).statusCode, 401);
  });

  it('rejects encoded / doubled-slash variants', async () => {
    assert.equal((await hit('GET', '/api//projects')).statusCode !== 200, true);
    assert.equal((await hit('GET', '/%61pi/projects')).statusCode !== 200, true);
  });

  it('allows data routes with a valid session', async () => {
    assert.equal((await hit('GET', '/api/projects', 'good')).statusCode, 200);
  });

  it('keeps login, health and webhooks reachable', async () => {
    assert.equal((await hit('POST', '/api/auth/login')).statusCode, 200);
    assert.equal((await hit('GET', '/health')).statusCode, 200);
    assert.equal((await hit('POST', '/webhooks/dokploy/x')).statusCode, 200);
  });

  it('accepts METRICS_TOKEN or a session on /metrics', async () => {
    assert.equal((await hit('GET', '/metrics')).statusCode, 401);
    assert.equal((await hit('GET', '/metrics', 'scrape-secret')).statusCode, 200);
    assert.equal((await hit('GET', '/metrics', 'good')).statusCode, 200);
  });
});
