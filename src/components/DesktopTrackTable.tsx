import { Fragment, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  ArrowDown,
  ArrowUp,
  AudioLines,
  Clock3,
  Heart,
  ListEnd,
  ListPlus,
  MoreHorizontal,
  Play,
  SkipForward,
  Trash2,
  FilePenLine,
} from 'lucide-react';
import type { Track } from '../types/music';
import { usePlayback, currentTrack } from '../stores/playback';
import { useApp } from '../stores/app';
import { useDialogs } from '../stores/dialogs';
import { library, queryClient } from '../services/navidrome/api';
import { player } from '../services/rubix/transport';
import { Artwork, Empty, formatTime, IconButton } from './ui';
import { ContextMenu, type MenuAction } from './ContextMenu';
import { MobileTracks } from '../mobile/MobileTracks';

type SortKey = 'title' | 'artist' | 'album' | 'duration' | 'suffix';
export function DesktopTrackTable({
  tracks,
  numbered = false,
  onRemove,
  short = false,
  showDiscs = true,
}: {
  tracks: Track[];
  numbered?: boolean;
  onRemove?: (index: number) => Promise<void>;
  short?: boolean;
  showDiscs?: boolean;
}) {
  const parent = useRef<HTMLDivElement>(null);
  const [sort, setSort] = useState<{ key: SortKey; direction: number }>();
  const [menu, setMenu] = useState<{ x: number; y: number; track: Track; index: number }>();
  const currentId = usePlayback((state) => currentTrack(state)?.id);
  const playing = usePlayback((state) => state.status === 'playing');
  const compact = useApp((state) => state.snapshot?.preferences.compact);
  const rows = useMemo(() => {
    const rows = tracks.map((track, index) => ({ track, originalIndex: index }));
    if (sort)
      rows.sort((a, b) => {
        const left = a.track[sort.key] ?? '',
          right = b.track[sort.key] ?? '';
        return (
          (typeof left === 'number' && typeof right === 'number'
            ? left - right
            : String(left).localeCompare(String(right), undefined, { numeric: true })) *
          sort.direction
        );
      });
    return rows;
  }, [tracks, sort]);
  const height = compact ? 44 : 56;
  const hasDiscs = showDiscs && new Set(rows.map((r) => r.track.discNumber || 1)).size > 1;
  const discHeader = (i: number) =>
    hasDiscs &&
    !sort &&
    (i === 0 || (rows[i - 1].track.discNumber || 1) !== (rows[i].track.discNumber || 1));
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => parent.current,
    estimateSize: (i) => height + (discHeader(i) ? 36 : 0),
    overscan: 8,
    getItemKey: (index) => `${rows[index].track.id}:${rows[index].originalIndex}`,
  });
  const play = (index: number) =>
    player.playTracks(
      rows.map((row) => row.track),
      index,
    );
  const sortBy = (key: SortKey) =>
    setSort((prev) => ({ key, direction: prev?.key === key ? -prev.direction : 1 }));
  const header = (label: string, key: SortKey) => (
    <button onClick={() => sortBy(key)} aria-label={`Sort by ${label}`}>
      {label}
      {sort?.key === key &&
        (sort.direction === 1 ? <ArrowUp size={12} /> : <ArrowDown size={12} />)}
    </button>
  );
  if (!tracks.length) return <Empty title="No tracks" />;
  if (import.meta.env.VITE_PLATFORM === 'web' || import.meta.env.VITE_PLATFORM === 'ios')
    return (
      <>
        {!short && (
          <label className="mobile-track-sort">
            Sort tracks
            <select
              aria-label="Sort tracks"
              value={sort?.key ?? 'order'}
              onChange={(e) =>
                setSort(
                  e.target.value === 'order'
                    ? undefined
                    : { key: e.target.value as SortKey, direction: 1 },
                )
              }
            >
              <option value="order">Original order</option>
              <option value="title">Title</option>
              <option value="artist">Artist</option>
              <option value="album">Album</option>
              <option value="duration">Duration</option>
            </select>
          </label>
        )}
        <MobileTracks
          tracks={rows.map((r) => r.track)}
          numbered={numbered}
          onRemove={onRemove ? (i) => onRemove(rows[i].originalIndex) : undefined}
        />
      </>
    );
  const actions: MenuAction[] = menu
    ? [
        { label: 'Play', icon: <Play size={15} />, action: () => play(menu.index) },
        {
          label: 'Play next',
          icon: <SkipForward size={15} />,
          action: () => player.enqueue([menu.track], true),
        },
        {
          label: 'Add to queue',
          icon: <ListEnd size={15} />,
          action: () => player.enqueue([menu.track]),
        },
        {
          label: 'Add to playlist',
          icon: <ListPlus size={15} />,
          action: () => useDialogs.getState().openPlaylist([menu.track]),
        },
        {
          label: 'Edit metadata',
          icon: <FilePenLine size={15} />,
          action: () => useDialogs.getState().openMetadata(menu.track),
        },
        {
          label: menu.track.starred ? 'Remove favorite' : 'Add favorite',
          icon: <Heart size={15} />,
          action: async () => {
            await library.favorite(menu.track.id, 'track', !!menu.track.starred);
            await queryClient.invalidateQueries();
          },
        },
      ]
    : [];
  if (onRemove && menu)
    actions.push({
      label: 'Remove from playlist',
      icon: <Trash2 size={15} />,
      danger: true,
      action: () => onRemove(rows[menu.index].originalIndex),
    });
  return (
    <div
      className={`track-table ${short ? 'short-table' : ''}`}
      role="table"
      aria-label="Tracks"
      aria-rowcount={tracks.length + 1}
    >
      <div className="track-header track-columns" role="row">
        <span>#</span>
        <span
          role="columnheader"
          aria-sort={
            sort?.key === 'title' ? (sort.direction === 1 ? 'ascending' : 'descending') : 'none'
          }
        >
          {header('Title', 'title')}
        </span>
        <span role="columnheader">{header('Artist', 'artist')}</span>
        <span role="columnheader">{header('Album', 'album')}</span>
        <span role="columnheader">{header('Format', 'suffix')}</span>
        <span role="columnheader">
          <button onClick={() => sortBy('duration')} aria-label="Sort by duration">
            <Clock3 size={13} />
          </button>
        </span>
        <span />
      </div>
      <div
        ref={parent}
        className="track-scroll"
        style={short ? { height: Math.min(tracks.length * height, 336) } : undefined}
        role="rowgroup"
      >
        <div style={{ height: virtualizer.getTotalSize(), width: '100%', position: 'relative' }}>
          {virtualizer.getVirtualItems().map((row) => {
            const { track } = rows[row.index];
            const active = currentId === track.id;
            return (
              <Fragment key={`${track.id}:${row.index}`}>
                {discHeader(row.index) && (
                  <div className="disc-separator" style={{ position: 'absolute', top: row.start }}>
                    Disc {track.discNumber || 1}
                  </div>
                )}
                <div
                  key={row.key}
                  role="row"
                  aria-rowindex={row.index + 2}
                  tabIndex={0}
                  className={`track-row track-columns ${active ? 'current-track' : ''}`}
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    width: '100%',
                    height,
                    transform: `translateY(${row.start + (discHeader(row.index) ? 36 : 0)}px)`,
                  }}
                  onDoubleClick={() => play(row.index)}
                  onKeyDown={(event) => {
                    if (event.target !== event.currentTarget) return;
                    if (event.key === 'Enter') play(row.index);
                    if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
                      event.preventDefault();
                      const rect = event.currentTarget.getBoundingClientRect();
                      setMenu({ x: rect.right - 220, y: rect.top, track, index: row.index });
                    }
                  }}
                  onContextMenu={(event) => {
                    event.preventDefault();
                    setMenu({ x: event.clientX, y: event.clientY, track, index: row.index });
                  }}
                >
                  <div role="cell" className="track-number">
                    <span>
                      {active && playing ? (
                        <AudioLines size={15} />
                      ) : numbered ? (
                        (track.track ?? row.index + 1)
                      ) : (
                        row.index + 1
                      )}
                    </span>
                    <button aria-label={`Play ${track.title}`} onClick={() => play(row.index)}>
                      <Play size={14} fill="currentColor" />
                    </button>
                  </div>
                  <div role="cell" className="track-title">
                    {!numbered && <Artwork id={track.coverArt} size={96} />}
                    <span title={track.title}>{track.title}</span>
                    {track.starred && (
                      <Heart size={11} fill="currentColor" className="favorite-dot" />
                    )}
                  </div>
                  <div role="cell" className="ellipsis secondary-text">
                    {track.artist || 'Unknown artist'}
                  </div>
                  <div role="cell" className="ellipsis secondary-text">
                    {track.album || '—'}
                  </div>
                  <div role="cell" className="format-label">
                    {track.suffix?.toUpperCase() || '—'}
                  </div>
                  <div role="cell" className="duration">
                    {formatTime(track.duration)}
                  </div>
                  <div role="cell">
                    <IconButton
                      label={`Actions for ${track.title}`}
                      onClick={(event) => {
                        const rect = event.currentTarget.getBoundingClientRect();
                        setMenu({ x: rect.left, y: rect.bottom, track, index: row.index });
                      }}
                    >
                      <MoreHorizontal size={16} />
                    </IconButton>
                  </div>
                </div>
              </Fragment>
            );
          })}
        </div>
      </div>
      {menu && <ContextMenu {...menu} actions={actions} close={() => setMenu(undefined)} />}
    </div>
  );
}
