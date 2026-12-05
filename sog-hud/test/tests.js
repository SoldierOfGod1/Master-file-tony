/* tests.js — behaviour that would be expensive to debug by eye.
 *
 * The audio tests exercise the real AudioEngine sampling path. An
 * AudioContext can always be *constructed* without a user gesture (it
 * just starts suspended), so the analyser, the byte buffers and the
 * log-spaced band edges are all built exactly as they are in the app;
 * only the sample source is a stub. That means the FFT -> bands ->
 * amplitude -> bar-height chain under test is the shipping code, not a
 * re-implementation of it. */

import { test, expect, report } from './harness.js';
import { AudioEngine } from '../js/audio/engine.js';
import { thousands, uptimeClock, sparkPoints, clamp, signedPct, utcOffset } from '../js/util/format.js';
import { projectValue, uptimeSeconds } from '../js/data.js';

/** Analyser stand-in: writes a chosen spectrum and waveform into the
 *  same Uint8Arrays the real node would. */
function stubAnalyser(engine, { spectrum, waveform }) {
  engine.analyser = {
    frequencyBinCount: engine._freq.length,
    fftSize: engine._time.length,
    getByteFrequencyData: (arr) => { for (let i = 0; i < arr.length; i++) arr[i] = spectrum(i, arr.length); },
    getByteTimeDomainData: (arr) => { for (let i = 0; i < arr.length; i++) arr[i] = waveform(i, arr.length); },
  };
  engine.live = true;
}

/** Run enough frames for the attack/release smoothing to settle. */
const settle = (engine, frames = 90) => { for (let i = 0; i < frames; i++) engine.frame(1 / 60); };

await test('format: figures render the way the design does', () => {
  expect.equal(thousands(2384102), '2,384,102', 'thousands separators');
  expect.equal(thousands(842.4), '842', 'rounds to whole units');
  expect.equal(uptimeClock(412 * 3600 + 6 * 60 + 55), '412:06:55', 'uptime passes 24h without rolling over');
  expect.equal(uptimeClock(-5), '00:00:00', 'negative uptime clamps');
  expect.equal(signedPct(4.7), '+4.7%', 'positive delta signed');
  expect.equal(signedPct(-1.25), '-1.3%', 'negative delta signed');
  expect.ok(/^UTC[+-]\d{2}/.test(utcOffset(new Date())), 'utc offset shape');
  expect.equal(clamp(5, 0, 1), 1, 'clamp upper');
});

await test('format: sparkline stays inside its 90x24 box', () => {
  const pts = sparkPoints([4, 6, 5, 8, 7, 9, 7, 11, 10, 13]);
  const pairs = pts.split(' ').map((p) => p.split(',').map(Number));
  expect.equal(pairs.length, 10, 'one point per sample');
  expect.equal(pairs[0][0], 0, 'starts at x=0');
  expect.equal(pairs[9][0], 90, 'ends at x=90');
  expect.ok(pairs.every(([, y]) => y >= 0 && y <= 24), 'every y within the box');
  expect.greater(pairs[0][1], pairs[9][1], 'a rising series draws upward (y decreases)');

  const flat = sparkPoints([5, 5, 5, 5]).split(' ').map((p) => Number(p.split(',')[1]));
  expect.ok(flat.every((y) => Number.isFinite(y)), 'a flat series does not divide by zero');
});

await test('data: the file is the truth, drift only animates between edits', () => {
  const card = { value: 1000, driftPerMinute: 60 };
  expect.equal(projectValue(card, 0), 1000, 'at load, the file value exactly');
  expect.equal(projectValue(card, 60), 1060, 'one minute of drift');
  expect.equal(projectValue({ value: 842, driftPerMinute: 0 }, 9999), 842, 'zero drift holds the figure still');

  const started = Date.now() - 5000;
  expect.within(uptimeSeconds({ bootedAt: null }, started), 4.5, 6, 'falls back to session uptime');
  expect.within(
    uptimeSeconds({ bootedAt: new Date(Date.now() - 3600_000).toISOString() }, started),
    3599, 3601, 'uses bootedAt when present',
  );
  expect.within(uptimeSeconds({ bootedAt: 'not-a-date' }, started), 4.5, 6, 'bad date falls back rather than NaN');
});

await test('audio: idle drives the bars with the source design pattern', () => {
  const engine = new AudioEngine();
  expect.equal(engine.live, false, 'starts with no source');

  settle(engine, 10);
  const bars = Array.from({ length: 64 }, (_, i) => engine.amplitude(i, 64));
  expect.ok(bars.every((v) => v >= 0 && v <= 1), 'every bar normalised');
  expect.greater(Math.max(...bars) - Math.min(...bars), 0.3, 'idle pattern has real shape, not a flat line');
  expect.greater(Math.max(...bars), 0.85, 'idle reaches the design amplitude rather than a damped version');

  const w = engine.waveSample();
  expect.within(w, -1, 1, 'trace sample in range');
});

await test('audio: a speech estimate ducks and drives the idle pattern', () => {
  const engine = new AudioEngine();
  settle(engine, 10);
  const quiet = engine.amplitude(7, 64);

  engine.envelopeOverride = 1;
  settle(engine, 30);
  const loud = engine.amplitude(7, 64);
  expect.greater(loud, quiet * 0.9, 'full envelope is at least as strong as idle');
  expect.within(engine.level, 0.8, 1, 'level tracks the envelope');
  expect.equal(engine.speaking, true, 'reports speaking while an envelope is present');

  engine.envelopeOverride = null;
  settle(engine, 60);
  expect.within(engine.level, 0, 0.05, 'level decays back to silence');
  expect.equal(engine.speaking, false, 'stops reporting speaking');
});

await test('audio: live frequency data drives bar heights', async () => {
  const engine = new AudioEngine();
  await engine.ensureContext();          // suspended is fine; buffers are real
  expect.ok(engine.analyser, 'analyser node built');
  expect.ok(engine._bandEdges && engine._bandEdges.length === 97, 'log band edges built');

  // Energy only in the bottom eighth of the spectrum.
  stubAnalyser(engine, {
    spectrum: (i, n) => (i < n / 8 ? 255 : 0),
    waveform: (i) => 128 + Math.round(90 * Math.sin(i / 12)),
  });
  settle(engine);

  const low = engine.amplitude(2, 64);
  const high = engine.amplitude(61, 64);
  expect.greater(low, 0.7, 'a loud low band drives its bars near full height');
  expect.within(high, 0, 0.15, 'a silent high band stays near the floor');
  expect.greater(low, high * 4, 'the spectrum is actually resolved across the bar row');
  expect.equal(engine.speaking, true, 'a loud waveform counts as speaking');
  expect.greater(engine.level, 0.5, 'RMS level reflects a loud signal');

  // Silence: attack is fast, release is slow, so it must actually fall.
  stubAnalyser(engine, { spectrum: () => 0, waveform: () => 128 });
  settle(engine, 180);
  expect.within(engine.amplitude(2, 64), 0, 0.1, 'bars fall back on silence');
  expect.equal(engine.speaking, false, 'silence is not speaking');
  expect.within(engine.level, 0, 0.05, 'level returns to zero');
});

await test('audio: sampling never returns out-of-range values', () => {
  const engine = new AudioEngine();
  for (const override of [null, 0, 0.5, 1]) {
    engine.envelopeOverride = override;
    settle(engine, 5);
    for (const [i, n] of [[0, 1], [0, 200], [199, 200], [5, 10]]) {
      expect.within(engine.amplitude(i, n), 0, 1, `amplitude(${i},${n}) with override ${override}`);
    }
    expect.within(engine.waveSample(), -1, 1, `waveSample with override ${override}`);
  }
});

await test('audio: disconnect returns cleanly to idle', async () => {
  const engine = new AudioEngine();
  await engine.ensureContext();
  stubAnalyser(engine, { spectrum: () => 200, waveform: () => 200 });
  settle(engine, 20);
  expect.equal(engine.live, true, 'live while a source is attached');

  engine.disconnect();
  expect.equal(engine.live, false, 'not live after disconnect');
  expect.equal(engine.sourceName, 'IDLE', 'source name resets');
  settle(engine, 5);
  expect.within(engine.amplitude(3, 64), 0, 1, 'idle pattern resumes without error');
});

report(document.getElementById('out'));
