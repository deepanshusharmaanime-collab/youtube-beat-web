export type TemplateId = 'phonk' | 'cyber' | 'inferno' | 'glitch' | 'custom-viz';

export type AspectRatio = '9:16' | '16:9';

export type PrivacySetting = 'private' | 'unlisted' | 'public';

export type UploadStatus = 'queued' | 'processing' | 'success' | 'failed';

export type AppTab = 'studio' | 'automation';

export type PreviewMode = 'shorts' | 'long-edit';

export interface LongVideoModeConfig {
  enabled: boolean;
  autoFetchArtwork: boolean;
  zoomIntensity: number;
  shakeIntensity: number;
  beatFlash: boolean;
  hueShiftDrops: boolean;
}

export type ToastVariant = 'success' | 'error' | 'info';

export interface ToastItem {
  id: string;
  message: string;
  variant: ToastVariant;
}

export type CustomVizOverlayRole =
  | 'ring_glow'
  | 'frame'
  | 'corner_fx'
  | 'floating_icon'
  | 'texture';

export type CustomVizBlendMode = 'screen' | 'lighter' | 'source-over';

export type CustomVizSpectrumStyle =
  | 'phonk-wings'
  | 'neon-ring'
  | 'dual-bars'
  | 'mirror-wave';

export type CustomVizParticleType = 'sparks' | 'orbs' | 'embers' | 'none';

export type CustomVizBgTintStyle = 'color-grade' | 'grayscale-tint' | 'none';

export interface CustomVizOverlay {
  filename: string;
  url: string | null;
  role: CustomVizOverlayRole;
  x: number;
  y: number;
  scale: number;
  opacity: number;
  blendMode: CustomVizBlendMode;
  beatReactive: boolean;
}

export interface CustomVizSpectrumConfig {
  mirrored: boolean;
  lineWidth: number;
  glowIntensity: number;
  barCount: number;
  hasInnerRing: boolean;
  wingIntensity: number;
}

export interface CustomVizEffects {
  bassShake: number;
  particleType: CustomVizParticleType;
  particleDensity: number;
  showPlaystationOrbs: boolean;
}

export interface CustomVizConfig {
  templateName: string;
  bgTintColor: string;
  bgTintStrength: number;
  bgTintStyle: CustomVizBgTintStyle;
  bgGrayscaleTint: boolean;
  waveCoreColor: string;
  waveOuterGlowColor: string;
  centerFlareColor: string | null;
  logoGlowColor: string;
  spectrumStyle: CustomVizSpectrumStyle;
  spectrumConfig: CustomVizSpectrumConfig;
  effects: CustomVizEffects;
  overlays: CustomVizOverlay[];
}

export interface VizAnalysisOverlayRaw {
  filename: string;
  role: CustomVizOverlayRole;
  x: number;
  y: number;
  scale: number;
  opacity: number;
  blendMode: CustomVizBlendMode;
  beatReactive: boolean;
}

export interface VizAnalysisResult {
  templateName: string;
  backgroundFile: string | null;
  logoFile: string | null;
  overlayFiles: VizAnalysisOverlayRaw[];
  primaryColor: string;
  secondaryColor: string;
  glowColor: string;
  bgTintColor: string;
  bgTintStrength: number;
  bgTintStyle: CustomVizBgTintStyle;
  bgGrayscaleTint: boolean;
  waveCoreColor: string;
  waveOuterGlowColor: string;
  centerFlareColor: string | null;
  logoGlowColor: string;
  spectrumStyle: CustomVizSpectrumStyle;
  spectrumConfig: CustomVizSpectrumConfig;
  effects: CustomVizEffects;
}

export interface ExtractedVizImage {
  filename: string;
  blob: Blob;
  mimeType: string;
  width: number;
  height: number;
  previewUrl: string;
  thumbnailBase64: string;
  thumbnailMime: 'image/png' | 'image/jpeg';
  sizeBytes: number;
}

export interface ExtractedVizArchive {
  fileName: string;
  sceneJsonSummary: string;
  sceneFileName: string | null;
  images: ExtractedVizImage[];
}

export type VizRotationMode = 'sequential' | 'random';

export interface VizPoolItem {
  id: string;
  name: string;
  enabled: boolean;
  createdAt: string;
  backgroundUrl: string | null;
  logoUrl: string | null;
  primaryColor: string;
  secondaryColor: string;
  glowColor: string;
  customViz: CustomVizConfig;
}

export interface VizRotationConfig {
  enabled: boolean;
  mode: VizRotationMode;
  lastIndex: number;
  lastUsedId: string | null;
  lastUsedName: string | null;
}

export interface VisualizerConfig {
  templateId: TemplateId;
  primaryColor: string;
  secondaryColor: string;
  glowColor: string;
  shakeIntensity: number;
  particleDensity: number;
  aspectRatio: AspectRatio;
  watermark: string;
  channelName: string;
  sensitivity: number;
  bassBoost: boolean;
  bassGainDb: number;
  backgroundUrl: string | null;
  logoUrl: string | null;
  privacy: PrivacySetting;
  autoMetadata: boolean;
  scheduleLabel: string;
  customViz: CustomVizConfig | null;
  longVideoMode: LongVideoModeConfig;
  vizPool: VizPoolItem[];
  vizRotation: VizRotationConfig;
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
  rawBackground?: CanvasImageSource;
  grayBackground?: CanvasImageSource;
  longEditArtwork?: CanvasImageSource;
  logo?: CanvasImageSource;
  overlays?: Record<string, CanvasImageSource>;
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
