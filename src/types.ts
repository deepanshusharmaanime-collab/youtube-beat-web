export type TemplateId = 'phonk' | 'cyber' | 'inferno' | 'glitch';

export type AspectRatio = '9:16' | '16:9';

export type PrivacySetting = 'private' | 'unlisted' | 'public';

export type UploadStatus = 'queued' | 'processing' | 'success' | 'failed';

export type AppTab = 'studio' | 'automation';

export type ToastVariant = 'success' | 'error' | 'info';

export interface ToastItem {
  id: string;
  message: string;
  variant: ToastVariant;
}

export interface VisualizerConfig {
  templateId: TemplateId;
  glowColor: string;
  shakeIntensity: number;
  particleDensity: number;
  aspectRatio: AspectRatio;
  watermark: string;
  backgroundUrl: string | null;
  logoUrl: string | null;
  privacy: PrivacySetting;
  autoMetadata: boolean;
  scheduleLabel: string;
}

export interface UploadLog {
  id: number;
  track_name: string | null;
  template_id: string | null;
  status: UploadStatus | string | null;
  youtube_url: string | null;
  created_at: string;
}

export interface AudioFrame {
  bass: number;
  mid: number;
  treble: number;
  energy: number;
  beat: boolean;
  beatStrength: number;
  spectrum: Float32Array;
}

export interface RenderAssets {
  background?: CanvasImageSource;
  logo?: CanvasImageSource;
}

export interface RenderState {
  width: number;
  height: number;
  time: number;
  dt: number;
  bass: number;
  mid: number;
  treble: number;
  energy: number;
  beat: boolean;
  beatStrength: number;
  spectrum: Float32Array;
  config: VisualizerConfig;
  assets: RenderAssets;
  rng: () => number;
  scratch: Record<string, unknown>;
}

export type TemplateRenderer = (
  ctx: CanvasRenderingContext2D,
  state: RenderState
) => void;

export interface TemplateDefinition {
  id: TemplateId;
  name: string;
  description: string;
  accentHex: string;
  render: TemplateRenderer;
}

export type AudioSourceMode = 'idle' | 'demo' | 'file';

export interface AudioEngineState {
  mode: AudioSourceMode;
  fileName: string | null;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  isMuted: boolean;
  error: string | null;
}
