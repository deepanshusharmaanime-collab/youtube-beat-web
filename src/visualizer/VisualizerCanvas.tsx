import { useEffect, useRef, useState } from 'react';
import { createIdleSimulatorState, generateIdleFrame } from './idleSimulator';
import { mulberry32 } from './particles';
import { TEMPLATES, renderLongEdit } from './templates';
import type { AudioFrame, PreviewMode, RenderAssets, VisualizerConfig } from '../types';

interface VisualizerCanvasProps {
  config: VisualizerConfig;
  previewMode: PreviewMode;
  longEditArtworkUrl: string | null;
  getAudioFrame: (nowMs: number) => AudioFrame | null;
  active: boolean;
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Image failed to load'));
    img.src = src;
  });
}

function buildBlurredBackgroundCanvas(
  img: HTMLImageElement,
  targetW: number,
  targetH: number
): HTMLCanvasElement {
  const off = document.createElement('canvas');
  off.width = targetW;
  off.height = targetH;
  const ctx = off.getContext('2d');
  if (!ctx) {
    return off;
  }

  const pad = Math.round(Math.min(targetW, targetH) * 0.06);
  const scale = Math.max(
    (targetW + pad * 2) / img.naturalWidth,
    (targetH + pad * 2) / img.naturalHeight
  );
  const drawW = img.naturalWidth * scale;
  const drawH = img.naturalHeight * scale;
  const dx = (targetW - drawW) * 0.5;
  const dy = (targetH - drawH) * 0.5;

  ctx.save();
  if ('filter' in ctx) {
    ctx.filter = `blur(${Math.max(8, Math.round(Math.min(targetW, targetH) * 0.022))}px)`;
  }
  ctx.drawImage(img, dx, dy, drawW, drawH);
  ctx.restore();
  return off;
}

function buildGrayscaleBackgroundCanvas(
  img: HTMLImageElement,
  targetW: number,
  targetH: number
): HTMLCanvasElement {
  const off = document.createElement('canvas');
  off.width = targetW;
  off.height = targetH;
  const ctx = off.getContext('2d');
  if (!ctx) {
    return off;
  }

  const scale = Math.max(targetW / img.naturalWidth, targetH / img.naturalHeight);
  const drawW = img.naturalWidth * scale;
  const drawH = img.naturalHeight * scale;
  const dx = (targetW - drawW) * 0.5;
  const dy = (targetH - drawH) * 0.5;

  ctx.save();
  if ('filter' in ctx) {
    ctx.filter = 'grayscale(100%) contrast(1.12)';
  }
  ctx.drawImage(img, dx, dy, drawW, drawH);
  ctx.restore();
  return off;
}

function buildCircularLogoCanvas(img: HTMLImageElement, size = 360): HTMLCanvasElement {
  const off = document.createElement('canvas');
  off.width = size;
  off.height = size;
  const ctx = off.getContext('2d');
  if (!ctx) {
    return off;
  }

  const side = Math.min(img.naturalWidth, img.naturalHeight);
  const sx = (img.naturalWidth - side) * 0.5;
  const sy = (img.naturalHeight - side) * 0.5;

  ctx.save();
  ctx.beginPath();
  ctx.arc(size * 0.5, size * 0.5, size * 0.5, 0, Math.PI * 2);
  ctx.clip();
  ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);
  ctx.restore();
  return off;
}

export function VisualizerCanvas({
  config,
  previewMode,
  longEditArtworkUrl,
  getAudioFrame,
  active,
}: VisualizerCanvasProps) {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const configRef = useRef<VisualizerConfig>(config);
  const previewModeRef = useRef<PreviewMode>(previewMode);
  const getAudioFrameRef = useRef(getAudioFrame);
  const activeRef = useRef(active);
  configRef.current = config;
  previewModeRef.current = previewMode;
  getAudioFrameRef.current = getAudioFrame;
  activeRef.current = active;

  const assetsRef = useRef<RenderAssets>({});
  const scratchRef = useRef<Record<string, unknown>>({});
  const idleStateRef = useRef(createIdleSimulatorState());
  const rngRef = useRef<() => number>(mulberry32(0xa07b3a7));
  const [sizeTick, setSizeTick] = useState(0);

  const effectiveAspect = previewMode === 'long-edit' ? '16:9' : config.aspectRatio;

  // Capped internal preview resolution for smooth 60fps
  const maxLogicalW = effectiveAspect === '9:16' ? 540 : 960;
  const maxLogicalH = effectiveAspect === '9:16' ? 960 : 540;

  // Cache pre-blurred, raw, and grayscale background canvases outside pure templates.ts
  useEffect(() => {
    let cancelled = false;
    const url = config.backgroundUrl;
    if (!url) {
      assetsRef.current.background = undefined;
      assetsRef.current.rawBackground = undefined;
      assetsRef.current.grayBackground = undefined;
      return;
    }

    void loadImageElement(url)
      .then((img) => {
        if (cancelled) return;
        assetsRef.current.background = buildBlurredBackgroundCanvas(img, maxLogicalW, maxLogicalH);
        assetsRef.current.rawBackground = img;
        assetsRef.current.grayBackground = buildGrayscaleBackgroundCanvas(
          img,
          maxLogicalW,
          maxLogicalH
        );
      })
      .catch(() => {
        if (cancelled) return;
        assetsRef.current.background = undefined;
        assetsRef.current.rawBackground = undefined;
        assetsRef.current.grayBackground = undefined;
      });

    return () => {
      cancelled = true;
    };
  }, [config.backgroundUrl, maxLogicalW, maxLogicalH]);

  // Cache fetched Long-Edit artwork outside pure templates.ts
  useEffect(() => {
    let cancelled = false;
    if (!longEditArtworkUrl) {
      assetsRef.current.longEditArtwork = undefined;
      return;
    }

    const loadPlain = () =>
      new Promise<HTMLImageElement>((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('Artwork load failed'));
        img.src = longEditArtworkUrl;
      });

    void loadImageElement(longEditArtworkUrl)
      .catch(() => loadPlain())
      .then((img) => {
        if (!cancelled) {
          assetsRef.current.longEditArtwork = img;
        }
      })
      .catch(() => {
        if (!cancelled) {
          assetsRef.current.longEditArtwork = undefined;
        }
      });

    return () => {
      cancelled = true;
    };
  }, [longEditArtworkUrl]);

  // Cache extracted overlay images for custom-viz templates
  const overlayKey = config.customViz?.overlays
    .map((ov) => `${ov.filename}|${ov.url ?? ''}`)
    .join(';;') ?? '';

  useEffect(() => {
    let cancelled = false;
    const overlays = config.customViz?.overlays ?? [];
    if (overlays.length === 0) {
      assetsRef.current.overlays = undefined;
      return;
    }

    const nextMap: Record<string, CanvasImageSource> = {};
    const tasks = overlays.map(async (ov) => {
      if (!ov.url) return;
      try {
        const img = await loadImageElement(ov.url);
        if (cancelled) return;
        nextMap[ov.url] = img;
        nextMap[ov.filename] = img;
      } catch {
        // Ignore broken individual overlay safely
      }
    });

    void Promise.all(tasks).then(() => {
      if (!cancelled) {
        assetsRef.current.overlays = nextMap;
      }
    });

    return () => {
      cancelled = true;
    };
  }, [overlayKey, config.customViz?.overlays]);

  // Cache circular-cropped logo canvas outside pure templates.ts
  useEffect(() => {
    let cancelled = false;
    const url = config.logoUrl;
    if (!url) {
      assetsRef.current.logo = undefined;
      return;
    }

    void loadImageElement(url)
      .then((img) => {
        if (cancelled) return;
        assetsRef.current.logo = buildCircularLogoCanvas(img, 360);
      })
      .catch(() => {
        if (cancelled) return;
        assetsRef.current.logo = undefined;
      });

    return () => {
      cancelled = true;
    };
  }, [config.logoUrl]);

  // Observe container resizes cleanly
  useEffect(() => {
    const el = wrapperRef.current;
    if (!el || typeof ResizeObserver === 'undefined') {
      return;
    }
    const ro = new ResizeObserver(() => {
      setSizeTick((v) => v + 1);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Size canvas buffer capped at max 540x960 or 960x540 with DPR <= 1.5
  useEffect(() => {
    const canvas = canvasRef.current;
    const wrapper = wrapperRef.current;
    if (!canvas || !wrapper) {
      return;
    }
    const rect = wrapper.getBoundingClientRect();
    const dpr = Math.min(1.5, window.devicePixelRatio || 1);
    const desiredW = Math.max(180, Math.round(rect.width * dpr));
    const desiredH = Math.max(180, Math.round(rect.height * dpr));

    const targetW = Math.min(maxLogicalW, desiredW);
    const targetH = Math.min(maxLogicalH, desiredH);

    // Keep exact aspect ratio on internal buffer
    const aspect = effectiveAspect === '9:16' ? 9 / 16 : 16 / 9;
    let bufferW = targetW;
    let bufferH = Math.round(bufferW / aspect);
    if (bufferH > maxLogicalH) {
      bufferH = maxLogicalH;
      bufferW = Math.round(bufferH * aspect);
    }

    if (canvas.width !== bufferW || canvas.height !== bufferH) {
      canvas.width = Math.max(180, bufferW);
      canvas.height = Math.max(180, bufferH);
    }
  }, [effectiveAspect, maxLogicalW, maxLogicalH, sizeTick]);

  // Single rAF loop; pauses when tab hidden or Automation tab is open
  useEffect(() => {
    if (!active) {
      return;
    }
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return;
    }

    let rafId = 0;
    let lastTimeMs = performance.now();
    let elapsedSec = 0;
    let isHidden = document.visibilityState === 'hidden';

    const onVisibilityChange = () => {
      isHidden = document.visibilityState === 'hidden';
      if (!isHidden) {
        lastTimeMs = performance.now();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    const frame = (nowMs: number) => {
      rafId = window.requestAnimationFrame(frame);
      if (isHidden || !activeRef.current) {
        return;
      }

      const rawDt = (nowMs - lastTimeMs) / 1000;
      lastTimeMs = nowMs;
      const dt = Math.min(0.05, Math.max(0.001, rawDt));
      elapsedSec += dt;

      const audioFrame =
        getAudioFrameRef.current(nowMs) ??
        generateIdleFrame(elapsedSec, idleStateRef.current);

      const currentConfig = configRef.current;
      const template = TEMPLATES[currentConfig.templateId];

      const renderState = {
        width: canvas.width,
        height: canvas.height,
        time: elapsedSec,
        dt,
        bass: audioFrame.bass,
        mid: audioFrame.mid,
        treble: audioFrame.treble,
        energy: audioFrame.energy,
        beat: audioFrame.beat,
        beatStrength: audioFrame.beatStrength,
        spectrum: audioFrame.spectrum,
        config: currentConfig,
        assets: assetsRef.current,
        rng: rngRef.current,
        scratch: scratchRef.current,
      };

      if (previewModeRef.current === 'long-edit') {
        renderLongEdit(ctx, renderState);
      } else {
        template.render(ctx, renderState);
      }
    };

    rafId = window.requestAnimationFrame(frame);

    return () => {
      window.cancelAnimationFrame(rafId);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [active]);

  const isPortrait = effectiveAspect === '9:16';

  return (
    <div
      className="flex w-full items-center justify-center rounded-2xl border border-white/10 bg-[#05070e]/90 p-3 sm:p-5 transition-all duration-200"
      style={{
        boxShadow: `0 0 0 1px ${config.glowColor}2e, 0 0 42px -10px ${config.glowColor}44, 0 20px 50px -20px rgba(0,0,0,0.9)`,
      }}
    >
      <div
        ref={wrapperRef}
        className={`relative overflow-hidden rounded-xl border border-white/10 bg-black ${
          isPortrait
            ? 'aspect-[9/16] h-[min(64vh,640px)] max-w-full'
            : 'aspect-[16/9] w-full max-w-[960px]'
        }`}
      >
        <canvas
          ref={canvasRef}
          className="block h-full w-full"
          aria-label="Live music visualizer preview canvas"
        />
      </div>
    </div>
  );
}
