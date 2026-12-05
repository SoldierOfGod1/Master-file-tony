/* obs-trace.js — the seismograph. VIEW 2's audio surface.
 *
 * Same AnalyserNode, different reading: this takes the time-domain signal
 * rather than the spectrum, so it draws the waveform's shape rather than
 * its frequency content — which is what a pen-on-paper trace actually is.
 *
 * The buffer is a fixed-size ring; the newest sample is always at the
 * right-hand edge under the ember playhead. */

import { Surface } from '../util/canvas.js';

const SAMPLES = 460;
const ACCENT = '#ff4d1c';

export function createTrace(canvasEl, engine) {
  const surface = new Surface(canvasEl);
  const buf = new Float32Array(SAMPLES);
  let head = 0;   // index of the oldest sample

  function render() {
    const ctx = surface.begin();
    if (!ctx) return;

    const { w, h } = surface;
    const mid = h / 2;

    buf[head] = engine.waveSample();
    head = (head + 1) % SAMPLES;

    ctx.strokeStyle = 'rgba(232,228,217,.1)';
    ctx.beginPath();
    ctx.moveTo(0, mid);
    ctx.lineTo(w, mid);
    ctx.stroke();

    ctx.strokeStyle = '#e8e4d9';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 0; i < SAMPLES; i++) {
      const v = buf[(head + i) % SAMPLES];
      const x = (i / (SAMPLES - 1)) * w;
      const y = mid - v * (h * 0.42);
      if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
    }
    ctx.stroke();

    const latest = buf[(head + SAMPLES - 1) % SAMPLES];
    const ly = mid - latest * (h * 0.42);
    ctx.fillStyle = ACCENT;
    ctx.fillRect(w - 3.5, ly - 2.5, 5, 5);
    ctx.strokeStyle = 'rgba(255,77,28,.3)';
    ctx.beginPath();
    ctx.moveTo(w - 1, 0);
    ctx.lineTo(w - 1, h);
    ctx.stroke();
  }

  return { render, destroy: () => surface.destroy() };
}
