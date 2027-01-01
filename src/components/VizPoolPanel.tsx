import { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  FileArchive,
  Layers,
  Loader2,
  Power,
  Shuffle,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  MAX_LOCAL_DATA_URL_BYTES,
  readFileAsDataUrl,
  uploadVizPoolAssetToSupabase,
} from '../lib/config';
import { isSupabaseConnected } from '../lib/supabase';
import {
  analyzeVizWithRetry,
  cleanVizTemplateName,
  revokeExtractedImageUrls,
  unpackVizArchive,
} from '../lib/vizImporter';
import type {
  CustomVizOverlay,
  ToastVariant,
  VizPoolItem,
  VizRotationConfig,
  VizRotationMode,
} from '../types';

type BatchItemStatus = 'queued' | 'extracting' | 'uploading' | 'saved' | 'error';

interface BatchQueueItem {
  queueId: string;
  file: File;
  status: BatchItemStatus;
  error?: string;
}

interface VizPoolPanelProps {
  vizPool: VizPoolItem[];
  vizRotation: VizRotationConfig;
  geminiApiKey: string;
  onAddPoolItemAndPersist: (item: VizPoolItem) => Promise<void>;
  onUpdatePoolAndPersist: (
    nextPool: VizPoolItem[],
    nextRotation?: VizRotationConfig
  ) => Promise<void>;
  onUpdateRotation: (patch: Partial<VizRotationConfig>) => void;
  onPreviewPoolItem: (item: VizPoolItem) => void;
  onToast: (message: string, variant: ToastVariant) => void;
}

function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 1024) {
    return `${Math.max(0, Math.round(bytes))} B`;
  }
  const kb = bytes / 1024;
  if (kb < 1024) {
    return `${kb.toFixed(0)} KB`;
  }
  return `${(kb / 1024).toFixed(1)} MB`;
}

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

function PoolCardThumbnail({ item }: { item: VizPoolItem }) {
  const [imgBroken, setImgBroken] = useState(false);
  const showImage = Boolean(item.backgroundUrl) && !imgBroken;

  return (
    <div
      className="relative h-20 w-full overflow-hidden rounded-lg border border-white/10 bg-[#050812]"
      style={{
        backgroundImage: `radial-gradient(circle at 70% 25%, ${item.glowColor}44, transparent 58%), linear-gradient(135deg, ${item.secondaryColor}cc 0%, #070912 100%)`,
      }}
    >
      {showImage ? (
        <img
          src={item.backgroundUrl ?? undefined}
          alt={`${item.name} background`}
          onError={() => setImgBroken(true)}
          className="h-full w-full object-cover"
        />
      ) : (
        <div className="flex h-full w-full items-center justify-center">
          <Sparkles
            className="h-5 w-5 opacity-70"
            style={{ color: item.glowColor }}
            aria-hidden="true"
          />
        </div>
      )}

      {item.logoUrl && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/20">
          <img
            src={item.logoUrl}
            alt=""
            aria-hidden="true"
            onError={(e) => {
              e.currentTarget.style.display = 'none';
            }}
            className="h-9 w-9 rounded-full border border-white/30 object-cover shadow-lg"
            style={{ boxShadow: `0 0 12px ${item.glowColor}88` }}
          />
        </div>
      )}
    </div>
  );
}

export function VizPoolPanel({
  vizPool,
  vizRotation,
  geminiApiKey,
  onAddPoolItemAndPersist,
  onUpdatePoolAndPersist,
  onUpdateRotation,
  onPreviewPoolItem,
  onToast,
}: VizPoolPanelProps) {
  const [queue, setQueue] = useState<BatchQueueItem[]>([]);
  const [isDraggingBatch, setIsDraggingBatch] = useState(false);
  const [isBatchRunning, setIsBatchRunning] = useState(false);
  const [progressText, setProgressText] = useState<string | null>(null);
  const [progressPct, setProgressPct] = useState(0);
  const [confirmClearAll, setConfirmClearAll] = useState(false);

  const batchInputRef = useRef<HTMLInputElement | null>(null);

  const enqueueFiles = (fileList: FileList | File[]) => {
    const incoming = Array.from(fileList);
    if (incoming.length === 0) {
      return;
    }

    let rejected = 0;
    const valid: BatchQueueItem[] = [];
    const existingKeys = new Set(
      queue.map((q) => `${q.file.name}|${q.file.size}|${q.file.lastModified}`)
    );

    incoming.forEach((file, idx) => {
      if (!/\.(viz|zip)$/i.test(file.name)) {
        rejected += 1;
        return;
      }
      const dedupeKey = `${file.name}|${file.size}|${file.lastModified}`;
      if (existingKeys.has(dedupeKey)) {
        return;
      }
      existingKeys.add(dedupeKey);
      valid.push({
        queueId: `q_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
        file,
        status: 'queued',
      });
    });

    if (valid.length > 0) {
      setQueue((prev) => [...prev, ...valid]);
    }
    if (rejected > 0) {
      onToast(`Skipped ${rejected} non-.viz/.zip file(s).`, 'error');
    }
  };

  const removeQueueItem = (queueId: string) => {
    if (isBatchRunning) {
      return;
    }
    setQueue((prev) => prev.filter((item) => item.queueId !== queueId));
  };

  const clearQueue = () => {
    if (isBatchRunning) {
      return;
    }
    setQueue([]);
    setProgressText(null);
    setProgressPct(0);
  };

  const pendingCount = useMemo(
    () => queue.filter((q) => q.status === 'queued' || q.status === 'error').length,
    [queue]
  );

  const enabledItems = useMemo(() => vizPool.filter((item) => item.enabled), [vizPool]);

  const nextUpId = useMemo(() => {
    if (!vizRotation.enabled || enabledItems.length === 0) {
      return null;
    }
    if (vizRotation.mode === 'sequential') {
      const nextIdx = (Math.max(-1, vizRotation.lastIndex) + 1) % enabledItems.length;
      return enabledItems[nextIdx]?.id ?? null;
    }
    if (enabledItems.length === 1) {
      return enabledItems[0]?.id ?? null;
    }
    return null;
  }, [vizRotation.enabled, vizRotation.mode, vizRotation.lastIndex, enabledItems]);

  const updateQueueStatus = (queueId: string, status: BatchItemStatus, error?: string) => {
    setQueue((prev) =>
      prev.map((row) => (row.queueId === queueId ? { ...row, status, error } : row))
    );
  };

  const handleRunBatch = async () => {
    if (isBatchRunning) {
      return;
    }
    const itemsToProcess = queue.filter((q) => q.status === 'queued' || q.status === 'error');
    if (itemsToProcess.length === 0) {
      onToast('Add at least one .viz or .zip file to the batch queue.', 'info');
      return;
    }
    const cleanKey = geminiApiKey.trim();
    if (!cleanKey) {
      onToast('Enter your Gemini API key above before running batch cloning.', 'error');
      return;
    }

    setIsBatchRunning(true);
    setProgressPct(0);

    let savedCount = 0;
    let failedCount = 0;
    const total = itemsToProcess.length;

    try {
      for (let i = 0; i < total; i += 1) {
        const entry = itemsToProcess[i];
        const stepNum = i + 1;
        setProgressText(`Extracting ${stepNum} of ${total}: ${entry.file.name}…`);
        setProgressPct(Math.round((i / total) * 100));
        updateQueueStatus(entry.queueId, 'extracting');

        let extractedArchive: Awaited<ReturnType<typeof unpackVizArchive>> | null = null;

        try {
          // 1. Unpack archive + detect extensionless images
          extractedArchive = await unpackVizArchive(entry.file);

          // 2. Analyze with Gemini (retries once after backoff before skipping)
          const analysis = await analyzeVizWithRetry(extractedArchive, cleanKey, null, 1, 2000);

          // 3. Upload assets to unique isolated Supabase folder: viz-pool/<poolId>/...
          updateQueueStatus(entry.queueId, 'uploading');
          setProgressText(`Uploading assets (${stepNum} of ${total}): ${entry.file.name}…`);

          const poolId = `viz_${Date.now()}_${i}`;
          const urlMap: Record<string, string> = {};

          const uploadSlot = async (filename: string, slotName: string): Promise<string | null> => {
            const img = extractedArchive?.images.find((im) => im.filename === filename);
            if (!img) {
              return null;
            }
            if (isSupabaseConnected) {
              const res = await uploadVizPoolAssetToSupabase(img.blob, poolId, slotName);
              if (res.uploadedToSupabase && res.url) {
                return res.url;
              }
            }
            if (img.sizeBytes <= MAX_LOCAL_DATA_URL_BYTES) {
              try {
                return await readFileAsDataUrl(img.blob);
              } catch {
                return null;
              }
            }
            return null;
          };

          let backgroundUrl: string | null = null;
          let logoUrl: string | null = null;

          if (analysis.backgroundFile) {
            backgroundUrl = await uploadSlot(analysis.backgroundFile, 'bg');
            if (backgroundUrl) {
              urlMap[analysis.backgroundFile] = backgroundUrl;
            }
          }

          if (analysis.logoFile) {
            logoUrl = await uploadSlot(analysis.logoFile, 'logo');
            if (logoUrl) {
              urlMap[analysis.logoFile] = logoUrl;
            }
          }

          const resolvedOverlays: CustomVizOverlay[] = [];
          for (let ovIdx = 0; ovIdx < analysis.overlayFiles.length; ovIdx += 1) {
            const ov = analysis.overlayFiles[ovIdx];
            const existing = urlMap[ov.filename];
            const uploadedUrl =
              existing ?? (await uploadSlot(ov.filename, `overlay_${ovIdx}`));
            if (uploadedUrl) {
              urlMap[ov.filename] = uploadedUrl;
            }
            resolvedOverlays.push({
              ...ov,
              url: uploadedUrl,
            });
          }

          const cleanName = cleanVizTemplateName(entry.file.name);
          const poolItem: VizPoolItem = {
            id: poolId,
            name: cleanName,
            enabled: true,
            createdAt: new Date().toISOString(),
            backgroundUrl,
            logoUrl,
            primaryColor: analysis.primaryColor,
            secondaryColor: analysis.secondaryColor,
            glowColor: analysis.waveOuterGlowColor || analysis.glowColor,
            customViz: {
              templateName: cleanName,
              bgTintColor: analysis.bgTintColor,
              bgTintStrength: analysis.bgTintStrength,
              bgTintStyle: analysis.bgTintStyle,
              bgGrayscaleTint: analysis.bgGrayscaleTint,
              waveCoreColor: analysis.waveCoreColor,
              waveOuterGlowColor: analysis.waveOuterGlowColor,
              centerFlareColor: analysis.centerFlareColor,
              logoGlowColor: analysis.logoGlowColor,
              spectrumStyle: analysis.spectrumStyle,
              spectrumConfig: analysis.spectrumConfig,
              effects: analysis.effects,
              overlays: resolvedOverlays,
            },
          };

          // 4. Append & immediately persist to Supabase settings (id = 1)
          await onAddPoolItemAndPersist(poolItem);
          savedCount += 1;
          updateQueueStatus(entry.queueId, 'saved');
          setProgressPct(Math.round(((i + 1) / total) * 100));
        } catch (err) {
          failedCount += 1;
          const msg = err instanceof Error ? err.message : 'Failed to extract template.';
          updateQueueStatus(entry.queueId, 'error', msg.slice(0, 120));
          setProgressPct(Math.round(((i + 1) / total) * 100));
        } finally {
          if (extractedArchive) {
            revokeExtractedImageUrls(extractedArchive.images);
          }
        }

        // Sequential pacing delay (~1.5s) between Gemini calls to avoid burst rate limits
        if (i < total - 1) {
          await waitMs(1500);
        }
      }

      setProgressText(
        `Finished: saved ${savedCount} of ${total} template${total === 1 ? '' : 's'} to Shorts pool.`
      );
      onToast(
        failedCount > 0
          ? `Saved ${savedCount} of ${total} templates (${failedCount} skipped with error).`
          : `Saved all ${savedCount} template${savedCount === 1 ? '' : 's'} to Shorts pool!`,
        failedCount > 0 && savedCount === 0 ? 'error' : 'success'
      );
    } finally {
      setIsBatchRunning(false);
    }
  };

  const handleToggleItemEnabled = async (id: string) => {
    const nextPool = vizPool.map((item) =>
      item.id === id ? { ...item, enabled: !item.enabled } : item
    );
    const nextEnabledCount = nextPool.filter((item) => item.enabled).length;
    const nextRotation: VizRotationConfig = {
      ...vizRotation,
      lastIndex:
        nextEnabledCount === 0
          ? -1
          : Math.min(vizRotation.lastIndex, nextEnabledCount - 1),
    };
    await onUpdatePoolAndPersist(nextPool, nextRotation);
  };

  const handleDeleteItem = async (id: string) => {
    const target = vizPool.find((item) => item.id === id);
    const nextPool = vizPool.filter((item) => item.id !== id);
    const nextEnabledCount = nextPool.filter((item) => item.enabled).length;
    const nextRotation: VizRotationConfig = {
      ...vizRotation,
      lastIndex:
        nextEnabledCount === 0
          ? -1
          : Math.min(vizRotation.lastIndex, nextEnabledCount - 1),
      lastUsedId: vizRotation.lastUsedId === id ? null : vizRotation.lastUsedId,
      lastUsedName:
        vizRotation.lastUsedId === id ? null : vizRotation.lastUsedName,
    };
    await onUpdatePoolAndPersist(nextPool, nextRotation);
    if (target) {
      onToast(`Removed "${target.name}" from Shorts pool.`, 'info');
    }
  };

  const handleConfirmClearAll = async () => {
    setConfirmClearAll(false);
    const resetRotation: VizRotationConfig = {
      ...vizRotation,
      lastIndex: -1,
      lastUsedId: null,
      lastUsedName: null,
    };
    await onUpdatePoolAndPersist([], resetRotation);
    onToast('Cleared all templates from the Shorts pool.', 'info');
  };

  return (
    <div className="mt-4 space-y-4 border-t border-white/10 pt-4">
      {/* MEGA BATCH UPLOADER */}
      <div>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Layers className="h-3.5 w-3.5 text-[#00f0ff]" aria-hidden="true" />
            <h3 className="text-[11px] font-semibold tracking-wider text-white uppercase">
              Mega Batch Upload (5–10 .viz Files)
            </h3>
          </div>
          {queue.length > 0 && !isBatchRunning && (
            <button
              type="button"
              onClick={clearQueue}
              className="text-[10px] font-medium text-slate-400 hover:text-white whitespace-nowrap"
            >
              Clear queue
            </button>
          )}
        </div>

        <input
          ref={batchInputRef}
          type="file"
          multiple
          accept=".viz,.zip,application/zip"
          className="hidden"
          onChange={(e) => {
            if (e.target.files) {
              enqueueFiles(e.target.files);
            }
            e.target.value = '';
          }}
        />

        <div
          role="button"
          tabIndex={0}
          onClick={() => batchInputRef.current?.click()}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              batchInputRef.current?.click();
            }
          }}
          onDragOver={(e) => {
            e.preventDefault();
            setIsDraggingBatch(true);
          }}
          onDragLeave={() => setIsDraggingBatch(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDraggingBatch(false);
            if (e.dataTransfer.files) {
              enqueueFiles(e.dataTransfer.files);
            }
          }}
          className={`mt-2 flex cursor-pointer items-center gap-2.5 rounded-xl border border-dashed px-3 py-2.5 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00f0ff] ${
            isDraggingBatch
              ? 'border-[#00f0ff] bg-[#00f0ff]/10 text-white'
              : 'border-white/20 bg-white/[0.03] text-slate-300 hover:border-[#00f0ff]/50 hover:bg-white/[0.06]'
          }`}
        >
          <Upload className="h-4 w-4 shrink-0 text-[#00f0ff]" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate text-[11px]">
            Drop 5–10+ Avee <span className="font-mono text-white">.viz</span> /{' '}
            <span className="font-mono text-white">.zip</span> files to batch clone
          </span>
        </div>

        {/* Queue list */}
        {queue.length > 0 && (
          <div className="mt-2.5 space-y-2">
            <ul className="studio-scrollbar max-h-40 space-y-1.5 overflow-y-auto pr-1">
              {queue.map((row) => (
                <li
                  key={row.queueId}
                  className="rounded-lg border border-white/10 bg-[#050812]/70 px-2.5 py-1.5 text-[11px]"
                >
                  <div className="flex items-center gap-2">
                    <FileArchive
                      className="h-3.5 w-3.5 shrink-0 text-slate-400"
                      aria-hidden="true"
                    />
                    <span
                      className="min-w-0 flex-1 truncate text-slate-200"
                      title={row.file.name}
                    >
                      {row.file.name}
                    </span>
                    <span className="shrink-0 font-mono text-[10px] text-slate-500 tabular-nums">
                      {formatFileSize(row.file.size)}
                    </span>

                    <span
                      className={`inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium whitespace-nowrap ${
                        row.status === 'saved'
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : row.status === 'error'
                          ? 'bg-[#ff4d00]/15 text-orange-300'
                          : row.status === 'extracting' || row.status === 'uploading'
                          ? 'bg-[#00f0ff]/15 text-[#00f0ff]'
                          : 'bg-white/[0.06] text-slate-300'
                      }`}
                    >
                      {row.status === 'saved' && (
                        <CheckCircle2 className="h-2.5 w-2.5" aria-hidden="true" />
                      )}
                      {row.status === 'error' && (
                        <AlertCircle className="h-2.5 w-2.5" aria-hidden="true" />
                      )}
                      {(row.status === 'extracting' || row.status === 'uploading') && (
                        <Loader2 className="h-2.5 w-2.5 animate-spin" aria-hidden="true" />
                      )}
                      <span>
                        {row.status === 'queued'
                          ? 'Queued'
                          : row.status === 'extracting'
                          ? 'Extracting…'
                          : row.status === 'uploading'
                          ? 'Uploading Assets…'
                          : row.status === 'saved'
                          ? 'Saved'
                          : 'Error'}
                      </span>
                    </span>

                    {!isBatchRunning && (
                      <button
                        type="button"
                        onClick={() => removeQueueItem(row.queueId)}
                        aria-label={`Remove ${row.file.name} from queue`}
                        className="rounded p-0.5 text-slate-500 hover:bg-white/10 hover:text-white"
                      >
                        <X className="h-3 w-3" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                  {row.status === 'error' && row.error && (
                    <p className="mt-1 truncate text-[10px] text-orange-300/90">
                      {row.error}
                    </p>
                  )}
                </li>
              ))}
            </ul>

            {/* Progress bar */}
            {progressText && (
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-2 text-[10px]">
                  <span className="min-w-0 truncate text-slate-300">{progressText}</span>
                  <span className="shrink-0 font-mono text-[#00f0ff] tabular-nums">
                    {progressPct}%
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-[#00f0ff] to-[#8b5cf6] transition-all duration-300"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={() => void handleRunBatch()}
              disabled={isBatchRunning || pendingCount === 0}
              className="btn-primary-cyan flex w-full items-center justify-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            >
              {isBatchRunning ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>
                {isBatchRunning
                  ? 'Batch Cloning in Progress…'
                  : `Extract & Save All (.viz)${pendingCount > 0 ? ` (${pendingCount})` : ''}`}
              </span>
            </button>
          </div>
        )}
      </div>

      {/* SAVED SHORTS .VIZ POOL MANAGER */}
      <div className="border-t border-white/10 pt-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <h3 className="text-[11px] font-semibold tracking-wider text-white uppercase">
              Saved Shorts .viz Pool
            </h3>
            <span className="font-mono text-[10px] text-[#00f0ff] tabular-nums">
              ({vizPool.length} {vizPool.length === 1 ? 'template' : 'templates'})
            </span>
          </div>

          {vizPool.length > 0 && (
            confirmClearAll ? (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => void handleConfirmClearAll()}
                  className="rounded-md border border-[#ff4d00]/60 bg-[#ff4d00]/20 px-2 py-0.5 text-[10px] font-semibold text-orange-200 hover:bg-[#ff4d00]/30 whitespace-nowrap"
                >
                  Confirm Clear
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClearAll(false)}
                  className="rounded-md border border-white/15 bg-white/[0.05] px-2 py-0.5 text-[10px] font-medium text-slate-300 hover:text-white whitespace-nowrap"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmClearAll(true)}
                className="inline-flex items-center gap-1 rounded-md border border-white/12 bg-white/[0.03] px-2 py-0.5 text-[10px] font-medium text-slate-400 transition-colors hover:border-[#ff4d00]/50 hover:text-orange-200 whitespace-nowrap"
              >
                <Trash2 className="h-2.5 w-2.5" aria-hidden="true" />
                <span>Clear All Pool</span>
              </button>
            )
          )}
        </div>

        {/* Auto-Switch Toggle + Rotation Mode Selector */}
        <div className="mt-2.5 flex flex-col gap-2.5 rounded-xl border border-white/10 bg-white/[0.025] p-2.5">
          <div className="flex items-start justify-between gap-2.5">
            <div className="flex flex-col gap-0.5">
              <label
                htmlFor="viz-auto-switch-toggle"
                className="text-[11px] font-medium text-slate-200"
              >
                Auto-Switch .viz for Every Short (&lt;= 60s)
              </label>
              <p className="text-[10px] leading-snug text-slate-500">
                {enabledItems.length > 0
                  ? `${enabledItems.length} enabled · ${
                      vizRotation.lastUsedName
                        ? `Last: ${vizRotation.lastUsedName}`
                        : 'Ready for next 7 PM Short'
                    }`
                  : 'Add templates below to enable automatic rotation.'}
              </p>
            </div>
            <button
              id="viz-auto-switch-toggle"
              type="button"
              role="switch"
              aria-checked={vizRotation.enabled}
              onClick={() => onUpdateRotation({ enabled: !vizRotation.enabled })}
              className={`relative mt-0.5 inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00f0ff] ${
                vizRotation.enabled
                  ? 'border-[#00f0ff]/60 bg-[#00f0ff]/30'
                  : 'border-white/15 bg-white/10'
              }`}
            >
              <span
                aria-hidden="true"
                className={`pointer-events-none mt-[1px] inline-block h-4 w-4 transform rounded-full transition-transform duration-150 ${
                  vizRotation.enabled
                    ? 'translate-x-[17px] bg-[#00f0ff] shadow-[0_0_8px_rgba(0,240,255,0.85)]'
                    : 'translate-x-[1px] bg-slate-300'
                }`}
              />
            </button>
          </div>

          <div
            role="group"
            aria-label="Template rotation order"
            className="grid grid-cols-2 gap-1 rounded-lg border border-white/10 bg-white/[0.03] p-0.5"
          >
            {(
              [
                { id: 'sequential', label: 'Sequential (1 → 2 → 3)' },
                { id: 'random', label: 'Random (No Repeat)' },
              ] as readonly { id: VizRotationMode; label: string }[]
            ).map((opt) => {
              const active = vizRotation.mode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onUpdateRotation({ mode: opt.id })}
                  aria-pressed={active}
                  className={`inline-flex items-center justify-center gap-1 rounded-md px-1.5 py-1 text-[10px] font-medium transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00f0ff] ${
                    active
                      ? 'bg-[#00f0ff]/18 text-[#00f0ff] shadow-[inset_0_0_0_1px_rgba(0,240,255,0.45)]'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {opt.id === 'random' && (
                    <Shuffle className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                  )}
                  <span className="truncate">{opt.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Scrollable 2-Column Pool Card Grid */}
        {vizPool.length === 0 ? (
          <div className="mt-2.5 rounded-xl border border-dashed border-white/12 bg-white/[0.02] px-3 py-4 text-center">
            <p className="text-[11px] text-slate-400">
              Your Shorts pool is empty.
            </p>
            <p className="mt-1 text-[10px] text-slate-500">
              Drop multiple <span className="font-mono text-slate-400">.viz</span> files above or
              click <span className="text-slate-300">Save to Pool</span> on a cloned template.
            </p>
          </div>
        ) : (
          <div className="studio-scrollbar mt-2.5 grid max-h-[340px] grid-cols-2 gap-2 overflow-y-auto pr-1">
            {vizPool.map((item) => {
              const isNextUp = item.id === nextUpId;
              return (
                <div
                  key={item.id}
                  className={`flex flex-col gap-1.5 rounded-xl border p-2 transition-colors ${
                    isNextUp
                      ? 'border-[#00f0ff]/60 bg-[#00f0ff]/[0.06] shadow-[0_0_18px_-8px_rgba(0,240,255,0.75)]'
                      : item.enabled
                      ? 'border-white/12 bg-white/[0.03]'
                      : 'border-white/8 bg-white/[0.015] opacity-60'
                  }`}
                >
                  <div className="relative">
                    <PoolCardThumbnail item={item} />
                    {isNextUp && (
                      <span className="absolute left-1 top-1 rounded bg-[#00f0ff] px-1.5 py-0.5 text-[9px] font-bold tracking-wide text-[#070912] uppercase shadow">
                        Next Up
                      </span>
                    )}
                    {!item.enabled && (
                      <span className="absolute right-1 top-1 rounded bg-black/75 px-1.5 py-0.5 text-[9px] font-medium text-slate-300 uppercase">
                        Paused
                      </span>
                    )}
                  </div>

                  <div className="min-w-0">
                    <p
                      className="truncate text-[11px] font-semibold text-white"
                      title={item.name}
                    >
                      {item.name}
                    </p>
                    <div className="mt-1 flex items-center justify-between gap-1">
                      <div className="flex items-center gap-1">
                        {[item.primaryColor, item.secondaryColor, item.glowColor].map(
                          (hex, idx) => (
                            <span
                              key={`${item.id}-c${idx}`}
                              className="h-2.5 w-2.5 rounded-full border border-white/25"
                              style={{ backgroundColor: hex }}
                              title={hex}
                            />
                          )
                        )}
                      </div>
                      <span className="truncate font-mono text-[9px] text-slate-500">
                        {item.customViz.spectrumStyle}
                      </span>
                    </div>
                  </div>

                  {/* Card Actions: Preview, Enable/Disable, Delete */}
                  <div className="mt-0.5 grid grid-cols-3 gap-1">
                    <button
                      type="button"
                      onClick={() => onPreviewPoolItem(item)}
                      title="Preview in Shorts canvas"
                      aria-label={`Preview ${item.name}`}
                      className="flex items-center justify-center gap-1 rounded-md border border-white/12 bg-white/[0.04] py-1 text-[10px] font-medium text-slate-200 transition-colors hover:border-[#00f0ff]/50 hover:text-[#00f0ff] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00f0ff]"
                    >
                      <Eye className="h-3 w-3" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleToggleItemEnabled(item.id)}
                      title={item.enabled ? 'Disable in rotation' : 'Enable in rotation'}
                      aria-label={`${item.enabled ? 'Disable' : 'Enable'} ${item.name}`}
                      aria-pressed={item.enabled}
                      className={`flex items-center justify-center gap-1 rounded-md border py-1 text-[10px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00f0ff] ${
                        item.enabled
                          ? 'border-emerald-400/40 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
                          : 'border-white/12 bg-white/[0.04] text-slate-400 hover:text-white'
                      }`}
                    >
                      <Power className="h-3 w-3" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteItem(item.id)}
                      title="Delete from pool"
                      aria-label={`Delete ${item.name}`}
                      className="flex items-center justify-center gap-1 rounded-md border border-white/12 bg-white/[0.04] py-1 text-[10px] font-medium text-slate-400 transition-colors hover:border-[#ff4d00]/50 hover:bg-[#ff4d00]/15 hover:text-orange-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00f0ff]"
                    >
                      <Trash2 className="h-3 w-3" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
