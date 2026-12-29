import { readLocalJson, writeLocalJson } from './storage';
import { isSupabaseConnected, supabase } from './supabase';
import type {
  AspectRatio,
  PrivacySetting,
  TemplateId,
  UploadLog,
  VisualizerConfig,
} from '../types';

export const CONFIG_STORAGE_KEY = 'autobeat:config';
export const STORAGE_BUCKET = 'visualizer-assets';
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
export const MAX_LOCAL_DATA_URL_BYTES = 1.5 * 1024 * 1024;

export const DEFAULT_CONFIG: VisualizerConfig = {
  templateId: 'phonk',
  glowColor: '#00f0ff',
  shakeIntensity: 60,
  particleDensity: 50,
  aspectRatio: '9:16',
  watermark: '',
  backgroundUrl: null,
  logoUrl: null,
  privacy: 'private',
  autoMetadata: true,
  scheduleLabel: '7:00 PM IST',
};

const VALID_TEMPLATES: readonly TemplateId[] = ['phonk', 'cyber', 'inferno', 'glitch'];
const VALID_RATIOS: readonly AspectRatio[] = ['9:16', '16:9'];
const VALID_PRIVACY: readonly PrivacySetting[] = ['private', 'unlisted', 'public'];
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(min, Math.min(max, Math.round(value)));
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

  const glowColor =
    typeof record.glowColor === 'string' && HEX_COLOR_RE.test(record.glowColor.trim())
      ? record.glowColor.trim().toLowerCase()
      : DEFAULT_CONFIG.glowColor;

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

  const watermark =
    typeof record.watermark === 'string' ? record.watermark.slice(0, 40) : '';

  const autoMetadata =
    typeof record.autoMetadata === 'boolean'
      ? record.autoMetadata
      : DEFAULT_CONFIG.autoMetadata;

  return {
    templateId,
    glowColor,
    shakeIntensity: clampNumber(record.shakeIntensity, 0, 100, DEFAULT_CONFIG.shakeIntensity),
    particleDensity: clampNumber(record.particleDensity, 0, 100, DEFAULT_CONFIG.particleDensity),
    aspectRatio,
    watermark,
    backgroundUrl: sanitizeAssetUrl(record.backgroundUrl),
    logoUrl: sanitizeAssetUrl(record.logoUrl),
    privacy,
    autoMetadata,
    scheduleLabel: DEFAULT_CONFIG.scheduleLabel,
  };
}

export function stripBlobUrlsForPersistence(config: VisualizerConfig): VisualizerConfig {
  return {
    ...config,
    backgroundUrl: config.backgroundUrl?.startsWith('blob:') ? null : config.backgroundUrl,
    logoUrl: config.logoUrl?.startsWith('blob:') ? null : config.logoUrl,
  };
}

export function serializeConfigForExport(config: VisualizerConfig): string {
  const clean: VisualizerConfig = {
    templateId: config.templateId,
    glowColor: config.glowColor,
    shakeIntensity: config.shakeIntensity,
    particleDensity: config.particleDensity,
    aspectRatio: config.aspectRatio,
    watermark: config.watermark,
    backgroundUrl: config.backgroundUrl?.startsWith('blob:') ? null : config.backgroundUrl,
    logoUrl: config.logoUrl?.startsWith('blob:') ? null : config.logoUrl,
    privacy: config.privacy,
    autoMetadata: config.autoMetadata,
    scheduleLabel: config.scheduleLabel,
  };
  return JSON.stringify(clean, null, 2);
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
  const sanitized = stripBlobUrlsForPersistence(normalizeConfig(config));
  const omittedBlobAssets =
    Boolean(config.backgroundUrl?.startsWith('blob:')) ||
    Boolean(config.logoUrl?.startsWith('blob:'));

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

export function readFileAsDataUrl(file: File): Promise<string> {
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
