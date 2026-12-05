/* engine.js — the AnalyserNode pipeline both waveforms read from.
 *
 * Graph:
 *
 *     <audio> ─┐
 *     mic ─────┼─→ [gain] ─→ [AnalyserNode] ─→ (destination, element only)
 *     tab ─────┘
 *
 * Only the <audio> element is connected through to `destination`; mic and
 * tab-capture are analysed but never played back, otherwise you get a
 * feedback loop / doubled audio.
 *
 * Renderers never touch the analyser. They call `amplitude(i, count)` for
 * spectrum bars and `waveSample()` for the ink trace, and the engine
 * decides whether that comes from live audio or the procedural idle
 * pattern. That is what lets a single renderer serve both states without
 * branching, and why the visuals never look dead.
 */

import { clamp } from '../util/format.js';

const FFT_SIZE = 2048;
const BANDS = 96;          // log-spaced buckets the bars are resampled from
const LO_HZ = 55;
const HI_HZ = 9000;
const SILENCE = 0.006;     // RMS below this counts as "not speaking"

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.analyser = null;
    this.gain = null;

    this.sourceName = 'IDLE';
    this.sourceDetail = 'SYNTHETIC';
    this.live = false;          // a real source is connected
    this.speaking = false;      // ...and currently above the silence floor
    this.level = 0;             // smoothed RMS, 0..1
    this.peak = 0;

    this._freq = null;
    this._time = null;
    this._bands = new Float32Array(BANDS);
    this._bandEdges = null;
    this._t = 0;                // idle-pattern clock

    /** @type {AudioNode | null} */
    this._current = null;
    /** @type {MediaStream | null} */
    this._stream = null;
    /** @type {MediaElementAudioSourceNode | null} */
    this._elementNode = null;

    /** External envelope override (speech estimation), 0..1 or null. */
    this.envelopeOverride = null;

    this.onchange = null;       // () => void, fired when the source changes
  }

  // ── Context ───────────────────────────────────────────────

  /** Create/resume the AudioContext. Must be called from a user gesture. */
  async ensureContext() {
    if (!this.ctx) {
      const Ctor = window.AudioContext || window.webkitAudioContext;
      if (!Ctor) throw new Error('Web Audio API unavailable in this browser');
      this.ctx = new Ctor();

      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = FFT_SIZE;
      this.analyser.smoothingTimeConstant = 0.72;
      this.analyser.minDecibels = -88;
      this.analyser.maxDecibels = -12;

      this.gain = this.ctx.createGain();
      this.gain.gain.value = 1;
      this.gain.connect(this.analyser);

      this._freq = new Uint8Array(this.analyser.frequencyBinCount);
      this._time = new Uint8Array(this.analyser.fftSize);
      this._bandEdges = buildBandEdges(this.ctx.sampleRate, this.analyser.frequencyBinCount);
    }
    await this._resume();
    return this.ctx;
  }

  /**
   * Resume the context without ever blocking the caller.
   *
   * Under the autoplay policy `resume()` on a context created outside a
   * user gesture returns a promise that may never settle. Awaiting it
   * unconditionally deadlocks every caller — source attach included — so
   * it is raced against a short timeout. If it is still suspended the
   * engine says so and arms a one-shot listener, so the operator's next
   * click anywhere on the page brings audio up.
   */
  async _resume() {
    if (this.ctx.state !== 'suspended') return;
    await Promise.race([
      this.ctx.resume().catch(() => {}),
      new Promise((r) => setTimeout(r, 800)),
    ]);
    if (this.ctx.state === 'suspended') {
      this.sourceDetail = 'BLOCKED — CLICK TO ENABLE';
      this.onchange?.();
      if (!this._armed) {
        this._armed = true;
        const wake = async () => {
          await this.ctx.resume().catch(() => {});
          this._armed = false;
          if (this.ctx.state === 'running' && this.sourceDetail.startsWith('BLOCKED')) {
            this.sourceDetail = this.live ? 'RESUMED' : 'SYNTHETIC';
            this.onchange?.();
          }
        };
        document.addEventListener('pointerdown', wake, { once: true });
        document.addEventListener('keydown', wake, { once: true });
      }
    }
  }

  // ── Source management ─────────────────────────────────────

  /** Detach whatever is currently feeding the analyser. */
  disconnect({ silent = false } = {}) {
    if (this._current) {
      try { this._current.disconnect(); } catch { /* already gone */ }
      this._current = null;
    }
    if (this._stream) {
      for (const track of this._stream.getTracks()) track.stop();
      this._stream = null;
    }
    this.live = false;
    this.speaking = false;
    this.sourceName = 'IDLE';
    this.sourceDetail = 'SYNTHETIC';
    if (!silent) this.onchange?.();
  }

  /**
   * Route a node into the analyser.
   * @param {AudioNode} node
   * @param {{name:string, detail:string, monitor?:boolean}} meta
   *        monitor=true also sends it to the speakers (element playback).
   */
  _attach(node, { name, detail, monitor = false }) {
    this.disconnect({ silent: true });
    node.connect(this.gain);
    if (monitor) this.gain.connect(this.ctx.destination);
    else { try { this.gain.disconnect(this.ctx.destination); } catch { /* not connected */ } }
    this._current = node;
    this.live = true;
    this.sourceName = name;
    this.sourceDetail = detail;
    this.onchange?.();
  }

  /**
   * Route an <audio>/<video> element in. A MediaElementSource can only be
   * created once per element, so the node is cached and reused.
   */
  async attachElement(el, detail = 'ELEMENT') {
    await this.ensureContext();
    if (!this._elementNode) this._elementNode = this.ctx.createMediaElementSource(el);
    this._attach(this._elementNode, { name: 'STREAM', detail, monitor: true });
  }

  /** Route a MediaStream (mic or tab capture) in. Analysed, not played. */
  async attachStream(stream, name, detail) {
    await this.ensureContext();
    const node = this.ctx.createMediaStreamSource(stream);
    this._attach(node, { name, detail, monitor: false });
    this._stream = stream;
    // If the operator revokes the share from the browser's own UI, fall
    // back cleanly instead of freezing on the last frame of data.
    for (const track of stream.getTracks()) {
      track.addEventListener('ended', () => {
        if (this._stream === stream) this.disconnect();
      });
    }
  }

  // ── Per-frame sampling ────────────────────────────────────

  /** Called once per animation frame, before any renderer draws. */
  frame(dt) {
    this._t += dt;

    if (!this.live || !this.analyser) {
      // Decay toward the estimated envelope (speech) or to zero.
      const target = this.envelopeOverride ?? 0;
      this.level += (target - this.level) * Math.min(1, dt * 9);
      this.speaking = this.level > 0.02 && this.envelopeOverride !== null;
      return;
    }

    this.analyser.getByteFrequencyData(this._freq);
    this.analyser.getByteTimeDomainData(this._time);

    // RMS from the time domain — a real loudness measure, unlike summing
    // the (already log-scaled, already smoothed) frequency bytes.
    let sum = 0;
    for (let i = 0; i < this._time.length; i++) {
      const v = (this._time[i] - 128) / 128;
      sum += v * v;
    }
    const rms = Math.sqrt(sum / this._time.length);
    this.level += (clamp(rms * 3.2, 0, 1) - this.level) * Math.min(1, dt * 14);
    this.peak = Math.max(this.peak * 0.94, this.level);
    this.speaking = rms > SILENCE;

    // Fold the FFT into log-spaced bands: linear bins give a squashed
    // right-hand side where nothing visible happens for voice.
    const edges = this._bandEdges;
    for (let b = 0; b < BANDS; b++) {
      const from = edges[b];
      const to = Math.max(edges[b + 1], from + 1);
      let max = 0;
      for (let i = from; i < to; i++) if (this._freq[i] > max) max = this._freq[i];
      const target = max / 255;
      // Fast attack, slow release — reads as "voice", not as a strobe.
      const prev = this._bands[b];
      this._bands[b] = target > prev
        ? prev + (target - prev) * Math.min(1, dt * 28)
        : prev + (target - prev) * Math.min(1, dt * 7);
    }
  }

  // ── Renderer-facing sampling ──────────────────────────────

  /**
   * Spectrum amplitude for bar `i` of `count`, 0..1.
   * Live: resampled from the log bands. Idle: the source design's
   * procedural pattern, so the console never looks switched off.
   */
  amplitude(i, count) {
    if (!this.live) return this._idleBar(i, count);

    const u = count > 1 ? i / (count - 1) : 0;
    const pos = u * (BANDS - 1);
    const lo = Math.floor(pos);
    const hi = Math.min(BANDS - 1, lo + 1);
    const f = pos - lo;
    const v = this._bands[lo] * (1 - f) + this._bands[hi] * f;

    // A little floor keeps the bar row legible between syllables.
    return clamp(v * 1.15 + 0.02, 0, 1);
  }

  /** Signed instantaneous sample for the ink trace, -1..1. */
  waveSample() {
    if (!this.live) return this._idleTrace();
    const t = this._time;
    const mid = t.length >> 1;
    // Average a short window around the centre of the buffer: a single
    // sample is pure aliasing noise at 60fps.
    let sum = 0;
    for (let i = mid - 24; i < mid + 24; i++) sum += (t[i] - 128) / 128;
    return clamp((sum / 48) * 4.5, -1, 1);
  }

  _idleBar(i, count) {
    const t = this._t * 3;   // matches the source design's t += 0.05 @60fps
    const a = Math.abs(Math.sin(i * 0.5 + t) * 0.5 + Math.sin(i * 0.13 - t * 1.7) * 0.5);
    // Idle is the source design's own waveform, at its own amplitude —
    // damping it here would make the default state quieter than the
    // design it is copying. A speech estimate ducks and drives it so the
    // voice still visibly moves the bars.
    const speech = this.envelopeOverride;
    return clamp(speech === null ? a : a * (0.25 + speech * 0.75), 0, 1);
  }

  _idleTrace() {
    const t = this._t * 5.4;  // matches v2's t += 0.09 @60fps
    const base =
      (Math.sin(t) * 0.4 + Math.sin(t * 2.7) * 0.3 + Math.sin(t * 6.1) * 0.18) *
      (0.4 + Math.abs(Math.sin(t * 0.17)) * 0.6) +
      (Math.random() - 0.5) * 0.12;
    const speech = this.envelopeOverride ?? 0;
    return clamp(base * (0.5 + speech * 1.4), -1, 1);
  }

  /** Human-readable state for the console + both header strips. */
  get status() {
    return `${this.sourceName} · ${this.sourceDetail}`;
  }
}

/** Log-spaced FFT bin boundaries covering LO_HZ..HI_HZ. */
function buildBandEdges(sampleRate, binCount) {
  const nyquist = sampleRate / 2;
  const edges = new Uint16Array(BANDS + 1);
  for (let b = 0; b <= BANDS; b++) {
    const hz = LO_HZ * Math.pow(HI_HZ / LO_HZ, b / BANDS);
    edges[b] = clamp(Math.round((hz / nyquist) * binCount), 0, binCount - 1);
  }
  return edges;
}
