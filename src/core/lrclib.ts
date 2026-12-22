export interface LrcLibResult {
  syncedLyrics: string | null;
  plainLyrics: string | null;
  trackName?: string;
  artistName?: string;
  duration?: number;
}

interface LrcLibCandidate {
  trackName?: string;
  artistName?: string;
  albumName?: string;
  duration?: number;
  syncedLyrics?: string | null;
  plainLyrics?: string | null;
}

const API_BASE = 'https://lrclib.net/api';
const TIMEOUT_MS = 12_000;

function cleanQueryPart(text: string): string {
  return text
    .replace(/\([^)]*(official|video|audio|lyric|remaster|live|hd|hq|feat\.?|ft\.?)[^)]*\)/gi, '')
    .replace(/\[[^\]]*(official|video|audio|lyric|remaster|live|hd|hq)[^\]]*\]/gi, '')
    .replace(/\b(feat\.?|ft\.?)\s+.+$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function norm(str: string | undefined): string {
  return (str ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function fetchJson<T>(url: string): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`LRCLIB HTTP ${res.status}`);
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

function scoreCandidate(
  cand: LrcLibCandidate,
  title: string,
  artist: string,
  duration: number,
): number {
  if (!cand.syncedLyrics && !cand.plainLyrics) return -1;
  let score = cand.syncedLyrics ? 40 : 15;
  const nt = norm(title);
  const na = norm(artist);
  const ct = norm(cand.trackName);
  const ca = norm(cand.artistName);

  if (nt && ct === nt) score += 35;
  else if (nt && (ct.includes(nt) || nt.includes(ct))) score += 18;

  if (na && na !== 'onbekende artiest') {
    if (ca === na) score += 30;
    else if (ca.includes(na) || na.includes(ca)) score += 15;
  }

  if (duration > 0 && typeof cand.duration === 'number') {
    const diff = Math.abs(cand.duration - duration);
    if (diff <= 2) score += 20;
    else if (diff <= 5) score += 10;
    else if (diff > 20) score -= 25;
  }
  return score;
}

function pickBest(
  candidates: LrcLibCandidate[],
  title: string,
  artist: string,
  duration: number,
): LrcLibResult | null {
  let best: LrcLibCandidate | null = null;
  let bestScore = 25;
  for (const cand of candidates) {
    const sc = scoreCandidate(cand, title, artist, duration);
    if (sc > bestScore) {
      bestScore = sc;
      best = cand;
    }
  }
  if (!best) return null;
  return {
    syncedLyrics: best.syncedLyrics ?? null,
    plainLyrics: best.plainLyrics ?? null,
    trackName: best.trackName,
    artistName: best.artistName,
    duration: best.duration,
  };
}

export async function fetchLyricsFromLrcLib(params: {
  title: string;
  artist: string;
  album?: string;
  duration?: number;
}): Promise<LrcLibResult | null> {
  const rawTitle = params.title.trim();
  const rawArtist = params.artist.trim();
  const hasRealArtist = Boolean(rawArtist && rawArtist.toLowerCase() !== 'onbekende artiest');
  const duration = Math.round(params.duration ?? 0);

  if (!rawTitle) return null;

  const attempts: Array<{ title: string; artist: string }> = [
    { title: rawTitle, artist: hasRealArtist ? rawArtist : '' },
  ];
  const cleanedTitle = cleanQueryPart(rawTitle);
  const cleanedArtist = hasRealArtist ? cleanQueryPart(rawArtist) : '';
  if (cleanedTitle !== rawTitle || cleanedArtist !== (hasRealArtist ? rawArtist : '')) {
    attempts.push({ title: cleanedTitle || rawTitle, artist: cleanedArtist });
  }

  for (const att of attempts) {
    // 1. Exact /api/get when artist + duration are known
    if (att.artist && duration > 0) {
      const qs = new URLSearchParams({
        track_name: att.title,
        artist_name: att.artist,
        duration: String(duration),
      });
      if (params.album) qs.set('album_name', params.album);
      const exact = await fetchJson<LrcLibCandidate>(`${API_BASE}/get?${qs.toString()}`);
      if (exact && (exact.syncedLyrics || exact.plainLyrics)) {
        return {
          syncedLyrics: exact.syncedLyrics ?? null,
          plainLyrics: exact.plainLyrics ?? null,
          trackName: exact.trackName,
          artistName: exact.artistName,
          duration: exact.duration,
        };
      }
    }

    // 2. Structured search
    const searchQs = new URLSearchParams({ track_name: att.title });
    if (att.artist) searchQs.set('artist_name', att.artist);
    const structured = await fetchJson<LrcLibCandidate[]>(`${API_BASE}/search?${searchQs.toString()}`);
    if (Array.isArray(structured) && structured.length > 0) {
      const hit = pickBest(structured, att.title, att.artist, duration);
      if (hit) return hit;
    }

    // 3. Free-text query fallback
    const q = att.artist ? `${att.artist} ${att.title}` : att.title;
    const free = await fetchJson<LrcLibCandidate[]>(`${API_BASE}/search?${new URLSearchParams({ q }).toString()}`);
    if (Array.isArray(free) && free.length > 0) {
      const hit = pickBest(free, att.title, att.artist, duration);
      if (hit) return hit;
    }
  }

  return null;
}
