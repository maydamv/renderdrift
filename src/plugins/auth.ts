import fp from 'fastify-plugin';

const SESSION_TOUCH_THRESHOLD_MS = 5 * 60 * 1000;

export interface AuthUser {
  id: number;
  username: string;
  email: string;
  name: string;
  role: 'admin' | 'user';
  company: string | null;
  plan: string | null;
}

export default fp(async function authPlugin(fastify) {
  fastify.decorateRequest('user', null);

  async function resolveUser(token: string): Promise<AuthUser | null> {
    if (!token) return null;
    const { rows } = await fastify.db.query(
      `SELECT s.id AS session_id, s.last_seen_at, s.expires_at,
              u.id, u.username, u.email, u.name, u.role, u.company, u.plan
       FROM user_sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token = $1 AND s.expires_at > NOW()`,
      [token],
    );
    if (rows.length === 0) return null;

    const row = rows[0];

    // Touch the session at most every 5 minutes to avoid hot-write storms.
    const lastSeen = row.last_seen_at ? new Date(row.last_seen_at).getTime() : 0;
    if (Date.now() - lastSeen > SESSION_TOUCH_THRESHOLD_MS) {
      fastify.db
        .query(`UPDATE user_sessions SET last_seen_at = NOW() WHERE id = $1`, [row.session_id])
        .catch(() => { /* non-fatal */ });
    }

    return {
      id: row.id,
      username: row.username,
      email: row.email,
      name: row.name,
      role: row.role,
      company: row.company,
      plan: row.plan,
    };
  }

  // Optional auth — attaches request.user if a valid token is present, never rejects.
  fastify.decorate('tryAuthenticate', async function (request) {
    const header = request.headers['authorization'];
    if (typeof header !== 'string' || !header.startsWith('Bearer ')) return;
    const token = header.slice('Bearer '.length).trim();
    const user = await resolveUser(token);
    if (user) (request as any).user = user;
  });

  // Strict auth — replies 401 if no valid token.
  fastify.decorate('authenticate', async function (request, reply) {
    const header = request.headers['authorization'];
    if (typeof header !== 'string' || !header.startsWith('Bearer ')) {
      return reply.code(401).send({ error: 'Authentication required' });
    }
    const token = header.slice('Bearer '.length).trim();
    const user = await resolveUser(token);
    if (!user) {
      return reply.code(401).send({ error: 'Invalid or expired session' });
    }
    (request as any).user = user;
  });

  // Admin-only.
  fastify.decorate('requireAdmin', async function (request, reply) {
    const user = (request as any).user as AuthUser | null;
    if (!user) {
      return reply.code(401).send({ error: 'Authentication required' });
    }
    if (user.role !== 'admin') {
      return reply.code(403).send({ error: 'Admin access required' });
    }
  });
});
