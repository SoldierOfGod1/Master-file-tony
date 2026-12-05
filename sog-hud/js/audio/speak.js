/* speak.js — the SoG voice.
 *
 * THE CONSTRAINT, stated plainly: `speechSynthesis` output cannot be
 * routed into an AnalyserNode. No browser exposes the synthesiser as a
 * MediaStream or an AudioNode; it goes straight to the output device.
 * Anything claiming to "analyse speechSynthesis" is either capturing the
 * tab's audio or making the numbers up.
 *
 * So there are two honest paths, and this module takes whichever is
 * available:
 *
 *   1. REAL — a TTS endpoint returns an audio clip, it plays through the
 *      monitored <audio> element, and the AnalyserNode sees actual
 *      samples. Set `voice.ttsEndpoint` in data/metrics.json to enable.
 *      Tab capture (console → SYSTEM) also lands here for real.
 *
 *   2. ESTIMATED — speechSynthesis speaks, and the visuals are driven by
 *      an envelope built from the utterance's real word-boundary events.
 *      Genuine timing, not spectrum. The status strip says ESTIMATED so
 *      it is never mistaken for the real thing.
 */

const PREFERRED_VOICES = [
  'Google UK English Male',
  'Microsoft Guy Online (Natural) - English (United States)',
  'Microsoft Ryan Online (Natural) - English (United Kingdom)',
  'Daniel',
  'Alex',
];

/** speechSynthesis populates voices asynchronously on most browsers. */
function voicesReady() {
  const synth = window.speechSynthesis;
  if (!synth) return Promise.resolve([]);
  const have = synth.getVoices();
  if (have.length) return Promise.resolve(have);
  return new Promise((resolve) => {
    const done = () => resolve(synth.getVoices());
    synth.addEventListener('voiceschanged', done, { once: true });
    setTimeout(done, 1200); // some builds never fire the event
  });
}

async function pickVoice() {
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
  /**
   * @param {import('./engine.js').AudioEngine} engine
   * @param {HTMLAudioElement} audioEl
   */
  constructor(engine, audioEl) {
    this.engine = engine;
    this.audioEl = audioEl;
    this.ttsEndpoint = null;
    this.mode = 'idle';        // 'idle' | 'real' | 'estimated'
    this._utterance = null;
    this._envTimer = null;
    this._energy = 0;
    this.onstate = null;       // (mode) => void
  }

  configure({ ttsEndpoint = null } = {}) {
    this.ttsEndpoint = ttsEndpoint;
  }

  get busy() { return this.mode !== 'idle'; }

  /** Speak `text`. Resolves when the utterance finishes. */
  async speak(text) {
    if (!text) return;
    this.cancel();

    if (this.ttsEndpoint) {
      try {
        await this._speakReal(text);
        return;
      } catch (err) {
        console.warn('[voice] TTS endpoint failed, falling back to speechSynthesis:', err);
      }
    }
    await this._speakEstimated(text);
  }

  /** Path 1: server-rendered audio → <audio> → AnalyserNode. Real data. */
  async _speakReal(text) {
    const url = `${this.ttsEndpoint}${this.ttsEndpoint.includes('?') ? '&' : '?'}text=${encodeURIComponent(text)}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`TTS endpoint returned ${res.status}`);
    const blob = await res.blob();

    this._setMode('real');
    const objectUrl = URL.createObjectURL(blob);
    this.audioEl.src = objectUrl;
    await this.engine.attachElement(this.audioEl, 'VOICE');
    await this.audioEl.play();

    await new Promise((resolve) => {
      const done = () => {
        this.audioEl.removeEventListener('ended', done);
        this.audioEl.removeEventListener('error', done);
        URL.revokeObjectURL(objectUrl);
        resolve();
      };
      this.audioEl.addEventListener('ended', done);
      this.audioEl.addEventListener('error', done);
    });
    this._setMode('idle');
  }

  /** Path 2: speechSynthesis + a word-boundary-driven envelope. */
  async _speakEstimated(text) {
    const synth = window.speechSynthesis;
    if (!synth) throw new Error('speechSynthesis unavailable');

    const utter = new SpeechSynthesisUtterance(text);
    const voice = await pickVoice();
    if (voice) utter.voice = voice;
    utter.rate = 0.94;
    utter.pitch = 0.82;
    utter.volume = 1;
    this._utterance = utter;

    // If tab audio is already being captured, the analyser is seeing the
    // real thing — don't paint an estimate over the top of it.
    const estimate = !this.engine.live;
    this._setMode(estimate ? 'estimated' : 'real');

    if (estimate) this._startEnvelope();

    // A word boundary is a real event with real timing: kick the envelope
    // so each word registers as its own burst.
    utter.addEventListener('boundary', () => { this._energy = 1; });
    utter.addEventListener('start', () => { this._energy = 0.8; });

    await new Promise((resolve) => {
      const finish = () => resolve();
      utter.addEventListener('end', finish, { once: true });
      utter.addEventListener('error', finish, { once: true });
      synth.speak(utter);
    });

    this._stopEnvelope();
    this._utterance = null;
    this._setMode('idle');
  }

  /**
   * Drive engine.envelopeOverride at ~60Hz. Between word boundaries the
   * energy decays with a small syllabic wobble on top, which is what
   * speech actually looks like on a level meter.
   */
  _startEnvelope() {
    let phase = 0;
    this._energy = 0.7;
    this._envTimer = setInterval(() => {
      phase += 0.35;
      this._energy *= 0.92;
      const syllable = 0.55 + 0.45 * Math.abs(Math.sin(phase));
      this.engine.envelopeOverride = Math.min(1, this._energy * syllable + 0.06);
    }, 16);
  }

  _stopEnvelope() {
    if (this._envTimer) { clearInterval(this._envTimer); this._envTimer = null; }
    this.engine.envelopeOverride = null;
    this._energy = 0;
  }

  cancel() {
    window.speechSynthesis?.cancel();
    this._stopEnvelope();
    if (!this.audioEl.paused) { this.audioEl.pause(); }
    this._utterance = null;
    this._setMode('idle');
  }

  _setMode(mode) {
    if (this.mode === mode) return;
    this.mode = mode;
    this.onstate?.(mode);
  }
}
