import { Monitor, Smartphone } from 'lucide-react';
import { AudioControls } from '../components/AudioControls';
import { ControlsSidebar } from '../components/ControlsSidebar';
import { VisualizerCanvas } from '../visualizer/VisualizerCanvas';
import type { AudioEngineControls } from '../audio/useAudioEngine';
import type { AspectRatio, ToastVariant, VisualizerConfig } from '../types';

interface VisualizerStudioProps {
  config: VisualizerConfig;
  audio: AudioEngineControls;
  active: boolean;
  hasUnsavedChanges: boolean;
  isSaving: boolean;
  onChange: (patch: Partial<VisualizerConfig>) => void;
  onSave: () => void;
  onCopyJson: () => void;
  onToast: (message: string, variant: ToastVariant) => void;
}

export function VisualizerStudio({
  config,
  audio,
  active,
  hasUnsavedChanges,
  isSaving,
  onChange,
  onSave,
  onCopyJson,
  onToast,
}: VisualizerStudioProps) {
  return (
    <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,62%)_minmax(320px,38%)]">
      {/* Left column: Preview Stage + Audio Control Bar */}
      <section aria-label="Live visualizer preview" className="flex min-w-0 flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <span className="font-medium text-white">Live Preview</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">
              {config.aspectRatio === '9:16' ? '1080×1920' : '1920×1080'} output
            </span>
          </div>

          {/* Aspect ratio toggle synced with sidebar */}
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
                  className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-all duration-150 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00f0ff] ${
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
                  <span>{ratio === '9:16' ? '9:16 Shorts' : '16:9 Landscape'}</span>
                </button>
              );
            })}
          </div>
        </div>

        <VisualizerCanvas
          config={config}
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
        onChange={onChange}
        onSave={onSave}
        onCopyJson={onCopyJson}
        onToast={onToast}
      />
    </div>
  );
}
