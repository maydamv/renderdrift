export const BADGE_TONES = {
  purple:  { background: '#F0EAFA', color: '#5722A8' },
  orange:  { background: '#FEF3E0', color: '#E37400' },
  green:   { background: '#E6F5EC', color: '#1B8A4A' },
  red:     { background: '#FCECEA', color: '#D93025' },
  gray:    { background: '#F2F2F5', color: '#8E8EA0' },
  blue:    { background: '#EEF1FE', color: '#4A6CF7' },
  fuchsia: { background: '#FAE8FF', color: '#86198F' },
};

export const RUN_STATUS_TONE = {
  queued:    'purple',
  running:   'orange',
  completed: 'green',
  error:     'red',
  cancelled: 'gray',
};

export const PAGE_STATUS_TONE = {
  pending:   'orange',
  approved:  'green',
  rejected:  'red',
  auto_ok:   'green',
  new:       'purple',
  error:     'red',
  cancelled: 'gray',
};

export const RUN_MODE_TONE = {
  quick:    'purple',
  full:     'blue',
  specific: 'fuchsia',
};

export const AUDIT_ACTION_TONE = {
  approve: 'green',
  reject:  'red',
};

export function getAgeTone(days) {
  if (days == null) return 'purple';
  if (days > 30) return 'red';
  if (days > 14) return 'orange';
  return 'green';
}
