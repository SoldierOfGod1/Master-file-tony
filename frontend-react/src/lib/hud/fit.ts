/* fit.ts — keep the whole composition on screen.
 *
 * ARC CORE is a fixed desktop composition: 250px rails, a 520px core, a
 * bottom strip, and a declared `min-height: 760px`. On a 1280x800 display
 * at 150% scaling the real CSS viewport is about 1280x670 and the core
 * would sit on top of the waveform.
 *
 * Clipping or re-flowing would both change the design. Scaling does not:
 * above the minimum the layout stays fluid exactly as drawn, and below it
 * the view is pinned to its minimum box and scaled to fit. Canvases fold
 * the same factor into their backing-store density (see canvas.ts), so a
 * fitted HUD stays pixel-sharp. */

import { setRenderScale } from './canvas';

const MIN_W = 1180;
const MIN_H = 760;

/**
 * Size and scale `el` to cover the viewport without ever letting the
 * composition fall below its minimum box. Returns the applied scale.
 */
export function applyFit(el: HTMLElement): number {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const scale = Math.min(1, vw / MIN_W, vh / MIN_H);

  if (scale >= 1) {
    el.style.removeProperty('width');
    el.style.removeProperty('height');
    el.style.removeProperty('transform');
    setRenderScale(1);
    return 1;
  }

  // Stretching the logical box by 1/scale means the scaled result covers
  // the viewport exactly — no letterboxing, and every `right:` / `bottom:`
  // offset in the stylesheet still resolves against a real edge.
  el.style.width = `${Math.max(MIN_W, vw / scale)}px`;
  el.style.height = `${Math.max(MIN_H, vh / scale)}px`;
  el.style.transform = `scale(${scale})`;
  setRenderScale(scale);
  return scale;
}

/**
 * Keep `el` fitted for as long as the returned disposer is not called.
 * Resize storms are coalesced into one layout pass per frame.
 */
export function watchFit(el: HTMLElement): () => void {
  let pending = 0;

  const run = () => {
    pending = 0;
    applyFit(el);
  };

  const onResize = () => {
    if (pending) return;
    pending = requestAnimationFrame(run);
  };

  applyFit(el);
  window.addEventListener('resize', onResize);

  return () => {
    window.removeEventListener('resize', onResize);
    if (pending) cancelAnimationFrame(pending);
    el.style.removeProperty('width');
    el.style.removeProperty('height');
    el.style.removeProperty('transform');
    setRenderScale(1);
  };
}
