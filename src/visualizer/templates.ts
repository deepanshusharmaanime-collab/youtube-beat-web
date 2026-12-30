import {
  createParticlePool,
  createShockwavePool,
  spawnEmberParticle,
  spawnShockwave,
  spawnStardustParticle,
  type Particle,
  type Shockwave,
} from './particles';
import type { RenderState, TemplateDefinition, TemplateId } from '../types';

const TWO_PI = Math.PI * 2;
const DEFAULT_GLOW = '#00f0ff';

interface Rgb {
  r: number;
  g: number;
  b: number;
}

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

function hexToRgb(hex: string): Rgb {
  const cleaned = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return { r: 0, g: 240, b: 255 };
  }
  const num = Number.parseInt(cleaned, 16);
  return {
    r: (num >> 16) & 255,
    g: (num >> 8) & 255,
    b: num & 255,
  };
}

function rgba(rgb: Rgb, alpha: number): string {
  return `rgba(${rgb.r},${rgb.g},${rgb.b},${clamp(alpha, 0, 1).toFixed(3)})`;
}

function mixRgb(a: Rgb, b: Rgb, t: number): Rgb {
  const k = clamp(t, 0, 1);
  return {
    r: Math.round(a.r + (b.r - a.r) * k),
    g: Math.round(a.g + (b.g - a.g) * k),
    b: Math.round(a.b + (b.b - a.b) * k),
  };
}

function drawCoverImage(
  ctx: CanvasRenderingContext2D,
  image: CanvasImageSource,
  width: number,
  height: number,
  scale = 1
): void {
  const srcWidth =
    'width' in image && typeof image.width === 'number' && image.width > 0
      ? image.width
      : width;
  const srcHeight =
    'height' in image && typeof image.height === 'number' && image.height > 0
      ? image.height
      : height;

  const coverScale = Math.max(width / srcWidth, height / srcHeight) * scale;
  const drawW = srcWidth * coverScale;
  const drawH = srcHeight * coverScale;
  const offsetX = (width - drawW) * 0.5;
  const offsetY = (height - drawH) * 0.5;
  ctx.drawImage(image, offsetX, offsetY, drawW, drawH);
}

function drawVignette(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  strength: number,
  tintHex?: string
): void {
  const cx = width * 0.5;
  const cy = height * 0.5;
  const inner = Math.min(width, height) * 0.24;
  const outer = Math.hypot(width, height) * 0.56;
  const grad = ctx.createRadialGradient(cx, cy, inner, cx, cy, outer);
  const edgeRgb = tintHex ? hexToRgb(tintHex) : { r: 2, g: 3, b: 8 };
  grad.addColorStop(0, 'rgba(0,0,0,0)');
  grad.addColorStop(1, rgba(edgeRgb, strength));
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);
}

function drawFallbackEmblem(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  glow: Rgb,
  time: number,
  energy: number
): void {
  const bg = ctx.createRadialGradient(
    cx - radius * 0.25,
    cy - radius * 0.3,
    radius * 0.08,
    cx,
    cy,
    radius
  );
  bg.addColorStop(0, 'rgba(28, 34, 58, 0.96)');
  bg.addColorStop(1, 'rgba(6, 9, 20, 0.98)');
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, TWO_PI);
  ctx.fill();

  // Waveform glyph centered inside emblem
  const barCount = 7;
  const barSpacing = radius * 0.145;
  const startX = cx - ((barCount - 1) * barSpacing) * 0.5;
  ctx.save();
  ctx.strokeStyle = rgba(glow, 0.95);
  ctx.lineCap = 'round';
  ctx.lineWidth = Math.max(2, radius * 0.068);
  ctx.shadowColor = rgba(glow, 0.8);
  ctx.shadowBlur = radius * 0.2;

  for (let i = 0; i < barCount; i += 1) {
    const centerDist = Math.abs(i - (barCount - 1) * 0.5) / ((barCount - 1) * 0.5);
    const baseHeight = 1 - centerDist * 0.62;
    const wobble = 0.72 + 0.28 * Math.sin(time * 3.8 + i * 0.9);
    const halfLen = radius * (0.12 + baseHeight * (0.28 + energy * 0.22) * wobble);
    const x = startX + i * barSpacing;
    ctx.beginPath();
    ctx.moveTo(x, cy - halfLen);
    ctx.lineTo(x, cy + halfLen);
    ctx.stroke();
  }
  ctx.restore();
}

function drawWatermark(ctx: CanvasRenderingContext2D, s: RenderState, glow: Rgb): void {
  const text = s.config.watermark.trim();
  if (!text) {
    return;
  }
  const minDim = Math.min(s.width, s.height);
  const fontSize = clamp(Math.round(minDim * 0.032), 11, 40);
  ctx.save();
  ctx.font = `500 ${fontSize}px Inter, system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'bottom';
  ctx.fillStyle = rgba(glow, 0.6);
  ctx.shadowColor = rgba(glow, 0.35);
  ctx.shadowBlur = Math.max(4, fontSize * 0.35);
  ctx.fillText(text, s.width * 0.5, s.height - Math.max(14, s.height * 0.038));
  ctx.restore();
}

function renderLogoSafe(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  logo: CanvasImageSource | undefined,
  glow: Rgb,
  time: number,
  energy: number,
  ringWidth: number
): void {
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, TWO_PI);
  ctx.clip();
  if (logo) {
    ctx.drawImage(logo, cx - radius, cy - radius, radius * 2, radius * 2);
  } else {
    drawFallbackEmblem(ctx, cx, cy, radius, glow, time, energy);
  }
  ctx.restore();

  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, TWO_PI);
  ctx.strokeStyle = rgba(glow, 0.92);
  ctx.lineWidth = ringWidth;
  ctx.shadowColor = rgba(glow, 0.85);
  ctx.shadowBlur = Math.max(6, ringWidth * 4.5);
  ctx.stroke();
  ctx.restore();
}

// ---------------------------------------------------------------------------
// 1. Phonk Bass Shake
// ---------------------------------------------------------------------------
interface PhonkScratch {
  particles: Particle[];
  shakeX: number;
  shakeY: number;
  shakeRot: number;
  logoScale: number;
  spawnAccum: number;
}

function getPhonkScratch(scratch: Record<string, unknown>): PhonkScratch {
  if (!scratch.phonk) {
    scratch.phonk = {
      particles: createParticlePool(260),
      shakeX: 0,
      shakeY: 0,
      shakeRot: 0,
      logoScale: 1,
      spawnAccum: 0,
    } satisfies PhonkScratch;
  }
  return scratch.phonk as PhonkScratch;
}

function renderPhonk(ctx: CanvasRenderingContext2D, s: RenderState): void {
  const { width, height, dt, time, bass, energy, beat, beatStrength, spectrum, config, assets, rng } = s;
  const minDim = Math.min(width, height);
  const cx = width * 0.5;
  const cy = height * 0.5;
  const glow = hexToRgb(config.glowColor || DEFAULT_GLOW);
  const orange: Rgb = { r: 255, g: 77, b: 0 };
  const ps = getPhonkScratch(s.scratch);

  const shakeScale = (config.shakeIntensity / 100) * (minDim / 1080) * 28;
  if (beat) {
    const kick = clamp(0.45 + beatStrength * 0.7, 0.4, 1.15);
    ps.shakeX = (rng() * 2 - 1) * shakeScale * kick;
    ps.shakeY = (rng() * 2 - 1) * shakeScale * kick;
    ps.shakeRot = (rng() * 2 - 1) * 0.014 * (config.shakeIntensity / 100) * kick;
  }

  const decay = Math.exp(-dt * 12);
  ps.shakeX *= decay;
  ps.shakeY *= decay;
  ps.shakeRot *= decay;

  const targetScale = 1 + bass * 0.18;
  ps.logoScale += (targetScale - ps.logoScale) * clamp(dt * 16, 0.1, 1);

  ctx.save();
  ctx.translate(cx + ps.shakeX, cy + ps.shakeY);
  ctx.rotate(ps.shakeRot);
  ctx.translate(-cx, -cy);

  // Background
  const bgScale = 1.06 + bass * 0.06;
  if (assets.background) {
    drawCoverImage(ctx, assets.background, width, height, bgScale);
    ctx.fillStyle = 'rgba(7, 9, 18, 0.55)';
    ctx.fillRect(-width * 0.1, -height * 0.1, width * 1.2, height * 1.2);
  } else {
    const bg = ctx.createRadialGradient(cx, cy * 0.85, minDim * 0.08, cx, cy, Math.hypot(width, height) * 0.65);
    bg.addColorStop(0, rgba(mixRgb(glow, orange, 0.35), 0.24 + bass * 0.12));
    bg.addColorStop(0.48, '#0c1020');
    bg.addColorStop(1, '#05060c');
    ctx.fillStyle = bg;
    ctx.fillRect(-width * 0.1, -height * 0.1, width * 1.2, height * 1.2);
  }

  // Rising ember particles (pooled, additive blend)
  const densityRatio = config.particleDensity / 100;
  const maxActive = Math.round(densityRatio * 180);
  const spawnRate = densityRatio * (18 + bass * 42);
  ps.spawnAccum += dt * spawnRate;

  let activeCount = 0;
  for (let i = 0; i < ps.particles.length; i += 1) {
    if (ps.particles[i].active) {
      activeCount += 1;
    }
  }
  while (ps.spawnAccum >= 1 && activeCount < maxActive) {
    spawnEmberParticle(ps.particles, width, height, bass, rng);
    ps.spawnAccum -= 1;
    activeCount += 1;
  }
  ps.spawnAccum = Math.min(ps.spawnAccum, 4);

  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < ps.particles.length; i += 1) {
    const p = ps.particles[i];
    if (!p.active) {
      continue;
    }
    p.life -= dt;
    if (p.life <= 0 || p.y < -p.size * 2) {
      p.active = false;
      continue;
    }
    p.x += (p.vx + Math.sin(time * 2.4 + p.phase) * minDim * 0.025) * dt;
    p.y += p.vy * dt;
    const t = p.life / p.maxLife;
    const color = mixRgb(orange, { r: 255, g: 214, b: 92 }, p.hueMix * 0.85);
    const drawR = Math.max(0.5, p.size * (0.35 + t * 0.85));
    ctx.fillStyle = rgba(color, t * 0.85);
    ctx.beginPath();
    ctx.arc(p.x, p.y, drawR, 0, TWO_PI);
    ctx.fill();
  }
  ctx.restore();

  // Radial halo behind logo
  const logoRadius = minDim * 0.175 * ps.logoScale;
  const halo = ctx.createRadialGradient(cx, cy, logoRadius * 0.65, cx, cy, logoRadius * 2.35);
  halo.addColorStop(0, rgba(glow, 0.32 + bass * 0.25));
  halo.addColorStop(0.55, rgba(orange, 0.08 + bass * 0.1));
  halo.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(cx, cy, logoRadius * 2.35, 0, TWO_PI);
  ctx.fill();

  // 64 radial spectrum bars with rounded caps
  const barCount = spectrum.length;
  const baseRadius = logoRadius * 1.12;
  const maxBarLen = minDim * 0.21;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineWidth = Math.max(2, (TWO_PI * baseRadius) / (barCount * 1.9));
  ctx.shadowBlur = Math.max(6, minDim * 0.018);

  for (let i = 0; i < barCount; i += 1) {
    const mirrorIdx = i < barCount / 2 ? i * 2 : (barCount - 1 - i) * 2 + 1;
    const val = clamp(spectrum[Math.min(barCount - 1, mirrorIdx)], 0, 1);
    const angle = (i / barCount) * TWO_PI - Math.PI * 0.5 + time * 0.14;
    const len = minDim * 0.018 + Math.pow(val, 1.1) * maxBarLen * (0.78 + bass * 0.32);

    const x1 = cx + Math.cos(angle) * baseRadius;
    const y1 = cy + Math.sin(angle) * baseRadius;
    const x2 = cx + Math.cos(angle) * (baseRadius + len);
    const y2 = cy + Math.sin(angle) * (baseRadius + len);

    const barGrad = ctx.createLinearGradient(x1, y1, x2, y2);
    barGrad.addColorStop(0, rgba(glow, 0.92));
    barGrad.addColorStop(0.65, rgba(mixRgb(glow, orange, 0.55), 0.95));
    barGrad.addColorStop(1, rgba(orange, 0.98));

    ctx.strokeStyle = barGrad;
    ctx.shadowColor = rgba(mixRgb(glow, orange, val), 0.65);
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }
  ctx.restore();

  // Center circular logo
  renderLogoSafe(
    ctx,
    cx,
    cy,
    logoRadius,
    assets.logo,
    glow,
    time,
    energy,
    Math.max(2, minDim * 0.0085)
  );

  ctx.restore();

  drawVignette(ctx, width, height, 0.52);
  drawWatermark(ctx, s, glow);
}

// ---------------------------------------------------------------------------
// 2. Cyber Neon Ring
// ---------------------------------------------------------------------------
interface CyberScratch {
  particles: Particle[];
  initialized: boolean;
  logoScale: number;
}

function getCyberScratch(scratch: Record<string, unknown>): CyberScratch {
  if (!scratch.cyber) {
    scratch.cyber = {
      particles: createParticlePool(220),
      initialized: false,
      logoScale: 1,
    } satisfies CyberScratch;
  }
  return scratch.cyber as CyberScratch;
}

function traceClosedSmoothWaveform(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  baseRadius: number,
  amplitude: number,
  spectrum: Float32Array,
  rotation: number
): void {
  const half = 32;
  const total = half * 2;
  const ptsX = new Float32Array(total);
  const ptsY = new Float32Array(total);

  for (let i = 0; i < total; i += 1) {
    const mirror = i < half ? i : total - 1 - i;
    const val = clamp(spectrum[mirror * 2] ?? 0, 0, 1);
    const angle = (i / total) * TWO_PI + rotation;
    const r = baseRadius + val * amplitude;
    ptsX[i] = cx + Math.cos(angle) * r;
    ptsY[i] = cy + Math.sin(angle) * r;
  }

  ctx.beginPath();
  const lastX = (ptsX[total - 1] + ptsX[0]) * 0.5;
  const lastY = (ptsY[total - 1] + ptsY[0]) * 0.5;
  ctx.moveTo(lastX, lastY);

  for (let i = 0; i < total; i += 1) {
    const next = (i + 1) % total;
    const midX = (ptsX[i] + ptsX[next]) * 0.5;
    const midY = (ptsY[i] + ptsY[next]) * 0.5;
    ctx.quadraticCurveTo(ptsX[i], ptsY[i], midX, midY);
  }
  ctx.closePath();
}

function renderCyber(ctx: CanvasRenderingContext2D, s: RenderState): void {
  const { width, height, dt, time, bass, mid, treble, energy, spectrum, config, assets, rng } = s;
  const minDim = Math.min(width, height);
  const cx = width * 0.5;
  const cy = height * 0.5;
  const primary = hexToRgb(config.glowColor || DEFAULT_GLOW);
  const violet: Rgb = { r: 139, g: 92, b: 246 };
  const cs = getCyberScratch(s.scratch);

  if (!cs.initialized) {
    for (let i = 0; i < 120; i += 1) {
      spawnStardustParticle(cs.particles, width, height, rng, true);
    }
    cs.initialized = true;
  }

  const targetScale = 1 + bass * 0.1;
  cs.logoScale += (targetScale - cs.logoScale) * clamp(dt * 12, 0.08, 1);

  // Background gradient
  if (assets.background) {
    drawCoverImage(ctx, assets.background, width, height, 1.03 + bass * 0.02);
    ctx.fillStyle = 'rgba(5, 8, 22, 0.68)';
    ctx.fillRect(0, 0, width, height);
  } else {
    const bg = ctx.createLinearGradient(0, 0, 0, height);
    bg.addColorStop(0, '#070b1c');
    bg.addColorStop(0.5, '#090e24');
    bg.addColorStop(1, '#04060e');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, width, height);
  }

  // Faint retro grid + scanlines
  ctx.save();
  const gridStep = Math.max(24, Math.round(minDim * 0.085));
  ctx.strokeStyle = rgba(primary, 0.045);
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = cx % gridStep; x < width; x += gridStep) {
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
  }
  for (let y = cy % gridStep; y < height; y += gridStep) {
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
  }
  ctx.stroke();

  ctx.fillStyle = 'rgba(255,255,255,0.022)';
  const scanStep = Math.max(4, Math.round(height / 140));
  for (let y = 0; y < height; y += scanStep * 2) {
    ctx.fillRect(0, y, width, 1);
  }
  ctx.restore();

  // Floating twinkling stardust
  const desiredCount = Math.round((config.particleDensity / 100) * 140);
  let activeCount = 0;
  for (let i = 0; i < cs.particles.length; i += 1) {
    if (cs.particles[i].active) {
      activeCount += 1;
    }
  }
  while (activeCount < desiredCount) {
    spawnStardustParticle(cs.particles, width, height, rng, true);
    activeCount += 1;
  }

  ctx.save();
  const twinkleSpeed = 2.2 + treble * 7.5;
  for (let i = 0; i < cs.particles.length; i += 1) {
    const p = cs.particles[i];
    if (!p.active) {
      continue;
    }
    p.life -= dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    if (p.life <= 0 || p.x < -10 || p.x > width + 10 || p.y < -10 || p.y > height + 10) {
      p.active = false;
      continue;
    }
    if (activeCount > desiredCount) {
      p.active = false;
      activeCount -= 1;
      continue;
    }
    const lifeAlpha = Math.sin((p.life / p.maxLife) * Math.PI);
    const twinkle = 0.45 + 0.55 * Math.sin(time * twinkleSpeed + p.phase);
    const color = mixRgb(primary, violet, p.hueMix);
    ctx.fillStyle = rgba(color, lifeAlpha * twinkle * 0.85);
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.size, 0, TWO_PI);
    ctx.fill();
  }
  ctx.restore();

  // Concentric rotating neon rings
  const outerRingR = minDim * (0.32 + mid * 0.032);
  const innerRingR = minDim * (0.245 + treble * 0.025);

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(time * 0.42);
  ctx.strokeStyle = rgba(primary, 0.82);
  ctx.lineWidth = minDim * (0.0045 + mid * 0.006);
  ctx.setLineDash([outerRingR * 0.52, outerRingR * 0.14, outerRingR * 0.24, outerRingR * 0.12]);
  ctx.shadowColor = rgba(primary, 0.8);
  ctx.shadowBlur = Math.max(8, minDim * 0.022);
  ctx.beginPath();
  ctx.arc(0, 0, outerRingR, 0, TWO_PI);
  ctx.stroke();
  ctx.restore();

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-time * 0.58);
  ctx.strokeStyle = rgba(violet, 0.88);
  ctx.lineWidth = minDim * (0.004 + treble * 0.0055);
  ctx.setLineDash([innerRingR * 0.4, innerRingR * 0.18, innerRingR * 0.2, innerRingR * 0.15]);
  ctx.shadowColor = rgba(violet, 0.85);
  ctx.shadowBlur = Math.max(8, minDim * 0.024);
  ctx.beginPath();
  ctx.arc(0, 0, innerRingR, 0, TWO_PI);
  ctx.stroke();
  ctx.restore();

  // Smooth closed-bezier waveform with chromatic aberration
  const waveBase = minDim * 0.26;
  const waveAmp = minDim * (0.14 + bass * 0.08);
  const waveRot = time * 0.12;
  const chromaOffset = Math.max(1.5, minDim * 0.0042) * (0.65 + treble * 0.75);

  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineWidth = Math.max(2, minDim * 0.0065);

  traceClosedSmoothWaveform(ctx, cx - chromaOffset, cy, waveBase, waveAmp, spectrum, waveRot);
  ctx.strokeStyle = 'rgba(255, 50, 100, 0.42)';
  ctx.stroke();

  traceClosedSmoothWaveform(ctx, cx + chromaOffset, cy, waveBase, waveAmp, spectrum, waveRot);
  ctx.strokeStyle = 'rgba(40, 130, 255, 0.42)';
  ctx.stroke();

  traceClosedSmoothWaveform(ctx, cx, cy, waveBase, waveAmp, spectrum, waveRot);
  ctx.strokeStyle = rgba(primary, 0.96);
  ctx.shadowColor = rgba(primary, 0.9);
  ctx.shadowBlur = Math.max(10, minDim * 0.032);
  ctx.stroke();
  ctx.fillStyle = rgba(mixRgb(primary, violet, 0.5), 0.09);
  ctx.fill();
  ctx.restore();

  const logoRadius = minDim * 0.16 * cs.logoScale;
  renderLogoSafe(
    ctx,
    cx,
    cy,
    logoRadius,
    assets.logo,
    primary,
    time,
    energy,
    Math.max(2, minDim * 0.007)
  );

  drawVignette(ctx, width, height, 0.48);
  drawWatermark(ctx, s, primary);
}

// ---------------------------------------------------------------------------
// 3. Inferno Ring
// ---------------------------------------------------------------------------
interface InfernoScratch {
  shockwaves: Shockwave[];
  particles: Particle[];
  logoScale: number;
  spawnAccum: number;
}

function getInfernoScratch(scratch: Record<string, unknown>): InfernoScratch {
  if (!scratch.inferno) {
    scratch.inferno = {
      shockwaves: createShockwavePool(4),
      particles: createParticlePool(220),
      logoScale: 1,
      spawnAccum: 0,
    } satisfies InfernoScratch;
  }
  return scratch.inferno as InfernoScratch;
}

function renderInferno(ctx: CanvasRenderingContext2D, s: RenderState): void {
  const { width, height, dt, time, bass, treble, energy, beat, beatStrength, spectrum, config, assets, rng } = s;
  const minDim = Math.min(width, height);
  const cx = width * 0.5;
  const cy = height * 0.5;
  const glow = hexToRgb(config.glowColor || DEFAULT_GLOW);
  const deepRed: Rgb = { r: 150, g: 16, b: 10 };
  const fireOrange: Rgb = { r: 255, g: 77, b: 0 };
  const yellowTip: Rgb = { r: 255, g: 224, b: 82 };
  const is = getInfernoScratch(s.scratch);

  const targetScale = 1 + bass * 0.16;
  is.logoScale += (targetScale - is.logoScale) * clamp(dt * 15, 0.1, 1);

  const logoRadius = minDim * 0.168 * is.logoScale;

  if (beat) {
    spawnShockwave(is.shockwaves, logoRadius * 1.05, minDim * 0.52, beatStrength, minDim);
  }

  // Heat-tinted background
  if (assets.background) {
    drawCoverImage(ctx, assets.background, width, height, 1.04 + bass * 0.04);
    ctx.fillStyle = 'rgba(20, 4, 2, 0.62)';
    ctx.fillRect(0, 0, width, height);
  } else {
    const bg = ctx.createLinearGradient(0, height, 0, 0);
    bg.addColorStop(0, '#2a0903');
    bg.addColorStop(0.45, '#120403');
    bg.addColorStop(1, '#060306');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, width, height);
  }

  // Rising heat glow from bottom
  const heat = ctx.createLinearGradient(0, height, 0, height * 0.3);
  heat.addColorStop(0, rgba(fireOrange, 0.24 + bass * 0.2));
  heat.addColorStop(0.5, rgba(deepRed, 0.12));
  heat.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = heat;
  ctx.fillRect(0, 0, width, height);

  // Subtle embers
  const maxActive = Math.round((config.particleDensity / 100) * 140);
  is.spawnAccum += dt * (config.particleDensity / 100) * (16 + bass * 38);
  let activeCount = 0;
  for (let i = 0; i < is.particles.length; i += 1) {
    if (is.particles[i].active) activeCount += 1;
  }
  while (is.spawnAccum >= 1 && activeCount < maxActive) {
    spawnEmberParticle(is.particles, width, height, bass, rng);
    is.spawnAccum -= 1;
    activeCount += 1;
  }
  is.spawnAccum = Math.min(is.spawnAccum, 4);

  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < is.particles.length; i += 1) {
    const p = is.particles[i];
    if (!p.active) continue;
    p.life -= dt;
    if (p.life <= 0) {
      p.active = false;
      continue;
    }
    p.x += (p.vx + Math.sin(time * 3.1 + p.phase) * minDim * 0.03) * dt;
    p.y += p.vy * 1.15 * dt;
    const t = p.life / p.maxLife;
    ctx.fillStyle = rgba(mixRgb(fireOrange, yellowTip, p.hueMix), t * 0.8);
    ctx.beginPath();
    ctx.arc(p.x, p.y, Math.max(0.6, p.size * t), 0, TWO_PI);
    ctx.fill();
  }
  ctx.restore();

  // Beat shockwave rings (up to 4 concurrent)
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < is.shockwaves.length; i += 1) {
    const sw = is.shockwaves[i];
    if (!sw.active) continue;
    sw.radius += (sw.maxRadius - sw.radius) * clamp(dt * 4.5, 0.05, 0.35) + minDim * dt * 0.25;
    sw.alpha *= Math.exp(-dt * 3.4);
    if (sw.alpha < 0.02 || sw.radius >= sw.maxRadius) {
      sw.active = false;
      continue;
    }
    ctx.strokeStyle = rgba(mixRgb(fireOrange, yellowTip, 0.35), sw.alpha);
    ctx.lineWidth = Math.max(1.5, sw.lineWidth * sw.alpha);
    ctx.beginPath();
    ctx.arc(cx, cy, sw.radius, 0, TWO_PI);
    ctx.stroke();
  }
  ctx.restore();

  // 96 mirrored fiery radial bars
  const barCount = 96;
  const barBaseR = logoRadius * 1.12;
  const maxBarLen = minDim * 0.24;
  ctx.save();
  ctx.lineWidth = Math.max(1.5, (TWO_PI * barBaseR) / (barCount * 1.65));
  ctx.lineCap = 'butt';
  ctx.shadowColor = rgba(fireOrange, 0.72);
  ctx.shadowBlur = Math.max(6, minDim * 0.02);

  for (let i = 0; i < barCount; i += 1) {
    const half = barCount / 2;
    const normPos = (i < half ? i : barCount - 1 - i) / (half - 1);
    const specIdx = Math.min(spectrum.length - 1, Math.floor(normPos * (spectrum.length - 1)));
    const val = clamp(spectrum[specIdx], 0, 1);
    const angle = (i / barCount) * TWO_PI - Math.PI * 0.5;
    const len = minDim * 0.02 + Math.pow(val, 1.05) * maxBarLen * (0.8 + bass * 0.3);

    const x1 = cx + Math.cos(angle) * barBaseR;
    const y1 = cy + Math.sin(angle) * barBaseR;
    const x2 = cx + Math.cos(angle) * (barBaseR + len);
    const y2 = cy + Math.sin(angle) * (barBaseR + len);

    const grad = ctx.createLinearGradient(x1, y1, x2, y2);
    grad.addColorStop(0, rgba(deepRed, 0.95));
    grad.addColorStop(0.55, rgba(fireOrange, 0.98));
    grad.addColorStop(1, rgba(yellowTip, 1));

    ctx.strokeStyle = grad;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }
  ctx.restore();

  // Molten flickering logo ring
  const flicker = 0.8 + treble * 0.25 + (rng() - 0.5) * 0.14 * (0.3 + treble);
  const molten = mixRgb(fireOrange, yellowTip, clamp(flicker - 0.65, 0, 0.75));
  renderLogoSafe(
    ctx,
    cx,
    cy,
    logoRadius,
    assets.logo,
    molten,
    time,
    energy,
    Math.max(2.5, minDim * (0.009 + treble * 0.006))
  );

  // Tightening vignette on bass hits
  drawVignette(ctx, width, height, clamp(0.55 + bass * 0.28, 0.5, 0.85), '#120200');
  drawWatermark(ctx, s, mixRgb(glow, fireOrange, 0.45));
}

// ---------------------------------------------------------------------------
// 4. Glitch Pulse
// ---------------------------------------------------------------------------
interface GlitchScratch {
  glitchTimer: number;
  glitchStrength: number;
  logoScale: number;
  slices: Array<{ y: number; h: number; dx: number }>;
  noiseBlocks: Array<{ x: number; y: number; w: number; h: number; alpha: number }>;
}

function getGlitchScratch(scratch: Record<string, unknown>): GlitchScratch {
  if (!scratch.glitch) {
    scratch.glitch = {
      glitchTimer: 0,
      glitchStrength: 0,
      logoScale: 1,
      slices: [],
      noiseBlocks: [],
    } satisfies GlitchScratch;
  }
  return scratch.glitch as GlitchScratch;
}

function drawSharpRingBars(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  baseRadius: number,
  maxLen: number,
  spectrum: Float32Array,
  minDim: number,
  color: string,
  offsetX: number,
  offsetY: number
): void {
  const barCount = 48;
  ctx.save();
  ctx.translate(offsetX, offsetY);
  ctx.fillStyle = color;
  const barW = Math.max(2, (TWO_PI * baseRadius) / (barCount * 1.95));

  for (let i = 0; i < barCount; i += 1) {
    const mirror = i < barCount / 2 ? i : barCount - 1 - i;
    const specIdx = Math.min(spectrum.length - 1, Math.floor((mirror / (barCount / 2)) * (spectrum.length - 1)));
    const val = clamp(spectrum[specIdx], 0, 1);
    const len = minDim * 0.015 + val * maxLen;
    const angle = (i / barCount) * TWO_PI - Math.PI * 0.5;

    ctx.save();
    ctx.translate(cx + Math.cos(angle) * baseRadius, cy + Math.sin(angle) * baseRadius);
    ctx.rotate(angle + Math.PI * 0.5);
    ctx.fillRect(-barW * 0.5, -len, barW, len);
    ctx.restore();
  }
  ctx.restore();
}

function renderGlitch(ctx: CanvasRenderingContext2D, s: RenderState): void {
  const { width, height, dt, time, bass, treble, energy, beat, beatStrength, spectrum, config, assets, rng } = s;
  const minDim = Math.min(width, height);
  const cx = width * 0.5;
  const cy = height * 0.5;
  const primary = hexToRgb(config.glowColor || DEFAULT_GLOW);
  const gs = getGlitchScratch(s.scratch);

  if (beat && beatStrength > 0.6) {
    gs.glitchTimer = 0.08 + rng() * 0.07; // 80–150ms
    gs.glitchStrength = clamp(beatStrength, 0.6, 1);
    gs.slices = [];
    const sliceCount = 4 + Math.floor(rng() * 5);
    for (let i = 0; i < sliceCount; i += 1) {
      gs.slices.push({
        y: rng() * height,
        h: Math.max(2, height * (0.008 + rng() * 0.025)),
        dx: (rng() * 2 - 1) * width * 0.06 * gs.glitchStrength,
      });
    }
    gs.noiseBlocks = [];
    const blockCount = 3 + Math.floor(rng() * 6);
    for (let i = 0; i < blockCount; i += 1) {
      gs.noiseBlocks.push({
        x: rng() * width,
        y: rng() * height,
        w: width * (0.03 + rng() * 0.16),
        h: height * (0.006 + rng() * 0.022),
        alpha: 0.15 + rng() * 0.45,
      });
    }
  } else if (gs.glitchTimer > 0) {
    gs.glitchTimer = Math.max(0, gs.glitchTimer - dt);
  }

  // Hard snap in, smooth decay out on bass
  const targetScale = 1 + bass * 0.22;
  const easing = targetScale > gs.logoScale ? 0.72 : clamp(dt * 7.5, 0.06, 0.4);
  gs.logoScale += (targetScale - gs.logoScale) * easing;

  // High-contrast dark backdrop
  if (assets.background) {
    drawCoverImage(ctx, assets.background, width, height, 1.02);
    ctx.fillStyle = 'rgba(4, 5, 10, 0.76)';
    ctx.fillRect(0, 0, width, height);
  } else {
    ctx.fillStyle = '#05060b';
    ctx.fillRect(0, 0, width, height);
  }

  // Geometric crosshair / frame accents
  ctx.save();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
  ctx.lineWidth = 1;
  const pad = minDim * 0.06;
  const corner = minDim * 0.055;
  ctx.beginPath();
  // Top-left
  ctx.moveTo(pad, pad + corner);
  ctx.lineTo(pad, pad);
  ctx.lineTo(pad + corner, pad);
  // Top-right
  ctx.moveTo(width - pad - corner, pad);
  ctx.lineTo(width - pad, pad);
  ctx.lineTo(width - pad, pad + corner);
  // Bottom-left
  ctx.moveTo(pad, height - pad - corner);
  ctx.lineTo(pad, height - pad);
  ctx.lineTo(pad + corner, height - pad);
  // Bottom-right
  ctx.moveTo(width - pad - corner, height - pad);
  ctx.lineTo(width - pad, height - pad);
  ctx.lineTo(width - pad, height - pad - corner);
  ctx.stroke();
  ctx.restore();

  const logoRadius = minDim * 0.16 * gs.logoScale;
  const barBaseR = logoRadius * 1.15;
  const maxBarLen = minDim * 0.19;
  const isGlitching = gs.glitchTimer > 0;
  const rgbShift = isGlitching
    ? minDim * 0.022 * gs.glitchStrength * (config.shakeIntensity / 100 + 0.35)
    : 0;

  if (isGlitching) {
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    drawSharpRingBars(ctx, cx, cy, barBaseR, maxBarLen, spectrum, minDim, 'rgba(255,40,70,0.85)', -rgbShift, -rgbShift * 0.25);
    drawSharpRingBars(ctx, cx, cy, barBaseR, maxBarLen, spectrum, minDim, 'rgba(60,255,140,0.75)', 0, rgbShift * 0.2);
    drawSharpRingBars(ctx, cx, cy, barBaseR, maxBarLen, spectrum, minDim, 'rgba(0,220,255,0.9)', rgbShift, 0);
    ctx.restore();
  } else {
    drawSharpRingBars(ctx, cx, cy, barBaseR, maxBarLen, spectrum, minDim, rgba(primary, 0.92), 0, 0);
  }

  // Sharp bottom baseline equalizer strip
  const bottomBarCount = 32;
  const stripW = width * 0.78;
  const startX = (width - stripW) * 0.5;
  const cellW = stripW / bottomBarCount;
  const barW = Math.max(2, cellW * 0.62);
  const baseY = height * 0.885;
  const maxStripH = height * 0.08;
  ctx.fillStyle = rgba(primary, isGlitching ? 0.95 : 0.78);
  for (let i = 0; i < bottomBarCount; i += 1) {
    const val = clamp(spectrum[i * 2] ?? 0, 0, 1);
    const h = Math.max(2, val * maxStripH);
    const jx = isGlitching ? (rng() - 0.5) * cellW * 0.45 : 0;
    ctx.fillRect(startX + i * cellW + jx, baseY - h, barW, h);
  }

  // Center emblem with optional RGB split ring
  if (isGlitching) {
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    ctx.lineWidth = Math.max(2, minDim * 0.008);
    ctx.strokeStyle = 'rgba(255, 40, 70, 0.8)';
    ctx.beginPath();
    ctx.arc(cx - rgbShift * 0.7, cy, logoRadius, 0, TWO_PI);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(0, 240, 255, 0.85)';
    ctx.beginPath();
    ctx.arc(cx + rgbShift * 0.7, cy, logoRadius, 0, TWO_PI);
    ctx.stroke();
    ctx.restore();
  }

  renderLogoSafe(
    ctx,
    cx,
    cy,
    logoRadius,
    assets.logo,
    primary,
    time,
    energy,
    Math.max(2, minDim * 0.008)
  );

  // Horizontal slice displacements & noise blocks during glitch window
  if (isGlitching) {
    ctx.save();
    for (let i = 0; i < gs.slices.length; i += 1) {
      const sl = gs.slices[i];
      ctx.fillStyle =
        i % 2 === 0
          ? rgba(primary, 0.16 * gs.glitchStrength)
          : 'rgba(255, 255, 255, 0.11)';
      ctx.fillRect(sl.dx, sl.y, width, sl.h);
    }
    for (let i = 0; i < gs.noiseBlocks.length; i += 1) {
      const nb = gs.noiseBlocks[i];
      ctx.fillStyle =
        i % 3 === 0
          ? `rgba(255, 255, 255, ${(nb.alpha * 0.45).toFixed(3)})`
          : rgba(primary, nb.alpha * 0.35);
      ctx.fillRect(nb.x, nb.y, nb.w, nb.h);
    }
    ctx.restore();
  }

  // Occasional thin scanline flicker driven by seeded RNG
  if (rng() < 0.08 + treble * 0.14) {
    const scanY = rng() * height;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.fillRect(0, scanY, width, Math.max(1, height * 0.003));
  }

  drawVignette(ctx, width, height, 0.42);
  drawWatermark(ctx, s, primary);
}

// ---------------------------------------------------------------------------
// 5. Custom AI-Cloned .viz Template Renderer
// ---------------------------------------------------------------------------
interface CustomVizScratch {
  particles: Particle[];
  shakeX: number;
  shakeY: number;
  shakeRot: number;
  logoScale: number;
  spawnAccum: number;
  psInit: boolean;
  psOrbs: Array<{ x: number; y: number; vx: number; vy: number; size: number; glyph: number; phase: number }>;
}

function getCustomVizScratch(scratch: Record<string, unknown>): CustomVizScratch {
  if (!scratch.customViz) {
    scratch.customViz = {
      particles: createParticlePool(260),
      shakeX: 0,
      shakeY: 0,
      shakeRot: 0,
      logoScale: 1,
      spawnAccum: 0,
      psInit: false,
      psOrbs: [],
    } satisfies CustomVizScratch;
  }
  return scratch.customViz as CustomVizScratch;
}

function drawCustomOverlayLayer(
  ctx: CanvasRenderingContext2D,
  s: RenderState,
  roles: readonly string[],
  cx: number,
  cy: number,
  bass: number
): void {
  const cv = s.config.customViz;
  const map = s.assets.overlays;
  if (!cv || !map) {
    return;
  }
  const minDim = Math.min(s.width, s.height);

  for (let i = 0; i < cv.overlays.length; i += 1) {
    const ov = cv.overlays[i];
    if (!roles.includes(ov.role)) {
      continue;
    }
    const img = (ov.url ? map[ov.url] : undefined) ?? map[ov.filename];
    if (!img) {
      continue;
    }
    const srcW =
      'width' in img && typeof img.width === 'number' && img.width > 0 ? img.width : minDim;
    const srcH =
      'height' in img && typeof img.height === 'number' && img.height > 0 ? img.height : minDim;

    const pulse = ov.beatReactive ? 1 + bass * 0.14 : 1;
    let targetW = minDim * 0.72 * ov.scale * pulse;
    if (ov.role === 'frame' || ov.role === 'texture') {
      targetW = Math.max(s.width, s.height) * 0.92 * ov.scale * pulse;
    } else if (ov.role === 'corner_fx' || ov.role === 'floating_icon') {
      targetW = minDim * 0.3 * ov.scale * pulse;
    }
    const targetH = targetW * (srcH / srcW);

    const ox = ov.x * s.width;
    const oy = ov.y * s.height;
    const drawX = Number.isFinite(ox) ? ox : cx;
    const drawY = Number.isFinite(oy) ? oy : cy;

    ctx.save();
    ctx.globalAlpha = clamp(ov.opacity, 0.05, 1);
    ctx.globalCompositeOperation = ov.blendMode;
    ctx.drawImage(img, drawX - targetW * 0.5, drawY - targetH * 0.5, targetW, targetH);
    ctx.restore();
  }
}

function drawPhonkWingsSpectrum(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  width: number,
  minDim: number,
  bass: number,
  spectrum: Float32Array,
  primary: Rgb,
  secondary: Rgb,
  glow: Rgb,
  lineWidth: number,
  glowBlur: number,
  wingIntensity: number
): void {
  const halfSpan = width * 0.48;
  const maxAmp = minDim * 0.25 * clamp(wingIntensity, 0.2, 2.0);
  const sampleCount = 24;

  const traceWing = (dir: -1 | 1, signY: -1 | 1) => {
    const ptsX = new Float32Array(sampleCount + 1);
    const ptsY = new Float32Array(sampleCount + 1);
    for (let i = 0; i <= sampleCount; i += 1) {
      const t = i / sampleCount;
      const specIdx = Math.min(spectrum.length - 1, Math.floor(t * (spectrum.length * 0.7)));
      const val = clamp(spectrum[specIdx], 0, 1);
      // Iconic sweeping wing envelope tapering near center and far edge
      const envelope = Math.sin(Math.pow(t, 0.78) * Math.PI);
      const lift = (0.14 + val * 0.92 + bass * 0.24 * (1 - t * 0.6)) * envelope;
      ptsX[i] = cx + dir * (minDim * 0.09 + t * (halfSpan - minDim * 0.09));
      ptsY[i] = cy + signY * lift * maxAmp;
    }

    ctx.beginPath();
    ctx.moveTo(cx + dir * minDim * 0.09, cy);
    for (let i = 0; i < sampleCount; i += 1) {
      const mx = (ptsX[i] + ptsX[i + 1]) * 0.5;
      const my = (ptsY[i] + ptsY[i + 1]) * 0.5;
      ctx.quadraticCurveTo(ptsX[i], ptsY[i], mx, my);
    }
    ctx.lineTo(ptsX[sampleCount], cy);
  };

  for (const dir of [-1, 1] as const) {
    // Dark inner fill for crisp Avee contrast
    ctx.save();
    ctx.beginPath();
    traceWing(dir, -1);
    for (let i = sampleCount; i >= 0; i -= 1) {
      const t = i / sampleCount;
      const specIdx = Math.min(spectrum.length - 1, Math.floor(t * (spectrum.length * 0.7)));
      const val = clamp(spectrum[specIdx], 0, 1);
      const envelope = Math.sin(Math.pow(t, 0.78) * Math.PI);
      const lift = (0.14 + val * 0.92 + bass * 0.24 * (1 - t * 0.6)) * envelope;
      const x = cx + dir * (minDim * 0.09 + t * (halfSpan - minDim * 0.09));
      const y = cy + lift * maxAmp;
      ctx.lineTo(x, y);
    }
    ctx.closePath();
    const fillGrad = ctx.createLinearGradient(cx, cy - maxAmp, cx, cy + maxAmp);
    fillGrad.addColorStop(0, rgba(secondary, 0.32));
    fillGrad.addColorStop(0.5, 'rgba(6, 3, 14, 0.72)');
    fillGrad.addColorStop(1, rgba(secondary, 0.32));
    ctx.fillStyle = fillGrad;
    ctx.fill();
    ctx.restore();

    for (const signY of [-1, 1] as const) {
      // Outer neon glow stroke
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      traceWing(dir, signY);
      ctx.strokeStyle = rgba(primary, 0.92);
      ctx.lineWidth = lineWidth;
      ctx.shadowColor = rgba(glow, 0.95);
      ctx.shadowBlur = glowBlur;
      ctx.stroke();

      // Crisp bright white inner core
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.95)';
      ctx.lineWidth = Math.max(1.5, lineWidth * 0.28);
      ctx.shadowColor = 'rgba(255, 255, 255, 0.9)';
      ctx.shadowBlur = Math.max(3, glowBlur * 0.3);
      ctx.stroke();
      ctx.restore();
    }
  }
}

function drawPlaystationOrbs(
  ctx: CanvasRenderingContext2D,
  cs: CustomVizScratch,
  width: number,
  height: number,
  dt: number,
  time: number,
  bass: number,
  glow: Rgb,
  rng: () => number
): void {
  const minDim = Math.min(width, height);
  if (!cs.psInit) {
    cs.psOrbs = [];
    for (let i = 0; i < 8; i += 1) {
      cs.psOrbs.push({
        x: (0.1 + rng() * 0.8) * width,
        y: (0.1 + rng() * 0.8) * height,
        vx: (rng() - 0.5) * width * 0.03,
        vy: -height * (0.012 + rng() * 0.025),
        size: minDim * (0.024 + rng() * 0.024),
        glyph: i % 4,
        phase: rng() * TWO_PI,
      });
    }
    cs.psInit = true;
  }

  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  for (let i = 0; i < cs.psOrbs.length; i += 1) {
    const o = cs.psOrbs[i];
    o.x += (o.vx + Math.sin(time * 0.9 + o.phase) * minDim * 0.01) * dt;
    o.y += o.vy * dt;
    if (o.y < -o.size * 2) {
      o.y = height + o.size * 1.5;
      o.x = (0.1 + rng() * 0.8) * width;
    }
    const pulse = 1 + bass * 0.22;
    const r = o.size * pulse;
    const grad = ctx.createRadialGradient(o.x, o.y, r * 0.1, o.x, o.y, r);
    grad.addColorStop(0, rgba(glow, 0.36));
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(o.x, o.y, r, 0, TWO_PI);
    ctx.fill();

    // Subtle geometric symbol inside orb
    ctx.strokeStyle = 'rgba(255,255,255,0.45)';
    ctx.lineWidth = Math.max(1.2, r * 0.09);
    const s = r * 0.36;
    ctx.beginPath();
    if (o.glyph === 0) {
      ctx.arc(o.x, o.y, s, 0, TWO_PI);
    } else if (o.glyph === 1) {
      ctx.moveTo(o.x, o.y - s);
      ctx.lineTo(o.x + s, o.y + s * 0.85);
      ctx.lineTo(o.x - s, o.y + s * 0.85);
      ctx.closePath();
    } else if (o.glyph === 2) {
      ctx.rect(o.x - s * 0.85, o.y - s * 0.85, s * 1.7, s * 1.7);
    } else {
      ctx.moveTo(o.x - s * 0.8, o.y - s * 0.8);
      ctx.lineTo(o.x + s * 0.8, o.y + s * 0.8);
      ctx.moveTo(o.x + s * 0.8, o.y - s * 0.8);
      ctx.lineTo(o.x - s * 0.8, o.y + s * 0.8);
    }
    ctx.stroke();
  }
  ctx.restore();
}

function renderCustomViz(ctx: CanvasRenderingContext2D, s: RenderState): void {
  const { width, height, dt, time, bass, treble, energy, beat, beatStrength, spectrum, config, assets, rng } = s;
  const cv = config.customViz;
  if (!cv) {
    renderPhonk(ctx, s);
    return;
  }

  const minDim = Math.min(width, height);
  const cx = width * 0.5;
  const cy = height * 0.46;
  const primary = hexToRgb(config.primaryColor || '#c084fc');
  const secondary = hexToRgb(config.secondaryColor || '#7e22ce');
  const glow = hexToRgb(config.glowColor || '#a855f7');
  const bgTint = hexToRgb(cv.bgTintColor || '#6b21a8');
  const cs = getCustomVizScratch(s.scratch);

  const shakeAmount = (config.shakeIntensity / 100) * (cv.effects.bassShake / 100 + 0.35);
  const shakeScale = clamp(shakeAmount, 0, 1.2) * (minDim / 1080) * 24;
  if (beat) {
    const kick = clamp(0.4 + beatStrength * 0.75, 0.35, 1.15);
    cs.shakeX = (rng() * 2 - 1) * shakeScale * kick;
    cs.shakeY = (rng() * 2 - 1) * shakeScale * kick;
    cs.shakeRot = (rng() * 2 - 1) * 0.012 * clamp(shakeAmount, 0, 1) * kick;
  }
  const decay = Math.exp(-dt * 12);
  cs.shakeX *= decay;
  cs.shakeY *= decay;
  cs.shakeRot *= decay;

  const targetScale = 1 + bass * 0.16;
  cs.logoScale += (targetScale - cs.logoScale) * clamp(dt * 15, 0.1, 1);

  ctx.save();
  ctx.translate(width * 0.5 + cs.shakeX, height * 0.5 + cs.shakeY);
  ctx.rotate(cs.shakeRot);
  ctx.translate(-width * 0.5, -height * 0.5);

  // 1. Background with optional grayscale + tint color multiply/screen
  const bgSource =
    (cv.bgGrayscaleTint ? assets.grayBackground : undefined) ??
    assets.rawBackground ??
    assets.background;
  const bgScale = 1.05 + bass * 0.06;

  if (bgSource) {
    drawCoverImage(ctx, bgSource, width, height, bgScale);
    if (cv.bgGrayscaleTint) {
      ctx.save();
      ctx.globalCompositeOperation = 'multiply';
      ctx.fillStyle = rgba(bgTint, 0.72);
      ctx.fillRect(-width * 0.1, -height * 0.1, width * 1.2, height * 1.2);
      ctx.restore();

      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      ctx.fillStyle = rgba(bgTint, 0.16 + bass * 0.12);
      ctx.fillRect(-width * 0.1, -height * 0.1, width * 1.2, height * 1.2);
      ctx.restore();
    }
    ctx.fillStyle = 'rgba(5, 3, 12, 0.42)';
    ctx.fillRect(-width * 0.1, -height * 0.1, width * 1.2, height * 1.2);
  } else {
    const bg = ctx.createRadialGradient(cx, cy, minDim * 0.06, cx, cy, Math.hypot(width, height) * 0.68);
    bg.addColorStop(0, rgba(mixRgb(bgTint, glow, 0.35), 0.36 + bass * 0.14));
    bg.addColorStop(0.55, '#0b0616');
    bg.addColorStop(1, '#040208');
    ctx.fillStyle = bg;
    ctx.fillRect(-width * 0.1, -height * 0.1, width * 1.2, height * 1.2);
  }

  // 2. Back overlay layers (texture, frame)
  drawCustomOverlayLayer(ctx, s, ['texture', 'frame'], cx, cy, bass);

  // 3. Particle systems (sparks | orbs | embers | none)
  if (cv.effects.particleType !== 'none') {
    const densityRatio = clamp(
      (config.particleDensity * 0.6 + cv.effects.particleDensity * 0.4) / 100,
      0,
      1
    );
    const maxActive = Math.round(densityRatio * 170);
    const spawnRate = densityRatio * (18 + bass * 38);
    cs.spawnAccum += dt * spawnRate;

    let activeCount = 0;
    for (let i = 0; i < cs.particles.length; i += 1) {
      if (cs.particles[i].active) activeCount += 1;
    }
    while (cs.spawnAccum >= 1 && activeCount < maxActive) {
      if (cv.effects.particleType === 'orbs') {
        spawnStardustParticle(cs.particles, width, height, rng, true);
      } else {
        spawnEmberParticle(cs.particles, width, height, bass, rng);
      }
      cs.spawnAccum -= 1;
      activeCount += 1;
    }
    cs.spawnAccum = Math.min(cs.spawnAccum, 4);

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < cs.particles.length; i += 1) {
      const p = cs.particles[i];
      if (!p.active) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        continue;
      }
      p.x += (p.vx + Math.sin(time * 2.2 + p.phase) * minDim * 0.025) * dt;
      p.y += p.vy * dt;
      const t = p.life / p.maxLife;
      const col =
        cv.effects.particleType === 'embers'
          ? mixRgb({ r: 255, g: 77, b: 0 }, { r: 255, g: 224, b: 96 }, p.hueMix)
          : mixRgb(primary, { r: 255, g: 255, b: 255 }, p.hueMix * 0.65);

      if (cv.effects.particleType === 'sparks') {
        ctx.strokeStyle = rgba(col, t * 0.9);
        ctx.lineWidth = Math.max(1.2, p.size * 0.55);
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - p.vx * 0.04, p.y - p.vy * 0.045);
        ctx.stroke();
      } else if (cv.effects.particleType === 'orbs') {
        const orbR = Math.max(1.5, p.size * (1.2 + Math.sin(time * 2.5 + p.phase) * 0.35));
        const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, orbR * 2.1);
        g.addColorStop(0, rgba(col, t * 0.55));
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(p.x, p.y, orbR * 2.1, 0, TWO_PI);
        ctx.fill();
      } else {
        ctx.fillStyle = rgba(col, t * 0.85);
        ctx.beginPath();
        ctx.arc(p.x, p.y, Math.max(0.6, p.size * t), 0, TWO_PI);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  // Optional PlayStation-style floating orbs
  if (cv.effects.showPlaystationOrbs) {
    drawPlaystationOrbs(ctx, cs, width, height, dt, time, bass, glow, rng);
  }

  // 4. Ring glow overlay layer behind spectrum
  drawCustomOverlayLayer(ctx, s, ['ring_glow'], cx, cy, bass);

  // 5. Spectrum Renderer (4 styles)
  const scaledLineW = Math.max(2, (cv.spectrumConfig.lineWidth / 1080) * minDim);
  const scaledGlow = Math.max(4, (cv.spectrumConfig.glowIntensity / 1080) * minDim * 1.4);
  const logoRadius = minDim * 0.162 * cs.logoScale;

  if (cv.spectrumStyle === 'phonk-wings') {
    drawPhonkWingsSpectrum(
      ctx,
      cx,
      cy,
      width,
      minDim,
      bass,
      spectrum,
      primary,
      secondary,
      glow,
      scaledLineW,
      scaledGlow,
      cv.spectrumConfig.wingIntensity
    );
  } else if (cv.spectrumStyle === 'neon-ring') {
    const waveBase = logoRadius * 1.24;
    const waveAmp = minDim * (0.14 + bass * 0.08) * cv.spectrumConfig.wingIntensity;
    ctx.save();
    traceClosedSmoothWaveform(ctx, cx, cy, waveBase, waveAmp, spectrum, time * 0.18);
    ctx.strokeStyle = rgba(primary, 0.96);
    ctx.lineWidth = Math.max(2, scaledLineW * 0.72);
    ctx.shadowColor = rgba(glow, 0.92);
    ctx.shadowBlur = scaledGlow;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.lineWidth = Math.max(1.2, scaledLineW * 0.22);
    ctx.stroke();
    ctx.restore();
  } else if (cv.spectrumStyle === 'dual-bars') {
    const barCount = Math.max(16, Math.min(96, cv.spectrumConfig.barCount));
    const stripW = width * 0.84;
    const startX = (width - stripW) * 0.5;
    const cellW = stripW / barCount;
    const barW = Math.max(2, cellW * 0.58);
    const maxLen = minDim * 0.18 * cv.spectrumConfig.wingIntensity;
    ctx.save();
    ctx.shadowColor = rgba(glow, 0.9);
    ctx.shadowBlur = scaledGlow * 0.8;
    for (let i = 0; i < barCount; i += 1) {
      const mirrorIdx =
        cv.spectrumConfig.mirrored
          ? i < barCount / 2
            ? Math.floor(((barCount / 2 - 1 - i) / (barCount / 2)) * (spectrum.length - 1))
            : Math.floor(((i - barCount / 2) / (barCount / 2)) * (spectrum.length - 1))
          : Math.floor((i / (barCount - 1)) * (spectrum.length - 1));
      const val = clamp(spectrum[Math.max(0, Math.min(spectrum.length - 1, mirrorIdx))], 0, 1);
      const len = minDim * 0.015 + val * maxLen * (0.85 + bass * 0.3);
      const grad = ctx.createLinearGradient(0, cy - len, 0, cy + len);
      grad.addColorStop(0, rgba(primary, 0.96));
      grad.addColorStop(0.5, rgba(secondary, 0.9));
      grad.addColorStop(1, rgba(primary, 0.96));
      ctx.fillStyle = grad;
      ctx.fillRect(startX + i * cellW, cy - len, barW, len * 2);
    }
    ctx.restore();
  } else {
    // mirror-wave
    const samples = 48;
    const startX = width * 0.05;
    const spanW = width * 0.9;
    const maxAmp = minDim * 0.2 * cv.spectrumConfig.wingIntensity;
    ctx.save();
    ctx.beginPath();
    for (let i = 0; i <= samples; i += 1) {
      const t = i / samples;
      const specPos = Math.abs(t - 0.5) * 2;
      const val = clamp(spectrum[Math.floor(specPos * (spectrum.length - 1))] ?? 0, 0, 1);
      const env = Math.sin(t * Math.PI);
      const x = startX + t * spanW;
      const y = cy - (0.04 + val) * maxAmp * env;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    for (let i = samples; i >= 0; i -= 1) {
      const t = i / samples;
      const specPos = Math.abs(t - 0.5) * 2;
      const val = clamp(spectrum[Math.floor(specPos * (spectrum.length - 1))] ?? 0, 0, 1);
      const env = Math.sin(t * Math.PI);
      const x = startX + t * spanW;
      const y = cy + (0.04 + val) * maxAmp * env;
      ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fillStyle = rgba(secondary, 0.28);
    ctx.fill();
    ctx.strokeStyle = rgba(primary, 0.95);
    ctx.lineWidth = Math.max(2, scaledLineW * 0.72);
    ctx.shadowColor = rgba(glow, 0.95);
    ctx.shadowBlur = scaledGlow;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.lineWidth = Math.max(1.2, scaledLineW * 0.22);
    ctx.stroke();
    ctx.restore();
  }

  // Optional inner pulsing ring
  if (cv.spectrumConfig.hasInnerRing) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, logoRadius * 1.13, 0, TWO_PI);
    ctx.strokeStyle = rgba(primary, 0.5 + treble * 0.35);
    ctx.lineWidth = Math.max(1.5, minDim * 0.005);
    ctx.shadowColor = rgba(glow, 0.85);
    ctx.shadowBlur = Math.max(6, scaledGlow * 0.55);
    ctx.stroke();
    ctx.restore();
  }

  // 6. Center circular glossy frame with extracted logo
  const halo = ctx.createRadialGradient(cx, cy, logoRadius * 0.7, cx, cy, logoRadius * 1.9);
  halo.addColorStop(0, rgba(glow, 0.45 + bass * 0.22));
  halo.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(cx, cy, logoRadius * 1.9, 0, TWO_PI);
  ctx.fill();

  renderLogoSafe(
    ctx,
    cx,
    cy,
    logoRadius,
    assets.logo,
    primary,
    time,
    energy,
    Math.max(2.5, minDim * 0.009)
  );

  // Glossy specular sheen over top half of center logo
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, logoRadius * 0.96, 0, TWO_PI);
  ctx.clip();
  const sheen = ctx.createLinearGradient(cx, cy - logoRadius, cx, cy + logoRadius * 0.25);
  sheen.addColorStop(0, 'rgba(255, 255, 255, 0.26)');
  sheen.addColorStop(0.55, 'rgba(255, 255, 255, 0.04)');
  sheen.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = sheen;
  ctx.beginPath();
  ctx.ellipse(cx, cy - logoRadius * 0.35, logoRadius * 0.95, logoRadius * 0.65, 0, 0, TWO_PI);
  ctx.fill();
  ctx.restore();

  // 7. Foreground overlay layers (corner_fx, floating_icon)
  drawCustomOverlayLayer(ctx, s, ['corner_fx', 'floating_icon'], cx, cy, bass);

  ctx.restore();

  drawVignette(ctx, width, height, 0.5);
  drawWatermark(ctx, s, glow);
}

export const TEMPLATES: Record<TemplateId, TemplateDefinition> = {
  phonk: {
    id: 'phonk',
    name: 'Phonk Bass Shake',
    description: 'Beat camera shake, radial bars & rising embers',
    accentHex: '#ff4d00',
    render: renderPhonk,
  },
  cyber: {
    id: 'cyber',
    name: 'Cyber Neon Ring',
    description: 'Dual rotating rings, smooth wave & stardust',
    accentHex: '#00f0ff',
    render: renderCyber,
  },
  inferno: {
    id: 'inferno',
    name: 'Inferno Ring',
    description: '96 fiery mirrored bars & beat shockwaves',
    accentHex: '#ff6a00',
    render: renderInferno,
  },
  glitch: {
    id: 'glitch',
    name: 'Glitch Pulse',
    description: 'RGB split hits, sharp bars & slice flicker',
    accentHex: '#8b5cf6',
    render: renderGlitch,
  },
  'custom-viz': {
    id: 'custom-viz',
    name: 'Custom .viz Clone',
    description: 'AI-replicated Avee Player template',
    accentHex: '#a855f7',
    render: renderCustomViz,
  },
};

export const TEMPLATE_LIST: readonly TemplateDefinition[] = [
  TEMPLATES.phonk,
  TEMPLATES.cyber,
  TEMPLATES.inferno,
  TEMPLATES.glitch,
];
