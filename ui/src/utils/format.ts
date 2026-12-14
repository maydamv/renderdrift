export function formatDuration(startedAt, finishedAt) {
  if (!finishedAt) return '...';
  const ms = new Date(finishedAt).getTime() - new Date(startedAt).getTime();
  const secs = Math.floor(ms / 1000);
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  const remSecs = secs % 60;
  return `${mins}m ${remSecs}s`;
}

export function toImageUrl(absPath) {
  if (!absPath) return null;
  // Stored paths are absolute and OS-specific: forward slashes in Docker/Linux,
  // backslashes on Windows. Normalise so the /images/* mapping works everywhere.
  const p = absPath.replace(/\\/g, '/');
  const bIdx = p.lastIndexOf('/baselines/');
  if (bIdx !== -1) return '/images/baselines/' + p.slice(bIdx + '/baselines/'.length);
  const oIdx = p.lastIndexOf('/output/');
  if (oIdx !== -1) return '/images/output/' + p.slice(oIdx + '/output/'.length);
  return null;
}

const TRIGGER_LABELS = {
  manual: 'Manual',
  webhook: 'Deploy',
  cron: 'Scheduled',
};

export function formatTrigger(trigger) {
  return TRIGGER_LABELS[trigger] || trigger;
}

const MODE_LABELS = {
  quick: 'Quick',
  full: 'Full',
  specific: 'Specific',
};

export function formatMode(mode, pathSegment) {
  if (mode === 'specific' && pathSegment) return `Specific: ${pathSegment}`;
  return MODE_LABELS[mode] || mode;
}
