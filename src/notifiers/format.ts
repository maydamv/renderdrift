/**
 * notifiers/format.js
 * Shared formatting helpers for run lifecycle notifications so the
 * Telegram and Slack adapters produce the same summary text. The
 * markdown used here is a subset that both Telegram Markdown v1 and
 * Slack mrkdwn render the same way: *bold*, _italic_, `code`,
 * ```fenced```.
 */

export const CAPTION_MAX = 1024;
export const MESSAGE_MAX = 4096;

export function escapeMd(s) {
  return String(s).replace(/[*_`]/g, (c) => `\\${c}`);
}

export function truncate(s, max) {
  return s.length > max ? `${s.slice(0, max - 4)}\n...` : s;
}

export function fmtDuration(ms) {
  if (!ms || ms < 0) return '';
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const rem = seconds % 60;
  return rem ? `${minutes}m ${rem}s` : `${minutes}m`;
}

export function formatCountsLine(counts) {
  if (!counts) return null;
  const parts = [];
  if (counts.autoOk) parts.push(`auto-OK: ${counts.autoOk}`);
  if (counts.new) parts.push(`new: ${counts.new}`);
  if (counts.error) parts.push(`errors: ${counts.error}`);
  return parts.length ? parts.join(', ') : null;
}

/**
 * Human-readable label for the run mode. A specific run includes the
 * path segment so reviewers see at a glance that a targeted slice ran
 * (e.g. "Specific: bachelor") rather than a full crawl.
 */
export function modeLabel(runMode, pathSegment) {
  if (runMode === 'quick') return 'Quick';
  if (runMode === 'specific') {
    return pathSegment ? `Specific: \`${escapeMd(pathSegment)}\`` : 'Specific';
  }
  return 'Full';
}

/**
 * Bulleted sample of paths for inclusion in notifications. Caps at
 * `maxLines` and appends a "+N more" footer so a 500-URL specific run
 * doesn't flood Telegram/Slack.
 */
export function formatPathSample(paths, { maxLines = 10, header = '*Pages*' } = {}) {
  if (!paths?.length) return null;
  const lines = [header];
  const sample = paths.slice(0, maxLines);
  for (const p of sample) lines.push(`• \`${escapeMd(p)}\``);
  if (paths.length > sample.length) {
    lines.push(`_... +${paths.length - sample.length} more_`);
  }
  return lines.join('\n');
}

export function buildMessage(event) {
  const { type, runId, triggerType } = event;
  const trigger = `Trigger: \`${triggerType}\``;

  switch (type) {
    case 'queued': {
      return [
        `*Run #${runId} queued* — ${modeLabel(event.runMode, event.pathSegment)}`,
        trigger,
        '_Waiting for worker..._',
      ].filter(Boolean).join('\n');
    }

    case 'started': {
      return [
        `*Run #${runId} started* — ${modeLabel(event.runMode, event.pathSegment)}`,
        trigger,
        event.totalPages ? `Pages: ${event.totalPages}` : null,
        event.runMode === 'specific' && event.samplePaths?.length
          ? '\n' + formatPathSample(event.samplePaths, { header: '*Running against*' })
          : null,
      ].filter(Boolean).join('\n');
    }

    case 'completed':
      return [
        `*Run #${runId} completed* — ${modeLabel(event.runMode, event.pathSegment)} — all green`,
        trigger,
        formatCountsLine(event.counts),
        event.durationMs ? `Duration: ${fmtDuration(event.durationMs)}` : null,
      ].filter(Boolean).join('\n');

    case 'regression':
      return buildRegressionCaption(event);

    case 'cancelled':
      return [
        `*Run #${runId} cancelled*`,
        trigger,
        event.durationMs ? `After: ${fmtDuration(event.durationMs)}` : null,
      ].filter(Boolean).join('\n');

    case 'failed':
      return [
        `*Run #${runId} failed*`,
        trigger,
        event.durationMs ? `After: ${fmtDuration(event.durationMs)}` : null,
        event.errorMessage ? '' : null,
        event.errorMessage ? '```' : null,
        event.errorMessage ? truncate(event.errorMessage, 500) : null,
        event.errorMessage ? '```' : null,
      ].filter((line) => line !== null).join('\n');

    default:
      return `*Run #${runId}* — ${type}\n${trigger}`;
  }
}

function buildRegressionCaption({ runId, triggerType, runMode, pathSegment, counts, worstPage, affectedPaths, durationMs }) {
  const lines = [
    `*Visual regression detected* — run #${runId} (${modeLabel(runMode, pathSegment)})`,
    `Trigger: \`${triggerType}\``,
    '',
    '*Counts*',
    `• Pending: ${counts.pending}`,
    `• Auto-OK: ${counts.autoOk}`,
    `• New: ${counts.new}`,
    `• Error: ${counts.error}`,
  ];

  if (durationMs) lines.push(`• Duration: ${fmtDuration(durationMs)}`);

  if (worstPage) {
    lines.push(
      '',
      '*Worst diff*',
      `\`${escapeMd(worstPage.path)}\` (${worstPage.viewport}) — ${worstPage.diffPct.toFixed(2)}%`,
    );
  }

  if (affectedPaths?.length) {
    const sample = affectedPaths.slice(0, 10);
    lines.push('', `*Affected pages* (${affectedPaths.length})`);
    sample.forEach((p) => lines.push(`• \`${escapeMd(p)}\``));
    if (affectedPaths.length > sample.length) {
      lines.push(`_... +${affectedPaths.length - sample.length} more_`);
    }
  }

  return lines.join('\n');
}
