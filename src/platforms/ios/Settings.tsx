import { NativeOfflineDownloads } from './OfflineDownloads';
import { useEffect, useState, type FormEvent } from 'react';
import { NativeAudioControls } from './AudioControls';
import { ThemeSettings } from '../../components/settings/ThemeSettings';
import { useApp, messageOf } from '../../stores/app';
import { useIOSShell } from './state';
import { iosAdapter, RubixShell } from './adapter';
import { applySessionResult } from './session';
import type { Preferences } from '../../types/app';
export function NativeConnection() {
  const endpoint = useIOSShell((s) => s.endpoint),
    session = useIOSShell((s) => s.session);
  const [address, setAddress] = useState(endpoint),
    [username, setUsername] = useState(session.username ?? ''),
    [password, setPassword] = useState(''),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState('');
  useEffect(() => setAddress(endpoint), [endpoint]);
  async function saveAddress() {
    const value = await iosAdapter.saveEndpoint(address);
    useIOSShell.setState({ endpoint: value });
    setAddress(value);
    return value;
  }
  async function signIn(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage('');
    try {
      await saveAddress();
      applySessionResult(await iosAdapter.login(username, password));
      setMessage('Connected to Navidrome.');
    } catch (error) {
      setMessage(messageOf(error));
    } finally {
      setPassword('');
      setBusy(false);
    }
  }
  async function reconnect() {
    setBusy(true);
    setMessage('');
    try {
      const result = await iosAdapter.restore();
      applySessionResult(result);
      setMessage(
        result.session.message ??
          (result.session.status === 'authenticated'
            ? 'Connected to Navidrome.'
            : 'Sign in to Navidrome.'),
      );
    } catch (error) {
      setMessage(messageOf(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="settings-section">
      <h2>Connection</h2>
      <form className="ios-connection-form" onSubmit={(event) => void signIn(event)}>
        <label>
          Rubix server address
          <input
            type="url"
            aria-label="Rubix server address"
            placeholder="https://machine.tailnet.ts.net:8443"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            disabled={busy}
          />
        </label>
        <button
          className="button secondary"
          type="button"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            setMessage('');
            void saveAddress()
              .then(() => setMessage('Server address saved.'))
              .catch((e) => setMessage(messageOf(e)))
              .finally(() => setBusy(false));
          }}
        >
          Save address
        </button>
        {session.status !== 'authenticated' && (
          <>
            <label>
              Username
              <input
                aria-label="Username"
                autoCapitalize="none"
                autoCorrect="off"
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                disabled={busy}
              />
            </label>
            <label>
              Password
              <input
                type="password"
                aria-label="Password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={busy}
              />
            </label>
            <button className="button" disabled={busy || !password || !username || !address}>
              {busy ? 'Connecting…' : 'Sign in'}
            </button>
          </>
        )}
      </form>
      <div className="settings-actions">
        {endpoint && (
          <button className="button secondary" disabled={busy} onClick={() => void reconnect()}>
            Reconnect
          </button>
        )}
        {session.namespace && (
          <button
            className="button secondary"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              void iosAdapter
                .logout()
                .then(applySessionResult)
                .catch((e) => setMessage(messageOf(e)))
                .finally(() => setBusy(false));
            }}
          >
            Sign out
          </button>
        )}
      </div>
      <p className="audio-note">
        Use the existing private Tailscale HTTPS endpoint on port 8443. The native session is stored
        in Keychain; the password is not saved.
      </p>
      {session.username && (
        <p className="audio-note">
          {session.status === 'authenticated' ? 'Connected' : 'Offline'} · {session.username}
        </p>
      )}
      {message && (
        <p role="status" className="audio-note">
          {message}
        </p>
      )}
    </section>
  );
}
export function IOSSettings() {
  const preferences = useApp((s) => s.snapshot!.preferences),
    info = useIOSShell((s) => s.info);
  const [message, setMessage] = useState(''),
    [usage, setUsage] = useState<{ bytes: number; limit: number }>();
  const storage = () => {
    void RubixShell.cacheUsage()
      .then(setUsage)
      .catch((e) => setMessage(messageOf(e)));
  };
  useEffect(storage, []);
  const save = (patch: Partial<Preferences>) => {
    void useApp
      .getState()
      .updatePreferences(patch)
      .catch((e) => setMessage(messageOf(e)));
  };
  return (
    <>
      <div className="page-heading">
        <h1>Settings</h1>
      </div>
      <NativeConnection />
      <NativeOfflineDownloads />
      <NativeAudioControls />
      <ThemeSettings />
      <section className="settings-section">
        <h2>Playback</h2>
        <label>
          Stream quality
          <select
            aria-label="Stream quality"
            value={preferences.streamQuality}
            onChange={(e) =>
              save({ streamQuality: e.target.value as Preferences['streamQuality'] })
            }
          >
            <option value="original">Original</option>
            <option value="320">MP3 · up to 320 kbps</option>
            <option value="192">MP3 · up to 192 kbps</option>
            <option value="128">MP3 · up to 128 kbps</option>
          </select>
        </label>
        <p className="audio-note">
          Quality changes apply to the next track load. Each track downloads completely before
          playback.
        </p>
        <label>
          App gain
          <input
            aria-label="App gain"
            type="range"
            min="0"
            max="1"
            step="0.01"
            value={preferences.volume}
            onChange={(e) => save({ volume: Number(e.target.value) })}
          />
        </label>
        <p className="audio-note">
          Use the iPhone volume buttons for output volume. Playback continues in the background with
          lock-screen controls. EQ and speed use the native audio engine.
        </p>
      </section>
      <section className="settings-section">
        <h2>Temporary cache</h2>
        <p>
          {usage
            ? `${(usage.bytes / 1048576).toFixed(1)} MB / ${Math.round(usage.limit / 1048576)} MB`
            : 'Reading storage…'}
        </p>
        <button className="button secondary" onClick={storage}>
          Refresh storage usage
        </button>
        <p className="audio-note">
          Cached tracks may play offline for the saved account. iOS may remove temporary files. This
          is not a permanent Downloads feature. Maximum track size: 256 MB.
        </p>
      </section>
      <section className="settings-section">
        <h2>Settings files</h2>
        <div className="settings-actions">
          <button
            className="button secondary"
            onClick={() =>
              void iosAdapter.exportSettings(preferences).catch((e) => setMessage(messageOf(e)))
            }
          >
            Export settings
          </button>
          <button
            className="button secondary"
            onClick={() =>
              void iosAdapter
                .importSettings()
                .then((value) => {
                  if (!value) return;
                  useApp
                    .getState()
                    .applySnapshot({ ...useApp.getState().snapshot!, preferences: value });
                  setMessage('Settings imported.');
                })
                .catch((e) => setMessage(messageOf(e)))
            }
          >
            Import settings
          </button>
        </div>
        <p className="audio-note">
          Files contain appearance and ordinary preferences. Credentials and server sessions are
          excluded.
        </p>
      </section>
      {info && (
        <section className="settings-section">
          <h2>Application</h2>
          <dl className="ios-build-info">
            <dt>Version</dt>
            <dd>{info.version}</dd>
            <dt>iOS build</dt>
            <dd>{info.build}</dd>
            <dt>Bundle identifier</dt>
            <dd>{info.bundleIdentifier}</dd>
          </dl>
        </section>
      )}
      {message && (
        <p role="status" className="audio-note">
          {message}
        </p>
      )}
    </>
  );
}
