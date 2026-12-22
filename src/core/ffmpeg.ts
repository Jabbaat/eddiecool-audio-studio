import { FFmpeg } from '@ffmpeg/ffmpeg';
import { fetchFile, toBlobURL } from '@ffmpeg/util';
import type { AudioProbe, EngineStatus, OutputFormatId, QualityId } from './types';
import { StudioError, toStudioError } from './errors';
import {
  MAX_MEMFS_BYTES,
  buildRipFfmpegArgs,
  buildTrimFfmpegArgs,
  getFormatSpec,
} from './formats';
import { clamp, getExtension, parseTimestamp } from './format';

type StatusListener = (status: EngineStatus) => void;

async function fetchWithProgress(url: string, mime: string, onPercent?: (pct: number) => void): Promise<string> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Kon ${url} niet laden (HTTP ${res.status})`);
  const total = Number(res.headers.get('content-length') ?? 0);
  if (!res.body || !total) {
    const blob = new Blob([await res.arrayBuffer()], { type: mime });
    onPercent?.(100);
    return URL.createObjectURL(blob);
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.byteLength;
    onPercent?.(Math.min(99, Math.round((loaded / total) * 100)));
  }
  onPercent?.(100);
  const blob = new Blob(chunks as BlobPart[], { type: mime });
  return URL.createObjectURL(blob);
}

function parseProbeFromLogs(logs: string): AudioProbe {
  let duration = 0;
  const durMatch = logs.match(/Duration:\s*(\d{2}:\d{2}:\d{2}(?:\.\d+)?)/);
  if (durMatch) {
    duration = parseTimestamp(durMatch[1]) ?? 0;
  }

  const audioLine = logs.match(/Stream\s+#\d+:\d+[^:\n]*:\s*Audio:\s*([^\n]+)/i);
  if (!audioLine) {
    return { duration, hasAudio: false, codec: null, sampleRate: null, channels: null, bitrateKbps: null };
  }

  const detail = audioLine[1];
  const codec = detail.split(/[\s,(]/)[0]?.trim() || null;
  const srMatch = detail.match(/(\d+)\s*Hz/i);
  const sampleRate = srMatch ? Number(srMatch[1]) : null;
  const brMatch = detail.match(/(\d+)\s*kb\/s/i);
  const bitrateKbps = brMatch ? Number(brMatch[1]) : null;
  let channels: number | null = null;
  if (/mono/i.test(detail)) channels = 1;
  else if (/stereo/i.test(detail)) channels = 2;
  else if (/5\.1/i.test(detail)) channels = 6;

  return { duration, hasAudio: true, codec, sampleRate, channels, bitrateKbps };
}

export class AudioEngine {
  private ffmpeg: FFmpeg | null = null;
  private loadPromise: Promise<FFmpeg> | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private cancelRequested = false;
  private coreUrls: string[] = [];
  private statusListeners = new Set<StatusListener>();
  private currentStatus: EngineStatus = { state: 'idle' };

  getStatus(): EngineStatus {
    return this.currentStatus;
  }

  onStatus(listener: StatusListener): () => void {
    this.statusListeners.add(listener);
    listener(this.currentStatus);
    return () => this.statusListeners.delete(listener);
  }

  private setStatus(status: EngineStatus): void {
    this.currentStatus = status;
    for (const listener of this.statusListeners) {
      listener(status);
    }
  }

  async warmup(): Promise<void> {
    try {
      await this.ensureLoaded();
    } catch {
      // status already updated
    }
  }

  private async ensureLoaded(): Promise<FFmpeg> {
    if (this.ffmpeg) return this.ffmpeg;
    if (this.loadPromise) return this.loadPromise;

    this.setStatus({ state: 'loading', percent: 5 });

    this.loadPromise = (async () => {
      try {
        const ff = new FFmpeg();
        const base = new URL('./ffmpeg/', window.location.href).href;
        const coreJS = await toBlobURL(`${base}ffmpeg-core.js`, 'text/javascript');
        const coreWasm = await fetchWithProgress(`${base}ffmpeg-core.wasm`, 'application/wasm', (pct) => {
          this.setStatus({ state: 'loading', percent: Math.max(5, pct) });
        });
        this.coreUrls.push(coreJS, coreWasm);

        await ff.load({
          coreURL: coreJS,
          wasmURL: coreWasm,
        });

        this.ffmpeg = ff;
        this.setStatus({ state: 'ready' });
        return ff;
      } catch (err) {
        this.loadPromise = null;
        const studioErr = new StudioError(
          'ENGINE_LOAD',
          undefined,
          err instanceof Error ? err.message : String(err),
        );
        this.setStatus({ state: 'error', message: studioErr.message });
        throw studioErr;
      }
    })();

    return this.loadPromise;
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const next = this.queue.then(task, task);
    this.queue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private async mountInput(ff: FFmpeg, input: File | Blob, fileName: string): Promise<{ path: string; cleanup: () => Promise<void> }> {
    const ext = getExtension(fileName) || 'bin';
    const safeName = `input.${ext}`;

    // Try WORKERFS for File objects so large files stream instead of copying to RAM
    if (input instanceof File) {
      const mountDir = `/work_${Date.now()}`;
      try {
        await ff.createDir(mountDir);
        await ff.mount('WORKERFS' as Parameters<FFmpeg['mount']>[0], { files: [input] }, mountDir);
        return {
          path: `${mountDir}/${input.name}`,
          cleanup: async () => {
            try {
              await ff.unmount(mountDir);
            } catch {
              // ignore
            }
            try {
              await ff.deleteDir(mountDir);
            } catch {
              // ignore
            }
          },
        };
      } catch {
        try {
          await ff.deleteDir(mountDir);
        } catch {
          // ignore
        }
      }
    }

    if (input.size > MAX_MEMFS_BYTES) {
      throw new StudioError(
        'TOO_BIG',
        'Zonder streaming-ondersteuning is de maximale grootte 600 MB in deze browser.',
      );
    }

    const data = await fetchFile(input);
    await ff.writeFile(safeName, data);
    return {
      path: safeName,
      cleanup: async () => {
        try {
          await ff.deleteFile(safeName);
        } catch {
          // ignore
        }
      },
    };
  }

  async probe(file: File | Blob, fileName: string): Promise<AudioProbe> {
    return this.enqueue(async () => {
      const ff = await this.ensureLoaded();
      const mounted = await this.mountInput(ff, file, fileName);
      const logs: string[] = [];
      const onLog = ({ message }: { message: string }) => {
        logs.push(message);
      };
      ff.on('log', onLog);

      try {
        // ffmpeg -i returns non-zero when no output file is specified; logs contain stream details
        try {
          await ff.exec(['-hide_banner', '-i', mounted.path]);
        } catch {
          // expected
        }
        return parseProbeFromLogs(logs.join('\n'));
      } finally {
        ff.off('log', onLog);
        await mounted.cleanup();
      }
    });
  }

  async ripAudio(options: {
    file: File;
    format: OutputFormatId;
    quality: QualityId;
    title: string;
    probe: AudioProbe | null;
    onProgress?: (percent: number) => void;
  }): Promise<Blob> {
    return this.enqueue(async () => {
      this.cancelRequested = false;
      const ff = await this.ensureLoaded();
      const spec = getFormatSpec(options.format);
      const outputName = `rip_out_${Date.now()}.${spec.ext}`;
      const mounted = await this.mountInput(ff, options.file, options.file.name);

      const totalSec = options.probe?.duration ?? 0;
      const logs: string[] = [];
      let sawLogProgress = false;

      const onLog = ({ message }: { message: string }) => {
        logs.push(message);
        if (logs.length > 120) logs.shift();
        const m = message.match(/time=(\d{2}:\d{2}:\d{2}(?:\.\d+)?)/);
        if (m && totalSec > 0) {
          const cur = parseTimestamp(m[1]);
          if (cur !== null) {
            sawLogProgress = true;
            const pct = clamp(Math.round((cur / totalSec) * 100), 1, 99);
            this.setStatus({ state: 'busy', label: 'Rippen', percent: pct });
            options.onProgress?.(pct);
          }
        }
      };

      const onProgress = ({ progress }: { progress: number }) => {
        if (sawLogProgress) return;
        const pct = clamp(Math.round(progress * 100), 1, 99);
        this.setStatus({ state: 'busy', label: 'Rippen', percent: pct });
        options.onProgress?.(pct);
      };

      ff.on('log', onLog);
      ff.on('progress', onProgress);
      this.setStatus({ state: 'busy', label: 'Rippen', percent: 1 });

      try {
        const args = buildRipFfmpegArgs({
          inputPath: mounted.path,
          outputPath: outputName,
          format: options.format,
          quality: options.quality,
          title: options.title,
          probe: options.probe,
        });

        const exitCode = await ff.exec(args);
        if (this.cancelRequested) {
          throw new StudioError('CANCELLED');
        }
        if (exitCode !== 0) {
          throw toStudioError(new Error(logs.slice(-15).join('\n')), 'CONVERT_FAILED');
        }

        const outData = await ff.readFile(outputName);
        if (!(outData instanceof Uint8Array) || outData.byteLength === 0) {
          throw new StudioError('CONVERT_FAILED', 'De uitvoer is leeg gebleven.');
        }

        options.onProgress?.(100);
        this.setStatus({ state: 'ready' });
        return new Blob([new Uint8Array(outData)], { type: spec.mime });
      } catch (err) {
        if (this.cancelRequested) {
          throw new StudioError('CANCELLED');
        }
        this.setStatus({ state: 'ready' });
        throw toStudioError(err, 'CONVERT_FAILED');
      } finally {
        ff.off('log', onLog);
        ff.off('progress', onProgress);
        try {
          await ff.deleteFile(outputName);
        } catch {
          // ignore
        }
        await mounted.cleanup();
      }
    });
  }

  async trimAndExport(options: {
    blob: Blob;
    fileName: string;
    format: OutputFormatId;
    quality: QualityId;
    title: string;
    startSec: number;
    endSec: number;
    fadeInSec: number;
    fadeOutSec: number;
    onProgress?: (percent: number) => void;
  }): Promise<Blob> {
    return this.enqueue(async () => {
      this.cancelRequested = false;
      const ff = await this.ensureLoaded();
      const spec = getFormatSpec(options.format);
      const outputName = `edit_out_${Date.now()}.${spec.ext}`;
      const mounted = await this.mountInput(ff, options.blob, options.fileName);

      const clipSec = Math.max(0.1, options.endSec - options.startSec);
      const logs: string[] = [];
      let sawLogProgress = false;

      const onLog = ({ message }: { message: string }) => {
        logs.push(message);
        if (logs.length > 120) logs.shift();
        const m = message.match(/time=(\d{2}:\d{2}:\d{2}(?:\.\d+)?)/);
        if (m) {
          const cur = parseTimestamp(m[1]);
          if (cur !== null) {
            sawLogProgress = true;
            const pct = clamp(Math.round((cur / clipSec) * 100), 1, 99);
            this.setStatus({ state: 'busy', label: 'Exporteren', percent: pct });
            options.onProgress?.(pct);
          }
        }
      };

      const onProgress = ({ progress }: { progress: number }) => {
        if (sawLogProgress) return;
        const pct = clamp(Math.round(progress * 100), 1, 99);
        this.setStatus({ state: 'busy', label: 'Exporteren', percent: pct });
        options.onProgress?.(pct);
      };

      ff.on('log', onLog);
      ff.on('progress', onProgress);
      this.setStatus({ state: 'busy', label: 'Exporteren', percent: 1 });

      try {
        const args = buildTrimFfmpegArgs({
          inputPath: mounted.path,
          outputPath: outputName,
          format: options.format,
          quality: options.quality,
          title: options.title,
          startSec: options.startSec,
          endSec: options.endSec,
          fadeInSec: options.fadeInSec,
          fadeOutSec: options.fadeOutSec,
        });

        const exitCode = await ff.exec(args);
        if (this.cancelRequested) {
          throw new StudioError('CANCELLED');
        }
        if (exitCode !== 0) {
          throw toStudioError(new Error(logs.slice(-15).join('\n')), 'CONVERT_FAILED');
        }

        const outData = await ff.readFile(outputName);
        if (!(outData instanceof Uint8Array) || outData.byteLength === 0) {
          throw new StudioError('CONVERT_FAILED', 'Het geëxporteerde bestand is leeg.');
        }

        options.onProgress?.(100);
        this.setStatus({ state: 'ready' });
        return new Blob([new Uint8Array(outData)], { type: spec.mime });
      } catch (err) {
        if (this.cancelRequested) {
          throw new StudioError('CANCELLED');
        }
        this.setStatus({ state: 'ready' });
        throw toStudioError(err, 'CONVERT_FAILED');
      } finally {
        ff.off('log', onLog);
        ff.off('progress', onProgress);
        try {
          await ff.deleteFile(outputName);
        } catch {
          // ignore
        }
        await mounted.cleanup();
      }
    });
  }

  cancel(): void {
    this.cancelRequested = true;
    if (this.ffmpeg) {
      try {
        this.ffmpeg.terminate();
      } catch {
        // ignore
      }
      this.ffmpeg = null;
      this.loadPromise = null;
      this.setStatus({ state: 'idle' });
      void this.warmup();
    }
  }

  dispose(): void {
    this.cancel();
    for (const url of this.coreUrls) {
      URL.revokeObjectURL(url);
    }
    this.coreUrls = [];
  }
}

export const audioEngine = new AudioEngine();
