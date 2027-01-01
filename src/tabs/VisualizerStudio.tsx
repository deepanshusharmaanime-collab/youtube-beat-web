import { Film, Monitor, Smartphone, Sparkles } from 'lucide-react';
import { AudioControls } from '../components/AudioControls';
import { ControlsSidebar } from '../components/ControlsSidebar';
import { VisualizerCanvas } from '../visualizer/VisualizerCanvas';
import type { AudioEngineControls } from '../audio/useAudioEngine';
import type { FetchedArtworkResult } from '../lib/artworkFetcher';
import type {
  AspectRatio,
  PreviewMode,
  ToastVariant,
  VisualizerConfig,
  VizPoolItem,
  VizRotationConfig,
} from '../types';

interface VisualizerStudioProps {
  config: VisualizerConfig;
  audio: AudioEngineControls;
  active: boolean;
  previewMode: PreviewMode;
  longEditArtwork: FetchedArtworkResult | null;
  artworkLoading: boolean;
  artworkError: string | null;
  hasUnsavedChanges: boolean;
  isSaving: boolean;
  onPreviewModeChange: (mode: PreviewMode) => void;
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

export function VisualizerStudio({
  config,
  audio,
  active,
  previewMode,
  longEditArtwork,
  artworkLoading,
  artworkError,
  hasUnsavedChanges,
  isSaving,
  onPreviewModeChange,
  onFindArtwork,
  onChange,
  onSave,
  onAddPoolItemAndPersist,
  onUpdatePoolAndPersist,
  onUpdateRotation,
  onPreviewPoolItem,
  onCopyJson,
  onToast,
}: VisualizerStudioProps) {
  const isLongEdit = previewMode === 'long-edit';

  return (
    <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,62%)_minmax(320px,38%)]">
      {/* Left column: Preview Stage + Audio Control Bar */}
      <section aria-label="Live visualizer preview" className="flex min-w-0 flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <span className="font-medium text-white">Live Preview</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">
              {isLongEdit
                ? '1920×1080 Motion Edit'
                : `${config.aspectRatio === '9:16' ? '1080×1920' : '1920×1080'} output`}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Preview Mode pill switch */}
            <div
              role="group"
              aria-label="Preview mode"
              className="flex items-center gap-1 rounded-full border border-white/10 bg-white/[0.04] p-1"
            >
              <button
                type="button"
                onClick={() => onPreviewModeChange('shorts')}
                aria-pressed={!isLongEdit}
                className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition-all duration-150 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00f0ff] ${
                  !isLongEdit
                    ? 'bg-[#00f0ff]/18 text-[#00f0ff] shadow-[inset_0_0_0_1px_rgba(0,240,255,0.45)]'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Shorts / .viz Template</span>
              </button>
              <button
                type="button"
                onClick={() => onPreviewModeChange('long-edit')}
                aria-pressed={isLongEdit}
                className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition-all duration-150 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00f0ff] ${
                  isLongEdit
                    ? 'bg-[#ff4d00]/22 text-orange-200 shadow-[inset_0_0_0_1px_rgba(255,77,0,0.55)]'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Film className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Long Edit (&gt;1m)</span>
              </button>
            </div>

            {/* Aspect ratio toggle synced with sidebar (for Shorts / .viz mode) */}
            {!isLongEdit && (
              <div
                role="group"
                aria-label="Preview aspect ratio"
                className="flex items-center gap-1 rounded-xl border border-white/10 bg-white/[0.04] p-1"
              >
                {(['9:16', '16:9'] as AspectRatio[]).map((ratio) => {
                  const selected = config.aspectRatio === ratio;
                  return (
                    <button
                      key={ratio}
                      type="button"
                      onClick={() => onChange({ aspectRatio: ratio })}
                      aria-pressed={selected}
                      className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-all duration-150 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00f0ff] ${
                        selected
                          ? 'bg-[#00f0ff]/18 text-[#00f0ff] shadow-[inset_0_0_0_1px_rgba(0,240,255,0.45)]'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {ratio === '9:16' ? (
                        <Smartphone className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <Monitor className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      <span>{ratio === '9:16' ? '9:16' : '16:9'}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <VisualizerCanvas
          config={config}
          previewMode={previewMode}
          longEditArtworkUrl={longEditArtwork?.url ?? null}
          getAudioFrame={audio.getAudioFrame}
          active={active}
        />

        <AudioControls audio={audio} />
      </section>

      {/* Right column: Customization Sidebar */}
      <ControlsSidebar
        config={config}
        hasUnsavedChanges={hasUnsavedChanges}
        isSaving={isSaving}
        longEditArtwork={longEditArtwork}
        artworkLoading={artworkLoading}
        artworkError={artworkError}
        onFindArtwork={onFindArtwork}
        onChange={onChange}
        onSave={onSave}
        onAddPoolItemAndPersist={onAddPoolItemAndPersist}
        onUpdatePoolAndPersist={onUpdatePoolAndPersist}
        onUpdateRotation={onUpdateRotation}
        onPreviewPoolItem={onPreviewPoolItem}
        onCopyJson={onCopyJson}
        onToast={onToast}
      />
    </div>
  );
}
