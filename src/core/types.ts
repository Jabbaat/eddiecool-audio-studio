export type AppRoute = 'player' | 'ripper' | 'editor';

export type OutputFormatId = 'mp3' | 'm4a' | 'ogg' | 'wav' | 'flac';

export type QualityId = 'light' | 'balanced' | 'max';

export interface OutputFormatSpec {
  id: OutputFormatId;
  label: string;
  ext: string;
  mime: string;
  lossless: boolean;
  tagline: string;
}

export interface QualityPreset {
  id: QualityId;
  label: string;
  kbps: number;
  note: string;
}

export interface AudioProbe {
  duration: number;
  hasAudio: boolean;
  codec: string | null;
  sampleRate: number | null;
  channels: number | null;
  bitrateKbps: number | null;
}

export interface TrackRecord {
  id: string;
  title: string;
  artist: string;
  album: string;
  duration: number;
  fileName: string;
  mime: string;
  size: number;
  fingerprint: string;
  addedAt: number;
  artwork: Blob | null;
  thumb: Blob | null;
  lyricsRaw: string;
  lyricsSynced: boolean;
  source?: 'import' | 'ripper' | 'editor';
}

export interface PlaylistRecord {
  id: string;
  name: string;
  trackIds: string[];
  createdAt: number;
  updatedAt: number;
}

export interface LyricLine {
  time: number;
  text: string;
}

export interface ParsedLyrics {
  synced: boolean;
  lines: LyricLine[];
  raw: string;
}

export interface TrimSelection {
  startSec: number;
  endSec: number;
  fadeInSec: number;
  fadeOutSec: number;
}

export interface EditorLoadPayload {
  trackId?: string;
  blob: Blob;
  title: string;
  fileName: string;
  durationHint?: number;
}

export interface RipResultPayload {
  blob: Blob;
  fileName: string;
  format: OutputFormatId;
  mime: string;
  size: number;
  duration: number;
  title: string;
}

export type EngineStatus =
  | { state: 'idle' }
  | { state: 'loading'; percent: number }
  | { state: 'ready' }
  | { state: 'busy'; label: string; percent: number }
  | { state: 'error'; message: string };

export interface AppEventMap {
  'route:change': { route: AppRoute };
  'library:changed': { reason: 'import' | 'rip' | 'edit' | 'update' | 'delete' | 'playlist'; trackId?: string };
  'player:play-track': { trackId: string };
  'player:state': {
    track: TrackRecord | null;
    playing: boolean;
    currentTime: number;
    duration: number;
  };
  'editor:load': EditorLoadPayload;
  'engine:status': EngineStatus;
  'toast:show': { message: string; tone?: 'info' | 'success' | 'warn' | 'error' };
  'error:show': { error: unknown; context?: string };
}
