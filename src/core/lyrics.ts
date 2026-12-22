import type { LyricLine, ParsedLyrics } from './types';
import { formatLRCTime } from './format';

const TIMESTAMP_RE = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
const OFFSET_RE = /^\[offset:\s*([+-]?\d+)\s*\]$/i;
const META_TAG_RE = /^\[(ti|ar|al|au|by|length|re|ve):.*\]$/i;
const ENHANCED_WORD_RE = /<\d{1,3}:\d{2}(?:[.:]\d{1,3})?>/g;

export function parseLyrics(raw: string): ParsedLyrics {
  const clean = (raw ?? '').replace(/\r\n?/g, '\n').trim();
  if (!clean) return { synced: false, lines: [], raw: '' };

  let offsetSec = 0;
  const timed: LyricLine[] = [];
  const plain: LyricLine[] = [];

  for (const rawLine of clean.split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;

    const offsetMatch = line.match(OFFSET_RE);
    if (offsetMatch) {
      offsetSec = Number(offsetMatch[1]) / 1000;
      continue;
    }
    if (META_TAG_RE.test(line)) continue;

    const stamps: number[] = [];
    for (const m of line.matchAll(TIMESTAMP_RE)) {
      const mins = Number(m[1]);
      const secs = Number(m[2]);
      const fracStr = m[3] ?? '';
      const frac = fracStr ? Number(`0.${fracStr}`) : 0;
      stamps.push(mins * 60 + secs + frac);
    }

    if (stamps.length > 0) {
      const text = line.replace(TIMESTAMP_RE, '').replace(ENHANCED_WORD_RE, '').trim();
      for (const t of stamps) {
        timed.push({ time: Math.max(0, t - offsetSec), text });
      }
    } else {
      plain.push({ time: -1, text: line });
    }
  }

  if (timed.length > 0) {
    timed.sort((a, b) => a.time - b.time);
    return { synced: true, lines: timed, raw: clean };
  }

  return { synced: false, lines: plain, raw: clean };
}

export function findActiveLine(lines: LyricLine[], currentTimeSec: number, leadSec = 0.15): number {
  if (lines.length === 0) return -1;
  const target = currentTimeSec + leadSec;
  let lo = 0;
  let hi = lines.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].time <= target) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans;
}

export function syltToLRC(events: Array<{ timeMs: number; text: string }>): string {
  const rows: Array<{ timeMs: number; text: string }> = [];
  for (const ev of events) {
    const startsNewLine = ev.text.startsWith('\n') || ev.text.startsWith('\r') || rows.length === 0;
    const piece = ev.text.replace(/^[\r\n]+/, '');
    if (startsNewLine) {
      rows.push({ timeMs: ev.timeMs, text: piece });
    } else {
      rows[rows.length - 1].text += piece;
    }
  }
  return rows
    .map((r) => `[${formatLRCTime(r.timeMs / 1000)}] ${r.text.trim()}`)
    .filter((line) => line.length > 10)
    .join('\n');
}

export async function readTextFile(file: Blob): Promise<string> {
  const buf = new Uint8Array(await file.arrayBuffer());
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(buf.subarray(2));
  }
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(buf.subarray(2));
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    return new TextDecoder('windows-1252').decode(buf);
  }
}
