/* canvas.ts — DPR-correct canvas surface.
 *
 * The naive pattern (`if (cv.width !== cv.clientWidth * dpr) …`) reads
 * layout on every frame, forcing a style recalc — the usual reason a
 * canvas HUD misses frames. Here a ResizeObserver caches the CSS box so
 * the render path touches no layout at all. */

const MAX_DPR = 2;

/** What every canvas renderer in this folder exposes to the page. */
export interface Renderer {
  render: (dt: number) => void;
  destroy: () => void;
}

/* When the view is CSS-scaled to fit a short viewport (see fit.ts), a
 * canvas keeps its unscaled CSS box but is painted smaller. Folding that
 * factor into the backing-store density keeps a fitted HUD at exactly one
 * backing pixel per device pixel instead of a resampled bitmap. */
let renderScale = 1;
const surfaces = new Set<Surface>();

export function setRenderScale(scale: number): void {
  const next = Math.max(0.25, Math.min(2, scale || 1));
  if (next === renderScale) return;
  renderScale = next;
  for (const surface of surfaces) surface.refresh();
}

let visibilityBound = false;

function bindVisibility(): void {
  if (visibilityBound) return;
  visibilityBound = true;
  // A hidden tab has its rendering steps throttled, so ResizeObserver
  // callbacks stall with it. Re-measure on the way back.
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) for (const surface of surfaces) surface.refresh();
  });
}

export class Surface {
  readonly el: HTMLCanvasElement;
  readonly ctx: CanvasRenderingContext2D;
  w = 0;
  h = 0;
  dpr: number;

  private dirty = true;
  private readonly ro: ResizeObserver;
  private dprQuery: MediaQueryList | null = null;
  private readonly onDpr: () => void;

  constructor(el: HTMLCanvasElement) {
    const ctx = el.getContext('2d');
    if (!ctx) throw new Error('2d canvas context unavailable');

    this.el = el;
    this.ctx = ctx;
    this.dpr = Surface.density();
    surfaces.add(this);
    bindVisibility();

    // The observer is a signal, not a source of truth: its entry carries
    // the rect captured when the resize was observed, which can predate a
    // scale change applied since. Trusting it silently reverts the
    // backing store to a stale size. Reading the element in the callback
    // is already post-layout, so it costs nothing extra.
    this.ro = new ResizeObserver(() => {
      this.apply(el.clientWidth, el.clientHeight);
    });
    this.ro.observe(el);

    this.onDpr = () => {
      this.refresh();
      this.watchDpr();
    };
    this.watchDpr();
    this.apply(el.clientWidth, el.clientHeight);
  }

  private watchDpr(): void {
    this.dprQuery?.removeEventListener('change', this.onDpr);
    this.dprQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    this.dprQuery.addEventListener('change', this.onDpr, { once: true });
  }

  private apply(cssW: number, cssH: number): void {
    const w = Math.round(cssW);
    const h = Math.round(cssH);
    if (w === this.w && h === this.h && !this.dirty) return;
    this.w = w;
    this.h = h;
    this.dirty = false;
    if (w > 0 && h > 0) {
      this.el.width = Math.round(w * this.dpr);
      this.el.height = Math.round(h * this.dpr);
    }
  }

  /** Re-derive density and re-measure from live layout. Event-driven only. */
  refresh(): void {
    this.dpr = Surface.density();
    this.dirty = true;
    this.apply(this.el.clientWidth, this.el.clientHeight);
  }

  private static density(): number {
    return Math.min((window.devicePixelRatio || 1) * renderScale, MAX_DPR * 1.5);
  }

  /**
   * Prepare the context for a frame: reset to CSS pixels and clear.
   * Returns null when the canvas has no box yet, which renderers treat as
   * "skip this frame".
   */
  begin(): CanvasRenderingContext2D | null {
    if (this.w <= 0 || this.h <= 0) return null;
    const { ctx } = this;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.w, this.h);
    ctx.globalAlpha = 1;
    ctx.shadowBlur = 0;
    return ctx;
  }

  destroy(): void {
    surfaces.delete(this);
    this.ro.disconnect();
    this.dprQuery?.removeEventListener('change', this.onDpr);
  }
}
