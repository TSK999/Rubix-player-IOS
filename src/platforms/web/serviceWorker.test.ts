import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { writeDownload } from './storage';
// Execute the shipped worker's handlers against IndexedDB and real Response/Blob.
// This verifies offline routing without claiming a browser/device run.
const source = readFileSync('public/sw.js', 'utf8')
  .replace(/^import[^\r\n]*\r?\n/, '')
  .replace('__BUILD__', 'test')
  .replace('__ASSETS__', JSON.stringify(['/index.html', '/assets/app.js']));
async function worker() {
  const range = await import('../../../public/offline-range.js');
  const handlers = new Map<string, (event: unknown) => void>();
  const fetcher = vi.fn(async () => {
    throw Error('Network disconnected');
  });
  const cache = { match: vi.fn(async () => undefined) };
  const scope = {
    location: { origin: 'https://rubix.test' },
    addEventListener: (type: string, handler: (event: unknown) => void) =>
      handlers.set(type, handler),
  };
  new Function(
    'self',
    'indexedDB',
    'Blob',
    'Response',
    'URL',
    'blobResponse',
    'caches',
    'fetch',
    source,
  )(
    scope,
    indexedDB,
    Blob,
    Response,
    URL,
    range.blobResponse,
    { open: async () => cache },
    fetcher,
  );
  return {
    fetcher,
    cache,
    async request(path: string, headers: Record<string, string> = {}) {
      let response: Promise<Response> | undefined;
      handlers.get('fetch')!({
        request: new Request('https://rubix.test' + path, { headers }),
        respondWith: (r: Promise<Response>) => (response = r),
      });
      return response ? await response : undefined;
    },
  };
}
it('serves exact stored MP3 bytes and seek ranges with the network disconnected', async () => {
  const key = 'a'.repeat(64) + ':song:original',
    bytes = readFileSync('e2e/fixtures/tone.mp3');
  await writeDownload(
    {
      key,
      namespace: 'a'.repeat(64),
      track: { id: 'song', title: 'Stored test tone' },
      quality: 'original',
      bytes: bytes.length,
      mime: 'audio/mpeg',
      savedAt: 1,
    },
    new Blob([bytes], { type: 'audio/mpeg' }),
  );
  const sw = await worker(),
    response = await sw.request('/offline/' + encodeURIComponent(key), { Range: 'bytes=100-199' });
  expect(response!.status).toBe(206);
  expect(new Uint8Array(await response!.arrayBuffer())).toEqual(
    new Uint8Array(bytes.subarray(100, 200)),
  );
  expect(sw.fetcher).not.toHaveBeenCalled();
});
it('reports an evicted download clearly and never caches API or authenticated media', async () => {
  const sw = await worker();
  const response = await sw.request(
    '/offline/' + encodeURIComponent('a'.repeat(64) + ':missing:original'),
  );
  expect(response!.status).toBe(404);
  expect(await response!.text()).toContain('Browser storage may have been cleared');
  for (const path of ['/api/auth/session', '/api/stream/song', '/api/artwork/art', '/health'])
    expect(await sw.request(path)).toBeUndefined();
  expect(sw.cache.match).not.toHaveBeenCalled();
  expect(sw.fetcher).not.toHaveBeenCalled();
});
