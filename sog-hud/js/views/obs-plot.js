/* obs-plot.js — the astrolabe. VIEW 2's centrepiece.
 *
 * A graduated outer ring with 120 ticks, a crosshair, four elliptical
 * orbits at different inclinations and speeds (two ember, two bone), each
 * with a 14-step leading trail, around a hard ember square at the centre.
 * No glow anywhere — this design's whole argument is that it is printed,
 * not lit. */

import { Surface } from '../util/canvas.js';

const BONE = '#e8e4d9';
const ACCENT = '#ff4d1c';
const STAR_COUNT = 70;
const TICKS = 120;
const TRAIL = 14;

const ORBITS = [
  { a: 0.94, b: 0.30, rot: -0.16, sp:  0.00042, ph: 0.0, sz: 3.4, ember: true },
  { a: 0.78, b: 0.52, rot:  0.52, sp: -0.00061, ph: 1.7, sz: 2.2, ember: false },
  { a: 0.60, b: 0.60, rot:  0.00, sp:  0.00088, ph: 3.4, sz: 2.0, ember: false },
  { a: 0.40, b: 0.17, rot:  1.15, sp: -0.00130, ph: 5.1, sz: 2.6, ember: true },
];

const rgba = (hex, alpha) => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
};

export function createPlot(canvasEl, { speed = 1 } = {}) {
  const surface = new Surface(canvasEl);

  // Fixed star field — regenerating it per frame would make it boil.
  const stars = Array.from({ length: STAR_COUNT }, () => ({
    x: Math.random(),
    y: Math.random(),
    r: Math.random() * 0.9 + 0.2,
    o: Math.random() * 0.4 + 0.08,
  }));

  let t = 0;   // milliseconds, matching the source design's t += 16 @60fps

  function render(dt) {
    const ctx = surface.begin();
    if (!ctx) return;

    const { w, h } = surface;
    const cx = w / 2;
    const cy = h / 2;
    const R = Math.min(w, h) * 0.46;

    for (const s of stars) {
      ctx.fillStyle = `rgba(232,228,217,${s.o})`;
      ctx.beginPath();
      ctx.arc(s.x * w, s.y * h, s.r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Graduated ring — long tick every tenth.
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(232,228,217,.22)';
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.stroke();

    for (const long of [false, true]) {
      ctx.strokeStyle = long ? 'rgba(232,228,217,.4)' : 'rgba(232,228,217,.16)';
      ctx.beginPath();
      for (let i = 0; i < TICKS; i++) {
        if ((i % 10 === 0) !== long) continue;
        const a = (i / TICKS) * Math.PI * 2;
        const cos = Math.cos(a);
        const sin = Math.sin(a);
        const r2 = R - (long ? 12 : 6);
        ctx.moveTo(cx + cos * R, cy + sin * R);
        ctx.lineTo(cx + cos * r2, cy + sin * r2);
      }
      ctx.stroke();
    }

    ctx.strokeStyle = 'rgba(232,228,217,.1)';
    ctx.beginPath();
    ctx.moveTo(cx - R, cy); ctx.lineTo(cx + R, cy);
    ctx.moveTo(cx, cy - R); ctx.lineTo(cx, cy + R);
    ctx.stroke();

    t += dt * 1000;

    for (const o of ORBITS) {
      const ra = R * o.a * 0.86;
      const rb = R * o.b * 0.86;
      const colour = o.ember ? ACCENT : BONE;

      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(o.rot);

      ctx.strokeStyle = o.ember ? rgba(ACCENT, 0.34) : 'rgba(232,228,217,.26)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.ellipse(0, 0, ra, rb, 0, 0, Math.PI * 2);
      ctx.stroke();

      const ang = o.ph + t * o.sp * speed;
      const dir = Math.sign(o.sp) || 1;

      ctx.fillStyle = colour;
      for (let k = 1; k <= TRAIL; k++) {
        const a2 = ang - k * 0.035 * dir;
        ctx.globalAlpha = (1 - k / TRAIL) * 0.35;
        ctx.beginPath();
        ctx.arc(Math.cos(a2) * ra, Math.sin(a2) * rb, o.sz * 0.42, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      const bx = Math.cos(ang) * ra;
      const by = Math.sin(ang) * rb;
      ctx.beginPath();
      ctx.arc(bx, by, o.sz, 0, Math.PI * 2);
      ctx.fill();

      if (o.ember) {
        ctx.strokeStyle = rgba(ACCENT, 0.5);
        ctx.beginPath();
        ctx.arc(bx, by, o.sz + 5, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    }

    // Core: a hard ember square, deliberately not a glow.
    ctx.fillStyle = ACCENT;
    ctx.fillRect(cx - 3.5, cy - 3.5, 7, 7);
    ctx.strokeStyle = rgba(ACCENT, 0.35);
    ctx.beginPath();
    ctx.arc(cx, cy, 16, 0, Math.PI * 2);
    ctx.stroke();
  }

  return { render, destroy: () => surface.destroy() };
}
