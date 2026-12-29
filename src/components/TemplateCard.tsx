import { useEffect, useRef } from 'react';
import { Check } from 'lucide-react';
import { DEFAULT_CONFIG } from '../lib/config';
import { createIdleSimulatorState, generateIdleFrame } from '../visualizer/idleSimulator';
import { mulberry32 } from '../visualizer/particles';
import type { TemplateDefinition } from '../types';

interface TemplateCardProps {
  template: TemplateDefinition;
  selected: boolean;
  glowColor: string;
  onSelect: () => void;
}

export function TemplateCard({
  template,
  selected,
  glowColor,
  onSelect,
}: TemplateCardProps) {
  const thumbRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = thumbRef.current;
    if (!canvas) {
      return;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return;
    }

    const w = canvas.width;
    const h = canvas.height;
    const idleState = createIdleSimulatorState();
    const rng = mulberry32(0x1337beef);
    const scratch: Record<string, unknown> = {};

    // Advance a few deterministic frames so particles & bars populate naturally
    let lastFrame = generateIdleFrame(0, idleState);
    for (let step = 0; step < 26; step += 1) {
      const t = step * 0.08 + 0.4;
      lastFrame = generateIdleFrame(t, idleState);
      template.render(ctx, {
        width: w,
        height: h,
        time: t,
        dt: 0.05,
        bass: step === 25 ? 0.72 : lastFrame.bass,
        mid: lastFrame.mid,
        treble: lastFrame.treble,
        energy: lastFrame.energy,
        beat: step === 25 && (template.id === 'inferno' || template.id === 'glitch'),
        beatStrength: 0.82,
        spectrum: lastFrame.spectrum,
        config: {
          ...DEFAULT_CONFIG,
          templateId: template.id,
          glowColor,
          shakeIntensity: 25,
          particleDensity: 75,
          watermark: '',
        },
        assets: {},
        rng,
        scratch,
      });
    }
  }, [template, glowColor]);

  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      className={`group relative flex flex-col overflow-hidden rounded-xl border text-left transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00f0ff] ${
        selected
          ? 'border-[#00f0ff]/80 bg-white/[0.08]'
          : 'border-white/10 bg-white/[0.03] hover:border-white/25 hover:bg-white/[0.06]'
      }`}
      style={
        selected
          ? {
              boxShadow: `0 0 22px -6px ${glowColor}88, inset 0 0 0 1px ${glowColor}44`,
            }
          : undefined
      }
    >
      <div className="relative aspect-[16/10] w-full overflow-hidden bg-[#05070e]">
        <canvas
          ref={thumbRef}
          width={220}
          height={138}
          className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.04]"
          aria-hidden="true"
        />
        {selected && (
          <span
            className="absolute right-2 top-2 flex h-5 w-5 items-center justify-center rounded-full bg-[#00f0ff] text-[#050a12] shadow-[0_0_12px_rgba(0,240,255,0.85)]"
            aria-hidden="true"
          >
            <Check className="h-3 w-3 stroke-[3]" />
          </span>
        )}
      </div>

      <div className="flex flex-col gap-0.5 p-2.5">
        <div className="flex items-center gap-1.5">
          <span
            className="h-1.5 w-1.5 shrink-0 rounded-full"
            style={{ backgroundColor: template.accentHex }}
            aria-hidden="true"
          />
          <span className="truncate text-xs font-semibold text-white">
            {template.name}
          </span>
        </div>
        <span className="line-clamp-2 text-[11px] leading-snug text-slate-400">
          {template.description}
        </span>
      </div>
    </button>
  );
}
