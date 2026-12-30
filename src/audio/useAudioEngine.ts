import { useCallback, useEffect, useRef, useState } from 'react';
import {
  analyzeFrequencyData,
  createAnalyzerState,
  resetAnalyzerState,
} from './analysis';
import type { AudioEngineState, AudioFrame, AudioSourceMode } from '../types';

const FFT_SIZE = 2048;
const DEMO_BPM = 128;
const DEMO_STEP_DURATION = 60 / DEMO_BPM / 4; // 16th note
const DEMO_STEPS_PER_LOOP = 64; // 4 bars
const DEMO_LOOP_DURATION = DEMO_STEP_DURATION * DEMO_STEPS_PER_LOOP;

// Dark Phonk / Synthwave bassline frequencies (Hz) across 64 steps
const DEMO_BASS_PATTERN: readonly (number | null)[] = [
  55.0, null, null, 55.0, null, null, 65.41, null, 55.0, null, 55.0, null, 73.42, null, 65.41, null,
  49.0, null, null, 49.0, null, null, 58.27, null, 49.0, null, 49.0, null, 65.41, null, 58.27, null,
  43.65, null, null, 43.65, null, null, 55.0, null, 43.65, null, 43.65, null, 65.41, null, 55.0, null,
  49.0, null, null, 49.0, null, null, 65.41, null, 73.42, null, 65.41, null, 58.27, null, 55.0, null,
];

const DEMO_ARP_PATTERN: readonly (number | null)[] = [
  440.0, null, 523.25, null, 659.25, null, 523.25, null, 440.0, null, 587.33, null, 659.25, null, 783.99, null,
  392.0, null, 466.16, null, 587.33, null, 466.16, null, 392.0, null, 523.25, null, 587.33, null, 698.46, null,
  349.23, null, 440.0, null, 523.25, null, 440.0, null, 349.23, null, 523.25, null, 659.25, null, 523.25, null,
  392.0, null, 493.88, null, 587.33, null, 659.25, null, 587.33, null, 493.88, null, 440.0, null, 392.0, null,
];

export interface AudioEngineControls {
  state: AudioEngineState;
  loadFile: (file: File) => void;
  togglePlayPause: () => void;
  toggleDemoBeat: () => void;
  seek: (seconds: number) => void;
  setVolume: (volume: number) => void;
  toggleMute: () => void;
  clearFile: () => void;
  getAudioFrame: (nowMs: number) => AudioFrame | null;
}

interface UseAudioEngineOptions {
  onError?: (message: string) => void;
  onInfo?: (message: string) => void;
  bassBoost?: boolean;
  bassGainDb?: number;
}

function createNoiseBuffer(ctx: AudioContext): AudioBuffer {
  const length = ctx.sampleRate;
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i += 1) {
    data[i] = Math.random() * 2 - 1;
  }
  return buffer;
}

export function useAudioEngine(options: UseAudioEngineOptions = {}): AudioEngineControls {
  const onErrorRef = useRef(options.onError);
  const onInfoRef = useRef(options.onInfo);
  onErrorRef.current = options.onError;
  onInfoRef.current = options.onInfo;

  const [mode, setMode] = useState<AudioSourceMode>('idle');
  const [fileName, setFileName] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolumeState] = useState(0.8);
  const [isMuted, setIsMuted] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const sourceNodeRef = useRef<MediaElementAudioSourceNode | null>(null);
  const bassFilterRef = useRef<BiquadFilterNode | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const gainNodeRef = useRef<GainNode | null>(null);
  const freqBufferRef = useRef<Uint8Array<ArrayBuffer> | null>(null);
  const analyzerStateRef = useRef(createAnalyzerState());
  const noiseBufferRef = useRef<AudioBuffer | null>(null);
  const bassBoostRef = useRef<boolean>(options.bassBoost ?? true);
  const bassGainDbRef = useRef<number>(options.bassGainDb ?? 7);

  bassBoostRef.current = options.bassBoost ?? true;
  bassGainDbRef.current = options.bassGainDb ?? 7;

  // Demo beat scheduler refs
  const demoTimerRef = useRef<number | null>(null);
  const demoNextNoteTimeRef = useRef<number>(0);
  const demoStepRef = useRef<number>(0);
  const demoActiveRef = useRef<boolean>(false);
  const demoClockTimerRef = useRef<number | null>(null);

  const modeRef = useRef<AudioSourceMode>('idle');
  const isPlayingRef = useRef(false);
  const volumeRef = useRef(0.8);
  const isMutedRef = useRef(false);

  modeRef.current = mode;
  isPlayingRef.current = isPlaying;
  volumeRef.current = volume;
  isMutedRef.current = isMuted;

  const stopDemoScheduler = useCallback(() => {
    demoActiveRef.current = false;
    if (demoTimerRef.current !== null) {
      window.clearInterval(demoTimerRef.current);
      demoTimerRef.current = null;
    }
    if (demoClockTimerRef.current !== null) {
      window.clearInterval(demoClockTimerRef.current);
      demoClockTimerRef.current = null;
    }
  }, []);

  const ensureAudioGraph = useCallback((): {
    ctx: AudioContext;
    input: AudioNode;
    analyser: AnalyserNode;
    gain: GainNode;
  } => {
    if (!audioCtxRef.current) {
      const AudioCtxCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtxCtor();
      const bassFilter = ctx.createBiquadFilter();
      bassFilter.type = 'lowshelf';
      bassFilter.frequency.value = 110;
      bassFilter.gain.value = bassBoostRef.current ? bassGainDbRef.current : 0;

      const analyser = ctx.createAnalyser();
      analyser.fftSize = FFT_SIZE;
      analyser.smoothingTimeConstant = 0.8;

      const gain = ctx.createGain();
      gain.gain.value = isMutedRef.current ? 0 : volumeRef.current;

      bassFilter.connect(analyser);
      analyser.connect(gain);
      gain.connect(ctx.destination);

      audioCtxRef.current = ctx;
      bassFilterRef.current = bassFilter;
      analyserRef.current = analyser;
      gainNodeRef.current = gain;
      freqBufferRef.current = new Uint8Array(
        new ArrayBuffer(analyser.frequencyBinCount)
      );
      noiseBufferRef.current = createNoiseBuffer(ctx);
    }

    const ctx = audioCtxRef.current;
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }

    return {
      ctx,
      input: bassFilterRef.current!,
      analyser: analyserRef.current!,
      gain: gainNodeRef.current!,
    };
  }, []);

  const attachAudioElement = useCallback((): HTMLAudioElement => {
    if (!audioElRef.current) {
      const el = new Audio();
      el.preload = 'metadata';
      el.crossOrigin = 'anonymous';

      el.addEventListener('loadedmetadata', () => {
        if (Number.isFinite(el.duration)) {
          setDuration(el.duration);
        }
      });

      el.addEventListener('timeupdate', () => {
        setCurrentTime(el.currentTime);
      });

      el.addEventListener('ended', () => {
        setIsPlaying(false);
        setCurrentTime(0);
        el.currentTime = 0;
        resetAnalyzerState(analyzerStateRef.current);
      });

      el.addEventListener('error', () => {
        const msg = 'Unable to decode this audio file. Try an MP3 or WAV track.';
        setError(msg);
        setIsPlaying(false);
        onErrorRef.current?.(msg);
      });

      audioElRef.current = el;
    }
    return audioElRef.current;
  }, []);

  const connectElementSource = useCallback(() => {
    const el = attachAudioElement();
    const { ctx, input } = ensureAudioGraph();
    if (!sourceNodeRef.current) {
      sourceNodeRef.current = ctx.createMediaElementSource(el);
      sourceNodeRef.current.connect(input);
    }
  }, [attachAudioElement, ensureAudioGraph]);

  const scheduleDemoStep = useCallback(
    (step: number, time: number) => {
      const ctx = audioCtxRef.current;
      const inputNode = bassFilterRef.current ?? analyserRef.current;
      const noiseBuffer = noiseBufferRef.current;
      if (!ctx || !inputNode || !noiseBuffer) {
        return;
      }
      const analyser = inputNode;

      const stepInBar = step % 16;

      // Kick drum (4-on-the-floor + syncopated phonk hit)
      if (stepInBar === 0 || stepInBar === 4 || stepInBar === 8 || stepInBar === 12 || stepInBar === 14) {
        const osc = ctx.createOscillator();
        const env = ctx.createGain();
        osc.type = 'sine';
        const punch = stepInBar === 14 ? 0.65 : 1.0;
        osc.frequency.setValueAtTime(160, time);
        osc.frequency.exponentialRampToValueAtTime(42, time + 0.11);
        env.gain.setValueAtTime(0.001, time);
        env.gain.linearRampToValueAtTime(0.85 * punch, time + 0.008);
        env.gain.exponentialRampToValueAtTime(0.001, time + 0.24);
        osc.connect(env);
        env.connect(analyser);
        osc.start(time);
        osc.stop(time + 0.26);
      }

      // Snare / Clap on beats 2 & 4
      if (stepInBar === 4 || stepInBar === 12) {
        const noise = ctx.createBufferSource();
        noise.buffer = noiseBuffer;
        const filter = ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.setValueAtTime(1600, time);
        filter.Q.value = 0.85;
        const env = ctx.createGain();
        env.gain.setValueAtTime(0.001, time);
        env.gain.linearRampToValueAtTime(0.42, time + 0.006);
        env.gain.exponentialRampToValueAtTime(0.001, time + 0.16);
        noise.connect(filter);
        filter.connect(env);
        env.connect(analyser);
        noise.start(time);
        noise.stop(time + 0.18);
      }

      // Hi-hat groove
      if (step % 2 === 0 || stepInBar === 11 || stepInBar === 15) {
        const hat = ctx.createBufferSource();
        hat.buffer = noiseBuffer;
        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.setValueAtTime(6800, time);
        const env = ctx.createGain();
        const peak = step % 4 === 2 ? 0.18 : 0.09;
        env.gain.setValueAtTime(0.001, time);
        env.gain.linearRampToValueAtTime(peak, time + 0.003);
        env.gain.exponentialRampToValueAtTime(0.001, time + 0.055);
        hat.connect(hp);
        hp.connect(env);
        env.connect(analyser);
        hat.start(time);
        hat.stop(time + 0.07);
      }

      // Synth bassline
      const bassFreq = DEMO_BASS_PATTERN[step % DEMO_BASS_PATTERN.length];
      if (bassFreq !== null) {
        const osc = ctx.createOscillator();
        const lp = ctx.createBiquadFilter();
        const env = ctx.createGain();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(bassFreq, time);
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(680, time);
        lp.frequency.exponentialRampToValueAtTime(160, time + 0.22);
        lp.Q.value = 3.2;
        env.gain.setValueAtTime(0.001, time);
        env.gain.linearRampToValueAtTime(0.32, time + 0.01);
        env.gain.exponentialRampToValueAtTime(0.001, time + 0.24);
        osc.connect(lp);
        lp.connect(env);
        env.connect(analyser);
        osc.start(time);
        osc.stop(time + 0.26);
      }

      // Lead/arp synth shimmer
      const arpFreq = DEMO_ARP_PATTERN[step % DEMO_ARP_PATTERN.length];
      if (arpFreq !== null) {
        const osc = ctx.createOscillator();
        const bp = ctx.createBiquadFilter();
        const env = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(arpFreq, time);
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(arpFreq * 1.5, time);
        bp.Q.value = 1.6;
        env.gain.setValueAtTime(0.001, time);
        env.gain.linearRampToValueAtTime(0.16, time + 0.012);
        env.gain.exponentialRampToValueAtTime(0.001, time + 0.21);
        osc.connect(bp);
        bp.connect(env);
        env.connect(analyser);
        osc.start(time);
        osc.stop(time + 0.22);
      }
    },
    []
  );

  const startDemoPlayback = useCallback(() => {
    stopDemoScheduler();
    if (audioElRef.current) {
      audioElRef.current.pause();
    }

    const { ctx } = ensureAudioGraph();
    resetAnalyzerState(analyzerStateRef.current);

    demoActiveRef.current = true;
    demoNextNoteTimeRef.current = ctx.currentTime + 0.03;

    demoTimerRef.current = window.setInterval(() => {
      if (!demoActiveRef.current || !audioCtxRef.current) {
        return;
      }
      const scheduleAhead = 0.12;
      while (demoNextNoteTimeRef.current < audioCtxRef.current.currentTime + scheduleAhead) {
        scheduleDemoStep(demoStepRef.current, demoNextNoteTimeRef.current);
        demoNextNoteTimeRef.current += DEMO_STEP_DURATION;
        demoStepRef.current = (demoStepRef.current + 1) % DEMO_STEPS_PER_LOOP;
      }
    }, 30);

    demoClockTimerRef.current = window.setInterval(() => {
      if (!demoActiveRef.current) {
        return;
      }
      const pos = demoStepRef.current * DEMO_STEP_DURATION;
      setCurrentTime(pos);
    }, 100);

    setMode('demo');
    setError(null);
    setDuration(DEMO_LOOP_DURATION);
    setIsPlaying(true);
  }, [ensureAudioGraph, scheduleDemoStep, stopDemoScheduler]);

  const toggleDemoBeat = useCallback(() => {
    if (modeRef.current === 'demo' && isPlayingRef.current) {
      stopDemoScheduler();
      setIsPlaying(false);
      setMode('idle');
      setCurrentTime(0);
      demoStepRef.current = 0;
      resetAnalyzerState(analyzerStateRef.current);
      return;
    }
    startDemoPlayback();
    onInfoRef.current?.('Playing synthesized 128 BPM demo beat.');
  }, [startDemoPlayback, stopDemoScheduler]);

  const loadFile = useCallback(
    (file: File) => {
      const validMime =
        file.type.startsWith('audio/') || /\.(mp3|wav|ogg|m4a|flac|aac)$/i.test(file.name);
      if (!validMime) {
        const msg = 'Unsupported file type. Please choose an MP3 or WAV audio file.';
        setError(msg);
        onErrorRef.current?.(msg);
        return;
      }

      stopDemoScheduler();

      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
        objectUrlRef.current = null;
      }

      const nextUrl = URL.createObjectURL(file);
      objectUrlRef.current = nextUrl;

      const el = attachAudioElement();
      el.pause();
      el.src = nextUrl;
      el.currentTime = 0;
      el.load();

      connectElementSource();
      resetAnalyzerState(analyzerStateRef.current);

      setMode('file');
      setFileName(file.name);
      setCurrentTime(0);
      setDuration(0);
      setError(null);
      setIsPlaying(false);
      onInfoRef.current?.(`Loaded "${file.name}". Press play to start.`);
    },
    [attachAudioElement, connectElementSource, stopDemoScheduler]
  );

  const togglePlayPause = useCallback(() => {
    if (modeRef.current === 'demo') {
      if (isPlayingRef.current) {
        stopDemoScheduler();
        setIsPlaying(false);
      } else {
        startDemoPlayback();
      }
      return;
    }

    if (modeRef.current === 'file' && audioElRef.current) {
      const el = audioElRef.current;
      if (isPlayingRef.current) {
        el.pause();
        setIsPlaying(false);
      } else {
        ensureAudioGraph();
        void el
          .play()
          .then(() => {
            setIsPlaying(true);
            setError(null);
          })
          .catch(() => {
            const msg = 'Playback was blocked by the browser. Click play again.';
            setError(msg);
            setIsPlaying(false);
            onErrorRef.current?.(msg);
          });
      }
      return;
    }

    // No file loaded: start the built-in demo beat so Play always responds
    startDemoPlayback();
    onInfoRef.current?.('Playing synthesized 128 BPM demo beat.');
  }, [ensureAudioGraph, startDemoPlayback, stopDemoScheduler]);

  const seek = useCallback((seconds: number) => {
    const clamped = Math.max(0, seconds);
    if (modeRef.current === 'file' && audioElRef.current) {
      const maxTime = Number.isFinite(audioElRef.current.duration)
        ? audioElRef.current.duration
        : clamped;
      const target = Math.min(maxTime, clamped);
      audioElRef.current.currentTime = target;
      setCurrentTime(target);
      return;
    }
    if (modeRef.current === 'demo') {
      const wrapped = clamped % DEMO_LOOP_DURATION;
      demoStepRef.current = Math.floor(wrapped / DEMO_STEP_DURATION) % DEMO_STEPS_PER_LOOP;
      setCurrentTime(wrapped);
    }
  }, []);

  const setVolume = useCallback((nextVolume: number) => {
    const clamped = Math.max(0, Math.min(1, nextVolume));
    setVolumeState(clamped);
    if (clamped > 0 && isMutedRef.current) {
      setIsMuted(false);
    }
    if (gainNodeRef.current) {
      gainNodeRef.current.gain.value = clamped;
    }
  }, []);

  const toggleMute = useCallback(() => {
    setIsMuted((prev) => {
      const next = !prev;
      if (gainNodeRef.current) {
        gainNodeRef.current.gain.value = next ? 0 : volumeRef.current;
      }
      return next;
    });
  }, []);

  const clearFile = useCallback(() => {
    stopDemoScheduler();
    if (audioElRef.current) {
      audioElRef.current.pause();
      audioElRef.current.removeAttribute('src');
      audioElRef.current.load();
    }
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
    resetAnalyzerState(analyzerStateRef.current);
    setMode('idle');
    setFileName(null);
    setIsPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    setError(null);
  }, [stopDemoScheduler]);

  const getAudioFrame = useCallback((nowMs: number): AudioFrame | null => {
    if (!isPlayingRef.current || modeRef.current === 'idle') {
      return null;
    }
    const analyser = analyserRef.current;
    const ctx = audioCtxRef.current;
    const buffer = freqBufferRef.current;
    if (!analyser || !ctx || !buffer) {
      return null;
    }
    analyser.getByteFrequencyData(buffer);
    return analyzeFrequencyData(buffer, ctx.sampleRate, analyser.fftSize, nowMs, analyzerStateRef.current);
  }, []);

  useEffect(() => {
    return () => {
      stopDemoScheduler();
      if (audioElRef.current) {
        audioElRef.current.pause();
        audioElRef.current.removeAttribute('src');
      }
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
        objectUrlRef.current = null;
      }
      if (sourceNodeRef.current) {
        try {
          sourceNodeRef.current.disconnect();
        } catch {
          // Ignore disconnect errors on unmount
        }
      }
      if (bassFilterRef.current) {
        try {
          bassFilterRef.current.disconnect();
        } catch {
          // Ignore disconnect errors on unmount
        }
      }
      if (analyserRef.current) {
        try {
          analyserRef.current.disconnect();
        } catch {
          // Ignore disconnect errors on unmount
        }
      }
      if (gainNodeRef.current) {
        try {
          gainNodeRef.current.disconnect();
        } catch {
          // Ignore disconnect errors on unmount
        }
      }
      if (audioCtxRef.current) {
        void audioCtxRef.current.close().catch(() => {
          // Ignore close errors on unmount
        });
      }
    };
  }, [stopDemoScheduler]);

  // Real-time bass boost EQ update
  useEffect(() => {
    const filter = bassFilterRef.current;
    const ctx = audioCtxRef.current;
    if (!filter || !ctx) {
      return;
    }
    const targetGain = options.bassBoost ?? true ? Math.max(0, Math.min(12, options.bassGainDb ?? 7)) : 0;
    filter.gain.setTargetAtTime(targetGain, ctx.currentTime, 0.04);
  }, [options.bassBoost, options.bassGainDb]);

  return {
    state: {
      mode,
      fileName,
      isPlaying,
      currentTime,
      duration,
      volume,
      isMuted,
      error,
    },
    loadFile,
    togglePlayPause,
    toggleDemoBeat,
    seek,
    setVolume,
    toggleMute,
    clearFile,
    getAudioFrame,
  };
}
