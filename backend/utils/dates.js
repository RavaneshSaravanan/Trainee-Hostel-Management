export const pad = (n, len = 2) => String(n).padStart(len, '0');

const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export const todayStr = () => {
  const tz = process.env.APP_TIMEZONE || 'Asia/Kolkata';
  try {
    const formatted = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
    if (/^\d{4}-\d{2}-\d{2}$/.test(formatted)) return formatted;
  } catch {
    // Fallback to local clock if timeZone is invalid
  }
  return iso(new Date());
};

export const fmtDate = (d) => {
  if (!d) return '—';
  if (typeof d === 'string' && /^\d{2}\/\d{2}\/\d{4}$/.test(d)) return d;
  if (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}/.test(d)) {
    const [y, m, day] = d.slice(0, 10).split('-');
    return `${day}/${m}/${y}`;
  }
  const dateObj = new Date(d);
  if (isNaN(dateObj.getTime())) return String(d);
  return `${pad(dateObj.getDate())}/${pad(dateObj.getMonth() + 1)}/${dateObj.getFullYear()}`;
};

export const nextId = (prefix, existing, len = 4) => {
  const max = existing.reduce((m, v) => {
    const n = parseInt(String(v || '').split('-').pop(), 10);
    return Number.isFinite(n) && n > m ? n : m;
  }, 0);
  return `${prefix}-${pad(max + 1, len)}`;
};

export const currentTimeStr = () => {
  const tz = process.env.APP_TIMEZONE || 'Asia/Kolkata';
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: tz,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date());
    if (/^\d{2}:\d{2}$/.test(parts)) return parts;
  } catch {
    // fallback below
  }
  const d = new Date();
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

export const parseIstDateTime = (dateStr, timeStr = '00:00') => {
  const d = String(dateStr || '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return null;
  const t = /^\d{2}:\d{2}$/.test(String(timeStr || '').trim()) ? String(timeStr).trim() : '00:00';
  const parsed = new Date(`${d}T${t}:00+05:30`);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
};

export const formatDurationMs = (diffMs) => {
  if (!Number.isFinite(diffMs) || diffMs < 0) return '0 mins';
  const totalMinutes = Math.floor(diffMs / 60000);
  if (totalMinutes < 60) return `${totalMinutes} min${totalMinutes === 1 ? '' : 's'}`;
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (hours < 24) {
    return mins > 0
      ? `${hours} hr${hours > 1 ? 's' : ''} ${mins} min${mins > 1 ? 's' : ''}`
      : `${hours} hr${hours > 1 ? 's' : ''}`;
  }
  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return `${days} day${days > 1 ? 's' : ''} ${remHours} hr${remHours > 1 ? 's' : ''}`;
};
