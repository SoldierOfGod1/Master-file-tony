/* hud-orb.js — the arc-reactor core.
 *
 * A Fibonacci-distributed point sphere rotating on Y with a fixed tilt,
 * over a radial core glow. Points nearer the viewer are bigger, brighter
 * and shift to near-white, which is what reads as depth without any 3D
 * machinery.
 *
 * The slow "breath" pulse is CSS (`sog-coreBreath` on the canvas) so it
 * costs nothing per frame; the rotation is here. The orbit rings and
 * their satellites are also CSS — see .hud__ring / .hud__sat. */

import { Surface } from '../util/canvas.js';

const POINTS = 520;
const TILT = 0.42;
const RAD_PER_SEC = 0.27;   // 0.0045 rad/frame at 60fps, made frame-rate independent
const GOLDEN_ANGLE = 2.399963;

export function createOrb(canvasEl) {
  const surface = new Surface(canvasEl);

  // Unit sphere, generated once.
  const px = new Float32Array(POINTS);
  const py = new Float32Array(POINTS);
  const pz = new Float32Array(POINTS);
  for (let i = 0; i < POINTS; i++) {
    const y = 1 - (i / (POINTS - 1)) * 2;
    const r = Math.sqrt(Math.max(0, 1 - y * y));
    const t = i * GOLDEN_ANGLE;
    px[i] = Math.cos(t) * r;
    py[i] = y;
    pz[i] = Math.sin(t) * r;
  }

  const ct = Math.cos(TILT);
  const st = Math.sin(TILT);
  let angle = 0;

  function render(dt) {
    const ctx = surface.begin();
    if (!ctx) return;

    const { w, h } = surface;
    const cx = w / 2;
    const cy = h / 2;
    const R = w * 0.30;

    // Core glow.
    const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, R * 1.15);
    glow.addColorStop(0,    'rgba(180,245,255,.9)');
    glow.addColorStop(0.18, 'rgba(95,230,255,.55)');
    glow.addColorStop(0.5,  'rgba(60,170,220,.12)');
    glow.addColorStop(1,    'rgba(60,170,220,0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(cx, cy, R * 1.15, 0, Math.PI * 2);
    ctx.fill();

    angle += RAD_PER_SEC * dt;
    const ca = Math.cos(angle);
    const sa = Math.sin(angle);

    // Two passes, batched by colour: 520 individual fillStyle changes is
    // the difference between a comfortable frame and a janky one.
    drawShell(ctx, false);
    drawShell(ctx, true);

    function drawShell(c, near) {
      c.fillStyle = near ? '#d5f8ff' : '#5fe6ff';
      for (let i = 0; i < POINTS; i++) {
        const x0 = px[i], y0 = py[i], z0 = pz[i];
        const x = x0 * ca - z0 * sa;
        const z = x0 * sa + z0 * ca;
        const y2 = y0 * ct - z * st;
        const z2 = y0 * st + z * ct;
        const depth = (z2 + 1) / 2;
        if ((depth > 0.72) !== near) continue;

        c.globalAlpha = 0.12 + depth * 0.8;
        c.beginPath();
        c.arc(cx + x * R, cy + y2 * R, 0.5 + depth * 1.7, 0, Math.PI * 2);
        c.fill();
      }
      c.globalAlpha = 1;
    }
  }

  return { render, destroy: () => surface.destroy() };
}
