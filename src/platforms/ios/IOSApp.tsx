import { useEffect, useRef, useState } from 'react';
import { useApp, messageOf } from '../../stores/app';
import { startThemeSync } from '../../services/theme/themes';
import { ThemeSettings } from '../../components/settings/ThemeSettings';
import { Empty, Loading } from '../../components/ui';
import { MobileHeader, MobileNavigation, type MobileTab } from '../../mobile/MobileChrome';
import { installMobileViewport } from '../../mobile/viewport';
import { StartupPresentation } from '../../startup/StartupPresentation';
import { useStartup } from '../../startup/state';
import { iosAdapter, RubixShell } from './adapter';
import { startIOSStartup, retryIOSStartup, useIOSShell } from './startup';
import '../../mobile/mobile.css';

function IOSSettings() {
  const preferences = useApp((s) => s.snapshot!.preferences);
  const endpoint = useIOSShell((s) => s.endpoint),
    info = useIOSShell((s) => s.info);
  const [address, setAddress] = useState(endpoint),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState('');
  async function saveAddress(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage('');
    try {
      const value = await iosAdapter.saveEndpoint(address);
      useIOSShell.setState({ endpoint: value });
      setAddress(value);
      setMessage('Server address saved.');
    } catch (error) {
      setMessage(messageOf(error));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <div className="page-heading">
        <h1>Settings</h1>
      </div>
      <ThemeSettings />
      <section className="settings-section">
        <h2>Connection</h2>
        <form onSubmit={(event) => void saveAddress(event)} className="ios-connection-form">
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
              onChange={(event) => setAddress(event.target.value)}
              disabled={busy}
            />
          </label>
          <button className="button secondary" disabled={busy}>
            {busy ? 'Saving…' : 'Save address'}
          </button>
        </form>
        <p className="audio-note">
          Use the existing private Tailscale HTTPS endpoint on port 8443. Server sign-in and
          playback are not included in this installation build.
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
                  const snapshot = useApp.getState().snapshot!;
                  useApp.getState().applySnapshot({ ...snapshot, preferences: value });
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
          <p className="audio-note">
            Installation build. Native audio, background playback and downloads have not been
            enabled.
          </p>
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

/** Milestone 1 shares Rubix's mobile chrome/themes and never starts browser playback. */
export default function IOSApp() {
  const startup = useStartup(),
    booting = useApp((s) => s.booting),
    route = useApp((s) => s.route),
    toast = useApp((s) => s.toast);
  const shell = useRef<HTMLDivElement>(null),
    scroll = useRef<HTMLElement>(null);
  const tab: MobileTab =
    route.page === 'settings'
      ? 'settings'
      : route.page === 'search'
        ? 'search'
        : route.page === 'albums'
          ? 'library'
          : 'home';
  useEffect(() => startThemeSync(), []);
  useEffect(() => {
    void startIOSStartup();
  }, []);
  useEffect(() => (shell.current ? installMobileViewport(shell.current) : undefined), []);
  useEffect(() => {
    scroll.current?.scrollTo(0, 0);
  }, [route]);
  useEffect(() => {
    let disposed = false,
      remove: (() => Promise<void>) | undefined;
    void RubixShell.addListener('appStateChange', ({ active }) => {
      if (!active || disposed || useApp.getState().booting) return;
      // M1 has no independent native player/queue to reconcile. Keep pending UI
      // preference edits intact when returning from the native document picker.
      void iosAdapter
        .read()
        .then((value) => {
          if (disposed) return;
          useIOSShell.setState({ info: value.info });
        })
        .catch((error) => {
          if (!disposed) useApp.getState().notify(messageOf(error));
        });
    })
      .then((listener) => {
        if (disposed) void listener.remove();
        else remove = () => listener.remove();
      })
      .catch(() => {
        /* Startup reports an unavailable bridge with Retry. */
      });
    return () => {
      disposed = true;
      void remove?.();
    };
  }, []);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(
      () => useApp.setState((s) => ({ toast: s.toast?.id === toast.id ? null : s.toast })),
      5500,
    );
    return () => clearTimeout(timer);
  }, [toast]);
  function navigate(value: MobileTab) {
    useApp.getState().navigate({ page: value === 'library' ? 'albums' : value });
  }
  return (
    <>
      <StartupPresentation {...startup} onRetry={() => void retryIOSStartup()} />
      <div className="mobile-app ios-shell" ref={shell}>
        {booting ? (
          <Loading label="Loading settings…" />
        ) : (
          <>
            <MobileHeader
              onBack={() => useApp.getState().back()}
              canBack={useApp.getState().history.length > 0}
            />
            <main className="mobile-content" ref={scroll}>
              {tab === 'settings' ? (
                <IOSSettings />
              ) : (
                <>
                  <div className="page-heading">
                    <h1>{tab === 'home' ? 'Home' : tab === 'search' ? 'Search' : 'Library'}</h1>
                  </div>
                  <Empty title="Library unavailable">
                    <span>
                      Server access and playback are not included in this installation build.
                    </span>
                    <button className="button secondary" onClick={() => navigate('settings')}>
                      Open settings
                    </button>
                  </Empty>
                </>
              )}
            </main>
            <MobileNavigation tab={tab} onNavigate={navigate} />
          </>
        )}
        {toast && (
          <div className="toast" role="status">
            {toast.message}
          </div>
        )}
      </div>
    </>
  );
}
