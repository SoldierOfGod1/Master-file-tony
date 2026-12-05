/* useAudioEngine — one AudioEngine + Voice for the lifetime of a page.
 *
 * The engine is imperative and frame-driven by design; React only owns
 * its lifecycle and a small slice of state for the status strip. Audio
 * levels are deliberately NOT React state — re-rendering at 60fps to move
 * a waveform would be the single most expensive thing on the page. The
 * canvas renderers read the engine directly. */

import { useCallback, useEffect, useRef, useState } from 'react';
import { AudioEngine } from '../lib/audio/engine';
import { Voice, type VoiceMode } from '../lib/audio/speak';
import { captureMicrophone, captureSystemAudio } from '../lib/audio/sources';

export type AudioSourceKind = 'idle' | 'mic' | 'system';

export interface AudioEngineApi {
  /** Stable across renders; safe to pass to canvas renderers. */
  readonly engine: AudioEngine;
  readonly voice: Voice;
  /** Attach to a hidden <audio> element so TTS clips can be analysed. */
  readonly audioRef: React.RefObject<HTMLAudioElement | null>;
  readonly status: string;
  readonly source: AudioSourceKind;
  readonly voiceMode: VoiceMode;
  readonly useMicrophone: () => Promise<void>;
  readonly useSystemAudio: () => Promise<void>;
  readonly useIdle: () => void;
  readonly speak: (text: string) => Promise<void>;
}

export function useAudioEngine(ttsEndpoint: string | null = null): AudioEngineApi {
  const engineRef = useRef<AudioEngine | null>(null);
  engineRef.current ??= new AudioEngine();
  const engine = engineRef.current;

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const voiceRef = useRef<Voice | null>(null);

  const [status, setStatus] = useState(() => engine.status);
  const [source, setSource] = useState<AudioSourceKind>('idle');
  const [voiceMode, setVoiceMode] = useState<VoiceMode>('idle');

  // Voice needs the <audio> element, which only exists after the first
  // paint, so it is created lazily rather than alongside the engine.
  const getVoice = useCallback((): Voice => {
    if (!voiceRef.current) {
      const el = audioRef.current;
      if (!el) throw new Error('audio element not mounted yet');
      const voice = new Voice(engine, el);
      voice.onstate = setVoiceMode;
      voiceRef.current = voice;
    }
    return voiceRef.current;
  }, [engine]);

  useEffect(() => {
    engine.onchange = () => setStatus(engine.status);
    setStatus(engine.status);
    return () => {
      engine.onchange = null;
      voiceRef.current?.cancel();
      engine.dispose();
    };
  }, [engine]);

  useEffect(() => {
    if (voiceRef.current) voiceRef.current.configure({ ttsEndpoint });
  }, [ttsEndpoint]);

  const useMicrophone = useCallback(async () => {
    try {
      await captureMicrophone(engine);
      setSource('mic');
    } catch {
      setStatus('MIC · DENIED');
    }
  }, [engine]);

  const useSystemAudio = useCallback(async () => {
    try {
      await captureSystemAudio(engine);
      setSource('system');
    } catch {
      setStatus('SYSTEM · NO AUDIO TRACK');
    }
  }, [engine]);

  const useIdle = useCallback(() => {
    voiceRef.current?.cancel();
    engine.disconnect();
    setSource('idle');
  }, [engine]);

  const speak = useCallback(async (text: string) => {
    const voice = getVoice();
    voice.configure({ ttsEndpoint });
    try {
      await engine.ensureContext();
    } catch {
      // The estimated path still works without a context.
    }
    await voice.speak(text);
  }, [engine, getVoice, ttsEndpoint]);

  return {
    engine,
    get voice() { return getVoice(); },
    audioRef,
    status,
    source,
    voiceMode,
    useMicrophone,
    useSystemAudio,
    useIdle,
    speak,
  };
}
