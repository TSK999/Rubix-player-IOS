import {
  Heart,
  ListMusic,
  LoaderCircle,
  Maximize2,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  SlidersHorizontal,
} from 'lucide-react';
import { useState } from 'react';
import { usePlayback, currentTrack } from '../stores/playback';
import { useApp, messageOf } from '../stores/app';
import { library, queryClient } from '../services/navidrome/api';
import { player } from '../services/playback/engine';
import { Artwork, formatTime, IconButton } from './ui';
import { Visualizer } from './audio/Visualizer';
import { setFullscreen } from '../services/fullscreen/controller';
import { mediaAdapter } from '../platforms/media';

export function Transport({ large = false }: { large?: boolean }) {
  const status = usePlayback((state) => state.status);
  const hasTrack = usePlayback((state) => !!currentTrack(state));
  const shuffle = usePlayback((state) => state.shuffle);
  const repeat = usePlayback((state) => state.repeat);
  return (
    <div className={`transport ${large ? 'large-transport' : ''}`}>
      <IconButton
        label={shuffle ? 'Disable shuffle' : 'Enable shuffle'}
        active={shuffle}
        onClick={() => player.toggleShuffle()}
      >
        <Shuffle size={16} />
      </IconButton>
      <IconButton label="Previous track" disabled={!hasTrack} onClick={() => player.previous()}>
        <SkipBack size={18} fill="currentColor" />
      </IconButton>
      <IconButton
        label={status === 'playing' || status === 'loading' ? 'Pause' : 'Play'}
        className="play-button"
        disabled={!hasTrack}
        onClick={() => player.toggle()}
      >
        {status === 'loading' ? (
          <LoaderCircle className="spin" size={20} />
        ) : status === 'playing' ? (
          <Pause size={20} fill="currentColor" />
        ) : (
          <Play size={20} fill="currentColor" />
        )}
      </IconButton>
      <IconButton label="Next track" disabled={!hasTrack} onClick={() => player.next()}>
        <SkipForward size={18} fill="currentColor" />
      </IconButton>
      <IconButton
        label={`Repeat: ${repeat}`}
        active={repeat !== 'off'}
        onClick={() => player.cycleRepeat()}
      >
        {repeat === 'one' ? <Repeat1 size={17} /> : <Repeat size={17} />}
      </IconButton>
    </div>
  );
}
export function SeekControl() {
  const time = usePlayback((state) => state.time);
  const duration = usePlayback((state) => state.duration);
  const [seeking, setSeeking] = useState<number>();
  const value = seeking ?? time;
  const commit = () => {
    if (seeking !== undefined) {
      player.seek(seeking);
      setSeeking(undefined);
    }
  };
  return (
    <div className="seek-control">
      <span>{formatTime(value)}</span>
      <input
        type="range"
        aria-label="Seek"
        min={0}
        max={duration || 1}
        step={0.1}
        value={Math.min(value, duration || 1)}
        disabled={!duration}
        style={
          {
            '--range-progress': `${duration ? (value / duration) * 100 : 0}%`,
          } as React.CSSProperties
        }
        onChange={(event) => {
          const time = Number(event.target.value);
          setSeeking(time);
        }}
        onPointerUp={commit}
        onKeyUp={commit}
        onBlur={commit}
      />
      <span>{formatTime(duration)}</span>
    </div>
  );
}
export function VolumeControl() {
  const volume = usePlayback((state) => state.volume);
  const [unmutedVolume, setUnmutedVolume] = useState(0.75);
  const persist = () => {
    void useApp
      .getState()
      .updatePreferences({ volume: usePlayback.getState().volume })
      .catch(() => {});
  };
  if (import.meta.env.VITE_PLATFORM === 'web' && mediaAdapter.processing === false)
    return <p className="audio-note">Use your device’s volume buttons.</p>;
  return (
    <div className="volume-control">
      <IconButton
        label={volume ? 'Mute' : 'Unmute'}
        onClick={() => {
          if (volume) {
            setUnmutedVolume(volume);
            player.setVolume(0);
          } else player.setVolume(unmutedVolume || 0.75);
          persist();
        }}
      >
        {volume ? <Volume2 size={17} /> : <VolumeX size={17} />}
      </IconButton>
      <input
        aria-label="Volume"
        type="range"
        min="0"
        max="1"
        step="0.01"
        value={volume}
        style={{ '--range-progress': `${volume * 100}%` } as React.CSSProperties}
        onChange={(event) => player.setVolume(Number(event.target.value))}
        onPointerUp={persist}
        onKeyUp={persist}
        onBlur={persist}
      />
    </div>
  );
}
export function TrackFavorite() {
  const track = usePlayback(currentTrack);
  const [busy, setBusy] = useState(false);
  if (!track) return null;
  return (
    <IconButton
      label={track.starred ? 'Remove track favorite' : 'Favorite track'}
      disabled={busy}
      active={!!track.starred}
      onClick={() => {
        setBusy(true);
        void library
          .favorite(track.id, 'track', !!track.starred)
          .then(async () => {
            const starred = track.starred ? undefined : new Date().toISOString();
            usePlayback.setState((state) => ({
              queue: state.queue.map((entry) =>
                entry.track.id === track.id
                  ? { ...entry, track: { ...entry.track, starred } }
                  : entry,
              ),
            }));
            await queryClient.invalidateQueries();
          })
          .catch((error) => useApp.getState().notify(messageOf(error)))
          .finally(() => setBusy(false));
      }}
    >
      <Heart size={17} fill={track.starred ? 'currentColor' : 'none'} />
    </IconButton>
  );
}
export function PlayerBar() {
  const track = usePlayback(currentTrack);
  const quality = usePlayback((state) => state.quality);
  const error = usePlayback((state) => state.error);
  const queueOpen = useApp((state) => state.queueOpen);
  const audioPanel = useApp((state) => state.audioPanel);
  const speed = useApp((state) => state.snapshot?.preferences.audio.speed ?? 1);
  return (
    <footer className="player-bar" aria-label="Music player">
      {error && (
        <div className="player-error" role="alert">
          {error}
        </div>
      )}
      <div className="player-track">
        <button
          className="player-artwork-button"
          aria-label="Expand Now Playing"
          disabled={!track}
          onClick={() => useApp.setState({ expanded: true })}
          onDoubleClick={() => void setFullscreen(true)}
        >
          <Artwork id={track?.coverArt} size={160} eager />
        </button>
        <div className="player-track-info">
          <strong>{track?.title ?? 'No track selected'}</strong>
          <span>{track?.artist ?? 'Select a track to play'}</span>
        </div>
        <TrackFavorite />
      </div>
      <div className="player-center">
        <Transport />
        <SeekControl />
      </div>
      <div className="player-tools">
        <div className="footer-visualizer">
          <Visualizer minimal />
        </div>
        <button
          className={`audio-open-button ${audioPanel ? 'active' : ''}`}
          aria-label="Audio"
          title="Audio controls"
          onClick={() => useApp.setState({ audioPanel: !audioPanel, queueOpen: false })}
        >
          <SlidersHorizontal size={15} />
          <span>Audio</span>
        </button>
        {track && (
          <span
            className="audio-badge"
            title={
              quality === 'original'
                ? 'Original quality requested'
                : `MP3, up to ${quality} kbps requested`
            }
          >
            {quality === 'original' ? (track.suffix?.toUpperCase() ?? 'AUDIO') : 'MP3'}
          </span>
        )}
        <button
          type="button"
          className="speed-indicator"
          aria-label={`Speed ${speed.toFixed(2)}×`}
          title="Speed & Pitch"
          onClick={() => useApp.setState({ audioPanel: true, audioTab: 'speed', queueOpen: false })}
        >
          {speed.toFixed(2)}×
        </button>
        <VolumeControl />
        <span className="tool-divider" />
        <IconButton
          label="Queue"
          active={queueOpen}
          onClick={() => useApp.setState({ queueOpen: !queueOpen })}
        >
          <ListMusic size={19} />
        </IconButton>
        <IconButton
          label="Expand player"
          disabled={!track}
          onClick={() => useApp.setState({ expanded: true })}
        >
          <Maximize2 size={16} />
        </IconButton>
        <IconButton label="Fullscreen" onClick={() => void setFullscreen(true)}>
          <Maximize2 size={17} />
        </IconButton>
      </div>
    </footer>
  );
}
