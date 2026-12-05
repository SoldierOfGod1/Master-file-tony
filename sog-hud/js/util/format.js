/* format.js — display formatting. No side effects, no DOM. */

const DAYS   = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const MON3   = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const MONTHS = ['JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE',
                'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER'];

export const pad2 = (n) => String(n).padStart(2, '0');

/** 21:04:07 */
export const clockColon = (d) => `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;

/** 21.04.07 */
export const clockDot = (d) => `${pad2(d.getHours())}.${pad2(d.getMinutes())}.${pad2(d.getSeconds())}`;

/** FRI 25 JUL 2026 */
export const dateShort = (d) => `${DAYS[d.getDay()]} ${pad2(d.getDate())} ${MON3[d.getMonth()]} ${d.getFullYear()}`;

/** 25 JULY 2026 */
export const dateLong = (d) => `${pad2(d.getDate())} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;

/** Local UTC offset as "UTC+02" — the source design hard-coded this. */
export function utcOffset(d = new Date()) {
  const mins = -d.getTimezoneOffset();
  const sign = mins < 0 ? '-' : '+';
  const abs = Math.abs(mins);
  const h = pad2(Math.floor(abs / 60));
  const m = abs % 60;
  return `UTC${sign}${h}${m ? ':' + pad2(m) : ''}`;
}

/** 2,384,102 */
export const thousands = (n) => Math.round(n).toLocaleString('en-US');

/** Seconds → 412:06:55 (hours can exceed 24). */
export function uptimeClock(totalSeconds) {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  return `${pad2(h)}:${pad2(Math.floor((s % 3600) / 60))}:${pad2(s % 60)}`;
}

/** Signed percentage, one decimal: "+4.7%" / "-1.2%" */
export const signedPct = (n) => `${n >= 0 ? '+' : '-'}${Math.abs(n).toFixed(1)}%`;

/** Clamp helper used all over the renderers. */
export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/** Build an SVG polyline `points` string for a sparkline in a 90x24 box. */
export function sparkPoints(series, width = 90, height = 24) {
  const s = Array.isArray(series) && series.length > 1 ? series : [0, 0];
  const max = Math.max(...s);
  const min = Math.min(...s);
  const range = max - min || 1;
  const top = 2;
  const usable = height - top * 2;
  return s
    .map((v, i) => {
      const x = (i / (s.length - 1)) * width;
      const y = height - top - ((v - min) / range) * usable;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
}
