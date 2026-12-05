/* main.js — bootstrap and wiring.
 *
 * Order per frame is fixed and matters:
 *   1. engine.frame()  — sample the analyser once
 *   2. active view     — draw from that one sample
 * Both views exist in the DOM at all times; only the active one renders,
 * so switching designs is instant and the idle one costs nothing. */

import { loop } from './util/loop.js';
import { applyFit } from './util/fit.js';
import { must, bindings } from './util/dom.js';
import { watchMetrics } from './data.js';
import { AudioEngine } from './audio/engine.js';
import { Voice } from './audio/speak.js';
import { captureMicrophone, captureSystemAudio, playFile } from './audio/sources.js';
import { createHudView } from './views/hud.js';
import { createObservatoryView } from './views/observatory.js';

const VIEW_KEY = 'sog.view';
const SESSION_START = Date.now();

const engine = new AudioEngine();
const audioEl = must('[data-voice-el]');
const fileInput = must('[data-file-input]');
const voice = new Voice(engine, audioEl);
const console_ = bindings(must('[data-console]'));

const views = {
  hud: createHudView(engine, SESSION_START),
  observatory: createObservatoryView(engine),
};

let activeId = localStorage.getItem(VIEW_KEY) === 'observatory' ? 'observatory' : 'hud';
let metrics = null;

// ── View switching ──────────────────────────────────────────

function setView(id) {
  if (!views[id]) return;
  activeId = id;
  document.documentElement.dataset.view = id;
  localStorage.setItem(VIEW_KEY, id);
  console_.set('console.viewName', views[id].name);
  // Each design has its own minimum box, so the fit has to be recomputed
  // on every switch. No manual canvas re-measure is needed beyond that:
  // display:none -> visible is a box change, so each Surface's
  // ResizeObserver resizes its backing store before the next frame.
  applyFit(id);
}

// ── Data ────────────────────────────────────────────────────

watchMetrics(
  (next) => {
    metrics = next;
    for (const view of Object.values(views)) view.setData(next);
    voice.configure({ ttsEndpoint: next.voice.ttsEndpoint });
    tick();
  },
  (err) => {
    console.error('[data] metrics unavailable:', err);
    console_.set('console.status', 'DATA · UNREACHABLE');
  },
);

// ── Clocks and text, 1Hz ────────────────────────────────────

function tick() {
  const now = new Date();
  for (const view of Object.values(views)) view.tick(now);
}
setInterval(tick, 1000);

// ── Frame loop ──────────────────────────────────────────────

loop.add('engine', (dt) => engine.frame(dt));
loop.add('views', (dt) => {
  views[activeId].render(dt);
});

// ── Audio console ───────────────────────────────────────────

function status(text) {
  console_.set('console.status', text);
}

function markSource(action) {
  for (const btn of document.querySelectorAll('.console__btn[data-action^="src-"]')) {
    btn.setAttribute('aria-pressed', String(btn.dataset.action === action));
  }
}

engine.onchange = () => status(engine.status);

const actions = {
  'toggle-view': () => setView(activeId === 'hud' ? 'observatory' : 'hud'),

  'src-mic': async () => {
    try {
      status('MIC · REQUESTING');
      await captureMicrophone(engine);
      markSource('src-mic');
    } catch (err) {
      status('MIC · DENIED');
      console.warn('[audio] microphone unavailable:', err);
    }
  },

  'src-system': async () => {
    try {
      status('SYSTEM · REQUESTING');
      await captureSystemAudio(engine);
      markSource('src-system');
    } catch (err) {
      status('SYSTEM · NO AUDIO TRACK');
      console.warn('[audio] tab capture unavailable:', err);
    }
  },

  'src-file': () => fileInput.click(),

  'src-idle': () => {
    voice.cancel();
    engine.disconnect();
    markSource('src-idle');
  },

  speak: async () => {
    const line = metrics?.voice?.greeting || 'All systems online. What are we building today?';
    try {
      await engine.ensureContext();
    } catch { /* estimated path still works without a context */ }
    await voice.speak(line);
  },
};

fileInput.addEventListener('change', async () => {
  const file = fileInput.files?.[0];
  if (!file) return;
  try {
    await playFile(engine, audioEl, file);
    markSource('src-file');
  } catch (err) {
    status('FILE · UNPLAYABLE');
    console.warn('[audio] file playback failed:', err);
  } finally {
    fileInput.value = '';
  }
});

voice.onstate = (mode) => {
  if (mode === 'estimated') status('SPEECH · ESTIMATED');
  else if (mode === 'real') status('VOICE · ANALYSED');
  else status(engine.status);
};

document.addEventListener('click', (ev) => {
  const btn = ev.target.closest('[data-action]');
  if (!btn) return;
  actions[btn.dataset.action]?.();
});

// ── Keyboard ────────────────────────────────────────────────

const KEYS = { v: 'toggle-view', m: 'src-mic', s: 'src-system', f: 'src-file', i: 'src-idle' };

document.addEventListener('keydown', (ev) => {
  if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
  if (ev.code === 'Space') { ev.preventDefault(); actions.speak(); return; }
  const action = KEYS[ev.key.toLowerCase()];
  if (action) { ev.preventDefault(); actions[action](); }
});

/* Integration hook. Anything embedding this console — the SoG command
 * centre, a chat page that wants the HUD to react while the agent talks —
 * drives it from here rather than reaching into modules:
 *
 *   sog.voice.speak('...')                     // speak + react
 *   sog.engine.attachElement(myAudioElement)   // react to existing audio
 *   sog.engine.attachStream(stream, 'AGENT', 'TTS')
 *   sog.setView('observatory')
 */
window.sog = {
  engine,
  voice,
  setView,
  get metrics() { return metrics; },
  get view() { return activeId; },
};

// ── Go ──────────────────────────────────────────────────────

setView(activeId);
markSource('src-idle');
status(engine.status);
tick();
