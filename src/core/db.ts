import type { PlaylistRecord, TrackRecord } from './types';
import { StudioError } from './errors';
import { newId } from './format';

const DB_NAME = 'eddiecool-audio-studio';
const DB_VERSION = 1;

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('tracks')) {
        const store = db.createObjectStore('tracks', { keyPath: 'id' });
        store.createIndex('addedAt', 'addedAt', { unique: false });
        store.createIndex('fingerprint', 'fingerprint', { unique: false });
      }
      if (!db.objectStoreNames.contains('audio')) {
        db.createObjectStore('audio', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('playlists')) {
        db.createObjectStore('playlists', { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      dbPromise = null;
      reject(req.error ?? new Error('Kon IndexedDB niet openen'));
    };
  });
  return dbPromise;
}

function wrapTx<T>(tx: IDBTransaction, getResult: () => T): Promise<T> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve(getResult());
    tx.onerror = () => {
      const err = tx.error;
      if (err && err.name === 'QuotaExceededError') {
        reject(new StudioError('QUOTA_EXCEEDED', undefined, err.message));
      } else {
        reject(err ?? new Error('IndexedDB transactie mislukt'));
      }
    };
    tx.onabort = () => {
      const err = tx.error;
      if (err && err.name === 'QuotaExceededError') {
        reject(new StudioError('QUOTA_EXCEEDED', undefined, err.message));
      } else {
        reject(err ?? new Error('IndexedDB transactie afgebroken'));
      }
    };
  });
}

function reqPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (navigator.storage?.persist) {
      return await navigator.storage.persist();
    }
  } catch {
    // ignore
  }
  return false;
}

export interface StorageInfo {
  usage: number;
  quota: number;
  ratio: number;
}

export async function getStorageEstimate(): Promise<StorageInfo> {
  try {
    if (navigator.storage?.estimate) {
      const est = await navigator.storage.estimate();
      const usage = est.usage ?? 0;
      const quota = est.quota ?? 0;
      return {
        usage,
        quota,
        ratio: quota > 0 ? usage / quota : 0,
      };
    }
  } catch {
    // ignore
  }
  return { usage: 0, quota: 0, ratio: 0 };
}

export async function assertSpaceFor(bytesNeeded: number): Promise<void> {
  const est = await getStorageEstimate();
  if (est.quota <= 0) return;
  const remaining = est.quota - est.usage;
  if (bytesNeeded * 1.1 > remaining) {
    throw new StudioError(
      'QUOTA_EXCEEDED',
      'Er is niet genoeg vrije opslagruimte voor dit audiobestand.',
    );
  }
}

export async function getAllTracks(): Promise<TrackRecord[]> {
  const db = await openDb();
  const tx = db.transaction('tracks', 'readonly');
  const tracks = await reqPromise(tx.objectStore('tracks').getAll() as IDBRequest<TrackRecord[]>);
  return tracks.sort((a, b) => b.addedAt - a.addedAt);
}

export async function getTrack(id: string): Promise<TrackRecord | null> {
  const db = await openDb();
  const tx = db.transaction('tracks', 'readonly');
  const track = await reqPromise(tx.objectStore('tracks').get(id) as IDBRequest<TrackRecord | undefined>);
  return track ?? null;
}

export async function findTrackByFingerprint(fingerprint: string): Promise<TrackRecord | null> {
  const db = await openDb();
  const tx = db.transaction('tracks', 'readonly');
  const idx = tx.objectStore('tracks').index('fingerprint');
  const found = await reqPromise(idx.get(fingerprint) as IDBRequest<TrackRecord | undefined>);
  return found ?? null;
}

export async function getTrackAudio(id: string): Promise<Blob | null> {
  const db = await openDb();
  const tx = db.transaction('audio', 'readonly');
  const rec = await reqPromise(
    tx.objectStore('audio').get(id) as IDBRequest<{ id: string; blob: Blob } | undefined>,
  );
  return rec?.blob ?? null;
}

export async function saveTrack(track: TrackRecord, audioBlob: Blob): Promise<void> {
  await assertSpaceFor(audioBlob.size);
  const db = await openDb();
  const tx = db.transaction(['tracks', 'audio'], 'readwrite');
  tx.objectStore('tracks').put(track);
  tx.objectStore('audio').put({ id: track.id, blob: audioBlob });
  await wrapTx(tx, () => undefined);
}

export async function updateTrack(track: TrackRecord): Promise<void> {
  const db = await openDb();
  const tx = db.transaction('tracks', 'readwrite');
  tx.objectStore('tracks').put(track);
  await wrapTx(tx, () => undefined);
}

export async function deleteTrack(id: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(['tracks', 'audio', 'playlists'], 'readwrite');
  tx.objectStore('tracks').delete(id);
  tx.objectStore('audio').delete(id);

  const plStore = tx.objectStore('playlists');
  const playlists = await reqPromise(plStore.getAll() as IDBRequest<PlaylistRecord[]>);
  for (const pl of playlists) {
    if (pl.trackIds.includes(id)) {
      pl.trackIds = pl.trackIds.filter((tid) => tid !== id);
      pl.updatedAt = Date.now();
      plStore.put(pl);
    }
  }
  await wrapTx(tx, () => undefined);
}

export async function getAllPlaylists(): Promise<PlaylistRecord[]> {
  const db = await openDb();
  const tx = db.transaction('playlists', 'readonly');
  const list = await reqPromise(tx.objectStore('playlists').getAll() as IDBRequest<PlaylistRecord[]>);
  return list.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function createPlaylist(name: string, trackIds: string[] = []): Promise<PlaylistRecord> {
  const now = Date.now();
  const pl: PlaylistRecord = {
    id: newId(),
    name: name.trim() || 'Nieuwe afspeellijst',
    trackIds: [...trackIds],
    createdAt: now,
    updatedAt: now,
  };
  const db = await openDb();
  const tx = db.transaction('playlists', 'readwrite');
  tx.objectStore('playlists').put(pl);
  await wrapTx(tx, () => undefined);
  return pl;
}

export async function updatePlaylist(pl: PlaylistRecord): Promise<void> {
  pl.updatedAt = Date.now();
  const db = await openDb();
  const tx = db.transaction('playlists', 'readwrite');
  tx.objectStore('playlists').put(pl);
  await wrapTx(tx, () => undefined);
}

export async function deletePlaylist(id: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction('playlists', 'readwrite');
  tx.objectStore('playlists').delete(id);
  await wrapTx(tx, () => undefined);
}
