import JSZip from 'jszip';
import type {
  CustomVizBgTintStyle,
  CustomVizBlendMode,
  CustomVizOverlayRole,
  CustomVizParticleType,
  CustomVizSpectrumStyle,
  ExtractedVizArchive,
  ExtractedVizImage,
  VizAnalysisOverlayRaw,
  VizAnalysisResult,
} from '../types';
import { readLocalStorage, writeLocalStorage } from './storage';

const GEMINI_KEY_STORAGE = 'autobeat:gemini_api_key';
const MAX_SCENE_SUMMARY_CHARS = 15000;
const MAX_THUMBNAIL_DIM = 384;
const GEMINI_ENDPOINT =
  'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent';

export function getEnvGeminiApiKey(): string {
  const raw = import.meta.env.VITE_GEMINI_API_KEY;
  return typeof raw === 'string' ? raw.trim() : '';
}

export function loadGeminiApiKey(): string {
  const envKey = getEnvGeminiApiKey();
  if (envKey.length > 0) {
    return envKey;
  }
  return readLocalStorage(GEMINI_KEY_STORAGE)?.trim() ?? '';
}

export function saveGeminiApiKey(key: string): boolean {
  return writeLocalStorage(GEMINI_KEY_STORAGE, key.trim());
}

/**
 * Detect image MIME type strictly from binary magic bytes so extensionless
 * Avee Player archive entries (e.g., `1000155902`, `10`, `11`) are recognized.
 */
export function detectImageMimeFromMagicBytes(bytes: Uint8Array): string | null {
  if (bytes.length < 12) {
    return null;
  }
  // PNG: 89 50 4E 47
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return 'image/png';
  }
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  // WebP: 52 49 46 46 .... 57 45 42 50
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  // GIF: 47 49 46 38
  if (
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38
  ) {
    return 'image/gif';
  }
  return null;
}

export function extensionForMime(mimeType: string): string {
  switch (mimeType) {
    case 'image/png':
      return '.png';
    case 'image/jpeg':
      return '.jpg';
    case 'image/webp':
      return '.webp';
    case 'image/gif':
      return '.gif';
    default:
      return '.bin';
  }
}

const RELEVANT_KEY_RE =
  /(type|name|id|ver|obj|elem|comp|layer|color|tint|hue|sat|lum|alpha|opac|blend|mode|spec|bar|band|freq|audio|beat|bass|shake|part|emit|ring|circ|rad|wave|mirror|line|width|stroke|glow|blur|shadow|img|image|tex|res|file|src|pos|scale|size|rot|angle|vis|hide|show|speed|count|height|freq|gain|smooth|custom)/i;

function summarizeJsonNode(value: unknown, depth = 0): unknown {
  if (depth > 8) {
    return '[depth-limit]';
  }
  if (value === null || typeof value === 'boolean' || typeof value === 'number') {
    if (typeof value === 'number' && !Number.isFinite(value)) {
      return null;
    }
    return typeof value === 'number' ? Number(value.toFixed(4)) : value;
  }
  if (typeof value === 'string') {
    if (value.length > 220) {
      // Strip giant embedded base64/data blobs
      return `[trimmed:${value.length}chars]`;
    }
    return value;
  }
  if (Array.isArray(value)) {
    const limit = depth <= 2 ? 40 : 16;
    const out: unknown[] = [];
    for (let i = 0; i < Math.min(value.length, limit); i += 1) {
      out.push(summarizeJsonNode(value[i], depth + 1));
    }
    if (value.length > limit) {
      out.push(`[+${value.length - limit} more items]`);
    }
    return out;
  }
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    const keys = Object.keys(record);
    let kept = 0;
    for (const key of keys) {
      if (kept >= 48) {
        out._truncatedKeys = keys.length - kept;
        break;
      }
      const child = record[key];
      const keepKey = depth <= 1 || RELEVANT_KEY_RE.test(key) || keys.length <= 12;
      if (!keepKey) {
        continue;
      }
      out[key] = summarizeJsonNode(child, depth + 1);
      kept += 1;
    }
    return out;
  }
  return undefined;
}

export function summarizeSceneJson(rawText: string): string {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return '{}';
  }
  try {
    const parsed: unknown = JSON.parse(trimmed);
    const summarized = summarizeJsonNode(parsed, 0);
    const serialized = JSON.stringify(summarized, null, 2);
    if (serialized.length <= MAX_SCENE_SUMMARY_CHARS) {
      return serialized;
    }
    // Compact JSON retry if pretty format exceeded 15k chars
    const compact = JSON.stringify(summarized);
    if (compact.length <= MAX_SCENE_SUMMARY_CHARS) {
      return compact;
    }
    return compact.slice(0, MAX_SCENE_SUMMARY_CHARS - 32) + '\n... [truncated]';
  } catch {
    return trimmed.slice(0, MAX_SCENE_SUMMARY_CHARS);
  }
}

function loadImageFromBlobUrl(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to decode extracted image'));
    img.src = url;
  });
}

async function createThumbnailFromBlob(
  blob: Blob,
  mimeType: string
): Promise<{
  width: number;
  height: number;
  previewUrl: string;
  base64: string;
  thumbnailMime: 'image/png' | 'image/jpeg';
}> {
  const previewUrl = URL.createObjectURL(blob);
  const img = await loadImageFromBlobUrl(previewUrl);
  const natW = img.naturalWidth || 1;
  const natH = img.naturalHeight || 1;

  const scale = Math.min(1, MAX_THUMBNAIL_DIM / Math.max(natW, natH));
  const targetW = Math.max(1, Math.round(natW * scale));
  const targetH = Math.max(1, Math.round(natH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not initialize offscreen canvas for thumbnail resizing');
  }

  ctx.clearRect(0, 0, targetW, targetH);
  ctx.drawImage(img, 0, 0, targetW, targetH);

  // Preserve transparency for PNG/WebP/GIF overlays and emblems
  const thumbnailMime: 'image/png' | 'image/jpeg' =
    mimeType === 'image/jpeg' ? 'image/jpeg' : 'image/png';
  const dataUrl =
    thumbnailMime === 'image/jpeg'
      ? canvas.toDataURL('image/jpeg', 0.78)
      : canvas.toDataURL('image/png');
  const commaIndex = dataUrl.indexOf(',');
  const base64 = commaIndex >= 0 ? dataUrl.slice(commaIndex + 1) : '';

  return {
    width: natW,
    height: natH,
    previewUrl,
    base64,
    thumbnailMime,
  };
}

export async function createReferenceThumbnail(file: File): Promise<{
  base64: string;
  mimeType: 'image/png' | 'image/jpeg';
}> {
  const mime = file.type === 'image/jpeg' ? 'image/jpeg' : 'image/png';
  const res = await createThumbnailFromBlob(file, mime);
  URL.revokeObjectURL(res.previewUrl);
  return {
    base64: res.base64,
    mimeType: res.thumbnailMime,
  };
}

export interface UnpackVizCallbacks {
  onStep?: (step: 'unzip' | 'extract') => void;
}

export async function unpackVizArchive(
  file: File,
  callbacks: UnpackVizCallbacks = {}
): Promise<ExtractedVizArchive> {
  callbacks.onStep?.('unzip');
  let zip: JSZip;
  try {
    const buffer = await file.arrayBuffer();
    zip = await JSZip.loadAsync(buffer);
  } catch {
    throw new Error('Invalid .viz archive. Please upload a valid Avee Player .viz or .zip file.');
  }

  callbacks.onStep?.('extract');

  const entries = Object.values(zip.files).filter(
    (entry) =>
      !entry.dir &&
      !entry.name.startsWith('__MACOSX/') &&
      !entry.name.split('/').pop()?.startsWith('._')
  );

  let sceneEntry: JSZip.JSZipObject | null = null;
  let largestJsonEntry: JSZip.JSZipObject | null = null;
  let largestJsonSize = -1;

  const images: ExtractedVizImage[] = [];

  for (const entry of entries) {
    const lowerName = entry.name.toLowerCase();
    const baseName = entry.name.split('/').pop() ?? entry.name;

    if (lowerName.endsWith('.json')) {
      const bytes = await entry.async('uint8array');
      if (lowerName.endsWith('scene.json')) {
        sceneEntry = entry;
      }
      if (bytes.byteLength > largestJsonSize) {
        largestJsonSize = bytes.byteLength;
        largestJsonEntry = entry;
      }
      continue;
    }

    const bytes = await entry.async('uint8array');
    const detectedMime = detectImageMimeFromMagicBytes(bytes);
    if (!detectedMime) {
      continue;
    }

    const arrayBuffer = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength
    ) as ArrayBuffer;
    const blob = new Blob([arrayBuffer], { type: detectedMime });

    try {
      const thumb = await createThumbnailFromBlob(blob, detectedMime);
      images.push({
        filename: baseName || entry.name,
        blob,
        mimeType: detectedMime,
        width: thumb.width,
        height: thumb.height,
        previewUrl: thumb.previewUrl,
        thumbnailBase64: thumb.base64,
        thumbnailMime: thumb.thumbnailMime,
        sizeBytes: blob.size,
      });
    } catch {
      // Skip undecodable binary entries safely
    }
  }

  const chosenScene = sceneEntry ?? largestJsonEntry;
  let sceneJsonSummary = '{}';
  let sceneFileName: string | null = null;

  if (chosenScene) {
    try {
      const rawJson = await chosenScene.async('string');
      sceneJsonSummary = summarizeSceneJson(rawJson);
      sceneFileName = chosenScene.name.split('/').pop() ?? chosenScene.name;
    } catch {
      sceneJsonSummary = '{}';
    }
  }

  if (!chosenScene && images.length === 0) {
    throw new Error('No scene.json or recognizable images found inside this .viz file.');
  }

  return {
    fileName: file.name,
    sceneJsonSummary,
    sceneFileName,
    images,
  };
}

export function revokeExtractedImageUrls(images: readonly ExtractedVizImage[]): void {
  for (const img of images) {
    if (img.previewUrl.startsWith('blob:')) {
      URL.revokeObjectURL(img.previewUrl);
    }
  }
}

const VALID_ROLES: readonly CustomVizOverlayRole[] = [
  'ring_glow',
  'frame',
  'corner_fx',
  'floating_icon',
  'texture',
];

const VALID_BLENDS: readonly CustomVizBlendMode[] = [
  'screen',
  'lighter',
  'source-over',
];

const VALID_SPECTRUM_STYLES: readonly CustomVizSpectrumStyle[] = [
  'phonk-wings',
  'neon-ring',
  'dual-bars',
  'mirror-wave',
];

const VALID_PARTICLES: readonly CustomVizParticleType[] = [
  'sparks',
  'orbs',
  'embers',
  'none',
];

const VALID_BG_TINT_STYLES: readonly CustomVizBgTintStyle[] = [
  'color-grade',
  'grayscale-tint',
  'none',
];

function sanitizeHex(value: unknown, fallback: string): string {
  if (typeof value !== 'string') {
    return fallback;
  }
  const trimmed = value.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) {
    return trimmed.toLowerCase();
  }
  if (/^[0-9a-fA-F]{6}$/.test(trimmed)) {
    return `#${trimmed.toLowerCase()}`;
  }
  return fallback;
}

function sanitizeNullableHex(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  if (!trimmed || trimmed.toLowerCase() === 'null' || trimmed.toLowerCase() === 'none') {
    return null;
  }
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) {
    return trimmed.toLowerCase();
  }
  if (/^[0-9a-fA-F]{6}$/.test(trimmed)) {
    return `#${trimmed.toLowerCase()}`;
  }
  return null;
}

function clampFloat(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(min, Math.min(max, value));
}

function matchExactFilename(
  candidate: unknown,
  validNames: ReadonlySet<string>
): string | null {
  if (typeof candidate !== 'string') {
    return null;
  }
  const trimmed = candidate.trim();
  if (!trimmed || trimmed.toLowerCase() === 'null') {
    return null;
  }
  if (validNames.has(trimmed)) {
    return trimmed;
  }
  const base = trimmed.split('/').pop() ?? trimmed;
  if (validNames.has(base)) {
    return base;
  }
  // Case-insensitive match fallback
  const lower = base.toLowerCase();
  for (const name of validNames) {
    if (name.toLowerCase() === lower) {
      return name;
    }
  }
  return null;
}

export function sanitizeVizAnalysis(
  raw: unknown,
  archive: ExtractedVizArchive
): VizAnalysisResult {
  const validNames = new Set(archive.images.map((i) => i.filename));
  const record =
    typeof raw === 'object' && raw !== null
      ? (raw as Record<string, unknown>)
      : {};

  const backgroundFile = matchExactFilename(record.backgroundFile, validNames);
  const logoFile = matchExactFilename(record.logoFile, validNames);

  const rawOverlays = Array.isArray(record.overlayFiles) ? record.overlayFiles : [];
  const overlayFiles: VizAnalysisOverlayRaw[] = [];
  const seenOverlays = new Set<string>();

  for (const item of rawOverlays) {
    if (typeof item !== 'object' || item === null) {
      continue;
    }
    const ov = item as Record<string, unknown>;
    const filename = matchExactFilename(ov.filename, validNames);
    if (!filename || seenOverlays.has(filename)) {
      continue;
    }
    seenOverlays.add(filename);

    const role =
      typeof ov.role === 'string' && VALID_ROLES.includes(ov.role as CustomVizOverlayRole)
        ? (ov.role as CustomVizOverlayRole)
        : 'ring_glow';

    const blendMode =
      typeof ov.blendMode === 'string' && VALID_BLENDS.includes(ov.blendMode as CustomVizBlendMode)
        ? (ov.blendMode as CustomVizBlendMode)
        : 'screen';

    overlayFiles.push({
      filename,
      role,
      x: clampFloat(ov.x, 0, 1, 0.5),
      y: clampFloat(ov.y, 0, 1, 0.46),
      scale: clampFloat(ov.scale, 0.05, 3.0, 1.0),
      opacity: clampFloat(ov.opacity, 0.05, 1.0, 0.85),
      blendMode,
      beatReactive: typeof ov.beatReactive === 'boolean' ? ov.beatReactive : true,
    });
  }

  const specObj =
    typeof record.spectrumConfig === 'object' && record.spectrumConfig !== null
      ? (record.spectrumConfig as Record<string, unknown>)
      : {};

  const fxObj =
    typeof record.effects === 'object' && record.effects !== null
      ? (record.effects as Record<string, unknown>)
      : {};

  const spectrumStyle =
    typeof record.spectrumStyle === 'string' &&
    VALID_SPECTRUM_STYLES.includes(record.spectrumStyle as CustomVizSpectrumStyle)
      ? (record.spectrumStyle as CustomVizSpectrumStyle)
      : 'phonk-wings';

  const particleType =
    typeof fxObj.particleType === 'string' &&
    VALID_PARTICLES.includes(fxObj.particleType as CustomVizParticleType)
      ? (fxObj.particleType as CustomVizParticleType)
      : 'sparks';

  const baseName = archive.fileName.replace(/\.(viz|zip)$/i, '').trim() || 'Cloned Viz';
  const templateName =
    typeof record.templateName === 'string' && record.templateName.trim().length > 0
      ? record.templateName.trim().slice(0, 60)
      : `${baseName} Clone`;

  const waveOuterGlowColor = sanitizeHex(
    record.waveOuterGlowColor,
    sanitizeHex(record.glowColor, sanitizeHex(record.primaryColor, '#4f6bff'))
  );
  const glowColor = sanitizeHex(record.glowColor, waveOuterGlowColor);
  const primaryColor = sanitizeHex(record.primaryColor, waveOuterGlowColor);
  const secondaryColor = sanitizeHex(record.secondaryColor, '#1e293b');
  const waveCoreColor = sanitizeHex(record.waveCoreColor, '#ffffff');
  const logoGlowColor = sanitizeHex(record.logoGlowColor, glowColor);
  const centerFlareColor = sanitizeNullableHex(record.centerFlareColor);
  const bgTintColor = sanitizeHex(record.bgTintColor, '#1e293b');

  const bgTintStyle: CustomVizBgTintStyle =
    typeof record.bgTintStyle === 'string' &&
    VALID_BG_TINT_STYLES.includes(record.bgTintStyle as CustomVizBgTintStyle)
      ? (record.bgTintStyle as CustomVizBgTintStyle)
      : record.bgGrayscaleTint === false
      ? 'none'
      : 'color-grade';

  const bgTintStrength = clampFloat(
    record.bgTintStrength,
    0,
    1,
    bgTintStyle === 'none' ? 0 : 0.72
  );

  return {
    templateName,
    backgroundFile,
    logoFile,
    overlayFiles,
    primaryColor,
    secondaryColor,
    glowColor,
    bgTintColor,
    bgTintStrength,
    bgTintStyle,
    bgGrayscaleTint: bgTintStyle === 'grayscale-tint',
    waveCoreColor,
    waveOuterGlowColor,
    centerFlareColor,
    logoGlowColor,
    spectrumStyle,
    spectrumConfig: {
      mirrored: typeof specObj.mirrored === 'boolean' ? specObj.mirrored : true,
      lineWidth: Math.round(clampFloat(specObj.lineWidth, 2, 32, 12)),
      glowIntensity: Math.round(clampFloat(specObj.glowIntensity, 0, 80, 48)),
      barCount: Math.round(clampFloat(specObj.barCount, 16, 96, 48)),
      hasInnerRing: typeof specObj.hasInnerRing === 'boolean' ? specObj.hasInnerRing : true,
      wingIntensity: clampFloat(specObj.wingIntensity, 0.2, 2.0, 1.0),
    },
    effects: {
      bassShake: Math.round(clampFloat(fxObj.bassShake, 0, 100, 65)),
      particleType,
      particleDensity: Math.round(clampFloat(fxObj.particleDensity, 0, 100, 60)),
      showPlaystationOrbs:
        typeof fxObj.showPlaystationOrbs === 'boolean' ? fxObj.showPlaystationOrbs : false,
    },
  };
}

function stripMarkdownFences(text: string): string {
  const trimmed = text.trim();
  const fenceMatch = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  return fenceMatch ? fenceMatch[1].trim() : trimmed;
}

const SYSTEM_PROMPT = `You are an expert Avee Player music visualizer reverse-engineer.
Analyze the uploaded Reference Screenshot pixel-by-pixel, the summarized Avee Player scene.json, and all extracted image thumbnails (labeled by exact zip filename).
Do NOT default to purple. Extract the ACTUAL colors visible in the screenshot separately for:
  1. bgTintColor (e.g., deep crimson/red #c81e1e if the background has a red/warm color grade) and bgTintStrength (0.0 to 1.0).
  2. bgTintStyle: "color-grade" (preserves dark shadows & adds rich colored midtones/highlights like Avee Player), "grayscale-tint", or "none".
  3. waveCoreColor (usually bright white #ffffff if the inner stroke is white-hot).
  4. waveOuterGlowColor (the exact outer neon bloom color around the wave, e.g., electric blue/indigo #4f6bff or #6366f1, NOT purple unless actually purple).
  5. centerFlareColor (hex or null — if there is a warm orange/red/cyan light flare or glowing logo rim inside/near the center circle, extract it).
  6. logoGlowColor (tint/glow color for the center emblem if the reference logo is tinted).

Return STRICT JSON matching EXACTLY this schema (no markdown fences, no commentary):
{
  "templateName": "<descriptive_name>",
  "backgroundFile": "<exact_zip_filename_or_null>",
  "logoFile": "<exact_zip_filename_or_null>",
  "overlayFiles": [
    {
      "filename": "<exact_zip_filename>",
      "role": "ring_glow | frame | corner_fx | floating_icon | texture",
      "x": 0.5,
      "y": 0.46,
      "scale": 1.0,
      "opacity": 0.85,
      "blendMode": "screen | lighter | source-over",
      "beatReactive": true
    }
  ],
  "primaryColor": "<exact_hex_from_reference>",
  "secondaryColor": "<exact_hex_from_reference>",
  "glowColor": "<exact_hex_from_reference>",
  "bgTintColor": "<exact_hex_from_reference>",
  "bgTintStrength": 0.75,
  "bgTintStyle": "color-grade | grayscale-tint | none",
  "waveCoreColor": "<exact_hex_from_reference>",
  "waveOuterGlowColor": "<exact_hex_from_reference>",
  "centerFlareColor": "<exact_hex_from_reference_or_null>",
  "logoGlowColor": "<exact_hex_from_reference>",
  "spectrumStyle": "phonk-wings | neon-ring | dual-bars | mirror-wave",
  "spectrumConfig": {
    "mirrored": true,
    "lineWidth": 14,
    "glowIntensity": 48,
    "barCount": 48,
    "hasInnerRing": true,
    "wingIntensity": 1.0
  },
  "effects": {
    "bassShake": 65,
    "particleType": "sparks | orbs | embers | none",
    "particleDensity": 60,
    "showPlaystationOrbs": false
  }
}
Rules:
- Only reference filenames that actually exist in the provided list of extracted images.
- Pick the widest/atmospheric backdrop image as backgroundFile (or null if none).
- Pick the central circular emblem/character/icon as logoFile (or null if none).
- Put ring glows, frames, flares, textures, or floating symbols in overlayFiles.
- Match the dominant colors from the Reference Screenshot pixel-by-pixel — NEVER copy placeholder names or invent purple hues when the screenshot shows red, blue, cyan, orange, green, or white.
- Choose "phonk-wings" for symmetrical multi-lobe phonk waves wrapping the center circle, "neon-ring" for circular spectrums, "dual-bars" for mirrored bars, "mirror-wave" for horizontal mirrored waves.
- Return all non-null colors in lowercase #rrggbb format.`;

interface GeminiPart {
  text?: string;
  inline_data?: {
    mime_type: string;
    data: string;
  };
}

interface GeminiResponseJson {
  candidates?: Array<{
    content?: {
      parts?: Array<{ text?: string; thought?: boolean }>;
    };
  }>;
  error?: {
    message?: string;
    code?: number;
  };
}

export async function analyzeVizWithGemini(
  archive: ExtractedVizArchive,
  apiKey: string,
  referenceScreenshot?: File | null
): Promise<VizAnalysisResult> {
  const cleanKey = apiKey.trim();
  if (!cleanKey) {
    throw new Error('Gemini API key is required. Enter your key in the cloner card.');
  }

  const parts: GeminiPart[] = [];

  parts.push({
    text: `${SYSTEM_PROMPT}\n\nArchive file: "${archive.fileName}"\nScene file: "${archive.sceneFileName ?? 'none'}"\nAvailable extracted image filenames (${archive.images.length}): ${archive.images
      .map((i) => `"${i.filename}" (${i.width}x${i.height}, ${i.mimeType})`)
      .join(', ')}\n\nSummarized scene.json:\n${archive.sceneJsonSummary}`,
  });

  // Cap thumbnails sent to keep payload compact & fast
  const maxImagesToSend = 12;
  for (const img of archive.images.slice(0, maxImagesToSend)) {
    parts.push({
      text: `Image file: "${img.filename}" (${img.width}x${img.height}, ${img.mimeType})`,
    });
    parts.push({
      inline_data: {
        mime_type: img.thumbnailMime,
        data: img.thumbnailBase64,
      },
    });
  }

  if (referenceScreenshot) {
    const refThumb = await createReferenceThumbnail(referenceScreenshot);
    parts.push({
      text: 'Reference Screenshot (AUTHORITATIVE color & layout reference — inspect pixel-by-pixel for bgTintColor, waveOuterGlowColor, waveCoreColor, centerFlareColor, and logoGlowColor):',
    });
    parts.push({
      inline_data: {
        mime_type: refThumb.mimeType,
        data: refThumb.base64,
      },
    });
  }

  let response: Response;
  try {
    response = await fetch(`${GEMINI_ENDPOINT}?key=${encodeURIComponent(cleanKey)}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts,
          },
        ],
        generationConfig: {
          responseMimeType: 'application/json',
          temperature: 0.2,
        },
      }),
    });
  } catch (err) {
    throw new Error(
      `Network error contacting Gemini API: ${
        err instanceof Error ? err.message : 'check your connection'
      }`
    );
  }

  const data = (await response.json().catch(() => null)) as GeminiResponseJson | null;

  if (!response.ok) {
    const apiMsg = data?.error?.message ?? `HTTP ${response.status}`;
    throw new Error(`Gemini API error: ${apiMsg}`);
  }

  const rawText = data?.candidates?.[0]?.content?.parts
    ?.filter((p) => !p.thought)
    .map((p) => p.text ?? '')
    .join('')
    .trim();

  if (!rawText) {
    throw new Error('Gemini returned an empty analysis response. Please try again.');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(stripMarkdownFences(rawText));
  } catch {
    throw new Error('Gemini returned invalid JSON. Please try extracting again.');
  }

  return sanitizeVizAnalysis(parsed, archive);
}

/**
 * Derive a clean human-readable template name from a `.viz` / `.zip` filename.
 * Strips extension, duplicate counters like `(1)`, and normalizes underscores/dashes.
 */
export function cleanVizTemplateName(fileName: string): string {
  const withoutExt = fileName.replace(/\.(viz|zip)$/i, '');
  const withoutCounters = withoutExt.replace(/\s*\(\d+\)\s*$/g, '').replace(/\s+\[\d+\]\s*$/g, '');
  const spaced = withoutCounters.replace(/[_]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
  if (!spaced) {
    return 'Cloned Viz';
  }
  return spaced.slice(0, 60);
}

function delayMs(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

/**
 * Retry a failed Gemini analysis call once after a short backoff so a transient
 * rate limit (429) or hiccup never drops a template unnecessarily during batch runs.
 */
export async function analyzeVizWithRetry(
  archive: ExtractedVizArchive,
  apiKey: string,
  referenceScreenshot?: File | null,
  retries = 1,
  retryDelayMs = 2000
): Promise<VizAnalysisResult> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      return await analyzeVizWithGemini(archive, apiKey, referenceScreenshot);
    } catch (err) {
      lastError = err;
      if (attempt < retries) {
        await delayMs(retryDelayMs);
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Gemini analysis failed');
}
