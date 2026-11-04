import {
  hydrateArtworkRevision,
  observeLibraryRevision,
  libraryQuery,
  syncInProgress,
} from './synchronization';
import { useEffect, useLayoutEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { convertFileSrc } from '@tauri-apps/api/core';
import { native, queryClient } from '../../services/navidrome/api';
import { useApp } from '../../stores/app';
import { currentTrack, usePlayback } from '../../stores/playback';
import type { Album, Track } from '../../types/music';

export interface Source {
  provider: string;
  url: string;
  fetchedAt: number;
  cacheState?: string;
}
export interface Metadata {
  state: string;
  confidence?: string;
  biography?: string;
  biographyProvider?: string;
  background?: string;
  portrait?: string;
  banner?: string;
  logo?: string;
  musicBrainzId?: string;
  musicBrainz?: {
    name?: string;
    type?: string;
    country?: string;
    disambiguation?: string;
    aliases?: { name: string }[];
    genres?: { name: string }[];
    tags?: { name: string }[];
    relations?: { type: string; artist?: { id: string; name: string } }[];
  };
  release?: {
    date?: string;
    country?: string;
    status?: string;
    'release-group'?: { id: string; 'primary-type'?: string; 'secondary-types'?: string[] };
  };
  verifiedReleaseId?: string;
  sources: Source[];
  warnings?: string[];
}
export interface LogicalAlbum extends Album {
  logicalAlbumId?: string;
  sourceAlbumIds?: string[];
  albumArtist?: string;
  releaseType?: string;
}
export interface DesktopTrack extends Track {
  playCount?: number;
}
export interface Progress {
  running: boolean;
  operation: string;
  completed: number;
  total: number;
  error?: string;
  finishedAt: number;
}
export interface LibraryStatus {
  cachedAvailable: boolean;
  albumCount: number;
  sourceAlbumCount: number;
  trackCount: number;
  refreshedAt: number;
  syncRevision?: number;
  reviewCount: number;
  canUndo: boolean;
  scan: Progress;
  job: Progress;
  cache: { bytes: number; files: number; limit: number };
  automatic: boolean;
  keys: { audiodb: boolean; fanart: boolean };
}
export interface LyricLine {
  time: number;
  text: string;
  words?: { time: number; end?: number; text: string }[];
}
export interface Lyrics {
  recordingKey: string;
  state: 'synchronized' | 'plain' | 'instrumental' | 'unavailable' | 'disabled';
  lines: LyricLine[];
  plain: string;
  source?: Source;
  cacheState: string;
  warning?: string;
  offset: number;
}
export interface Review {
  matches: { title: string; logicalAlbumIds: string[]; reason: string }[];
  albums: LogicalAlbum[];
  canUndo: boolean;
}
export const desktopLibrary = {
  status: () => native<LibraryStatus>('library_status'),
  metadata: (kind: 'artist' | 'album', id: string, refresh = false) =>
    native<Metadata>('library_metadata', { kind, id, refresh }),
  lyrics: (id: string, duration: number, refresh = false) =>
    native<Lyrics>('lyrics_get', { id, duration, refresh }),
  configure: (patch: { automatic?: boolean; recordingKey?: string; offset?: number }) =>
    native<void>('library_configure', patch),
  manage: (action: string, kind?: string, confirmed?: boolean) =>
    native<void>('library_manage', { action, kind, confirmed }),
  review: (action?: 'merge' | 'split' | 'undo', ids?: string[]) =>
    native<Review>('library_review', { action, ids }),
  key: (provider: string, value: string) =>
    native<void>('library_provider_key', { provider, value }),
};
export function useLibraryScope() {
  return useApp((s) =>
    s.snapshot?.server ? `${s.snapshot.server.url}\n${s.snapshot.server.username}` : '',
  );
}
export function useLibraryStatus() {
  const scope = useLibraryScope();
  const booting = useApp((s) => s.booting),
    visible = useApp((s) => s.windowVisible);
  return useQuery({
    queryKey: ['desktop-library', scope],
    queryFn: desktopLibrary.status,
    enabled: !booting && !!scope,
    staleTime: 1000,
    refetchInterval: visible ? 2500 : false,
    retry: false,
  });
}
export function useMetadata(kind: 'artist' | 'album', id: string) {
  const scope = useLibraryScope();
  return useQuery({
    queryKey: ['desktop-metadata', scope, kind, id],
    queryFn: async ({ signal }) => {
      const value = await desktopLibrary.metadata(kind, id);
      if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
      return value;
    },
    enabled: !!scope && !!id,
    staleTime: 10 * 60_000,
    retry: false,
  });
}
export function useLyrics() {
  const scope = useLibraryScope(),
    track = usePlayback(currentTrack);
  const duration = usePlayback((s) =>
    s.duration > 0 ? s.duration : (currentTrack(s)?.duration ?? 0),
  );
  const seconds = Math.round(duration);
  return useQuery({
    queryKey: ['desktop-lyrics', scope, track?.id, seconds],
    queryFn: async ({ signal }) => {
      const result = await desktopLibrary.lyrics(track!.id, seconds);
      if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
      return result;
    },
    enabled: !!scope && !!track && seconds >= 1 && seconds <= 3600,
    staleTime: 10 * 60_000,
    retry: false,
  });
}
export function activeLyric(lines: LyricLine[], sourceTime: number, offset: number) {
  const time = sourceTime - offset;
  let lo = 0,
    hi = lines.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (lines[mid].time <= time) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}
export function artworkSource(path?: string) {
  if (!path) return undefined;
  // The backend only returns a cached local image, scoped by Tauri's asset protocol.
  return convertFileSrc(path);
}
export function DesktopLibraryRuntime() {
  useLyrics(); // React Query deduplicates this prefetch with the visible lyrics panel.
  const status = useLibraryStatus();
  const scope = useLibraryScope();
  useLayoutEffect(() => {
    hydrateArtworkRevision(scope);
  }, [scope]);
  const previous = useRef<number | undefined>(undefined);
  useEffect(() => {
    const revision = status.data?.syncRevision ?? 0;
    if (revision) observeLibraryRevision(scope, revision);
    const current = status.data?.refreshedAt;
    if (current && current !== previous.current && !syncInProgress(scope)) {
      const changed = previous.current !== undefined;
      void queryClient.invalidateQueries({
        predicate: (q) => libraryQuery(q) && (changed || q.state.status === 'error'),
      });
    }
    previous.current = current;
  }, [status.data?.refreshedAt, status.data?.syncRevision, scope]);
  return null;
}
