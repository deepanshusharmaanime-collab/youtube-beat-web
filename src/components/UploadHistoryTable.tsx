import { AlertCircle, ExternalLink, Inbox, RefreshCw } from 'lucide-react';
import { formatIstTimestamp } from '../lib/config';
import { isSupabaseConnected } from '../lib/supabase';
import { TEMPLATES } from '../visualizer/templates';
import type { TemplateId, UploadLog } from '../types';

interface UploadHistoryTableProps {
  logs: UploadLog[];
  isLoading: boolean;
  error: string | null;
  onRefresh: () => void;
}

function getStatusBadge(rawStatus: string | null): {
  label: string;
  className: string;
} {
  const status = (rawStatus ?? 'queued').toLowerCase();
  switch (status) {
    case 'success':
      return {
        label: 'Success',
        className: 'bg-emerald-500/15 text-emerald-300 border border-emerald-400/30',
      };
    case 'processing':
      return {
        label: 'Processing',
        className: 'bg-amber-500/15 text-amber-300 border border-amber-400/30',
      };
    case 'failed':
      return {
        label: 'Failed',
        className: 'bg-[#ff4d00]/15 text-orange-300 border border-[#ff4d00]/35',
      };
    default:
      return {
        label: 'Queued',
        className: 'bg-slate-500/15 text-slate-300 border border-white/15',
      };
  }
}

function formatTemplateName(templateId: string | null): string {
  if (!templateId) {
    return '—';
  }
  const match = TEMPLATES[templateId as TemplateId];
  return match ? match.name : templateId;
}

export function UploadHistoryTable({
  logs,
  isLoading,
  error,
  onRefresh,
}: UploadHistoryTableProps) {
  return (
    <div className="glass-panel overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between gap-3 border-b border-white/10 px-5 py-4">
        <div>
          <h2 className="text-sm font-semibold text-white">Upload History</h2>
          <p className="mt-0.5 text-xs text-slate-400">
            Latest 50 automated renders ordered newest first (IST)
          </p>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          disabled={!isSupabaseConnected || isLoading}
          aria-label="Refresh upload history"
          className="btn-secondary-glass flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium disabled:opacity-45 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00f0ff]"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${isLoading ? 'animate-spin text-[#00f0ff]' : ''}`}
            aria-hidden="true"
          />
          <span>Refresh</span>
        </button>
      </div>

      {/* Local Preview Mode empty state */}
      {!isSupabaseConnected ? (
        <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-white/10 bg-white/[0.04] text-slate-400">
            <Inbox className="h-6 w-6" aria-hidden="true" />
          </div>
          <h3 className="mt-4 text-base font-semibold text-white">
            No upload logs yet
          </h3>
          <p className="mt-2 max-w-md text-sm leading-relaxed text-slate-400">
            Logs will appear here once Supabase &amp; GitHub Actions are connected.
            Add <span className="font-mono text-xs text-slate-200">VITE_SUPABASE_URL</span> and{' '}
            <span className="font-mono text-xs text-slate-200">VITE_SUPABASE_ANON_KEY</span> to
            your environment variables to enable this.
          </p>
        </div>
      ) : error ? (
        /* Error state with retry */
        <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-[#ff4d00]/30 bg-[#ff4d00]/10 text-[#ff4d00]">
            <AlertCircle className="h-6 w-6" aria-hidden="true" />
          </div>
          <h3 className="mt-4 text-base font-semibold text-white">
            Failed to load upload logs
          </h3>
          <p className="mt-1.5 max-w-md text-xs text-slate-400">{error}</p>
          <button
            type="button"
            onClick={onRefresh}
            className="btn-secondary-glass mt-4 rounded-xl px-4 py-2 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00f0ff]"
          >
            Retry
          </button>
        </div>
      ) : isLoading ? (
        /* Loading skeleton rows */
        <div className="divide-y divide-white/10">
          {[0, 1, 2, 3, 4].map((idx) => (
            <div
              key={idx}
              className="grid grid-cols-1 gap-3 px-5 py-4 md:grid-cols-5 md:items-center"
            >
              <div className="h-4 w-3/4 animate-pulse rounded bg-white/10" />
              <div className="h-4 w-24 animate-pulse rounded bg-white/10" />
              <div className="h-5 w-20 animate-pulse rounded-full bg-white/10" />
              <div className="h-4 w-16 animate-pulse rounded bg-white/10" />
              <div className="h-4 w-32 animate-pulse rounded bg-white/10 md:ml-auto" />
            </div>
          ))}
        </div>
      ) : logs.length === 0 ? (
        /* Connected but no rows yet */
        <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-white/10 bg-white/[0.04] text-slate-400">
            <Inbox className="h-6 w-6" aria-hidden="true" />
          </div>
          <h3 className="mt-4 text-base font-semibold text-white">
            No upload logs yet
          </h3>
          <p className="mt-1.5 max-w-md text-sm text-slate-400">
            Supabase is connected. Once your daily GitHub Actions workflow runs,
            each rendered track will be recorded here automatically.
          </p>
        </div>
      ) : (
        <>
          {/* Desktop Table */}
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-white/10 bg-white/[0.02] text-xs font-medium text-slate-400">
                <tr>
                  <th className="px-5 py-3">Track Name</th>
                  <th className="px-5 py-3">Template</th>
                  <th className="px-5 py-3">Status</th>
                  <th className="px-5 py-3">YouTube Link</th>
                  <th className="px-5 py-3 text-right">Created At</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.07]">
                {logs.map((row) => {
                  const badge = getStatusBadge(row.status);
                  return (
                    <tr
                      key={row.id}
                      className="transition-colors hover:bg-white/[0.03]"
                    >
                      <td className="max-w-[260px] truncate px-5 py-3.5 font-medium text-white">
                        {row.track_name || 'Untitled track'}
                      </td>
                      <td className="px-5 py-3.5 text-slate-300">
                        {formatTemplateName(row.template_id)}
                      </td>
                      <td className="px-5 py-3.5">
                        <span
                          className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${badge.className}`}
                        >
                          {badge.label}
                        </span>
                      </td>
                      <td className="px-5 py-3.5">
                        {row.youtube_url ? (
                          <a
                            href={row.youtube_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-xs font-medium text-[#00f0ff] transition-colors hover:text-cyan-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00f0ff] rounded"
                          >
                            <span>Watch</span>
                            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                          </a>
                        ) : (
                          <span className="text-slate-500">—</span>
                        )}
                      </td>
                      <td className="px-5 py-3.5 text-right font-mono text-xs text-slate-400 tabular-nums whitespace-nowrap">
                        {formatIstTimestamp(row.created_at)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Mobile Stacked Cards */}
          <div className="divide-y divide-white/10 md:hidden">
            {logs.map((row) => {
              const badge = getStatusBadge(row.status);
              return (
                <div key={row.id} className="flex flex-col gap-2.5 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <span className="min-w-0 flex-1 font-medium text-white break-words">
                      {row.track_name || 'Untitled track'}
                    </span>
                    <span
                      className={`inline-flex shrink-0 items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${badge.className}`}
                    >
                      {badge.label}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
                    <span>{formatTemplateName(row.template_id)}</span>
                    <span className="font-mono tabular-nums">
                      {formatIstTimestamp(row.created_at)}
                    </span>
                  </div>
                  {row.youtube_url ? (
                    <a
                      href={row.youtube_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex w-fit items-center gap-1 text-xs font-medium text-[#00f0ff] hover:text-cyan-200"
                    >
                      <span>Open on YouTube</span>
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    </a>
                  ) : (
                    <span className="text-xs text-slate-500">YouTube link: —</span>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
