/* useHudCanvas — mounts the arc-reactor and spectrum renderers.
 *
 * Draw order per frame is fixed and matters: sample the analyser once,
 * then let both canvases read that one sample. Everything runs on the
 * shared rAF loop rather than three competing ones. */

import { useEffect, type RefObject } from 'react';
import { loop } from '../lib/hud/loop';
import { createOrb } from '../lib/hud/orb';
import { createWave } from '../lib/hud/wave';
import { watchFit } from '../lib/hud/fit';
import type { AudioEngine } from '../lib/audio/engine';

export function useHudCanvas(
  stageRef: RefObject<HTMLDivElement | null>,
  orbRef: RefObject<HTMLCanvasElement | null>,
  waveRef: RefObject<HTMLCanvasElement | null>,
  engine: AudioEngine,
): void {
  useEffect(() => {
    const stage = stageRef.current;
    const orbCanvas = orbRef.current;
    const waveCanvas = waveRef.current;
    if (!stage || !orbCanvas || !waveCanvas) return;

    const unfit = watchFit(stage);
    const orb = createOrb(orbCanvas);
    const wave = createWave(waveCanvas, engine);

    const engineTask = loop.add('arccore:engine', (dt) => engine.frame(dt));
    const drawTask = loop.add('arccore:draw', (dt) => {
      orb.render(dt);
      wave.render(dt);
    });

    return () => {
      drawTask.remove();
      engineTask.remove();
      orb.destroy();
      wave.destroy();
      unfit();
    };
  }, [stageRef, orbRef, waveRef, engine]);
}
