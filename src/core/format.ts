export const AUDIO_EXTENSIONS = new Set([
  'mp3',
  'wav',
  'flac',
  'm4a',
  'ogg',
  'oga',
  'opus',
  'aac',
  'webm',
  'mp4',
]);

export const VIDEO_EXTENSIONS = new Set(['mp4', 'm4v', 'mov', 'mkv', 'webm', '3gp']);

export const MIME_BY_EXT: Record<string, string> = {
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  flac: 'audio/flac',
  m4a: 'audio/mp4',
  mp4: 'audio/mp4',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  opus: 'audio/opus',
  aac: 'audio/aac',
  webm: 'audio/webm',
};

export function clamp(value: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.min(max, Math.max(min, value));
}

export function newId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function getExtension(fileName: string): string {
  const clean = fileName.trim();
  const idx = clean.lastIndexOf('.');
  if (idx <= 0 || idx === clean.length - 1) return '';
  return clean.slice(idx + 1).toLowerCase();
}

export function stripExtension(fileName: string): string {
  const idx = fileName.lastIndexOf('.');
  return idx > 0 ? fileName.slice(0, idx) : fileName;
}

export function guessAudioMime(fileName: string, fallback = 'audio/mpeg'): string {
  const ext = getExtension(fileName);
  return MIME_BY_EXT[ext] ?? fallback;
}

export function isAudioFile(file: { name: string; type?: string }): boolean {
  const ext = getExtension(file.name);
  if (AUDIO_EXTENSIONS.has(ext)) return true;
  return Boolean(file.type && file.type.startsWith('audio/'));
}

export function isVideoFile(file: { name: string; type?: string }): boolean {
  const ext = getExtension(file.name);
  if (VIDEO_EXTENSIONS.has(ext)) return true;
  return Boolean(file.type && file.type.startsWith('video/'));
}

export function sanitizeBaseName(raw: string, fallback = 'audio-track'): string {
  const normalized = raw
    .normalize('NFC')
    .replace(/\.{2,}/g, ' ')
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[.\s]+|[.\s]+$/g, '');
  const trimmed = normalized.slice(0, 100).trim();
  return trimmed || fallback;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let val = bytes;
  let u = 0;
  while (val >= 1024 && u < units.length - 1) {
    val /= 1024;
    u++;
  }
  const decimals = u === 0 ? 0 : val >= 100 ? 0 : val >= 10 ? 1 : 2;
  return `${val.toFixed(decimals)} ${units[u]}`;
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function formatPreciseTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00.00';
  const totalCs = Math.round(seconds * 100);
  const mins = Math.floor(totalCs / 6000);
  const secs = Math.floor((totalCs % 6000) / 100);
  const cs = totalCs % 100;
  return `${mins}:${String(secs).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

export function formatLRCTime(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const totalCs = Math.round(safe * 100);
  const mins = Math.floor(totalCs / 6000);
  const secs = Math.floor((totalCs % 6000) / 100);
  const cs = totalCs % 100;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

export function parseTimestamp(value: string): number | null {
  const match = value.trim().match(/^(\d{1,2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?$/);
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  const s = Number(match[3]);
  const frac = match[4] ? Number(`0.${match[4]}`) : 0;
  return h * 3600 + m * 60 + s + frac;
}

export function parseFileNameMeta(fileName: string): { title: string; artist: string } {
  const base = stripExtension(fileName)
    .replace(/^\s*\d{1,3}\s*[-._)]\s*/, '')
    .replace(/_/g, ' ')
    .trim();
  const sep = base.indexOf(' - ');
  if (sep > 0 && sep < base.length - 3) {
    return {
      artist: base.slice(0, sep).trim() || 'Onbekende artiest',
      title: base.slice(sep + 3).trim() || base || 'Naamloos nummer',
    };
  }
  return {
    artist: 'Onbekende artiest',
    title: base || 'Naamloos nummer',
  };
}
