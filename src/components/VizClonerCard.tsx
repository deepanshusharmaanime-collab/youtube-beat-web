import { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  EyeOff,
  FileArchive,
  FolderPlus,
  Image as ImageIcon,
  KeyRound,
  Loader2,
  Save,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import {
  MAX_LOCAL_DATA_URL_BYTES,
  readFileAsDataUrl,
  uploadVizBlobToSupabase,
  uploadVizPoolAssetToSupabase,
} from '../lib/config';
import { isSupabaseConnected } from '../lib/supabase';
import {
  analyzeVizWithGemini,
  cleanVizTemplateName,
  getEnvGeminiApiKey,
  loadGeminiApiKey,
  revokeExtractedImageUrls,
  saveGeminiApiKey,
  unpackVizArchive,
} from '../lib/vizImporter';
import { VizPoolPanel } from './VizPoolPanel';
import type {
  CustomVizOverlay,
  ExtractedVizArchive,
  ExtractedVizImage,
  ToastVariant,
  VisualizerConfig,
  VizPoolItem,
  VizRotationConfig,
} from '../types';

type ClonerStep =
  | 'idle'
  | 'unzip'
  | 'extract'
  | 'analyze'
  | 'upload'
  | 'done';

type ImageRoleChoice = 'none' | 'background' | 'logo' | 'overlay';

const STEP_LIST: readonly { id: Exclude<ClonerStep, 'idle'>; label: string }[] = [
  { id: 'unzip', label: 'Unzipping .viz archive...' },
  { id: 'extract', label: 'Extracting images & scene.json...' },
  { id: 'analyze', label: 'AI analyzing layout, colors & elements...' },
  { id: 'upload', label: 'Uploading assets to Supabase...' },
  { id: 'done', label: 'Template applied to Live Preview!' },
];

const STEP_ORDER: Record<ClonerStep, number> = {
  idle: -1,
  unzip: 0,
  extract: 1,
  analyze: 2,
  upload: 3,
  done: 4,
};

interface VizClonerCardProps {
  config: VisualizerConfig;
  isSaving: boolean;
  onChange: (patch: Partial<VisualizerConfig>) => void;
  onSave: () => void;
  onAddPoolItemAndPersist: (item: VizPoolItem) => Promise<void>;
  onUpdatePoolAndPersist: (
    nextPool: VizPoolItem[],
    nextRotation?: VizRotationConfig
  ) => Promise<void>;
  onUpdateRotation: (patch: Partial<VizRotationConfig>) => void;
  onPreviewPoolItem: (item: VizPoolItem) => void;
  onToast: (message: string, variant: ToastVariant) => void;
}

export function VizClonerCard({
  config,
  isSaving,
  onChange,
  onSave,
  onAddPoolItemAndPersist,
  onUpdatePoolAndPersist,
  onUpdateRotation,
  onPreviewPoolItem,
  onToast,
}: VizClonerCardProps) {
  const envKey = getEnvGeminiApiKey();
  const [apiKey, setApiKey] = useState<string>(() => loadGeminiApiKey());
  const [showKey, setShowKey] = useState(false);

  const [vizFile, setVizFile] = useState<File | null>(null);
  const [isDraggingViz, setIsDraggingViz] = useState(false);

  const [refFile, setRefFile] = useState<File | null>(null);
  const [refPreviewUrl, setRefPreviewUrl] = useState<string | null>(null);

  const [step, setStep] = useState<ClonerStep>('idle');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  const [isSavingToPool, setIsSavingToPool] = useState(false);

  const [extracted, setExtracted] = useState<ExtractedVizArchive | null>(null);
  const [uploadedUrls, setUploadedUrls] = useState<Record<string, string>>({});
  const [roleMap, setRoleMap] = useState<Record<string, ImageRoleChoice>>({});

  const vizInputRef = useRef<HTMLInputElement | null>(null);
  const refInputRef = useRef<HTMLInputElement | null>(null);
  const extractedRef = useRef<ExtractedVizArchive | null>(null);
  extractedRef.current = extracted;

  useEffect(() => {
    return () => {
      if (extractedRef.current) {
        revokeExtractedImageUrls(extractedRef.current.images);
      }
    };
  }, []);

  useEffect(() => {
    return () => {
      if (refPreviewUrl) {
        URL.revokeObjectURL(refPreviewUrl);
      }
    };
  }, [refPreviewUrl]);

  const handleSaveKey = () => {
    if (!apiKey.trim()) {
      onToast('Enter a valid Gemini API key before saving.', 'error');
      return;
    }
    saveGeminiApiKey(apiKey);
    onToast('Gemini API key saved in browser localStorage.', 'success');
  };

  const handleSelectVizFile = (file: File) => {
    if (!/\.(viz|zip)$/i.test(file.name)) {
      onToast('Please choose an Avee Player .viz or .zip file.', 'error');
      return;
    }
    setVizFile(file);
    setErrorMsg(null);
    if (step === 'done') {
      setStep('idle');
    }
  };

  const handleSelectRefFile = (file: File) => {
    const valid =
      ['image/png', 'image/jpeg', 'image/webp'].includes(file.type) ||
      /\.(png|jpe?g|webp)$/i.test(file.name);
    if (!valid) {
      onToast('Reference screenshot must be PNG, JPG, or WebP.', 'error');
      return;
    }
    if (refPreviewUrl) {
      URL.revokeObjectURL(refPreviewUrl);
    }
    setRefFile(file);
    setRefPreviewUrl(URL.createObjectURL(file));
  };

  const clearRefFile = () => {
    if (refPreviewUrl) {
      URL.revokeObjectURL(refPreviewUrl);
    }
    setRefFile(null);
    setRefPreviewUrl(null);
  };

  const resolveAssetUrl = (filename: string, map: Record<string, string>): string | null => {
    if (map[filename]) {
      return map[filename];
    }
    const found = extracted?.images.find((i) => i.filename === filename);
    return found?.previewUrl ?? null;
  };

  const handleClone = async () => {
    if (!vizFile) {
      onToast('Upload a .viz or .zip template file first.', 'error');
      return;
    }
    const activeKey = (envKey || apiKey).trim();
    if (!activeKey) {
      setErrorMsg('Please enter your Gemini API key first.');
      onToast('Missing Gemini API key.', 'error');
      return;
    }

    if (!envKey && apiKey.trim()) {
      saveGeminiApiKey(apiKey);
    }

    setIsRunning(true);
    setErrorMsg(null);

    try {
      // Steps 1 & 2: Unzip and extract images + scene.json
      const archive = await unpackVizArchive(vizFile, {
        onStep: (s) => setStep(s),
      });

      if (extractedRef.current) {
        revokeExtractedImageUrls(extractedRef.current.images);
      }
      setExtracted(archive);

      // Step 3: Multimodal Gemini Analysis
      setStep('analyze');
      const analysis = await analyzeVizWithGemini(archive, activeKey, refFile);

      // Step 4: Upload full-resolution extracted assets to Supabase (or prepare local previews)
      setStep('upload');
      const importTimestamp = Date.now();
      const neededFiles = new Set<string>();
      if (analysis.backgroundFile) neededFiles.add(analysis.backgroundFile);
      if (analysis.logoFile) neededFiles.add(analysis.logoFile);
      for (const ov of analysis.overlayFiles) {
        neededFiles.add(ov.filename);
      }

      const urlMap: Record<string, string> = {};
      let uploadFailedCount = 0;

      for (const img of archive.images) {
        if (!neededFiles.has(img.filename)) {
          continue;
        }
        if (isSupabaseConnected) {
          const uploadRes = await uploadVizBlobToSupabase(
            img.blob,
            img.filename,
            importTimestamp
          );
          if (uploadRes.uploadedToSupabase && uploadRes.url) {
            urlMap[img.filename] = uploadRes.url;
            continue;
          }
          uploadFailedCount += 1;
        }

        // Local preview fallback: Data URL if compact (<1.5MB), else session object URL
        if (img.sizeBytes <= MAX_LOCAL_DATA_URL_BYTES) {
          try {
            urlMap[img.filename] = await readFileAsDataUrl(img.blob);
          } catch {
            urlMap[img.filename] = img.previewUrl;
          }
        } else {
          urlMap[img.filename] = img.previewUrl;
        }
      }

      if (uploadFailedCount > 0) {
        onToast(
          `${uploadFailedCount} asset(s) failed to upload to Supabase — using local previews.`,
          'error'
        );
      }

      setUploadedUrls(urlMap);

      // Build initial role map for manual gallery overrides
      const nextRoles: Record<string, ImageRoleChoice> = {};
      for (const img of archive.images) {
        if (analysis.backgroundFile === img.filename) {
          nextRoles[img.filename] = 'background';
        } else if (analysis.logoFile === img.filename) {
          nextRoles[img.filename] = 'logo';
        } else if (analysis.overlayFiles.some((ov) => ov.filename === img.filename)) {
          nextRoles[img.filename] = 'overlay';
        } else {
          nextRoles[img.filename] = 'none';
        }
      }
      setRoleMap(nextRoles);

      const resolvedOverlays: CustomVizOverlay[] = analysis.overlayFiles.map((ov) => ({
        ...ov,
        url: urlMap[ov.filename] ?? null,
      }));

      // Step 5: Apply directly to Live Preview & sync UI state
      const backgroundUrl = analysis.backgroundFile
        ? urlMap[analysis.backgroundFile] ?? null
        : null;
      const logoUrl = analysis.logoFile ? urlMap[analysis.logoFile] ?? null : null;

      onChange({
        templateId: 'custom-viz',
        primaryColor: analysis.primaryColor,
        secondaryColor: analysis.secondaryColor,
        glowColor: analysis.waveOuterGlowColor || analysis.glowColor,
        shakeIntensity: analysis.effects.bassShake,
        particleDensity: analysis.effects.particleDensity,
        backgroundUrl,
        logoUrl,
        customViz: {
          templateName: analysis.templateName,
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
      });

      setStep('done');
      onToast(
        `Cloned "${analysis.templateName}" and applied to Live Preview!`,
        'success'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to clone .viz template.';
      setErrorMsg(msg);
      setStep('idle');
      onToast(msg, 'error');
    } finally {
      setIsRunning(false);
    }
  };

  const handleOverrideRole = async (img: ExtractedVizImage, nextRole: ImageRoleChoice) => {
    const updatedRoles: Record<string, ImageRoleChoice> = { ...roleMap };
    // Ensure single Background and single Center Logo assignments
    if (nextRole === 'background' || nextRole === 'logo') {
      for (const key of Object.keys(updatedRoles)) {
        if (updatedRoles[key] === nextRole) {
          updatedRoles[key] = 'none';
        }
      }
    }
    updatedRoles[img.filename] = nextRole;
    setRoleMap(updatedRoles);

    let assetUrl = uploadedUrls[img.filename] ?? null;
    if (!assetUrl && nextRole !== 'none') {
      if (isSupabaseConnected) {
        const up = await uploadVizBlobToSupabase(img.blob, img.filename, Date.now());
        if (up.uploadedToSupabase && up.url) {
          assetUrl = up.url;
        }
      }
      if (!assetUrl) {
        if (img.sizeBytes <= MAX_LOCAL_DATA_URL_BYTES) {
          try {
            assetUrl = await readFileAsDataUrl(img.blob);
          } catch {
            assetUrl = img.previewUrl;
          }
        } else {
          assetUrl = img.previewUrl;
        }
      }
      setUploadedUrls((prev) => ({ ...prev, [img.filename]: assetUrl! }));
    }

    const currentCv = config.customViz;
    if (!currentCv) {
      return;
    }

    const bgFile = Object.entries(updatedRoles).find(([, r]) => r === 'background')?.[0];
    const logoFile = Object.entries(updatedRoles).find(([, r]) => r === 'logo')?.[0];
    const overlayFilenames = Object.entries(updatedRoles)
      .filter(([, r]) => r === 'overlay')
      .map(([name]) => name);

    const nextOverlays: CustomVizOverlay[] = overlayFilenames.map((filename) => {
      const existing = currentCv.overlays.find((ov) => ov.filename === filename);
      const url = filename === img.filename ? assetUrl : resolveAssetUrl(filename, uploadedUrls);
      if (existing) {
        return { ...existing, url: url ?? existing.url };
      }
      return {
        filename,
        url,
        role: 'ring_glow',
        x: 0.5,
        y: 0.46,
        scale: 1.0,
        opacity: 0.85,
        blendMode: 'screen',
        beatReactive: true,
      };
    });

    onChange({
      templateId: 'custom-viz',
      backgroundUrl: bgFile
        ? bgFile === img.filename
          ? assetUrl
          : resolveAssetUrl(bgFile, uploadedUrls)
        : null,
      logoUrl: logoFile
        ? logoFile === img.filename
          ? assetUrl
          : resolveAssetUrl(logoFile, uploadedUrls)
        : null,
      customViz: {
        ...currentCv,
        overlays: nextOverlays,
      },
    });
  };

  const handleSaveSingleToPool = async () => {
    if (!config.customViz || isSavingToPool) {
      return;
    }
    setIsSavingToPool(true);
    try {
      const poolId = `viz_${Date.now()}_${config.vizPool.length}`;
      const resolveForPool = async (
        currentUrl: string | null,
        filename: string | undefined,
        slotName: string
      ): Promise<string | null> => {
        if (!currentUrl) {
          return null;
        }
        // Reuse already-uploaded HTTPS URLs; isolate local/blob assets under viz-pool/<poolId>/
        if (/^https?:\/\//i.test(currentUrl)) {
          return currentUrl;
        }
        const localImg = filename
          ? extracted?.images.find((im) => im.filename === filename)
          : undefined;
        if (localImg && isSupabaseConnected) {
          const uploaded = await uploadVizPoolAssetToSupabase(
            localImg.blob,
            poolId,
            slotName
          );
          if (uploaded.uploadedToSupabase && uploaded.url) {
            return uploaded.url;
          }
        }
        if (currentUrl.startsWith('data:')) {
          return currentUrl;
        }
        if (localImg && localImg.sizeBytes <= MAX_LOCAL_DATA_URL_BYTES) {
          try {
            return await readFileAsDataUrl(localImg.blob);
          } catch {
            return null;
          }
        }
        return null;
      };

      const bgFile = Object.entries(roleMap).find(([, r]) => r === 'background')?.[0];
      const logoFile = Object.entries(roleMap).find(([, r]) => r === 'logo')?.[0];

      const backgroundUrl = await resolveForPool(config.backgroundUrl, bgFile, 'bg');
      const logoUrl = await resolveForPool(config.logoUrl, logoFile, 'logo');

      const nextOverlays: CustomVizOverlay[] = [];
      for (let idx = 0; idx < config.customViz.overlays.length; idx += 1) {
        const ov = config.customViz.overlays[idx];
        const ovUrl = await resolveForPool(ov.url, ov.filename, `overlay_${idx}`);
        nextOverlays.push({ ...ov, url: ovUrl });
      }

      const derivedName = vizFile
        ? cleanVizTemplateName(vizFile.name)
        : cleanVizTemplateName(config.customViz.templateName);

      const newItem: VizPoolItem = {
        id: poolId,
        name: derivedName,
        enabled: true,
        createdAt: new Date().toISOString(),
        backgroundUrl,
        logoUrl,
        primaryColor: config.primaryColor,
        secondaryColor: config.secondaryColor,
        glowColor: config.customViz.waveOuterGlowColor || config.glowColor,
        customViz: {
          ...config.customViz,
          templateName: derivedName,
          overlays: nextOverlays,
        },
      };

      await onAddPoolItemAndPersist(newItem);
      onToast(`Saved "${derivedName}" to Shorts .viz pool.`, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to save template to pool.';
      onToast(msg, 'error');
    } finally {
      setIsSavingToPool(false);
    }
  };

  const activeStepIdx = STEP_ORDER[step];

  return (
    <div className="border-b border-white/10 bg-gradient-to-br from-[#8b5cf6]/[0.09] via-white/[0.02] to-[#00f0ff]/[0.06] p-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border border-[#a855f7]/40 bg-[#a855f7]/20 text-[#d8b4fe]"
            aria-hidden="true"
          >
            <Sparkles className="h-3.5 w-3.5" />
          </span>
          <h2 className="text-xs font-semibold tracking-wider text-white uppercase">
            AI .viz Template Cloner
          </h2>
        </div>
        {config.customViz && (
          <button
            type="button"
            onClick={() => onChange({ templateId: 'custom-viz' })}
            className={`rounded-md px-2 py-0.5 text-[10px] font-medium transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00f0ff] ${
              config.templateId === 'custom-viz'
                ? 'bg-[#a855f7]/30 text-[#f3e8ff] border border-[#a855f7]/50'
                : 'bg-white/[0.06] text-slate-300 border border-white/10 hover:text-white'
            }`}
          >
            {config.templateId === 'custom-viz' ? 'Active Clone' : 'Use Clone'}
          </button>
        )}
      </div>

      <p className="mt-1.5 text-[11px] leading-relaxed text-slate-400">
        Import any Avee Player <span className="font-mono text-slate-300">.viz</span> or{' '}
        <span className="font-mono text-slate-300">.zip</span> file to unpack hidden assets and
        clone its layout with Gemini.
      </p>

      {/* .viz / .zip Dropzone */}
      <input
        ref={vizInputRef}
        type="file"
        accept=".viz,.zip,application/zip"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleSelectVizFile(f);
          e.target.value = '';
        }}
      />
      <div
        role="button"
        tabIndex={0}
        onClick={() => vizInputRef.current?.click()}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            vizInputRef.current?.click();
          }
        }}
        onDragOver={(e) => {
          e.preventDefault();
          setIsDraggingViz(true);
        }}
        onDragLeave={() => setIsDraggingViz(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDraggingViz(false);
          const f = e.dataTransfer.files?.[0];
          if (f) handleSelectVizFile(f);
        }}
        className={`mt-3 flex cursor-pointer items-center gap-2.5 rounded-xl border border-dashed px-3 py-3 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00f0ff] ${
          isDraggingViz
            ? 'border-[#00f0ff] bg-[#00f0ff]/10 text-white'
            : vizFile
            ? 'border-[#a855f7]/60 bg-[#a855f7]/10 text-white'
            : 'border-white/20 bg-white/[0.03] text-slate-300 hover:border-[#00f0ff]/50 hover:bg-white/[0.06]'
        }`}
      >
        <FileArchive
          className={`h-4 w-4 shrink-0 ${vizFile ? 'text-[#d8b4fe]' : 'text-slate-400'}`}
          aria-hidden="true"
        />
        <span className="min-w-0 flex-1 truncate">
          {vizFile ? vizFile.name : 'Drop Avee .viz or .zip file here'}
        </span>
        {vizFile ? (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setVizFile(null);
              setStep('idle');
            }}
            aria-label="Remove .viz file"
            className="rounded p-0.5 text-slate-400 hover:bg-white/10 hover:text-white"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        ) : (
          <Upload className="h-3.5 w-3.5 shrink-0 text-slate-500" aria-hidden="true" />
        )}
      </div>

      {/* Optional Reference Screenshot */}
      <input
        ref={refInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleSelectRefFile(f);
          e.target.value = '';
        }}
      />
      <div className="mt-2.5">
        {refFile && refPreviewUrl ? (
          <div className="flex items-center gap-2.5 rounded-xl border border-white/12 bg-white/[0.03] p-2">
            <img
              src={refPreviewUrl}
              alt="Reference screenshot preview"
              className="h-10 w-10 shrink-0 rounded-lg object-cover border border-white/10"
            />
            <div className="min-w-0 flex-1">
              <p className="truncate text-[11px] font-medium text-white">{refFile.name}</p>
              <p className="text-[10px] text-slate-400">Reference look attached</p>
            </div>
            <button
              type="button"
              onClick={clearRefFile}
              aria-label="Remove reference screenshot"
              className="rounded p-1 text-slate-400 hover:bg-white/10 hover:text-white"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => refInputRef.current?.click()}
            className="flex w-full items-center gap-2 rounded-xl border border-white/10 bg-white/[0.02] px-3 py-2 text-left text-[11px] text-slate-400 transition-colors hover:border-white/25 hover:bg-white/[0.05] hover:text-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00f0ff]"
          >
            <ImageIcon className="h-3.5 w-3.5 shrink-0 text-slate-500" aria-hidden="true" />
            <span className="truncate">
              Reference Screenshot (Optional — helps AI match exact Avee look)
            </span>
          </button>
        )}
      </div>

      {/* Compact Gemini API Key input */}
      <div className="mt-2.5 flex flex-col gap-1">
        <div className="flex items-center justify-between text-[11px]">
          <label htmlFor="gemini-key-input" className="flex items-center gap-1.5 text-slate-300">
            <KeyRound className="h-3 w-3 text-[#00f0ff]" aria-hidden="true" />
            <span>Gemini API Key</span>
          </label>
          {envKey ? (
            <span className="font-mono text-[10px] text-emerald-300">
              Loaded from env
            </span>
          ) : (
            <span className="text-[10px] text-slate-500">Saved in browser</span>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          <div className="relative flex-1">
            <input
              id="gemini-key-input"
              type={showKey ? 'text' : 'password'}
              value={envKey ? '••••••••••••••••••••' : apiKey}
              disabled={Boolean(envKey)}
              placeholder="Paste AIza... key"
              autoComplete="off"
              onChange={(e) => setApiKey(e.target.value)}
              className="w-full rounded-lg border border-white/12 bg-white/[0.04] py-1.5 pl-2.5 pr-8 font-mono text-[11px] text-white placeholder:text-slate-500 focus:border-[#00f0ff] focus:outline-none focus:ring-1 focus:ring-[#00f0ff] disabled:opacity-65"
            />
            {!envKey && (
              <button
                type="button"
                onClick={() => setShowKey((v) => !v)}
                aria-label={showKey ? 'Hide API key' : 'Show API key'}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
              >
                {showKey ? (
                  <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                )}
              </button>
            )}
          </div>
          {!envKey && (
            <button
              type="button"
              onClick={handleSaveKey}
              className="btn-secondary-glass rounded-lg px-2.5 py-1.5 text-[11px] font-medium whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00f0ff]"
            >
              Save
            </button>
          )}
        </div>
      </div>

      {/* Primary Action Button */}
      <button
        type="button"
        onClick={() => void handleClone()}
        disabled={isRunning || !vizFile}
        className="btn-primary-cyan mt-3 flex w-full items-center justify-center gap-2 rounded-xl px-3.5 py-2.5 text-xs font-semibold disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[#070912]"
      >
        {isRunning ? (
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        ) : (
          <Sparkles className="h-4 w-4" aria-hidden="true" />
        )}
        <span>{isRunning ? 'Cloning Template…' : 'Extract & Clone Template with AI'}</span>
      </button>

      {/* Live 5-Step Status Indicators */}
      {(isRunning || step === 'done') && (
        <ol className="mt-3 space-y-1.5 rounded-xl border border-white/10 bg-[#050812]/70 p-2.5 text-[11px]">
          {STEP_LIST.map((item, idx) => {
            const isComplete = step === 'done' || activeStepIdx > idx;
            const isCurrent = step !== 'done' && activeStepIdx === idx;
            return (
              <li
                key={item.id}
                className={`flex items-center gap-2 ${
                  isComplete
                    ? 'text-emerald-300'
                    : isCurrent
                    ? 'text-[#00f0ff] font-medium'
                    : 'text-slate-500'
                }`}
              >
                {isComplete ? (
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                ) : isCurrent ? (
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
                ) : (
                  <span
                    className="h-3.5 w-3.5 shrink-0 rounded-full border border-white/15"
                    aria-hidden="true"
                  />
                )}
                <span>{item.label}</span>
              </li>
            );
          })}
        </ol>
      )}

      {errorMsg && (
        <p className="mt-2.5 rounded-lg border border-[#ff4d00]/35 bg-[#ff4d00]/10 px-2.5 py-2 text-[11px] leading-snug text-orange-200">
          {errorMsg}
        </p>
      )}

      {/* Visual gallery strip of extracted images with manual override dropdowns */}
      {extracted && extracted.images.length > 0 && (
        <div className="mt-3 border-t border-white/10 pt-3">
          <div className="mb-2 flex items-center justify-between text-[11px]">
            <span className="font-medium text-slate-300">
              Extracted Assets ({extracted.images.length})
            </span>
            <span className="text-[10px] text-slate-500">Override roles</span>
          </div>
          <div className="studio-scrollbar flex gap-2 overflow-x-auto pb-1.5">
            {extracted.images.map((img) => {
              const role = roleMap[img.filename] ?? 'none';
              return (
                <div
                  key={img.filename}
                  className={`flex w-[94px] shrink-0 flex-col gap-1.5 rounded-lg border p-1.5 ${
                    role !== 'none'
                      ? 'border-[#00f0ff]/45 bg-[#00f0ff]/[0.06]'
                      : 'border-white/10 bg-white/[0.03]'
                  }`}
                >
                  <div className="relative h-14 w-full overflow-hidden rounded bg-black/50">
                    <img
                      src={img.previewUrl}
                      alt={img.filename}
                      className="h-full w-full object-contain"
                    />
                  </div>
                  <span
                    className="truncate font-mono text-[10px] text-slate-300"
                    title={img.filename}
                  >
                    {img.filename}
                  </span>
                  <select
                    value={role}
                    aria-label={`Assign role for ${img.filename}`}
                    onChange={(e) =>
                      void handleOverrideRole(img, e.target.value as ImageRoleChoice)
                    }
                    className="w-full rounded border border-white/15 bg-[#0b1020] px-1 py-0.5 text-[10px] text-slate-200 focus:border-[#00f0ff] focus:outline-none"
                  >
                    <option value="none">Unused</option>
                    <option value="background">Background</option>
                    <option value="logo">Center Logo</option>
                    <option value="overlay">Overlay</option>
                  </select>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Save Cloned Template Actions */}
      {config.customViz && (
        <div className="mt-3 flex flex-col gap-2">
          <button
            type="button"
            onClick={() => void handleSaveSingleToPool()}
            disabled={isSavingToPool}
            className="btn-secondary-glass flex w-full items-center justify-center gap-2 rounded-xl border-[#00f0ff]/40 px-3 py-2 text-[11px] font-medium text-[#00f0ff] hover:border-[#00f0ff]/75 hover:text-white disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00f0ff]"
          >
            {isSavingToPool ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>{isSavingToPool ? 'Saving to Pool…' : 'Save to Pool'}</span>
          </button>

          <button
            type="button"
            onClick={onSave}
            disabled={isSaving}
            className="btn-secondary-glass flex w-full items-center justify-center gap-2 rounded-xl border-[#a855f7]/35 px-3 py-2 text-[11px] font-medium text-[#d8b4fe] hover:border-[#a855f7]/60 hover:text-white disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00f0ff]"
          >
            {isSaving ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Save className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>Save Cloned Template for 7 PM Auto-Upload</span>
          </button>
        </div>
      )}

      {/* Mega Batch Uploader + Saved Shorts .viz Pool Manager */}
      <VizPoolPanel
        vizPool={config.vizPool}
        vizRotation={config.vizRotation}
        geminiApiKey={(envKey || apiKey).trim()}
        onAddPoolItemAndPersist={onAddPoolItemAndPersist}
        onUpdatePoolAndPersist={onUpdatePoolAndPersist}
        onUpdateRotation={onUpdateRotation}
        onPreviewPoolItem={onPreviewPoolItem}
        onToast={onToast}
      />
    </div>
  );
}
