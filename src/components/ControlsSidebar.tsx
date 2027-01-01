import { useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  Clock,
  Copy,
  Image as ImageIcon,
  Loader2,
  Save,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  MAX_IMAGE_BYTES,
  MAX_LOCAL_DATA_URL_BYTES,
  readFileAsDataUrl,
  uploadAssetToSupabase,
} from '../lib/config';
import { isSupabaseConnected } from '../lib/supabase';
import { TEMPLATE_LIST, TEMPLATES } from '../visualizer/templates';
import { TemplateCard } from './TemplateCard';
import { VizClonerCard } from './VizClonerCard';
import { LongVideoCard } from './LongVideoCard';
import type { FetchedArtworkResult } from '../lib/artworkFetcher';
import type {
  AspectRatio,
  CustomVizBgTintStyle,
  CustomVizConfig,
  LongVideoModeConfig,
  PrivacySetting,
  ToastVariant,
  VisualizerConfig,
  VizPoolItem,
  VizRotationConfig,
} from '../types';

const COLOR_PRESETS: readonly { label: string; hex: string }[] = [
  { label: 'Cyan', hex: '#00f0ff' },
  { label: 'Violet', hex: '#8b5cf6' },
  { label: 'Orange', hex: '#ff4d00' },
  { label: 'Magenta', hex: '#ff2bd6' },
  { label: 'Lime', hex: '#84ff00' },
];

const PRIVACY_OPTIONS: readonly { value: PrivacySetting; label: string }[] = [
  { value: 'private', label: 'Private' },
  { value: 'unlisted', label: 'Unlisted' },
  { value: 'public', label: 'Public' },
];

interface ControlsSidebarProps {
  config: VisualizerConfig;
  hasUnsavedChanges: boolean;
  isSaving: boolean;
  longEditArtwork: FetchedArtworkResult | null;
  artworkLoading: boolean;
  artworkError: string | null;
  onFindArtwork: (query: string) => void;
  onChange: (patch: Partial<VisualizerConfig>) => void;
  onSave: () => void;
  onAddPoolItemAndPersist: (item: VizPoolItem) => Promise<void>;
  onUpdatePoolAndPersist: (
    nextPool: VizPoolItem[],
    nextRotation?: VizRotationConfig
  ) => Promise<void>;
  onUpdateRotation: (patch: Partial<VizRotationConfig>) => void;
  onPreviewPoolItem: (item: VizPoolItem) => void;
  onCopyJson: () => void;
  onToast: (message: string, variant: ToastVariant) => void;
}

interface SectionProps {
  title: string;
  isOpen: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}

function SidebarSection({ title, isOpen, onToggle, children }: SectionProps) {
  return (
    <div className="border-b border-white/10 last:border-b-0">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={isOpen}
        className="flex w-full items-center justify-between px-4 py-3.5 text-left text-xs font-semibold tracking-wider text-slate-300 uppercase transition-colors hover:bg-white/[0.03] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#00f0ff]"
      >
        <span>{title}</span>
        <ChevronDown
          className={`h-4 w-4 text-slate-400 transition-transform duration-150 ${
            isOpen ? 'rotate-180' : ''
          }`}
          aria-hidden="true"
        />
      </button>
      {isOpen && <div className="px-4 pb-4">{children}</div>}
    </div>
  );
}

export function ControlsSidebar({
  config,
  hasUnsavedChanges,
  isSaving,
  longEditArtwork,
  artworkLoading,
  artworkError,
  onFindArtwork,
  onChange,
  onSave,
  onAddPoolItemAndPersist,
  onUpdatePoolAndPersist,
  onUpdateRotation,
  onPreviewPoolItem,
  onCopyJson,
  onToast,
}: ControlsSidebarProps) {
  const [openSections, setOpenSections] = useState({
    template: true,
    assets: true,
    visual: true,
    automation: true,
  });
  const [hexDraft, setHexDraft] = useState(config.glowColor);
  const [uploadingField, setUploadingField] = useState<'backgroundUrl' | 'logoUrl' | null>(
    null
  );

  useEffect(() => {
    setHexDraft(config.glowColor);
  }, [config.glowColor]);

  const bgInputRef = useRef<HTMLInputElement | null>(null);
  const logoInputRef = useRef<HTMLInputElement | null>(null);
  const sessionBlobUrlsRef = useRef<{ backgroundUrl: string | null; logoUrl: string | null }>({
    backgroundUrl: null,
    logoUrl: null,
  });

  const toggleSection = (key: keyof typeof openSections) => {
    setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const applyGlowColor = (hex: string) => {
    const normalized = hex.trim().toLowerCase();
    setHexDraft(normalized);
    if (/^#[0-9a-f]{6}$/.test(normalized)) {
      onChange({ glowColor: normalized, primaryColor: normalized });
    }
  };

  const updateCustomViz = (patch: Partial<CustomVizConfig>) => {
    if (!config.customViz) {
      return;
    }
    const nextTintStyle = patch.bgTintStyle ?? config.customViz.bgTintStyle;
    onChange({
      customViz: {
        ...config.customViz,
        ...patch,
        bgGrayscaleTint: nextTintStyle === 'grayscale-tint',
      },
    });
  };

  const handleAssetUpload = async (
    file: File,
    field: 'backgroundUrl' | 'logoUrl',
    folder: 'backgrounds' | 'logos'
  ) => {
    const allowed = ['image/png', 'image/jpeg', 'image/webp'];
    if (!allowed.includes(file.type) && !/\.(png|jpe?g|webp)$/i.test(file.name)) {
      onToast('Unsupported image type. Use PNG, JPG, or WebP.', 'error');
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      onToast('Image is too large. Maximum file size is 8 MB.', 'error');
      return;
    }

    // Revoke previous temporary blob URL for this slot
    const prevBlob = sessionBlobUrlsRef.current[field];
    if (prevBlob) {
      URL.revokeObjectURL(prevBlob);
      sessionBlobUrlsRef.current[field] = null;
    }

    // Immediate preview URL
    const instantUrl = URL.createObjectURL(file);
    sessionBlobUrlsRef.current[field] = instantUrl;
    onChange({ [field]: instantUrl });

    setUploadingField(field);
    try {
      if (isSupabaseConnected) {
        const result = await uploadAssetToSupabase(file, folder);
        if (result.uploadedToSupabase && result.url) {
          URL.revokeObjectURL(instantUrl);
          sessionBlobUrlsRef.current[field] = null;
          onChange({ [field]: result.url });
          onToast(
            `${field === 'backgroundUrl' ? 'Background' : 'Logo'} uploaded to Supabase.`,
            'success'
          );
          return;
        }
        onToast(
          `Supabase upload failed (${result.error ?? 'unknown error'}). Keeping local preview.`,
          'error'
        );
      }

      // Local persistence: store small images (<1.5 MB) as Data URLs so reload preserves them
      if (file.size <= MAX_LOCAL_DATA_URL_BYTES) {
        const dataUrl = await readFileAsDataUrl(file);
        URL.revokeObjectURL(instantUrl);
        sessionBlobUrlsRef.current[field] = null;
        onChange({ [field]: dataUrl });
        if (!isSupabaseConnected) {
          onToast(
            `${field === 'backgroundUrl' ? 'Background' : 'Logo'} ready and saved locally.`,
            'success'
          );
        }
      } else if (!isSupabaseConnected) {
        onToast(
          'Large image (>1.5 MB) is previewing for this session only in Local Preview Mode.',
          'info'
        );
      }
    } catch {
      onToast('Could not process image file. Keeping current preview.', 'error');
    } finally {
      setUploadingField(null);
    }
  };

  const handleRemoveAsset = (field: 'backgroundUrl' | 'logoUrl') => {
    const prevBlob = sessionBlobUrlsRef.current[field];
    if (prevBlob) {
      URL.revokeObjectURL(prevBlob);
      sessionBlobUrlsRef.current[field] = null;
    }
    onChange({ [field]: null });
  };

  const currentHexValue =
    /^#[0-9a-f]{6}$/i.test(hexDraft) && hexDraft.toLowerCase() !== config.glowColor
      ? config.glowColor
      : hexDraft;

  return (
    <aside
      aria-label="Visualizer customization controls"
      className="glass-panel flex flex-col overflow-hidden lg:max-h-[calc(100dvh-7.5rem)]"
    >
      {/* Scrollable control sections */}
      <div className="studio-scrollbar flex-1 overflow-y-auto">
        {/* 0. AI .VIZ TEMPLATE CLONER */}
        <VizClonerCard
          config={config}
          isSaving={isSaving}
          onChange={onChange}
          onSave={onSave}
          onAddPoolItemAndPersist={onAddPoolItemAndPersist}
          onUpdatePoolAndPersist={onUpdatePoolAndPersist}
          onUpdateRotation={onUpdateRotation}
          onPreviewPoolItem={onPreviewPoolItem}
          onToast={onToast}
        />

        {/* 0.5. LONG VIDEO AUTO-MODE (> 1 MIN) */}
        <LongVideoCard
          settings={config.longVideoMode}
          artwork={longEditArtwork}
          artworkLoading={artworkLoading}
          artworkError={artworkError}
          onUpdate={(patch: Partial<LongVideoModeConfig>) =>
            onChange({
              longVideoMode: {
                ...config.longVideoMode,
                ...patch,
              },
            })
          }
          onFindArtwork={onFindArtwork}
        />

        {/* 1. TEMPLATE */}
        <SidebarSection
          title="Template"
          isOpen={openSections.template}
          onToggle={() => toggleSection('template')}
        >
          <div className="grid grid-cols-2 gap-2.5">
            {TEMPLATE_LIST.map((tpl) => (
              <TemplateCard
                key={tpl.id}
                template={tpl}
                selected={config.templateId === tpl.id}
                glowColor={config.glowColor}
                onSelect={() => onChange({ templateId: tpl.id })}
              />
            ))}
          </div>

          {config.customViz && (
            <button
              type="button"
              onClick={() => onChange({ templateId: 'custom-viz' })}
              aria-pressed={config.templateId === 'custom-viz'}
              className={`mt-2.5 flex w-full items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-left transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00f0ff] ${
                config.templateId === 'custom-viz'
                  ? 'border-[#a855f7]/80 bg-[#a855f7]/15 shadow-[0_0_20px_-6px_rgba(168,85,247,0.75)]'
                  : 'border-white/10 bg-white/[0.03] hover:border-white/25 hover:bg-white/[0.06]'
              }`}
            >
              <div className="min-w-0">
                <p className="truncate text-xs font-semibold text-white">
                  {config.customViz.templateName}
                </p>
                <p className="truncate text-[10px] text-slate-400">
                  {TEMPLATES['custom-viz'].description} · {config.customViz.spectrumStyle}
                </p>
              </div>
              <span
                className="h-2.5 w-2.5 shrink-0 rounded-full"
                style={{
                  backgroundColor: config.glowColor,
                  boxShadow: `0 0 8px ${config.glowColor}`,
                }}
                aria-hidden="true"
              />
            </button>
          )}
        </SidebarSection>

        {/* 2. ASSETS */}
        <SidebarSection
          title="Assets"
          isOpen={openSections.assets}
          onToggle={() => toggleSection('assets')}
        >
          <div className="flex flex-col gap-3">
            {/* Background Image */}
            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-slate-300">Background Image</span>
              <input
                ref={bgInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) {
                    void handleAssetUpload(file, 'backgroundUrl', 'backgrounds');
                  }
                  e.target.value = '';
                }}
              />
              {config.backgroundUrl ? (
                <div className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-2">
                  <img
                    src={config.backgroundUrl}
                    alt="Uploaded background preview"
                    className="h-12 w-20 shrink-0 rounded-lg object-cover"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-medium text-white">Custom backdrop</p>
                    <p className="text-[11px] text-slate-400">
                      {uploadingField === 'backgroundUrl' ? 'Uploading…' : 'Applied to canvas'}
                    </p>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => bgInputRef.current?.click()}
                      aria-label="Replace background image"
                      className="rounded-lg p-1.5 text-slate-300 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00f0ff]"
                    >
                      <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRemoveAsset('backgroundUrl')}
                      aria-label="Remove background image"
                      className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-[#ff4d00]/15 hover:text-[#ff4d00] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00f0ff]"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => bgInputRef.current?.click()}
                  disabled={uploadingField === 'backgroundUrl'}
                  className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-white/15 bg-white/[0.02] px-3 py-3 text-xs font-medium text-slate-300 transition-colors hover:border-[#00f0ff]/50 hover:bg-[#00f0ff]/[0.05] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00f0ff]"
                >
                  {uploadingField === 'backgroundUrl' ? (
                    <Loader2 className="h-4 w-4 animate-spin text-[#00f0ff]" aria-hidden="true" />
                  ) : (
                    <ImageIcon className="h-4 w-4 text-slate-400" aria-hidden="true" />
                  )}
                  <span>Upload background (PNG/JPG/WebP, max 8 MB)</span>
                </button>
              )}
            </div>

            {/* Center Logo */}
            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-slate-300">Center Logo (PNG)</span>
              <input
                ref={logoInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) {
                    void handleAssetUpload(file, 'logoUrl', 'logos');
                  }
                  e.target.value = '';
                }}
              />
              {config.logoUrl ? (
                <div className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/[0.03] p-2">
                  <img
                    src={config.logoUrl}
                    alt="Uploaded center logo preview"
                    className="h-12 w-12 shrink-0 rounded-full border border-white/15 object-cover"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-medium text-white">Center emblem</p>
                    <p className="text-[11px] text-slate-400">
                      {uploadingField === 'logoUrl' ? 'Uploading…' : 'Circular masked'}
                    </p>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => logoInputRef.current?.click()}
                      aria-label="Replace center logo"
                      className="rounded-lg p-1.5 text-slate-300 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00f0ff]"
                    >
                      <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRemoveAsset('logoUrl')}
                      aria-label="Remove center logo"
                      className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-[#ff4d00]/15 hover:text-[#ff4d00] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00f0ff]"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => logoInputRef.current?.click()}
                  disabled={uploadingField === 'logoUrl'}
                  className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-white/15 bg-white/[0.02] px-3 py-3 text-xs font-medium text-slate-300 transition-colors hover:border-[#00f0ff]/50 hover:bg-[#00f0ff]/[0.05] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00f0ff]"
                >
                  {uploadingField === 'logoUrl' ? (
                    <Loader2 className="h-4 w-4 animate-spin text-[#00f0ff]" aria-hidden="true" />
                  ) : (
                    <Upload className="h-4 w-4 text-slate-400" aria-hidden="true" />
                  )}
                  <span>Upload center logo (PNG/JPG/WebP, max 8 MB)</span>
                </button>
              )}
            </div>
          </div>
        </SidebarSection>

        {/* 3. VISUAL CONTROLS */}
        <SidebarSection
          title="Visual Controls"
          isOpen={openSections.visual}
          onToggle={() => toggleSection('visual')}
        >
          <div className="flex flex-col gap-4">
            {/* Primary Glow Color */}
            <div className="flex flex-col gap-2">
              <label htmlFor="glow-color-hex" className="text-xs font-medium text-slate-300">
                Primary Glow Color
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  value={config.glowColor}
                  aria-label="Pick primary glow color"
                  onChange={(e) => applyGlowColor(e.target.value)}
                  className="h-9 w-10 cursor-pointer rounded-lg border border-white/15 bg-transparent p-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00f0ff]"
                />
                <input
                  id="glow-color-hex"
                  type="text"
                  value={currentHexValue}
                  maxLength={7}
                  spellCheck={false}
                  onChange={(e) => applyGlowColor(e.target.value)}
                  onBlur={() => setHexDraft(config.glowColor)}
                  className="w-28 rounded-lg border border-white/12 bg-white/[0.04] px-2.5 py-2 font-mono text-xs text-white uppercase focus:border-[#00f0ff] focus:outline-none focus:ring-1 focus:ring-[#00f0ff]"
                />
                <div className="flex flex-1 items-center justify-end gap-1.5">
                  {COLOR_PRESETS.map((preset) => {
                    const active = config.glowColor.toLowerCase() === preset.hex;
                    return (
                      <button
                        key={preset.hex}
                        type="button"
                        onClick={() => applyGlowColor(preset.hex)}
                        title={preset.label}
                        aria-label={`Set glow color to ${preset.label}`}
                        aria-pressed={active}
                        className={`h-6 w-6 rounded-full border transition-transform hover:scale-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white ${
                          active ? 'border-white scale-110' : 'border-white/20'
                        }`}
                        style={{
                          backgroundColor: preset.hex,
                          boxShadow: active ? `0 0 10px ${preset.hex}` : undefined,
                        }}
                      />
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Manual Cloned Template Color Grading & Flare Controls */}
            {config.customViz && (
              <div className="flex flex-col gap-3 rounded-xl border border-white/10 bg-white/[0.025] p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-200">
                    Cloned Template Colors
                  </span>
                  <span className="truncate font-mono text-[10px] text-slate-400">
                    {config.customViz.templateName}
                  </span>
                </div>

                {/* BG Tint Color + Style */}
                <div className="flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="bg-tint-color" className="text-[11px] font-medium text-slate-300">
                      BG Tint Color
                    </label>
                    <div className="flex items-center gap-1.5">
                      <input
                        id="bg-tint-color"
                        type="color"
                        value={config.customViz.bgTintColor}
                        aria-label="Pick background tint color"
                        onChange={(e) =>
                          updateCustomViz({ bgTintColor: e.target.value.toLowerCase() })
                        }
                        className="h-7 w-8 cursor-pointer rounded-md border border-white/15 bg-transparent p-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00f0ff]"
                      />
                      <span className="w-[62px] font-mono text-[11px] text-slate-300 uppercase">
                        {config.customViz.bgTintColor}
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-1 rounded-lg border border-white/10 bg-white/[0.03] p-0.5">
                    {(
                      [
                        { id: 'color-grade', label: 'Color Grade' },
                        { id: 'grayscale-tint', label: 'Gray+Tint' },
                        { id: 'none', label: 'Off' },
                      ] as readonly { id: CustomVizBgTintStyle; label: string }[]
                    ).map((opt) => {
                      const active = config.customViz?.bgTintStyle === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => updateCustomViz({ bgTintStyle: opt.id })}
                          aria-pressed={active}
                          className={`rounded-md px-1.5 py-1 text-[10px] font-medium transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00f0ff] ${
                            active
                              ? 'bg-[#00f0ff]/18 text-[#00f0ff] shadow-[inset_0_0_0_1px_rgba(0,240,255,0.45)]'
                              : 'text-slate-400 hover:text-white'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* BG Tint Strength Slider */}
                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <label htmlFor="bg-tint-strength-slider" className="font-medium text-slate-300">
                      BG Tint Strength
                    </label>
                    <span className="font-mono text-[#00f0ff] tabular-nums">
                      {Math.round(config.customViz.bgTintStrength * 100)}%
                    </span>
                  </div>
                  <input
                    id="bg-tint-strength-slider"
                    type="range"
                    min={0}
                    max={100}
                    step={1}
                    disabled={config.customViz.bgTintStyle === 'none'}
                    value={Math.round(config.customViz.bgTintStrength * 100)}
                    aria-label="Background tint strength"
                    onChange={(e) =>
                      updateCustomViz({ bgTintStrength: Number(e.target.value) / 100 })
                    }
                    className="studio-slider"
                    style={{
                      background: `linear-gradient(to right, #00f0ff ${Math.round(config.customViz.bgTintStrength * 100)}%, rgba(255,255,255,0.14) ${Math.round(config.customViz.bgTintStrength * 100)}%)`,
                    }}
                  />
                </div>

                {/* Wave Glow Color */}
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="wave-glow-color" className="text-[11px] font-medium text-slate-300">
                    Wave Glow Color
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      id="wave-glow-color"
                      type="color"
                      value={config.customViz.waveOuterGlowColor}
                      aria-label="Pick wave outer glow color"
                      onChange={(e) =>
                        updateCustomViz({ waveOuterGlowColor: e.target.value.toLowerCase() })
                      }
                      className="h-7 w-8 cursor-pointer rounded-md border border-white/15 bg-transparent p-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00f0ff]"
                    />
                    <span className="w-[62px] font-mono text-[11px] text-slate-300 uppercase">
                      {config.customViz.waveOuterGlowColor}
                    </span>
                  </div>
                </div>

                {/* Center Flare Color */}
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="center-flare-color" className="text-[11px] font-medium text-slate-300">
                    Center Flare Color
                  </label>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        updateCustomViz({
                          centerFlareColor: config.customViz?.centerFlareColor ? null : '#ff6a00',
                        })
                      }
                      aria-pressed={Boolean(config.customViz.centerFlareColor)}
                      className={`rounded-md border px-1.5 py-0.5 text-[10px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00f0ff] ${
                        config.customViz.centerFlareColor
                          ? 'border-[#00f0ff]/45 bg-[#00f0ff]/15 text-[#00f0ff]'
                          : 'border-white/12 bg-white/[0.04] text-slate-400 hover:text-white'
                      }`}
                    >
                      {config.customViz.centerFlareColor ? 'On' : 'Off'}
                    </button>
                    <input
                      id="center-flare-color"
                      type="color"
                      disabled={!config.customViz.centerFlareColor}
                      value={config.customViz.centerFlareColor ?? '#ff6a00'}
                      aria-label="Pick center flare color"
                      onChange={(e) =>
                        updateCustomViz({ centerFlareColor: e.target.value.toLowerCase() })
                      }
                      className="h-7 w-8 cursor-pointer rounded-md border border-white/15 bg-transparent p-0.5 disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00f0ff]"
                    />
                    <span className="w-[62px] font-mono text-[11px] text-slate-300 uppercase">
                      {config.customViz.centerFlareColor ?? 'OFF'}
                    </span>
                  </div>
                </div>
              </div>
            )}

            {/* Bass Shake Intensity */}
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="shake-slider" className="font-medium text-slate-300">
                  Bass Shake Intensity
                </label>
                <span className="font-mono text-[#00f0ff] tabular-nums">
                  {config.shakeIntensity}
                </span>
              </div>
              <input
                id="shake-slider"
                type="range"
                min={0}
                max={100}
                step={1}
                value={config.shakeIntensity}
                aria-label="Bass shake intensity"
                onChange={(e) => onChange({ shakeIntensity: Number(e.target.value) })}
                className="studio-slider"
                style={{
                  background: `linear-gradient(to right, #00f0ff ${config.shakeIntensity}%, rgba(255,255,255,0.14) ${config.shakeIntensity}%)`,
                }}
              />
            </div>

            {/* Particle Density */}
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="particle-slider" className="font-medium text-slate-300">
                  Particle Density
                </label>
                <span className="font-mono text-[#00f0ff] tabular-nums">
                  {config.particleDensity}
                </span>
              </div>
              <input
                id="particle-slider"
                type="range"
                min={0}
                max={100}
                step={1}
                value={config.particleDensity}
                aria-label="Particle density"
                onChange={(e) => onChange({ particleDensity: Number(e.target.value) })}
                className="studio-slider"
                style={{
                  background: `linear-gradient(to right, #00f0ff ${config.particleDensity}%, rgba(255,255,255,0.14) ${config.particleDensity}%)`,
                }}
              />
            </div>

            {/* Auto Phonk Bass Boost + Bass Gain (dB) */}
            <div className="flex flex-col gap-3 rounded-xl border border-white/10 bg-white/[0.025] p-3">
              <div className="flex items-start justify-between gap-3">
                <div className="flex flex-col gap-0.5">
                  <label
                    htmlFor="bass-boost-toggle"
                    className="text-xs font-medium text-slate-200"
                  >
                    Auto Phonk Bass Boost
                  </label>
                  <p className="text-[11px] leading-snug text-slate-500">
                    110 Hz low-shelf punch fed into audio &amp; visualizer.
                  </p>
                </div>
                <button
                  id="bass-boost-toggle"
                  type="button"
                  role="switch"
                  aria-checked={config.bassBoost}
                  onClick={() => onChange({ bassBoost: !config.bassBoost })}
                  className={`relative mt-0.5 inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00f0ff] ${
                    config.bassBoost
                      ? 'border-[#00f0ff]/60 bg-[#00f0ff]/30'
                      : 'border-white/15 bg-white/10'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`pointer-events-none mt-[2px] inline-block h-[18px] w-[18px] transform rounded-full transition-transform duration-150 ${
                      config.bassBoost
                        ? 'translate-x-[22px] bg-[#00f0ff] shadow-[0_0_8px_rgba(0,240,255,0.85)]'
                        : 'translate-x-[2px] bg-slate-300'
                    }`}
                  />
                </button>
              </div>

              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between text-xs">
                  <label htmlFor="bass-gain-slider" className="font-medium text-slate-300">
                    Bass Gain (dB)
                  </label>
                  <span className="font-mono text-[#00f0ff] tabular-nums">
                    +{config.bassGainDb} dB
                  </span>
                </div>
                <input
                  id="bass-gain-slider"
                  type="range"
                  min={0}
                  max={12}
                  step={1}
                  disabled={!config.bassBoost}
                  value={config.bassGainDb}
                  aria-label="Bass gain in decibels"
                  onChange={(e) => onChange({ bassGainDb: Number(e.target.value) })}
                  className="studio-slider"
                  style={{
                    background: `linear-gradient(to right, #00f0ff ${(config.bassGainDb / 12) * 100}%, rgba(255,255,255,0.14) ${(config.bassGainDb / 12) * 100}%)`,
                  }}
                />
              </div>
            </div>

            {/* Aspect Ratio Toggle */}
            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-slate-300">Aspect Ratio</span>
              <div className="grid grid-cols-2 gap-1 rounded-xl border border-white/10 bg-white/[0.03] p-1">
                {(['9:16', '16:9'] as AspectRatio[]).map((ratio) => {
                  const active = config.aspectRatio === ratio;
                  return (
                    <button
                      key={ratio}
                      type="button"
                      onClick={() => onChange({ aspectRatio: ratio })}
                      aria-pressed={active}
                      className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-all duration-150 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00f0ff] ${
                        active
                          ? 'bg-[#00f0ff]/18 text-[#00f0ff] shadow-[inset_0_0_0_1px_rgba(0,240,255,0.45)]'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {ratio === '9:16' ? '9:16 Shorts' : '16:9 Video'}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Channel Watermark */}
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="watermark-input" className="font-medium text-slate-300">
                  Channel Watermark
                </label>
                <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                  {config.watermark.length}/40
                </span>
              </div>
              <input
                id="watermark-input"
                type="text"
                maxLength={40}
                value={config.watermark}
                placeholder="@YourMusicChannel"
                onChange={(e) => {
                  const next = e.target.value.slice(0, 40);
                  onChange({ watermark: next, channelName: next });
                }}
                className="w-full rounded-xl border border-white/12 bg-white/[0.04] px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-[#00f0ff] focus:outline-none focus:ring-1 focus:ring-[#00f0ff]"
              />
            </div>
          </div>
        </SidebarSection>

        {/* 4. AUTOMATION SETTINGS */}
        <SidebarSection
          title="Automation Settings"
          isOpen={openSections.automation}
          onToggle={() => toggleSection('automation')}
        >
          <div className="flex flex-col gap-4">
            {/* Upload Privacy */}
            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-slate-300">Upload Privacy</span>
              <div className="grid grid-cols-3 gap-1 rounded-xl border border-white/10 bg-white/[0.03] p-1">
                {PRIVACY_OPTIONS.map((opt) => {
                  const active = config.privacy === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => onChange({ privacy: opt.value })}
                      aria-pressed={active}
                      className={`rounded-lg px-2 py-1.5 text-xs font-medium transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00f0ff] ${
                        active
                          ? 'bg-[#8b5cf6]/25 text-white shadow-[inset_0_0_0_1px_rgba(139,92,246,0.55)]'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Daily Schedule read-only badge */}
            <div className="flex items-center gap-2.5 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2.5 text-xs text-slate-300">
              <Clock className="h-4 w-4 shrink-0 text-[#00f0ff]" aria-hidden="true" />
              <span>7:00 PM IST via GitHub Actions</span>
            </div>

            {/* Auto AI Title/Tags toggle */}
            <div className="flex items-start justify-between gap-3">
              <div className="flex flex-col gap-0.5">
                <label
                  htmlFor="auto-metadata-toggle"
                  className="text-xs font-medium text-slate-200"
                >
                  Auto AI Title/Tags
                </label>
                <p className="text-[11px] leading-relaxed text-slate-500">
                  Generate a title, description and tags automatically for each upload.
                </p>
              </div>
              <button
                id="auto-metadata-toggle"
                type="button"
                role="switch"
                aria-checked={config.autoMetadata}
                onClick={() => onChange({ autoMetadata: !config.autoMetadata })}
                className={`relative mt-0.5 inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00f0ff] ${
                  config.autoMetadata
                    ? 'border-[#00f0ff]/60 bg-[#00f0ff]/30'
                    : 'border-white/15 bg-white/10'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`pointer-events-none inline-block h-[18px] w-[18px] transform rounded-full transition-transform duration-150 mt-[2px] ${
                    config.autoMetadata
                      ? 'translate-x-[22px] bg-[#00f0ff] shadow-[0_0_8px_rgba(0,240,255,0.85)]'
                      : 'translate-x-[2px] bg-slate-300'
                  }`}
                />
              </button>
            </div>
          </div>
        </SidebarSection>
      </div>

      {/* 5. STICKY BOTTOM ACTIONS */}
      <div className="border-t border-white/10 bg-[#090d1a]/90 p-4 backdrop-blur-xl">
        {hasUnsavedChanges && (
          <p className="mb-2.5 text-center text-[11px] font-medium text-amber-300">
            Unsaved changes
          </p>
        )}
        <div className="flex flex-col gap-2">
          <button
            type="button"
            onClick={onSave}
            disabled={isSaving}
            className="btn-primary-cyan flex w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[#070912]"
          >
            {isSaving ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Save className="h-4 w-4" aria-hidden="true" />
            )}
            <span>{isSaving ? 'Saving…' : 'Save Active Config'}</span>
          </button>

          <button
            type="button"
            onClick={onCopyJson}
            className="btn-secondary-glass flex w-full items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00f0ff]"
          >
            <Copy className="h-3.5 w-3.5 text-[#00f0ff]" aria-hidden="true" />
            <span>Copy Config JSON</span>
          </button>
        </div>
      </div>
    </aside>
  );
}
