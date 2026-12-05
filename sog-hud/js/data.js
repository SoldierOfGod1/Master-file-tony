/* data.js — the local data file, loaded and watched.
 *
 * `data/metrics.json` is the single source of truth for every figure on
 * screen. It is re-fetched on an interval and, when the bytes change, the
 * views re-render — so editing the file in an editor updates the console
 * live without a reload. Swapping this module for a real API later means
 * changing `fetchMetrics` and nothing else. */

const SOURCE = './data/metrics.json';
const POLL_MS = 4000;

/** Shape used when the file is missing or malformed — the console still runs. */
const FALLBACK = {
  callsign: 'SOLDIER OF GOD',
  status: 'DATA.SOURCE // UNREACHABLE',
  bootedAt: null,
  voice: { ttsEndpoint: null, greeting: '' },
  cards: [],
  diagnostics: [],
  power: 0,
  declination: 0,
};

export async function fetchMetrics() {
  const res = await fetch(SOURCE, { cache: 'no-store' });
  if (!res.ok) throw new Error(`${SOURCE} → HTTP ${res.status}`);
  return normalise(await res.json());
}

/** Fill in defaults so downstream code never guards every field. */
function normalise(raw) {
  const cards = Array.isArray(raw.cards) ? raw.cards : [];
  return {
    ...FALLBACK,
    ...raw,
    voice: { ...FALLBACK.voice, ...(raw.voice ?? {}) },
    cards: cards.map((c, i) => ({
      id: c.id ?? `card-${i}`,
      label: c.label ?? 'METRIC',
      obsLabel: c.obsLabel ?? c.label ?? 'METRIC',
      prefix: c.prefix ?? '',
      value: Number(c.value) || 0,
      delta: c.delta ?? '',
      note: c.note ?? '',
      driftPerMinute: Number(c.driftPerMinute) || 0,
      spark: Array.isArray(c.spark) && c.spark.length > 1 ? c.spark : [0, 1],
    })),
    diagnostics: (Array.isArray(raw.diagnostics) ? raw.diagnostics : []).map((d) => ({
      name: d.name ?? '—',
      value: Math.max(0, Math.min(100, Number(d.value) || 0)),
    })),
    power: Number(raw.power) || 0,
    declination: Number(raw.declination) || 0,
  };
}

/**
 * Poll the file and call `onUpdate(metrics)` on first load and on every
 * subsequent change. Returns a stop function.
 */
export function watchMetrics(onUpdate, onError) {
  let lastSerialised = null;
  let stopped = false;
  let timer = null;

  const poll = async () => {
    if (stopped) return;
    try {
      const res = await fetch(SOURCE, { cache: 'no-store' });
      if (!res.ok) throw new Error(`${SOURCE} → HTTP ${res.status}`);
      const text = await res.text();
      if (text !== lastSerialised) {
        lastSerialised = text;
        onUpdate(normalise(JSON.parse(text)));
      }
    } catch (err) {
      onError?.(err);
    } finally {
      if (!stopped) timer = setTimeout(poll, POLL_MS);
    }
  };

  poll();
  return () => { stopped = true; clearTimeout(timer); };
}

/**
 * Project a card's value forward from the file's figure.
 *
 * The number in the file is the truth; `driftPerMinute` only decides how
 * the display moves between edits, so a static dashboard does not look
 * frozen. driftPerMinute: 0 holds the figure exactly.
 */
export function projectValue(card, secondsSinceLoad) {
  if (!card.driftPerMinute) return card.value;
  return card.value + (card.driftPerMinute * secondsSinceLoad) / 60;
}

/** Seconds since `bootedAt`; falls back to session uptime. */
export function uptimeSeconds(metrics, sessionStart) {
  const boot = metrics.bootedAt ? Date.parse(metrics.bootedAt) : NaN;
  const from = Number.isFinite(boot) ? boot : sessionStart;
  return Math.max(0, (Date.now() - from) / 1000);
}
