// @vitest-environment jsdom
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { useApp, coverUrl } from '../src/stores/app';
import { usePlayback } from '../src/stores/playback';
import { queryClient } from '../src/services/navidrome/api';
import { webDefaults } from '../src/platforms/web/preferences';
import {
  refreshLibrary,
  clearLibraryCache,
  currentLibraryScope,
  hydrateArtworkRevision,
  applyLibraryRevision,
} from '../src/platforms/desktop/synchronization';

const mock = vi.hoisted(() => ({ native: vi.fn(), palettes: vi.fn() }));
vi.mock('../src/services/navidrome/api', async (original) => ({
  ...(await original<typeof import('../src/services/navidrome/api')>()),
  native: mock.native,
}));
vi.mock('../src/services/artwork/palette', () => ({ clearPalettes: mock.palettes }));
let account = 0;
const receipt = (syncRevision = 1) => ({
  fresh: true,
  syncRevision,
  albums: 4,
  sourceAlbums: 4,
  tracks: 4,
  completedAt: 1700000000,
});
function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((a, b) => {
    resolve = a;
    reject = b;
  });
  return { promise, resolve, reject };
}
beforeEach(() => {
  vi.clearAllMocks();
  queryClient.clear();
  localStorage.clear();
  useApp.setState({
    snapshot: {
      connected: true,
      server: { url: 'http://fixture:4533/', username: `listener-${++account}` },
      preferences: webDefaults(),
      version: '0.4.1',
      mediaBaseUrl: 'http://127.0.0.1:9000/cap',
      restoreError: null,
    },
    artworkRevision: 0,
  });
  const track = {
    id: 'original-id',
    title: 'Same title',
    artist: 'Frozy',
    album: 'kompa pasión',
    duration: 180,
  };
  usePlayback.setState({
    queue: [{ key: 'keep-queue-entry', track }],
    index: 0,
    status: 'playing',
    time: 42,
    recent: [track],
  });
  mock.native.mockResolvedValue(receipt());
});
afterEach(() => {
  queryClient.clear();
  vi.restoreAllMocks();
});
it('waits for a committed fresh index before invalidating library views and artwork', async () => {
  const pending = deferred<ReturnType<typeof receipt>>();
  mock.native.mockReturnValue(pending.promise);
  const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
  for (const key of ['albums', 'tracks', 'search', 'favorites', 'playlist'])
    queryClient.setQueryData([key, 'fixture'], ['old']);
  const sync = refreshLibrary();
  await vi.waitFor(() =>
    expect(mock.native).toHaveBeenCalledWith('library_sync', { clearCache: false }),
  );
  expect(mock.palettes).not.toHaveBeenCalled();
  expect(useApp.getState().artworkRevision).toBe(0);
  expect(invalidate.mock.calls.every(([v]) => v?.queryKey?.[0] === 'desktop-library')).toBe(true);
  pending.resolve(receipt());
  await sync;
  for (const key of ['albums', 'tracks', 'search', 'favorites', 'playlist'])
    expect(queryClient.getQueryState([key, 'fixture'])?.isInvalidated).toBe(true);
  expect(mock.palettes).toHaveBeenCalledTimes(1);
  expect(useApp.getState().artworkRevision).toBeGreaterThan(0);
});
it('coalesces simultaneous refresh requests into one native synchronization', async () => {
  const pending = deferred<ReturnType<typeof receipt>>();
  mock.native.mockReturnValue(pending.promise);
  const one = refreshLibrary(),
    two = refreshLibrary();
  expect(one).toBe(two);
  await vi.waitFor(() => expect(mock.native).toHaveBeenCalledTimes(1));
  pending.resolve(receipt());
  await Promise.all([one, two]);
});
it('clears library caches while preserving the playing queue, history and preferences', async () => {
  const playback = structuredClone(usePlayback.getState());
  const settings = structuredClone(useApp.getState().snapshot!.preferences);
  await clearLibraryCache();
  expect(mock.native).toHaveBeenCalledWith('library_sync', { clearCache: true });
  expect(usePlayback.getState()).toEqual(playback);
  expect(useApp.getState().snapshot!.preferences).toEqual(settings);
});
it('reports cache errors without a false success and allows recovery with another refresh', async () => {
  mock.native.mockRejectedValueOnce(
    new Error('Cannot clear artwork cache: locked file (os error 32)'),
  );
  await expect(clearLibraryCache()).rejects.toThrow('locked file');
  expect(mock.palettes).not.toHaveBeenCalled();
  expect(usePlayback.getState().queue[0].key).toBe('keep-queue-entry');
  await refreshLibrary();
  expect(mock.palettes).toHaveBeenCalledTimes(1);
});
it('rejects cached or incomplete synchronization receipts', async () => {
  mock.native.mockResolvedValueOnce({ ...receipt(), fresh: false });
  await expect(refreshLibrary()).rejects.toThrow('did not complete');
  expect(useApp.getState().artworkRevision).toBe(0);
});
it('cancels a stale library request so its late response cannot overwrite fresh results', async () => {
  const old = deferred<string[]>();
  const request = queryClient
    .fetchQuery({ queryKey: ['albums', 'newest'], queryFn: () => old.promise })
    .catch(() => {});
  await refreshLibrary();
  queryClient.setQueryData(['albums', 'newest'], ['kompa pasión', 'Kompa (Rarin Version)']);
  old.resolve(['Older album']);
  await request;
  expect(queryClient.getQueryData(['albums', 'newest'])).toEqual([
    'kompa pasión',
    'Kompa (Rarin Version)',
  ]);
});
it('updates cover URLs for changed embedded artwork and restores the revision on restart', async () => {
  const old = coverUrl('cover-pink');
  await refreshLibrary();
  const updated = coverUrl('cover-pink');
  expect(updated).not.toBe(old);
  expect(coverUrl('cover-blue')).not.toBe(updated);
  useApp.setState({ artworkRevision: 0 });
  hydrateArtworkRevision(currentLibraryScope());
  expect(coverUrl('cover-pink')).toBe(updated);
  const revision = useApp.getState().artworkRevision;
  await applyLibraryRevision(currentLibraryScope(), 0);
  expect(useApp.getState().artworkRevision).toBe(revision);
  await applyLibraryRevision(currentLibraryScope(), 0, true);
  expect(useApp.getState().artworkRevision).toBe(revision);
});
it('does not apply a completed response to a different active account', async () => {
  const pending = deferred<ReturnType<typeof receipt>>();
  mock.native.mockReturnValue(pending.promise);
  const sync = refreshLibrary();
  await vi.waitFor(() => expect(mock.native).toHaveBeenCalled());
  useApp.setState({
    snapshot: {
      ...useApp.getState().snapshot!,
      server: { url: 'https://another/', username: 'another' },
    },
  });
  pending.resolve(receipt());
  await expect(sync).rejects.toThrow('active library changed');
  expect(useApp.getState().artworkRevision).toBe(0);
});
