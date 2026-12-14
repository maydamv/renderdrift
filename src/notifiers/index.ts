/**
 * notifiers/index.js
 * Factory that builds a notifier from the NOTIFIER env var. Accepts a
 * single kind ('telegram') or a comma-separated list ('telegram,slack')
 * — in the latter case returns a fan-out wrapper that dispatches to
 * each adapter in parallel via Promise.allSettled, so one channel's
 * failure does not block the others.
 *
 * Notifier interface:
 *   async sendRunEvent({
 *     type,           // 'queued' | 'started' | 'completed' | 'regression' | 'cancelled' | 'failed'
 *     runId,
 *     runUrl,         // deep link to the run in the review UI
 *     triggerType,    // 'webhook' | 'cron' | 'manual'
 *
 *     // Type-specific fields (optional per event):
 *     totalPages,     // started
 *     counts,         // completed | regression — { pending, approved, autoOk, new, error }
 *     worstPage,      // regression — { path, viewport, diffPct, diffImagePath }
 *     affectedPaths,  // regression — array of string paths
 *     durationMs,     // completed | regression | cancelled | failed
 *     errorMessage,   // failed
 *   }): Promise<void>
 */

import { createTelegramNotifier } from './telegram.js';
import { createSlackNotifier } from './slack.js';

function createNoopNotifier() {
  return {
    kind: 'none',
    async sendRunEvent() {
      /* no-op */
    },
  };
}

export function createNotifier() {
  const raw = (process.env.NOTIFIER || '').toLowerCase().trim();

  if (!raw || raw === 'none' || raw === 'off') {
    return createNoopNotifier();
  }

  const kinds = raw.split(',').map((s) => s.trim()).filter(Boolean);
  if (kinds.length === 0) {
    return createNoopNotifier();
  }

  const notifiers = kinds.map(buildOne);
  return notifiers.length === 1 ? notifiers[0] : createFanOutNotifier(notifiers);
}

function buildOne(kind) {
  switch (kind) {
    case 'telegram':
      return createTelegramNotifier();
    case 'slack':
      return createSlackNotifier();
    default:
      throw new Error(`Unknown NOTIFIER: '${kind}'. Valid values: telegram, slack`);
  }
}

function createFanOutNotifier(notifiers) {
  return {
    kind: notifiers.map((n) => n.kind).join(','),

    async sendRunEvent(event) {
      const results = await Promise.allSettled(
        notifiers.map((n) => n.sendRunEvent(event)),
      );

      const failures = results
        .map((r, i) => ({ r, kind: notifiers[i].kind }))
        .filter(({ r }) => r.status === 'rejected');

      if (failures.length === 0) return;

      const msg = failures
        .map(({ kind, r }) => {
          const reason = (r as PromiseRejectedResult).reason;
          return `${kind}: ${reason?.message || reason}`;
        })
        .join('; ');
      console.error(`[notifier] ${failures.length}/${notifiers.length} failed: ${msg}`);

      if (failures.length === notifiers.length) {
        throw new Error(`All notifiers failed: ${msg}`);
      }
    },
  };
}
