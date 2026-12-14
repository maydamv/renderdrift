import { hashPassword, verifyPassword, generateToken } from '../lib/password.js';

const SESSION_DURATION_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const USERNAME_RE = /^[a-z0-9](?:[a-z0-9_-]{0,62}[a-z0-9])?$/i;

function normaliseIdentifier(raw: any): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().toLowerCase();
}

function publicUser(row: any) {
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

export default async function authRoutes(fastify) {

  // POST /auth/register — create a new user account
  fastify.post('/auth/register', async (request, reply) => {
    // Self-service sign-up can be turned off on private deployments.
    // Every registered user can see every project, so an open sign-up on a
    // public URL means an open dashboard.
    if (process.env.ALLOW_REGISTRATION === 'false') {
      return reply.code(403).send({ error: 'Registration is disabled on this instance' });
    }

    const { username, email, name, password, company, plan } = request.body || {};

    if (!username || typeof username !== 'string' || !USERNAME_RE.test(username)) {
      return reply.code(400).send({
        error: 'username must be 1–64 chars, letters/digits/-/_ and must not start or end with a separator',
      });
    }
    if (!email || typeof email !== 'string' || !email.includes('@')) {
      return reply.code(400).send({ error: 'A valid email is required' });
    }
    if (!name || typeof name !== 'string' || !name.trim()) {
      return reply.code(400).send({ error: 'name is required' });
    }
    if (!password || typeof password !== 'string' || password.length < 8) {
      return reply.code(400).send({ error: 'password must be at least 8 characters' });
    }

    const passwordHash = hashPassword(password);

    try {
      const { rows } = await fastify.db.query(
        `INSERT INTO users (username, email, name, password_hash, role, company, plan)
         VALUES ($1, $2, $3, $4, 'user', $5, $6)
         RETURNING id, username, email, name, role, company, plan`,
        [
          username.trim().toLowerCase(),
          email.trim().toLowerCase(),
          name.trim(),
          passwordHash,
          company || null,
          plan || null,
        ],
      );

      const user = rows[0];
      const token = generateToken();
      const expiresAt = new Date(Date.now() + SESSION_DURATION_MS);
      await fastify.db.query(
        `INSERT INTO user_sessions (user_id, token, expires_at) VALUES ($1, $2, $3)`,
        [user.id, token, expiresAt],
      );

      return reply.code(201).send({ user: publicUser(user), token, expiresAt });
    } catch (err: any) {
      if (err && err.code === '23505') {
        const detail = String(err.detail || '');
        if (detail.includes('username')) {
          return reply.code(409).send({ error: 'That username is already taken' });
        }
        if (detail.includes('email')) {
          return reply.code(409).send({ error: 'That email is already registered' });
        }
        return reply.code(409).send({ error: 'User already exists' });
      }
      request.log.error(err);
      return reply.code(500).send({ error: 'Failed to create user' });
    }
  });

  // POST /auth/login — exchange username-or-email + password for a token
  fastify.post('/auth/login', async (request, reply) => {
    const { identifier, password } = request.body || {};
    const id = normaliseIdentifier(identifier);
    if (!id || typeof password !== 'string' || !password) {
      return reply.code(400).send({ error: 'identifier and password are required' });
    }

    const { rows } = await fastify.db.query(
      `SELECT id, username, email, name, role, company, plan, password_hash
       FROM users
       WHERE username = $1 OR email = $1
       LIMIT 1`,
      [id],
    );

    if (rows.length === 0) {
      return reply.code(401).send({ error: 'Invalid credentials' });
    }

    const user = rows[0];
    if (!verifyPassword(password, user.password_hash)) {
      return reply.code(401).send({ error: 'Invalid credentials' });
    }

    const token = generateToken();
    const expiresAt = new Date(Date.now() + SESSION_DURATION_MS);
    await fastify.db.query(
      `INSERT INTO user_sessions (user_id, token, expires_at) VALUES ($1, $2, $3)`,
      [user.id, token, expiresAt],
    );

    return { user: publicUser(user), token, expiresAt };
  });

  // POST /auth/logout — invalidate the current session
  fastify.post('/auth/logout', async (request, reply) => {
    const header = request.headers['authorization'];
    if (typeof header !== 'string' || !header.startsWith('Bearer ')) {
      return { ok: true };
    }
    const token = header.slice('Bearer '.length).trim();
    if (token) {
      await fastify.db.query(`DELETE FROM user_sessions WHERE token = $1`, [token]);
    }
    return { ok: true };
  });

  // GET /auth/me — current user (requires bearer)
  fastify.get('/auth/me', { preHandler: [fastify.authenticate] }, async (request) => {
    return { user: request.user };
  });

  // PATCH /auth/me — update your own profile (name, company, password)
  fastify.patch('/auth/me', { preHandler: [fastify.authenticate] }, async (request, reply) => {
    const current = (request as any).user;
    const { name, company, currentPassword, newPassword } = request.body || {};

    const sets: string[] = [];
    const params: any[] = [];
    let i = 1;

    if (name !== undefined) {
      if (typeof name !== 'string' || !name.trim()) {
        return reply.code(400).send({ error: 'name cannot be empty' });
      }
      sets.push(`name = $${i++}`);
      params.push(name.trim());
    }

    if (company !== undefined) {
      sets.push(`company = $${i++}`);
      params.push(typeof company === 'string' && company.trim() ? company.trim() : null);
    }

    if (newPassword !== undefined) {
      if (typeof newPassword !== 'string' || newPassword.length < 8) {
        return reply.code(400).send({ error: 'newPassword must be at least 8 characters' });
      }
      const { rows } = await fastify.db.query(
        `SELECT password_hash FROM users WHERE id = $1`,
        [current.id],
      );
      if (rows.length === 0 || !verifyPassword(String(currentPassword || ''), rows[0].password_hash)) {
        return reply.code(400).send({ error: 'Current password is incorrect' });
      }
      sets.push(`password_hash = $${i++}`);
      params.push(hashPassword(newPassword));
    }

    if (sets.length === 0) {
      return reply.code(400).send({ error: 'Nothing to update' });
    }

    params.push(current.id);
    const { rows } = await fastify.db.query(
      `UPDATE users SET ${sets.join(', ')} WHERE id = $${i}
       RETURNING id, username, email, name, role, company, plan`,
      params,
    );
    return { user: publicUser(rows[0]) };
  });

  // GET /auth/users — list every user (admin only)
  fastify.get('/auth/users', { preHandler: [fastify.authenticate, fastify.requireAdmin] }, async () => {
    const { rows } = await fastify.db.query(
      `SELECT id, username, email, name, role, company, plan, created_at
       FROM users
       ORDER BY created_at ASC, id ASC`,
    );
    return { users: rows };
  });

  // POST /auth/users — create a teammate (admin only). Does not start a session.
  fastify.post('/auth/users', { preHandler: [fastify.authenticate, fastify.requireAdmin] }, async (request, reply) => {
    const admin = (request as any).user;
    const { username, email, name, password, role } = request.body || {};

    if (!username || typeof username !== 'string' || !USERNAME_RE.test(username)) {
      return reply.code(400).send({
        error: 'username must be 1–64 chars, letters/digits/-/_ and must not start or end with a separator',
      });
    }
    if (!email || typeof email !== 'string' || !email.includes('@')) {
      return reply.code(400).send({ error: 'A valid email is required' });
    }
    if (!name || typeof name !== 'string' || !name.trim()) {
      return reply.code(400).send({ error: 'name is required' });
    }
    if (!password || typeof password !== 'string' || password.length < 8) {
      return reply.code(400).send({ error: 'password must be at least 8 characters' });
    }
    const assignedRole = role === 'admin' ? 'admin' : 'user';

    try {
      const { rows } = await fastify.db.query(
        `INSERT INTO users (username, email, name, password_hash, role, company, plan)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING id, username, email, name, role, company, plan, created_at`,
        [
          username.trim().toLowerCase(),
          email.trim().toLowerCase(),
          name.trim(),
          hashPassword(password),
          assignedRole,
          // New teammates inherit the admin's company so they read as one team.
          admin.company || null,
          admin.plan || null,
        ],
      );
      return reply.code(201).send({ user: rows[0] });
    } catch (err: any) {
      if (err && err.code === '23505') {
        const detail = String(err.detail || '');
        if (detail.includes('username')) return reply.code(409).send({ error: 'That username is already taken' });
        if (detail.includes('email')) return reply.code(409).send({ error: 'That email is already registered' });
        return reply.code(409).send({ error: 'User already exists' });
      }
      request.log.error(err);
      return reply.code(500).send({ error: 'Failed to create user' });
    }
  });

  // PATCH /auth/users/:id — change a teammate's role or name (admin only)
  fastify.patch('/auth/users/:id', { preHandler: [fastify.authenticate, fastify.requireAdmin] }, async (request, reply) => {
    const admin = (request as any).user;
    const targetId = Number((request.params as any).id);
    if (!Number.isFinite(targetId)) {
      return reply.code(400).send({ error: 'Invalid user id' });
    }
    const { role, name } = request.body || {};

    const sets: string[] = [];
    const params: any[] = [];
    let i = 1;

    if (role !== undefined) {
      if (role !== 'admin' && role !== 'user') {
        return reply.code(400).send({ error: "role must be 'admin' or 'user'" });
      }
      if (targetId === admin.id && role !== 'admin') {
        return reply.code(400).send({ error: 'You cannot remove your own admin role' });
      }
      sets.push(`role = $${i++}`);
      params.push(role);
    }
    if (name !== undefined) {
      if (typeof name !== 'string' || !name.trim()) {
        return reply.code(400).send({ error: 'name cannot be empty' });
      }
      sets.push(`name = $${i++}`);
      params.push(name.trim());
    }
    if (sets.length === 0) {
      return reply.code(400).send({ error: 'Nothing to update' });
    }

    params.push(targetId);
    const { rows } = await fastify.db.query(
      `UPDATE users SET ${sets.join(', ')} WHERE id = $${i}
       RETURNING id, username, email, name, role, company, plan, created_at`,
      params,
    );
    if (rows.length === 0) return reply.code(404).send({ error: 'User not found' });
    return { user: rows[0] };
  });

  // DELETE /auth/users/:id — remove a teammate (admin only, never yourself)
  fastify.delete('/auth/users/:id', { preHandler: [fastify.authenticate, fastify.requireAdmin] }, async (request, reply) => {
    const admin = (request as any).user;
    const targetId = Number((request.params as any).id);
    if (!Number.isFinite(targetId)) {
      return reply.code(400).send({ error: 'Invalid user id' });
    }
    if (targetId === admin.id) {
      return reply.code(400).send({ error: 'You cannot delete your own account' });
    }
    const { rowCount } = await fastify.db.query(`DELETE FROM users WHERE id = $1`, [targetId]);
    if (rowCount === 0) return reply.code(404).send({ error: 'User not found' });
    return { ok: true };
  });
}
