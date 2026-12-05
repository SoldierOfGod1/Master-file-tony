/* wave.ts — the bottom spectrum, driven by the AnalyserNode.
 *
 * Bar heights come from `engine.amplitude(i, bars)`: live frequency data
 * when a source is connected, the source design's procedural pattern when
 * not. The positional envelope — a sine hump across the width — is applied
 * in both cases; it is part of the design's silhouette, not a fake.
 *
 * The original draws ~200 rects each with its own shadowBlur, i.e. ~200
 * shadow rasterisations per frame. Here every bar goes into one Path2D
 * filled once, with the per-bar alpha carried by a horizontal gradient
 * that reproduces the same hump. One fill, one shadow pass. */

import { Surface, type Renderer } from './canvas';
import type { AudioEngine } from '../audio/engine';

const PITCH = 6;
const BAR_W = 2.5;
const FLOOR = 2;

export function createWave(canvas: HTMLCanvasElement, engine: AudioEngine): Renderer {
  const surface = new Surface(canvas);
  let gradient: CanvasGradient | null = null;
  let gradientW = -1;

  function render(): void {
    const ctx = surface.begin();
    if (!ctx) return;

    const { w, h } = surface;
    const mid = h / 2;
    const bars = Math.max(1, Math.floor(w / PITCH));

    if (gradientW !== w) {
      gradient = ctx.createLinearGradient(0, 0, w, 0);
      // alpha = 0.25 + sin(u·π) · 0.55, sampled at nine stops.
      for (let s = 0; s <= 8; s++) {
        const u = s / 8;
        const a = (0.25 + Math.sin(u * Math.PI) * 0.55).toFixed(3);
        gradient.addColorStop(u, `rgba(95,230,255,${a})`);
      }
      gradientW = w;
    }

    const path = new Path2D();
    for (let i = 0; i < bars; i++) {
      const u = bars > 1 ? i / (bars - 1) : 0.5;
      const env = Math.sin(u * Math.PI);
      const amp = engine.amplitude(i, bars) * env * (h * 0.42) + FLOOR;
      path.rect(i * PITCH + 3, mid - amp, BAR_W, amp * 2);
    }

    ctx.shadowColor = '#5fe6ff';
    ctx.shadowBlur = 6;
    ctx.fillStyle = gradient as CanvasGradient;
    ctx.fill(path);
    ctx.shadowBlur = 0;

    ctx.strokeStyle = 'rgba(95,230,255,.15)';
    ctx.beginPath();
    ctx.moveTo(0, mid);
    ctx.lineTo(w, mid);
    ctx.stroke();
  }

  return { render, destroy: () => surface.destroy() };
}
