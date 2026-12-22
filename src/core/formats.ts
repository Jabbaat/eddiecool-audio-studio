import type { AudioProbe, OutputFormatId, OutputFormatSpec, QualityId, QualityPreset } from './types';

export const MAX_VIDEO_BYTES = 4 * 1024 * 1024 * 1024; // 4 GB
export const MAX_AUDIO_BYTES = 500 * 1024 * 1024; // 500 MB
export const MAX_MEMFS_BYTES = 600 * 1024 * 1024; // 600 MB fallback without WORKERFS
export const MAX_OUTPUT_BYTES = Math.floor(1.2 * 1024 * 1024 * 1024); // 1.2 GB

export const OUTPUT_FORMATS: OutputFormatSpec[] = [
  { id: 'mp3', label: 'MP3', ext: 'mp3', mime: 'audio/mpeg', lossless: false, tagline: 'Universeel' },
  { id: 'm4a', label: 'M4A', ext: 'm4a', mime: 'audio/mp4', lossless: false, tagline: 'AAC / Snel' },
  { id: 'ogg', label: 'OGG', ext: 'ogg', mime: 'audio/ogg', lossless: false, tagline: 'Open Vorbis' },
  { id: 'wav', label: 'WAV', ext: 'wav', mime: 'audio/wav', lossless: true, tagline: 'Ongecomprimeerd' },
  { id: 'flac', label: 'FLAC', ext: 'flac', mime: 'audio/flac', lossless: true, tagline: 'Lossless' },
];

export const QUALITY_PRESETS: QualityPreset[] = [
  { id: 'light', label: 'Licht', kbps: 128, note: 'Klein bestand' },
  { id: 'balanced', label: 'Balans', kbps: 192, note: 'Standaard' },
  { id: 'max', label: 'Max', kbps: 320, note: 'Hoogste kwaliteit' },
];

export function getFormatSpec(id: OutputFormatId): OutputFormatSpec {
  return OUTPUT_FORMATS.find((f) => f.id === id) ?? OUTPUT_FORMATS[0];
}

export function getQualityPreset(id: QualityId): QualityPreset {
  return QUALITY_PRESETS.find((q) => q.id === id) ?? QUALITY_PRESETS[1];
}

export function canCopyAacToM4a(format: OutputFormatId, probe: AudioProbe | null): boolean {
  if (format !== 'm4a' || !probe?.hasAudio || !probe.codec) return false;
  return probe.codec.toLowerCase().includes('aac');
}

export function estimateOutputBytes(
  durationSec: number,
  format: OutputFormatId,
  quality: QualityId,
  probe: AudioProbe | null = null,
): number {
  if (!Number.isFinite(durationSec) || durationSec <= 0) return 0;
  const spec = getFormatSpec(format);
  if (spec.lossless) {
    const sr = probe?.sampleRate ?? 44100;
    const ch = probe?.channels ?? 2;
    const rawPcm = durationSec * sr * ch * 2;
    return format === 'flac' ? Math.round(rawPcm * 0.58) : Math.round(rawPcm + 44);
  }
  const streamCopy = canCopyAacToM4a(format, probe);
  const kbps = streamCopy && probe?.bitrateKbps ? probe.bitrateKbps : getQualityPreset(quality).kbps;
  return Math.round((durationSec * kbps * 1000) / 8);
}

export function buildRipFfmpegArgs(options: {
  inputPath: string;
  outputPath: string;
  format: OutputFormatId;
  quality: QualityId;
  title: string;
  probe: AudioProbe | null;
}): string[] {
  const { inputPath, outputPath, format, quality, title, probe } = options;
  const preset = getQualityPreset(quality);
  const args = [
    '-hide_banner',
    '-y',
    '-stats_period',
    '0.5',
    '-i',
    inputPath,
    '-map',
    '0:a:0',
    '-vn',
    '-sn',
    '-dn',
    '-map_metadata',
    '-1',
    '-metadata',
    `title=${title}`,
  ];

  if (format === 'm4a' && canCopyAacToM4a(format, probe)) {
    args.push('-c:a', 'copy', '-movflags', '+faststart', outputPath);
    return args;
  }

  switch (format) {
    case 'mp3':
      args.push('-c:a', 'libmp3lame', '-b:a', `${preset.kbps}k`, '-ac', '2', '-compression_level', '7', '-id3v2_version', '3');
      break;
    case 'm4a':
      args.push('-c:a', 'aac', '-b:a', `${preset.kbps}k`, '-ac', '2', '-movflags', '+faststart');
      break;
    case 'ogg':
      args.push('-c:a', 'libvorbis', '-b:a', `${preset.kbps}k`, '-ac', '2');
      break;
    case 'wav':
      args.push('-c:a', 'pcm_s16le');
      break;
    case 'flac':
      args.push('-c:a', 'flac', '-compression_level', '5');
      break;
  }

  args.push(outputPath);
  return args;
}

export function buildTrimFfmpegArgs(options: {
  inputPath: string;
  outputPath: string;
  format: OutputFormatId;
  quality: QualityId;
  title: string;
  startSec: number;
  endSec: number;
  fadeInSec: number;
  fadeOutSec: number;
}): string[] {
  const { inputPath, outputPath, format, quality, title, startSec, endSec, fadeInSec, fadeOutSec } = options;
  const clipDuration = Math.max(0.05, endSec - startSec);
  const preset = getQualityPreset(quality);

  const filters: string[] = [];
  const safeFadeIn = Math.min(Math.max(0, fadeInSec), clipDuration / 2);
  const safeFadeOut = Math.min(Math.max(0, fadeOutSec), clipDuration / 2);

  if (safeFadeIn > 0.01) {
    filters.push(`afade=t=in:st=0:d=${safeFadeIn.toFixed(3)}`);
  }
  if (safeFadeOut > 0.01) {
    const outStart = Math.max(0, clipDuration - safeFadeOut);
    filters.push(`afade=t=out:st=${outStart.toFixed(3)}:d=${safeFadeOut.toFixed(3)}`);
  }

  const args = [
    '-hide_banner',
    '-y',
    '-stats_period',
    '0.5',
    '-ss',
    startSec.toFixed(3),
    '-t',
    clipDuration.toFixed(3),
    '-i',
    inputPath,
    '-vn',
    '-sn',
    '-dn',
    '-map_metadata',
    '-1',
    '-metadata',
    `title=${title}`,
  ];

  if (filters.length > 0) {
    args.push('-af', filters.join(','));
  }

  switch (format) {
    case 'mp3':
      args.push('-c:a', 'libmp3lame', '-b:a', `${preset.kbps}k`, '-ac', '2', '-compression_level', '7', '-id3v2_version', '3');
      break;
    case 'm4a':
      args.push('-c:a', 'aac', '-b:a', `${preset.kbps}k`, '-ac', '2', '-movflags', '+faststart');
      break;
    case 'ogg':
      args.push('-c:a', 'libvorbis', '-b:a', `${preset.kbps}k`, '-ac', '2');
      break;
    case 'wav':
      args.push('-c:a', 'pcm_s16le');
      break;
    case 'flac':
      args.push('-c:a', 'flac', '-compression_level', '5');
      break;
  }

  args.push(outputPath);
  return args;
}
