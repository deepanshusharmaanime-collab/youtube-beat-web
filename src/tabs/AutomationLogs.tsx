import { useCallback, useEffect, useState } from 'react';
import {
  Clock,
  Cpu,
  Database,
  Film,
  Layers,
  Monitor,
  Sliders,
  Smartphone,
  UploadCloud,
} from 'lucide-react';
import { SummaryCard } from '../components/SummaryCard';
import { UploadHistoryTable } from '../components/UploadHistoryTable';
import { fetchUploadLogs } from '../lib/config';
import { isSupabaseConnected } from '../lib/supabase';
import { TEMPLATES } from '../visualizer/templates';
import type { UploadLog, VisualizerConfig } from '../types';

interface AutomationLogsProps {
  config: VisualizerConfig;
  active: boolean;
}

const PIPELINE_STEPS = [
  {
    step: '1',
    title: 'Save config here',
    description:
      'Design your look in Visualizer Studio and click Save Active Config to store the exact JSON payload.',
    icon: Sliders,
  },
  {
    step: '2',
    title: 'GitHub Actions runs daily at 7:00 PM IST',
    description:
      'A scheduled workflow reads your saved configuration and picks the next queued audio track automatically.',
    icon: Clock,
  },
  {
    step: '3',
    title: 'Render & upload to YouTube',
    description:
      'Headless Puppeteer + FFmpeg renders the pure template frame-by-frame and uploads the video with your privacy setting.',
    icon: UploadCloud,
  },
] as const;

export function AutomationLogs({ config, active }: AutomationLogsProps) {
  const [logs, setLogs] = useState<UploadLog[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadLogs = useCallback(async () => {
    if (!isSupabaseConnected) {
      setLogs([]);
      setError(null);
      return;
    }
    setIsLoading(true);
    setError(null);
    const result = await fetchUploadLogs(50);
    setLogs(result.logs);
    setError(result.error);
    setIsLoading(false);
  }, []);

  useEffect(() => {
    if (active && isSupabaseConnected) {
      void loadLogs();
    }
  }, [active, loadLogs]);

  const activeTemplate = TEMPLATES[config.templateId];
  const activeTemplateLabel =
    config.templateId === 'custom-viz' && config.customViz
      ? config.customViz.templateName
      : activeTemplate.name;

  return (
    <div className="flex flex-col gap-6">
      {/* Top 4 Summary Cards */}
      <section aria-label="Pipeline summary" className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <SummaryCard
          label="Active Template"
          value={activeTemplateLabel}
          hint={`Glow ${config.glowColor.toUpperCase()}`}
          dotColor={config.templateId === 'custom-viz' ? config.glowColor : activeTemplate.accentHex}
          icon={Layers}
        />
        <SummaryCard
          label="Scheduled Time"
          value={config.scheduleLabel}
          hint="Daily via GitHub Actions"
          icon={Clock}
        />
        <SummaryCard
          label="Aspect Ratio"
          value={config.aspectRatio === '9:16' ? '9:16 Shorts' : '16:9 Video'}
          hint={config.aspectRatio === '9:16' ? '1080×1920 vertical' : '1920×1080 widescreen'}
          icon={config.aspectRatio === '9:16' ? Smartphone : Monitor}
        />
        <SummaryCard
          label="Connection Status"
          value={isSupabaseConnected ? 'Supabase Connected' : 'Local Preview Mode'}
          hint={isSupabaseConnected ? 'Cloud sync & logs enabled' : 'Browser storage fallback'}
          dotColor={isSupabaseConnected ? '#34d399' : '#fbbf24'}
          icon={Database}
        />
      </section>

      {/* Upload History Table */}
      <UploadHistoryTable
        logs={logs}
        isLoading={isLoading}
        error={error}
        onRefresh={() => void loadLogs()}
      />

      {/* How automation works — 3-step explainer */}
      <section aria-label="How automation works" className="glass-panel p-5 sm:p-6">
        <div className="mb-4 flex items-center gap-2">
          <Cpu className="h-4 w-4 text-[#00f0ff]" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-white">How automation works</h2>
        </div>

        <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
          {PIPELINE_STEPS.map((item) => {
            const Icon = item.icon;
            return (
              <div key={item.step} className="flex flex-col gap-2">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[#00f0ff]/30 bg-[#00f0ff]/10 font-mono text-xs font-semibold text-[#00f0ff]">
                    {item.step}
                  </span>
                  <Icon className="h-4 w-4 text-slate-400" aria-hidden="true" />
                  <h3 className="text-sm font-medium text-white">{item.title}</h3>
                </div>
                <p className="text-xs leading-relaxed text-slate-400 pl-9">
                  {item.description}
                </p>
              </div>
            );
          })}
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-white/10 pt-4 text-xs text-slate-400">
          <Film className="h-4 w-4 text-[#8b5cf6]" aria-hidden="true" />
          <span>
            Privacy default: <strong className="text-slate-200 capitalize">{config.privacy}</strong>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            Auto AI Title/Tags:{' '}
            <strong className="text-slate-200">
              {config.autoMetadata ? 'Enabled' : 'Disabled'}
            </strong>
          </span>
        </div>
      </section>
    </div>
  );
}
