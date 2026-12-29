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
    templateId: raw.templateId || raw.template || raw.activeTemplate || 'neon-ring',
    aspectRatio: isLandscape ? '16:9' : '9:16',
    width: isLandscape ? 1920 : 1080,
    height: isLandscape ? 1080 : 1920,
    primaryColor: raw.primaryColor || raw.accentColor || raw.colors?.primary || '#00f0ff',
    secondaryColor: raw.secondaryColor || raw.colors?.secondary || '#8b5cf6',
    glowColor: raw.glowColor || raw.colors?.glow || '#ff4d00',
    bgUrl: raw.backgroundUrl || raw.bgUrl || raw.backgroundImage || raw.assets?.background || '',
    logoUrl: raw.logoUrl || raw.centerLogoUrl || raw.logoImage || raw.assets?.logo || '',
    channelName: raw.channelName || raw.brandName || raw.subtitle || 'CutX Satyam',
    sensitivity: Number(raw.sensitivity ?? raw.bassSensitivity ?? 1.25),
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

function computeSpectrum(samples, offset, fftSize = 2048, numBars = 64, sensitivity = 1.25) {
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
  const maxBin = Math.floor((14000 / 44100) * fftSize);
  for (let b = 0; b < numBars; b++) {
    const start = Math.floor(minBin * Math.pow(maxBin / minBin, b / numBars));
    const end = Math.max(start + 1, Math.floor(minBin * Math.pow(maxBin / minBin, (b + 1) / numBars)));
    let sum = 0;
    for (let k = start; k < end && k < half; k++) {
      sum += Math.hypot(re[k], im[k]) / (fftSize * 0.25);
    }
    const avg = sum / Math.max(1, end - start);
    bars[b] = Math.min(1, Math.pow(avg * 2.2 * sensitivity, 0.72));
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
  body { background: #070912; overflow: hidden; }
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
const cx = W / 2, cy = H * 0.48;
const minDim = Math.min(W, H);

let bgImg = null, logoImg = null;
const particles = Array.from({ length: 70 }, () => ({
  x: Math.random() * W,
  y: Math.random() * H,
  r: 1.5 + Math.random() * 3.5,
  vx: (Math.random() - 0.5) * 1.4,
  vy: -0.6 - Math.random() * 1.8,
  a: 0.25 + Math.random() * 0.65,
}));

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

window.renderFrame = (bars, bass, t) => {
  // 1. Background with bass zoom
  ctx.fillStyle = '#070912';
  ctx.fillRect(0, 0, W, H);

  if (bgImg) {
    const scale = Math.max(W / bgImg.width, H / bgImg.height) * (1.03 + bass * 0.06);
    const dw = bgImg.width * scale;
    const dh = bgImg.height * scale;
    const shakeX = (Math.sin(t * 28) * bass) * 6;
    const shakeY = (Math.cos(t * 24) * bass) * 6;
    ctx.save();
    ctx.globalAlpha = 0.72;
    ctx.drawImage(bgImg, (W - dw) / 2 + shakeX, (H - dh) / 2 + shakeY, dw, dh);
    ctx.restore();
  } else {
    const grad = ctx.createRadialGradient(cx, cy, minDim * 0.05, cx, cy, minDim * 0.85);
    grad.addColorStop(0, CFG.secondaryColor + '55');
    grad.addColorStop(0.55, '#0b1024');
    grad.addColorStop(1, '#05070e');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);
  }

  // Dark vignette overlay
  const vig = ctx.createRadialGradient(cx, cy, minDim * 0.18, cx, cy, Math.max(W, H) * 0.75);
  vig.addColorStop(0, 'rgba(7,9,18,0.18)');
  vig.addColorStop(1, 'rgba(4,6,14,0.82)');
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, W, H);

  // 2. Floating neon particles
  for (const p of particles) {
    p.x += p.vx * (1 + bass * 3.5);
    p.y += p.vy * (1 + bass * 4.5);
    if (p.y < -10) { p.y = H + 10; p.x = Math.random() * W; }
    if (p.x < -10) p.x = W + 10;
    if (p.x > W + 10) p.x = -10;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r * (1 + bass * 0.6), 0, Math.PI * 2);
    ctx.fillStyle = p.r > 3 ? CFG.primaryColor : CFG.secondaryColor;
    ctx.globalAlpha = p.a * (0.5 + bass * 0.5);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  // 3. Avee-style Circular Spectrum Ring
  const baseRadius = minDim * (0.20 + bass * 0.03);
  const maxBarLen = minDim * 0.21;
  const count = bars.length;

  ctx.save();
  ctx.translate(cx, cy);
  ctx.shadowBlur = 22;
  ctx.shadowColor = CFG.primaryColor;

  for (let i = 0; i < count; i++) {
    const angle = (i / count) * Math.PI * 2 - Math.PI / 2;
    const val = bars[i];
    const barH = 10 + val * maxBarLen;
    const x1 = Math.cos(angle) * baseRadius;
    const y1 = Math.sin(angle) * baseRadius;
    const x2 = Math.cos(angle) * (baseRadius + barH);
    const y2 = Math.sin(angle) * (baseRadius + barH);

    const g = ctx.createLinearGradient(x1, y1, x2, y2);
    g.addColorStop(0, CFG.secondaryColor);
    g.addColorStop(0.65, CFG.primaryColor);
    g.addColorStop(1, CFG.glowColor);

    ctx.strokeStyle = g;
    ctx.lineWidth = Math.max(5, (minDim * 0.0085));
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }
  ctx.restore();

  // 4. Bottom Mirror Bars
  const bottomBarW = (W * 0.84) / count;
  const startX = W * 0.08;
  const baseY = H * 0.88;
  ctx.save();
  ctx.globalAlpha = 0.85;
  for (let i = 0; i < count; i++) {
    const h = 6 + bars[i] * (H * 0.09);
    ctx.fillStyle = i % 2 === 0 ? CFG.primaryColor : CFG.secondaryColor;
    ctx.fillRect(startX + i * bottomBarW, baseY - h, bottomBarW * 0.62, h);
  }
  ctx.restore();

  // 5. Center Pulsing Circle / Logo
  const logoR = baseRadius * 0.88;
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, logoR, 0, Math.PI * 2);
  ctx.closePath();
  ctx.fillStyle = '#0c1020';
  ctx.fill();
  ctx.lineWidth = 6;
  ctx.strokeStyle = CFG.primaryColor;
  ctx.shadowBlur = 28;
  ctx.shadowColor = CFG.primaryColor;
  ctx.stroke();

  if (logoImg) {
    ctx.clip();
    const s = Math.max((logoR * 2) / logoImg.width, (logoR * 2) / logoImg.height);
    ctx.drawImage(logoImg, cx - (logoImg.width * s) / 2, cy - (logoImg.height * s) / 2, logoImg.width * s, logoImg.height * s);
  } else {
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 ' + Math.round(logoR * 0.28) + 'px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(CFG.channelName.slice(0, 14), cx, cy);
  }
  ctx.restore();

  // 6. Track Title & Channel Label
  ctx.save();
  ctx.textAlign = 'center';
  ctx.shadowBlur = 16;
  ctx.shadowColor = CFG.primaryColor;
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 ' + Math.round(minDim * 0.045) + 'px sans-serif';
  ctx.fillText(TRACK_TITLE.slice(0, 32), cx, H * 0.77);

  ctx.shadowBlur = 0;
  ctx.fillStyle = CFG.primaryColor;
  ctx.font = '600 ' + Math.round(minDim * 0.026) + 'px sans-serif';
  ctx.fillText(CFG.channelName.toUpperCase(), cx, H * 0.815);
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
  console.log(`Rendering ${totalFrames} frames (${duration.toFixed(1)}s) at ${cfg.width}x${cfg.height}...`);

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

    let prevBars = new Array(64).fill(0);
    let prevBass = 0;

    for (let f = 0; f < totalFrames; f++) {
      const sampleOffset = Math.floor((f / FPS) * 44100);
      const { bars, bass } = computeSpectrum(samples, sampleOffset, 2048, 64, cfg.sensitivity);

      // Smooth attack/release for Avee feel
      const smoothBars = bars.map((v, idx) =>
        v > prevBars[idx] ? prevBars[idx] * 0.35 + v * 0.65 : prevBars[idx] * 0.78 + v * 0.22
      );
      const smoothBass = bass > prevBass ? prevBass * 0.3 + bass * 0.7 : prevBass * 0.75 + bass * 0.25;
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
  let templateId = 'neon-ring';

  try {
    // 1. Supabase settings load karo
    const { data: settingsRow } = await supabase
      .from('settings')
      .select('config')
      .eq('id', 1)
      .maybeSingle();

    const cfg = normalizeConfig(settingsRow?.config || {});
    templateId = cfg.templateId;

    // 2. Music-Queue se oldest audio uthao
    const audioFile = await getNextAudioFile();
    if (!audioFile) {
      console.log('Music-Queue folder khali hai — aaj upload karne ke liye koi audio nahi mili.');
      return;
    }

    trackName = audioFile.name;
    const cleanTitle = path.parse(audioFile.name).name.replace(/[_-]+/g, ' ').trim();
    const ext = path.extname(audioFile.name) || '.mp3';
    const localAudio = path.join(TMP_DIR, `input${ext}`);
    const localVideo = path.join(TMP_DIR, 'output.mp4');

    console.log(`Downloading from Drive: ${audioFile.name}`);
    await downloadDriveFile(audioFile.id, localAudio);

    // 3. Video render karo
    const duration = await renderVideo(localAudio, localVideo, cfg, cleanTitle);

    // 4. YouTube par upload karo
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

    // 5. Audio file ko Music-Done mein move karo
    await drive.files.update({
      fileId: audioFile.id,
      addParents: DRIVE_DONE_FOLDER_ID,
      removeParents: DRIVE_QUEUE_FOLDER_ID,
      fields: 'id, parents',
    });

    // 6. Supabase uploads_log mein save karo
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
