import { readFileSync, readdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import pg from 'pg';
import type { Pool } from 'pg';

const { Pool: PgPool } = pg;
const __dirname = dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = join(__dirname, 'migrations');

/**
 * Apply pending migrations against the given pool. Idempotent — applied
 * names are tracked in the `_migrations` table.
 */
export async function applyMigrations(pool: Pool, log: { info: (m: string) => void; error: (m: string) => void } = console) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS _migrations (
      id SERIAL PRIMARY KEY,
      name VARCHAR(255) NOT NULL UNIQUE,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  const files = readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort();
  const { rows: applied } = await pool.query('SELECT name FROM _migrations');
  const appliedSet = new Set(applied.map((r) => r.name));

  let appliedCount = 0;
  for (const file of files) {
    if (appliedSet.has(file)) continue;

    const sql = readFileSync(join(MIGRATIONS_DIR, file), 'utf8');
    log.info(`[migrate] applying ${file}`);

    await pool.query('BEGIN');
    try {
      await pool.query(sql);
      await pool.query('INSERT INTO _migrations (name) VALUES ($1)', [file]);
      await pool.query('COMMIT');
      appliedCount++;
    } catch (err: any) {
      await pool.query('ROLLBACK');
      throw new Error(`Migration ${file} failed: ${err.message || err}`);
    }
  }

  if (appliedCount === 0) {
    log.info('[migrate] schema already up to date');
  } else {
    log.info(`[migrate] applied ${appliedCount} migration${appliedCount === 1 ? '' : 's'}`);
  }
}

// CLI entry: `npm run migrate` or `npx tsx db/migrate.ts`
const isDirectInvocation = process.argv[1] && process.argv[1].endsWith('migrate.ts');
if (isDirectInvocation) {
  const pool = new PgPool({ connectionString: process.env.DATABASE_URL });
  try {
    await applyMigrations(pool);
  } catch (err: any) {
    console.error(err.message || err);
    await pool.end();
    process.exit(1);
  }
  await pool.end();
}
