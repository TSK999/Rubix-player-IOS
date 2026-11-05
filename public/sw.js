import { blobResponse } from './offline-range.js';
const CACHE = 'rubix-shell-__BUILD__';
const ASSETS = __ASSETS__;
self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(ASSETS)));
});
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys())
        if (name.startsWith('rubix-shell-') && name !== CACHE) await caches.delete(name);
      await self.clients.claim();
    })(),
  );
});
// Updates are activated only after an explicit Reload action, so playback is not interrupted.
self.addEventListener('message', (event) => {
  if (event.data?.type === 'activate-update') self.skipWaiting();
});
function audioBlob(key) {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open('rubix-mobile-v1', 1);
    // A read must not create an empty schema before the app initializes storage.
    r.onupgradeneeded = () => r.transaction.abort();
    r.onsuccess = () => {
      const db = r.result;
      if (!db.objectStoreNames.contains('audio')) {
        db.close();
        resolve(null);
        return;
      }
      const tx = db.transaction('audio'),
        q = tx.objectStore('audio').get(key);
      q.onsuccess = () => resolve(q.result);
      q.onerror = () => reject(q.error);
      tx.oncomplete = () => db.close();
    };
    r.onerror = () => reject(r.error);
  });
}
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin || !['GET', 'HEAD'].includes(event.request.method))
    return;
  if (url.pathname.startsWith('/offline/') || url.pathname.startsWith('/offline-artwork/')) {
    event.respondWith(
      (async () => {
        const art = url.pathname.startsWith('/offline-artwork/');
        let key;
        try {
          key = decodeURIComponent(url.pathname.slice(art ? 17 : 9));
        } catch {
          return new Response('Invalid download', { status: 400 });
        }
        if (!/^[a-f0-9]{64}:/.test(key) || key.length > 1500)
          return new Response('Invalid download', { status: 400 });
        const blob = await audioBlob(key + (art ? ':cover' : ''));
        return blob instanceof Blob
          ? blobResponse(blob, event.request)
          : new Response('Download unavailable. Browser storage may have been cleared.', {
              status: 404,
              headers: { 'Cache-Control': 'no-store' },
            });
      })().catch(() => new Response('Offline storage unavailable', { status: 503 })),
    );
    return;
  }
  // No API, credentials, remote images, or arbitrary music in CacheStorage.
  if (url.pathname.startsWith('/api/') || url.pathname === '/health') return;
  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request).catch(
        async () =>
          (await caches.match('/index.html')) ||
          new Response('Open Rubix online once to install offline support.', { status: 503 }),
      ),
    );
    return;
  }
  if (ASSETS.includes(url.pathname))
    event.respondWith(
      caches
        .open(CACHE)
        .then(async (cache) => (await cache.match(url.pathname)) || fetch(event.request)),
    );
});
