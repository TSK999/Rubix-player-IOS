import { ArrowDown, ArrowUp, ListMusic, X } from 'lucide-react';
import { useApp } from '../stores/app';
import { usePlayback } from '../stores/playback';
import { player } from '../services/rubix/transport';
import { Artwork, Empty, formatTime, IconButton } from './ui';

export function Queue() {
  const queue = usePlayback((state) => state.queue);
  const index = usePlayback((state) => state.index);
  return (
    <aside className="queue-panel" aria-label="Playback queue">
      <header>
        <div>
          <ListMusic size={17} />
          <h2>Queue</h2>
          <span>{queue.length}</span>
        </div>
        <IconButton label="Close queue" onClick={() => useApp.setState({ queueOpen: false })}>
          <X size={17} />
        </IconButton>
      </header>
      <div className="queue-toolbar">
        <span>Playing from this device</span>
        {import.meta.env.VITE_PLATFORM === 'web' && (
          <button
            className="text-link"
            disabled={queue.length < 2}
            onClick={() => player.clearExceptCurrent()}
          >
            Clear queue
          </button>
        )}
        <button
          className="text-link"
          disabled={index + 1 >= queue.length}
          onClick={() => player.clearUpcoming()}
        >
          Clear upcoming
        </button>
      </div>
      {!queue.length ? (
        <Empty title="Queue is empty" />
      ) : (
        <div className="queue-list">
          {queue.map((entry, i) => (
            <div key={entry.key} className={`queue-item ${i === index ? 'current' : ''}`}>
              <button className="queue-track" onClick={() => player.playIndex(i)}>
                <Artwork id={entry.track.coverArt} size={96} />
                <span>
                  <strong>{entry.track.title}</strong>
                  <small>{entry.track.artist || 'Unknown artist'}</small>
                </span>
                <span className="queue-time">{formatTime(entry.track.duration)}</span>
              </button>
              <div className="queue-actions">
                <IconButton
                  label={`Move ${entry.track.title} up`}
                  disabled={i === 0}
                  onClick={() => player.move(entry.key, -1)}
                >
                  <ArrowUp size={13} />
                </IconButton>
                <IconButton
                  label={`Move ${entry.track.title} down`}
                  disabled={i === queue.length - 1}
                  onClick={() => player.move(entry.key, 1)}
                >
                  <ArrowDown size={13} />
                </IconButton>
                <IconButton
                  label={`Remove ${entry.track.title} from queue`}
                  onClick={() => player.remove(entry.key)}
                >
                  <X size={14} />
                </IconButton>
              </div>
            </div>
          ))}
        </div>
      )}
    </aside>
  );
}
