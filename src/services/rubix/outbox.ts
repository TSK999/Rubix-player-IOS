import type { ListenRow } from './database.types';
export interface StoredListen {
  key: string;
  event: ListenRow;
  pending: boolean;
  nativeBaseline?: number;
  scrobbleTotal?: number;
}
let open: Promise<IDBDatabase> | undefined;
function database() {
  return (open ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('rubix-connected-v1', 1);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore('events', { keyPath: 'key' });
      store.createIndex('user', 'event.user_id');
    };
    request.onsuccess = () => {
      request.result.onversionchange = () => {
        request.result.close();
        open = undefined;
      };
      resolve(request.result);
    };
    request.onerror = () => {
      open = undefined;
      reject(Error('Listening history storage is unavailable.'));
    };
    request.onblocked = () => reject(Error('Close other Rubix tabs to update listening storage.'));
  }));
}
export async function localListens(user: string): Promise<StoredListen[]> {
  const db = await database();
  return new Promise((resolve, reject) => {
    const request = db.transaction('events').objectStore('events').index('user').getAll(user);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
export async function storeListen(
  event: ListenRow,
  pending = true,
  nativeBaseline?: number,
  scrobbleTotal?: number,
) {
  const db = await database(),
    key = `${event.user_id}:${event.event_id}`;
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction('events', 'readwrite'),
      store = tx.objectStore('events');
    const existing = store.get(key);
    existing.onsuccess = () => {
      const previous = existing.result as StoredListen | undefined;
      const save = () =>
        store.put({
          key,
          event: {
            ...event,
            listened_seconds: Math.max(
              event.listened_seconds,
              previous?.event.listened_seconds ?? 0,
            ),
            scrobble_status:
              previous?.event.scrobble_status === 'submitted' ||
              (previous?.event.scrobble_status === 'uncertain' &&
                event.scrobble_status !== 'submitted')
                ? previous.event.scrobble_status
                : event.scrobble_status,
          },
          pending,
          nativeBaseline,
          scrobbleTotal,
        });
      if (previous) {
        save();
        return;
      }
      const all = store.index('user').getAll(event.user_id);
      all.onsuccess = () => {
        const records = all.result as StoredListen[];
        if (records.length >= 10000) {
          const oldest = records
            .filter((r) => !r.pending)
            .sort((a, b) => a.event.started_at.localeCompare(b.event.started_at))[0];
          if (!oldest) {
            tx.abort();
            return;
          }
          store.delete(oldest.key);
        }
        save();
      };
    };
    tx.oncomplete = () => resolve();
    tx.onabort = tx.onerror = () =>
      reject(Error('Listening outbox is full or unavailable. Reconnect to sync saved events.'));
  });
}
export async function markListenSynced(user: string, id: string, listened: number) {
  const db = await database();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction('events', 'readwrite'),
      store = tx.objectStore('events'),
      request = store.get(`${user}:${id}`);
    request.onsuccess = () => {
      const record = request.result as StoredListen | undefined;
      // Do not mark a newer checkpoint synced when an older network write finishes later.
      if (record && record.event.listened_seconds <= listened)
        store.put({ ...record, pending: false });
    };
    tx.oncomplete = () => resolve();
    tx.onerror = tx.onabort = () => reject(tx.error);
  });
}
export async function eventUUID(user: string, session: string, device: string) {
  const bytes = new Uint8Array(
    await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(
        `${user.toLowerCase()}:${session.toLowerCase()}:${device.toLowerCase()}`,
      ),
    ),
  ).slice(0, 16);
  bytes[6] = (bytes[6] & 15) | 80;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = [...bytes].map((v) => v.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
