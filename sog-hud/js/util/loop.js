/* loop.js — one requestAnimationFrame loop for the whole page.
 *
 * Every canvas renderer registers here instead of calling rAF itself.
 * One loop means: one browser callback per frame, deterministic draw
 * order, and a single place to suspend work when the tab is hidden or
 * a view is off-screen — which is what actually keeps this at 60fps
 * with two full designs loaded at once. */

const REDUCED_MOTION = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** @type {Map<string, {fn: (dt:number, t:number)=>void, active: boolean}>} */
const tasks = new Map();

let rafId = null;
let lastTs = 0;
let elapsed = 0;

function frame(ts) {
  rafId = requestAnimationFrame(frame);

  // dt in seconds, clamped so a background stall or a breakpoint does
  // not fast-forward every animation on the next frame.
  const dt = lastTs ? Math.min((ts - lastTs) / 1000, 0.05) : 0.016;
  lastTs = ts;
  elapsed += dt;

  for (const task of tasks.values()) {
    if (!task.active) continue;
    try {
      task.fn(dt, elapsed);
    } catch (err) {
      // A throwing renderer must not take the whole loop down with it.
      console.error('[loop] renderer failed, disabling:', err);
      task.active = false;
    }
  }
}

function start() {
  if (rafId === null) {
    lastTs = 0;
    rafId = requestAnimationFrame(frame);
  }
}

function stop() {
  if (rafId !== null) {
    cancelAnimationFrame(rafId);
    rafId = null;
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) stop();
  else start();
});

export const loop = {
  /** Register a renderer. Returns a handle for enabling/disabling it. */
  add(id, fn, { active = true } = {}) {
    tasks.set(id, { fn, active });
    start();
    return {
      setActive: (v) => { const t = tasks.get(id); if (t) t.active = v; },
      remove: () => tasks.delete(id),
    };
  },

  /** Enable/disable every renderer whose id starts with `prefix`. */
  setGroupActive(prefix, active) {
    for (const [id, task] of tasks) {
      if (id.startsWith(prefix)) task.active = active;
    }
  },

  get elapsed() { return elapsed; },
  get reducedMotion() { return REDUCED_MOTION; },
};
