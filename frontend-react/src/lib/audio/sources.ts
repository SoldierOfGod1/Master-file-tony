/* sources.ts — acquiring something for the AnalyserNode to chew on.
 *
 * Each function must be called from a user gesture: browsers gate both
 * AudioContext.resume() and the capture prompts behind one. */

import type { AudioEngine } from './engine';

/**
 * Microphone. Echo cancellation and noise suppression are off — they are
 * tuned for calls and would flatten exactly the dynamics we want to see.
 */
export async function captureMicrophone(engine: AudioEngine): Promise<MediaStream> {
  await engine.ensureContext();
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
  });
  await engine.attachStream(stream, 'MIC', 'INPUT');
  return stream;
}

/**
 * Tab / system audio via getDisplayMedia.
 *
 * This is the path that makes browser speech synthesis genuinely
 * analysable: pick the tab doing the talking and tick "Share tab audio".
 * Chrome will not offer the audio checkbox unless video is also
 * requested, so video is asked for and its track dropped immediately.
 */
export async function captureSystemAudio(engine: AudioEngine): Promise<MediaStream> {
  await engine.ensureContext();
  if (!navigator.mediaDevices?.getDisplayMedia) {
    throw new Error('getDisplayMedia is not available in this browser');
  }

  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: { width: 1, height: 1, frameRate: 1 },
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
  });

  if (stream.getAudioTracks().length === 0) {
    for (const track of stream.getTracks()) track.stop();
    throw new Error('No audio track shared — re-pick the tab and tick "Share tab audio"');
  }

  for (const track of stream.getVideoTracks()) {
    track.stop();
    stream.removeTrack(track);
  }

  await engine.attachStream(stream, 'SYSTEM', 'TAB CAPTURE');
  return stream;
}
