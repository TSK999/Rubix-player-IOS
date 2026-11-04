import { native, queryClient } from '../../services/navidrome/api';
import { useApp } from '../../stores/app';
import { clearPalettes } from '../../services/artwork/palette';

export interface SyncReceipt {
  fresh: boolean;
  syncRevision: number;
  albums: number;
  sourceAlbums: number;
  tracks: number;
  completedAt: number;
}
const active = new Map<string, Promise<void>>();
const applied = new Map<string, { revision: number; work: Promise<void> }>();
const key = (scope: string) => `rubix.desktop.cover-revision.${encodeURIComponent(scope)}`;
export function currentLibraryScope() {
  const server = useApp.getState().snapshot?.server;
  return server ? `${server.url}\n${server.username}` : '';
}
export function libraryQuery(q: { queryKey: readonly unknown[] }) {
  return [
    'albums',
    'album',
    'artists',
    'artist',
    'tracks',
    'search',
    'favorites',
    'playlists',
    'playlist',
    'album-review',
    'desktop-metadata',
  ].includes(String(q.queryKey[0]));
}
function saved(scope: string): { revision: number; artwork: number } | undefined {
  try {
    const v = JSON.parse(localStorage.getItem(key(scope)) || 'null');
    if (v && Number.isSafeInteger(v.artwork) && v.artwork >= 0 && Number.isSafeInteger(v.revision))
      return v;
  } catch {
    /* Optional browser cache only. */
  }
}
export function hydrateArtworkRevision(scope: string) {
  if (!scope) return;
  const value = saved(scope);
  useApp.setState({ artworkRevision: value?.artwork ?? 0 });
}
export function syncInProgress(scope: string) {
  return active.has(`${scope}:false`) || active.has(`${scope}:true`);
}
export function applyLibraryRevision(
  scope: string,
  revision: number,
  force = false,
): Promise<void> {
  if (!scope || currentLibraryScope() !== scope) return Promise.resolve();
  const old = applied.get(scope);
  if (old && (old.revision > revision || (old.revision === revision && !force))) return old.work;
  const work = (async () => {
    await queryClient.cancelQueries({ predicate: libraryQuery });
    if (currentLibraryScope() !== scope) return;
    if ((applied.get(scope)?.revision ?? revision) > revision) return;
    clearPalettes();
    const artwork = Math.max(Date.now(), useApp.getState().artworkRevision + 1);
    try {
      localStorage.setItem(key(scope), JSON.stringify({ revision, artwork }));
    } catch {
      /* Sync still succeeds without localStorage. */
    }
    useApp.setState({ artworkRevision: artwork });
    await queryClient.invalidateQueries({ predicate: libraryQuery });
  })();
  applied.set(scope, { revision, work });
  return work;
}
export function observeLibraryRevision(scope: string, revision: number) {
  if (!revision || syncInProgress(scope)) return;
  if (!applied.has(scope) && saved(scope)?.revision === revision) {
    applied.set(scope, { revision, work: Promise.resolve() });
    void queryClient.invalidateQueries({
      predicate: (q) => libraryQuery(q) && q.state.status === 'error',
    });
    return;
  }
  void applyLibraryRevision(scope, revision);
}
function synchronize(clearCache: boolean): Promise<void> {
  const scope = currentLibraryScope();
  if (!scope) return Promise.reject(new Error('Connect to Navidrome before synchronizing.'));
  const id = `${scope}:${clearCache}`;
  const previous = active.get(id);
  if (previous) return previous;
  const work = (async () => {
    await queryClient.cancelQueries({ predicate: libraryQuery });
    const request = native<SyncReceipt>('library_sync', { clearCache });
    void queryClient.invalidateQueries({ queryKey: ['desktop-library', scope] });
    const receipt = await request;
    if (!receipt?.fresh || !Number.isSafeInteger(receipt.syncRevision) || receipt.syncRevision < 1)
      throw new Error(
        'Navidrome synchronization did not complete. The cached library was retained.',
      );
    if (currentLibraryScope() !== scope)
      throw new Error('The active library changed during synchronization.');
    await applyLibraryRevision(scope, receipt.syncRevision, true);
    await queryClient.invalidateQueries({ queryKey: ['desktop-library', scope] });
    if (import.meta.env.DEV)
      console.debug('[rubix-library] synchronized', {
        revision: receipt.syncRevision,
        albums: receipt.albums,
        tracks: receipt.tracks,
        cleared: clearCache,
      });
  })().finally(() => {
    if (active.get(id) === work) active.delete(id);
  });
  active.set(id, work);
  return work;
}
export const refreshLibrary = () => synchronize(false);
export const clearLibraryCache = () => synchronize(true);
