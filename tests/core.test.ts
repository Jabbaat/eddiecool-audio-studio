import { describe, expect, it } from 'vitest';
import {
  clamp,
  formatBytes,
  formatDuration,
  formatLRCTime,
  formatPreciseTime,
  isAudioFile,
  isVideoFile,
  parseFileNameMeta,
  parseTimestamp,
  sanitizeBaseName,
} from '../src/core/format';
import {
  buildRipFfmpegArgs,
  buildTrimFfmpegArgs,
  canCopyAacToM4a,
  estimateOutputBytes,
} from '../src/core/formats';
import { findActiveLine, parseLyrics, syltToLRC } from '../src/core/lyrics';
import { StudioError, toStudioError } from '../src/core/errors';
import { computePeaksFromChannels, encodePcmChannelsToWav } from '../src/core/waveform';
import { EventBus } from '../src/core/events';
import type { AppEventMap } from '../src/core/types';

describe('core/format', () => {
  it('formats durations, precise times, LRC timestamps and bytes', () => {
    expect(formatDuration(0)).toBe('0:00');
    expect(formatDuration(125)).toBe('2:05');
    expect(formatDuration(3665)).toBe('1:01:05');
    expect(formatPreciseTime(62.34)).toBe('1:02.34');
    expect(formatLRCTime(12.5)).toBe('00:12.50');
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(1536)).toBe('1.50 KB');
  });

  it('sanitizes filenames safely and blocks path traversal characters', () => {
    expect(sanitizeBaseName('../secret/song:name?.mp3')).toBe('secret song name .mp3');
    expect(sanitizeBaseName('   ')).toBe('audio-track');
    expect(parseFileNameMeta('03 - Daft Punk - Around The World.mp3')).toEqual({
      artist: 'Daft Punk',
      title: 'Around The World',
    });
  });

  it('detects audio and video files including .3gp', () => {
    expect(isVideoFile({ name: 'clip.3gp' })).toBe(true);
    expect(isVideoFile({ name: 'movie.mkv' })).toBe(true);
    expect(isVideoFile({ name: 'song.mp3' })).toBe(false);
    expect(isAudioFile({ name: 'track.flac' })).toBe(true);
    expect(parseTimestamp('00:01:15.50')).toBeCloseTo(75.5, 2);
    expect(clamp(10, 5, 2)).toBe(5);
  });
});

describe('core/formats', () => {
  it('uses AAC stream copy when probing an AAC video for M4A output', () => {
    const probe = {
      duration: 60,
      hasAudio: true,
      codec: 'aac',
      sampleRate: 48000,
      channels: 2,
      bitrateKbps: 128,
    };
    expect(canCopyAacToM4a('m4a', probe)).toBe(true);
    expect(canCopyAacToM4a('mp3', probe)).toBe(false);

    const args = buildRipFfmpegArgs({
      inputPath: '/in.mp4',
      outputPath: 'out.m4a',
      format: 'm4a',
      quality: 'max',
      title: 'Test',
      probe,
    });
    expect(args).toContain('copy');
    // Uses actual probed bitrate (128k) instead of 320k when stream-copying
    expect(estimateOutputBytes(60, 'm4a', 'max', probe)).toBe(Math.round((60 * 128 * 1000) / 8));
  });

  it('builds valid trim + fade FFmpeg arguments with real AAC encoding for M4A', () => {
    const args = buildTrimFfmpegArgs({
      inputPath: 'in.wav',
      outputPath: 'out.m4a',
      format: 'm4a',
      quality: 'balanced',
      title: 'Clip',
      startSec: 2,
      endSec: 12,
      fadeInSec: 1.5,
      fadeOutSec: 2,
    });
    expect(args).toContain('-ss');
    expect(args).toContain('2.000');
    expect(args).toContain('-t');
    expect(args).toContain('10.000');
    expect(args).toContain('-af');
    expect(args).toContain('aac');
  });
});

describe('core/lyrics', () => {
  it('parses synced LRC with offset and finds active line via binary search', () => {
    const raw = `
[ti:Test]
[offset:500]
[00:01.00] Eerste regel
[00:05.00] Tweede regel
[00:10.00] Derde regel
`;
    const parsed = parseLyrics(raw);
    expect(parsed.synced).toBe(true);
    expect(parsed.lines).toHaveLength(3);
    expect(parsed.lines[0].time).toBeCloseTo(0.5, 2);
    expect(findActiveLine(parsed.lines, 5.0)).toBe(1);
    expect(findActiveLine(parsed.lines, 10.0)).toBe(2);
  });

  it('converts ID3 SYLT events to LRC', () => {
    const lrc = syltToLRC([
      { timeMs: 1200, text: 'Hallo ' },
      { timeMs: 1800, text: 'wereld' },
      { timeMs: 4000, text: '\nTweede regel' },
    ]);
    expect(lrc).toContain('[00:01.20] Hallo wereld');
    expect(lrc).toContain('[00:04.00] Tweede regel');
  });
});

describe('core/waveform', () => {
  it('computes 180 normalized peaks and encodes a valid RIFF WAVE header with fades', () => {
    const sr = 8000;
    const pcm = new Float32Array(sr * 2); // 2 seconds sine wave
    for (let i = 0; i < pcm.length; i++) {
      pcm[i] = Math.sin((2 * Math.PI * 440 * i) / sr) * 0.8;
    }

    const peaks = computePeaksFromChannels([pcm], 180);
    expect(peaks).toHaveLength(180);
    expect(Math.max(...peaks)).toBeCloseTo(1, 2);

    const wav = encodePcmChannelsToWav({
      channels: [pcm],
      sampleRate: sr,
      startSec: 0.5,
      endSec: 1.5,
      fadeInSec: 0.1,
      fadeOutSec: 0.1,
    });
    const header = String.fromCharCode(wav[0], wav[1], wav[2], wav[3]);
    const waveTag = String.fromCharCode(wav[8], wav[9], wav[10], wav[11]);
    expect(header).toBe('RIFF');
    expect(waveTag).toBe('WAVE');
    expect(wav.byteLength).toBe(44 + sr * 2);
  });
});

describe('core/errors & core/events', () => {
  it('maps raw errors to typed Dutch StudioErrors', () => {
    expect(toStudioError(new Error('QuotaExceededError')).code).toBe('QUOTA_EXCEEDED');
    expect(toStudioError(new Error('Stream matches no streams')).code).toBe('NO_AUDIO');
    expect(toStudioError(new StudioError('NOT_A_VIDEO')).code).toBe('NOT_A_VIDEO');
  });

  it('delivers typed events cleanly and supports unsubscribe', () => {
    const bus = new EventBus<AppEventMap>();
    const received: string[] = [];
    const off = bus.on('toast:show', ({ message }) => received.push(message));
    bus.emit('toast:show', { message: 'Hallo' });
    off();
    bus.emit('toast:show', { message: 'Na off' });
    expect(received).toEqual(['Hallo']);
  });
});
