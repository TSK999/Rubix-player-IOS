import { useEffect, useState } from 'react';
import { useApp, messageOf } from '../stores/app';
import { connection, queryClient } from '../services/navidrome/api';
import { player } from '../services/rubix/transport';
import { ThemeSettings } from '../components/settings/ThemeSettings';
import { VisualizerControls } from '../components/audio/AudioPanel';
import { SpeedPitch } from '../components/audio/EffectsControls';
import { accountKey, offlineSession, selectFile } from '../platforms/web/adapter';
import {
  useDownloads,
  clearDownloads,
  cancelDownload,
  cancelAllDownloads,
} from '../platforms/web/downloads';
import {
  records,
  putBackground,
  removeBackground,
  type BackgroundRecord,
} from '../platforms/web/storage';
import { prepareBackground } from '../platforms/web/images';
import { clearPalettes } from '../services/artwork/palette';
import type { BackgroundPreferences } from '../types/experience';
import { usePlayback } from '../stores/playback';
import { mediaAdapter } from '../platforms/media';
const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;
function BackgroundSettings() {
  const experience = useApp((s) => s.snapshot!.preferences.experience),
    p = experience.fullscreen.layout.background;
  const [assets, setAssets] = useState<BackgroundRecord[]>([]),
    [error, setError] = useState('');
  const refresh = () =>
    records<BackgroundRecord>('backgrounds', accountKey())
      .then(setAssets)
      .catch((e) => setError(messageOf(e)));
  useEffect(() => {
    void refresh();
  }, []);
  function change(patch: Partial<BackgroundPreferences>) {
    void useApp
      .getState()
      .updateExperience({
        fullscreen: {
          ...experience.fullscreen,
          layout: { ...experience.fullscreen.layout, background: { ...p, ...patch } },
        },
      })
      .catch(() => {});
  }
  async function importImage() {
    try {
      if (assets.length >= 8) throw Error('Remove a background before importing more. Maximum 8.');
      const file = await selectFile('image/png,image/jpeg,image/gif');
      if (!file) return;
      const image = await prepareBackground(file),
        key = crypto.randomUUID();
      await putBackground({
        key,
        namespace: accountKey(),
        blob: image.blob,
        poster: image.poster,
        name: file.name.slice(0, 100),
        animated: image.animated,
      });
      await refresh();
      change({ asset: key, mode: image.animated ? 'animated' : 'image' });
      setError('');
    } catch (e) {
      setError(messageOf(e));
    }
  }
  return (
    <section className="settings-section">
      <h2>Now Playing background</h2>
      <label className="inline-field">
        Background
        <select
          aria-label="Now Playing background"
          value={p.mode}
          onChange={(e) => change({ mode: e.target.value as BackgroundPreferences['mode'] })}
        >
          <option value="default">Default charcoal</option>
          <option value="artwork">Album artwork</option>
          <option value="solid">Solid color</option>
          <option value="image">Custom image</option>
          <option value="animated">Animated GIF</option>
        </select>
      </label>
      {p.mode === 'solid' && (
        <label>
          Color
          <input
            aria-label="Background color"
            type="color"
            value={p.color}
            onChange={(e) => change({ color: e.target.value })}
          />
        </label>
      )}
      {['image', 'animated'].includes(p.mode) && (
        <>
          <select
            aria-label="Saved background"
            value={p.asset ?? ''}
            onChange={(e) => change({ asset: e.target.value || null })}
          >
            <option value="">Choose background</option>
            {assets.map((a) => (
              <option key={a.key} value={a.key}>
                {a.name}
              </option>
            ))}
          </select>
          <div className="settings-actions">
            <button className="button secondary" onClick={() => void importImage()}>
              Import PNG / JPEG / GIF
            </button>
            <button
              className="button secondary"
              disabled={!p.asset}
              onClick={() => {
                void removeBackground(p.asset!)
                  .then(refresh)
                  .then(() => change({ asset: null, mode: 'default' }))
                  .catch((e) => setError(messageOf(e)));
              }}
            >
              Remove selected
            </button>
          </div>
          <label className="check-control">
            <input
              type="checkbox"
              checked={p.paused}
              onChange={(e) => change({ paused: e.target.checked })}
            />
            Pause animation
          </label>
        </>
      )}
      <label className="inline-field">
        Image fit
        <select
          value={p.fit}
          onChange={(e) => change({ fit: e.target.value as BackgroundPreferences['fit'] })}
        >
          <option value="cover">Cover</option>
          <option value="contain">Contain</option>
          <option value="stretch">Stretch</option>
        </select>
      </label>
      <label className="inline-field">
        Position
        <select
          value={p.position}
          onChange={(e) =>
            change({ position: e.target.value as BackgroundPreferences['position'] })
          }
        >
          <option value="center">Center</option>
          <option value="top">Top</option>
          <option value="bottom">Bottom</option>
          <option value="custom">Custom</option>
        </select>
      </label>
      {(
        [
          ['Blur', 'blur', 0, 40],
          ['Dimming', 'dimming', 0, 100],
          ['Brightness', 'brightness', 0, 200],
          ['Saturation', 'saturation', 0, 200],
          ['Opacity', 'opacity', 0, 100],
          ...(p.position === 'custom'
            ? [
                ['Horizontal', 'x', 0, 100],
                ['Vertical', 'y', 0, 100],
              ]
            : []),
        ] as [
          string,
          'blur' | 'dimming' | 'brightness' | 'saturation' | 'opacity' | 'x' | 'y',
          number,
          number,
        ][]
      ).map(([label, key, min, max]) => (
        <label className="mobile-setting-range" key={key}>
          <span>
            {label}
            <output>
              {p[key]}
              {key === 'blur' ? ' px' : '%'}
            </output>
          </span>
          <input
            type="range"
            aria-label={`Background ${label}`}
            min={min}
            max={max}
            value={p[key]}
            onChange={(e) => change({ [key]: Number(e.target.value) })}
          />
        </label>
      ))}
      <p className="audio-note">
        Original GIF frames animate in the browser. Pause, reduced motion and hidden views use a
        still preview. Imported files stay on this device and may be evicted by iOS.
      </p>
      {error && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
export function MobileSettings() {
  const [category, setCategory] = useState('Appearance'),
    [storage, setStorage] = useState<StorageEstimate>(),
    [message, setMessage] = useState('');
  const snapshot = useApp((s) => s.snapshot!),
    downloads = useDownloads((s) => s.items),
    progress = useDownloads((s) => s.progress),
    errors = useDownloads((s) => s.errors);
  const shuffle = usePlayback((s) => s.shuffle),
    repeat = usePlayback((s) => s.repeat);
  const save = useApp((s) => s.updatePreferences);
  useEffect(() => {
    void navigator.storage
      ?.estimate?.()
      .then(setStorage)
      .catch(() => {});
  }, [downloads]);
  async function signOut() {
    try {
      cancelAllDownloads();
      await clearDownloads();
      player.clear();
      queryClient.clear();
      await connection.disconnect();
      useApp.setState({
        snapshot: null,
        expanded: false,
        audioPanel: false,
        queueOpen: false,
        route: { page: 'home' },
      });
    } catch (e) {
      setMessage(messageOf(e));
    }
  }
  return (
    <>
      <div className="page-heading">
        <h1>Settings</h1>
      </div>
      <div className="mobile-settings-tabs" role="tablist" aria-label="Settings categories">
        {['Appearance', 'Playback', 'Library', 'Connection', 'Storage'].map((c) => (
          <button role="tab" aria-selected={category === c} key={c} onClick={() => setCategory(c)}>
            {c}
          </button>
        ))}
      </div>
      {category === 'Appearance' ? (
        <>
          <ThemeSettings />
          <BackgroundSettings />
          <section className="settings-section">
            <VisualizerControls showCanvas={false} />
          </section>
        </>
      ) : category === 'Playback' ? (
        <>
          <section className="settings-section">
            <SpeedPitch />
          </section>
          <section className="settings-section">
            <h2>Audio processing</h2>
            <label className="inline-field">
              Playback path
              <select
                aria-label="Playback path"
                value={mediaAdapter.processing === false ? 'media' : 'effects'}
                onChange={(e) => {
                  player.pause();
                  localStorage.setItem('rubix.web.audio-mode', e.target.value);
                  location.reload();
                }}
              >
                <option value="effects">Effects · Web Audio</option>
                <option value="media">Compatibility · media element</option>
              </select>
            </label>
            <p className="audio-note">
              Changing the path reloads Rubix. Effects enables EQ, reverb and analysis. If iOS
              interrupts processed audio when locked, try Compatibility, which disables those
              effects. Speed and Media Session remain available where supported.
            </p>
            <div className="settings-actions">
              {(['equalizer', 'reverb', 'visualizer', 'info'] as const).map((t) => (
                <button
                  className="button secondary"
                  key={t}
                  onClick={() => useApp.setState({ audioPanel: true, audioTab: t })}
                >
                  {
                    {
                      equalizer: 'Equalizer',
                      reverb: 'Reverb',
                      visualizer: 'Visualizer',
                      info: 'Audio Info',
                    }[t]
                  }
                </button>
              ))}
            </div>
            <label className="inline-field">
              Stream quality
              <select
                aria-label="Stream quality"
                value={snapshot.preferences.streamQuality}
                onChange={(e) =>
                  void save({
                    streamQuality: e.target.value as typeof snapshot.preferences.streamQuality,
                  }).catch(() => {})
                }
              >
                <option value="original">Original</option>
                <option value="320">MP3 · up to 320 kbps</option>
                <option value="192">MP3 · up to 192 kbps</option>
                <option value="128">MP3 · up to 128 kbps</option>
              </select>
            </label>
            <p className="audio-note">
              Applies to the next track and new downloads. Supported formats depend on iOS Safari;
              MP3 is the compatibility option. Processed audio is not bit-perfect.
            </p>
          </section>
          <section className="settings-section">
            <h2>Queue</h2>
            <div className="settings-actions">
              <button className="button secondary" onClick={() => player.toggleShuffle()}>
                Shuffle: {shuffle ? 'On' : 'Off'}
              </button>
              <button className="button secondary" onClick={() => player.cycleRepeat()}>
                Repeat: {repeat}
              </button>
              <button className="button secondary" onClick={() => player.clearUpcoming()}>
                Clear upcoming
              </button>
            </div>
            <p className="audio-note">
              Queue and modes are saved on this device. Restoring the app never starts audio
              automatically.
            </p>
          </section>
        </>
      ) : category === 'Library' ? (
        <section className="settings-section">
          <h2>Library</h2>
          <p>
            Album sorting is available in Albums. Favorites are saved by Navidrome; recent playback
            is recorded on this device.
          </p>
          <button
            className="button secondary"
            onClick={() => {
              player.forgetHistory();
              setMessage('Recent playback cleared on this device.');
            }}
          >
            Clear recent playback
          </button>
        </section>
      ) : category === 'Connection' ? (
        <section className="settings-section">
          <h2>Navidrome</h2>
          <p>
            {offlineSession() ? 'Offline library' : `Signed in as ${snapshot.server?.username}`}
          </p>
          <p>
            Windows connects to Navidrome at its configured local address. iPhone connects to the
            private HTTPS tailnet hostname on port 8443.
          </p>
          <p className="audio-note">
            If disconnected, open Tailscale on both devices and verify Windows is running. Rebooting
            the web server ends the session; sign in again. AdGuard and Docker settings are
            independent.
          </p>
          <button
            className="button secondary"
            onClick={() =>
              void connection
                .reconnect()
                .then((s) => {
                  useApp.getState().applySnapshot(s);
                  setMessage('Session connected.');
                })
                .catch((e) => setMessage(messageOf(e)))
            }
          >
            Check session
          </button>
          <button className="button secondary" onClick={() => void signOut()}>
            Sign out and remove downloads
          </button>
        </section>
      ) : (
        <>
          <section className="settings-section">
            <h2>Storage</h2>
            <p>
              {downloads.length} downloaded tracks ·{' '}
              {mb(downloads.reduce((n, x) => n + x.bytes, 0))}
            </p>
            {storage && (
              <p>
                Origin usage {mb(storage.usage ?? 0)} · quota {mb(storage.quota ?? 0)}
              </p>
            )}
            <div className="settings-actions">
              <button
                className="button secondary"
                onClick={() =>
                  void navigator.storage
                    ?.persist?.()
                    .then((ok) =>
                      setMessage(
                        ok ? 'Persistent storage granted.' : 'Browser controls storage retention.',
                      ),
                    )
                    .catch((e) => setMessage(messageOf(e)))
                }
              >
                Request persistent storage
              </button>
              <button
                className="button secondary"
                onClick={() =>
                  void clearDownloads()
                    .then(() => setMessage('Downloads removed.'))
                    .catch((e) => setMessage(messageOf(e)))
                }
              >
                Clear downloads
              </button>
              <button
                className="button secondary"
                onClick={() => {
                  queryClient.clear();
                  clearPalettes();
                  setMessage('Library and artwork caches cleared. Downloads retained.');
                }}
              >
                Clear library cache
              </button>
            </div>
            <p className="audio-note">
              Downloads are intentionally stored on this device and can play offline without an
              active server session. Sign out removes this account’s downloaded audio. iOS can evict
              browser data; keep originals in Navidrome. Downloads only continue while the app is
              active.
            </p>
          </section>
          <section className="settings-section">
            <h2>Downloads</h2>
            {Object.entries(progress).map(([key, value]) => (
              <div className="download-progress" key={key}>
                <span>{value < 0 ? mb(-value) : `${Math.round(value * 100)}%`}</span>
                {value >= 0 && <progress max="1" value={value} />}
                <button
                  className="button secondary"
                  onClick={() => cancelDownload(decodeURIComponent(key.split(':')[1]))}
                >
                  Cancel
                </button>
              </div>
            ))}
            {Object.entries(errors)
              .filter(([, v]) => v)
              .map(([k, v]) => (
                <p className="inline-error" key={k}>
                  {v}
                </p>
              ))}
            {!Object.keys(progress).length && <p className="muted">No downloads in progress.</p>}
          </section>
        </>
      )}
      {message && (
        <p className="audio-note" role="status">
          {message}
        </p>
      )}
    </>
  );
}
