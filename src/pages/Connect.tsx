import { ConnectedControls } from '../components/connected/ConnectedControls';
import { useState, type FormEvent } from 'react';
import { ArrowRight, Eye, EyeOff, LoaderCircle, LockKeyhole, Server } from 'lucide-react';
import { connection, desktopAvailable, queryClient } from '../services/navidrome/api';
import { useApp, messageOf } from '../stores/app';
import { player } from '../services/rubix/transport';
import { IconButton } from '../components/ui';

export function Connect() {
  const snapshot = useApp((state) => state.snapshot);
  const startupError = useApp((state) => state.startupError);
  const [url, setUrl] = useState(snapshot?.server?.url ?? '');
  const [username, setUsername] = useState(snapshot?.server?.username ?? '');
  const [password, setPassword] = useState('');
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(snapshot?.restoreError ?? startupError);
  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const next = await connection.connect(url, username, password);
      setPassword('');
      queryClient.clear();
      useApp.getState().applySnapshot(next);
      player.initialize(next.preferences.volume);
    } catch (error) {
      setError(messageOf(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="connect-page">
      <div className="connect-shell">
        <div className="connect-brand">
          <div className="rubix-mark large">
            <span />
            <span />
            <span />
            <span />
          </div>
          <span>Rubix Player</span>
        </div>
        <div className="connect-card">
          <div className="connect-heading">
            <Server size={20} />
            <ConnectedControls />
            <h1>Connect Server</h1>
          </div>
          <p className="secondary-text mb-7">Enter your Navidrome server details.</p>
          <form onSubmit={(event) => void submit(event)} autoComplete="off">
            <label htmlFor="server-url">Server URL</label>
            <input
              id="server-url"
              type="url"
              placeholder="http://100.x.x.x:4533"
              value={url}
              onChange={(event) => setUrl(event.target.value)}
              required
              disabled={busy}
              spellCheck={false}
              autoCapitalize="off"
            />
            <label htmlFor="username">Username</label>
            <input
              id="username"
              autoComplete="username"
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              required
              disabled={busy}
              spellCheck={false}
              autoCapitalize="off"
            />
            <label htmlFor="password">Password</label>
            <div className="password-input">
              <input
                id="password"
                type={visible ? 'text' : 'password'}
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
                disabled={busy}
              />
              <IconButton
                label={visible ? 'Hide password' : 'Show password'}
                onClick={() => setVisible(!visible)}
              >
                {visible ? <EyeOff size={16} /> : <Eye size={16} />}
              </IconButton>
            </div>
            {error && (
              <div className="inline-error" role="alert">
                {error}
              </div>
            )}
            {!desktopAvailable && (
              <div className="inline-notice">
                Open the Tauri desktop application to connect. Browser mode cannot access secure
                credential storage or the audio bridge.
              </div>
            )}
            <button
              className="button connect-button"
              disabled={busy || !desktopAvailable || !url.trim() || !username.trim() || !password}
            >
              {busy ? (
                <>
                  <LoaderCircle className="spin" size={16} />
                  Connecting…
                </>
              ) : (
                <>
                  Connect
                  <ArrowRight size={17} />
                </>
              )}
            </button>
          </form>
          <p className="credential-note">
            <LockKeyhole size={13} />
            Credentials are saved in your operating system credential store.
          </p>
        </div>
        <p className="connect-footnote">Navidrome · OpenSubsonic API</p>
      </div>
    </main>
  );
}
