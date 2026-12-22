import { clamp } from './format';

export const WAVEFORM_BAR_COUNT = 180;

export interface DecodedWaveform {
  peaks: number[];
  duration: number;
  sampleRate: number;
  channels: number;
  audioBuffer: AudioBuffer;
}

export function computePeaksFromChannels(
  channels: Float32Array[],
  barCount = WAVEFORM_BAR_COUNT,
): number[] {
  if (channels.length === 0 || channels[0].length === 0 || barCount <= 0) {
    return new Array(Math.max(1, barCount)).fill(0.05);
  }

  const totalSamples = channels[0].length;
  const samplesPerBar = Math.max(1, Math.floor(totalSamples / barCount));
  const peaks = new Array<number>(barCount).fill(0);
  let maxPeak = 0;

  for (let bar = 0; bar < barCount; bar++) {
    const start = Math.floor((bar * totalSamples) / barCount);
    const end = Math.min(totalSamples, start + samplesPerBar);
    const stride = Math.max(1, Math.floor((end - start) / 256));
    let localPeak = 0;

    for (let i = start; i < end; i += stride) {
      let sum = 0;
      for (let ch = 0; ch < channels.length; ch++) {
        sum += Math.abs(channels[ch][i] ?? 0);
      }
      const amp = sum / channels.length;
      if (amp > localPeak) localPeak = amp;
    }

    peaks[bar] = localPeak;
    if (localPeak > maxPeak) maxPeak = localPeak;
  }

  if (maxPeak <= 0.0001) {
    return peaks.map(() => 0.06);
  }

  return peaks.map((p) => clamp(p / maxPeak, 0.04, 1));
}

export async function decodeAudioForEditor(blob: Blob, barCount = WAVEFORM_BAR_COUNT): Promise<DecodedWaveform> {
  const Ctor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) {
    throw new Error('Web Audio API wordt niet ondersteund in deze browser.');
  }

  const ctx = new Ctor();
  try {
    const arrayBuf = await blob.arrayBuffer();
    const audioBuffer = await ctx.decodeAudioData(arrayBuf.slice(0));
    const channels: Float32Array[] = [];
    for (let ch = 0; ch < audioBuffer.numberOfChannels; ch++) {
      channels.push(audioBuffer.getChannelData(ch));
    }
    const peaks = computePeaksFromChannels(channels, barCount);
    return {
      peaks,
      duration: audioBuffer.duration,
      sampleRate: audioBuffer.sampleRate,
      channels: audioBuffer.numberOfChannels,
      audioBuffer,
    };
  } finally {
    await ctx.close().catch(() => undefined);
  }
}

export function encodePcmChannelsToWav(options: {
  channels: Float32Array[];
  sampleRate: number;
  startSec: number;
  endSec: number;
  fadeInSec?: number;
  fadeOutSec?: number;
}): Uint8Array {
  const { channels, sampleRate, startSec, endSec, fadeInSec = 0, fadeOutSec = 0 } = options;
  const numChannels = Math.max(1, channels.length);
  const totalFrames = channels[0]?.length ?? 0;

  const startFrame = clamp(Math.floor(startSec * sampleRate), 0, Math.max(0, totalFrames - 1));
  const endFrame = clamp(Math.ceil(endSec * sampleRate), startFrame + 1, totalFrames);
  const frameCount = Math.max(1, endFrame - startFrame);

  const fadeInFrames = Math.min(Math.floor(Math.max(0, fadeInSec) * sampleRate), Math.floor(frameCount / 2));
  const fadeOutFrames = Math.min(Math.floor(Math.max(0, fadeOutSec) * sampleRate), Math.floor(frameCount / 2));

  const bytesPerSample = 2;
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = frameCount * blockAlign;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < frameCount; i++) {
    let gain = 1;
    if (fadeInFrames > 0 && i < fadeInFrames) {
      gain *= i / fadeInFrames;
    }
    if (fadeOutFrames > 0 && i >= frameCount - fadeOutFrames) {
      gain *= (frameCount - 1 - i) / fadeOutFrames;
    }

    const srcIndex = startFrame + i;
    for (let ch = 0; ch < numChannels; ch++) {
      const sample = clamp((channels[ch][srcIndex] ?? 0) * gain, -1, 1);
      const int16 = sample < 0 ? Math.round(sample * 0x8000) : Math.round(sample * 0x7fff);
      view.setInt16(offset, int16, true);
      offset += 2;
    }
  }

  return new Uint8Array(buffer);
}

export function encodeAudioBufferToWavBlob(options: {
  audioBuffer: AudioBuffer;
  startSec: number;
  endSec: number;
  fadeInSec?: number;
  fadeOutSec?: number;
}): Blob {
  const channels: Float32Array[] = [];
  for (let ch = 0; ch < options.audioBuffer.numberOfChannels; ch++) {
    channels.push(options.audioBuffer.getChannelData(ch));
  }
  const wavBytes = encodePcmChannelsToWav({
    channels,
    sampleRate: options.audioBuffer.sampleRate,
    startSec: options.startSec,
    endSec: options.endSec,
    fadeInSec: options.fadeInSec,
    fadeOutSec: options.fadeOutSec,
  });
  return new Blob([new Uint8Array(wavBytes)], { type: 'audio/wav' });
}
