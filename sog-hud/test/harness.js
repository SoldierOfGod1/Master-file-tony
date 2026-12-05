/* harness.js — a ~40 line test runner.
 *
 * Enough to assert on real module behaviour in a real browser without
 * pulling a toolchain into a zero-build project. Results land on the
 * page and on window.__results so they can be read programmatically. */

const results = [];
let current = null;

export function test(name, fn) {
  current = { name, checks: [], error: null };
  results.push(current);
  try {
    const out = fn();
    if (out instanceof Promise) {
      return out.catch((err) => { current.error = String(err); });
    }
  } catch (err) {
    current.error = String(err && err.stack ? err.stack : err);
  }
  return Promise.resolve();
}

function record(pass, message) {
  if (!current) throw new Error('assertion outside a test');
  current.checks.push({ pass, message });
}

export const expect = {
  ok(value, message) { record(Boolean(value), `${message} (got ${fmt(value)})`); },
  equal(actual, wanted, message) {
    record(Object.is(actual, wanted), `${message} — expected ${fmt(wanted)}, got ${fmt(actual)}`);
  },
  within(value, lo, hi, message) {
    record(value >= lo && value <= hi, `${message} — ${fmt(value)} in [${lo}, ${hi}]`);
  },
  greater(a, b, message) { record(a > b, `${message} — ${fmt(a)} > ${fmt(b)}`); },
};

const fmt = (v) => (typeof v === 'number' ? Math.round(v * 1000) / 1000 : String(v));

export function report(root) {
  let passed = 0;
  let failed = 0;
  const frag = document.createDocumentFragment();

  for (const t of results) {
    const bad = t.error || t.checks.some((c) => !c.pass);
    if (bad) failed++; else passed++;

    const block = document.createElement('div');
    block.className = `t ${bad ? 'fail' : 'pass'}`;
    block.append(Object.assign(document.createElement('h2'),
      { textContent: `${bad ? 'FAIL' : 'PASS'}  ${t.name}` }));
    for (const c of t.checks) {
      block.append(Object.assign(document.createElement('div'), {
        className: `c ${c.pass ? 'ok' : 'no'}`,
        textContent: `${c.pass ? '  ok  ' : '  ✗   '}${c.message}`,
      }));
    }
    if (t.error) {
      block.append(Object.assign(document.createElement('pre'), { textContent: t.error }));
    }
    frag.append(block);
  }

  const summary = document.createElement('h1');
  summary.className = failed ? 'fail' : 'pass';
  summary.textContent = `${passed} passed, ${failed} failed`;
  root.replaceChildren(summary, frag);

  window.__results = {
    passed,
    failed,
    failures: results
      .filter((t) => t.error || t.checks.some((c) => !c.pass))
      .map((t) => ({
        name: t.name,
        error: t.error,
        failed: t.checks.filter((c) => !c.pass).map((c) => c.message),
      })),
  };
}
