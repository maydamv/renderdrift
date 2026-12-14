import fs from 'fs';
import type { Pool } from 'pg';

/**
 * Backfill missing `baselines` rows for page_results that captured a baseline
 * to disk but were never inserted into the table (i.e. ran before the worker
 * started auto-inserting on 'new'). Idempotent.
 */
export async function reconcileBaselines(db: Pool, log: { info: (m: string) => void; warn?: (m: string) => void } = console) {
  const { rows } = await db.query(
    `SELECT pr.path, pr.viewport, pr.baseline_path, pr.run_id, r.project_id
     FROM page_results pr
     JOIN runs r ON r.id = pr.run_id
     WHERE pr.status = 'new'
       AND pr.baseline_path IS NOT NULL
       AND NOT EXISTS (
         SELECT 1 FROM baselines b
         WHERE b.project_id = r.project_id
           AND b.path = pr.path
           AND b.viewport = pr.viewport
       )`,
  );

  if (rows.length === 0) {
    log.info('[reconcile] no orphaned baselines to backfill');
    return;
  }

  let backfilled = 0;
  let skippedMissingFile = 0;
  for (const row of rows) {
    if (!fs.existsSync(row.baseline_path)) {
      skippedMissingFile++;
      continue;
    }
    await db.query(
      `INSERT INTO baselines
       (project_id, path, viewport, current_image_path, approved_by, approved_at, source_run_id)
       VALUES ($1, $2, $3, $4, 'system', NOW(), $5)
       ON CONFLICT (project_id, path, viewport) DO NOTHING`,
      [row.project_id, row.path, row.viewport, row.baseline_path, row.run_id],
    );
    backfilled++;
  }

  log.info(`[reconcile] backfilled ${backfilled} baseline row${backfilled === 1 ? '' : 's'}` +
    (skippedMissingFile ? ` (skipped ${skippedMissingFile} with missing files)` : ''));
}
