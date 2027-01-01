import { readLocalJson, writeLocalJson } from './storage';
import { isSupabaseConnected, supabase } from './supabase';
import { extensionForMime } from './vizImporter';
import type {
  AspectRatio,
  CustomVizBgTintStyle,
  CustomVizBlendMode,
  CustomVizConfig,
  CustomVizOverlay,
  CustomVizOverlayRole,
  CustomVizParticleType,
  CustomVizSpectrumStyle,
  LongVideoModeConfig,
  PrivacySetting,
  TemplateId,
  UploadLog,
  VisualizerConfig,
  VizPoolItem,
  VizRotationConfig,
  VizRotationMode,
} from '../types';

export const CONFIG_STORAGE_KEY = 'autobeat:config';
export const STORAGE_BUCKET = 'visualizer-assets';
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
export const MAX_LOCAL_DATA_URL_BYTES = 1.5 * 1024 * 1024;

export const DEFAULT_LONG_VIDEO_MODE: LongVideoModeConfig = {
  enabled: true,
  autoFetchArtwork: true,
  zoomIntensity: 75,
  shakeIntensity: 70,
  beatFlash: true,
  hueShiftDrops: true,
};

export const DEFAULT_VIZ_ROTATION: VizRotationConfig = {
  enabled: true,
  mode: 'sequential',
  lastIndex: -1,
  lastUsedId: null,
  lastUsedName: null,
};

export const DEFAULT_CONFIG: VisualizerConfig = {
  templateId: 'phonk',
  primaryColor: '#00f0ff',
  secondaryColor: '#8b5cf6',
  glowColor: '#00f0ff',
  shakeIntensity: 60,
  particleDensity: 50,
  aspectRatio: '9:16',
  watermark: '',
  channelName: '',
  sensitivity: 1.0,
  bassBoost: true,
  bassGainDb: 7,
  backgroundUrl: null,
  logoUrl: null,
  privacy: 'private',
  autoMetadata: true,
  scheduleLabel: '7:00 PM IST',
  customViz: null,
  longVideoMode: { ...DEFAULT_LONG_VIDEO_MODE },
  vizPool: [],
  vizRotation: { ...DEFAULT_VIZ_ROTATION },
};

const VALID_TEMPLATES: readonly TemplateId[] = [
  'phonk',
  'cyber',
  'inferno',
  'glitch',
  'custom-viz',
];
const VALID_RATIOS: readonly AspectRatio[] = ['9:16', '16:9'];
const VALID_PRIVACY: readonly PrivacySetting[] = ['private', 'unlisted', 'public'];
const VALID_ROLES: readonly CustomVizOverlayRole[] = [
  'ring_glow',
  'frame',
  'corner_fx',
  'floating_icon',
  'texture',
];
const VALID_BLENDS: readonly CustomVizBlendMode[] = ['screen', 'lighter', 'source-over'];
const VALID_SPECTRUM_STYLES: readonly CustomVizSpectrumStyle[] = [
  'phonk-wings',
  'neon-ring',
  'dual-bars',
  'mirror-wave',
];
const VALID_PARTICLES: readonly CustomVizParticleType[] = ['sparks', 'orbs', 'embers', 'none'];
const VALID_BG_TINT_STYLES: readonly CustomVizBgTintStyle[] = [
  'color-grade',
  'grayscale-tint',
  'none',
];
const VALID_ROTATION_MODES: readonly VizRotationMode[] = ['sequential', 'random'];
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(min, Math.min(max, Math.round(value)));
}

function clampFloat(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(min, Math.min(max, value));
}

function sanitizeHexColor(value: unknown, fallback: string): string {
  if (typeof value === 'string' && HEX_COLOR_RE.test(value.trim())) {
    return value.trim().toLowerCase();
  }
  return fallback;
}

function sanitizeAssetUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.trim().length === 0) {
    return null;
  }
  const trimmed = value.trim();
  // Never rehydrate broken blob: URLs from storage
  if (trimmed.startsWith('blob:')) {
    return null;
  }
  return trimmed;
}

function normalizeCustomViz(
  input: unknown,
  fallbackGlow: string
): CustomVizConfig | null {
  if (typeof input !== 'object' || input === null) {
    return null;
  }
  const record = input as Record<string, unknown>;
  const spec =
    typeof record.spectrumConfig === 'object' && record.spectrumConfig !== null
      ? (record.spectrumConfig as Record<string, unknown>)
      : {};
  const fx =
    typeof record.effects === 'object' && record.effects !== null
      ? (record.effects as Record<string, unknown>)
      : {};

  const rawOverlays = Array.isArray(record.overlays) ? record.overlays : [];
  const overlays: CustomVizOverlay[] = [];
  for (const item of rawOverlays) {
    if (typeof item !== 'object' || item === null) {
      continue;
    }
    const ov = item as Record<string, unknown>;
    const filename = typeof ov.filename === 'string' ? ov.filename : '';
    if (!filename) {
      continue;
    }
    overlays.push({
      filename,
      url: sanitizeAssetUrl(ov.url),
      role:
        typeof ov.role === 'string' && VALID_ROLES.includes(ov.role as CustomVizOverlayRole)
          ? (ov.role as CustomVizOverlayRole)
          : 'ring_glow',
      x: clampFloat(ov.x, 0, 1, 0.5),
      y: clampFloat(ov.y, 0, 1, 0.46),
      scale: clampFloat(ov.scale, 0.05, 3, 1.0),
      opacity: clampFloat(ov.opacity, 0.05, 1, 0.85),
      blendMode:
        typeof ov.blendMode === 'string' && VALID_BLENDS.includes(ov.blendMode as CustomVizBlendMode)
          ? (ov.blendMode as CustomVizBlendMode)
          : 'screen',
      beatReactive: typeof ov.beatReactive === 'boolean' ? ov.beatReactive : true,
    });
  }

  const legacyGrayscale =
    typeof record.bgGrayscaleTint === 'boolean' ? record.bgGrayscaleTint : true;
  const bgTintStyle: CustomVizBgTintStyle =
    typeof record.bgTintStyle === 'string' &&
    VALID_BG_TINT_STYLES.includes(record.bgTintStyle as CustomVizBgTintStyle)
      ? (record.bgTintStyle as CustomVizBgTintStyle)
      : legacyGrayscale
      ? 'color-grade'
      : 'none';

  const rawFlare = record.centerFlareColor;
  const centerFlareColor =
    typeof rawFlare === 'string' && HEX_COLOR_RE.test(rawFlare.trim())
      ? rawFlare.trim().toLowerCase()
      : null;

  return {
    templateName:
      typeof record.templateName === 'string' && record.templateName.trim().length > 0
        ? record.templateName.trim().slice(0, 60)
        : 'Cloned Viz',
    bgTintColor: sanitizeHexColor(record.bgTintColor, '#1e293b'),
    bgTintStrength: clampFloat(record.bgTintStrength, 0, 1, bgTintStyle === 'none' ? 0 : 0.72),
    bgTintStyle,
    bgGrayscaleTint: bgTintStyle === 'grayscale-tint',
    waveCoreColor: sanitizeHexColor(record.waveCoreColor, '#ffffff'),
    waveOuterGlowColor: sanitizeHexColor(record.waveOuterGlowColor, fallbackGlow),
    centerFlareColor,
    logoGlowColor: sanitizeHexColor(record.logoGlowColor, fallbackGlow),
    spectrumStyle:
      typeof record.spectrumStyle === 'string' &&
      VALID_SPECTRUM_STYLES.includes(record.spectrumStyle as CustomVizSpectrumStyle)
        ? (record.spectrumStyle as CustomVizSpectrumStyle)
        : 'phonk-wings',
    spectrumConfig: {
      mirrored: typeof spec.mirrored === 'boolean' ? spec.mirrored : true,
      lineWidth: clampNumber(spec.lineWidth, 2, 32, 12),
      glowIntensity: clampNumber(spec.glowIntensity, 0, 80, 35),
      barCount: clampNumber(spec.barCount, 16, 96, 48),
      hasInnerRing: typeof spec.hasInnerRing === 'boolean' ? spec.hasInnerRing : true,
      wingIntensity: clampFloat(spec.wingIntensity, 0.2, 2.0, 1.0),
    },
    effects: {
      bassShake: clampNumber(fx.bassShake, 0, 100, 65),
      particleType:
        typeof fx.particleType === 'string' &&
        VALID_PARTICLES.includes(fx.particleType as CustomVizParticleType)
          ? (fx.particleType as CustomVizParticleType)
          : 'sparks',
      particleDensity: clampNumber(fx.particleDensity, 0, 100, 60),
      showPlaystationOrbs:
        typeof fx.showPlaystationOrbs === 'boolean' ? fx.showPlaystationOrbs : false,
    },
    overlays,
  };
}

function normalizeLongVideoMode(input: unknown): LongVideoModeConfig {
  if (typeof input !== 'object' || input === null) {
    return { ...DEFAULT_LONG_VIDEO_MODE };
  }
  const record = input as Record<string, unknown>;
  return {
    enabled:
      typeof record.enabled === 'boolean'
        ? record.enabled
        : DEFAULT_LONG_VIDEO_MODE.enabled,
    autoFetchArtwork:
      typeof record.autoFetchArtwork === 'boolean'
        ? record.autoFetchArtwork
        : DEFAULT_LONG_VIDEO_MODE.autoFetchArtwork,
    zoomIntensity: clampNumber(
      record.zoomIntensity,
      0,
      100,
      DEFAULT_LONG_VIDEO_MODE.zoomIntensity
    ),
    shakeIntensity: clampNumber(
      record.shakeIntensity,
      0,
      100,
      DEFAULT_LONG_VIDEO_MODE.shakeIntensity
    ),
    beatFlash:
      typeof record.beatFlash === 'boolean'
        ? record.beatFlash
        : DEFAULT_LONG_VIDEO_MODE.beatFlash,
    hueShiftDrops:
      typeof record.hueShiftDrops === 'boolean'
        ? record.hueShiftDrops
        : DEFAULT_LONG_VIDEO_MODE.hueShiftDrops,
  };
}

function normalizeVizPool(input: unknown): VizPoolItem[] {
  if (!Array.isArray(input)) {
    return [];
  }
  const items: VizPoolItem[] = [];
  const seenIds = new Set<string>();

  for (let i = 0; i < input.length; i += 1) {
    const raw = input[i];
    if (typeof raw !== 'object' || raw === null) {
      continue;
    }
    const rec = raw as Record<string, unknown>;
    const glowColor = sanitizeHexColor(rec.glowColor, DEFAULT_CONFIG.glowColor);
    const primaryColor = sanitizeHexColor(rec.primaryColor, glowColor);
    const secondaryColor = sanitizeHexColor(rec.secondaryColor, '#1e293b');
    const customViz = normalizeCustomViz(rec.customViz, glowColor);
    if (!customViz) {
      continue;
    }

    const rawId =
      typeof rec.id === 'string' && rec.id.trim().length > 0
        ? rec.id.trim().slice(0, 80)
        : `viz_${Date.now()}_${i}`;
    const id = seenIds.has(rawId) ? `${rawId}_${i}` : rawId;
    seenIds.add(id);

    const name =
      typeof rec.name === 'string' && rec.name.trim().length > 0
        ? rec.name.trim().slice(0, 60)
        : customViz.templateName;

    const createdAt =
      typeof rec.createdAt === 'string' && !Number.isNaN(new Date(rec.createdAt).getTime())
        ? rec.createdAt
        : new Date().toISOString();

    items.push({
      id,
      name,
      enabled: typeof rec.enabled === 'boolean' ? rec.enabled : true,
      createdAt,
      backgroundUrl: sanitizeAssetUrl(rec.backgroundUrl),
      logoUrl: sanitizeAssetUrl(rec.logoUrl),
      primaryColor,
      secondaryColor,
      glowColor,
      customViz,
    });
  }

  return items;
}

function normalizeVizRotation(input: unknown): VizRotationConfig {
  if (typeof input !== 'object' || input === null) {
    return { ...DEFAULT_VIZ_ROTATION };
  }
  const rec = input as Record<string, unknown>;
  const mode: VizRotationMode =
    typeof rec.mode === 'string' && VALID_ROTATION_MODES.includes(rec.mode as VizRotationMode)
      ? (rec.mode as VizRotationMode)
      : DEFAULT_VIZ_ROTATION.mode;

  return {
    enabled:
      typeof rec.enabled === 'boolean' ? rec.enabled : DEFAULT_VIZ_ROTATION.enabled,
    mode,
    lastIndex:
      typeof rec.lastIndex === 'number' && Number.isFinite(rec.lastIndex)
        ? Math.max(-1, Math.floor(rec.lastIndex))
        : DEFAULT_VIZ_ROTATION.lastIndex,
    lastUsedId:
      typeof rec.lastUsedId === 'string' && rec.lastUsedId.trim().length > 0
        ? rec.lastUsedId.trim()
        : null,
    lastUsedName:
      typeof rec.lastUsedName === 'string' && rec.lastUsedName.trim().length > 0
        ? rec.lastUsedName.trim()
        : null,
  };
}

export function normalizeConfig(input: unknown): VisualizerConfig {
  if (typeof input !== 'object' || input === null) {
    return { ...DEFAULT_CONFIG };
  }
  const record = input as Partial<Record<keyof VisualizerConfig, unknown>>;

  const templateId =
    typeof record.templateId === 'string' &&
    VALID_TEMPLATES.includes(record.templateId as TemplateId)
      ? (record.templateId as TemplateId)
      : DEFAULT_CONFIG.templateId;

  const glowColor = sanitizeHexColor(record.glowColor, DEFAULT_CONFIG.glowColor);
  const primaryColor = sanitizeHexColor(record.primaryColor, glowColor);
  const secondaryColor = sanitizeHexColor(record.secondaryColor, DEFAULT_CONFIG.secondaryColor);

  const aspectRatio =
    typeof record.aspectRatio === 'string' &&
    VALID_RATIOS.includes(record.aspectRatio as AspectRatio)
      ? (record.aspectRatio as AspectRatio)
      : DEFAULT_CONFIG.aspectRatio;

  const privacy =
    typeof record.privacy === 'string' &&
    VALID_PRIVACY.includes(record.privacy as PrivacySetting)
      ? (record.privacy as PrivacySetting)
      : DEFAULT_CONFIG.privacy;

  const watermarkRaw =
    typeof record.watermark === 'string'
      ? record.watermark
      : typeof record.channelName === 'string'
      ? record.channelName
      : '';
  const watermark = watermarkRaw.slice(0, 40);

  const autoMetadata =
    typeof record.autoMetadata === 'boolean'
      ? record.autoMetadata
      : DEFAULT_CONFIG.autoMetadata;

  const bassBoost =
    typeof record.bassBoost === 'boolean' ? record.bassBoost : DEFAULT_CONFIG.bassBoost;

  const customViz = normalizeCustomViz(record.customViz, glowColor);
  const longVideoMode = normalizeLongVideoMode(record.longVideoMode);
  const vizPool = normalizeVizPool(record.vizPool);
  const vizRotation = normalizeVizRotation(record.vizRotation);

  return {
    templateId: templateId === 'custom-viz' && !customViz ? 'phonk' : templateId,
    primaryColor,
    secondaryColor,
    glowColor,
    shakeIntensity: clampNumber(record.shakeIntensity, 0, 100, DEFAULT_CONFIG.shakeIntensity),
    particleDensity: clampNumber(record.particleDensity, 0, 100, DEFAULT_CONFIG.particleDensity),
    aspectRatio,
    watermark,
    channelName: watermark,
    sensitivity: clampFloat(record.sensitivity, 0.2, 3.0, DEFAULT_CONFIG.sensitivity),
    bassBoost,
    bassGainDb: clampNumber(record.bassGainDb, 0, 12, DEFAULT_CONFIG.bassGainDb),
    backgroundUrl: sanitizeAssetUrl(record.backgroundUrl),
    logoUrl: sanitizeAssetUrl(record.logoUrl),
    privacy,
    autoMetadata,
    scheduleLabel: DEFAULT_CONFIG.scheduleLabel,
    customViz,
    longVideoMode,
    vizPool,
    vizRotation,
  };
}

export function stripBlobUrlsForPersistence(config: VisualizerConfig): VisualizerConfig {
  const cleanOverlays = config.customViz
    ? config.customViz.overlays.map((ov) => ({
        ...ov,
        url: ov.url?.startsWith('blob:') ? null : ov.url,
      }))
    : null;

  const cleanPool: VizPoolItem[] = config.vizPool.map((item) => ({
    ...item,
    backgroundUrl: item.backgroundUrl?.startsWith('blob:') ? null : item.backgroundUrl,
    logoUrl: item.logoUrl?.startsWith('blob:') ? null : item.logoUrl,
    customViz: {
      ...item.customViz,
      overlays: item.customViz.overlays.map((ov) => ({
        ...ov,
        url: ov.url?.startsWith('blob:') ? null : ov.url,
      })),
    },
  }));

  return {
    ...config,
    channelName: config.watermark,
    backgroundUrl: config.backgroundUrl?.startsWith('blob:') ? null : config.backgroundUrl,
    logoUrl: config.logoUrl?.startsWith('blob:') ? null : config.logoUrl,
    customViz: config.customViz
      ? {
          ...config.customViz,
          overlays: cleanOverlays ?? [],
        }
      : null,
    vizPool: cleanPool,
  };
}

function hasAnyBlobUrl(config: VisualizerConfig): boolean {
  if (config.backgroundUrl?.startsWith('blob:') || config.logoUrl?.startsWith('blob:')) {
    return true;
  }
  if (config.customViz?.overlays.some((ov) => ov.url?.startsWith('blob:'))) {
    return true;
  }
  for (const item of config.vizPool) {
    if (item.backgroundUrl?.startsWith('blob:') || item.logoUrl?.startsWith('blob:')) {
      return true;
    }
    if (item.customViz.overlays.some((ov) => ov.url?.startsWith('blob:'))) {
      return true;
    }
  }
  return false;
}

export function serializeConfigForExport(config: VisualizerConfig): string {
  const clean = stripBlobUrlsForPersistence(config);
  const payload: VisualizerConfig = {
    templateId: clean.templateId,
    aspectRatio: clean.aspectRatio,
    primaryColor: clean.primaryColor,
    secondaryColor: clean.secondaryColor,
    glowColor: clean.glowColor,
    shakeIntensity: clean.shakeIntensity,
    particleDensity: clean.particleDensity,
    watermark: clean.watermark,
    channelName: clean.watermark,
    sensitivity: clean.sensitivity,
    bassBoost: clean.bassBoost,
    bassGainDb: clean.bassGainDb,
    backgroundUrl: clean.backgroundUrl,
    logoUrl: clean.logoUrl,
    privacy: clean.privacy,
    autoMetadata: clean.autoMetadata,
    scheduleLabel: clean.scheduleLabel,
    customViz: clean.customViz,
    longVideoMode: clean.longVideoMode,
    vizPool: clean.vizPool,
    vizRotation: clean.vizRotation,
  };
  return JSON.stringify(payload, null, 2);
}

export interface LoadConfigResult {
  config: VisualizerConfig;
  source: 'supabase' | 'local' | 'default';
  error?: string;
}

export async function loadActiveConfig(): Promise<LoadConfigResult> {
  if (isSupabaseConnected && supabase) {
    try {
      const { data, error } = await supabase
        .from('settings')
        .select('config')
        .eq('id', 1)
        .maybeSingle();

      if (error) {
        const localFallback = readLocalJson<unknown>(CONFIG_STORAGE_KEY);
        return {
          config: localFallback ? normalizeConfig(localFallback) : { ...DEFAULT_CONFIG },
          source: localFallback ? 'local' : 'default',
          error: error.message,
        };
      }

      if (data && typeof data === 'object' && 'config' in data && data.config) {
        return {
          config: normalizeConfig(data.config),
          source: 'supabase',
        };
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to reach Supabase';
      const localFallback = readLocalJson<unknown>(CONFIG_STORAGE_KEY);
      return {
        config: localFallback ? normalizeConfig(localFallback) : { ...DEFAULT_CONFIG },
        source: localFallback ? 'local' : 'default',
        error: message,
      };
    }
  }

  const localData = readLocalJson<unknown>(CONFIG_STORAGE_KEY);
  if (localData) {
    return {
      config: normalizeConfig(localData),
      source: 'local',
    };
  }

  return {
    config: { ...DEFAULT_CONFIG },
    source: 'default',
  };
}

export interface SaveConfigResult {
  ok: boolean;
  target: 'supabase' | 'local';
  message: string;
  omittedBlobAssets: boolean;
}

export async function saveActiveConfig(config: VisualizerConfig): Promise<SaveConfigResult> {
  const omittedBlobAssets = hasAnyBlobUrl(config);
  const sanitized = stripBlobUrlsForPersistence(normalizeConfig(config));

  if (isSupabaseConnected && supabase) {
    try {
      const { error } = await supabase.from('settings').upsert(
        {
          id: 1,
          config: sanitized,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'id' }
      );

      if (error) {
        return {
          ok: false,
          target: 'supabase',
          message: `Failed to save to Supabase: ${error.message}`,
          omittedBlobAssets,
        };
      }

      // Mirror locally for instant offline reload resilience
      writeLocalJson(CONFIG_STORAGE_KEY, sanitized);
      return {
        ok: true,
        target: 'supabase',
        message: 'Config saved to Supabase',
        omittedBlobAssets,
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown error';
      return {
        ok: false,
        target: 'supabase',
        message: `Failed to save to Supabase: ${message}`,
        omittedBlobAssets,
      };
    }
  }

  const saved = writeLocalJson(CONFIG_STORAGE_KEY, sanitized);
  if (!saved) {
    return {
      ok: false,
      target: 'local',
      message: 'Could not save config locally (storage quota exceeded or blocked).',
      omittedBlobAssets,
    };
  }

  return {
    ok: true,
    target: 'local',
    message: 'Config saved locally',
    omittedBlobAssets,
  };
}

export interface UploadAssetResult {
  url: string | null;
  uploadedToSupabase: boolean;
  error?: string;
}

function sanitizeFilename(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').slice(0, 64) || 'asset';
}

export async function uploadAssetToSupabase(
  file: File,
  folder: 'backgrounds' | 'logos'
): Promise<UploadAssetResult> {
  if (!isSupabaseConnected || !supabase) {
    return { url: null, uploadedToSupabase: false };
  }

  const path = `${folder}/${Date.now()}-${sanitizeFilename(file.name)}`;
  try {
    const { error: uploadError } = await supabase.storage
      .from(STORAGE_BUCKET)
      .upload(path, file, {
        cacheControl: '3600',
        upsert: false,
        contentType: file.type || undefined,
      });

    if (uploadError) {
      return {
        url: null,
        uploadedToSupabase: false,
        error: uploadError.message,
      };
    }

    const { data } = supabase.storage.from(STORAGE_BUCKET).getPublicUrl(path);
    return {
      url: data.publicUrl,
      uploadedToSupabase: true,
    };
  } catch (err) {
    return {
      url: null,
      uploadedToSupabase: false,
      error: err instanceof Error ? err.message : 'Upload failed',
    };
  }
}

export async function uploadVizBlobToSupabase(
  blob: Blob,
  originalFilename: string,
  importTimestamp: number
): Promise<UploadAssetResult> {
  if (!isSupabaseConnected || !supabase) {
    return { url: null, uploadedToSupabase: false };
  }

  const hasExt = /\.(png|jpe?g|webp|gif)$/i.test(originalFilename);
  const ext = hasExt ? '' : extensionForMime(blob.type);
  const safeName = sanitizeFilename(originalFilename) + ext;
  const path = `viz-imports/${importTimestamp}/${safeName}`;

  try {
    const { error: uploadError } = await supabase.storage
      .from(STORAGE_BUCKET)
      .upload(path, blob, {
        cacheControl: '3600',
        upsert: true,
        contentType: blob.type || 'image/png',
      });

    if (uploadError) {
      return {
        url: null,
        uploadedToSupabase: false,
        error: uploadError.message,
      };
    }

    const { data } = supabase.storage.from(STORAGE_BUCKET).getPublicUrl(path);
    return {
      url: data.publicUrl,
      uploadedToSupabase: true,
    };
  } catch (err) {
    return {
      url: null,
      uploadedToSupabase: false,
      error: err instanceof Error ? err.message : 'Upload failed',
    };
  }
}

/**
 * Upload an extracted .viz pool asset into an isolated per-template folder
 * (`viz-pool/<poolId>/<slotName>.<ext>`) so batch uploads never collide or overwrite.
 */
export async function uploadVizPoolAssetToSupabase(
  blob: Blob,
  poolId: string,
  slotName: string
): Promise<UploadAssetResult> {
  if (!isSupabaseConnected || !supabase) {
    return { url: null, uploadedToSupabase: false };
  }

  const ext = extensionForMime(blob.type);
  const resolvedExt = ext === '.bin' ? '.png' : ext;
  const safePoolId = sanitizeFilename(poolId);
  const safeSlot = sanitizeFilename(slotName).replace(/\.[a-z0-9]+$/i, '');
  const path = `viz-pool/${safePoolId}/${safeSlot}${resolvedExt}`;

  try {
    const { error: uploadError } = await supabase.storage
      .from(STORAGE_BUCKET)
      .upload(path, blob, {
        cacheControl: '3600',
        upsert: true,
        contentType: blob.type || 'image/png',
      });

    if (uploadError) {
      return {
        url: null,
        uploadedToSupabase: false,
        error: uploadError.message,
      };
    }

    const { data } = supabase.storage.from(STORAGE_BUCKET).getPublicUrl(path);
    return {
      url: data.publicUrl,
      uploadedToSupabase: true,
    };
  } catch (err) {
    return {
      url: null,
      uploadedToSupabase: false,
      error: err instanceof Error ? err.message : 'Upload failed',
    };
  }
}

export async function fetchUploadLogs(limit = 50): Promise<{
  logs: UploadLog[];
  error: string | null;
}> {
  if (!isSupabaseConnected || !supabase) {
    return { logs: [], error: null };
  }

  try {
    const { data, error } = await supabase
      .from('uploads_log')
      .select('id, track_name, template_id, status, youtube_url, created_at')
      .order('created_at', { ascending: false })
      .limit(limit);

    if (error) {
      return { logs: [], error: error.message };
    }

    return {
      logs: Array.isArray(data) ? (data as UploadLog[]) : [],
      error: null,
    };
  } catch (err) {
    return {
      logs: [],
      error: err instanceof Error ? err.message : 'Unable to fetch upload logs',
    };
  }
}

export function readFileAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Failed to read image data'));
      }
    };
    reader.onerror = () => reject(new Error('Failed to read image file'));
    reader.readAsDataURL(file);
  });
}

export function formatIstTimestamp(isoDate: string): string {
  const parsed = new Date(isoDate);
  if (Number.isNaN(parsed.getTime())) {
    return '—';
  }
  return new Intl.DateTimeFormat('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone: 'Asia/Kolkata',
  }).format(parsed);
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) {
    return '0:00';
  }
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}
