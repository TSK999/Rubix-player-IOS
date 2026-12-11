import { useEffect, useState, type FormEvent } from 'react';
import {
  useRubixAccount,
  signInRubix,
  signUpRubix,
  signOutRubix,
  requestPasswordRecovery,
  updateRubixProfile,
} from '../../services/rubix/auth';
import { rubixClient } from '../../services/rubix/client';
import { useConnect, revokeDevice } from '../../services/rubix/connect';
import { deviceIdentity, linkServer, linkedServer } from '../../services/rubix/identity';
import { useListening } from '../../services/rubix/listening';
import { useApp, messageOf } from '../../stores/app';
import type { ServerRow } from '../../services/rubix/database.types';
import { useConnectedUI } from './ConnectedControls';
export function AccountPanel() {
  const account = useRubixAccount(),
    devices = useConnect((s) => s.registered),
    sync = useListening();
  const [mode, setMode] = useState<'signin' | 'signup' | 'recovery'>('signin'),
    [email, setEmail] = useState(''),
    [password, setPassword] = useState(''),
    [username, setUsername] = useState(''),
    [display, setDisplay] = useState(''),
    [avatar, setAvatar] = useState('');
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState(''),
    [error, setError] = useState(''),
    [servers, setServers] = useState<ServerRow[]>([]),
    [serverId, setServerId] = useState(''),
    [serverName, setServerName] = useState('Music server');
  const user = account.session?.user.id;
  useEffect(() => {
    setUsername(account.profile?.username ?? '');
    setDisplay(account.profile?.display_name ?? '');
    setAvatar(account.profile?.avatar_url ?? '');
  }, [account.profile]);
  useEffect(() => {
    let disposed = false;
    if (user)
      void rubixClient()
        .from('player_server_instances')
        .select('*')
        .eq('user_id', user)
        .then(({ data, error }) => {
          if (!disposed && !error) {
            setServers(data ?? []);
            setServerId(linkedServer(user) ?? '');
          }
        });
    return () => {
      disposed = true;
    };
  }, [user]);
  async function run(work: () => Promise<unknown>, success = '') {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await work();
      setMessage(success);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    await run(async () => {
      if (mode === 'recovery') {
        await requestPasswordRecovery(email);
        setMessage('If this email has an account, a recovery link will arrive shortly.');
      } else if (mode === 'signup') {
        const result = await signUpRubix(email, password, username);
        setPassword('');
        if (!result.session) setMessage('Account created. Verify your email before signing in.');
      } else {
        await signInRubix(email, password);
        setPassword('');
      }
    });
  }
  return (
    <div className="connected-account">
      <p className="audio-note">
        Your Rubix Launcher account connects devices and listening history. Navidrome remains your
        music server.
      </p>
      {!account.session ? (
        <>
          <div className="connected-tabs">
            {(['signin', 'signup', 'recovery'] as const).map((value) => (
              <button key={value} aria-pressed={mode === value} onClick={() => setMode(value)}>
                {value === 'signin'
                  ? 'Sign in'
                  : value === 'signup'
                    ? 'Create account'
                    : 'Recover password'}
              </button>
            ))}
          </div>
          <form className="connected-form" onSubmit={(e) => void submit(e)}>
            <label>
              Email
              <input
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </label>
            {mode === 'signup' && (
              <label>
                Username
                <input
                  autoComplete="username"
                  required
                  minLength={3}
                  maxLength={20}
                  pattern="[A-Za-z0-9_]+"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                />
              </label>
            )}
            {mode !== 'recovery' && (
              <label>
                Password
                <input
                  type="password"
                  autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </label>
            )}
            <button className="button" disabled={busy}>
              {busy
                ? 'Please wait…'
                : mode === 'signin'
                  ? 'Sign in'
                  : mode === 'signup'
                    ? 'Create account'
                    : 'Send recovery link'}
            </button>
          </form>
        </>
      ) : (
        <>
          <p>
            <strong>
              {account.profile?.display_name ||
                account.profile?.username ||
                account.session.user.email}
            </strong>
          </p>
          <form
            className="connected-form"
            onSubmit={(e) => {
              e.preventDefault();
              void run(
                () =>
                  updateRubixProfile({
                    username,
                    display_name: display,
                    avatar_url: avatar || null,
                  }),
                'Profile saved.',
              );
            }}
          >
            <label>
              Username
              <input
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                required
                maxLength={20}
              />
            </label>
            <label>
              Display name
              <input value={display} onChange={(e) => setDisplay(e.target.value)} maxLength={100} />
            </label>
            <label>
              Profile picture URL
              <input
                type="url"
                value={avatar}
                onChange={(e) => setAvatar(e.target.value)}
                placeholder="https://…"
              />
            </label>
            <button className="button secondary" disabled={busy}>
              Save profile
            </button>
          </form>
          <section className="settings-section">
            <h3>Music server identity</h3>
            <p className="audio-note">
              Link the same server on every device. Private addresses and music passwords stay on
              this device.
            </p>
            <select
              aria-label="Linked Rubix music server"
              value={serverId}
              onChange={(e) => setServerId(e.target.value)}
            >
              <option value="">Choose a server</option>
              {servers.map((s) => (
                <option key={s.server_id} value={s.server_id}>
                  {s.name}
                </option>
              ))}
            </select>
            <button
              className="button secondary"
              disabled={busy || !serverId}
              onClick={() =>
                void run(async () => {
                  linkServer(user!, serverId);
                }, 'Music server linked.')
              }
            >
              Link this device
            </button>
            <div className="connected-row">
              <input
                aria-label="New server name"
                maxLength={100}
                value={serverName}
                onChange={(e) => setServerName(e.target.value)}
              />
              <button
                className="button secondary"
                disabled={busy || !serverName.trim()}
                onClick={() =>
                  void run(async () => {
                    const id = crypto.randomUUID();
                    const { error } = await rubixClient()
                      .from('player_server_instances')
                      .insert({ user_id: user!, server_id: id, name: serverName.trim() });
                    if (error)
                      throw Error(
                        'Server registration failed. The backend deployment may still be pending.',
                      );
                    linkServer(user!, id);
                    setServerId(id);
                    setServers((s) => [
                      ...s,
                      {
                        user_id: user!,
                        server_id: id,
                        name: serverName.trim(),
                        created_at: new Date().toISOString(),
                      },
                    ]);
                  }, 'Server registered and linked.')
                }
              >
                Register server
              </button>
            </div>
          </section>
          <section className="settings-section">
            <h3>Devices</h3>
            <label>
              Device name
              <input
                defaultValue={localStorage.getItem('rubix.player.device-name') ?? ''}
                maxLength={100}
                placeholder="My Rubix device"
                onBlur={(e) => {
                  localStorage.setItem(
                    'rubix.player.device-name',
                    e.target.value.trim() || 'Rubix device',
                  );
                  window.dispatchEvent(new Event('rubix:server-link'));
                }}
              />
            </label>
            {devices.length ? (
              devices.map((device) => (
                <div className="connected-device" key={device.device_id}>
                  <span>
                    {device.name}
                    {device.device_id === deviceIdentity() ? ' · This device' : ''}
                    <small>
                      {device.platform} ·{' '}
                      {device.revoked_at
                        ? 'Revoked'
                        : `Last seen ${new Date(device.last_seen_at).toLocaleString()}`}
                    </small>
                  </span>
                  <button
                    className="button secondary"
                    disabled={busy || !!device.revoked_at}
                    onClick={() =>
                      void run(
                        () => revokeDevice(device.device_id),
                        'Player access revoked. Existing access tokens expire within their remaining lifetime.',
                      )
                    }
                  >
                    Revoke
                  </button>
                </div>
              ))
            ) : (
              <p className="audio-note">
                Device registration becomes available after the backend package is applied.
              </p>
            )}
          </section>
          <section className="settings-section">
            <h3>Listening</h3>
            <p className="audio-note">
              {sync.status}
              {sync.pending ? ` · ${sync.pending} pending` : ''}
            </p>
            <button
              className="button secondary"
              onClick={() => {
                useConnectedUI.setState({ panel: null });
                useApp.getState().navigate({ page: 'statistics' });
              }}
            >
              Listening statistics
            </button>
          </section>
          {account.recovery && (
            <form
              className="connected-form"
              onSubmit={(e) => {
                e.preventDefault();
                void run(async () => {
                  const { error } = await rubixClient().auth.updateUser({ password });
                  if (error) throw error;
                  setPassword('');
                  useRubixAccount.setState({ recovery: false });
                }, 'Password updated.');
              }}
            >
              <label>
                New password
                <input
                  type="password"
                  minLength={8}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </label>
              <button className="button" disabled={busy}>
                Update password
              </button>
            </form>
          )}
          <div className="connected-row">
            <button
              className="button secondary"
              disabled={busy}
              onClick={() => void run(() => signOutRubix('local'))}
            >
              Sign out this device
            </button>
            <button
              className="button secondary"
              disabled={busy}
              onClick={() => void run(() => signOutRubix('global'))}
            >
              Sign out all Rubix sessions
            </button>
          </div>
        </>
      )}
      {(error || account.error) && (
        <p className="inline-error" role="alert">
          {error || account.error}
        </p>
      )}
      {message && <p role="status">{message}</p>}
    </div>
  );
}
