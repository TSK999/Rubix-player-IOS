import { extractPalette, type RGB } from './colors';
const cache = new Map<string, RGB[]>(),
  pending = new Map<string, Promise<RGB[]>>();
let worker: Worker | null = null,
  sequence = 0;
let generation = 0;
const jobs = new Map<
  number,
  { resolve: (palette: RGB[] | null) => void; timer: ReturnType<typeof setTimeout> }
>();
async function workerPalette(blob: Blob): Promise<RGB[] | null> {
  if (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined') return null;
  if (!worker) {
    worker = new Worker(new URL('./palette.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (event) => {
      const job = jobs.get(event.data.id);
      if (job) {
        clearTimeout(job.timer);
        jobs.delete(event.data.id);
        job.resolve(event.data.palette);
      }
    };
    worker.onerror = () => {
      for (const job of jobs.values()) {
        clearTimeout(job.timer);
        job.resolve(null);
      }
      jobs.clear();
      worker?.terminate();
      worker = null;
    };
  }
  const buffer = await blob.arrayBuffer(),
    id = ++sequence;
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      jobs.delete(id);
      resolve(null);
    }, 5000);
    jobs.set(id, { resolve, timer });
    worker!.postMessage({ id, buffer, mime: blob.type }, [buffer]);
  });
}
async function idlePalette(blob: Blob): Promise<RGB[]> {
  const bitmap = await createImageBitmap(blob, { resizeWidth: 48, resizeHeight: 48 });
  await new Promise<void>((resolve) => {
    if ('requestIdleCallback' in window)
      window.requestIdleCallback(() => resolve(), { timeout: 300 });
    else setTimeout(resolve, 0);
  });
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 48;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) {
    bitmap.close();
    throw new Error('Canvas unavailable');
  }
  context.drawImage(bitmap, 0, 0, 48, 48);
  bitmap.close();
  return extractPalette(context.getImageData(0, 0, 48, 48).data);
}
export function artworkPalette(key: string, url: string): Promise<RGB[]> {
  const saved = cache.get(key);
  if (saved) return Promise.resolve(saved);
  const current = pending.get(key);
  if (current) return current;
  const requestGeneration = generation;
  const request = (async () => {
    try {
      // This URL is the authenticated native loopback bridge, never the Navidrome URL.
      const response = await fetch(url, {
        mode: 'cors',
        credentials: url.startsWith('/') ? 'same-origin' : 'omit',
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) throw new Error('Artwork unavailable');
      const blob = await response.blob();
      if (!blob.type.startsWith('image/') || blob.size > 12 * 1024 * 1024)
        throw new Error('Invalid artwork');
      const palette = (await workerPalette(blob).catch(() => null)) ?? (await idlePalette(blob));
      if (generation === requestGeneration) {
        if (cache.size >= 128) cache.delete(cache.keys().next().value!);
        cache.set(key, palette);
      }
      return palette;
    } catch {
      return [];
    } finally {
      if (generation === requestGeneration) pending.delete(key);
    }
  })();
  pending.set(key, request);
  return request;
}
export function clearPalettes() {
  generation++;
  cache.clear();
  pending.clear();
}
