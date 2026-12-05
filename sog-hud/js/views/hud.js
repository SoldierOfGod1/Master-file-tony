/* hud.js — VIEW 1 "ARC CORE".
 *
 * Owns the DOM for the cyan HUD: stat cards, diagnostics bars, header
 * clock, and the two canvases. Structure is rebuilt only when the data
 * file changes; per-frame work is confined to the canvases and the small
 * set of text bindings. */

import { bindings, must, h, svg } from '../util/dom.js';
import { clockColon, dateShort, utcOffset, thousands, uptimeClock, sparkPoints } from '../util/format.js';
import { projectValue, uptimeSeconds } from '../data.js';
import { createOrb } from './hud-orb.js';
import { createWave } from './hud-wave.js';

const CARD_SLOTS = 2;   // the design's left rail holds exactly two cards

export function createHudView(engine, sessionStart) {
  const root = must('[data-view-id="hud"]');
  const bind = bindings(root);
  const statSlot = must('[data-slot="hud.stats"]', root);
  const metricSlot = must('[data-slot="hud.metrics"]', root);

  const orb = createOrb(must('[data-canvas="hud.orb"]', root));
  const wave = createWave(must('[data-canvas="hud.wave"]', root), engine);

  let metrics = null;
  let loadedAt = performance.now();
  /** @type {Array<{value: HTMLElement, spark: SVGPolylineElement, card: object}>} */
  let cardRefs = [];
  /** @type {Array<{fill: HTMLElement, val: HTMLElement}>} */
  let diagRefs = [];

  function setData(next) {
    metrics = next;
    loadedAt = performance.now();
    bind.set('hud.status', next.status);
    buildCards();
    buildDiagnostics();
  }

  function buildCards() {
    statSlot.replaceChildren();
    cardRefs = metrics.cards.slice(0, CARD_SLOTS).map((card) => {
      const value = h('span', 'statcard__value', thousands(card.value));
      const poly = svg('polyline', { points: sparkPoints(card.spark) });
      const chart = svg('svg', { viewBox: '0 0 90 24', width: 90, height: 24, class: 'statcard__spark' });
      chart.append(poly);

      const isDown = /^-/.test(card.delta.trim());
      statSlot.append(
        h('div', 'statcard', [
          h('div', 'statcard__label', card.label),
          h('div', 'statcard__figure', [
            h('span', 'statcard__prefix', card.prefix),
            value,
          ]),
          h('div', 'statcard__foot', [
            h('span', `statcard__delta${isDown ? ' statcard__delta--down' : ''}`, card.delta),
            chart,
          ]),
        ]),
      );
      return { value, spark: poly, card };
    });
  }

  function buildDiagnostics() {
    metricSlot.replaceChildren();
    diagRefs = metrics.diagnostics.map((d) => {
      const val = h('span', 'hud__metric-val', `${Math.round(d.value)}%`);
      const fill = h('div', 'hud__metric-fill');
      fill.style.width = `${d.value}%`;
      metricSlot.append(
        h('div', null, [
          h('div', 'hud__metric-head', [h('span', null, d.name), val]),
          h('div', 'hud__metric-track', fill),
        ]),
      );
      return { fill, val };
    });
  }

  /** 1Hz: everything that is text. */
  function tick(now) {
    if (!metrics) return;
    bind.set('hud.clock', clockColon(now));
    bind.set('hud.date', dateShort(now));
    bind.set('hud.zone', `${utcOffset(now)} · GRID SYNC`);
    bind.set('hud.power', `${Math.round(metrics.power)}%`);
    bind.set('hud.uptime', uptimeClock(uptimeSeconds(metrics, sessionStart)));

    const elapsed = (performance.now() - loadedAt) / 1000;
    for (const ref of cardRefs) {
      const v = projectValue(ref.card, elapsed);
      if (ref.value.textContent !== thousands(v)) ref.value.textContent = thousands(v);
    }
  }

  /** Per-frame: audio readouts and both canvases. */
  function render(dt) {
    bind.set('hud.gain', engine.level.toFixed(2));
    bind.set(
      'hud.audioLabel',
      engine.live
        ? `AUDIO.STREAM // ${engine.speaking ? 'ACTIVE' : 'OPEN'}`
        : engine.envelopeOverride !== null
          ? 'AUDIO.STREAM // ESTIMATED'
          : 'AUDIO.STREAM // IDLE',
    );
    orb.render(dt);
    wave.render(dt);
  }

  return {
    id: 'hud',
    name: 'ARC CORE',
    setData,
    tick,
    render,
    destroy() { orb.destroy(); wave.destroy(); },
  };
}
