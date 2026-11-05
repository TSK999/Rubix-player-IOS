import { QueryClient } from '@tanstack/react-query';
import type { Album, AlbumSort, Artist, Playlist, SearchResults, Track } from '../../types/music';
import type { Preferences, Snapshot } from '../../types/app';
import type { DeliveryInfo } from '../../types/audio';
import type { MetadataExport } from '../../types/metadata';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 60_000, retry: 1, refetchOnWindowFocus: false, gcTime: 30 * 60_000 },
    mutations: { retry: false },
  },
});

export const desktopAvailable = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

export function native<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  if (import.meta.env.VITE_PLATFORM === 'ios')
    return import('../../platforms/ios/adapter').then((ios) => ios.iosCommand<T>(command, args));
  if (import.meta.env.VITE_PLATFORM === 'web')
    return import('../../platforms/web/adapter').then((web) => web.webCommand<T>(command, args));
  if (!desktopAvailable)
    return Promise.reject(new Error('Open the desktop app or the production mobile web server.'));
  return import('@tauri-apps/api/core')
    .then(({ invoke }) => invoke<T>(command, args))
    .catch((error: unknown) => {
      throw new Error(
        typeof error === 'string' ? error : 'The desktop operation failed. Try again.',
      );
    });
}

type Params = Record<string, string | number | boolean | (string | number)[] | undefined>;
export interface ApiOptions {
  startup?: boolean;
}
export async function api<T>(
  endpoint: string,
  values: Params = {},
  options: ApiOptions = {},
): Promise<T> {
  const params: [string, string][] = [];
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined)
      for (const item of Array.isArray(value) ? value : [value]) params.push([key, String(item)]);
  }
  return native<T>('api_call', { endpoint, params, ...(options.startup ? { startup: true } : {}) });
}

export const connection = {
  bootstrap: () => native<Snapshot>('bootstrap'),
  connect: (url: string, username: string, password: string) =>
    native<Snapshot>('connect_server', { url, username, password }),
  reconnect: () => native<Snapshot>('reconnect_server'),
  disconnect: () => native<void>('disconnect_server'),
  savePreferences: (preferences: Preferences) => native<void>('save_preferences', { preferences }),
  clearCache: () => native<void>('clear_cache'),
};

export const library = {
  async song(id: string) {
    return (await api<{ song: Track }>('getSong', { id })).song;
  },
  deliveryInfo: (id: string, quality: string) =>
    native<DeliveryInfo | null>('delivery_info', { id, quality }),
  exportMetadata: (payload: MetadataExport) => native<boolean>('export_metadata', { payload }),
  async albums(type: AlbumSort = 'newest', offset = 0, size = 60, options?: ApiOptions) {
    const data = await api<{ albumList2?: { album?: Album[] } }>(
      'getAlbumList2',
      {
        type,
        offset,
        size,
        ...(type === 'byYear' ? { fromYear: new Date().getFullYear() + 1, toYear: 0 } : {}),
      },
      options,
    );
    return data.albumList2?.album ?? [];
  },
  async album(id: string) {
    return (await api<{ album: Album }>('getAlbum', { id })).album;
  },
  async artists() {
    const data = await api<{ artists?: { index?: { artist?: Artist[] }[] } }>('getArtists');
    return data.artists?.index?.flatMap((index) => index.artist ?? []) ?? [];
  },
  async artist(id: string) {
    return (await api<{ artist: Artist }>('getArtist', { id })).artist;
  },
  async playlists() {
    return (
      (await api<{ playlists?: { playlist?: Playlist[] } }>('getPlaylists')).playlists?.playlist ??
      []
    );
  },
  async playlist(id: string) {
    return (await api<{ playlist: Playlist }>('getPlaylist', { id })).playlist;
  },
  async search(query: string, songOffset = 0, songCount = 100): Promise<SearchResults> {
    const data = await api<{ searchResult3?: Partial<SearchResults> }>('search3', {
      query,
      artistCount: query ? 12 : 0,
      albumCount: query ? 24 : 0,
      songCount,
      songOffset,
    });
    return {
      artist: data.searchResult3?.artist ?? [],
      album: data.searchResult3?.album ?? [],
      song: data.searchResult3?.song ?? [],
    };
  },
  async favorites(options?: ApiOptions): Promise<SearchResults> {
    const data = await api<{ starred2?: Partial<SearchResults> }>('getStarred2', {}, options);
    return {
      artist: data.starred2?.artist ?? [],
      album: data.starred2?.album ?? [],
      song: data.starred2?.song ?? [],
    };
  },
  async favorite(id: string, kind: 'track' | 'album' | 'artist', starred: boolean) {
    await api(starred ? 'unstar' : 'star', { [kind === 'track' ? 'id' : `${kind}Id`]: id });
  },
  async createPlaylist(name: string, songId: string[] = []) {
    return (await api<{ playlist?: Playlist }>('createPlaylist', { name, songId })).playlist;
  },
  async updatePlaylist(
    id: string,
    options: { name?: string; songIdToAdd?: string[]; songIndexToRemove?: number[] },
  ) {
    await api('updatePlaylist', { playlistId: id, ...options });
  },
  async scrobble(track: Track, submission: boolean, time = Date.now()) {
    await api('scrobble', { id: track.id, submission, time });
  },
};
