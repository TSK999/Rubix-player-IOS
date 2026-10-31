import { useState } from 'react';
import {
  MoreHorizontal,
  Play,
  ListEnd,
  SkipForward,
  Heart,
  Download,
  Trash2,
  ListPlus,
} from 'lucide-react';
import type { Track } from '../types/music';
import { usePlayback, currentTrack } from '../stores/playback';
import { useApp } from '../stores/app';
import { useDialogs } from '../stores/dialogs';
import { player } from '../services/playback/engine';
import { library, queryClient } from '../services/navidrome/api';
import { Artwork, IconButton, formatTime } from '../components/ui';
import { ContextMenu } from '../components/ContextMenu';
import {
  downloaded,
  downloadTrack,
  deleteDownload,
  useDownloads,
} from '../platforms/web/downloads';
export function MobileTracks({
  tracks,
  onRemove,
  numbered = false,
}: {
  tracks: Track[];
  onRemove?: (i: number) => Promise<void>;
  numbered?: boolean;
}) {
  const [menu, setMenu] = useState<{ x: number; y: number; track: Track; index: number }>();
  const current = usePlayback((s) => currentTrack(s)?.id);
  useDownloads((s) => s.items);
  const item = menu ? downloaded(menu.track) : undefined;
  return (
    <div className="mobile-tracks" role="list" aria-label="Tracks">
      {tracks.map((track, i) => (
        <div
          className={`mobile-track ${current === track.id ? 'current-track' : ''}`}
          key={`${track.id}:${i}`}
          role="listitem"
        >
          <button
            className="mobile-track-main"
            aria-label={`Play ${track.title}`}
            onClick={() => player.playTracks(tracks, i)}
          >
            {numbered ? (
              <span className="track-ordinal">{track.track ?? i + 1}</span>
            ) : (
              <Artwork id={track.coverArt} size={128} />
            )}
            <span className="mobile-track-label">
              <strong>{track.title}</strong>
              <small>
                {track.artist || 'Unknown artist'}
                {downloaded(track) && ' · Downloaded'}
              </small>
            </span>
            <span className="small muted">{formatTime(track.duration)}</span>
          </button>
          <IconButton
            label={`More options for ${track.title}`}
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              setMenu({ x: rect.right - 238, y: rect.bottom, track, index: i });
            }}
          >
            <MoreHorizontal size={21} />
          </IconButton>
        </div>
      ))}
      {menu && (
        <ContextMenu
          {...menu}
          close={() => setMenu(undefined)}
          actions={[
            {
              label: 'Play',
              icon: <Play size={18} />,
              action: () => player.playTracks(tracks, menu.index),
            },
            {
              label: 'Play next',
              icon: <SkipForward size={18} />,
              action: () => player.enqueue([menu.track], true),
            },
            {
              label: 'Add to queue',
              icon: <ListEnd size={18} />,
              action: () => player.enqueue([menu.track]),
            },
            {
              label: 'Add to playlist',
              icon: <ListPlus size={18} />,
              action: () => useDialogs.getState().openPlaylist([menu.track]),
            },
            {
              label: menu.track.starred ? 'Remove favorite' : 'Add favorite',
              icon: <Heart size={18} />,
              action: async () => {
                await library.favorite(menu.track.id, 'track', !!menu.track.starred);
                await queryClient.invalidateQueries();
              },
            },
            {
              label: item ? 'Remove download' : 'Download track',
              icon: item ? <Trash2 size={18} /> : <Download size={18} />,
              action: async () => {
                if (item) await deleteDownload(item);
                else {
                  await downloadTrack(menu.track);
                  useApp.getState().notify('Track downloaded.');
                }
              },
            },
            ...(onRemove
              ? [
                  {
                    label: 'Remove from playlist',
                    icon: <Trash2 size={18} />,
                    action: () => onRemove(menu.index),
                  },
                ]
              : []),
          ]}
        />
      )}
    </div>
  );
}
