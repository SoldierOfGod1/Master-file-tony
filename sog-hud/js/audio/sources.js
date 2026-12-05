/* sources.js — acquiring something for the AnalyserNode to chew on.
 *
 * Each function must be called from a user gesture: browsers gate both
 * AudioContext.resume() and the capture prompts behind one. */

/**
 * Microphone. Echo cancellation and noise suppression are off — they are
 * tuned for calls and would flatten exactly the dynamics we want to see.
 */
export async function captureMicrophone(engine) {
  await engine.ensureContext();
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    },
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
export async function captureSystemAudio(engine) {
  await engine.ensureContext();
  if (!navigator.mediaDevices?.getDisplayMedia) {
    throw new Error('getDisplayMedia is not available in this browser');
  }

  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: { width: 1, height: 1, frameRate: 1 },
    audio: {
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    },
  });

  const audioTracks = stream.getAudioTracks();
  if (audioTracks.length === 0) {
    for (const t of stream.getTracks()) t.stop();
    throw new Error('No audio track shared — re-pick the tab and tick "Share tab audio"');
  }

  // Drop the video track; we only ever wanted the audio.
  for (const t of stream.getVideoTracks()) { t.stop(); stream.removeTrack(t); }

  await engine.attachStream(stream, 'SYSTEM', 'TAB CAPTURE');
  return stream;
}

/**
 * Play a local audio file through the monitored <audio> element, so it is
 * both heard and analysed. Useful for proving reactivity, and the same
 * path any server-rendered TTS clip would take.
 */
export async function playFile(engine, audioEl, file) {
  await engine.ensureContext();
  if (audioEl.src && audioEl.src.startsWith('blob:')) URL.revokeObjectURL(audioEl.src);
  audioEl.src = URL.createObjectURL(file);
  audioEl.loop = false;
  await engine.attachElement(audioEl, 'FILE');
  await audioEl.play();
  return audioEl;
}

/**
 * Play an audio URL (a TTS endpoint's response, a stream) through the
 * same monitored element.
 */
export async function playUrl(engine, audioEl, url, detail = 'TTS') {
  await engine.ensureContext();
  audioEl.src = url;
  audioEl.loop = false;
  await engine.attachElement(audioEl, detail);
  await audioEl.play();
  return audioEl;
}
