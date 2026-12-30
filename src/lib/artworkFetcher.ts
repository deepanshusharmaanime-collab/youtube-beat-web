export interface FetchedArtworkResult {
  url: string;
  source: 'itunes' | 'pollinations';
  query: string;
  title?: string;
  artist?: string;
}

interface ItunesSearchItem {
  trackName?: string;
  artistName?: string;
  artworkUrl100?: string;
  artworkUrl60?: string;
}

interface ItunesSearchResponse {
  resultCount?: number;
  results?: ItunesSearchItem[];
}

/**
 * Strip file extensions, upload tags, and noise so local MP3/WAV filenames
 * yield clean song search queries for iTunes artwork lookup or AI generation.
 */
export function cleanTrackNameFromFilename(fileName: string): string {
  const withoutExt = fileName.replace(/\.(mp3|wav|ogg|m4a|flac|aac|webm)$/i, '');
  const normalized = withoutExt
    .replace(/[_]+/g, ' ')
    .replace(/^\s*\d{1,3}\s*[-.)]\s*/, '')
    .replace(
      /\(([^)]*(official|audio|video|music|lyrics?|visualizer|slowed|reverb|bass\s*boosted|ncs|copyright|hd|4k|hq|edit|remix|prod\.|feat\.|ft\.|tiktok|phonk\s*edit|mp3|320\s*kbps)[^)]*)\)/gi,
      ' '
    )
    .replace(
      /\[([^\]]*(official|audio|video|music|lyrics?|visualizer|slowed|reverb|bass\s*boosted|ncs|copyright|hd|4k|hq|edit|remix|prod\.|feat\.|ft\.|tiktok|mp3|320\s*kbps)[^\]]*)\]/gi,
      ' '
    )
    .replace(/\b(320\s*kbps|128\s*kbps|hq|hd|4k|official\s+audio|official\s+video)\b/gi, ' ')
    .replace(/\s+-\s+/g, ' - ')
    .replace(/\s{2,}/g, ' ')
    .trim();

  return normalized || withoutExt.trim() || 'Dark Phonk Night Drive';
}

function upgradeItunesArtworkUrl(rawUrl: string): string {
  return rawUrl.replace(/\d+x\d+bb/i, '1200x1200bb');
}

function probeImageLoads(url: string, timeoutMs = 20000): Promise<boolean> {
  return new Promise((resolve) => {
    const img = new Image();
    let settled = false;
    const done = (ok: boolean) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      img.onload = null;
      img.onerror = null;
      resolve(ok);
    };

    const timer = window.setTimeout(() => done(false), timeoutMs);
    img.onload = () => done(true);
    img.onerror = () => done(false);
    img.src = url;
  });
}

/**
 * Look up official HD song artwork via iTunes Search API (upgraded to 1200x1200bb).
 * If no match is found or the lookup fails, fall back to a dark anime/phonk 16:9
 * artwork generated via Pollinations AI.
 */
export async function fetchSongArtwork(rawQuery: string): Promise<FetchedArtworkResult> {
  const query = rawQuery.trim();
  if (!query) {
    throw new Error('Enter a song or Phonk track name first.');
  }

  // 1. Primary lookup: iTunes Search API
  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 7000);
    const url = `https://itunes.apple.com/search?term=${encodeURIComponent(
      query
    )}&media=music&entity=song&limit=3`;
    const res = await fetch(url, { signal: controller.signal });
    window.clearTimeout(timer);

    if (res.ok) {
      const data = (await res.json()) as ItunesSearchResponse;
      const candidate = data.results?.find(
        (item) => typeof item.artworkUrl100 === 'string' || typeof item.artworkUrl60 === 'string'
      );
      const rawArt = candidate?.artworkUrl100 ?? candidate?.artworkUrl60;
      if (rawArt) {
        const hdUrl = upgradeItunesArtworkUrl(rawArt);
        const loadsOk = await probeImageLoads(hdUrl, 8000);
        if (loadsOk) {
          return {
            url: hdUrl,
            source: 'itunes',
            query,
            title: candidate?.trackName,
            artist: candidate?.artistName,
          };
        }
      }
    }
  } catch {
    // Gracefully fall through to Pollinations AI fallback
  }

  // 2. Fallback: Dark anime/phonk 16:9 artwork via Pollinations AI
  const prompt = `dark cinematic anime phonk aesthetic wallpaper inspired by ${query}, neon atmospheric night lighting, dramatic contrast, moody shadows, ultra detailed widescreen 16:9 scene, no text, no watermark`;
  const pollinationsUrl = `https://image.pollinations.ai/prompt/${encodeURIComponent(
    prompt
  )}?width=1280&height=720&nologo=true`;

  const ok = await probeImageLoads(pollinationsUrl, 22000);
  if (!ok) {
    throw new Error(
      'Could not fetch artwork from iTunes or Pollinations AI. Check your internet connection and try again.'
    );
  }

  return {
    url: pollinationsUrl,
    source: 'pollinations',
    query,
  };
}
