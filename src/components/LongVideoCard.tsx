import { useState } from 'react';
import { ChevronDown, Film, Image as ImageIcon, Loader2, Search, Sparkles } from 'lucide-react';
import type { FetchedArtworkResult } from '../lib/artworkFetcher';
import type { LongVideoModeConfig } from '../types';

interface LongVideoCardProps {
  settings: LongVideoModeConfig;
  artwork: FetchedArtworkResult | null;
  artworkLoading: boolean;
  artworkError: string | null;
  onUpdate: (patch: Partial<LongVideoModeConfig>) => void;
  onFindArtwork: (query: string) => void;
}

interface SwitchRowProps {
  id: string;
  label: string;
  hint?: string;
  checked: boolean;
  onToggle: () => void;
}

function GlassSwitchRow({ id, label, hint, checked, onToggle }: SwitchRowProps) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="flex flex-col gap-0.5">
        <label htmlFor={id} className="text-xs font-medium text-slate-200">
          {label}
        </label>
        {hint && <p className="text-[11px] leading-snug text-slate-500">{hint}</p>}
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={onToggle}
        className={`relative mt-0.5 inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00f0ff] ${
          checked
            ? 'border-[#00f0ff]/60 bg-[#00f0ff]/30'
            : 'border-white/15 bg-white/10'
        }`}
      >
        <span
          aria-hidden="true"
          className={`pointer-events-none mt-[2px] inline-block h-[18px] w-[18px] transform rounded-full transition-transform duration-150 ${
            checked
              ? 'translate-x-[22px] bg-[#00f0ff] shadow-[0_0_8px_rgba(0,240,255,0.85)]'
              : 'translate-x-[2px] bg-slate-300'
          }`}
        />
      </button>
    </div>
  );
}

export function LongVideoCard({
  settings,
  artwork,
  artworkLoading,
  artworkError,
  onUpdate,
  onFindArtwork,
}: LongVideoCardProps) {
  const [isOpen, setIsOpen] = useState(true);
  const [query, setQuery] = useState('');

  const handleSubmit = () => {
    const trimmed = query.trim();
    if (!trimmed) {
      return;
    }
    onFindArtwork(trimmed);
  };

  return (
    <div className="border-b border-white/10 bg-gradient-to-br from-[#00f0ff]/[0.05] via-transparent to-[#ff4d00]/[0.05]">
      <button
        type="button"
        onClick={() => setIsOpen((v) => !v)}
        aria-expanded={isOpen}
        className="flex w-full items-center justify-between px-4 py-3.5 text-left transition-colors hover:bg-white/[0.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#00f0ff]"
      >
        <span className="flex items-center gap-2">
          <span
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border border-[#00f0ff]/35 bg-[#00f0ff]/15 text-[#00f0ff]"
            aria-hidden="true"
          >
            <Film className="h-3.5 w-3.5" />
          </span>
          <span className="text-xs font-semibold tracking-wider text-white uppercase">
            Long Video Auto-Mode (&gt; 1 Min)
          </span>
        </span>
        <ChevronDown
          className={`h-4 w-4 text-slate-400 transition-transform duration-150 ${
            isOpen ? 'rotate-180' : ''
          }`}
          aria-hidden="true"
        />
      </button>

      {isOpen && (
        <div className="flex flex-col gap-3.5 px-4 pb-4">
          {/* Primary Auto-Switch Toggle */}
          <GlassSwitchRow
            id="long-video-enabled"
            label="Auto-Switch to 16:9 Motion Edit (> 60s)"
            hint="Tracks over 1 minute automatically hide center logo & side waves and render a full-screen beat-synced background edit."
            checked={settings.enabled}
            onToggle={() => onUpdate({ enabled: !settings.enabled })}
          />

          {/* Auto-Fetch Artwork Toggle */}
          <GlassSwitchRow
            id="long-video-autofetch"
            label="Auto-Fetch Song Artwork by Track Name"
            checked={settings.autoFetchArtwork}
            onToggle={() => onUpdate({ autoFetchArtwork: !settings.autoFetchArtwork })}
          />

          {/* Quick Preview Tester */}
          <div className="flex flex-col gap-2 rounded-xl border border-white/10 bg-[#050812]/65 p-3">
            <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-300">
              <Search className="h-3 w-3 text-[#00f0ff]" aria-hidden="true" />
              <span>Quick Preview Tester</span>
            </div>
            <div className="flex flex-col gap-2">
              <input
                type="text"
                value={query}
                placeholder="Enter Phonk / Song Name to test artwork..."
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleSubmit();
                  }
                }}
                className="w-full rounded-lg border border-white/12 bg-white/[0.04] px-2.5 py-2 text-xs text-white placeholder:text-slate-500 focus:border-[#00f0ff] focus:outline-none focus:ring-1 focus:ring-[#00f0ff]"
              />
              <button
                type="button"
                onClick={handleSubmit}
                disabled={artworkLoading || !query.trim()}
                className="btn-primary-cyan flex w-full items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[#070912]"
              >
                {artworkLoading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>{artworkLoading ? 'Finding / Generating…' : 'Find / Generate Art'}</span>
              </button>
            </div>

            {artworkError && (
              <p className="rounded-lg border border-[#ff4d00]/35 bg-[#ff4d00]/10 px-2.5 py-1.5 text-[11px] leading-snug text-orange-200">
                {artworkError}
              </p>
            )}

            {artwork && (
              <div className="flex items-center gap-2.5 rounded-lg border border-white/12 bg-white/[0.03] p-2">
                <img
                  src={artwork.url}
                  alt={artwork.title ? `${artwork.title} artwork` : artwork.query}
                  className="h-12 w-20 shrink-0 rounded-md border border-white/10 object-cover"
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[11px] font-medium text-white">
                    {artwork.title ?? artwork.query}
                  </p>
                  <p className="truncate text-[10px] text-slate-400">
                    {artwork.source === 'itunes'
                      ? `iTunes HD${artwork.artist ? ` · ${artwork.artist}` : ''}`
                      : 'Pollinations AI · 16:9 Art'}
                  </p>
                </div>
                <ImageIcon className="h-3.5 w-3.5 shrink-0 text-[#00f0ff]" aria-hidden="true" />
              </div>
            )}
          </div>

          {/* Fine-tuning Sliders */}
          <div className="flex flex-col gap-3 rounded-xl border border-white/10 bg-white/[0.025] p-3">
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="long-zoom-slider" className="font-medium text-slate-300">
                  Zoom Punch Intensity
                </label>
                <span className="font-mono text-[#00f0ff] tabular-nums">
                  {settings.zoomIntensity}
                </span>
              </div>
              <input
                id="long-zoom-slider"
                type="range"
                min={0}
                max={100}
                step={1}
                value={settings.zoomIntensity}
                aria-label="Zoom punch intensity"
                onChange={(e) => onUpdate({ zoomIntensity: Number(e.target.value) })}
                className="studio-slider"
                style={{
                  background: `linear-gradient(to right, #00f0ff ${settings.zoomIntensity}%, rgba(255,255,255,0.14) ${settings.zoomIntensity}%)`,
                }}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="long-shake-slider" className="font-medium text-slate-300">
                  Camera Move &amp; Shake
                </label>
                <span className="font-mono text-[#00f0ff] tabular-nums">
                  {settings.shakeIntensity}
                </span>
              </div>
              <input
                id="long-shake-slider"
                type="range"
                min={0}
                max={100}
                step={1}
                value={settings.shakeIntensity}
                aria-label="Camera move and shake intensity"
                onChange={(e) => onUpdate({ shakeIntensity: Number(e.target.value) })}
                className="studio-slider"
                style={{
                  background: `linear-gradient(to right, #00f0ff ${settings.shakeIntensity}%, rgba(255,255,255,0.14) ${settings.shakeIntensity}%)`,
                }}
              />
            </div>

            <GlassSwitchRow
              id="long-beat-flash"
              label="Beat-Drop Flash & Zoom Echo"
              checked={settings.beatFlash}
              onToggle={() => onUpdate({ beatFlash: !settings.beatFlash })}
            />

            <GlassSwitchRow
              id="long-hue-shift"
              label="Color Hue-Shift on Drops"
              checked={settings.hueShiftDrops}
              onToggle={() => onUpdate({ hueShiftDrops: !settings.hueShiftDrops })}
            />
          </div>
        </div>
      )}
    </div>
  );
}
