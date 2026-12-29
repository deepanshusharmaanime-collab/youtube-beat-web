# AutoBeat Studio

A responsive, OLED dark-mode control room to design, preview, and configure an automated Avee-Player-style music visualizer rendered daily by a headless Puppeteer + FFmpeg GitHub Actions pipeline and uploaded to YouTube.

## Features

- **Visualizer Studio**: Real-time Canvas 2D preview with 9:16 Shorts (`1080×1920` output) and 16:9 Landscape (`1920×1080` output) aspect ratios.
- **4 Pure Deterministic Templates**: *Phonk Bass Shake*, *Cyber Neon Ring*, *Inferno Ring*, and *Glitch Pulse* — zero React, zero DOM reads, zero `Math.random()` / `Date.now()`.
- **Live Audio Reactivity**: Test with MP3/WAV file upload, the built-in synthesized 128 BPM demo beat (Web Audio API), or the calm ~110 BPM idle simulator.
- **Optional Supabase Sync**: Runs cleanly with zero environment variables in **Local Preview Mode** (`localStorage`), or connects directly to Supabase for cloud config persistence, asset uploads, and upload logs.
- **Automation & Logs**: Pipeline summary cards, Supabase `uploads_log` history table (with IST timestamps, skeletons, error/retry, and mobile cards), and a 3-step workflow overview.

## Local Setup

```bash
npm install
npm run dev
```

Build for production (static Vite output in `dist/`):

```bash
npm run build
npm run preview
```

## Environment Variables

Copy `.env.example` to `.env` if you want to connect Supabase:

| Variable | Required | Description |
| --- | --- | --- |
| `VITE_SUPABASE_URL` | Optional | Your Supabase project URL (`https://<project>.supabase.co`). |
| `VITE_SUPABASE_ANON_KEY` | Optional | Your Supabase anon/public key. |

If either variable is omitted, AutoBeat Studio safely starts in **Local Preview Mode** and saves configuration to `localStorage` under `autobeat:config`.

## Supabase SQL Setup

Run the following SQL in the Supabase SQL Editor:

```sql
create table if not exists settings (
  id int primary key,
  config jsonb not null,
  updated_at timestamptz default now()
);

create table if not exists uploads_log (
  id bigint generated always as identity primary key,
  track_name text,
  template_id text,
  status text,           -- queued | processing | success | failed
  youtube_url text,
  created_at timestamptz default now()
);

-- Enable Row Level Security
alter table settings enable row level security;
alter table uploads_log enable row level security;

-- Allow anon read/upsert on settings row id=1
create policy "Allow anon read settings"
  on settings for select
  to anon
  using (true);

create policy "Allow anon insert settings id 1"
  on settings for insert
  to anon
  with check (id = 1);

create policy "Allow anon update settings id 1"
  on settings for update
  to anon
  using (id = 1)
  with check (id = 1);

-- Allow anon read on uploads_log (write from GitHub Actions using service role key)
create policy "Allow anon read uploads_log"
  on uploads_log for select
  to anon
  using (true);
```

### Storage Bucket

1. In Supabase Storage, create a **public** bucket named `visualizer-assets`.
2. Add a storage policy allowing `anon` `INSERT` and `SELECT` on objects inside `visualizer-assets` (folders: `backgrounds/` and `logos/`).
3. Use your `SUPABASE_SERVICE_ROLE_KEY` exclusively inside GitHub Actions secrets when inserting/updating `uploads_log`.

## Deploying to Vercel

1. Push this repository to GitHub and import it into Vercel.
2. Framework preset: **Vite** (`npm run build`, output directory `dist`).
3. Optionally add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` in Vercel Project Settings → Environment Variables.
4. Deploy. No backend server is required.

## Reusing `templates.ts` in the Headless Renderer

`src/visualizer/templates.ts` and `src/visualizer/particles.ts` are strictly framework-agnostic and DOM-free. All drawing coordinates, bar widths, radii, and font sizes scale proportionally to `(width, height)`, so the exact same renderer produces crisp `1080×1920` (or `1920×1080`) video frames inside Puppeteer or Node canvas.

```ts
import { TEMPLATES } from './src/visualizer/templates';
import { mulberry32 } from './src/visualizer/particles';

const width = config.aspectRatio === '9:16' ? 1080 : 1920;
const height = config.aspectRatio === '9:16' ? 1920 : 1080;
const fps = 30;
const dt = 1 / fps;
const rng = mulberry32(0xa07b3a7);
const scratch: Record<string, unknown> = {};

// Precompute audio frames offline (FFT + bass/mid/treble + beat flags per frame)
for (let frameIndex = 0; frameIndex < frames.length; frameIndex += 1) {
  const f = frames[frameIndex];
  TEMPLATES[config.templateId].render(ctx, {
    width,
    height,
    time: frameIndex * dt,
    dt,
    bass: f.bass,
    mid: f.mid,
    treble: f.treble,
    energy: f.energy,
    beat: f.beat,
    beatStrength: f.beatStrength,
    spectrum: f.spectrum,
    config,
    assets: { background: preBlurredBg, logo: circularLogo },
    rng,
    scratch,
  });
  // Pipe canvas frame (raw RGBA / PNG) into FFmpeg stdin
}
```
