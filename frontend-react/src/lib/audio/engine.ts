/* engine.ts — the AnalyserNode pipeline the HUD waveform reads from.
 *
 * Graph:
 *
 *     <audio> ─┐
 *     mic ─────┼─→ [gain] ─→ [AnalyserNode] ─→ (destination, element only)
 *     tab ─────┘
 *
 * Only the <audio> element is connected through to `destination`; mic and
 * tab capture are analysed but never played back, or you get a feedback
 * loop / doubled audio.
 *
 * Renderers never touch the analyser. They call `amplitude(i, count)` and
 * `waveSample()`, and the engine decides whether that comes from live
 * audio or the procedural idle pattern. That is what lets one renderer
 * serve both states without branching, and why the HUD never looks dead. */

import { clamp } from '../hud/format';

const FFT_SIZE = 2048;
const BANDS = 96;
const LO_HZ = 55;
const HI_HZ = 9000;
const SILENCE = 0.006;

export type SourceName = 'IDLE' | 'MIC' | 'SYSTEM' | 'STREAM' | 'VOICE';

interface AttachMeta {
  name: SourceName;
  detail: string;
  monitor?: boolean;
}

export class AudioEngine {
  ctx: AudioContext | null = null;
  analyser: AnalyserNode | null = null;

  sourceName: SourceName = 'IDLE';
  sourceDetail = 'SYNTHETIC';
  live = false;
  speaking = false;
  level = 0;

  /** External envelope override (speech estimation), 0..1, or null. */
  envelopeOverride: number | null = null;

  /** Fired whenever the connected source changes. */
  onchange: (() => void) | null = null;

  private gain: GainNode | null = null;
  // Explicitly backed by ArrayBuffer, not ArrayBufferLike: the analyser's
  // read methods reject a possibly-shared buffer.
  private freq: Uint8Array<ArrayBuffer> = new Uint8Array(0);
  private time: Uint8Array<ArrayBuffer> = new Uint8Array(0);
  private readonly bands = new Float32Array(BANDS);
  private bandEdges: Uint16Array = new Uint16Array(0);
  private t = 0;

  private current: AudioNode | null = null;
  private stream: MediaStream | null = null;
  private elementNode: MediaElementAudioSourceNode | null = null;
  private armed = false;

  // ── Context ───────────────────────────────────────────────

  /** Create/resume the AudioContext. Call from a user gesture where possible. */
  async ensureContext(): Promise<AudioContext> {
    if (!this.ctx) {
      const Ctor: typeof AudioContext | undefined =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) throw new Error('Web Audio API unavailable in this browser');

      const ctx = new Ctor();
      this.ctx = ctx;

      const analyser = ctx.createAnalyser();
      analyser.fftSize = FFT_SIZE;
      analyser.smoothingTimeConstant = 0.72;
      analyser.minDecibels = -88;
      analyser.maxDecibels = -12;
      this.analyser = analyser;

      const gain = ctx.createGain();
      gain.gain.value = 1;
      gain.connect(analyser);
      this.gain = gain;

      this.freq = new Uint8Array(analyser.frequencyBinCount);
      this.time = new Uint8Array(analyser.fftSize);
      this.bandEdges = buildBandEdges(ctx.sampleRate, analyser.frequencyBinCount);
    }
    await this.resume();
    return this.ctx;
  }

  /**
   * Resume without ever blocking the caller.
   *
   * Under the autoplay policy, `resume()` on a context created outside a
   * user gesture returns a promise that may never settle. Awaiting it
   * unconditionally deadlocks every caller, source attach included — so
   * it is raced against a short timeout. If still suspended, the engine
   * says so and arms a one-shot listener, and the operator's next click
   * anywhere brings audio up.
   */
  private async resume(): Promise<void> {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'suspended') return;

    await Promise.race([
      ctx.resume().catch(() => undefined),
      new Promise<void>((r) => setTimeout(r, 800)),
    ]);

    if (ctx.state !== 'suspended' || this.armed) return;

    this.sourceDetail = 'BLOCKED — CLICK TO ENABLE';
    this.onchange?.();
    this.armed = true;

    const wake = async () => {
      await ctx.resume().catch(() => undefined);
      this.armed = false;
      if (ctx.state === 'running' && this.sourceDetail.startsWith('BLOCKED')) {
        this.sourceDetail = this.live ? 'RESUMED' : 'SYNTHETIC';
        this.onchange?.();
      }
    };
    document.addEventListener('pointerdown', wake, { once: true });
    document.addEventListener('keydown', wake, { once: true });
  }

  // ── Source management ─────────────────────────────────────

  disconnect({ silent = false }: { silent?: boolean } = {}): void {
    if (this.current) {
      try { this.current.disconnect(); } catch { /* already detached */ }
      this.current = null;
    }
    if (this.stream) {
      for (const track of this.stream.getTracks()) track.stop();
      this.stream = null;
    }
    this.live = false;
    this.speaking = false;
    this.sourceName = 'IDLE';
    this.sourceDetail = 'SYNTHETIC';
    if (!silent) this.onchange?.();
  }

  private attach(node: AudioNode, { name, detail, monitor = false }: AttachMeta): void {
    const ctx = this.ctx;
    const gain = this.gain;
    if (!ctx || !gain) throw new Error('audio context not initialised');

    this.disconnect({ silent: true });
    node.connect(gain);
    if (monitor) gain.connect(ctx.destination);
    else { try { gain.disconnect(ctx.destination); } catch { /* not connected */ } }

    this.current = node;
    this.live = true;
    this.sourceName = name;
    this.sourceDetail = detail;
    this.onchange?.();
  }

  /**
   * Route an <audio>/<video> element in. A MediaElementSource can only be
   * created once per element, so the node is cached and reused.
   */
  async attachElement(el: HTMLMediaElement, detail = 'ELEMENT'): Promise<void> {
    const ctx = await this.ensureContext();
    this.elementNode ??= ctx.createMediaElementSource(el);
    this.attach(this.elementNode, { name: 'STREAM', detail, monitor: true });
  }

  /** Route a MediaStream (mic or tab capture) in. Analysed, not played. */
  async attachStream(stream: MediaStream, name: SourceName, detail: string): Promise<void> {
    const ctx = await this.ensureContext();
    this.attach(ctx.createMediaStreamSource(stream), { name, detail, monitor: false });
    this.stream = stream;
    // If the share is revoked from the browser's own UI, fall back cleanly
    // instead of freezing on the last frame of data.
    for (const track of stream.getTracks()) {
      track.addEventListener('ended', () => {
        if (this.stream === stream) this.disconnect();
      });
    }
  }

  // ── Per-frame sampling ────────────────────────────────────

  /** Called once per animation frame, before any renderer draws. */
  frame(dt: number): void {
    this.t += dt;

    const analyser = this.analyser;
    if (!this.live || !analyser) {
      const target = this.envelopeOverride ?? 0;
      this.level += (target - this.level) * Math.min(1, dt * 9);
      this.speaking = this.level > 0.02 && this.envelopeOverride !== null;
      return;
    }

    analyser.getByteFrequencyData(this.freq);
    analyser.getByteTimeDomainData(this.time);

    // RMS from the time domain — a real loudness measure, unlike summing
    // the already log-scaled, already smoothed frequency bytes.
    let sum = 0;
    for (let i = 0; i < this.time.length; i++) {
      const v = (this.time[i] - 128) / 128;
      sum += v * v;
    }
    const rms = Math.sqrt(sum / this.time.length);
    this.level += (clamp(rms * 3.2, 0, 1) - this.level) * Math.min(1, dt * 14);
    this.speaking = rms > SILENCE;

    // Log-spaced bands: linear bins give a squashed right-hand side where
    // nothing visible happens for voice.
    for (let b = 0; b < BANDS; b++) {
      const from = this.bandEdges[b];
      const to = Math.max(this.bandEdges[b + 1], from + 1);
      let max = 0;
      for (let i = from; i < to; i++) if (this.freq[i] > max) max = this.freq[i];

      const target = max / 255;
      const prev = this.bands[b];
      // Fast attack, slow release — reads as voice, not as a strobe.
      this.bands[b] = target > prev
        ? prev + (target - prev) * Math.min(1, dt * 28)
        : prev + (target - prev) * Math.min(1, dt * 7);
    }
  }

  // ── Renderer-facing sampling ──────────────────────────────

  /** Spectrum amplitude for bar `i` of `count`, 0..1. */
  amplitude(i: number, count: number): number {
    if (!this.live) return this.idleBar(i);

    const u = count > 1 ? i / (count - 1) : 0;
    const pos = u * (BANDS - 1);
    const lo = Math.floor(pos);
    const hi = Math.min(BANDS - 1, lo + 1);
    const f = pos - lo;
    const v = this.bands[lo] * (1 - f) + this.bands[hi] * f;

    // A small floor keeps the bar row legible between syllables.
    return clamp(v * 1.15 + 0.02, 0, 1);
  }

  /** Signed instantaneous sample, -1..1. */
  waveSample(): number {
    if (!this.live) return this.idleTrace();
    const mid = this.time.length >> 1;
    // Average a short window: a single sample is aliasing noise at 60fps.
    let sum = 0;
    for (let i = mid - 24; i < mid + 24; i++) sum += (this.time[i] - 128) / 128;
    return clamp((sum / 48) * 4.5, -1, 1);
  }

  private idleBar(i: number): number {
    const t = this.t * 3;   // matches the source design's t += 0.05 @60fps
    const a = Math.abs(Math.sin(i * 0.5 + t) * 0.5 + Math.sin(i * 0.13 - t * 1.7) * 0.5);
    // Idle is the source design's own waveform at its own amplitude —
    // damping it would make the default state quieter than the design it
    // copies. A speech estimate ducks and drives it instead.
    const speech = this.envelopeOverride;
    return clamp(speech === null ? a : a * (0.25 + speech * 0.75), 0, 1);
  }

  private idleTrace(): number {
    const t = this.t * 5.4;
    const base =
      (Math.sin(t) * 0.4 + Math.sin(t * 2.7) * 0.3 + Math.sin(t * 6.1) * 0.18) *
      (0.4 + Math.abs(Math.sin(t * 0.17)) * 0.6);
    const speech = this.envelopeOverride ?? 0;
    return clamp(base * (0.5 + speech * 1.4), -1, 1);
  }

  /** Human-readable state for the status strip. */
  get status(): string {
    return `${this.sourceName} · ${this.sourceDetail}`;
  }

  /** Release everything. Safe to call more than once. */
  dispose(): void {
    this.disconnect({ silent: true });
    void this.ctx?.close().catch(() => undefined);
    this.ctx = null;
    this.analyser = null;
    this.gain = null;
    this.elementNode = null;
  }
}

/** Log-spaced FFT bin boundaries covering LO_HZ..HI_HZ. */
function buildBandEdges(sampleRate: number, binCount: number): Uint16Array {
  const nyquist = sampleRate / 2;
  const edges = new Uint16Array(BANDS + 1);
  for (let b = 0; b <= BANDS; b++) {
    const hz = LO_HZ * Math.pow(HI_HZ / LO_HZ, b / BANDS);
    edges[b] = clamp(Math.round((hz / nyquist) * binCount), 0, binCount - 1);
  }
  return edges;
}
