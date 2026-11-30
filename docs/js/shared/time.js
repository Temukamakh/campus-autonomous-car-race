// Shared by server and browser. Times are stored as integer milliseconds.

/** Parse "41.27", "41,270", "1:02.35" or "41" into milliseconds. Returns null if invalid. */
export function parseTime(input) {
  if (input == null) return null;
  const s = String(input).trim().replace(',', '.');
  if (!s) return null;
  const m = /^(?:(\d{1,2}):)?(\d{1,3})(?:\.(\d{0,3}))?$/.exec(s);
  if (!m) return null;
  const min = m[1] ? Number(m[1]) : 0;
  const sec = Number(m[2]);
  if (m[1] && sec >= 60) return null;
  const frac = (m[3] || '').padEnd(3, '0');
  return (min * 60 + sec) * 1000 + Number(frac);
}

/** 41270 -> "41.270"; 62350 -> "1:02.350". */
export function formatTime(ms, decimals = 3) {
  if (ms == null || !Number.isFinite(ms)) return '';
  const neg = ms < 0;
  let v = Math.abs(ms);
  const factor = 10 ** (3 - decimals);
  v = Math.round(v / factor) * factor;
  const totalSec = Math.floor(v / 1000);
  const frac = String(v % 1000).padStart(3, '0').slice(0, decimals);
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  const body = min > 0 ? `${min}:${String(sec).padStart(2, '0')}` : `${sec}`;
  return (neg ? '-' : '') + body + (decimals > 0 ? '.' + frac : '');
}

/** 840 -> "+0.840" */
export function formatGap(ms, decimals = 3) {
  if (ms == null || !Number.isFinite(ms)) return '';
  return (ms < 0 ? '-' : '+') + formatTime(Math.abs(ms), decimals);
}
