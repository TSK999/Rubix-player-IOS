import { useState } from 'react';
import {
  LoaderCircle,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
} from 'lucide-react';
import { currentTrack } from '../stores/playback';
import { usePlaybackView as usePlayback } from '../services/rubix/playbackView';
import { player } from '../services/rubix/transport';
import { formatTime, IconButton } from './ui';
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
