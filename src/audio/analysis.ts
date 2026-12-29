import type { AudioFrame } from '../types';

export const SPECTRUM_BAR_COUNT = 64;
const ROLLING_WINDOW_SIZE = 30;
const BEAT_COOLDOWN_MS = 180;
const ATTACK_FACTOR = 0.6;
const RELEASE_FACTOR = 0.12;
const BAR_ATTACK_FACTOR = 0.62;
const BAR_RELEASE_FACTOR = 0.16;

export interface AudioAnalyzerState {
  bass: number;
  mid: number;
  treble: number;
  energy: number;
  bassHistory: Float32Array;
  historyIndex: number;
  historyFilled: boolean;
  lastBeatTimeMs: number;
  spectrum: Float32Array;
}

export function createAnalyzerState(): AudioAnalyzerState {
  return {
    bass: 0,
    mid: 0,
    treble: 0,
    energy: 0,
    bassHistory: new Float32Array(ROLLING_WINDOW_SIZE),
    historyIndex: 0,
    historyFilled: false,
    lastBeatTimeMs: -BEAT_COOLDOWN_MS,
    spectrum: new Float32Array(SPECTRUM_BAR_COUNT),
  };
}

export function resetAnalyzerState(state: AudioAnalyzerState): void {
  state.bass = 0;
  state.mid = 0;
  state.treble = 0;
  state.energy = 0;
  state.bassHistory.fill(0);
  state.historyIndex = 0;
  state.historyFilled = false;
  state.lastBeatTimeMs = -BEAT_COOLDOWN_MS;
  state.spectrum.fill(0);
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

function smoothAttackRelease(
  previous: number,
  target: number,
  attack: number,
  release: number
): number {
  const factor = target > previous ? attack : release;
  return previous + (target - previous) * factor;
}

function averageBandEnergy(
  frequencyData: Uint8Array,
  minHz: number,
  maxHz: number,
  binHz: number
): number {
  const maxIndex = frequencyData.length - 1;
  if (maxIndex <= 0 || binHz <= 0) {
    return 0;
  }
  const start = Math.max(0, Math.floor(minHz / binHz));
  const end = Math.min(maxIndex, Math.ceil(maxHz / binHz));
  if (end < start) {
    return 0;
  }

  let sum = 0;
  let count = 0;
  for (let i = start; i <= end; i += 1) {
    sum += frequencyData[i] / 255;
    count += 1;
  }
  if (count === 0) {
    return 0;
  }
  return clamp01(sum / count);
}

function downsampleLogSpectrum(
  frequencyData: Uint8Array,
  target: Float32Array,
  sampleRate: number,
  fftSize: number
): void {
  const binHz = sampleRate / fftSize;
  const maxFreq = Math.min(14000, sampleRate * 0.45);
  const minFreq = 28;
  const maxIndex = frequencyData.length - 1;
  const logRatio = Math.log(maxFreq / minFreq);
  const barCount = target.length;

  for (let i = 0; i < barCount; i += 1) {
    const f0 = minFreq * Math.exp((i / barCount) * logRatio);
    const f1 = minFreq * Math.exp(((i + 1) / barCount) * logRatio);
    const start = Math.max(0, Math.min(maxIndex, Math.floor(f0 / binHz)));
    const end = Math.max(start, Math.min(maxIndex, Math.ceil(f1 / binHz)));

    let peak = 0;
    let sum = 0;
    let count = 0;
    for (let b = start; b <= end; b += 1) {
      const normalized = frequencyData[b] / 255;
      if (normalized > peak) {
        peak = normalized;
      }
      sum += normalized;
      count += 1;
    }

    const avg = count > 0 ? sum / count : 0;
    // Slight blend of peak and average keeps narrow synth harmonics snappy
    const raw = avg * 0.6 + peak * 0.4;
    // Mild upper-frequency tilt compensation so treble bars look balanced
    const tilt = 0.88 + (i / barCount) * 0.42;
    const boosted = clamp01(raw * tilt);

    target[i] = smoothAttackRelease(
      target[i],
      boosted,
      BAR_ATTACK_FACTOR,
      BAR_RELEASE_FACTOR
    );
  }
}

export function analyzeFrequencyData(
  frequencyData: Uint8Array,
  sampleRate: number,
  fftSize: number,
  nowMs: number,
  state: AudioAnalyzerState
): AudioFrame {
  const binHz = sampleRate / fftSize;

  const rawBass = averageBandEnergy(frequencyData, 20, 150, binHz);
  const rawMid = averageBandEnergy(frequencyData, 150, 2000, binHz);
  const rawTreble = averageBandEnergy(frequencyData, 2000, 10000, binHz);

  // Subtle perceptual curve to emphasize punch on musical transients
  const shapedBass = clamp01(Math.pow(rawBass, 0.92) * 1.12);
  const shapedMid = clamp01(Math.pow(rawMid, 0.95) * 1.18);
  const shapedTreble = clamp01(Math.pow(rawTreble, 0.95) * 1.45);

  state.bass = smoothAttackRelease(state.bass, shapedBass, ATTACK_FACTOR, RELEASE_FACTOR);
  state.mid = smoothAttackRelease(state.mid, shapedMid, ATTACK_FACTOR, RELEASE_FACTOR);
  state.treble = smoothAttackRelease(state.treble, shapedTreble, ATTACK_FACTOR, RELEASE_FACTOR);

  const rawEnergy = clamp01(state.bass * 0.5 + state.mid * 0.32 + state.treble * 0.18);
  state.energy = smoothAttackRelease(state.energy, rawEnergy, ATTACK_FACTOR, RELEASE_FACTOR);

  downsampleLogSpectrum(frequencyData, state.spectrum, sampleRate, fftSize);

  // Rolling average beat detection
  const sampleCount = state.historyFilled ? ROLLING_WINDOW_SIZE : state.historyIndex;
  let historySum = 0;
  for (let i = 0; i < sampleCount; i += 1) {
    historySum += state.bassHistory[i];
  }
  const avgBass = sampleCount > 0 ? historySum / sampleCount : state.bass;

  state.bassHistory[state.historyIndex] = shapedBass;
  state.historyIndex = (state.historyIndex + 1) % ROLLING_WINDOW_SIZE;
  if (state.historyIndex === 0) {
    state.historyFilled = true;
  }

  let beat = false;
  let beatStrength = 0;
  const threshold = Math.max(0.5, avgBass * 1.3);
  const cooldownElapsed = nowMs - state.lastBeatTimeMs >= BEAT_COOLDOWN_MS;

  if (sampleCount >= 6 && shapedBass > threshold && cooldownElapsed) {
    beat = true;
    state.lastBeatTimeMs = nowMs;
    const ratio = avgBass > 0.05 ? shapedBass / avgBass : 1.5;
    beatStrength = clamp01((ratio - 1.0) * 1.1 + shapedBass * 0.35);
  }

  return {
    bass: state.bass,
    mid: state.mid,
    treble: state.treble,
    energy: state.energy,
    beat,
    beatStrength,
    spectrum: state.spectrum,
  };
}
