/* canvas.js — DPR-correct canvas surface.
 *
 * The naive pattern (`if (cv.width !== cv.clientWidth * dpr) ...`) reads
 * layout on every single frame, which forces a style recalc and is the
 * usual reason a canvas HUD misses frames. Here a ResizeObserver caches
 * the CSS box, so the render path touches no layout at all. */

const MAX_DPR = 2;

/* When the whole view is CSS-scaled down to fit the viewport (see
 * util/fit.js), a canvas keeps its unscaled CSS box but is painted
 * smaller. Folding that factor into the backing-store density is what
 * stops a fitted console from looking like a resampled screenshot. */
let renderScale = 1;
/** @type {Set<Surface>} */
const surfaces = new Set();

export function setRenderScale(scale) {
  const next = Math.max(0.25, Math.min(2, scale || 1));
  if (next === renderScale) return;
  renderScale = next;
  for (const s of surfaces) s.refresh();
}

/** Re-measure everything on becoming visible — see Surface.refresh(). */
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) for (const s of surfaces) s.refresh();
});

export class Surface {
  /** @param {HTMLCanvasElement} el */
  constructor(el) {
    this.el = el;
    this.ctx = el.getContext('2d');
    this.w = 0;
    this.h = 0;
    this.dpr = Surface._density();
    this._dirty = true;
    surfaces.add(this);

    // The observer is used as a signal, not as a source of truth. Its
    // entry carries the rect captured when the resize was *observed*,
    // which can be older than a scale change applied since — trusting it
    // silently reverts the backing store to a stale size. Reading the
    // element inside the callback is already post-layout, so it costs
    // nothing extra and is always current.
    this._ro = new ResizeObserver(() => {
      this._apply(el.clientWidth, el.clientHeight);
    });
    this._ro.observe(el);

    // ResizeObserver does not fire for a devicePixelRatio change (moving
    // the window to a different-density display), so watch that too.
    this._dprQuery = null;
    this._watchDpr();

    this._apply(el.clientWidth, el.clientHeight);
  }

  _watchDpr() {
    if (this._dprQuery) this._dprQuery.removeEventListener('change', this._onDpr);
    this._onDpr = () => {
      this.refresh();
      this._watchDpr();
    };
    this._dprQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    this._dprQuery.addEventListener('change', this._onDpr, { once: true });
  }

  _apply(cssW, cssH) {
    const w = Math.round(cssW);
    const h = Math.round(cssH);
    if (w === this.w && h === this.h && !this._dirty) return;
    this.w = w;
    this.h = h;
    this._dirty = false;
    if (w > 0 && h > 0) {
      this.el.width = Math.round(w * this.dpr);
      this.el.height = Math.round(h * this.dpr);
    }
    this.onResize?.(w, h);
  }

  /**
   * Prepare the context for a frame: reset transform to CSS pixels and
   * clear. Returns null when the canvas has no box yet (hidden view),
   * which renderers treat as "skip this frame".
   * @returns {CanvasRenderingContext2D | null}
   */
  begin() {
    if (this.w <= 0 || this.h <= 0) return null;
    const { ctx } = this;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.w, this.h);
    ctx.globalAlpha = 1;
    ctx.shadowBlur = 0;
    return ctx;
  }

  /**
   * Re-derive the backing-store density and re-measure.
   *
   * This reads layout directly instead of waiting for the observer: a
   * hidden tab has its rendering steps throttled, so ResizeObserver
   * callbacks stall too, and a view can be shown at a size the observer
   * has not reported yet. Cheap, and only ever called on a real event
   * (scale change, DPR change, tab becoming visible) — never per frame.
   */
  refresh() {
    this.dpr = Surface._density();
    this._dirty = true;
    this._apply(this.el.clientWidth, this.el.clientHeight);
  }

  static _density() {
    return Math.min((window.devicePixelRatio || 1) * renderScale, MAX_DPR * 1.5);
  }

  destroy() {
    surfaces.delete(this);
    this._ro.disconnect();
    this._dprQuery?.removeEventListener('change', this._onDpr);
  }
}
