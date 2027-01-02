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
  YOUTUBE_COOKIES = '',
  UPLOAD_MODE = 'long',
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

function pickNextVizFromPool(rawConfig = {}) {
  const pool = Array.isArray(rawConfig.vizPool) ? rawConfig.vizPool : [];
  const activePool = pool.filter((item) => item && item.enabled !== false);
  const rotation = rawConfig.vizRotation || {};

  if (activePool.length === 0 || rotation.enabled === false) {
    return null;
  }

  const mode = rotation.mode === 'random' ? 'random' : 'sequential';
  const lastId = rotation.lastUsedId || null;
  const lastIdxById = lastId
    ? activePool.findIndex((item) => (item.id || item.name) === lastId)
    : -1;
  const prevIdx = lastIdxById !== -1 ? lastIdxById : Number(rotation.lastIndex ?? -1);

  let selectedIdx = 0;
  if (mode === 'random' && activePool.length > 1) {
    const candidates = activePool
      .map((_, i) => i)
      .filter((i) => i !== prevIdx);
    selectedIdx = candidates[Math.floor(Math.random() * candidates.length)];
  } else {
    selectedIdx = (Number.isFinite(prevIdx) && prevIdx >= 0 ? prevIdx + 1 : 0) % activePool.length;
  }

  const item = activePool[selectedIdx];
  return {
    item,
    selectedIdx,
    mode,
    id: item.id || item.name || `viz_${selectedIdx}`,
    name: item.name || item.customViz?.templateName || `Cloned .viz #${selectedIdx + 1}`,
  };
}

function mergeVizTemplate(rawConfig = {}, vizItem) {
  if (!vizItem) return rawConfig;
  const cv = vizItem.customViz && typeof vizItem.customViz === 'object' ? vizItem.customViz : vizItem;
  return {
    ...rawConfig,
    aspectRatio: '9:16',
    templateId: 'custom-viz',
    primaryColor: vizItem.primaryColor || cv.primaryColor || rawConfig.primaryColor,
    secondaryColor: vizItem.secondaryColor || cv.secondaryColor || rawConfig.secondaryColor,
    glowColor: vizItem.glowColor || cv.waveOuterGlowColor || cv.glowColor || rawConfig.glowColor,
    backgroundUrl:
      vizItem.backgroundUrl || vizItem.bgUrl || cv.backgroundUrl || cv.bgUrl || rawConfig.backgroundUrl,
    logoUrl:
      vizItem.logoUrl || vizItem.centerLogoUrl || cv.logoUrl || cv.centerLogoUrl || rawConfig.logoUrl,
    customViz: {
      ...(rawConfig.customViz || {}),
      ...cv,
      templateName: vizItem.name || cv.templateName || 'Cloned .viz',
    },
  };
}

function normalizeConfig(raw = {}) {
  const aspect = String(raw.aspectRatio || raw.format || raw.ratio || '9:16');
  const isLandscape = aspect.includes('16:9');
  const cv = raw.customViz && typeof raw.customViz === 'object' ? raw.customViz : null;
  const templateId = raw.templateId || raw.template || raw.activeTemplate || (cv ? 'custom-viz' : 'phonk-wings');
  const isCustomViz = templateId === 'custom-viz' && Boolean(cv);

  const rawOverlays = cv?.overlays || cv?.overlayFiles || raw.overlays || [];
  const overlays = Array.isArray(rawOverlays)
    ? rawOverlays
        .filter((o) => o && (o.url || o.publicUrl || o.src))
        .map((o) => ({
          url: o.url || o.publicUrl || o.src,
          role: o.role || 'texture',
          x: Number.isFinite(Number(o.x)) ? Number(o.x) : 0.5,
          y: Number.isFinite(Number(o.y)) ? Number(o.y) : 0.46,
          scale: Number.isFinite(Number(o.scale)) ? Number(o.scale) : 1.0,
          opacity: Number.isFinite(Number(o.opacity)) ? Number(o.opacity) : 0.85,
          blendMode: ['source-over', 'screen', 'lighter', 'multiply', 'overlay'].includes(o.blendMode)
            ? o.blendMode
            : 'screen',
          beatReactive: o.beatReactive !== false,
        }))
    : [];

  const spectrumStyle = isCustomViz
    ? cv.spectrumStyle || 'phonk-wings'
    : ['neon-ring', 'dual-bars', 'mirror-wave', 'phonk-wings'].includes(templateId)
    ? templateId
    : 'phonk-wings';

  const barCountRaw = Number(cv?.spectrumConfig?.barCount ?? 48);
  const barCount = Math.max(24, Math.min(96, Number.isFinite(barCountRaw) ? barCountRaw : 48));

  const lvm = raw.longVideoMode && typeof raw.longVideoMode === 'object' ? raw.longVideoMode : {};

  return {
    templateId,
    templateName: cv?.templateName || templateId,
    aspectRatio: isLandscape ? '16:9' : '9:16',
    width: isLandscape ? 1920 : 1080,
    height: isLandscape ? 1080 : 1920,
    primaryColor: raw.primaryColor || raw.accentColor || raw.colors?.primary || '#6366f1',
    secondaryColor: raw.secondaryColor || raw.colors?.secondary || '#991b1b',
    glowColor: cv?.waveOuterGlowColor || raw.glowColor || raw.colors?.glow || raw.primaryColor || '#6366f1',
    waveCoreColor: cv?.waveCoreColor || '#ffffff',
    centerFlareColor: cv?.centerFlareColor || null,
    bgUrl: raw.backgroundUrl || raw.bgUrl || raw.backgroundImage || raw.assets?.background || '',
    logoUrl: raw.logoUrl || raw.centerLogoUrl || raw.logoImage || raw.assets?.logo || '',
    channelName: raw.channelName || raw.brandName || raw.subtitle || 'Nyxora Beats',
    sensitivity: Number(raw.sensitivity ?? raw.bassSensitivity ?? 1.35),
    bassBoost: raw.bassBoost !== false,
    bassGainDb: Number(raw.bassGainDb ?? 7),
    descriptionFooter:
      raw.youtubeDescription ||
      raw.description ||
      'Auto-rendered with AutoBeat Studio.\n#phonk #visualizer #music #bass',
    bgTintColor: cv?.bgTintColor || raw.secondaryColor || '#b91c1c',
    bgTintStyle: cv?.bgTintStyle || 'color-grade',
    bgTintStrength: Number(cv?.bgTintStrength ?? 0.65),
    spectrumStyle,
    spectrumConfig: {
      mirrored: cv?.spectrumConfig?.mirrored !== false,
      lineWidth: Number(cv?.spectrumConfig?.lineWidth ?? 14),
      glowIntensity: Number(cv?.spectrumConfig?.glowIntensity ?? 42),
      barCount,
      hasInnerRing: cv?.spectrumConfig?.hasInnerRing !== false,
      wingIntensity: Number(cv?.spectrumConfig?.wingIntensity ?? 1.1),
    },
    effects: {
      bassShake: Number(cv?.effects?.bassShake ?? raw.bassShakeIntensity ?? raw.bassShake ?? 65),
      particleType: cv?.effects?.particleType || 'sparks',
      particleDensity: Number(cv?.effects?.particleDensity ?? raw.particleDensity ?? 62),
      showPlaystationOrbs: Boolean(cv?.effects?.showPlaystationOrbs),
    },
    longVideoMode: {
      enabled: lvm.enabled !== false,
      autoFetchArtwork: lvm.autoFetchArtwork !== false,
      zoomIntensity: Number.isFinite(Number(lvm.zoomIntensity)) ? Number(lvm.zoomIntensity) : 75,
      shakeIntensity: Number.isFinite(Number(lvm.shakeIntensity)) ? Number(lvm.shakeIntensity) : 70,
      beatFlash: lvm.beatFlash !== false,
      hueShiftDrops: lvm.hueShiftDrops !== false,
    },
    overlays,
  };
}

async function fetchAsDataUrl(url, timeoutMs = 15000) {
  if (!url) return '';
  if (url.startsWith('data:')) return url;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) return '';
    const type = res.headers.get('content-type') || 'image/jpeg';
    if (!type.startsWith('image/')) return '';
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 2000) return '';
    return `data:${type};base64,${buf.toString('base64')}`;
  } catch {
    return '';
  } finally {
    clearTimeout(timer);
  }
}

function cleanSearchQuery(trackTitle) {
  return (
    trackTitle
      .replace(
        /\b(slowed|reverb|super slowed|ultra slowed|sped up|bass boosted|official|audio|video|lyrics|phonk|brazilian funk|funk|remix|edit|hq|hd|4k|2024|2025|2026|2027|1min|full|shorts)\b/gi,
        ' '
      )
      .replace(/[\(\[\{].*?[\)\]\}]/g, ' ')
      .replace(/[^a-zA-Z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim() || trackTitle
  );
}

async function fetchSongArtworkByName(trackTitle, fallbackBgUrl) {
  const query = cleanSearchQuery(trackTitle);
  console.log(`Searching cover artwork for song: "${query}" (raw: "${trackTitle}")...`);

  try {
    const res = await fetch(
      `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&media=music&entity=song&limit=3`
    );
    if (res.ok) {
      const json = await res.json();
      const art = json?.results?.[0]?.artworkUrl100;
      if (art) {
        const hdUrl = art.replace(/100x100bb/i, '1200x1200bb');
        const dataUrl = await fetchAsDataUrl(hdUrl);
        if (dataUrl) {
          console.log(`Found official iTunes artwork for "${query}"`);
          return dataUrl;
        }
      }
    }
  } catch {}

  try {
    const res = await fetch(`https://api.deezer.com/search?q=${encodeURIComponent(query)}&limit=3`);
    if (res.ok) {
      const json = await res.json();
      const cover = json?.data?.[0]?.album?.cover_xl || json?.data?.[0]?.album?.cover_big;
      if (cover) {
        const dataUrl = await fetchAsDataUrl(cover);
        if (dataUrl) {
          console.log(`Found official Deezer artwork for "${query}"`);
          return dataUrl;
        }
      }
    }
  } catch {}

  try {
    const aiPrompt = `epic dark anime phonk aesthetic wallpaper inspired by ${trackTitle}, intense glowing neon blue and purple aura flames, dramatic lighting, high contrast, 4k digital art, no text, no watermark`;
    const aiUrl = `https://image.pollinations.ai/prompt/${encodeURIComponent(aiPrompt)}?width=1280&height=720&nologo=true&seed=${Date.now() % 9999}`;
    console.log('No store cover found — generating AI Phonk artwork...');
    const dataUrl = await fetchAsDataUrl(aiUrl, 30000);
    if (dataUrl) {
      console.log('AI artwork generated successfully!');
      return dataUrl;
    }
  } catch {}

  console.log('Using fallback website background image.');
  return await fetchAsDataUrl(fallbackBgUrl);
}

async function readDriveTextFile(file) {
  if (file.mimeType === 'application/vnd.google-apps.document') {
    const res = await drive.files.export(
      { fileId: file.id, mimeType: 'text/plain' },
      { responseType: 'arraybuffer' }
    );
    return Buffer.from(res.data).toString('utf8');
  }
  const res = await drive.files.get(
    { fileId: file.id, alt: 'media' },
    { responseType: 'arraybuffer' }
  );
  return Buffer.from(res.data).toString('utf8');
}

function extractYoutubeIds(text) {
  const regex =
    /(?:https?:\/\/)?(?:www\.|m\.|music\.)?(?:youtube\.com\/(?:watch\?[^\s"'<>]*?v=|shorts\/|embed\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/gi;
  const ids = [];
  const seen = new Set();
  for (const match of String(text || '').matchAll(regex)) {
    const id = match[1];
    if (id && !seen.has(id)) {
      seen.add(id);
      ids.push(id);
    }
  }
  return ids;
}

async function getUploadedYoutubeIds(slotMode) {
  const { data } = await supabase
    .from('uploads_log')
    .select('track_name')
    .eq('status', 'uploaded');
  const used = new Set();
  for (const row of data || []) {
    const m = String(row.track_name || '').match(/\[([A-Za-z0-9_-]{11})(?::(short|long))?\]/);
    if (m) {
      const [, id, tag] = m;
      if (!tag || tag === slotMode) {
        used.add(id);
      }
    }
  }
  return used;
}

async function getNextYoutubeLinkFromDrive(slotMode) {
  const res = await drive.files.list({
    q: `'${DRIVE_QUEUE_FOLDER_ID}' in parents and trashed = false and (mimeType = 'application/vnd.google-apps.document' or mimeType = 'text/plain' or name contains '.txt')`,
    orderBy: 'createdTime asc',
    pageSize: 30,
    fields: 'files(id, name, mimeType)',
  });
  const allFiles = res.data.files || [];
  const files =
    slotMode === 'short'
      ? allFiles.filter((f) => /short/i.test(f.name))
      : allFiles.filter((f) => !/short/i.test(f.name));

  if (files.length === 0) return null;

  const usedIds = await getUploadedYoutubeIds(slotMode);
  for (const file of files) {
    try {
      const content = await readDriveTextFile(file);
      const ids = extractYoutubeIds(content);
      const nextId = ids.find((id) => !usedIds.has(id));
      if (nextId) {
        return {
          ytId: nextId,
          ytUrl: `https://www.youtube.com/watch?v=${nextId}`,
          sourceFile: file,
          isSingleLinkFile: ids.length === 1 && !/link|queue|list|short|long/i.test(file.name),
        };
      }
    } catch (e) {
      console.warn(`Could not read link file "${file.name}":`, e.message);
    }
  }
  return null;
}

function downloadYoutubeAudioAsMp3(ytUrl, ytId, slotMode) {
  const outTemplate = path.join(TMP_DIR, `yt_${slotMode}_${ytId}.%(ext)s`);
  const mp3Path = path.join(TMP_DIR, `yt_${slotMode}_${ytId}.mp3`);
  const infoPath = path.join(TMP_DIR, `yt_${slotMode}_${ytId}.info.json`);
  const cookiesPath = path.join(TMP_DIR, 'cookies.txt');

  const baseArgs = [
    '--no-playlist',
    '--js-runtimes',
    'deno',
    '--js-runtimes',
    'node',
    '--remote-components',
    'ejs:github',
    '-f',
    'bestaudio/best',
    '-x',
    '--audio-format',
    'mp3',
    '--audio-quality',
    '0',
    '--write-info-json',
    '-o',
    outTemplate,
  ];

  if (YOUTUBE_COOKIES && YOUTUBE_COOKIES.trim()) {
    fs.writeFileSync(cookiesPath, `${YOUTUBE_COOKIES.trim()}\n`, 'utf8');
    baseArgs.push('--cookies', cookiesPath);
    console.log('Using YOUTUBE_COOKIES secret for yt-dlp.');
  }

  console.log(`[${slotMode.toUpperCase()}] Downloading YouTube audio as MP3: ${ytUrl}`);
  try {
    execFileSync('yt-dlp', [...baseArgs, ytUrl], { stdio: 'inherit' });
  } catch {
    console.warn('Default yt-dlp client failed — retrying with tv/web_safari client...');
    execFileSync(
      'yt-dlp',
      [...baseArgs, '--extractor-args', 'youtube:player_client=tv,web_safari,web', ytUrl],
      { stdio: 'inherit' }
    );
  }

  if (!fs.existsSync(mp3Path)) {
    throw new Error('yt-dlp MP3 file generate nahi kar paya');
  }

  let ytTitle = `Phonk Track ${ytId}`;
  if (fs.existsSync(infoPath)) {
    try {
      const info = JSON.parse(fs.readFileSync(infoPath, 'utf8'));
      if (info?.title) ytTitle = String(info.title).trim();
    } catch {}
  }

  return { mp3Path, ytTitle };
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

function processAudio(inputPath, outputPath, cfg, maxSeconds = 0) {
  const args = ['-y', '-i', inputPath, '-vn'];
  if (maxSeconds > 0) {
    args.push('-t', String(maxSeconds));
  }
  if (cfg.bassBoost) {
    const gain = Math.max(0, Math.min(14, cfg.bassGainDb || 7));
    console.log(
      `Applying Phonk Bass Boost (+${gain} dB)${maxSeconds > 0 ? ` | Max ${maxSeconds}s` : ''}...`
    );
    args.push('-af', `bass=g=${gain}:f=100,alimiter=limit=0.95`);
  }
  args.push('-ar', '44100', '-ac', '2', outputPath);

  try {
    execFileSync('ffmpeg', args, { stdio: 'pipe' });
  } catch (e) {
    console.warn('Audio filter skipped, using plain audio:', e.stderr?.toString().slice(-300));
    const fallbackArgs = ['-y', '-i', inputPath, '-vn'];
    if (maxSeconds > 0) fallbackArgs.push('-t', String(maxSeconds));
    fallbackArgs.push('-ar', '44100', '-ac', '2', outputPath);
    execFileSync('ffmpeg', fallbackArgs, { stdio: 'pipe' });
  }
}

function getAudioDuration(filePath) {
  const out = execFileSync('ffprobe', [
    '-v',
    'error',
    '-show_entries',
    'format=duration',
    '-of',
    'default=noprint_wrappers=1:nokey=1',
    filePath,
  ])
    .toString()
    .trim();
  const dur = parseFloat(out);
  if (!Number.isFinite(dur) || dur <= 0) throw new Error('Audio duration read nahi ho payi');
  return dur;
}

function decodePcmSamples(audioPath, tag = 'slot') {
  const pcmPath = path.join(TMP_DIR, `audio_${tag}.pcm`);
  execFileSync(
    'ffmpeg',
    ['-y', '-i', audioPath, '-ac', '1', '-ar', '44100', '-f', 'f32le', pcmPath],
    { stdio: 'ignore' }
  );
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
      let wRe = 1,
        wIm = 0;
      for (let j = 0; j < len / 2; j++) {
        const uRe = re[i + j],
          uIm = im[i + j];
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
    const end = Math.max(
      start + 1,
      Math.floor(minBin * Math.pow(maxBin / minBin, (b + 1) / numBars))
    );
    let sum = 0;
    for (let k = start; k < end && k < half; k++) {
      sum += Math.hypot(re[k], im[k]) / (fftSize * 0.25);
    }
    const avg = sum / Math.max(1, end - start);
    bars[b] = Math.min(1, Math.pow(avg * 2.4 * sensitivity, 0.72));
  }
  let bass = 0;
  const bassBins = Math.min(6, numBars);
  for (let b = 0; b < bassBins; b++) bass += bars[b];
  bass = Math.min(1, bass / bassBins);
  return { bars, bass };
}

function buildHtml(cfg, trackTitle, bgDataUrl, logoDataUrl, overlayAssets, renderW, renderH, isLongMode) {
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { background: #05020a; overflow: hidden; }
  canvas { display: block; }
</style>
</head>
<body>
<canvas id="c" width="${renderW}" height="${renderH}"></canvas>
<script>
const CFG = ${JSON.stringify(cfg)};
const TRACK_TITLE = ${JSON.stringify(trackTitle)};
const BG_SRC = ${JSON.stringify(bgDataUrl)};
const LOGO_SRC = ${JSON.stringify(logoDataUrl)};
const OVERLAY_ASSETS = ${JSON.stringify(overlayAssets)};
const IS_LONG_MODE = ${JSON.stringify(isLongMode)};

const canvas = document.getElementById('c');
const ctx = canvas.getContext('2d');
const W = ${renderW}, H = ${renderH};
const cx = W / 2, cy = H * 0.48;
const minDim = Math.min(W, H);

let bgImg = null, logoImg = null;
let loadedOverlays = [];

let bassAvg = 0.25;
let dropFlash = 0;
let zoomPunch = 0;
let hueTarget = 0;
let hueCurrent = 0;
let dropCount = 0;

const particleCount = IS_LONG_MODE
  ? 65
  : CFG.effects.particleType === 'none'
  ? 0
  : Math.max(0, Math.min(90, Math.round((CFG.effects.particleDensity / 100) * 75)));

const particles = Array.from({ length: particleCount }, () => ({
  x: Math.random() * W,
  y: Math.random() * H,
  len: 10 + Math.random() * 22,
  r: 2 + Math.random() * 5.5,
  vx: (Math.random() - 0.5) * 2.2,
  vy: -1.2 - Math.random() * 3.0,
  phase: Math.random() * Math.PI * 2,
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
  loadedOverlays = [];
  if (!IS_LONG_MODE) {
    for (const ov of OVERLAY_ASSETS) {
      const img = await loadImage(ov.dataUrl);
      if (img) loadedOverlays.push({ ...ov, img });
    }
  }
};

function renderLongEditFrame(bars, bass, t) {
  const lvm = CFG.longVideoMode || {};
  const zoomMult = Math.max(0, Math.min(1.5, (lvm.zoomIntensity ?? 75) / 75));
  const shakeMult = Math.max(0, Math.min(1.5, (lvm.shakeIntensity ?? 70) / 70));
  const allowFlash = lvm.beatFlash !== false;
  const allowHue = lvm.hueShiftDrops !== false;

  const highEnergy =
    bars.slice(Math.floor(bars.length * 0.6)).reduce((a, b) => a + b, 0) /
    Math.max(1, bars.length * 0.4);
  const bassJump = bass - bassAvg;
  bassAvg = bassAvg * 0.88 + bass * 0.12;

  if (bassJump > 0.11 && bass > 0.52) {
    if (allowFlash) dropFlash = Math.min(1, dropFlash + 0.75 + bassJump);
    zoomPunch = Math.min(0.24 * zoomMult, zoomPunch + (0.12 + bassJump * 0.45) * zoomMult);
    dropCount++;
    if (allowHue && dropCount % 3 === 0) {
      const shifts = [0, 55, 130, 235, 310];
      hueTarget = shifts[(dropCount / 3) % shifts.length];
    }
  }

  dropFlash *= 0.82;
  zoomPunch *= 0.84;
  hueCurrent += (hueTarget - hueCurrent) * 0.14;

  ctx.fillStyle = '#030308';
  ctx.fillRect(0, 0, W, H);

  if (bgImg) {
    const breatheZoom = 1.14 + Math.sin(t * 0.85) * 0.06 * zoomMult;
    const totalZoom = breatheZoom + bass * 0.09 * zoomMult + zoomPunch;
    const baseCover = Math.max(W / bgImg.width, H / bgImg.height);
    const scale = baseCover * totalZoom;
    const dw = bgImg.width * scale;
    const dh = bgImg.height * scale;

    const driftX = Math.sin(t * 0.65) * (W * 0.032) * shakeMult;
    const driftY = Math.cos(t * 0.50) * (H * 0.028) * shakeMult;
    const shakeX = Math.sin(t * 43) * (bass * 14 + dropFlash * 16) * shakeMult;
    const shakeY = Math.cos(t * 37) * (bass * 12 + dropFlash * 14) * shakeMult;
    const tilt = (Math.sin(t * 0.75) * 0.026 + Math.sin(t * 28) * dropFlash * 0.022) * shakeMult;

    const brightness = 0.82 + bass * 0.25 + dropFlash * 0.55;
    const contrast = 1.15 + bass * 0.25 + dropFlash * 0.35;
    const saturate = 1.25 + bass * 0.45;

    ctx.save();
    ctx.translate(W / 2 + driftX + shakeX, H / 2 + driftY + shakeY);
    ctx.rotate(tilt);
    ctx.filter =
      'hue-rotate(' + Math.round(hueCurrent) + 'deg) contrast(' + contrast.toFixed(2) +
      ') brightness(' + brightness.toFixed(2) + ') saturate(' + saturate.toFixed(2) + ')';
    ctx.drawImage(bgImg, -dw / 2, -dh / 2, dw, dh);
    ctx.restore();

    if (allowFlash && (bass > 0.38 || dropFlash > 0.12)) {
      const echoAlpha = Math.min(0.42, (bass - 0.30) * 0.45 + dropFlash * 0.38);
      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      ctx.globalAlpha = echoAlpha;
      ctx.translate(W / 2 + driftX - shakeX * 0.6, H / 2 + driftY - shakeY * 0.6);
      ctx.rotate(tilt * 1.15);
      ctx.scale(1.06 + dropFlash * 0.08, 1.06 + dropFlash * 0.08);
      ctx.filter = 'hue-rotate(' + Math.round(hueCurrent + 28) + 'deg) saturate(1.7) brightness(1.25)';
      ctx.drawImage(bgImg, -dw / 2, -dh / 2, dw, dh);
      ctx.restore();
    }
  } else {
    const grad = ctx.createRadialGradient(W / 2, H / 2, 40, W / 2, H / 2, W * 0.7);
    grad.addColorStop(0, '#0ea5e9');
    grad.addColorStop(0.5, '#1e1b4b');
    grad.addColorStop(1, '#020205');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);
  }

  const vig = ctx.createRadialGradient(W / 2, H / 2, minDim * (0.28 + bass * 0.1), W / 2, H / 2, W * 0.66);
  vig.addColorStop(0, 'rgba(0, 0, 0, 0)');
  vig.addColorStop(1, 'rgba(0, 0, 0, ' + (0.78 - dropFlash * 0.25).toFixed(2) + ')');
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, W, H);

  for (const p of particles) {
    const speedBoost = 1 + bass * 4.5 + dropFlash * 5;
    p.x += (p.vx + Math.sin(t * 1.8 + p.phase) * 0.7) * speedBoost;
    p.y += p.vy * speedBoost;
    if (p.y < -40) { p.y = H + 30; p.x = Math.random() * W; }
    if (p.x < -40) p.x = W + 30;
    if (p.x > W + 40) p.x = -30;

    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    ctx.globalAlpha = Math.min(1, p.a * (0.45 + bass * 0.65 + highEnergy * 0.35));
    const pHue = Math.round((200 + hueCurrent) % 360);
    const pColor = 'hsl(' + pHue + ', 95%, 78%)';
    ctx.shadowBlur = 14 + bass * 14;
    ctx.shadowColor = 'hsl(' + pHue + ', 100%, 60%)';

    if (p.r > 4.2) {
      ctx.fillStyle = pColor;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r * (0.9 + bass * 0.55), 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2.4 + bass * 1.5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(p.x - p.vx * 2.5, p.y + p.len * (0.7 + bass * 0.7));
      ctx.stroke();
    }
    ctx.restore();
  }

  if (allowFlash && dropFlash > 0.08) {
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    ctx.fillStyle = 'rgba(255, 255, 255, ' + (dropFlash * 0.28).toFixed(3) + ')';
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }

  return canvas.toDataURL('image/jpeg', 0.88).slice(23);
}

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

function drawShortsBackground(bass, t) {
  ctx.fillStyle = '#090312';
  ctx.fillRect(0, 0, W, H);
  const shakeAmt = Math.max(0, Math.min(100, CFG.effects.bassShake)) / 60;

  if (bgImg) {
    const scale = Math.max(W / bgImg.width, H / bgImg.height) * (1.05 + bass * 0.07 * shakeAmt);
    const dw = bgImg.width * scale;
    const dh = bgImg.height * scale;
    const shakeX = Math.sin(t * 32) * bass * 10 * shakeAmt;
    const shakeY = Math.cos(t * 27) * bass * 10 * shakeAmt;

    ctx.save();
    if (CFG.bgTintStyle === 'grayscale-tint') {
      ctx.filter = 'grayscale(100%) contrast(1.18) brightness(0.65)';
    } else {
      ctx.filter = 'contrast(1.18) saturate(1.15) brightness(0.74)';
    }
    ctx.drawImage(bgImg, (W - dw) / 2 + shakeX, (H - dh) / 2 + shakeY, dw, dh);
    ctx.restore();

    const strength = Math.max(0, Math.min(1, CFG.bgTintStrength ?? 0.65));
    if (CFG.bgTintStyle !== 'none' && strength > 0.02) {
      ctx.save();
      ctx.globalCompositeOperation = 'multiply';
      ctx.globalAlpha = strength;
      ctx.fillStyle = CFG.bgTintColor || CFG.secondaryColor;
      ctx.fillRect(0, 0, W, H);
      ctx.globalCompositeOperation = 'screen';
      ctx.globalAlpha = strength * 0.30;
      ctx.fillStyle = CFG.bgTintColor || CFG.glowColor;
      ctx.fillRect(0, 0, W, H);
      ctx.restore();
    }
  } else {
    const grad = ctx.createRadialGradient(cx, cy * 0.8, minDim * 0.05, cx, cy, Math.max(W, H) * 0.75);
    grad.addColorStop(0, CFG.bgTintColor || CFG.secondaryColor);
    grad.addColorStop(0.5, '#1e0b36');
    grad.addColorStop(1, '#07020e');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);
  }

  const vig = ctx.createRadialGradient(cx, cy, minDim * 0.2, cx, cy, Math.max(W, H) * 0.72);
  vig.addColorStop(0, 'rgba(12, 4, 24, 0.08)');
  vig.addColorStop(1, 'rgba(5, 2, 12, 0.82)');
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, W, H);
}

function drawOverlays(bass, layerGroup) {
  for (const ov of loadedOverlays) {
    const isForeground = ov.role === 'ring_glow' || ov.role === 'frame';
    if ((layerGroup === 'fg' && !isForeground) || (layerGroup === 'bg' && isForeground)) continue;
    const pulse = ov.beatReactive ? 1 + bass * 0.12 : 1;
    const baseSize =
      (ov.role === 'frame' || ov.role === 'texture' ? Math.max(W, H) : minDim * 0.65) * ov.scale * pulse;
    const ratio = ov.img.width / Math.max(1, ov.img.height);
    const dw = ratio >= 1 ? baseSize : baseSize * ratio;
    const dh = ratio >= 1 ? baseSize / ratio : baseSize;
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, ov.opacity));
    ctx.globalCompositeOperation = ov.blendMode || 'screen';
    ctx.drawImage(ov.img, ov.x * W - dw / 2, ov.y * H - dh / 2, dw, dh);
    ctx.restore();
  }
}

function drawShortsParticles(bass, t) {
  const type = CFG.effects.particleType;
  if (type === 'none') return;
  for (const p of particles) {
    p.x += p.vx * (1 + bass * 4) + (type === 'embers' ? Math.sin(t * 3 + p.phase) * 1.2 : 0);
    p.y += p.vy * (1 + bass * 5);
    if (p.y < -30) { p.y = H + 20; p.x = Math.random() * W; }
    if (p.x < -30) p.x = W + 20;
    if (p.x > W + 30) p.x = -20;
    ctx.save();
    ctx.globalAlpha = p.a * (0.45 + bass * 0.55);
    ctx.shadowBlur = type === 'orbs' ? 22 : 14;
    ctx.shadowColor = CFG.glowColor;
    if (type === 'orbs' || type === 'embers') {
      ctx.fillStyle = type === 'orbs' ? CFG.primaryColor : '#fdf4ff';
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r * (1.0 + bass * 0.5), 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 3.2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(p.x + p.vx * 3, p.y + p.len);
      ctx.stroke();
    }
    ctx.restore();
  }
}

function drawCenterLogo(logoR, bass) {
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
    ctx.drawImage(
      logoImg,
      cx - (logoImg.width * s) / 2,
      cy - (logoImg.height * s) / 2,
      logoImg.width * s,
      logoImg.height * s
    );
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

  if (CFG.centerFlareColor) {
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    const fx = cx + logoR * 0.45;
    const fy = cy + logoR * 0.42;
    const flare = ctx.createRadialGradient(fx, fy, 4, fx, fy, logoR * (0.95 + bass * 0.25));
    flare.addColorStop(0, CFG.centerFlareColor);
    flare.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = flare;
    ctx.globalAlpha = 0.72;
    ctx.beginPath();
    ctx.arc(fx, fy, logoR * 1.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  ctx.beginPath();
  ctx.arc(cx, cy, logoR, 0, Math.PI * 2);
  ctx.lineWidth = 5;
  ctx.strokeStyle = CFG.centerFlareColor || '#e9d5ff';
  ctx.shadowBlur = 22;
  ctx.shadowColor = CFG.centerFlareColor || CFG.glowColor;
  ctx.stroke();
  ctx.restore();
}

function drawPhonkWings(bars, bass) {
  const sc = CFG.spectrumConfig;
  const wingMult = Math.max(0.5, Math.min(1.8, sc.wingIntensity || 1.1));
  const glow = Math.max(18, Math.min(60, sc.glowIntensity || 42));
  const baseR = minDim * (0.22 + bass * 0.028);
  const halfPts = 40;
  const outerPts = [],
    innerPts = [];

  for (let side = 0; side < 2; side++) {
    for (let i = 0; i < halfPts; i++) {
      const idx = side === 0 ? i : halfPts - 1 - i;
      const u = idx / (halfPts - 1);
      const angle = side === 0 ? -Math.PI / 2 + u * Math.PI : Math.PI / 2 + (1 - u) * Math.PI;
      const upperLobe = Math.exp(-Math.pow((u - 0.27) / 0.17, 2)) * 1.25;
      const lowerLobe = Math.exp(-Math.pow((u - 0.78) / 0.14, 2)) * 0.65;
      const baseEnv = 0.30 + upperLobe + lowerLobe;
      const barIndex = Math.min(bars.length - 1, Math.floor(u * (bars.length * 0.85)));
      const audioVal = bars[barIndex];
      const flare = minDim * (0.045 + baseEnv * 0.13 * wingMult * (0.52 + audioVal * 0.75 + bass * 0.42));
      outerPts.push({ x: cx + Math.cos(angle) * (baseR + flare), y: cy + Math.sin(angle) * (baseR + flare) });
      innerPts.push({
        x: cx + Math.cos(angle) * (baseR + flare * 0.62),
        y: cy + Math.sin(angle) * (baseR + flare * 0.62),
      });
    }
  }

  ctx.save();
  drawSmoothClosedCurve(outerPts);
  ctx.fillStyle = 'rgba(7, 2, 14, 0.86)';
  ctx.shadowBlur = glow + 14;
  ctx.shadowColor = CFG.glowColor;
  ctx.fill();

  ctx.lineWidth = minDim * 0.036;
  ctx.strokeStyle = CFG.glowColor;
  ctx.shadowBlur = glow + 12;
  ctx.shadowColor = CFG.glowColor;
  ctx.stroke();

  ctx.lineWidth = minDim * 0.020;
  ctx.strokeStyle = CFG.primaryColor;
  ctx.shadowBlur = glow * 0.65;
  ctx.shadowColor = CFG.glowColor;
  ctx.stroke();

  ctx.lineWidth = minDim * 0.012;
  ctx.strokeStyle = CFG.waveCoreColor || '#ffffff';
  ctx.shadowBlur = 12;
  ctx.shadowColor = CFG.glowColor;
  ctx.stroke();

  if (sc.hasInnerRing) {
    drawSmoothClosedCurve(innerPts);
    ctx.lineWidth = minDim * 0.008;
    ctx.strokeStyle = CFG.waveCoreColor || '#ffffff';
    ctx.shadowBlur = 18;
    ctx.shadowColor = CFG.glowColor;
    ctx.stroke();
  }
  ctx.restore();

  drawCenterLogo(baseR * 0.92, bass);
}

function drawNeonRing(bars, bass) {
  const sc = CFG.spectrumConfig;
  const baseR = minDim * (0.21 + bass * 0.03);
  const maxBarLen = minDim * 0.22;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.shadowBlur = sc.glowIntensity || 24;
  ctx.shadowColor = CFG.primaryColor;
  for (let i = 0; i < bars.length; i++) {
    const angle = (i / bars.length) * Math.PI * 2 - Math.PI / 2;
    const barVal = sc.mirrored ? bars[Math.abs(i - Math.floor(bars.length / 2)) % bars.length] : bars[i];
    const barH = 12 + barVal * maxBarLen;
    ctx.strokeStyle = i % 2 === 0 ? CFG.primaryColor : CFG.glowColor;
    ctx.lineWidth = Math.max(4, Math.min(18, sc.lineWidth || minDim * 0.01));
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(Math.cos(angle) * baseR, Math.sin(angle) * baseR);
    ctx.lineTo(Math.cos(angle) * (baseR + barH), Math.sin(angle) * (baseR + barH));
    ctx.stroke();
  }
  ctx.restore();
  drawCenterLogo(baseR * 0.88, bass);
}

function drawDualBars(bars, bass) {
  const count = bars.length;
  const barW = (W * 0.88) / count;
  const startX = W * 0.06;
  const midY = H * 0.74;
  ctx.save();
  ctx.shadowBlur = CFG.spectrumConfig.glowIntensity || 18;
  ctx.shadowColor = CFG.glowColor;
  for (let i = 0; i < count; i++) {
    const h = 8 + bars[i] * (H * 0.14);
    ctx.fillStyle = i % 2 === 0 ? CFG.primaryColor : '#ffffff';
    ctx.fillRect(startX + i * barW, midY - h, barW * 0.62, h * 2);
  }
  ctx.restore();
  drawCenterLogo(minDim * (0.22 + bass * 0.03), bass);
}

function drawMirrorWave(bars, bass) {
  const sc = CFG.spectrumConfig;
  const midY = H * 0.73;
  const count = bars.length;
  const stepX = W / (count - 1);
  ctx.save();
  for (const dir of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(0, midY);
    for (let i = 0; i < count; i++) {
      const mirrorIdx = i < count / 2 ? i * 2 : (count - 1 - i) * 2;
      const val = bars[Math.min(count - 1, Math.max(0, mirrorIdx))];
      ctx.lineTo(i * stepX, midY + dir * (10 + val * (H * 0.13) * (0.8 + bass * 0.5)));
    }
    ctx.lineTo(W, midY);
    ctx.closePath();
    ctx.fillStyle = 'rgba(99, 102, 241, 0.22)';
    ctx.fill();
    ctx.lineWidth = Math.max(4, Math.min(16, sc.lineWidth || 8));
    ctx.strokeStyle = CFG.glowColor;
    ctx.shadowBlur = sc.glowIntensity || 30;
    ctx.shadowColor = CFG.primaryColor;
    ctx.stroke();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
  }
  ctx.restore();
  drawCenterLogo(minDim * (0.23 + bass * 0.03), bass);
}

function renderShortsFrame(bars, bass, t) {
  drawShortsBackground(bass, t);
  drawOverlays(bass, 'bg');
  drawShortsParticles(bass, t);

  if (CFG.effects.showPlaystationOrbs) {
    for (let i = 0; i < orbs.length; i++) {
      const o = orbs[i];
      const barVal = bars[(i * 4) % bars.length];
      const floatY = Math.sin(t * 2.4 + o.phase) * (minDim * 0.012);
      drawOrb(
        cx + o.dx * minDim,
        cy + o.dy * minDim + floatY,
        minDim * o.size * (0.92 + bass * 0.22 + barVal * 0.14),
        o.shape,
        o.bright * (0.78 + bass * 0.22)
      );
    }
  }

  if (CFG.spectrumStyle === 'neon-ring') {
    drawNeonRing(bars, bass);
  } else if (CFG.spectrumStyle === 'dual-bars') {
    drawDualBars(bars, bass);
  } else if (CFG.spectrumStyle === 'mirror-wave') {
    drawMirrorWave(bars, bass);
  } else {
    drawPhonkWings(bars, bass);
  }

  drawOverlays(bass, 'fg');

  ctx.save();
  ctx.textAlign = 'center';
  ctx.shadowBlur = 18;
  ctx.shadowColor = CFG.glowColor;
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 ' + Math.round(minDim * 0.044) + 'px sans-serif';
  ctx.fillText(TRACK_TITLE.slice(0, 30).toUpperCase(), cx, H * 0.87);

  ctx.shadowBlur = 10;
  ctx.fillStyle = CFG.primaryColor;
  ctx.font = '600 ' + Math.round(minDim * 0.025) + 'px sans-serif';
  ctx.fillText(CFG.channelName.toUpperCase(), cx, H * 0.91);
  ctx.restore();

  return canvas.toDataURL('image/jpeg', 0.90).slice(23);
}

window.renderFrame = (bars, bass, t) => {
  return IS_LONG_MODE ? renderLongEditFrame(bars, bass, t) : renderShortsFrame(bars, bass, t);
};
</script>
</body>
</html>`;
}

async function renderVideo(audioPath, outputPath, cfg, trackTitle, duration, isLongMode, slotMode) {
  const samples = decodePcmSamples(audioPath, slotMode);
  const totalFrames = Math.ceil(duration * FPS);
  const barCount = cfg.spectrumConfig.barCount;

  const renderW = isLongMode ? 1280 : 1080;
  const renderH = isLongMode ? 720 : 1920;

  console.log(
    isLongMode
      ? `LONG VIDEO MODE (${duration.toFixed(1)}s) | Auto Song Artwork + Full-Screen Motion Edit | 1920x1080`
      : `SHORTS MODE (${duration.toFixed(1)}s) | Template: ${cfg.templateName} (${cfg.spectrumStyle}) | ${renderW}x${renderH}`
  );

  let bgDataUrl = '';
  let logoDataUrl = '';
  let overlayAssets = [];

  if (isLongMode) {
    bgDataUrl =
      cfg.longVideoMode?.autoFetchArtwork !== false
        ? await fetchSongArtworkByName(trackTitle, cfg.bgUrl)
        : await fetchAsDataUrl(cfg.bgUrl);
  } else {
    const [bg, logo, ...overlayDataUrls] = await Promise.all([
      fetchAsDataUrl(cfg.bgUrl),
      fetchAsDataUrl(cfg.logoUrl),
      ...cfg.overlays.map((o) => fetchAsDataUrl(o.url)),
    ]);
    bgDataUrl = bg;
    logoDataUrl = logo;
    overlayAssets = cfg.overlays
      .map((o, idx) => ({ ...o, dataUrl: overlayDataUrls[idx] }))
      .filter((o) => Boolean(o.dataUrl));
  }

  const browser = await puppeteer.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
  });

  const ffmpegArgs = [
    '-y',
    '-f',
    'image2pipe',
    '-vcodec',
    'mjpeg',
    '-framerate',
    String(FPS),
    '-i',
    'pipe:0',
    '-i',
    audioPath,
  ];
  if (isLongMode) {
    ffmpegArgs.push('-vf', 'scale=1920:1080:flags=lanczos');
  }
  ffmpegArgs.push(
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    '-preset',
    'fast',
    '-crf',
    '18',
    '-c:a',
    'aac',
    '-b:a',
    '192k',
    '-shortest',
    outputPath
  );

  const ffmpeg = spawn('ffmpeg', ffmpegArgs);

  let ffmpegErr = '';
  ffmpeg.stderr.on('data', (d) => {
    ffmpegErr += d.toString().slice(-1500);
  });
  const ffmpegDone = new Promise((resolve, reject) => {
    ffmpeg.on('close', (code) =>
      code === 0 ? resolve() : reject(new Error(`FFmpeg failed (${code}): ${ffmpegErr}`))
    );
  });

  try {
    const page = await browser.newPage();
    await page.setViewport({ width: renderW, height: renderH, deviceScaleFactor: 1 });
    await page.setContent(
      buildHtml(cfg, trackTitle, bgDataUrl, logoDataUrl, overlayAssets, renderW, renderH, isLongMode)
    );
    await page.evaluate(() => window.initAssets());

    let prevBars = new Array(barCount).fill(0);
    let prevBass = 0;

    for (let f = 0; f < totalFrames; f++) {
      const sampleOffset = Math.floor((f / FPS) * 44100);
      const { bars, bass } = computeSpectrum(samples, sampleOffset, 2048, barCount, cfg.sensitivity);

      const smoothBars = bars.map((v, idx) =>
        v > prevBars[idx] ? prevBars[idx] * 0.25 + v * 0.75 : prevBars[idx] * 0.74 + v * 0.26
      );
      const smoothBass = bass > prevBass ? prevBass * 0.22 + bass * 0.78 : prevBass * 0.72 + bass * 0.28;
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
      if (f % 150 === 0) console.log(`[${slotMode.toUpperCase()}] Progress: ${Math.round((f / totalFrames) * 100)}%`);
    }

    ffmpeg.stdin.end();
    await ffmpegDone;
  } finally {
    await browser.close();
  }
}

async function runSingleSlot(slotMode) {
  let trackName = `unknown (${slotMode})`;
  let templateId = slotMode === 'short' ? 'phonk-wings' : 'auto-long-phonk-edit';

  try {
    console.log(`\n========== STARTING ${slotMode.toUpperCase()} SLOT ==========`);

    const { data: settingsRow } = await supabase
      .from('settings')
      .select('config')
      .eq('id', 1)
      .maybeSingle();

    const rawConfig = settingsRow?.config || {};
    const baseCfg = normalizeConfig(rawConfig);
    templateId = baseCfg.templateName || baseCfg.templateId;

    const boostedAudio = path.join(TMP_DIR, `boosted_${slotMode}.wav`);
    const localVideo = path.join(TMP_DIR, `output_${slotMode}.mp4`);

    let rawAudio = '';
    let cleanTitle = '';
    let driveFileToMove = null;

    // 1) Slot ke hisaab se Google Drive Doc se naya YouTube link dhundo
    const nextLink = await getNextYoutubeLinkFromDrive(slotMode);

    if (nextLink) {
      console.log(
        `[${slotMode.toUpperCase()}] Found new YouTube link in "${nextLink.sourceFile.name}": ${nextLink.ytUrl}`
      );
      const { mp3Path, ytTitle } = downloadYoutubeAudioAsMp3(nextLink.ytUrl, nextLink.ytId, slotMode);
      rawAudio = mp3Path;
      cleanTitle = ytTitle
        .replace(/#shorts/gi, '')
        .replace(/\s+/g, ' ')
        .trim();
      trackName = `${cleanTitle} [${nextLink.ytId}:${slotMode}]`;
      if (nextLink.isSingleLinkFile) {
        driveFileToMove = nextLink.sourceFile;
      }
    } else if (slotMode === 'long') {
      // 2) Long slot mein agar link nahi mila, to purane tarike se Drive audio file check karo
      const audioFile = await getNextAudioFile();
      if (!audioFile) {
        console.log('[LONG] Music-Queue mein koi naya Long YouTube link ya audio file nahi mili.');
        return;
      }
      trackName = audioFile.name;
      cleanTitle = path.parse(audioFile.name).name.replace(/[_-]+/g, ' ').trim();
      const ext = path.extname(audioFile.name) || '.mp3';
      rawAudio = path.join(TMP_DIR, `raw_${slotMode}${ext}`);
      console.log(`[LONG] Downloading audio from Drive: ${audioFile.name}`);
      await downloadDriveFile(audioFile.id, rawAudio);
      driveFileToMove = audioFile;
    } else {
      console.log(
        '[SHORT] Music-Queue mein "shorts" naam ka Google Doc (ya naya Short YouTube link) nahi mila.'
      );
      return;
    }

    // Short slot ko hamesha <= 59s rakho taaki YouTube Short hi bane
    const maxSec = slotMode === 'short' ? 59 : 0;
    processAudio(rawAudio, boostedAudio, baseCfg, maxSec);
    const duration = getAudioDuration(boostedAudio);

    const isLongMode = slotMode === 'long' && baseCfg.longVideoMode?.enabled !== false;

    let pickedViz = null;
    let effectiveRaw = rawConfig;
    if (!isLongMode) {
      pickedViz = pickNextVizFromPool(rawConfig);
      if (pickedViz) {
        const activeCount = rawConfig.vizPool.filter((v) => v && v.enabled !== false).length;
        console.log(
          `[SHORT] Auto-selected .viz template [${pickedViz.selectedIdx + 1}/${activeCount}]: ${pickedViz.name} (mode: ${pickedViz.mode})`
        );
        effectiveRaw = mergeVizTemplate(rawConfig, pickedViz.item);
      } else {
        effectiveRaw = { ...rawConfig, aspectRatio: '9:16' };
      }
    }

    const cfg = normalizeConfig(effectiveRaw);
    templateId = isLongMode ? 'auto-long-phonk-edit' : pickedViz?.name || cfg.templateName || cfg.templateId;

    await renderVideo(boostedAudio, localVideo, cfg, cleanTitle, duration, isLongMode, slotMode);

    const isShort = !isLongMode;
    const ytTitle = isShort ? `${cleanTitle} #Shorts` : `${cleanTitle} (Phonk Bass Boosted)`;
    console.log(`[${slotMode.toUpperCase()}] Uploading to YouTube (${YOUTUBE_PRIVACY}): ${ytTitle}`);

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
    console.log(`[${slotMode.toUpperCase()}] Uploaded successfully: ${youtubeUrl}`);

    if (driveFileToMove) {
      await drive.files.update({
        fileId: driveFileToMove.id,
        addParents: DRIVE_DONE_FOLDER_ID,
        removeParents: DRIVE_QUEUE_FOLDER_ID,
        fields: 'id, parents',
      });
    }

    if (pickedViz) {
      const updatedConfig = {
        ...rawConfig,
        vizRotation: {
          ...(rawConfig.vizRotation || {}),
          enabled: true,
          mode: pickedViz.mode,
          lastIndex: pickedViz.selectedIdx,
          lastUsedId: pickedViz.id,
          lastUsedName: pickedViz.name,
        },
      };
      await supabase.from('settings').update({ config: updatedConfig }).eq('id', 1);
      console.log(`[SHORT] Updated vizRotation pointer -> lastUsed: ${pickedViz.name}`);
    }

    await supabase.from('uploads_log').insert({
      track_name: trackName,
      template_id: templateId,
      status: 'uploaded',
      youtube_url: youtubeUrl,
    });

    console.log(`[${slotMode.toUpperCase()}] Done! Logged to Supabase.`);
  } catch (err) {
    console.error(`[${slotMode.toUpperCase()}] Automation failed:`, err);
    await supabase.from('uploads_log').insert({
      track_name: trackName,
      template_id: templateId,
      status: `failed: ${String(err.message || err).slice(0, 180)}`,
      youtube_url: null,
    });
    throw err;
  }
}

async function main() {
  const mode = String(UPLOAD_MODE || 'long').trim().toLowerCase();
  const slots = mode === 'both' ? ['short', 'long'] : mode === 'short' ? ['short'] : ['long'];

  let hadError = false;
  for (const slot of slots) {
    try {
      await runSingleSlot(slot);
    } catch {
      hadError = true;
    }
  }

  if (hadError) {
    process.exit(1);
  }
}

main();
