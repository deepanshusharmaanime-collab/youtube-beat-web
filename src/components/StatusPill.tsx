import { useState } from 'react';
import { isSupabaseConnected } from '../lib/supabase';

export function StatusPill() {
  const [open, setOpen] = useState(false);

  const label = isSupabaseConnected ? 'Supabase Connected' : 'Local Preview Mode';
  const tooltip = isSupabaseConnected
    ? 'Configs save to Supabase settings (id=1), assets upload to Storage, and upload logs sync live.'
    : 'Running without Supabase credentials. Configs save in your browser localStorage. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to connect.';

  return (
    <div
      className="relative"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        aria-label={`Connection status: ${label}. ${tooltip}`}
        className="flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-white/20 hover:bg-white/[0.07] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#00f0ff] whitespace-nowrap shrink-0"
      >
        <span
          className={`h-2 w-2 rounded-full ${
            isSupabaseConnected
              ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.85)]'
              : 'bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.8)]'
          }`}
          aria-hidden="true"
        />
        <span>{label}</span>
      </button>

      {open && (
        <div
          role="tooltip"
          className="absolute right-0 top-full z-50 mt-2 w-72 rounded-xl border border-white/15 bg-[#0c1020]/95 p-3 text-xs leading-relaxed text-slate-300 shadow-2xl backdrop-blur-xl"
        >
          <p className="font-semibold text-white">{label}</p>
          <p className="mt-1 text-slate-400">{tooltip}</p>
        </div>
      )}
    </div>
  );
}
