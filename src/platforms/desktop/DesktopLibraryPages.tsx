import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Heart, ListEnd, ListPlus, Play, Shuffle } from 'lucide-react';
import { library, queryClient } from '../../services/navidrome/api';
import { player } from '../../services/playback/engine';
import { usePlayback } from '../../stores/playback';
import { messageOf, useApp } from '../../stores/app';
import { useDialogs } from '../../stores/dialogs';
import { AlbumGrid } from '../../components/AlbumCard';
import { DesktopTrackTable } from '../../components/DesktopTrackTable';
import {
  Artwork,
  Empty,
  ErrorState,
  formatDuration,
  IconButton,
  Loading,
} from '../../components/ui';
import {
  artworkSource,
  useMetadata,
  type DesktopTrack,
  type LogicalAlbum,
  type Metadata,
} from './library';
import type { Track } from '../../types/music';
export {
  Home,
  Albums,
  Artists,
  Tracks,
  Playlists,
  PlaylistDetail,
  Favorites,
  SearchPage,
} from '../../pages/Library';

function Actions({
  tracks,
  albumId,
  artistId,
  starred,
}: {
  tracks: Track[];
  albumId?: string;
  artistId?: string;
  starred?: string;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <div className="detail-actions">
      <button
        className="button"
        disabled={!tracks.length}
        onClick={() => player.playTracks(tracks)}
      >
        <Play size={16} fill="currentColor" />
        Play
      </button>
      <button
        className="button secondary"
        disabled={!tracks.length}
        onClick={() => {
          if (!usePlayback.getState().shuffle) player.toggleShuffle();
          player.playTracks(tracks);
        }}
      >
        <Shuffle size={16} />
        Shuffle
      </button>
      <IconButton
        label="Add to queue"
        disabled={!tracks.length}
        onClick={() => {
          player.enqueue(tracks);
          useApp.getState().notify('Added to queue.');
        }}
      >
        <ListEnd size={18} />
      </IconButton>
      <IconButton
        label="Add to playlist"
        disabled={!tracks.length}
        onClick={() => useDialogs.getState().openPlaylist(tracks)}
      >
        <ListPlus size={18} />
      </IconButton>
      <IconButton
        label={starred ? 'Remove favorite' : 'Add favorite'}
        active={!!starred}
        disabled={busy}
        onClick={() => {
          setBusy(true);
          void library
            .favorite(albumId || artistId || '', albumId ? 'album' : 'artist', !!starred)
            .then(() => queryClient.invalidateQueries())
            .catch((e) => useApp.getState().notify(messageOf(e)))
            .finally(() => setBusy(false));
        }}
      >
        <Heart size={18} fill={starred ? 'currentColor' : 'none'} />
      </IconButton>
    </div>
  );
}
function Sources({ data }: { data?: Metadata }) {
  if (!data) return null;
  return (
    <div className="provider-credit">
      {data.sources?.map((s, i) => (
        <span key={`${s.provider}:${i}`}>
          <a href={s.url} target="_blank" rel="noreferrer">
            {s.provider}
          </a>
          {s.cacheState === 'stale' ? ' · cached' : ''}
          {i < data.sources.length - 1 ? ' · ' : ''}
        </span>
      ))}
      {data.state === 'needs-review' && (
        <p>Metadata match needs review. Library tags are unchanged.</p>
      )}
      {data.warnings?.length ? (
        <details>
          <summary>Provider status</summary>
          {data.warnings.map((w, i) => (
            <p key={i}>{w}</p>
          ))}
        </details>
      ) : null}
    </div>
  );
}
export function ArtistDetail({ id }: { id: string }) {
  const query = useQuery({ queryKey: ['artist', id], queryFn: () => library.artist(id) });
  const metadata = useMetadata('artist', id);
  const allArtists = useQuery({ queryKey: ['artists'], queryFn: library.artists });
  const [fullBio, setFullBio] = useState(false);
  const artist = query.data,
    enrichment = metadata.data;
  const albums = (artist?.album ?? []) as LogicalAlbum[];
  const tracks = useMemo(() => {
    const found = new Map<string, DesktopTrack>();
    for (const album of artist?.album ?? [])
      for (const track of album.song ?? []) {
        const credited =
          track.artistId === id ||
          track.artist?.localeCompare(artist?.name ?? '', undefined, { sensitivity: 'accent' }) ===
            0 ||
          track.albumArtists?.some((a) => a.id === id) ||
          album.artistId === id;
        if (credited) found.set(track.id, track);
      }
    return [...found.values()].sort(
      (a, b) => (b.playCount ?? 0) - (a.playCount ?? 0) || a.title.localeCompare(b.title),
    );
  }, [artist, id]);
  const popular = tracks.some((t) => (t.playCount ?? 0) > 0);
  if (query.isPending) return <Loading label="Loading artist…" />;
  if (query.isError) return <ErrorState error={query.error} retry={() => void query.refetch()} />;
  const background = artworkSource(enrichment?.background || enrichment?.banner),
    portrait = artworkSource(enrichment?.portrait);
  const genres = [
    ...new Set([
      ...(enrichment?.musicBrainz?.genres ?? []).map((g) => g.name),
      ...albums.map((a) => a.genre).filter((s): s is string => !!s),
    ]),
  ].slice(0, 10);
  const singles = albums.filter((a) => ['Single', 'EP'].includes(a.releaseType ?? ''));
  const otherAlbums = albums.filter((a) => !singles.includes(a));
  const related = enrichment?.musicBrainz?.relations?.filter((r) => r.artist).slice(0, 12) ?? [];
  return (
    <div className="desktop-library-detail">
      <header className={`artist-hero ${background ? 'has-background' : ''}`}>
        {background ? (
          <img className="artist-background" src={background} alt="" />
        ) : (
          <div className="artist-background artist-art-fallback">
            <Artwork id={albums[0]?.coverArt || artist?.coverArt} size={1200} />
          </div>
        )}
        <div className="artist-shade" />
        <div className="artist-hero-content">
          {!portrait && enrichment?.logo && (
            <img className="artist-logo" src={artworkSource(enrichment.logo)} alt="" />
          )}
          {portrait && <img className="artist-portrait" src={portrait} alt="" />}
          <div>
            <p className="eyebrow">Library artist</p>
            <h1>{artist?.name}</h1>
            {enrichment?.biography && <p className="artist-bio-preview">{enrichment.biography}</p>}
            <div className="genre-tags">
              {genres.map((g) => (
                <span key={g}>{g}</span>
              ))}
            </div>
            <Actions tracks={tracks} artistId={id} starred={artist?.starred} />
          </div>
        </div>
      </header>
      <section className="library-section">
        <div className="section-heading">
          <h2>{popular ? 'Popular in your library' : 'Tracks in your library'}</h2>
          <span className="muted small">
            {tracks.length} tracks{popular ? ' · Navidrome play counts' : ''}
          </span>
        </div>
        <DesktopTrackTable tracks={tracks.slice(0, 10)} short showDiscs={false} />
      </section>
      <section className="library-section">
        <h2>Albums &amp; releases</h2>
        {otherAlbums.length ? <AlbumGrid albums={otherAlbums} /> : <Empty title="No albums" />}
      </section>
      {singles.length > 0 && (
        <section className="library-section">
          <h2>Singles &amp; EPs</h2>
          <AlbumGrid albums={singles} />
        </section>
      )}
      <section className="artist-about library-section">
        <h2>About {artist?.name}</h2>
        {metadata.isPending ? (
          <p className="muted" role="status">
            Loading artist information…
          </p>
        ) : enrichment?.biography ? (
          <>
            <p className={`artist-biography ${fullBio ? 'expanded' : ''}`}>
              {enrichment.biography}
            </p>
            <button
              className="text-link"
              aria-expanded={fullBio}
              onClick={() => setFullBio(!fullBio)}
            >
              {fullBio ? 'Show less' : 'Read biography'}
            </button>
          </>
        ) : (
          <p className="muted">No biography is available from the configured providers.</p>
        )}
        {metadata.isError && (
          <p className="muted">
            Artist information is temporarily unavailable. Your library is still available.
          </p>
        )}
        <dl className="artist-details">
          {(
            [
              ['Type', enrichment?.musicBrainz?.type],
              ['Country', enrichment?.musicBrainz?.country],
              ['Disambiguation', enrichment?.musicBrainz?.disambiguation],
              ['Aliases', enrichment?.musicBrainz?.aliases?.map((a) => a.name).join(', ')],
            ] as const
          )
            .filter(([, v]) => v)
            .map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
        </dl>
        <Sources data={enrichment} />
      </section>
      {related.length > 0 && (
        <section className="library-section">
          <h2>Related artists</h2>
          <p className="muted small">MusicBrainz relationships</p>
          <div className="related-artists">
            {related.map((r, i) => {
              const local = allArtists.data?.find(
                (a) => (a as typeof a & { musicBrainzId?: string }).musicBrainzId === r.artist!.id,
              );
              return local ? (
                <button
                  className="button secondary"
                  key={i}
                  onClick={() => useApp.getState().navigate({ page: 'artist', id: local.id })}
                >
                  {r.artist!.name}
                  <small>{r.type}</small>
                </button>
              ) : (
                <a
                  key={i}
                  href={`https://musicbrainz.org/artist/${r.artist!.id}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  {r.artist!.name}
                  <small>{r.type}</small>
                </a>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
export function AlbumDetail({ id }: { id: string }) {
  const query = useQuery({ queryKey: ['album', id], queryFn: () => library.album(id) });
  const metadata = useMetadata('album', id);
  if (query.isPending) return <Loading label="Loading album…" />;
  if (query.isError) return <ErrorState error={query.error} retry={() => void query.refetch()} />;
  const album = query.data as LogicalAlbum,
    tracks = album.song ?? [];
  return (
    <div className="desktop-library-detail">
      <header className="detail-header desktop-album-header">
        <Artwork id={album.coverArt} size={900} eager />
        <div className="detail-info">
          <p className="eyebrow">{album.releaseType || 'Album'}</p>
          <h1>{album.name}</h1>
          <button
            className="text-link detail-artist"
            onClick={() =>
              album.artistId && useApp.getState().navigate({ page: 'artist', id: album.artistId })
            }
          >
            {album.albumArtist || album.artist || 'Unknown artist'}
          </button>
          <p className="metadata">
            {[album.year, album.genre, `${tracks.length} tracks`, formatDuration(album.duration)]
              .filter(Boolean)
              .join(' · ')}
          </p>
          <Actions tracks={tracks} albumId={album.id} starred={album.starred} />
          {album.sourceAlbumIds && album.sourceAlbumIds.length > 1 && (
            <p className="muted small">
              Grouped from {album.sourceAlbumIds.length} Navidrome entries · original track credits
              preserved
            </p>
          )}
          {metadata.data?.release?.date && (
            <p className="muted small">Release date · {metadata.data.release.date}</p>
          )}
          <Sources data={metadata.data} />
        </div>
      </header>
      <DesktopTrackTable tracks={tracks} numbered showDiscs />
    </div>
  );
}
