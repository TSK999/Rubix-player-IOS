import { useState, useEffect } from 'react';
import { RubixShell } from './adapter';
import { useIOSShell } from './state';
import { usePlayback, currentTrack } from '../../stores/playback';
import { useApp, messageOf } from '../../stores/app';
export function NativeOfflineDownloads() {
  const account = useIOSShell((s) => s.session.namespace),
    track = usePlayback(currentTrack),
    [items, setItems] = useState<
      Awaited<ReturnType<NonNullable<typeof RubixShell.offlineTracks>>>['items']
    >([]),
    [busy, setBusy] = useState(''),
    [progress, setProgress] = useState(''),
    [error, setError] = useState('');
  const refresh = async () => {
    if (RubixShell.offlineTracks) setItems((await RubixShell.offlineTracks()).items);
  };
  useEffect(() => {
    setItems([]);
    if (account) void refresh().catch(() => {});
  }, [account]);
  useEffect(() => {
    let stopped = false;
    let remove: (() => Promise<void>) | undefined;
    void RubixShell.addListener('downloadProgress', (value) => {
      if (!stopped)
        setProgress(
          value.total
            ? `${Math.floor((100 * value.bytes) / value.total)}%`
            : `${Math.round(value.bytes / 1048576)} MB`,
        );
    })
      .then((handle) => {
        if (stopped) void handle.remove();
        else remove = () => handle.remove();
      })
      .catch(() => {});
    return () => {
      stopped = true;
      void remove?.();
    };
  }, []);
  if (!account) return null;
  return (
    <section className="settings-section">
      <h3>Offline downloads</h3>
      <p className="audio-note">
        Downloads are optional. Up to 2 GB of explicitly saved tracks stay on this device until
        removed.
      </p>
      {track && (
        <button
          className="button secondary"
          disabled={!!busy || !RubixShell.downloadTrack}
          onClick={() => {
            setBusy(track.id);
            setError('');
            setProgress('Starting…');
            void RubixShell.downloadTrack!({
              track,
              quality: useApp.getState().snapshot?.preferences.streamQuality ?? 'original',
            })
              .then(refresh)
              .catch((e) => setError(messageOf(e)))
              .finally(() => {
                setBusy('');
                setProgress('');
              });
          }}
        >
          Download current track
        </button>
      )}
      {busy && (
        <div role="status">
          Downloading · {progress}{' '}
          <button
            className="button secondary"
            onClick={() => void RubixShell.cancelDownload?.({ id: busy })}
          >
            Cancel
          </button>
        </div>
      )}
      <p>
        {items.length} tracks ·{' '}
        {(items.reduce((sum, item) => sum + item.bytes, 0) / 1048576).toFixed(1)} MB
      </p>
      {items.map((item) => (
        <div className="connected-device" key={`${item.track.id}:${item.quality}`}>
          <span>
            {item.track.title}
            <small>
              {item.quality === 'original' ? 'Original' : `${item.quality} kbps`} ·{' '}
              {(item.bytes / 1048576).toFixed(1)} MB
            </small>
          </span>
          <button
            className="button secondary"
            onClick={() =>
              void RubixShell.removeDownload?.({ id: item.track.id, quality: item.quality })
                .then(refresh)
                .catch((e) => setError(messageOf(e)))
            }
          >
            Remove
          </button>
        </div>
      ))}
      {error && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
