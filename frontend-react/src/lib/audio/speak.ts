/* speak.ts — the SoG voice.
 *
 * THE CONSTRAINT, stated plainly: `speechSynthesis` output cannot be
 * routed into an AnalyserNode. No browser exposes the synthesiser as a
 * MediaStream or an AudioNode; it goes straight to the output device.
 * Anything claiming to "analyse speechSynthesis" is either capturing the
 * tab's audio or making the numbers up.
 *
 * So there are two honest paths, and this takes whichever is available:
 *
 *   1. REAL — a TTS endpoint returns an audio clip, it plays through the
 *      monitored <audio> element, and the AnalyserNode sees actual
 *      samples. Tab capture also lands here for real.
 *   2. ESTIMATED — speechSynthesis speaks, and the visuals are driven by
 *      an envelope built from the utterance's real word-boundary events.
 *      Genuine timing, not spectrum. Reported as ESTIMATED so it is never
 *      mistaken for the real thing. */

import type { AudioEngine } from './engine';

const PREFERRED_VOICES = [
  'Google UK English Male',
  'Microsoft Guy Online (Natural) - English (United States)',
  'Microsoft Ryan Online (Natural) - English (United Kingdom)',
  'Daniel',
  'Alex',
] as const;

export type VoiceMode = 'idle' | 'real' | 'estimated';

/** speechSynthesis populates voices asynchronously on most browsers. */
function voicesReady(): Promise<SpeechSynthesisVoice[]> {
  const synth = window.speechSynthesis;
  if (!synth) return Promise.resolve([]);
  const have = synth.getVoices();
  if (have.length) return Promise.resolve(have);

  return new Promise((resolve) => {
    const done = () => resolve(synth.getVoices());
    synth.addEventListener('voiceschanged', done, { once: true });
    setTimeout(done, 1200);   // some builds never fire the event
  });
}

async function pickVoice(): Promise<SpeechSynthesisVoice | null> {
  const voices = await voicesReady();
  for (const name of PREFERRED_VOICES) {
    const hit = voices.find((v) => v.name === name);
    if (hit) return hit;
  }
  return voices.find((v) => /^en[-_]GB/i.test(v.lang))
      ?? voices.find((v) => /^en/i.test(v.lang))
      ?? voices[0]
      ?? null;
}

export class Voice {
  mode: VoiceMode = 'idle';
  ttsEndpoint: string | null = null;
  onstate: ((mode: VoiceMode) => void) | null = null;

  private envTimer: ReturnType<typeof setInterval> | null = null;
  private energy = 0;

  // Declared explicitly rather than as constructor parameter properties:
  // this project builds with `erasableSyntaxOnly`, which forbids them.
  private readonly engine: AudioEngine;
  private readonly audioEl: HTMLAudioElement;

  constructor(engine: AudioEngine, audioEl: HTMLAudioElement) {
    this.engine = engine;
    this.audioEl = audioEl;
  }

  configure({ ttsEndpoint = null }: { ttsEndpoint?: string | null } = {}): void {
    this.ttsEndpoint = ttsEndpoint;
  }

  get busy(): boolean {
    return this.mode !== 'idle';
  }

  /** Speak `text`. Resolves when the utterance finishes. */
  async speak(text: string): Promise<void> {
    if (!text) return;
    this.cancel();

    if (this.ttsEndpoint) {
      try {
        await this.speakReal(text);
        return;
      } catch {
        // Fall through to the estimated path rather than going silent.
      }
    }
    await this.speakEstimated(text);
  }

  /** Path 1: server-rendered audio → <audio> → AnalyserNode. Real data. */
  private async speakReal(text: string): Promise<void> {
    const base = this.ttsEndpoint as string;
    const url = `${base}${base.includes('?') ? '&' : '?'}text=${encodeURIComponent(text)}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`TTS endpoint returned ${res.status}`);

    const objectUrl = URL.createObjectURL(await res.blob());
    this.setMode('real');
    this.audioEl.src = objectUrl;
    await this.engine.attachElement(this.audioEl, 'VOICE');
    await this.audioEl.play();

    await new Promise<void>((resolve) => {
      const done = () => {
        this.audioEl.removeEventListener('ended', done);
        this.audioEl.removeEventListener('error', done);
        URL.revokeObjectURL(objectUrl);
        resolve();
      };
      this.audioEl.addEventListener('ended', done);
      this.audioEl.addEventListener('error', done);
    });
    this.setMode('idle');
  }

  /** Path 2: speechSynthesis + a word-boundary-driven envelope. */
  private async speakEstimated(text: string): Promise<void> {
    const synth = window.speechSynthesis;
    if (!synth) throw new Error('speechSynthesis unavailable');

    const utter = new SpeechSynthesisUtterance(text);
    const voice = await pickVoice();
    if (voice) utter.voice = voice;
    utter.rate = 0.94;
    utter.pitch = 0.82;
    utter.volume = 1;

    // If tab audio is already being captured the analyser sees the real
    // thing — don't paint an estimate over the top of it.
    const estimate = !this.engine.live;
    this.setMode(estimate ? 'estimated' : 'real');
    if (estimate) this.startEnvelope();

    // A word boundary is a real event with real timing: kick the envelope
    // so each word registers as its own burst.
    utter.addEventListener('boundary', () => { this.energy = 1; });
    utter.addEventListener('start', () => { this.energy = 0.8; });

    await new Promise<void>((resolve) => {
      utter.addEventListener('end', () => resolve(), { once: true });
      utter.addEventListener('error', () => resolve(), { once: true });
      synth.speak(utter);
    });

    this.stopEnvelope();
    this.setMode('idle');
  }

  /**
   * Drive engine.envelopeOverride at ~60Hz. Between word boundaries the
   * energy decays with a syllabic wobble on top, which is what speech
   * actually looks like on a level meter.
   */
  private startEnvelope(): void {
    let phase = 0;
    this.energy = 0.7;
    this.envTimer = setInterval(() => {
      phase += 0.35;
      this.energy *= 0.92;
      const syllable = 0.55 + 0.45 * Math.abs(Math.sin(phase));
      this.engine.envelopeOverride = Math.min(1, this.energy * syllable + 0.06);
    }, 16);
  }

  private stopEnvelope(): void {
    if (this.envTimer) {
      clearInterval(this.envTimer);
      this.envTimer = null;
    }
    this.engine.envelopeOverride = null;
    this.energy = 0;
  }

  cancel(): void {
    window.speechSynthesis?.cancel();
    this.stopEnvelope();
    if (!this.audioEl.paused) this.audioEl.pause();
    this.setMode('idle');
  }

  private setMode(mode: VoiceMode): void {
    if (this.mode === mode) return;
    this.mode = mode;
    this.onstate?.(mode);
  }
}
