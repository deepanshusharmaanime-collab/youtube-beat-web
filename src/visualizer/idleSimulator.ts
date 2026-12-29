import { SPECTRUM_BAR_COUNT } from '../audio/analysis';
import type { AudioFrame } from '../types';

const IDLE_BPM = 110;
const BEAT_PERIOD_SEC = 60 / IDLE_BPM;
const IDLE_AMPLITUDE = 0.55;

export interface IdleSimulatorState {
  spectrum: Float32Array;
  lastBeatIndex: number;
}

export function createIdleSimulatorState(): IdleSimulatorState {
  return {
    spectrum: new Float32Array(SPECTRUM_BAR_COUNT),
    lastBeatIndex: -1,
  };
}

function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

function pseudoNoise(index: number, time: number): number {
  const a = Math.sin(index * 12.9898 + time * 4.13);
  const b = Math.sin(index * 78.233 - time * 2.71);
  return (Math.sin((a + b) * 23.14) + 1) * 0.5;
}

export function generateIdleFrame(
  timeSec: number,
  state: IdleSimulatorState
): AudioFrame {
  const beatIndex = Math.floor(timeSec / BEAT_PERIOD_SEC);
  const beatPhase = (timeSec % BEAT_PERIOD_SEC) / BEAT_PERIOD_SEC;

  // Sharp decay pulse for bass around 110 BPM
  const kickEnv = Math.exp(-beatPhase * 5.2);
  const subSwell = 0.16 + 0.1 * Math.sin(timeSec * 0.9);
  const bass = clamp01((subSwell + kickEnv * 0.85) * IDLE_AMPLITUDE + 0.08);

  // Calmer organic motion for mid and treble
  const mid = clamp01(
    (0.32 +
      0.24 * Math.sin(timeSec * 1.45 + 0.8) +
      0.16 * Math.sin(timeSec * 2.9 + 1.4) +
      kickEnv * 0.22) *
      IDLE_AMPLITUDE +
      0.06
  );

  const treble = clamp01(
    (0.24 +
      0.22 * Math.sin(timeSec * 2.3 + 2.1) +
      0.18 * Math.cos(timeSec * 4.1 + 0.4)) *
      IDLE_AMPLITUDE +
      0.05
  );

  const energy = clamp01(bass * 0.5 + mid * 0.32 + treble * 0.18);

  let beat = false;
  let beatStrength = 0;
  if (beatIndex !== state.lastBeatIndex && beatIndex >= 0) {
    state.lastBeatIndex = beatIndex;
    beat = true;
    beatStrength = 0.46 + (beatIndex % 4 === 0 ? 0.14 : 0);
  }

  const spectrum = state.spectrum;
  for (let i = 0; i < SPECTRUM_BAR_COUNT; i += 1) {
    const pos = i / (SPECTRUM_BAR_COUNT - 1);
    const lowWeight = Math.exp(-pos * 3.8);
    const midWeight = Math.exp(-Math.pow((pos - 0.42) / 0.28, 2));
    const highWeight = Math.pow(pos, 1.35);

    const wave1 = Math.sin(pos * 10 - timeSec * 2.8) * 0.5 + 0.5;
    const wave2 = Math.cos(pos * 19 + timeSec * 1.9) * 0.5 + 0.5;
    const shimmer = pseudoNoise(i, timeSec);

    const target = clamp01(
      (lowWeight * (0.28 + kickEnv * 0.72) +
        midWeight * (0.18 + wave1 * 0.42 + wave2 * 0.24) +
        highWeight * (0.1 + shimmer * 0.34)) *
        IDLE_AMPLITUDE
    );

    spectrum[i] = spectrum[i] + (target - spectrum[i]) * 0.22;
  }

  return {
    bass,
    mid,
    treble,
    energy,
    beat,
    beatStrength,
    spectrum,
  };
}
