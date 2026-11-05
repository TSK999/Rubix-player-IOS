import { LibrarySettings } from '../platforms/desktop/LibrarySettings';
import { ThemeSettings } from '../components/settings/ThemeSettings';
import { BackgroundSettings, PlayerSettings } from '../components/settings/PlayerSettings';
import { DiscordSettings } from '../components/settings/DiscordSettings';
import { AdvancedSettings } from '../components/settings/AdvancedSettings';
import { SpeedPitch, ReverbControls } from '../components/audio/EffectsControls';
import { useEffect, useState, type ReactNode } from 'react';
import { enable, disable, isEnabled } from '@tauri-apps/plugin-autostart';
import { ChevronDown, LoaderCircle, RefreshCw, Server, Unplug } from 'lucide-react';
import { connection, queryClient } from '../services/navidrome/api';
import { useApp, messageOf } from '../stores/app';
import { refreshLibrary, clearLibraryCache } from '../platforms/desktop/synchronization';
import { player } from '../services/playback/engine';
import type { Preferences } from '../types/app';
import { VisualizerControls } from '../components/audio/AudioPanel';

function Setting({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <div className="setting-row">
      <div>
        <strong>{title}</strong>
        {description && <p>{description}</p>}
      </div>
      <div className="setting-control">{children}</div>
    </div>
  );
}
function Toggle({
  label,
  checked,
  change,
  disabled = false,
}: {
  label: string;
  checked: boolean;
  change: (value: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <button
      className={`toggle ${checked ? 'checked' : ''}`}
      role="switch"
      aria-label={label}
      aria-checked={checked}
      disabled={disabled}
      onClick={() => change(!checked)}
    >
      <span />
    </button>
  );
}

export function Settings() {
  const snapshot = useApp((state) => state.snapshot)!;
  const preferences = snapshot.preferences;
  const currentCategory = useApp((state) => state.settingsCategory);
  const [libraryTab, setLibraryTab] = useState(false);
  const category = libraryTab ? 'library' : currentCategory;
  const [busy, setBusy] = useState<string>();
  const [autoStart, setAutoStart] = useState(false);
  const [autoError, setAutoError] = useState(false);
  const [edit, setEdit] = useState(false);
  const [url, setUrl] = useState(snapshot.server?.url ?? '');
  const [username, setUsername] = useState(snapshot.server?.username ?? '');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string>();
  const [status, setStatus] = useState('Connected');
  useEffect(() => {
    void isEnabled()
      .then(setAutoStart)
      .catch(() => setAutoError(true));
  }, []);
  async function run(key: string, operation: () => Promise<void>) {
    setBusy(key);
    setError(undefined);
    try {
      await operation();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(undefined);
    }
  }
  function update(patch: Partial<Preferences>) {
    void useApp
      .getState()
      .updatePreferences(patch)
      .then(() => player.prepareNext())
      .catch(() => {});
  }
  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">Application</p>
          <h1>Settings</h1>
        </div>
        <span className="version">v{snapshot.version}</span>
      </div>
      <div className="settings-tabs" role="tablist" aria-label="Settings categories">
        {(['appearance', 'player', 'audio', 'integrations', 'advanced'] as const).map((key) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={category === key}
            onClick={() => {
              setLibraryTab(false);
              useApp.setState({ settingsCategory: key });
            }}
          >
            {key[0].toUpperCase() + key.slice(1)}
          </button>
        ))}
        <button
          type="button"
          role="tab"
          aria-selected={libraryTab}
          onClick={() => setLibraryTab(true)}
        >
          Library &amp; Metadata
        </button>
      </div>
      {libraryTab && <LibrarySettings />}
      {error && (
        <div role="alert" className="inline-error settings-error">
          {error}
        </div>
      )}
      {category === 'integrations' && (
        <section className="settings-section">
          <h2>Server</h2>
          <div className="server-details">
            <Server size={20} />
            <div>
              <strong>{snapshot.server?.url}</strong>
              <span>{snapshot.server?.username}</span>
            </div>
            <span className={`status-pill ${status !== 'Connected' ? 'warning' : ''}`}>
              <i />
              {status}
            </span>
          </div>
          <div className="settings-actions">
            <button
              className="button secondary"
              disabled={!!busy}
              onClick={() =>
                void run('reconnect', async () => {
                  setStatus('Checking…');
                  try {
                    const result = await connection.reconnect();
                    player.pause();
                    useApp.getState().applySnapshot(result);
                    player.clear();
                    setStatus('Connected');
                  } catch (e) {
                    setStatus('Unavailable');
                    throw e;
                  }
                })
              }
            >
              {busy === 'reconnect' ? (
                <LoaderCircle size={14} className="spin" />
              ) : (
                <RefreshCw size={14} />
              )}
              Reconnect
            </button>
            <button
              className="button secondary"
              disabled={!!busy}
              onClick={() =>
                void run('refresh', async () => {
                  await refreshLibrary();
                  useApp.getState().notify('Library refreshed.');
                })
              }
            >
              Refresh library
            </button>
            <button className="button secondary" disabled={!!busy} onClick={() => setEdit(!edit)}>
              Edit connection
              <ChevronDown size={14} />
            </button>
            <button
              className="button danger"
              disabled={!!busy}
              onClick={() =>
                void run('disconnect', async () => {
                  await connection.disconnect();
                  player.clear();
                  player.forgetHistory();
                  await queryClient.cancelQueries();
                  queryClient.clear();
                  useApp.setState({
                    snapshot: { ...snapshot, connected: false, server: null },
                    route: { page: 'home' },
                    history: [],
                    queueOpen: false,
                    expanded: false,
                  });
                })
              }
            >
              <Unplug size={14} />
              Disconnect
            </button>
          </div>
          {edit && (
            <form
              className="server-edit"
              autoComplete="off"
              onSubmit={(event) => {
                event.preventDefault();
                void run('connect', async () => {
                  const result = await connection.connect(url, username, password);
                  setPassword('');
                  player.clear();
                  player.forgetHistory();
                  await queryClient.cancelQueries();
                  queryClient.clear();
                  useApp.getState().applySnapshot(result);
                  player.initialize(result.preferences.volume);
                  setEdit(false);
                  setStatus('Connected');
                });
              }}
            >
              <label htmlFor="edit-url">Server URL</label>
              <input
                id="edit-url"
                type="url"
                required
                value={url}
                onChange={(e) => setUrl(e.target.value)}
              />
              <label htmlFor="edit-username">Username</label>
              <input
                id="edit-username"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
              />
              <label htmlFor="edit-password">Password</label>
              <input
                id="edit-password"
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="current-password"
              />
              <button className="button mt-5" disabled={!!busy || !password}>
                Save connection
              </button>
            </form>
          )}
        </section>
      )}
      {category === 'integrations' && <DiscordSettings />}
      {category === 'audio' && (
        <section className="settings-section">
          <h2>Playback</h2>
          <Setting
            title="Streaming quality"
            description="Original avoids transcoding. Changes apply to the next track."
          >
            <select
              aria-label="Streaming quality"
              value={preferences.streamQuality}
              onChange={(e) =>
                update({ streamQuality: e.target.value as Preferences['streamQuality'] })
              }
            >
              <option value="original">Original</option>
              <option value="320">MP3 · up to 320 kbps</option>
              <option value="192">MP3 · up to 192 kbps</option>
              <option value="128">MP3 · up to 128 kbps</option>
            </select>
          </Setting>
          <Setting
            title="Default volume"
            description="Also updated when you adjust the player volume."
          >
            <input
              aria-label="Default volume"
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={preferences.volume}
              onChange={(e) => {
                const volume = Number(e.target.value);
                player.setVolume(volume);
                update({ volume });
              }}
            />
            <span className="setting-value">{Math.round(preferences.volume * 100)}%</span>
          </Setting>

          <Setting
            title="Audio output"
            description="Uses the default Windows output device and shared audio mixer."
          >
            <span className="secondary-text small">System default</span>
          </Setting>
        </section>
      )}
      {category === 'audio' && (
        <section className="settings-section">
          <h2>Audio visualization</h2>
          <SpeedPitch />
          <ReverbControls />
          <VisualizerControls showCanvas={false} />
          <button
            className="button secondary"
            onClick={() => useApp.setState({ audioPanel: true, audioTab: 'equalizer' })}
          >
            Open equalizer
          </button>
          <button
            className="button secondary"
            onClick={() => useApp.setState({ audioPanel: true, audioTab: 'info' })}
          >
            Audio information
          </button>
        </section>
      )}
      {category === 'appearance' && (
        <>
          <ThemeSettings />
          <BackgroundSettings />
        </>
      )}
      {category === 'appearance' && (
        <section className="settings-section">
          <h2>Interface</h2>

          <Setting title="Compact layout" description="Reduces track row height.">
            <Toggle
              label="Compact layout"
              checked={preferences.compact}
              change={(value) => update({ compact: value })}
            />
          </Setting>
          <Setting title="Interface scale">
            <select
              aria-label="Interface scale"
              value={preferences.interfaceScale}
              onChange={(e) => update({ interfaceScale: Number(e.target.value) })}
            >
              {[0.85, 0.9, 1, 1.1, 1.2].map((value) => (
                <option key={value} value={value}>
                  {Math.round(value * 100)}%
                </option>
              ))}
            </select>
          </Setting>
        </section>
      )}
      {category === 'player' && (
        <>
          <PlayerSettings />
          <section className="settings-section">
            <h2>Queue</h2>{' '}
            <Setting
              title="Preload next track"
              description="Reduces delays between tracks. Sample-accurate gapless playback is not implemented."
            >
              <Toggle
                label="Preload next track"
                checked={preferences.preloadNext}
                change={(value) => update({ preloadNext: value })}
              />
            </Setting>
          </section>
        </>
      )}
      {category === 'advanced' && (
        <section className="settings-section">
          <h2>Application</h2>
          <Setting
            title="Start with Windows"
            description={
              autoError
                ? 'Startup registration is unavailable.'
                : 'Launch Rubix Player when you sign in.'
            }
          >
            <Toggle
              label="Start with Windows"
              checked={autoStart}
              disabled={!!busy || autoError}
              change={(value) =>
                void run('autostart', async () => {
                  if (value) await enable();
                  else await disable();
                  setAutoStart(value);
                })
              }
            />
          </Setting>
          <Setting
            title="Minimize to tray on close"
            description="Use Quit in the tray menu to exit."
          >
            <Toggle
              label="Minimize to tray on close"
              checked={preferences.minimizeToTray}
              change={(value) => update({ minimizeToTray: value })}
            />
          </Setting>
          <Setting
            title="Local cache"
            description="Clear library and cover-art caches, then load fresh data. Playback history and settings are kept."
          >
            <button
              className="button secondary"
              disabled={!!busy}
              onClick={() =>
                void run('cache', async () => {
                  await clearLibraryCache();
                  useApp.getState().notify('Library cache cleared and synchronized.');
                })
              }
            >
              Clear cache
            </button>
          </Setting>
          <Setting title="Rubix Player" description="Desktop Navidrome client · Tauri 2 / WebView2">
            <span className="secondary-text small">Version {snapshot.version}</span>
          </Setting>
          <div className="keyboard-notes">
            <span>
              Ctrl K <small>Search</small>
            </span>
            <span>
              Space <small>Play / Pause</small>
            </span>
            <span>
              Ctrl ← / → <small>Previous / Next</small>
            </span>
          </div>
        </section>
      )}
      {category === 'advanced' && <AdvancedSettings />}
    </>
  );
}
