import type { Track } from '../../types/music';
export interface DownloadRecord {
  key: string;
  namespace: string;
  track: Track;
  quality: string;
  bytes: number;
  mime: string;
  savedAt: number;
  hasArtwork?: boolean;
}
export interface BackgroundRecord {
  key: string;
  namespace: string;
  blob: Blob;
  poster: Blob;
  name: string;
  animated: boolean;
}
let opening: Promise<IDBDatabase> | undefined;
export function database() {
  return (opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('rubix-mobile-v1', 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore('tracks', { keyPath: 'key' }).createIndex('namespace', 'namespace');
      db.createObjectStore('audio');
      db.createObjectStore('backgrounds', { keyPath: 'key' }).createIndex('namespace', 'namespace');
    };
    request.onsuccess = () => {
      request.result.onversionchange = () => request.result.close();
      resolve(request.result);
    };
    request.onerror = () => {
      opening = undefined;
      reject(Error('Browser storage is unavailable.'));
    };
    request.onblocked = () => reject(Error('Close other Rubix tabs to update storage.'));
  }));
}
export async function stored<T>(store: string, key: IDBValidKey): Promise<T | undefined> {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store),
      r = tx.objectStore(store).get(key);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
export async function records<T>(store: string, namespace: string): Promise<T[]> {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store),
      r = tx.objectStore(store).index('namespace').getAll(namespace);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
export async function writeDownload(record: DownloadRecord, blob: Blob, cover?: Blob) {
  const db = await database();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(['tracks', 'audio'], 'readwrite');
    tx.objectStore('tracks').put(record);
    tx.objectStore('audio').put(blob, record.key);
    if (cover) tx.objectStore('audio').put(cover, record.key + ':cover');
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(Error('Cannot save download. Check available storage.'));
    tx.onabort = () => reject(Error('Download storage was interrupted.'));
  });
}
export async function removeDownload(key: string) {
  const db = await database();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(['tracks', 'audio'], 'readwrite');
    tx.objectStore('tracks').delete(key);
    tx.objectStore('audio').delete(key);
    tx.objectStore('audio').delete(key + ':cover');
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
export async function putBackground(record: BackgroundRecord) {
  const db = await database();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction('backgrounds', 'readwrite');
    tx.objectStore('backgrounds').put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
export async function removeBackground(key: string) {
  const db = await database();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction('backgrounds', 'readwrite');
    tx.objectStore('backgrounds').delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
