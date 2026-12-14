import type { Pool } from 'pg';
import { hashPassword } from './password.js';

const ADMIN_USERNAME = (process.env.ADMIN_USERNAME || 'admin').trim().toLowerCase();
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'Admin1234*';
const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || 'admin@example.com').trim().toLowerCase();
const ADMIN_NAME = process.env.ADMIN_NAME || 'Admin';

export async function seedAdmin(db: Pool, log: { info: (msg: string) => void } = console) {
  const { rows } = await db.query(
    `SELECT id, email, name FROM users WHERE username = $1 LIMIT 1`,
    [ADMIN_USERNAME],
  );

  if (rows.length === 0) {
    await db.query(
      `INSERT INTO users (username, email, name, password_hash, role)
       VALUES ($1, $2, $3, $4, 'admin')`,
      [ADMIN_USERNAME, ADMIN_EMAIL, ADMIN_NAME, hashPassword(ADMIN_PASSWORD)],
    );
    log.info(`[seed] admin user "${ADMIN_USERNAME}" provisioned (${ADMIN_EMAIL})`);
    return;
  }

  const existing = rows[0];
  if (existing.email !== ADMIN_EMAIL || existing.name !== ADMIN_NAME) {
    await db.query(
      `UPDATE users SET email = $1, name = $2 WHERE id = $3`,
      [ADMIN_EMAIL, ADMIN_NAME, existing.id],
    );
    log.info(`[seed] admin user "${ADMIN_USERNAME}" reconciled (email/name updated)`);
    return;
  }

  log.info(`[seed] admin user "${ADMIN_USERNAME}" already present, skipping`);
}
