import { create } from 'zustand';
import { accountKey, offlineSession } from './adapter';
import { records, removeDownload, stored, writeDownload, type DownloadRecord } from './storage';
import { useApp } from '../../stores/app';
import type { Track } from '../../types/music';

interface Downloads {
  items: DownloadRecord[];
  progress: Record<string, number>;
  errors: Record<string, string>;
}
export const useDownloads = create<Downloads>(() => ({ items: [], progress: {}, errors: {} }));
const controllers = new Map<string, AbortController>();
const tasks = new Map<string, Promise<void>>();
export const downloadKey = (id: string, quality: string) =>
  `${accountKey()}:${encodeURIComponent(id)}:${quality}`;
export async function loadDownloads() {
  if (!accountKey()) return;
  useDownloads.setState({ items: await records<DownloadRecord>('tracks', accountKey()) });
}
export function downloaded(track: Track) {
  return useDownloads.getState().items.find((x) => x.track.id === track.id);
}
export function offlineTrackUrl(track: Track): string | undefined {
  const item = downloaded(track);
  return item && navigator.serviceWorker?.controller
    ? `/offline/${encodeURIComponent(item.key)}`
    : undefined;
}
export function offlineCoverUrl(id: string): string | undefined {
  const item = useDownloads.getState().items.find((x) => x.track.coverArt === id && x.hasArtwork);
  return item && navigator.serviceWorker?.controller
    ? `/offline-artwork/${encodeURIComponent(item.key)}`
    : undefined;
}
export function downloadTrack(track: Track): Promise<void> {
  const key = downloadKey(
    track.id,
    useApp.getState().snapshot?.preferences.streamQuality ?? 'original',
  );
  const existing = tasks.get(key);
  if (existing) return existing;
  const task = performDownload(track);
  tasks.set(key, task);
  void task.finally(() => tasks.delete(key)).catch(() => {});
  return task;
}
async function performDownload(track: Track) {
  if (offlineSession() || !navigator.onLine)
    throw Error('Reconnect to Tailscale before downloading.');
  if (!('serviceWorker' in navigator) || !navigator.serviceWorker.controller)
    throw Error('Offline support is starting. Reload once, then download.');
  const quality = useApp.getState().snapshot?.preferences.streamQuality ?? 'original';
  const key = downloadKey(track.id, quality);
  if (controllers.has(key)) return;
  const controller = new AbortController();
  controllers.set(key, controller);
  useDownloads.setState((s) => ({
    progress: { ...s.progress, [key]: 0 },
    errors: { ...s.errors, [key]: '' },
  }));
  const user = accountKey();
  try {
    const response = await fetch(
      `/api/download/${encodeURIComponent(track.id)}?quality=${quality}`,
      { credentials: 'same-origin', redirect: 'error', signal: controller.signal },
    );
    if (!response.ok || !response.body)
      throw Error(
        response.status === 401 ? 'Session expired. Sign in again.' : 'Cannot download this track.',
      );
    const mime = response.headers.get('content-type') ?? '';
    if (!/^audio\/|^application\/octet-stream/i.test(mime))
      throw Error('Server did not return audio.');
    const total = Number(response.headers.get('content-length')) || 0;
    const estimate = await navigator.storage
      ?.estimate?.()
      .catch(() => ({ quota: undefined, usage: undefined }));
    const available = estimate?.quota
      ? Math.max(0, estimate.quota - (estimate.usage ?? 0) - 8 * 1024 * 1024)
      : Infinity;
    const limit = Math.min(384 * 1024 * 1024, available);
    if (total > limit) throw Error('Not enough browser storage for this track.');
    const reader = response.body.getReader(),
      chunks: Uint8Array<ArrayBuffer>[] = [];
    let bytes = 0,
      last = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.length;
      if (bytes > limit) {
        await reader.cancel();
        throw Error('Download exceeds available storage or the 384 MB per-track limit.');
      }
      chunks.push(new Uint8Array(value));
      if (performance.now() - last > 100) {
        last = performance.now();
        useDownloads.setState((s) => ({
          progress: { ...s.progress, [key]: total ? Math.min(0.99, bytes / total) : -bytes },
        }));
      }
    }
    if (!bytes || (total && bytes !== total)) throw Error('Download was interrupted. Try again.');
    if (user !== accountKey() || controller.signal.aborted) throw Error('Download cancelled.');
    const { path: _path, ...safeTrack } = track;
    const record = {
      key,
      namespace: user,
      track: safeTrack,
      quality,
      bytes,
      mime,
      savedAt: Date.now(),
    };
    let artwork: Blob | undefined;
    if (track.coverArt) {
      try {
        const cover = await fetch(`/api/artwork/${encodeURIComponent(track.coverArt)}?size=600`, {
          credentials: 'same-origin',
          signal: controller.signal,
        });
        if (cover.ok && /^image\//.test(cover.headers.get('content-type') ?? '')) {
          const blob = await cover.blob();
          if (blob.size < 4 * 1024 * 1024) artwork = blob;
        }
      } catch {
        /* Downloaded music remains usable without artwork. */
      }
    }
    if (user !== accountKey() || controller.signal.aborted) throw Error('Download cancelled.');
    // Atomic metadata+audio+optional cover commit. Partial requests never become downloads.
    await writeDownload(
      { ...record, hasArtwork: !!artwork },
      new Blob(chunks, { type: mime }),
      artwork,
    );
    await loadDownloads();
  } catch (e) {
    const message = controller.signal.aborted
      ? 'Download cancelled.'
      : e instanceof Error
        ? e.message
        : 'Download failed.';
    useDownloads.setState((s) => ({ errors: { ...s.errors, [key]: message } }));
    throw Error(message);
  } finally {
    controllers.delete(key);
    useDownloads.setState((s) => {
      const progress = { ...s.progress };
      delete progress[key];
      return { progress };
    });
  }
}
export function cancelDownload(id: string) {
  for (const [key, c] of controllers)
    if (
      key === downloadKey(id, useApp.getState().snapshot?.preferences.streamQuality ?? 'original')
    )
      c.abort();
}
export function cancelAllDownloads() {
  for (const c of controllers.values()) c.abort();
}
export async function deleteDownload(item: DownloadRecord) {
  await removeDownload(item.key);
  await loadDownloads();
}
export async function clearDownloads() {
  cancelAllDownloads();
  await Promise.allSettled([...tasks.values()]);
  await loadDownloads();
  for (const item of useDownloads.getState().items) await deleteDownload(item);
}
export async function verifyDownload(track: Track) {
  const item = downloaded(track);
  return item ? !!(await stored<Blob>('audio', item.key)) : false;
}
