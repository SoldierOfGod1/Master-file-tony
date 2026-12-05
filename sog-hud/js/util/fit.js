/* fit.js — keep the whole composition on screen, always.
 *
 * Both source designs are fixed desktop compositions: absolutely
 * positioned rails, a 520px core, a bottom strip. v1 even declares
 * `min-height: 760px`. On a 1280x800 display at 150% scaling the real
 * CSS viewport is about 1280x670, and the core would sit on top of the
 * waveform.
 *
 * Clipping it or re-flowing it would both change the design. Scaling
 * does not: above each view's minimum the layout stays fluid exactly as
 * drawn, and below it the view is pinned to its minimum box and scaled
 * down to fit, letterboxed and centred. Same composition, smaller.
 *
 * Canvases compensate by multiplying their backing-store density by the
 * same factor (see setRenderScale), so a scaled-down console is still
 * pixel-sharp rather than a resampled bitmap. */

import { setRenderScale } from './canvas.js';

/** Smallest box each design can occupy before it must be scaled.
 *
 * These are the compositions' real minimums, not guesses: v1 declares
 * `min-height: 760px`, and v2's left column (title, rule, lede, clock,
 * three stat rows) needs ~920px of logical height before its type hits
 * the floor of its clamp() range and starts overrunning the trace. */
const MIN_BOX = {
  hud: { w: 1180, h: 760 },
  observatory: { w: 960, h: 920 },
};

let activeId = 'hud';
let scale = 1;

export function getFitScale() { return scale; }

/** Recompute and apply the fit for the currently active view. */
export function applyFit(id = activeId) {
  activeId = id;
  const box = MIN_BOX[id];
  const el = document.querySelector(`[data-view-id="${id}"]`);
  if (!box || !el) return;

  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const next = Math.min(1, vw / box.w, vh / box.h);

  // v2 sizes its type with clamp(min, Nvh, max). Inside a scaled view
  // `vh` still resolves against the real viewport, not the logical box —
  // so on a short screen every clamp pins to its floor and the column
  // overruns the trace. --vh / --vw track the logical box instead, which
  // is what those clamps actually mean here.
  const logicalW = next >= 1 ? vw : Math.max(box.w, vw / next);
  const logicalH = next >= 1 ? vh : Math.max(box.h, vh / next);
  document.documentElement.style.setProperty('--vh', `${logicalH / 100}px`);
  document.documentElement.style.setProperty('--vw', `${logicalW / 100}px`);

  if (next >= 1) {
    // Roomy enough — hand the layout back to the stylesheet untouched.
    el.style.removeProperty('width');
    el.style.removeProperty('height');
    el.style.removeProperty('transform');
    el.style.removeProperty('position');
    el.style.removeProperty('left');
    el.style.removeProperty('top');
    scale = 1;
  } else {
    const w = logicalW;
    const h = logicalH;
    el.style.position = 'absolute';
    el.style.left = '0';
    el.style.top = '0';
    el.style.width = `${w}px`;
    el.style.height = `${h}px`;
    el.style.transform = `scale(${next})`;
    scale = next;
  }

  document.documentElement.style.setProperty('--fit', String(scale));
  setRenderScale(scale);
}

let pending = null;
window.addEventListener('resize', () => {
  // Coalesce resize storms into one layout pass per frame.
  if (pending) return;
  pending = requestAnimationFrame(() => { pending = null; applyFit(); });
});
