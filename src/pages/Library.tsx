import { useState } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { ChevronRight, Grid2X2, Heart, List, Play, Plus, Search, Shuffle } from 'lucide-react';
import { library, queryClient } from '../services/navidrome/api';
import { useApp, messageOf } from '../stores/app';
import { usePlayback } from '../stores/playback';
import { useDialogs } from '../stores/dialogs';
import type { Album, AlbumSort } from '../types/music';
import { useDebounce } from '../hooks/useDebounce';
import { player } from '../services/playback/engine';
import { AlbumGrid } from '../components/AlbumCard';
import { TrackTable } from '../components/TrackTable';
import {
  Artwork,
  Empty,
  ErrorState,
  formatDuration,
  IconButton,
  Loading,
  SkeletonAlbums,
} from '../components/ui';

function Section({
  title,
  albums,
  page = 'albums',
}: {
  title: string;
  albums: Album[];
  page?: 'albums' | 'recent' | 'favorites';
}) {
  const navigate = useApp((state) => state.navigate);
  if (!albums.length) return null;
  return (
    <section className="library-section" aria-label={title}>
      <div className="section-heading">
        <h2>{title}</h2>
        <button className="quiet-button" onClick={() => navigate({ page })}>
          View all
          <ChevronRight size={14} />
        </button>
      </div>
      <AlbumGrid albums={albums} />
    </section>
  );
}

export function Home() {
  const recent = usePlayback((state) => state.recent);
  const newest = useQuery({
    queryKey: ['albums', 'home-newest'],
    queryFn: () => library.albums('newest', 0, 6),
  });
  const frequent = useQuery({
    queryKey: ['albums', 'home-frequent'],
    queryFn: () => library.albums('frequent', 0, 6),
  });
  const favorites = useQuery({ queryKey: ['favorites'], queryFn: () => library.favorites() });
  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">Library</p>
          <h1>Home</h1>
        </div>
        <span className="library-source">NAVIDROME</span>
      </div>
      {newest.isPending ? (
        <SkeletonAlbums />
      ) : newest.isError ? (
        <ErrorState error={newest.error} retry={() => void newest.refetch()} />
      ) : newest.data.length ? (
        <Section title="Recently added" albums={newest.data} page="recent" />
      ) : (
        <Empty title="No albums found">Add music to Navidrome and refresh the library.</Empty>
      )}
      {recent.length > 0 && (
        <section className="library-section">
          <div className="section-heading">
            <h2>Recently played</h2>
            <span className="muted small">On this device</span>
          </div>
          <TrackTable tracks={recent.slice(0, 6)} short />
        </section>
      )}
      {frequent.isError ? (
        <ErrorState error={frequent.error} retry={() => void frequent.refetch()} />
      ) : (
        frequent.data && <Section title="Frequently played" albums={frequent.data} />
      )}
      {favorites.data && (
        <Section
          title="Favorite albums"
          albums={favorites.data.album.slice(0, 6)}
          page="favorites"
        />
      )}
    </>
  );
}

export function Albums({ recentlyAdded = false }: { recentlyAdded?: boolean }) {
  const [sort, setSort] = useState<AlbumSort>(recentlyAdded ? 'newest' : 'alphabeticalByName');
  const [compact, setCompact] = useState(false);
  const query = useInfiniteQuery({
    queryKey: ['albums', sort],
    queryFn: ({ pageParam }) => library.albums(sort, pageParam, 60),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => (last.length === 60 ? pages.length * 60 : undefined),
  });
  const albums = query.data?.pages.flat() ?? [];
  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">Library</p>
          <h1>{recentlyAdded ? 'Recently Added' : 'Albums'}</h1>
        </div>
        <div className="view-tools">
          <select
            aria-label="Sort albums"
            value={sort}
            onChange={(event) => setSort(event.target.value as AlbumSort)}
          >
            <option value="alphabeticalByName">Album title</option>
            <option value="alphabeticalByArtist">Artist</option>
            <option value="byYear">Release year</option>
            <option value="newest">Date added</option>
            <option value="frequent">Play count</option>
          </select>
          <div className="segmented">
            <IconButton label="Grid view" active={!compact} onClick={() => setCompact(false)}>
              <Grid2X2 size={16} />
            </IconButton>
            <IconButton label="Compact list view" active={compact} onClick={() => setCompact(true)}>
              <List size={17} />
            </IconButton>
          </div>
        </div>
      </div>
      {query.isPending ? (
        <SkeletonAlbums />
      ) : query.isError ? (
        <ErrorState error={query.error} retry={() => void query.refetch()} />
      ) : !albums.length ? (
        <Empty title="No albums found" />
      ) : (
        <>
          <AlbumGrid albums={albums} compact={compact} />
          <div className="load-more">
            <span>{albums.length.toLocaleString()} albums loaded</span>
            {query.hasNextPage && (
              <button
                className="button secondary"
                disabled={query.isFetchingNextPage}
                onClick={() => void query.fetchNextPage()}
              >
                {query.isFetchingNextPage ? 'Loading…' : 'Load more albums'}
              </button>
            )}
          </div>
        </>
      )}
    </>
  );
}

export function AlbumDetail({ id }: { id: string }) {
  const query = useQuery({ queryKey: ['album', id], queryFn: () => library.album(id) });
  const navigate = useApp((state) => state.navigate);
  if (query.isPending) return <Loading label="Loading album…" />;
  if (query.isError) return <ErrorState error={query.error} retry={() => void query.refetch()} />;
  const album = query.data;
  return (
    <>
      <div className="detail-header">
        <Artwork id={album.coverArt} eager />
        <div className="detail-info">
          <p className="eyebrow">Album</p>
          <h1>{album.name}</h1>
          <button
            className="text-link detail-artist"
            onClick={() => album.artistId && navigate({ page: 'artist', id: album.artistId })}
          >
            {album.artist || 'Unknown artist'}
          </button>
          <p className="metadata">
            {[
              album.year,
              album.genre,
              `${album.songCount ?? album.song?.length ?? 0} tracks`,
              formatDuration(album.duration),
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
          <div className="detail-actions">
            <button
              className="button"
              disabled={!album.song?.length}
              onClick={() => player.playTracks(album.song ?? [])}
            >
              <Play size={16} fill="currentColor" />
              Play
            </button>
            <button
              className="button secondary"
              disabled={!album.song?.length}
              onClick={() => {
                if (!usePlayback.getState().shuffle) player.toggleShuffle();
                player.playTracks(album.song ?? []);
              }}
            >
              <Shuffle size={16} />
              Shuffle
            </button>
            <IconButton
              label={album.starred ? 'Remove album favorite' : 'Favorite album'}
              active={!!album.starred}
              onClick={() => {
                void library
                  .favorite(album.id, 'album', !!album.starred)
                  .then(() => queryClient.invalidateQueries())
                  .catch((e) => useApp.getState().notify(messageOf(e)));
              }}
            >
              <Heart size={18} fill={album.starred ? 'currentColor' : 'none'} />
            </IconButton>
          </div>
        </div>
      </div>
      <TrackTable tracks={album.song ?? []} numbered />
    </>
  );
}

export function Artists() {
  const [filter, setFilter] = useState('');
  const query = useQuery({ queryKey: ['artists'], queryFn: library.artists });
  const navigate = useApp((state) => state.navigate);
  const artists =
    query.data?.filter((a) => a.name.toLocaleLowerCase().includes(filter.toLocaleLowerCase())) ??
    [];
  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">Library</p>
          <h1>Artists</h1>
        </div>
        <div className="filter-input">
          <Search size={16} />
          <input
            aria-label="Filter artists"
            placeholder="Filter artists"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        </div>
      </div>
      {query.isPending ? (
        <Loading />
      ) : query.isError ? (
        <ErrorState error={query.error} retry={() => void query.refetch()} />
      ) : !artists.length ? (
        <Empty title="No artists found" />
      ) : (
        <div className="artist-directory">
          {artists.map((artist) => (
            <button
              key={artist.id}
              className="artist-item"
              onClick={() => navigate({ page: 'artist', id: artist.id })}
            >
              <Artwork id={artist.coverArt} size={160} />
              <span>
                <strong>{artist.name}</strong>
                <small>{artist.albumCount ?? 0} albums</small>
              </span>
              <ChevronRight size={16} />
            </button>
          ))}
        </div>
      )}
    </>
  );
}

export function ArtistDetail({ id }: { id: string }) {
  const query = useQuery({ queryKey: ['artist', id], queryFn: () => library.artist(id) });
  const [albumId, setAlbumId] = useState<string>();
  if (query.isPending) return <Loading label="Loading artist…" />;
  if (query.isError) return <ErrorState error={query.error} retry={() => void query.refetch()} />;
  const artist = query.data;
  const albums = [...(artist.album ?? [])].sort((a, b) => (b.year ?? 0) - (a.year ?? 0));
  return (
    <>
      <div className="page-heading artist-heading">
        <div>
          <p className="eyebrow">Artist</p>
          <h1>{artist.name}</h1>
          <p className="metadata">{albums.length} albums</p>
        </div>
        <IconButton
          label={artist.starred ? 'Remove artist favorite' : 'Favorite artist'}
          active={!!artist.starred}
          onClick={() => {
            void library
              .favorite(id, 'artist', !!artist.starred)
              .then(() => queryClient.invalidateQueries())
              .catch((e) => useApp.getState().notify(messageOf(e)));
          }}
        >
          <Heart size={20} fill={artist.starred ? 'currentColor' : 'none'} />
        </IconButton>
      </div>
      <div className="section-heading">
        <h2>Discography</h2>
      </div>
      {albums.length ? <AlbumGrid albums={albums} /> : <Empty title="No albums found" />}
      {albums.length > 0 && (
        <section className="library-section">
          <div className="section-heading">
            <h2>Tracks</h2>
            <select
              aria-label="Album track listing"
              value={albumId ?? albums[0].id}
              onChange={(event) => setAlbumId(event.target.value)}
            >
              {albums.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </div>
          <ArtistTracks id={albumId ?? albums[0].id} />
        </section>
      )}
    </>
  );
}
function ArtistTracks({ id }: { id: string }) {
  const query = useQuery({ queryKey: ['album', id], queryFn: () => library.album(id) });
  return query.isPending ? (
    <Loading />
  ) : query.isError ? (
    <ErrorState error={query.error} retry={() => void query.refetch()} />
  ) : (
    <TrackTable tracks={query.data.song ?? []} numbered />
  );
}

export function Tracks() {
  const query = useInfiniteQuery({
    queryKey: ['tracks'],
    queryFn: ({ pageParam }) => library.search('', pageParam, 500),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => (last.song.length === 500 ? pages.length * 500 : undefined),
  });
  const tracks = query.data?.pages.flatMap((page) => page.song) ?? [];
  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">Library</p>
          <h1>Tracks</h1>
        </div>
        <button
          className="button"
          disabled={!tracks.length}
          onClick={() => player.playTracks(tracks)}
        >
          <Play size={15} fill="currentColor" />
          Play loaded tracks
        </button>
      </div>
      {query.isPending ? (
        <Loading label="Loading tracks…" />
      ) : query.isError ? (
        <ErrorState error={query.error} retry={() => void query.refetch()} />
      ) : (
        <>
          <p className="table-note">
            {tracks.length.toLocaleString()} tracks loaded · Column sorting applies to loaded tracks
          </p>
          <TrackTable tracks={tracks} />
          <div className="load-more">
            {query.hasNextPage && (
              <button
                className="button secondary"
                disabled={query.isFetchingNextPage}
                onClick={() => void query.fetchNextPage()}
              >
                {query.isFetchingNextPage ? 'Loading…' : 'Load more tracks'}
              </button>
            )}
          </div>
        </>
      )}
    </>
  );
}

export function Playlists() {
  const query = useQuery({ queryKey: ['playlists'], queryFn: library.playlists });
  const navigate = useApp((state) => state.navigate);
  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">Library</p>
          <h1>Playlists</h1>
        </div>
        <button className="button secondary" onClick={() => useDialogs.getState().openPlaylist()}>
          <Plus size={16} />
          New playlist
        </button>
      </div>
      {query.isPending ? (
        <Loading />
      ) : query.isError ? (
        <ErrorState error={query.error} retry={() => void query.refetch()} />
      ) : !query.data.length ? (
        <Empty title="No playlists">Create a playlist or add one in Navidrome.</Empty>
      ) : (
        <div className="playlist-grid">
          {query.data.map((playlist) => (
            <button
              key={playlist.id}
              className="playlist-card"
              onClick={() => navigate({ page: 'playlist', id: playlist.id })}
            >
              <Artwork id={playlist.coverArt} />
              <strong>{playlist.name}</strong>
              <span>
                {playlist.songCount ?? 0} tracks{playlist.owner ? ` · ${playlist.owner}` : ''}
              </span>
            </button>
          ))}
        </div>
      )}
    </>
  );
}

export function PlaylistDetail({ id }: { id: string }) {
  const query = useQuery({ queryKey: ['playlist', id], queryFn: () => library.playlist(id) });
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState('');
  const username = useApp((state) => state.snapshot?.server?.username);
  if (query.isPending) return <Loading label="Loading playlist…" />;
  if (query.isError) return <ErrorState error={query.error} retry={() => void query.refetch()} />;
  const playlist = query.data;
  const editable = !playlist.owner || playlist.owner === username;
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['playlist', id] });
    void queryClient.invalidateQueries({ queryKey: ['playlists'] });
  };
  async function rename() {
    if (!name.trim()) return;
    try {
      await library.updatePlaylist(id, { name: name.trim() });
      setEditing(false);
      refresh();
    } catch (e) {
      useApp.getState().notify(messageOf(e));
    }
  }
  return (
    <>
      <div className="detail-header">
        <Artwork id={playlist.coverArt} eager />
        <div className="detail-info">
          <p className="eyebrow">Playlist</p>
          {editing ? (
            <form
              className="input-action"
              onSubmit={(e) => {
                e.preventDefault();
                void rename();
              }}
            >
              <input
                aria-label="Playlist name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={200}
                autoFocus
              />
              <button className="button" disabled={!name.trim()}>
                Save
              </button>
              <button type="button" className="button secondary" onClick={() => setEditing(false)}>
                Cancel
              </button>
            </form>
          ) : (
            <h1>{playlist.name}</h1>
          )}
          <p className="metadata">
            {playlist.owner ? `${playlist.owner} · ` : ''}
            {playlist.songCount ?? 0} tracks · {formatDuration(playlist.duration)}
          </p>
          <div className="detail-actions">
            <button
              className="button"
              disabled={!playlist.entry?.length}
              onClick={() => player.playTracks(playlist.entry ?? [])}
            >
              <Play size={16} fill="currentColor" />
              Play
            </button>
            {editable && (
              <button
                className="button secondary"
                onClick={() => {
                  setName(playlist.name);
                  setEditing(true);
                }}
              >
                Rename
              </button>
            )}
          </div>
        </div>
      </div>
      <TrackTable
        tracks={playlist.entry ?? []}
        onRemove={
          editable
            ? async (index) => {
                await library.updatePlaylist(id, { songIndexToRemove: [index] });
                refresh();
              }
            : undefined
        }
      />
    </>
  );
}

export function Favorites() {
  const query = useQuery({ queryKey: ['favorites'], queryFn: () => library.favorites() });
  const navigate = useApp((state) => state.navigate);
  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">Library</p>
          <h1>Favorites</h1>
        </div>
        <Heart className="accent" size={22} />
      </div>
      {query.isPending ? (
        <Loading />
      ) : query.isError ? (
        <ErrorState error={query.error} retry={() => void query.refetch()} />
      ) : (
        <>
          {!query.data.album.length && !query.data.song.length && !query.data.artist.length && (
            <Empty title="No favorites">
              Use the heart button or context menu to add a favorite.
            </Empty>
          )}
          {query.data.album.length > 0 && (
            <section className="library-section">
              <h2 className="mb-5">Albums</h2>
              <AlbumGrid albums={query.data.album} />
            </section>
          )}
          {query.data.artist.length > 0 && (
            <section className="library-section">
              <h2 className="mb-5">Artists</h2>
              <div className="artist-chips">
                {query.data.artist.map((artist) => (
                  <button
                    className="button secondary"
                    key={artist.id}
                    onClick={() => navigate({ page: 'artist', id: artist.id })}
                  >
                    {artist.name}
                  </button>
                ))}
              </div>
            </section>
          )}
          {query.data.song.length > 0 && (
            <section className="library-section">
              <h2 className="mb-5">Tracks</h2>
              <TrackTable tracks={query.data.song} />
            </section>
          )}
        </>
      )}
    </>
  );
}

export function SearchPage({
  dismissKeyboardOnSubmit = false,
}: { dismissKeyboardOnSubmit?: boolean } = {}) {
  const [text, setText] = useState('');
  const queryText = useDebounce(text.trim());
  const query = useQuery({
    queryKey: ['search', queryText],
    queryFn: () => library.search(queryText),
    enabled: queryText.length > 0,
  });
  const navigate = useApp((state) => state.navigate);
  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">Library</p>
          <h1>Search</h1>
        </div>
      </div>
      <div className="global-search">
        <Search size={20} />
        <input
          id="global-search"
          aria-label="Search music"
          placeholder="Search tracks, albums, and artists"
          autoFocus
          type={dismissKeyboardOnSubmit ? 'search' : undefined}
          enterKeyHint={dismissKeyboardOnSubmit ? 'search' : undefined}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (
              dismissKeyboardOnSubmit &&
              event.key === 'Enter' &&
              !event.nativeEvent.isComposing
            ) {
              event.preventDefault();
              event.currentTarget.blur();
            }
          }}
        />
        <kbd>Ctrl K</kbd>
      </div>
      {!queryText ? (
        <Empty title="Search your library" />
      ) : query.isPending ? (
        <Loading label="Searching…" />
      ) : query.isError ? (
        <ErrorState error={query.error} retry={() => void query.refetch()} />
      ) : (
        <>
          {!query.data.album.length && !query.data.artist.length && !query.data.song.length && (
            <Empty title="No results" />
          )}
          {query.data.artist.length > 0 && (
            <section className="library-section">
              <h2 className="mb-5">Artists</h2>
              <div className="artist-chips">
                {query.data.artist.map((artist) => (
                  <button
                    className="button secondary"
                    key={artist.id}
                    onClick={() => navigate({ page: 'artist', id: artist.id })}
                  >
                    {artist.name}
                  </button>
                ))}
              </div>
            </section>
          )}
          {query.data.album.length > 0 && (
            <section className="library-section">
              <h2 className="mb-5">Albums</h2>
              <AlbumGrid albums={query.data.album} />
            </section>
          )}
          {query.data.song.length > 0 && (
            <section className="library-section">
              <h2 className="mb-5">Tracks</h2>
              <TrackTable tracks={query.data.song} />
            </section>
          )}
        </>
      )}
    </>
  );
}
