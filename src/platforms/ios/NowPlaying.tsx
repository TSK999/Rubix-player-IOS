import { useEffect, useRef, type ReactNode } from 'react';
import { ChevronDown, ListMusic } from 'lucide-react';
import { useApp } from '../../stores/app';
import { usePlayback, currentTrack } from '../../stores/playback';
import { Artwork, IconButton, formatTime } from '../../components/ui';
import { Transport, SeekControl } from '../../components/TransportControls';
import { NativeAudioControls } from './AudioControls';
import { useIOSPlayback } from './player';
import { player } from '../../services/rubix/transport';
export function NativeDialog({
  label,
  className = '',
  close,
  children,
}: {
  label: string;
  className?: string;
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLElement>(null),
    onClose = useRef(close);
  onClose.current = close;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const root = ref.current;
    root?.querySelector<HTMLElement>('button')?.focus();
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose.current();
      }
      if (event.key === 'Tab' && root) {
        const nodes = [
          ...root.querySelectorAll<HTMLElement>(
            'button:not(:disabled),input:not(:disabled),select:not(:disabled),[tabindex="0"]',
          ),
        ];
        const first = nodes[0],
          last = nodes.at(-1);
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }
    };
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('keydown', key);
      previous?.focus();
    };
  }, []);
  return (
    <section ref={ref} className={className} role="dialog" aria-modal="true" aria-label={label}>
      {children}
    </section>
  );
}
export function NativeDownloadStatus() {
  const s = useIOSPlayback((v) => v.native);
  if (s?.status !== 'loading') return null;
  return (
    <div className="ios-download-status" role="status">
      Buffering stream
      {s.downloadTotal
        ? ` · ${Math.min(100, Math.round((100 * s.downloadBytes) / s.downloadTotal))}%`
        : s.downloadBytes
          ? ` · ${(s.downloadBytes / 1048576).toFixed(1)} MB`
          : '…'}
      {s.downloadTotal && (
        <progress aria-label="Track download" max={s.downloadTotal} value={s.downloadBytes} />
      )}
    </div>
  );
}
export function NativeNowPlaying() {
  const track = usePlayback(currentTrack),
    error = usePlayback((s) => s.error),
    s = useIOSPlayback((v) => v.native);
  if (!track) return null;
  const source = [
    track.suffix?.toUpperCase(),
    track.bitRate ? `${track.bitRate} kbps` : null,
    track.samplingRate ? `${track.samplingRate} Hz` : null,
    track.bitDepth ? `${track.bitDepth}-bit` : null,
    track.channelCount ? `${track.channelCount} channels` : null,
  ]
    .filter(Boolean)
    .join(' · ');
  const delivered = s?.delivered;
  return (
    <NativeDialog
      label="Now Playing"
      className="mobile-now"
      close={() => useApp.setState({ expanded: false })}
    >
      <div className="mobile-now-content">
        <header>
          <IconButton
            label="Close Now Playing"
            onClick={() => useApp.setState({ expanded: false })}
          >
            <ChevronDown size={26} />
          </IconButton>
          <span>Now Playing</span>
          <IconButton label="Queue" onClick={() => useApp.setState({ queueOpen: true })}>
            <ListMusic size={24} />
          </IconButton>
        </header>
        <Artwork id={track.coverArt} size={1000} className="now-cover" eager />
        <div className="now-track">
          <div>
            <h1>{track.title}</h1>
            <p>{track.artist || 'Unknown artist'}</p>
            <small>{track.album}</small>
          </div>
        </div>
        <SeekControl />
        <Transport large />
        <NativeDownloadStatus />
        {error && (
          <p className="inline-error" role="alert">
            {error}
          </p>
        )}
        <button className="button secondary" onClick={() => player.stop()}>
          Stop
        </button>
        <NativeAudioControls />
        <section className="settings-section">
          <h2>Audio Info</h2>
          {source && <p>Source: {source}</p>}
          {delivered && (
            <p>
              Delivered: {delivered.codec} · {delivered.sampleRate} Hz · {delivered.channels}{' '}
              channels{delivered.bitDepth ? ` · ${delivered.bitDepth}-bit` : ''} ·{' '}
              {formatTime(delivered.duration)}
            </p>
          )}
          <p className="audio-note">
            {s?.fromCache
              ? 'Playing a cached file.'
              : 'Streaming progressively from your music server.'}{' '}
            Output uses iOS audio processing. Playback continues in the background.
          </p>
        </section>
      </div>
    </NativeDialog>
  );
}
