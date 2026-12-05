/* format.ts — HUD display formatting. Pure, no DOM. */

const DAYS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'] as const;
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN',
                'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'] as const;

export const pad2 = (n: number): string => String(n).padStart(2, '0');

/** 21:04:07 */
export const clockColon = (d: Date): string =>
  `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;

/** FRI 25 JUL 2026 */
export const dateShort = (d: Date): string =>
  `${DAYS[d.getDay()]} ${pad2(d.getDate())} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;

/** Local UTC offset as "UTC+02". */
export function utcOffset(d: Date = new Date()): string {
  const mins = -d.getTimezoneOffset();
  const sign = mins < 0 ? '-' : '+';
  const abs = Math.abs(mins);
  const rem = abs % 60;
  return `UTC${sign}${pad2(Math.floor(abs / 60))}${rem ? `:${pad2(rem)}` : ''}`;
}

/** 2,384,102 */
export const thousands = (n: number): string =>
  Math.round(n).toLocaleString('en-US');

/** Seconds → 412:06:55. Hours are not wrapped at 24. */
export function uptimeClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  return `${pad2(Math.floor(s / 3600))}:${pad2(Math.floor((s % 3600) / 60))}:${pad2(s % 60)}`;
}

export const clamp = (v: number, lo: number, hi: number): number =>
  (v < lo ? lo : v > hi ? hi : v);

/** SVG polyline `points` for a sparkline in a 90x24 box. */
export function sparkPoints(series: readonly number[], width = 90, height = 24): string {
  const s = series.length > 1 ? series : [0, 0];
  const max = Math.max(...s);
  const min = Math.min(...s);
  const range = max - min || 1;
  const inset = 2;
  const usable = height - inset * 2;
  return s
    .map((v, i) => {
      const x = (i / (s.length - 1)) * width;
      const y = height - inset - ((v - min) / range) * usable;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
}

/**
 * Compact KPI values the way the HUD's stat cards need them: big counts
 * abbreviate, currency keeps two decimals.
 */
export function compact(value: number): string {
  if (Math.abs(value) >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`;
  if (Math.abs(value) >= 10_000) return `${(value / 1000).toFixed(1)}K`;
  return thousands(value);
}
