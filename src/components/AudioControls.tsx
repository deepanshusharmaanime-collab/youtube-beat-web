import { useRef } from 'react';
import {
  Pause,
  Play,
  Radio,
  Upload,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { formatDuration } from '../lib/config';
import type { AudioEngineControls } from '../audio/useAudioEngine';

interface AudioControlsProps {
  audio: AudioEngineControls;
}

export function AudioControls({ audio }: AudioControlsProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const { state } = audio;
  const hasActiveSource = state.mode === 'file' || state.mode === 'demo';
  const progressPct =
    state.duration > 0 ? Math.min(100, (state.currentTime / state.duration) * 100) : 0;
  const effectiveVolume = state.isMuted ? 0 : state.volume;
  const volumePct = Math.round(effectiveVolume * 100);

  return (
    <div className="glass-panel flex flex-col gap-3.5 p-4">
      {/* Top row: Upload + Demo Beat + Active Source Info */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept=".mp3,.wav,audio/*"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) {
                audio.loadFile(file);
              }
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="btn-secondary-glass flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-medium whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00f0ff]"
          >
            <Upload className="h-3.5 w-3.5 text-[#00f0ff]" aria-hidden="true" />
            <span>Upload Audio</span>
          </button>

          <button
            type="button"
            onClick={audio.toggleDemoBeat}
            aria-pressed={state.mode === 'demo' && state.isPlaying}
            className={`flex items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-medium whitespace-nowrap shrink-0 transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00f0ff] ${
              state.mode === 'demo' && state.isPlaying
                ? 'border-[#00f0ff]/60 bg-[#00f0ff]/15 text-[#00f0ff]'
                : 'border-white/12 bg-white/[0.04] text-slate-200 hover:border-white/25 hover:bg-white/[0.08]'
            }`}
          >
            <Radio className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              {state.mode === 'demo' && state.isPlaying
                ? 'Stop Demo Beat'
                : 'Play Demo Beat'}
            </span>
          </button>
        </div>

        {/* Active file / mode summary */}
        <div className="flex min-w-0 items-center gap-2 text-xs text-slate-300">
          {state.mode === 'file' && state.fileName ? (
            <>
              <span className="max-w-[180px] truncate font-medium text-white sm:max-w-[240px]">
                {state.fileName}
              </span>
              <span className="font-mono text-slate-400 tabular-nums">
                {formatDuration(state.duration)}
              </span>
              <button
                type="button"
                onClick={audio.clearFile}
                aria-label="Remove loaded audio file"
                className="rounded-lg p-1 text-slate-400 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00f0ff]"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </>
          ) : state.mode === 'demo' ? (
            <span className="font-mono text-[11px] text-[#00f0ff] tabular-nums">
              Synthesized 128 BPM · {formatDuration(state.duration)} loop
            </span>
          ) : (
            <span className="text-[11px] text-slate-500">No track loaded</span>
          )}
        </div>
      </div>

      {/* Transport row: Play/Pause, Seek bar, Volume */}
      <div className="flex items-center gap-3 sm:gap-4">
        <button
          type="button"
          onClick={audio.togglePlayPause}
          aria-label={state.isPlaying ? 'Pause audio' : 'Play audio'}
          className="btn-primary-cyan flex h-11 w-11 shrink-0 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[#070912]"
        >
          {state.isPlaying ? (
            <Pause className="h-5 w-5 fill-current" aria-hidden="true" />
          ) : (
            <Play className="ml-0.5 h-5 w-5 fill-current" aria-hidden="true" />
          )}
        </button>

        {/* Seek bar */}
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <input
            type="range"
            min={0}
            max={Math.max(state.duration, 1)}
            step={0.1}
            value={hasActiveSource ? Math.min(state.currentTime, Math.max(state.duration, 1)) : 0}
            disabled={!hasActiveSource}
            aria-label="Seek audio position"
            onChange={(e) => audio.seek(Number(e.target.value))}
            className="studio-slider"
            style={{
              background: `linear-gradient(to right, #00f0ff ${progressPct}%, rgba(255,255,255,0.14) ${progressPct}%)`,
            }}
          />
          <div className="flex items-center justify-between font-mono text-[11px] text-slate-400 tabular-nums">
            <span>{formatDuration(hasActiveSource ? state.currentTime : 0)}</span>
            <span>{formatDuration(hasActiveSource ? state.duration : 0)}</span>
          </div>
        </div>

        {/* Volume */}
        <div className="hidden items-center gap-2 sm:flex">
          <button
            type="button"
            onClick={audio.toggleMute}
            aria-label={state.isMuted ? 'Unmute audio' : 'Mute audio'}
            className="rounded-lg p-1.5 text-slate-300 transition-colors hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00f0ff]"
          >
            {state.isMuted || state.volume === 0 ? (
              <VolumeX className="h-4 w-4 text-slate-400" aria-hidden="true" />
            ) : (
              <Volume2 className="h-4 w-4 text-[#00f0ff]" aria-hidden="true" />
            )}
          </button>
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            value={effectiveVolume}
            aria-label="Audio volume"
            onChange={(e) => audio.setVolume(Number(e.target.value))}
            className="studio-slider w-20"
            style={{
              background: `linear-gradient(to right, #00f0ff ${volumePct}%, rgba(255,255,255,0.14) ${volumePct}%)`,
            }}
          />
        </div>
      </div>

      {/* Helper hint when idle */}
      {state.mode === 'idle' && (
        <p className="text-xs text-slate-500">
          Upload an MP3/WAV to test live audio reactivity, or press Play Demo Beat. Idle animation is playing.
        </p>
      )}
    </div>
  );
}
