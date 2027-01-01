import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Activity, AudioWaveform, Sliders } from 'lucide-react';
import { useAudioEngine } from './audio/useAudioEngine';
import { StatusPill } from './components/StatusPill';
import { ToastHost } from './components/Toast';
import {
  DEFAULT_CONFIG,
  loadActiveConfig,
  saveActiveConfig,
  serializeConfigForExport,
} from './lib/config';
import {
  cleanTrackNameFromFilename,
  fetchSongArtwork,
  type FetchedArtworkResult,
} from './lib/artworkFetcher';
import { AutomationLogs } from './tabs/AutomationLogs';
import { VisualizerStudio } from './tabs/VisualizerStudio';
import type {
  AppTab,
  PreviewMode,
  ToastItem,
  ToastVariant,
  VisualizerConfig,
  VizPoolItem,
  VizRotationConfig,
} from './types';

function copyWithFallback(text: string): boolean {
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    textarea.style.pointerEvents = 'none';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export default function App() {
  const [activeTab, setActiveTab] = useState<AppTab>('studio');
  const [previewMode, setPreviewMode] = useState<PreviewMode>('shorts');
  const [longEditArtwork, setLongEditArtwork] = useState<FetchedArtworkResult | null>(null);
  const [artworkLoading, setArtworkLoading] = useState(false);
  const [artworkError, setArtworkError] = useState<string | null>(null);
  const [config, setConfig] = useState<VisualizerConfig>(DEFAULT_CONFIG);
  const [savedSnapshot, setSavedSnapshot] = useState<string>(() =>
    serializeConfigForExport(DEFAULT_CONFIG)
  );
  const [isSaving, setIsSaving] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const toastTimersRef = useRef<Map<string, number>>(new Map());
  const lastHandledTrackRef = useRef<string | null>(null);
  const artworkRequestIdRef = useRef(0);
  const configRef = useRef<VisualizerConfig>(config);
  configRef.current = config;

  const dismissToast = useCallback((id: string) => {
    const timer = toastTimersRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      toastTimersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const pushToast = useCallback(
    (message: string, variant: ToastVariant = 'info') => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      setToasts((prev) => [...prev.slice(-3), { id, message, variant }]);
      const timer = window.setTimeout(() => {
        dismissToast(id);
      }, 3000);
      toastTimersRef.current.set(id, timer);
    },
    [dismissToast]
  );

  useEffect(() => {
    const timers = toastTimersRef.current;
    return () => {
      timers.forEach((timerId) => window.clearTimeout(timerId));
      timers.clear();
    };
  }, []);

  // Load initial config from Supabase (id=1) or localStorage or DEFAULT_CONFIG
  useEffect(() => {
    let cancelled = false;
    void loadActiveConfig().then((result) => {
      if (cancelled) {
        return;
      }
      setConfig(result.config);
      setSavedSnapshot(serializeConfigForExport(result.config));
      if (result.error) {
        pushToast(`Using ${result.source} config (${result.error}).`, 'info');
      }
    });
    return () => {
      cancelled = true;
    };
  }, [pushToast]);

  const audio = useAudioEngine({
    onError: (msg) => pushToast(msg, 'error'),
    onInfo: (msg) => pushToast(msg, 'info'),
    bassBoost: config.bassBoost,
    bassGainDb: config.bassGainDb,
  });

  const handleConfigChange = useCallback((patch: Partial<VisualizerConfig>) => {
    setConfig((prev) => {
      const next = { ...prev, ...patch };
      configRef.current = next;
      return next;
    });
  }, []);

  const persistSnapshotConfig = useCallback(
    async (nextConfig: VisualizerConfig) => {
      const result = await saveActiveConfig(nextConfig);
      if (result.ok) {
        setSavedSnapshot(serializeConfigForExport(nextConfig));
      } else {
        pushToast(result.message, 'error');
      }
    },
    [pushToast]
  );

  const handleAddPoolItemAndPersist = useCallback(
    async (item: VizPoolItem) => {
      const latest = configRef.current;
      const nextConfig: VisualizerConfig = {
        ...latest,
        vizPool: [...latest.vizPool, item],
      };
      configRef.current = nextConfig;
      setConfig(nextConfig);
      await persistSnapshotConfig(nextConfig);
    },
    [persistSnapshotConfig]
  );

  const handleUpdatePoolAndPersist = useCallback(
    async (nextPool: VizPoolItem[], nextRotation?: VizRotationConfig) => {
      const latest = configRef.current;
      const nextConfig: VisualizerConfig = {
        ...latest,
        vizPool: nextPool,
        vizRotation: nextRotation ?? latest.vizRotation,
      };
      configRef.current = nextConfig;
      setConfig(nextConfig);
      await persistSnapshotConfig(nextConfig);
    },
    [persistSnapshotConfig]
  );

  const handleUpdateRotation = useCallback(
    (patch: Partial<VizRotationConfig>) => {
      const latest = configRef.current;
      const nextConfig: VisualizerConfig = {
        ...latest,
        vizRotation: {
          ...latest.vizRotation,
          ...patch,
        },
      };
      configRef.current = nextConfig;
      setConfig(nextConfig);
      void persistSnapshotConfig(nextConfig);
    },
    [persistSnapshotConfig]
  );

  const handlePreviewPoolItem = useCallback(
    (item: VizPoolItem) => {
      handleConfigChange({
        templateId: 'custom-viz',
        primaryColor: item.primaryColor,
        secondaryColor: item.secondaryColor,
        glowColor: item.glowColor,
        backgroundUrl: item.backgroundUrl,
        logoUrl: item.logoUrl,
        shakeIntensity: item.customViz.effects.bassShake,
        particleDensity: item.customViz.effects.particleDensity,
        customViz: item.customViz,
      });
      setPreviewMode('shorts');
      pushToast(`Previewing "${item.name}" in Shorts canvas.`, 'info');
    },
    [handleConfigChange, pushToast]
  );

  const handleFindArtwork = useCallback(
    async (rawQuery: string, switchToPreview = true) => {
      const cleaned = rawQuery.trim();
      if (!cleaned) {
        return;
      }
      const reqId = artworkRequestIdRef.current + 1;
      artworkRequestIdRef.current = reqId;
      setArtworkLoading(true);
      setArtworkError(null);

      try {
        const result = await fetchSongArtwork(cleaned);
        if (artworkRequestIdRef.current !== reqId) {
          return;
        }
        setLongEditArtwork(result);
        if (switchToPreview) {
          setPreviewMode('long-edit');
        }
        pushToast(
          result.source === 'itunes'
            ? `Loaded HD artwork for "${result.title ?? cleaned}".`
            : `Generated 16:9 anime/phonk artwork for "${cleaned}".`,
          'success'
        );
      } catch (err) {
        if (artworkRequestIdRef.current !== reqId) {
          return;
        }
        const msg = err instanceof Error ? err.message : 'Failed to load song artwork.';
        setArtworkError(msg);
        pushToast(msg, 'error');
      } finally {
        if (artworkRequestIdRef.current === reqId) {
          setArtworkLoading(false);
        }
      }
    },
    [pushToast]
  );

  // Auto-switch to Long Edit (> 1m) and auto-fetch artwork when an uploaded track > 60s loads
  useEffect(() => {
    const { mode, duration, fileName } = audio.state;
    if (mode !== 'file' || !fileName) {
      if (mode === 'idle') {
        lastHandledTrackRef.current = null;
      }
      return;
    }
    if (duration <= 0) {
      return;
    }
    const trackKey = `${fileName}|${Math.round(duration)}`;
    if (lastHandledTrackRef.current === trackKey) {
      return;
    }
    lastHandledTrackRef.current = trackKey;

    if (duration > 60 && config.longVideoMode.enabled) {
      setPreviewMode('long-edit');
      pushToast('Track > 1 min detected — switched to 16:9 Long-Edit Mode.', 'info');
      if (config.longVideoMode.autoFetchArtwork) {
        const cleanedQuery = cleanTrackNameFromFilename(fileName);
        void handleFindArtwork(cleanedQuery, true);
      }
    }
  }, [
    audio.state,
    config.longVideoMode.enabled,
    config.longVideoMode.autoFetchArtwork,
    handleFindArtwork,
    pushToast,
  ]);

  const currentSnapshot = useMemo(
    () => serializeConfigForExport(config),
    [config]
  );
  const hasUnsavedChanges = currentSnapshot !== savedSnapshot;

  const handleSave = useCallback(async () => {
    setIsSaving(true);
    try {
      const result = await saveActiveConfig(config);
      if (result.ok) {
        setSavedSnapshot(serializeConfigForExport(config));
        pushToast(result.message, 'success');
        if (result.omittedBlobAssets) {
          pushToast(
            'Note: temporary large image previews are not persisted across reloads.',
            'info'
          );
        }
      } else {
        pushToast(result.message, 'error');
      }
    } finally {
      setIsSaving(false);
    }
  }, [config, pushToast]);

  const handleCopyJson = useCallback(async () => {
    const json = serializeConfigForExport(config);
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(json);
        pushToast('Config JSON copied to clipboard.', 'success');
        return;
      }
    } catch {
      // Fall through to legacy textarea copy fallback
    }

    if (copyWithFallback(json)) {
      pushToast('Config JSON copied to clipboard.', 'success');
    } else {
      pushToast('Clipboard access was denied. Copy failed.', 'error');
    }
  }, [config, pushToast]);

  const handleTabKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      setActiveTab((prev) => (prev === 'studio' ? 'automation' : 'studio'));
    }
  };

  return (
    <div className="flex min-h-dvh flex-col">
      {/* Sticky Glass Header */}
      <header className="sticky top-0 z-40 border-b border-white/10 bg-[#070912]/80 backdrop-blur-xl">
        <div className="mx-auto flex max-w-[1480px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          {/* Left: Brand Lockup */}
          <div className="flex items-center gap-3 min-w-0">
            <div
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#00f0ff]/40 bg-[#00f0ff]/15 text-[#00f0ff] shadow-[0_0_20px_rgba(0,240,255,0.3)]"
              aria-hidden="true"
            >
              <AudioWaveform className="h-5 w-5" />
            </div>
            <div className="min-w-0 leading-tight">
              <h1 className="truncate text-sm font-semibold tracking-tight text-white sm:text-base">
                AutoBeat Studio
              </h1>
              <p className="truncate text-[11px] text-slate-400">
                Auto Visualizer &amp; YouTube Uploader
              </p>
            </div>
          </div>

          {/* Center/Right: Segmented Tab Control + Status Pill */}
          <div className="flex flex-1 flex-wrap items-center justify-end gap-2.5 sm:gap-4">
            <div
              role="tablist"
              aria-label="Workspace sections"
              onKeyDown={handleTabKeyDown}
              className="relative flex items-center gap-1 rounded-full border border-white/10 bg-white/[0.04] p-1"
            >
              <button
                id="tab-studio"
                type="button"
                role="tab"
                aria-selected={activeTab === 'studio'}
                aria-controls="panel-studio"
                onClick={() => setActiveTab('studio')}
                className={`relative flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00f0ff] ${
                  activeTab === 'studio'
                    ? 'bg-[#00f0ff]/15 text-[#00f0ff]'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Sliders className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Visualizer Studio</span>
                {activeTab === 'studio' && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-3 bottom-0 h-[2px] rounded-full bg-[#00f0ff] shadow-[0_0_8px_#00f0ff]"
                  />
                )}
              </button>

              <button
                id="tab-automation"
                type="button"
                role="tab"
                aria-selected={activeTab === 'automation'}
                aria-controls="panel-automation"
                onClick={() => setActiveTab('automation')}
                className={`relative flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00f0ff] ${
                  activeTab === 'automation'
                    ? 'bg-[#00f0ff]/15 text-[#00f0ff]'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Activity className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Automation &amp; Logs</span>
                {activeTab === 'automation' && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-3 bottom-0 h-[2px] rounded-full bg-[#00f0ff] shadow-[0_0_8px_#00f0ff]"
                  />
                )}
              </button>
            </div>

            <StatusPill />
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto w-full max-w-[1480px] flex-1 px-4 py-6 sm:px-6">
        <div
          id="panel-studio"
          role="tabpanel"
          aria-labelledby="tab-studio"
          hidden={activeTab !== 'studio'}
        >
          <VisualizerStudio
            config={config}
            audio={audio}
            active={activeTab === 'studio'}
            previewMode={previewMode}
            longEditArtwork={longEditArtwork}
            artworkLoading={artworkLoading}
            artworkError={artworkError}
            hasUnsavedChanges={hasUnsavedChanges}
            isSaving={isSaving}
            onPreviewModeChange={setPreviewMode}
            onFindArtwork={(query) => void handleFindArtwork(query, true)}
            onChange={handleConfigChange}
            onSave={() => void handleSave()}
            onAddPoolItemAndPersist={handleAddPoolItemAndPersist}
            onUpdatePoolAndPersist={handleUpdatePoolAndPersist}
            onUpdateRotation={handleUpdateRotation}
            onPreviewPoolItem={handlePreviewPoolItem}
            onCopyJson={() => void handleCopyJson()}
            onToast={pushToast}
          />
        </div>

        <div
          id="panel-automation"
          role="tabpanel"
          aria-labelledby="tab-automation"
          hidden={activeTab !== 'automation'}
        >
          <AutomationLogs config={config} active={activeTab === 'automation'} />
        </div>
      </main>

      <ToastHost toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
