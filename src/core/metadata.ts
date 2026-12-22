import { getExtension, guessAudioMime, parseFileNameMeta } from './format';
import { parseLyrics, syltToLRC } from './lyrics';

export interface ExtractedMeta {
  title: string;
  artist: string;
  album: string;
  duration: number;
  artwork: Blob | null;
  thumb: Blob | null;
  lyricsRaw: string;
  lyricsSynced: boolean;
  mime: string;
}

interface JsMediaTagsGlobal {
  read(
    file: Blob,
    callbacks: {
      onSuccess: (tag: {
        tags?: {
          title?: string;
          artist?: string;
          album?: string;
          picture?: { data: number[]; format: string };
          lyrics?: string | { lyrics?: string };
          USLT?: { data?: { lyrics?: string } };
          '©lyr'?: { data?: string };
        };
      }) => void;
      onError: (err: unknown) => void;
    },
  ): void;
}

function getJsMediaTags(): JsMediaTagsGlobal | null {
  const g = globalThis as unknown as { jsmediatags?: JsMediaTagsGlobal };
  return g.jsmediatags ?? null;
}

export function probeAudioElement(blob: Blob, timeoutMs = 12_000): Promise<number> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const audio = new Audio();
    audio.preload = 'metadata';

    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('Time-out bij lezen van audiobestand'));
    }, timeoutMs);

    const cleanup = () => {
      clearTimeout(timer);
      audio.onloadedmetadata = null;
      audio.onerror = null;
      audio.src = '';
      URL.revokeObjectURL(url);
    };

    audio.onloadedmetadata = () => {
      const dur = Number.isFinite(audio.duration) ? audio.duration : 0;
      cleanup();
      resolve(dur);
    };

    audio.onerror = () => {
      cleanup();
      reject(new Error('Audiobestand kan niet worden afgespeeld door deze browser'));
    };

    audio.src = url;
  });
}

async function makeSquareWebp(blob: Blob, size: number): Promise<Blob | null> {
  try {
    if (typeof createImageBitmap !== 'function') return null;
    const bmp = await createImageBitmap(blob);
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      bmp.close();
      return null;
    }
    const side = Math.min(bmp.width, bmp.height);
    const sx = (bmp.width - side) / 2;
    const sy = (bmp.height - side) / 2;
    ctx.drawImage(bmp, sx, sy, side, side, 0, 0, size, size);
    bmp.close();

    return await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((out) => resolve(out), 'image/webp', 0.86);
    });
  } catch {
    return null;
  }
}

function readSyncSafe32(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] & 0x7f) << 21) |
    ((bytes[offset + 1] & 0x7f) << 14) |
    ((bytes[offset + 2] & 0x7f) << 7) |
    (bytes[offset + 3] & 0x7f)
  );
}

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] << 24) >>> 0) |
    (bytes[offset + 1] << 16) |
    (bytes[offset + 2] << 8) |
    bytes[offset + 3]
  );
}

function readUint32LE(bytes: Uint8Array, offset: number): number {
  return (
    bytes[offset] |
    (bytes[offset + 1] << 8) |
    (bytes[offset + 2] << 16) |
    ((bytes[offset + 3] << 24) >>> 0)
  );
}

function decodeId3Text(encoding: number, bytes: Uint8Array): string {
  if (encoding === 0) return new TextDecoder('windows-1252').decode(bytes);
  if (encoding === 1) {
    if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
      return new TextDecoder('utf-16le').decode(bytes.subarray(2));
    }
    if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
      return new TextDecoder('utf-16be').decode(bytes.subarray(2));
    }
    return new TextDecoder('utf-16le').decode(bytes);
  }
  if (encoding === 2) return new TextDecoder('utf-16be').decode(bytes);
  return new TextDecoder('utf-8').decode(bytes);
}

function findNullTerminator(bytes: Uint8Array, start: number, doubleZero: boolean): number {
  if (!doubleZero) {
    for (let i = start; i < bytes.length; i++) {
      if (bytes[i] === 0) return i;
    }
    return bytes.length;
  }
  for (let i = start; i + 1 < bytes.length; i += 2) {
    if (bytes[i] === 0 && bytes[i + 1] === 0) return i;
  }
  return bytes.length;
}

function parseId3Lyrics(bytes: Uint8Array): string {
  if (bytes.length < 10 || bytes[0] !== 0x49 || bytes[1] !== 0x44 || bytes[2] !== 0x33) return '';
  const version = bytes[3];
  if (version !== 3 && version !== 4) return '';
  const tagSize = readSyncSafe32(bytes, 6);
  const limit = Math.min(bytes.length, 10 + tagSize);

  let pos = 10;
  let usltFallback = '';

  while (pos + 10 <= limit) {
    const frameId = String.fromCharCode(bytes[pos], bytes[pos + 1], bytes[pos + 2], bytes[pos + 3]);
    if (!/^[A-Z0-9]{4}$/.test(frameId)) break;
    const frameSize = version === 4 ? readSyncSafe32(bytes, pos + 4) : readUint32BE(bytes, pos + 4);
    pos += 10;
    if (frameSize <= 0 || pos + frameSize > limit) break;

    const frame = bytes.subarray(pos, pos + frameSize);
    pos += frameSize;

    if (frameId === 'SYLT' && frame.length > 8) {
      const encoding = frame[0];
      const doubleZero = encoding === 1 || encoding === 2;
      const timeStampFormat = frame[4];
      const descEnd = findNullTerminator(frame, 6, doubleZero);
      let cur = descEnd + (doubleZero ? 2 : 1);
      const events: Array<{ timeMs: number; text: string }> = [];
      while (cur < frame.length) {
        const textEnd = findNullTerminator(frame, cur, doubleZero);
        const text = decodeId3Text(encoding, frame.subarray(cur, textEnd));
        cur = textEnd + (doubleZero ? 2 : 1);
        if (cur + 4 > frame.length) break;
        const ts = readUint32BE(frame, cur);
        cur += 4;
        if (timeStampFormat === 2) {
          events.push({ timeMs: ts, text });
        }
      }
      if (events.length > 0) return syltToLRC(events);
    } else if (frameId === 'USLT' && frame.length > 5 && !usltFallback) {
      const encoding = frame[0];
      const doubleZero = encoding === 1 || encoding === 2;
      const descEnd = findNullTerminator(frame, 4, doubleZero);
      const textStart = descEnd + (doubleZero ? 2 : 1);
      if (textStart < frame.length) {
        usltFallback = decodeId3Text(encoding, frame.subarray(textStart)).trim();
      }
    }
  }

  return usltFallback;
}

function parseWavInfo(bytes: Uint8Array): { title?: string; artist?: string; album?: string } {
  const out: { title?: string; artist?: string; album?: string } = {};
  if (
    bytes.length < 12 ||
    String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]) !== 'RIFF' ||
    String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]) !== 'WAVE'
  ) {
    return out;
  }

  let pos = 12;
  const decoder = new TextDecoder('utf-8');
  while (pos + 8 <= bytes.length) {
    const id = String.fromCharCode(bytes[pos], bytes[pos + 1], bytes[pos + 2], bytes[pos + 3]);
    const size = readUint32LE(bytes, pos + 4);
    pos += 8;
    if (pos + size > bytes.length) break;

    if (id === 'LIST' && size >= 4) {
      const listType = String.fromCharCode(bytes[pos], bytes[pos + 1], bytes[pos + 2], bytes[pos + 3]);
      if (listType === 'INFO') {
        let sub = pos + 4;
        const end = pos + size;
        while (sub + 8 <= end) {
          const subId = String.fromCharCode(bytes[sub], bytes[sub + 1], bytes[sub + 2], bytes[sub + 3]);
          const subSize = readUint32LE(bytes, sub + 4);
          sub += 8;
          if (sub + subSize > end) break;
          const val = decoder.decode(bytes.subarray(sub, sub + subSize)).replace(/\0+$/, '').trim();
          if (subId === 'INAM' && val) out.title = val;
          else if (subId === 'IART' && val) out.artist = val;
          else if (subId === 'IPRD' && val) out.album = val;
          sub += subSize + (subSize % 2);
        }
      }
    }
    pos += size + (size % 2);
  }
  return out;
}

function parseFlacMeta(bytes: Uint8Array): {
  title?: string;
  artist?: string;
  album?: string;
  lyrics?: string;
  picture?: Blob;
} {
  const out: { title?: string; artist?: string; album?: string; lyrics?: string; picture?: Blob } = {};
  if (bytes.length < 8 || String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]) !== 'fLaC') {
    return out;
  }

  let pos = 4;
  const decoder = new TextDecoder('utf-8');
  while (pos + 4 <= bytes.length) {
    const header = bytes[pos];
    const isLast = (header & 0x80) !== 0;
    const blockType = header & 0x7f;
    const len = (bytes[pos + 1] << 16) | (bytes[pos + 2] << 8) | bytes[pos + 3];
    pos += 4;
    if (pos + len > bytes.length) break;

    const block = bytes.subarray(pos, pos + len);
    pos += len;

    if (blockType === 4 && block.length >= 8) {
      let c = 0;
      const vendorLen = readUint32LE(block, c);
      c += 4 + vendorLen;
      if (c + 4 <= block.length) {
        const count = readUint32LE(block, c);
        c += 4;
        for (let i = 0; i < count && c + 4 <= block.length; i++) {
          const itemLen = readUint32LE(block, c);
          c += 4;
          if (c + itemLen > block.length) break;
          const entry = decoder.decode(block.subarray(c, c + itemLen));
          c += itemLen;
          const eq = entry.indexOf('=');
          if (eq <= 0) continue;
          const key = entry.slice(0, eq).toUpperCase();
          const val = entry.slice(eq + 1).trim();
          if (key === 'TITLE' && val) out.title = val;
          else if (key === 'ARTIST' && val) out.artist = val;
          else if (key === 'ALBUM' && val) out.album = val;
          else if ((key === 'SYNCEDLYRICS' || key === 'LYRICS' || key === 'UNSYNCEDLYRICS') && val && !out.lyrics) {
            out.lyrics = val;
          }
        }
      }
    } else if (blockType === 6 && block.length > 32 && !out.picture) {
      let c = 4;
      const mimeLen = readUint32BE(block, c);
      c += 4;
      const mime = decoder.decode(block.subarray(c, c + mimeLen)) || 'image/jpeg';
      c += mimeLen;
      const descLen = readUint32BE(block, c);
      c += 4 + descLen + 16;
      if (c + 4 <= block.length) {
        const dataLen = readUint32BE(block, c);
        c += 4;
        if (c + dataLen <= block.length) {
          out.picture = new Blob([new Uint8Array(block.subarray(c, c + dataLen))], { type: mime });
        }
      }
    }

    if (isLast) break;
  }

  return out;
}

function readViaJsMediaTags(blob: Blob): Promise<{
  title?: string;
  artist?: string;
  album?: string;
  lyrics?: string;
  picture?: Blob;
}> {
  const lib = getJsMediaTags();
  if (!lib) return Promise.resolve({});
  return new Promise((resolve) => {
    lib.read(blob, {
      onSuccess: (tag) => {
        const t = tag.tags ?? {};
        let picture: Blob | undefined;
        if (t.picture?.data) {
          picture = new Blob([new Uint8Array(t.picture.data)], {
            type: t.picture.format || 'image/jpeg',
          });
        }
        let lyrics: string | undefined;
        if (typeof t.lyrics === 'string') lyrics = t.lyrics;
        else if (t.lyrics && typeof t.lyrics.lyrics === 'string') lyrics = t.lyrics.lyrics;
        else if (t.USLT?.data?.lyrics) lyrics = t.USLT.data.lyrics;
        else if (t['©lyr']?.data) lyrics = t['©lyr'].data;
        resolve({
          title: t.title?.trim() || undefined,
          artist: t.artist?.trim() || undefined,
          album: t.album?.trim() || undefined,
          lyrics: lyrics?.trim() || undefined,
          picture,
        });
      },
      onError: () => resolve({}),
    });
  });
}

export async function extractAudioMetadata(blob: Blob, fileName: string): Promise<ExtractedMeta> {
  const fallback = parseFileNameMeta(fileName);
  const ext = getExtension(fileName);
  const mime = blob.type || guessAudioMime(fileName);

  const duration = await probeAudioElement(blob).catch(() => 0);

  // Read at most the first 4 MB for binary tag inspection (safe memory footprint on mobile)
  const sliceBytes = new Uint8Array(await blob.slice(0, Math.min(blob.size, 4 * 1024 * 1024)).arrayBuffer());

  let title = fallback.title;
  let artist = fallback.artist;
  let album = '';
  let lyricsRaw = '';
  let pictureBlob: Blob | null = null;

  if (ext === 'wav') {
    const wav = parseWavInfo(sliceBytes);
    if (wav.title) title = wav.title;
    if (wav.artist) artist = wav.artist;
    if (wav.album) album = wav.album;
  } else if (ext === 'flac') {
    const flac = parseFlacMeta(sliceBytes);
    if (flac.title) title = flac.title;
    if (flac.artist) artist = flac.artist;
    if (flac.album) album = flac.album;
    if (flac.lyrics) lyricsRaw = flac.lyrics;
    if (flac.picture) pictureBlob = flac.picture;
  }

  const jmt = await readViaJsMediaTags(blob);
  if (jmt.title) title = jmt.title;
  if (jmt.artist) artist = jmt.artist;
  if (jmt.album) album = jmt.album;
  if (jmt.lyrics && !lyricsRaw) lyricsRaw = jmt.lyrics;
  if (jmt.picture && !pictureBlob) pictureBlob = jmt.picture;

  const id3Lyrics = parseId3Lyrics(sliceBytes);
  if (id3Lyrics && (!lyricsRaw || parseLyrics(id3Lyrics).synced)) {
    lyricsRaw = id3Lyrics;
  }

  let artwork: Blob | null = null;
  let thumb: Blob | null = null;
  if (pictureBlob) {
    artwork = (await makeSquareWebp(pictureBlob, 512)) ?? pictureBlob;
    thumb = (await makeSquareWebp(pictureBlob, 160)) ?? artwork;
  }

  const parsedLyrics = parseLyrics(lyricsRaw);

  return {
    title,
    artist,
    album,
    duration,
    artwork,
    thumb,
    lyricsRaw,
    lyricsSynced: parsedLyrics.synced,
    mime,
  };
}
