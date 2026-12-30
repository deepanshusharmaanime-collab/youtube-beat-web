import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { createClient } from '@supabase/supabase-js';
import { google } from 'googleapis';
import puppeteer from 'puppeteer';

const {
  SUPABASE_URL,
  SUPABASE_SERVICE_ROLE_KEY,
  DRIVE_QUEUE_FOLDER_ID,
  DRIVE_DONE_FOLDER_ID,
  GOOGLE_CLIENT_ID,
  GOOGLE_CLIENT_SECRET,
  GOOGLE_REFRESH_TOKEN,
  YOUTUBE_PRIVACY = 'public',
} = process.env;

const FPS = 30;
const TMP_DIR = '/tmp/autobeat';
fs.mkdirSync(TMP_DIR, { recursive: true });

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

const oauth2Client = new google.auth.OAuth2(
  GOOGLE_CLIENT_ID,
  GOOGLE_CLIENT_SECRET,
  'https://developers.google.com/oauthplayground'
);
oauth2Client.setCredentials({ refresh_token: GOOGLE_REFRESH_TOKEN });

const drive = google.drive({ version: 'v3', auth: oauth2Client });
const youtube = google.youtube({ version: 'v3', auth: oauth2Client });

function normalizeConfig(raw = {}) {
  const aspect = String(raw.aspectRatio || raw.format || raw.ratio || '9:16');
  const isLandscape = aspect.includes('16:9');
  return {
    templateId: raw.templateId || raw.template || raw.activeTemplate || 'phonk-wings',
    aspectRatio: isLandscape ? '16:9' : '9:16',
    width: isLandscape ? 1920 : 1080,
    height: isLandscape ? 1080 : 1920,
    primaryColor: raw.primaryColor || raw.accentColor || raw.colors?.primary || '#c084fc',
    secondaryColor: raw.secondaryColor || raw.colors?.secondary || '#7e22ce',
    glowColor: raw.glowColor || raw.colors?.glow || '#a855f7',
    bgUrl: raw.backgroundUrl || raw.bgUrl || raw.backgroundImage || raw.assets?.background || '',
    logoUrl: raw.logoUrl || raw.centerLogoUrl || raw.logoImage || raw.assets?.logo || '',
    channelName: raw.channelName || raw.brandName || raw.subtitle || 'Nyxora Beats',
    sensitivity: Number(raw.sensitivity ?? raw.bassSensitivity ?? 1.35),
    bassBoost: raw.bassBoost !== false, // default ON
    bassGainDb: Number(raw.bassGainDb ?? 7), // +7 dB punchy Phonk bass
    descriptionFooter:
      raw.youtubeDescription ||
      raw.description ||
      'Auto-rendered with AutoBeat Studio.\n#phonk #visualizer #music #bass',
  };
}

async function fetchAsDataUrl(url) {
  if (!url) return '';
  if (url.startsWith('data:')) return url;
  try {
    const res = await fetch(url);
    if (!res.ok) return '';
    const type = res.headers.get('content-type') || 'image/png';
    const buf = Buffer.from(await res.arrayBuffer());
    return `data:${type};base64,${buf.toString('base64')}`;
  } catch {
    return '';
  }
}

async function getNextAudioFile() {
  const res = await drive.files.list({
    q: `'${DRIVE_QUEUE_FOLDER_ID}' in parents and trashed = false and (mimeType contains 'audio/' or name contains '.mp3' or name contains '.wav' or name contains '.m4a')`,
    orderBy: 'createdTime asc',
    pageSize: 5,
    fields: 'files(id, name, mimeType)',
  });
  return res.data.files?.[0] || null;
}

async function downloadDriveFile(fileId, destPath) {
  const dest = fs.createWriteStream(destPath);
  const res = await drive.files.get({ fileId, alt: 'media' }, { responseType: 'stream' });
  await new Promise((resolve, reject) => {
    res.data.pipe(dest);
    dest.on('finish', resolve);
    dest.on('error', reject);
    res.data.on('error', reject);
  });
}

function processAudio(inputPath, outputPath, cfg) {
  if (!cfg.bassBoost) {
    fs.copyFileSync(inputPath, outputPath);
    return;
  }
  const gain = Math.max(0, Math.min(14, cfg.bassGainDb || 7));
  console.log(`Applying Phonk Bass Boost (+${gain} dB)...`);
  execFileSync('ffmpeg', [
    '-y',
    '-i', inputPath,
    '-af', `bass=g=${gain}:f=100:w=0.6,alimiter=limit=0.95`,
    '-c:a', 'aac',
    '-b:a', '192k',
    outputPath,
  ], { stdio: 'ignore' });
}

function getAudioDuration(filePath) {
  const out = execFileSync('ffprobe', [
    '-v', 'error',
    '-show_entries', 'format=duration',
    '-of', 'default=noprint_wrappers=1:nokey=1',
    filePath,
  ]).toString().trim();
  const dur = parseFloat(out);
  if (!Number.isFinite(dur) || dur <= 0) throw new Error('Audio duration read nahi ho payi');
  return dur;
}

function decodePcmSamples(audioPath) {
  const pcmPath = path.join(TMP_DIR, 'audio.pcm');
  execFileSync('ffmpeg', [
    '-y', '-i', audioPath,
    '-ac', '1', '-ar', '44100',
    '-f', 'f32le', pcmPath,
  ], { stdio: 'ignore' });
  const buf = fs.readFileSync(pcmPath);
  const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  return new Float32Array(ab);
}

function computeSpectrum(samples, offset, fftSize = 2048, numBars = 48, sensitivity = 1.35) {
  const re = new Float32Array(fftSize);
  const im = new Float32Array(fftSize);
  for (let i = 0; i < fftSize; i++) {
    const idx = offset + i;
    const s = idx >= 0 && idx < samples.length ? samples[idx] : 0;
    const w = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (fftSize - 1)));
    re[i] = s * w;
  }
  for (let i = 1, j = 0; i < fftSize; i++) {
    let bit = fftSize >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= fftSize; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wlenRe = Math.cos(ang);
    const wlenIm = Math.sin(ang);
    for (let i = 0; i < fftSize; i += len) {
      let wRe = 1, wIm = 0;
      for (let j = 0; j < len / 2; j++) {
        const uRe = re[i + j], uIm = im[i + j];
        const vRe = re[i + j + len / 2] * wRe - im[i + j + len / 2] * wIm;
        const vIm = re[i + j + len / 2] * wIm + im[i + j + len / 2] * wRe;
        re[i + j] = uRe + vRe;
        im[i + j] = uIm + vIm;
        re[i + j + len / 2] = uRe - vRe;
        im[i + j + len / 2] = uIm - vIm;
        const nextRe = wRe * wlenRe - wIm * wlenIm;
        wIm = wRe * wlenIm + wIm * wlenRe;
        wRe = nextRe;
      }
    }
  }
  const half = fftSize / 2;
  const bars = new Array(numBars).fill(0);
  const minBin = 2;
  const maxBin = Math.floor((12000 / 44100) * fftSize);
  for (let b = 0; b < numBars; b++) {
    const start = Math.floor(minBin * Math.pow(maxBin / minBin, b / numBars));
    const end = Math.max(start + 1, Math.floor(minBin * Math.pow(maxBin / minBin, (b + 1) / numBars)));
    let sum = 0;
    for (let k = start; k < end && k < half; k++) {
      sum += Math.hypot(re[k], im[k]) / (fftSize * 0.25);
    }
    const avg = sum / Math.max(1, end - start);
    bars[b] = Math.min(1, Math.pow(avg * 2.4 * sensitivity, 0.72));
  }
  let bass = 0;
  for (let b = 0; b < 6; b++) bass += bars[b];
  bass = Math.min(1, bass / 6);
  return { bars, bass };
}

function buildHtml(cfg, trackTitle, bgDataUrl, logoDataUrl) {
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { background: #090312; overflow: hidden; }
  canvas { display: block; }
</style>
</head>
<body>
<canvas id="c" width="${cfg.width}" height="${cfg.height}"></canvas>
<script>
const CFG = ${JSON.stringify(cfg)};
const TRACK_TITLE = ${JSON.stringify(trackTitle)};
const BG_SRC = ${JSON.stringify(bgDataUrl)};
const LOGO_SRC = ${JSON.stringify(logoDataUrl)};

const canvas = document.getElementById('c');
const ctx = canvas.getContext('2d');
const W = CFG.width, H = CFG.height;
const cx = W / 2, cy = H * 0.46;
const minDim = Math.min(W, H);

let bgImg = null, logoImg = null;

const sparks = Array.from({ length: 42 }, () => ({
  x: Math.random() * W,
  y: Math.random() * H,
  len: 8 + Math.random() * 18,
  vx: (Math.random() - 0.5) * 1.6,
  vy: -1.2 - Math.random() * 2.6,
  a: 0.35 + Math.random() * 0.65,
}));

const orbs = [
  { dx: -0.28, dy: 0.21, shape: 'triangle', phase: 0.0, size: 0.044, bright: 1.0 },
  { dx: -0.11, dy: 0.17, shape: 'circle',   phase: 1.1, size: 0.042, bright: 0.65 },
  { dx:  0.11, dy: 0.17, shape: 'plus',     phase: 2.2, size: 0.043, bright: 1.0 },
  { dx:  0.29, dy: 0.20, shape: 'diamond',  phase: 3.1, size: 0.042, bright: 0.60 },
  { dx: -0.24, dy: 0.31, shape: 'diamond',  phase: 1.7, size: 0.040, bright: 0.65 },
  { dx: -0.09, dy: 0.29, shape: 'plus',     phase: 0.6, size: 0.045, bright: 1.0 },
  { dx:  0.13, dy: 0.29, shape: 'circle',   phase: 2.8, size: 0.042, bright: 0.70 },
  { dx:  0.29, dy: 0.29, shape: 'triangle', phase: 4.0, size: 0.043, bright: 0.95 },
];

function loadImage(src) {
  return new Promise((resolve) => {
    if (!src) return resolve(null);
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

window.initAssets = async () => {
  bgImg = await loadImage(BG_SRC);
  logoImg = await loadImage(LOGO_SRC);
};

function drawOrb(x, y, r, shape, glowAlpha) {
  ctx.save();
  ctx.translate(x, y);
  const halo = ctx.createRadialGradient(0, 0, r * 0.2, 0, 0, r * 1.9);
  halo.addColorStop(0, 'rgba(232, 121, 249, ' + (0.65 * glowAlpha) + ')');
  halo.addColorStop(0.5, 'rgba(168, 85, 247, ' + (0.35 * glowAlpha) + ')');
  halo.addColorStop(1, 'rgba(168, 85, 247, 0)');
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(0, 0, r * 1.9, 0, Math.PI * 2);
  ctx.fill();

  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(233, 213, 255, ' + (0.85 * glowAlpha) + ')';
  ctx.shadowBlur = 24;
  ctx.shadowColor = CFG.glowColor;
  ctx.fill();

  ctx.shadowBlur = 0;
  ctx.strokeStyle = '#3b0764';
  ctx.lineWidth = Math.max(3, r * 0.14);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const s = r * 0.48;

  ctx.beginPath();
  if (shape === 'triangle') {
    ctx.moveTo(-s, -s * 0.65); ctx.lineTo(s, -s * 0.65); ctx.lineTo(0, s * 0.95); ctx.closePath();
  } else if (shape === 'circle') {
    ctx.arc(0, 0, s * 0.85, 0, Math.PI * 2);
  } else if (shape === 'diamond') {
    ctx.moveTo(0, -s); ctx.lineTo(s, 0); ctx.lineTo(0, s); ctx.lineTo(-s, 0); ctx.closePath();
  } else {
    ctx.moveTo(-s, 0); ctx.lineTo(s, 0); ctx.moveTo(0, -s); ctx.lineTo(0, s);
  }
  ctx.stroke();
  ctx.restore();
}

function drawSmoothClosedCurve(points) {
  const n = points.length;
  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    const p0 = points[i];
    const p1 = points[(i + 1) % n];
    const mx = (p0.x + p1.x) / 2;
    const my = (p0.y + p1.y) / 2;
    if (i === 0) {
      const prev = points[n - 1];
      ctx.moveTo((prev.x + p0.x) / 2, (prev.y + p0.y) / 2);
    }
    ctx.quadraticCurveTo(p0.x, p0.y, mx, my);
  }
  ctx.closePath();
}

function drawBackground(bass, t) {
  ctx.fillStyle = '#090312';
  ctx.fillRect(0, 0, W, H);
  if (bgImg) {
    const scale = Math.max(W / bgImg.width, H / bgImg.height) * (1.04 + bass * 0.07);
    const dw = bgImg.width * scale;
    const dh = bgImg.height * scale;
    const shakeX = Math.sin(t * 32) * bass * 10;
    const shakeY = Math.cos(t * 27) * bass * 10;
    ctx.save();
    ctx.filter = 'grayscale(100%) contrast(1.15) brightness(0.62)';
    ctx.drawImage(bgImg, (W - dw) / 2 + shakeX, (H - dh) / 2 + shakeY, dw, dh);
    ctx.restore();

    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    ctx.fillStyle = CFG.secondaryColor;
    ctx.fillRect(0, 0, W, H);
    ctx.globalCompositeOperation = 'screen';
    ctx.fillStyle = 'rgba(126, 34, 206, 0.25)';
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
  } else {
    const grad = ctx.createRadialGradient(cx, cy * 0.8, minDim * 0.05, cx, cy, Math.max(W, H) * 0.75);
    grad.addColorStop(0, CFG.secondaryColor);
    grad.addColorStop(0.5, '#1e0b36');
    grad.addColorStop(1, '#07020e');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);
  }

  const vig = ctx.createRadialGradient(cx, cy, minDim * 0.2, cx, cy, Math.max(W, H) * 0.72);
  vig.addColorStop(0, 'rgba(12, 4, 24, 0.08)');
  vig.addColorStop(1, 'rgba(5, 2, 12, 0.84)');
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, W, H);
}

function drawSparks(bass) {
  for (const p of sparks) {
    p.x += p.vx * (1 + bass * 4);
    p.y += p.vy * (1 + bass * 5);
    if (p.y < -30) { p.y = H + 20; p.x = Math.random() * W; }
    if (p.x < -30) p.x = W + 20;
    if (p.x > W + 30) p.x = -20;

    ctx.save();
    ctx.strokeStyle = '#f5d0fe';
    ctx.shadowBlur = 14;
    ctx.shadowColor = CFG.glowColor;
    ctx.lineWidth = 3.5;
    ctx.lineCap = 'round';
    ctx.globalAlpha = p.a * (0.5 + bass * 0.5);
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
    ctx.lineTo(p.x + p.vx * 3, p.y + p.len);
    ctx.stroke();
    ctx.restore();
  }
}

function drawCenterLogo(logoR) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, logoR, 0, Math.PI * 2);
  ctx.closePath();
  ctx.fillStyle = '#06020c';
  ctx.fill();

  if (logoImg) {
    ctx.save();
    ctx.clip();
    const s = Math.max((logoR * 2) / logoImg.width, (logoR * 2) / logoImg.height);
    ctx.drawImage(logoImg, cx - (logoImg.width * s) / 2, cy - (logoImg.height * s) / 2, logoImg.width * s, logoImg.height * s);
    ctx.restore();
  } else {
    ctx.fillStyle = CFG.primaryColor;
    ctx.shadowBlur = 22;
    ctx.shadowColor = CFG.glowColor;
    ctx.font = '900 ' + Math.round(logoR * 0.34) + 'px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(CFG.channelName.slice(0, 10).toUpperCase(), cx, cy);
  }

  ctx.beginPath();
  ctx.arc(cx, cy, logoR, 0, Math.PI * 2);
  ctx.lineWidth = 5;
  ctx.strokeStyle = '#e9d5ff';
  ctx.shadowBlur = 20;
  ctx.shadowColor = CFG.glowColor;
  ctx.stroke();
  ctx.restore();
}

function drawPhonkWings(bars, bass, t) {
  for (let i = 0; i < orbs.length; i++) {
    const o = orbs[i];
    const barVal = bars[(i * 4) % bars.length];
    const floatY = Math.sin(t * 2.4 + o.phase) * (minDim * 0.012);
    const ox = cx + o.dx * minDim;
    const oy = cy + o.dy * minDim + floatY;
    const r = minDim * o.size * (0.92 + bass * 0.22 + barVal * 0.14);
    drawOrb(ox, oy, r, o.shape, o.bright * (0.78 + bass * 0.22));
  }

  const baseR = minDim * (0.245 + bass * 0.025);
  const halfPts = 36;
  const outerPts = [], innerPts = [];
  for (let side = 0; side < 2; side++) {
    for (let i = 0; i < halfPts; i++) {
      const idx = side === 0 ? i : halfPts - 1 - i;
      const u = idx / (halfPts - 1);
      const angle = side === 0 ? -Math.PI / 2 + u * Math.PI : Math.PI / 2 + (1 - u) * Math.PI;
      const wingEnv = Math.pow(Math.sin(Math.pow(u, 0.72) * Math.PI), 1.45);
      const earBoost = Math.exp(-Math.pow((u - 0.28) / 0.18, 2)) * 1.15;
      const barIndex = Math.min(bars.length - 1, Math.floor(u * (bars.length * 0.85)));
      const audioVal = bars[barIndex];
      const flare = minDim * (0.015 + (wingEnv * 0.21 + earBoost * 0.17) * (0.42 + audioVal * 0.78 + bass * 0.35));
      outerPts.push({ x: cx + Math.cos(angle) * (baseR + flare), y: cy + Math.sin(angle) * (baseR + flare) });
      innerPts.push({ x: cx + Math.cos(angle) * (baseR + flare * 0.78), y: cy + Math.sin(angle) * (baseR + flare * 0.78) });
    }
  }

  ctx.save();
  drawSmoothClosedCurve(outerPts);
  ctx.fillStyle = 'rgba(7, 2, 14, 0.88)';
  ctx.shadowBlur = 45;
  ctx.shadowColor = CFG.glowColor;
  ctx.fill();

  ctx.lineWidth = minDim * 0.024;
  ctx.strokeStyle = CFG.glowColor;
  ctx.shadowBlur = 38;
  ctx.shadowColor = CFG.primaryColor;
  ctx.stroke();

  ctx.lineWidth = minDim * 0.010;
  ctx.strokeStyle = '#fdf4ff';
  ctx.shadowBlur = 14;
  ctx.shadowColor = CFG.primaryColor;
  ctx.stroke();

  drawSmoothClosedCurve(innerPts);
  ctx.lineWidth = minDim * 0.0045;
  ctx.strokeStyle = 'rgba(233, 213, 255, 0.72)';
  ctx.shadowBlur = 12;
  ctx.shadowColor = CFG.glowColor;
  ctx.stroke();
  ctx.restore();

  drawCenterLogo(baseR * 0.94);
}

function drawNeonRing(bars, bass) {
  const baseR = minDim * (0.21 + bass * 0.03);
  const maxBarLen = minDim * 0.22;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.shadowBlur = 24;
  ctx.shadowColor = CFG.primaryColor;
  for (let i = 0; i < bars.length; i++) {
    const angle = (i / bars.length) * Math.PI * 2 - Math.PI / 2;
    const barH = 12 + bars[i] * maxBarLen;
    ctx.strokeStyle = i % 2 === 0 ? CFG.primaryColor : CFG.glowColor;
    ctx.lineWidth = Math.max(6, minDim * 0.01);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(Math.cos(angle) * baseR, Math.sin(angle) * baseR);
    ctx.lineTo(Math.cos(angle) * (baseR + barH), Math.sin(angle) * (baseR + barH));
    ctx.stroke();
  }
  ctx.restore();
  drawCenterLogo(baseR * 0.88);
}

function drawDualBars(bars, bass) {
  const count = bars.length;
  const barW = (W * 0.88) / count;
  const startX = W * 0.06;
  const midY = H * 0.76;
  ctx.save();
  ctx.shadowBlur = 18;
  ctx.shadowColor = CFG.glowColor;
  for (let i = 0; i < count; i++) {
    const h = 8 + bars[i] * (H * 0.14);
    ctx.fillStyle = i % 2 === 0 ? CFG.primaryColor : '#fdf4ff';
    ctx.fillRect(startX + i * barW, midY - h, barW * 0.6, h * 2);
  }
  ctx.restore();
  drawCenterLogo(minDim * (0.22 + bass * 0.03));
}

window.renderFrame = (bars, bass, t) => {
  drawBackground(bass, t);
  drawSparks(bass);

  if (CFG.templateId === 'neon-ring') {
    drawNeonRing(bars, bass);
  } else if (CFG.templateId === 'dual-bars') {
    drawDualBars(bars, bass);
  } else {
    drawPhonkWings(bars, bass, t);
  }

  ctx.save();
  ctx.textAlign = 'center';
  ctx.shadowBlur = 18;
  ctx.shadowColor = CFG.glowColor;
  ctx.fillStyle = '#fdf4ff';
  ctx.font = '800 ' + Math.round(minDim * 0.044) + 'px sans-serif';
  ctx.fillText(TRACK_TITLE.slice(0, 30).toUpperCase(), cx, H * 0.87);

  ctx.shadowBlur = 10;
  ctx.fillStyle = CFG.primaryColor;
  ctx.font = '600 ' + Math.round(minDim * 0.025) + 'px sans-serif';
  ctx.fillText(CFG.channelName.toUpperCase(), cx, H * 0.91);
  ctx.restore();

  return canvas.toDataURL('image/jpeg', 0.90).slice(23);
};
</script>
</body>
</html>`;
}

async function renderVideo(audioPath, outputPath, cfg, trackTitle) {
  const duration = getAudioDuration(audioPath);
  const samples = decodePcmSamples(audioPath);
  const totalFrames = Math.ceil(duration * FPS);
  console.log(`Rendering ${totalFrames} frames (${duration.toFixed(1)}s) | Template: ${cfg.templateId} | ${cfg.width}x${cfg.height}`);

  const [bgDataUrl, logoDataUrl] = await Promise.all([
    fetchAsDataUrl(cfg.bgUrl),
    fetchAsDataUrl(cfg.logoUrl),
  ]);

  const browser = await puppeteer.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
  });

  const ffmpeg = spawn('ffmpeg', [
    '-y',
    '-f', 'image2pipe',
    '-vcodec', 'mjpeg',
    '-framerate', String(FPS),
    '-i', 'pipe:0',
    '-i', audioPath,
    '-c:v', 'libx264',
    '-pix_fmt', 'yuv420p',
    '-preset', 'fast',
    '-crf', '18',
    '-c:a', 'aac',
    '-b:a', '192k',
    '-shortest',
    outputPath,
  ]);

  let ffmpegErr = '';
  ffmpeg.stderr.on('data', (d) => { ffmpegErr += d.toString().slice(-1500); });
  const ffmpegDone = new Promise((resolve, reject) => {
    ffmpeg.on('close', (code) =>
      code === 0 ? resolve() : reject(new Error(`FFmpeg failed (${code}): ${ffmpegErr}`))
    );
  });

  try {
    const page = await browser.newPage();
    await page.setViewport({ width: cfg.width, height: cfg.height, deviceScaleFactor: 1 });
    await page.setContent(buildHtml(cfg, trackTitle, bgDataUrl, logoDataUrl));
    await page.evaluate(() => window.initAssets());

    let prevBars = new Array(48).fill(0);
    let prevBass = 0;

    for (let f = 0; f < totalFrames; f++) {
      const sampleOffset = Math.floor((f / FPS) * 44100);
      const { bars, bass } = computeSpectrum(samples, sampleOffset, 2048, 48, cfg.sensitivity);

      const smoothBars = bars.map((v, idx) =>
        v > prevBars[idx] ? prevBars[idx] * 0.30 + v * 0.70 : prevBars[idx] * 0.76 + v * 0.24
      );
      const smoothBass = bass > prevBass ? prevBass * 0.28 + bass * 0.72 : prevBass * 0.74 + bass * 0.26;
      prevBars = smoothBars;
      prevBass = smoothBass;

      const b64 = await page.evaluate(
        (b, bs, t) => window.renderFrame(b, bs, t),
        smoothBars,
        smoothBass,
        f / FPS
      );
      const jpg = Buffer.from(b64, 'base64');
      if (!ffmpeg.stdin.write(jpg)) {
        await new Promise((r) => ffmpeg.stdin.once('drain', r));
      }
      if (f % 150 === 0) console.log(`Progress: ${Math.round((f / totalFrames) * 100)}%`);
    }

    ffmpeg.stdin.end();
    await ffmpegDone;
  } finally {
    await browser.close();
  }
  return duration;
}

async function main() {
  let trackName = 'unknown';
  let templateId = 'phonk-wings';

  try {
    const { data: settingsRow } = await supabase
      .from('settings')
      .select('config')
      .eq('id', 1)
      .maybeSingle();

    const cfg = normalizeConfig(settingsRow?.config || {});
    templateId = cfg.templateId;

    const audioFile = await getNextAudioFile();
    if (!audioFile) {
      console.log('Music-Queue folder khali hai — aaj upload karne ke liye koi audio nahi mili.');
      return;
    }

    trackName = audioFile.name;
    const cleanTitle = path.parse(audioFile.name).name.replace(/[_-]+/g, ' ').trim();
    const ext = path.extname(audioFile.name) || '.mp3';
    const rawAudio = path.join(TMP_DIR, `raw${ext}`);
    const boostedAudio = path.join(TMP_DIR, 'boosted.m4a');
    const localVideo = path.join(TMP_DIR, 'output.mp4');

    console.log(`Downloading from Drive: ${audioFile.name}`);
    await downloadDriveFile(audioFile.id, rawAudio);

    // Step 2: Auto Phonk Bass Boost
    processAudio(rawAudio, boostedAudio, cfg);

    // Step 3: Render Video with active template
    const duration = await renderVideo(boostedAudio, localVideo, cfg, cleanTitle);

    // Step 4: Upload to YouTube
    const isShort = cfg.aspectRatio === '9:16' && duration <= 60;
    const ytTitle = isShort ? `${cleanTitle} #Shorts` : cleanTitle;
    console.log(`Uploading to YouTube (${YOUTUBE_PRIVACY}): ${ytTitle}`);

    const uploadRes = await youtube.videos.insert({
      part: ['snippet', 'status'],
      requestBody: {
        snippet: {
          title: ytTitle.slice(0, 100),
          description: `${cleanTitle}\n\n${cfg.descriptionFooter}`,
          categoryId: '10',
        },
        status: {
          privacyStatus: YOUTUBE_PRIVACY,
          selfDeclaredMadeForKids: false,
        },
      },
      media: {
        body: fs.createReadStream(localVideo),
      },
    });

    const videoId = uploadRes.data.id;
    const youtubeUrl = `https://youtu.be/${videoId}`;
    console.log(`Uploaded successfully: ${youtubeUrl}`);

    // Step 5: Move to Music-Done & log to Supabase
    await drive.files.update({
      fileId: audioFile.id,
      addParents: DRIVE_DONE_FOLDER_ID,
      removeParents: DRIVE_QUEUE_FOLDER_ID,
      fields: 'id, parents',
    });

    await supabase.from('uploads_log').insert({
      track_name: trackName,
      template_id: templateId,
      status: 'uploaded',
      youtube_url: youtubeUrl,
    });

    console.log('Done! Audio moved to Music-Done & logged to Supabase.');
  } catch (err) {
    console.error('Automation failed:', err);
    await supabase.from('uploads_log').insert({
      track_name: trackName,
      template_id: templateId,
      status: `failed: ${String(err.message || err).slice(0, 180)}`,
      youtube_url: null,
    });
    process.exit(1);
  }
}

main();
