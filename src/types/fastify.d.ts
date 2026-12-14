import 'fastify';
import type { Pool } from 'pg';
import type { Queue } from 'bullmq';
import type { AuthUser } from '../plugins/auth.js';

declare module 'fastify' {
  interface FastifyInstance {
    db: Pool;
    queue: Queue;
    notifier: {
      notify: (event: string, payload: unknown) => Promise<void>;
    };
    authenticate: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
    tryAuthenticate: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
    requireAdmin: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
  }
  interface FastifyRequest {
    user: AuthUser | null;
  }
}
