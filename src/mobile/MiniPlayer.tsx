import { Play, Pause, LoaderCircle } from 'lucide-react';
import { currentTrack } from '../stores/playback';
import { usePlaybackView as usePlayback } from '../services/rubix/playbackView';
import { useApp } from '../stores/app';
import { player } from '../services/rubix/transport';
import { Artwork, IconButton } from '../components/ui';
export function MiniPlayer() {
  const track = usePlayback(currentTrack),
    status = usePlayback((s) => s.status),
    time = usePlayback((s) => s.time),
    duration = usePlayback((s) => s.duration);
  if (!track) return null;
  return (
    <section className="mobile-mini" aria-label="Mini player">
      <div
        className="mini-progress"
        style={{ width: `${duration ? Math.min(100, (time / duration) * 100) : 0}%` }}
      />
      <button
        className="mini-open"
        aria-label="Open Now Playing"
        onClick={() => useApp.setState({ expanded: true })}
      >
        <Artwork id={track.coverArt} size={128} />
        <span>
          <strong>{track.title}</strong>
          <small>{track.artist || 'Unknown artist'}</small>
        </span>
      </button>
      <IconButton
        label={status === 'playing' || status === 'loading' ? 'Pause' : 'Play'}
        onClick={() => player.toggle()}
      >
        {status === 'loading' ? (
          <LoaderCircle className="spin" size={24} />
        ) : status === 'playing' ? (
          <Pause fill="currentColor" size={22} />
        ) : (
          <Play fill="currentColor" size={22} />
        )}
      </IconButton>
    </section>
  );
}
