import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  Heart,
  ListEnd,
  ListPlus,
  Play,
  SkipForward,
  MoreHorizontal,
  Download,
} from 'lucide-react';
import type { Album } from '../types/music';
import { useApp, messageOf } from '../stores/app';
import { useDialogs } from '../stores/dialogs';
import { library } from '../services/navidrome/api';
import { player } from '../services/rubix/transport';
import { Artwork, IconButton } from './ui';
import { ContextMenu } from './ContextMenu';

export function AlbumCard({ album, compact = false }: { album: Album; compact?: boolean }) {
  const navigate = useApp((state) => state.navigate);
  const [menu, setMenu] = useState<{ x: number; y: number }>();
  const [busy, setBusy] = useState(false);
  const client = useQueryClient();
  async function tracks() {
    return (
      (
        await client.fetchQuery({
          queryKey: ['album', album.id],
          queryFn: () => library.album(album.id),
        })
      ).song ?? []
    );
  }
  async function play() {
    setBusy(true);
    try {
      player.playTracks(await tracks());
    } catch (error) {
      useApp.getState().notify(messageOf(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <article
      className={`album-card ${compact ? 'compact-album' : ''}`}
      onContextMenu={(event) => {
        event.preventDefault();
        setMenu({ x: event.clientX, y: event.clientY });
      }}
    >
      <div className="album-image">
        <button
          className="artwork-link"
          aria-label={`Open ${album.name}`}
          onClick={() => navigate({ page: 'album', id: album.id })}
        >
          <Artwork id={album.coverArt} />
        </button>
        <IconButton
          label={`Play ${album.name}`}
          className="art-play"
          disabled={busy}
          onClick={() => void play()}
        >
          <Play size={20} fill="currentColor" />
        </IconButton>
      </div>
      <div className="album-label">
        <button
          className="text-link album-name"
          onClick={() => navigate({ page: 'album', id: album.id })}
        >
          {album.name}
        </button>
        <button
          className="text-link album-artist"
          onClick={() => album.artistId && navigate({ page: 'artist', id: album.artistId })}
        >
          {album.artist || 'Unknown artist'}
        </button>
      </div>
      {(import.meta.env.VITE_PLATFORM === 'web' || import.meta.env.VITE_PLATFORM === 'ios') && (
        <IconButton
          className="album-more"
          label={`More options for ${album.name}`}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setMenu({ x: r.right - 238, y: r.bottom });
          }}
        >
          <MoreHorizontal size={20} />
        </IconButton>
      )}
      {compact && (
        <>
          <span className="muted album-year">{album.year ?? '—'}</span>
          <span className="muted">{album.songCount ?? '—'} tracks</span>
        </>
      )}
      {menu && (
        <ContextMenu
          {...menu}
          close={() => setMenu(undefined)}
          actions={[
            ...(import.meta.env.VITE_PLATFORM === 'web'
              ? [
                  {
                    label: 'Download album',
                    icon: <Download size={15} />,
                    action: async () => {
                      const { downloadTrack } = await import('../platforms/web/downloads');
                      for (const track of await tracks()) await downloadTrack(track);
                      useApp.getState().notify('Album downloaded.');
                    },
                  },
                ]
              : []),
            { label: 'Play', icon: <Play size={15} />, action: play },
            {
              label: 'Play next',
              icon: <SkipForward size={15} />,
              action: async () => player.enqueue(await tracks(), true),
            },
            {
              label: 'Add to queue',
              icon: <ListEnd size={15} />,
              action: async () => player.enqueue(await tracks()),
            },
            {
              label: 'Add to playlist',
              icon: <ListPlus size={15} />,
              action: async () => useDialogs.getState().openPlaylist(await tracks()),
            },
            {
              label: album.starred ? 'Remove favorite' : 'Add favorite',
              icon: <Heart size={15} />,
              action: async () => {
                await library.favorite(album.id, 'album', !!album.starred);
                await client.invalidateQueries();
              },
            },
          ]}
        />
      )}
    </article>
  );
}
export function AlbumGrid({ albums, compact = false }: { albums: Album[]; compact?: boolean }) {
  return (
    <div className={compact ? 'album-list' : 'album-grid'}>
      {albums.map((album) => (
        <AlbumCard key={album.id} album={album} compact={compact} />
      ))}
    </div>
  );
}
