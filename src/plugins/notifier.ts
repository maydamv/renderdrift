import fp from 'fastify-plugin';
import { createNotifier } from '../notifiers/index.js';

export default fp(async function notifierPlugin(fastify) {
  let notifier: any = null;
  try {
    notifier = createNotifier();
    if (notifier.kind === 'none') {
      fastify.log.info('[notifier] disabled — NOTIFIER env var not set');
      notifier = null;
    } else {
      fastify.log.info(`[notifier] enabled: ${notifier.kind}`);
    }
  } catch (err: any) {
    fastify.log.warn(`[notifier] disabled: ${err.message}`);
    notifier = null;
  }

  async function notifyAndRecord(runId, event) {
    if (!notifier) return;

    const { rows } = await fastify.db.query(
      `INSERT INTO notifications (run_id, channel, payload, status)
       VALUES ($1, $2, $3, 'pending')
       RETURNING id`,
      [runId, notifier.kind, JSON.stringify(event)],
    );
    const notifId = rows[0].id;

    try {
      await notifier.sendRunEvent(event);
      await fastify.db.query(
        `UPDATE notifications SET status = 'sent', sent_at = NOW() WHERE id = $1`,
        [notifId],
      );
    } catch (err) {
      await fastify.db.query(
        `UPDATE notifications SET status = 'failed' WHERE id = $1`,
        [notifId],
      );
      fastify.log.error(`[notifier] '${event.type}' failed for run ${runId}: ${err.message}`);
    }
  }

  fastify.decorate('notifier', notifier);
  fastify.decorate('notifyRun', notifyAndRecord);
});
