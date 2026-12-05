/* observatory.js — VIEW 2 "OBSERVATORY CONSOLE".
 *
 * Same data, same audio engine, different argument: serif on ink, ember
 * accent, no glow, three stat rows instead of two cards. */

import { bindings, must, h } from '../util/dom.js';
import { clockDot, dateLong, thousands } from '../util/format.js';
import { projectValue } from '../data.js';
import { createPlot } from './obs-plot.js';
import { createTrace } from './obs-trace.js';

const STAT_SLOTS = 3;

export function createObservatoryView(engine) {
  const root = must('[data-view-id="observatory"]');
  const bind = bindings(root);
  const statSlot = must('[data-slot="obs.stats"]', root);

  const plot = createPlot(must('[data-canvas="obs.plot"]', root));
  const trace = createTrace(must('[data-canvas="obs.trace"]', root), engine);

  let metrics = null;
  let loadedAt = performance.now();
  /** @type {Array<{value: HTMLElement, card: object}>} */
  let statRefs = [];

  function setData(next) {
    metrics = next;
    loadedAt = performance.now();
    buildStats();
  }

  function buildStats() {
    statSlot.replaceChildren();
    statRefs = metrics.cards.slice(0, STAT_SLOTS).map((card) => {
      const value = h('span', 'obs__stat-value', card.prefix + thousands(card.value));
      statSlot.append(
        h('div', 'obs__stat', [
          h('div', 'obs__stat-meta', [
            h('span', 'obs__stat-label', card.obsLabel),
            h('span', 'obs__stat-note', card.note),
          ]),
          value,
        ]),
      );
      return { value, card };
    });
  }

  function tick(now) {
    if (!metrics) return;
    bind.set('obs.clock', clockDot(now));
    bind.set('obs.date', dateLong(now));
    bind.set('obs.decl', `+${Math.round(metrics.declination)}°`);

    const elapsed = (performance.now() - loadedAt) / 1000;
    for (const ref of statRefs) {
      const next = ref.card.prefix + thousands(projectValue(ref.card, elapsed));
      if (ref.value.textContent !== next) ref.value.textContent = next;
    }
  }

  function render(dt) {
    bind.set('obs.amp', engine.level.toFixed(2));
    bind.set(
      'obs.audioLabel',
      engine.live
        ? (engine.speaking ? 'TRACE — RECORDING' : 'TRACE — CONTINUOUS')
        : engine.envelopeOverride !== null
          ? 'TRACE — ESTIMATED'
          : 'TRACE — CONTINUOUS',
    );
    plot.render(dt);
    trace.render(dt);
  }

  return {
    id: 'observatory',
    name: 'OBSERVATORY',
    setData,
    tick,
    render,
    destroy() { plot.destroy(); trace.destroy(); },
  };
}
