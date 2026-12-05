/* dom.js — the little bit of DOM plumbing this app needs.
 *
 * No framework. Text bindings are resolved once into a lookup keyed by
 * `data-bind`, and writes are guarded so an unchanged string never
 * touches the DOM — which is what keeps the 1Hz clock and the 4s data
 * poll off the render path entirely. */

/** Collect every [data-bind] under `root` into { key: element }. */
export function bindings(root = document) {
  const map = new Map();
  for (const el of root.querySelectorAll('[data-bind]')) {
    map.set(el.dataset.bind, el);
  }
  return {
    /** Write text only if it actually changed. */
    set(key, value) {
      const el = map.get(key);
      if (!el) return;
      const next = String(value);
      if (el.textContent !== next) el.textContent = next;
    },
    get: (key) => map.get(key),
  };
}

/** document.querySelector, but it throws instead of returning null. */
export function must(selector, root = document) {
  const el = root.querySelector(selector);
  if (!el) throw new Error(`missing required element: ${selector}`);
  return el;
}

/** Create an element with optional class and children/text. */
export function h(tag, className, children) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (children == null) return el;
  if (Array.isArray(children)) el.append(...children);
  else if (children instanceof Node) el.append(children);
  else el.textContent = String(children);
  return el;
}

/** Namespaced create, for the sparkline SVG. */
export function svg(tag, attrs = {}) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  return el;
}
