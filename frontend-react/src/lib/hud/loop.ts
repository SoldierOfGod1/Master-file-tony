/* loop.ts — one requestAnimationFrame loop for the HUD.
 *
 * Renderers register here instead of each calling rAF. One loop means one
 * browser callback per frame, deterministic draw order, and a single place
 * to suspend work when the tab is hidden — which is what keeps the arc
 * core and the spectrum row at 60fps together. */

export type RenderFn = (dt: number, elapsed: number) => void;

interface Task {
  fn: RenderFn;
  active: boolean;
}

export interface LoopHandle {
  setActive: (active: boolean) => void;
  remove: () => void;
}

const tasks = new Map<string, Task>();

let rafId: number | null = null;
let lastTs = 0;
let elapsed = 0;

function frame(ts: number): void {
  rafId = requestAnimationFrame(frame);

  // Clamped so a background stall or a paused debugger does not
  // fast-forward every animation on the next frame.
  const dt = lastTs ? Math.min((ts - lastTs) / 1000, 0.05) : 0.016;
  lastTs = ts;
  elapsed += dt;

  for (const task of tasks.values()) {
    if (!task.active) continue;
    try {
      task.fn(dt, elapsed);
    } catch (err: unknown) {
      // A throwing renderer must not take the whole loop down with it.
      task.active = false;
      reportRendererFailure(err);
    }
  }
}

function reportRendererFailure(err: unknown): void {
  const message = err instanceof Error ? err.message : String(err);
  // Surfaced through the error event so the app's existing handling sees
  // it; the loop keeps running for every other renderer.
  window.dispatchEvent(new ErrorEvent('error', {
    message: `[hud] renderer disabled after failure: ${message}`,
    error: err instanceof Error ? err : new Error(message),
  }));
}

function start(): void {
  if (rafId === null) {
    lastTs = 0;
    rafId = requestAnimationFrame(frame);
  }
}

function stop(): void {
  if (rafId !== null) {
    cancelAnimationFrame(rafId);
    rafId = null;
  }
}

let visibilityBound = false;

function bindVisibility(): void {
  if (visibilityBound) return;
  visibilityBound = true;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stop();
    else if (tasks.size > 0) start();
  });
}

export const loop = {
  /** Register a renderer. Returns a handle for enabling/removing it. */
  add(id: string, fn: RenderFn, options: { active?: boolean } = {}): LoopHandle {
    tasks.set(id, { fn, active: options.active ?? true });
    bindVisibility();
    start();
    return {
      setActive: (active: boolean) => {
        const task = tasks.get(id);
        if (task) task.active = active;
      },
      remove: () => {
        tasks.delete(id);
        if (tasks.size === 0) stop();
      },
    };
  },

  get elapsed(): number {
    return elapsed;
  },
};
