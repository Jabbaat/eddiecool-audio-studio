import { Capacitor, SystemBars, SystemBarsStyle } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';
import { Share } from '@capacitor/share';
import { StudioError } from '../core/errors';
import { getExtension, sanitizeBaseName, stripExtension } from '../core/format';

const SAVE_DIR = 'AudioStudio';
const CACHE_DIR = 'studio_share_cache';
const CHUNK_BYTES = 3 * 1024 * 1024; // 3 MB per Base64 bridge chunk

export function isNativePlatform(): boolean {
  return Capacitor.isNativePlatform();
}

export async function haptic(kind: 'tap' | 'select' | 'success' | 'warning'): Promise<void> {
  if (!isNativePlatform()) return;
  try {
    if (kind === 'tap') await Haptics.impact({ style: ImpactStyle.Light });
    else if (kind === 'select') await Haptics.selectionChanged();
    else if (kind === 'success') await Haptics.notification({ type: NotificationType.Success });
    else if (kind === 'warning') await Haptics.notification({ type: NotificationType.Warning });
  } catch {
    // ignore haptics errors
  }
}

export async function syncSystemBars(isDark: boolean): Promise<void> {
  if (!isNativePlatform()) return;
  try {
    await SystemBars.setStyle({
      style: isDark ? SystemBarsStyle.Dark : SystemBarsStyle.Light,
    });
  } catch {
    // ignore
  }
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

async function writeBlobChunked(blob: Blob, path: string, directory: Directory): Promise<string> {
  const total = blob.size;
  let offset = 0;
  let first = true;

  while (offset < total || first) {
    const slice = blob.slice(offset, Math.min(total, offset + CHUNK_BYTES));
    const bytes = new Uint8Array(await slice.arrayBuffer());
    const data = uint8ToBase64(bytes);
    if (first) {
      await Filesystem.writeFile({ path, directory, data, recursive: true });
      first = false;
    } else {
      await Filesystem.appendFile({ path, directory, data });
    }
    offset += CHUNK_BYTES;
  }

  const uri = await Filesystem.getUri({ path, directory });
  return uri.uri;
}

async function findUniqueNativePath(fileName: string): Promise<string> {
  const ext = getExtension(fileName);
  const base = sanitizeBaseName(stripExtension(fileName));
  const suffix = ext ? `.${ext}` : '';

  for (let n = 1; n <= 99; n++) {
    const candidate = n === 1 ? `${SAVE_DIR}/${base}${suffix}` : `${SAVE_DIR}/${base} (${n})${suffix}`;
    try {
      await Filesystem.stat({ path: candidate, directory: Directory.Documents });
    } catch {
      return candidate;
    }
  }
  return `${SAVE_DIR}/${base}_${Date.now()}${suffix}`;
}

export async function clearShareCache(): Promise<void> {
  if (!isNativePlatform()) return;
  try {
    await Filesystem.rmdir({ path: CACHE_DIR, directory: Directory.Cache, recursive: true });
  } catch {
    // ignore if missing
  }
}

export async function saveBlobToDevice(blob: Blob, fileName: string): Promise<string> {
  const safeExt = getExtension(fileName) || 'mp3';
  const safeFileName = `${sanitizeBaseName(stripExtension(fileName))}.${safeExt}`;

  if (isNativePlatform()) {
    try {
      const targetPath = await findUniqueNativePath(safeFileName);
      await writeBlobChunked(blob, targetPath, Directory.Documents);
      await haptic('success');
      return `Documents/${targetPath}`;
    } catch (err) {
      throw new StudioError(
        'SAVE_FAILED',
        undefined,
        err instanceof Error ? err.message : String(err),
      );
    }
  }

  // Browser download fallback
  try {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = safeFileName;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    return safeFileName;
  } catch (err) {
    throw new StudioError(
      'SAVE_FAILED',
      undefined,
      err instanceof Error ? err.message : String(err),
    );
  }
}

export async function shareAudioBlob(blob: Blob, fileName: string): Promise<boolean> {
  const safeExt = getExtension(fileName) || 'mp3';
  const safeFileName = `${sanitizeBaseName(stripExtension(fileName))}.${safeExt}`;

  if (isNativePlatform()) {
    try {
      const cachePath = `${CACHE_DIR}/${Date.now()}_${safeFileName}`;
      const uri = await writeBlobChunked(blob, cachePath, Directory.Cache);
      await Share.share({
        title: safeFileName,
        url: uri,
        dialogTitle: 'Audio delen',
      });
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/cancel/i.test(msg)) return false;
      throw new StudioError('SHARE_FAILED', undefined, msg);
    }
  }

  try {
    const file = new File([blob], safeFileName, { type: blob.type || 'audio/mpeg' });
    if (navigator.canShare?.({ files: [file] }) && navigator.share) {
      await navigator.share({ title: safeFileName, files: [file] });
      return true;
    }
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') return false;
  }

  // Fallback to regular download when Web Share API doesn't support files
  await saveBlobToDevice(blob, safeFileName);
  return true;
}
