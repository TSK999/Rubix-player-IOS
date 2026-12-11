import './platforms/desktop/library.css';
import { DesktopLibraryRuntime, useLibraryStatus } from './platforms/desktop/library';
import { Component, useEffect, useRef, useState, type ErrorInfo, type ReactNode } from 'react';
import { listen } from '@tauri-apps/api/event';
import { RefreshCw, X } from 'lucide-react';
import { useApp, messageOf } from './stores/app';
import { refreshLibrary } from './platforms/desktop/synchronization';
import { usePlayback } from './stores/playback';
import { desktopAvailable } from './services/navidrome/api';
import { player } from './services/rubix/transport';
import { ConnectedControls } from './components/connected/ConnectedControls';
import { Statistics } from './components/connected/Statistics';
import { Titlebar } from './layouts/Titlebar';
import { BackButton, Sidebar } from './layouts/Sidebar';
import { PlayerBar } from './components/PlaybackControls';
import { Queue } from './components/Queue';
import { PlaylistDialog } from './components/PlaylistDialog';
import { IconButton, Loading } from './components/ui';
import { Connect } from './pages/Connect';
import {
  AlbumDetail,
  Albums,
  ArtistDetail,
  Artists,
  Favorites,
  Home,
  PlaylistDetail,
  Playlists,
  SearchPage,
  Tracks,
} from './platforms/desktop/DesktopLibraryPages';
import { Settings } from './pages/Settings';
import { NowPlaying } from './pages/NowPlaying';
import { AudioPanel } from './components/audio/AudioPanel';
import { MetadataEditor } from './components/MetadataEditor';
import { startDiscordSync } from './services/discord';
import { FullscreenPlayer } from './components/fullscreen/FullscreenPlayer';
import { setFullscreen, matchesFullscreenShortcut } from './services/fullscreen/controller';
import { startThemeSync } from './services/theme/themes';
import { StartupScreen } from './startup/StartupScreen';
import { startDesktopStartup } from './startup/coordinator';

function CurrentPage() {
  const route = useApp((state) => state.route);
  switch (route.page) {
    case 'home':
      return <Home />;
    case 'albums':
      return <Albums key="albums" />;
    case 'recent':
      return <Albums key="recent" recentlyAdded />;
    case 'album':
      return <AlbumDetail key={route.id} id={route.id} />;
    case 'artists':
      return <Artists />;
    case 'artist':
      return <ArtistDetail key={route.id} id={route.id} />;
    case 'tracks':
      return <Tracks />;
    case 'playlists':
      return <Playlists />;
    case 'playlist':
      return <PlaylistDetail key={route.id} id={route.id} />;
    case 'favorites':
      return <Favorites />;
    case 'search':
      return <SearchPage />;
    case 'statistics':
      return <Statistics />;
    case 'settings':
      return <Settings />;
  }
}
class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(_error: Error, _info: ErrorInfo) {
    /* Never log server payloads or request URLs. */
  }
  render() {
    return this.state.failed ? (
      <div className="error-state" role="alert">
        <h2>This view could not be displayed.</h2>
        <button className="button secondary" onClick={() => this.setState({ failed: false })}>
          Try again
        </button>
      </div>
    ) : (
      this.props.children
    );
  }
}

export default function App() {
  const booting = useApp((state) => state.booting);
  const connected = useApp((state) => !!state.snapshot?.connected);
  const libraryStatus = useLibraryStatus();
  const queueOpen = useApp((state) => state.queueOpen);
  const expanded = useApp((state) => state.expanded);
  const audioPanel = useApp((state) => state.audioPanel);
  const route = useApp((state) => state.route);
  const toast = useApp((state) => state.toast);
  const scale = useApp((state) => state.snapshot?.preferences.interfaceScale ?? 1);
  const content = useRef<HTMLDivElement>(null);
  const [refreshing, setRefreshing] = useState(false);
  const playing = usePlayback((state) => state.status === 'playing');
  const fullscreen = useApp((s) => s.fullscreen);
  useEffect(() => (desktopAvailable ? startDiscordSync() : undefined), []);
  useEffect(() => startThemeSync(), []);
  useEffect(() => {
    void startDesktopStartup();
  }, []);
  useEffect(() => {
    content.current?.scrollTo(0, 0);
  }, [route]);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (document.documentElement.classList.contains('rubix-starting')) return;
      const target = event.target as HTMLElement;
      const editable = target.closest(
        'input, textarea, select, [contenteditable="true"], [role="dialog"]',
      );
      const app = useApp.getState();
      if (
        connected &&
        !event.repeat &&
        matchesFullscreenShortcut(
          event,
          app.snapshot?.preferences.experience?.fullscreen.shortcut ?? 'F11',
        ) &&
        !document.querySelector('[aria-modal="true"]')
      ) {
        event.preventDefault();
        void setFullscreen(!app.fullscreen);
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k' && connected) {
        event.preventDefault();
        const search = () => {
          useApp.getState().navigate({ page: 'search' });
          requestAnimationFrame(() => document.getElementById('global-search')?.focus());
        };
        if (app.fullscreen)
          void setFullscreen(false).then((actual) => {
            if (actual === false) search();
          });
        else search();
        return;
      }
      if (event.key === 'Escape') {
        if (
          app.fullscreen &&
          !app.audioPanel &&
          !app.queueOpen &&
          !document.querySelector('[aria-modal="true"],[role="menu"]')
        ) {
          event.preventDefault();
          void setFullscreen(false);
          return;
        }
        useApp.setState({ expanded: false, queueOpen: false, audioPanel: false });
        return;
      }
      if (editable || target.closest('button') || !connected) return;
      if (event.code === 'Space') {
        event.preventDefault();
        player.toggle();
      }
      if (event.ctrlKey && event.key === 'ArrowRight') {
        event.preventDefault();
        player.next();
      }
      if (event.ctrlKey && event.key === 'ArrowLeft') {
        event.preventDefault();
        player.previous();
      }
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [connected]);
  useEffect(() => {
    if (!desktopAvailable) return;
    let disposed = false;
    let stop: (() => void) | undefined;
    void listen<string>('rubix:transport', (event) => {
      if (event.payload === 'toggle') player.toggle();
      if (event.payload === 'next') player.next();
    }).then((unlisten) => {
      if (disposed) unlisten();
      else stop = unlisten;
    });
    return () => {
      disposed = true;
      stop?.();
    };
  }, []);
  useEffect(() => {
    if (!desktopAvailable) return;
    let disposed = false;
    let off: (() => void) | undefined;
    void listen<boolean>('rubix:visibility', (event) =>
      useApp.setState({ windowVisible: event.payload }),
    ).then((stop) => {
      if (disposed) stop();
      else off = stop;
    });
    return () => {
      disposed = true;
      off?.();
    };
  }, []);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(
      () =>
        useApp.setState((state) => ({ toast: state.toast?.id === toast.id ? null : state.toast })),
      5500,
    );
    return () => clearTimeout(timer);
  }, [toast]);
  useEffect(() => {
    document.documentElement.style.fontSize = `${scale * 14}px`;
  }, [scale]);
  return (
    <>
      <StartupScreen />
      <DesktopLibraryRuntime />
      <div className="application">
        {!fullscreen && <Titlebar />}
        {booting ? (
          <Loading label="Opening Rubix Player…" />
        ) : !connected && !libraryStatus.data?.cachedAvailable && route.page !== 'statistics' ? (
          <Connect />
        ) : (
          <>
            <div className="desktop-view" hidden={fullscreen}>
              <div className="application-body">
                <Sidebar />
                <div className="main-column">
                  <div className="content-toolbar">
                    <BackButton />
                    <div className="toolbar-right">
                      <ConnectedControls />
                      <span className="toolbar-status">{playing ? 'Playing' : 'Library'}</span>
                      <IconButton
                        label="Refresh library"
                        disabled={refreshing}
                        onClick={() => {
                          setRefreshing(true);
                          void refreshLibrary()
                            .then(() => useApp.getState().notify('Library refreshed.'))
                            .catch((error) => useApp.getState().notify(messageOf(error)))
                            .finally(() => setRefreshing(false));
                        }}
                      >
                        <RefreshCw size={15} className={refreshing ? 'spin' : ''} />
                      </IconButton>
                    </div>
                  </div>
                  {!connected && (
                    <div className="library-banner" role="status">
                      Offline · Browsing the cached library. Reconnect in Settings to stream music.
                    </div>
                  )}
                  {libraryStatus.data?.scan?.running && (
                    <div className="library-banner" role="status">
                      {libraryStatus.data.scan.operation || 'Synchronizing library'} ·{' '}
                      {libraryStatus.data.scan.completed} / {libraryStatus.data.scan.total || '…'}{' '}
                      albums
                    </div>
                  )}
                  {libraryStatus.data?.scan?.error && !libraryStatus.data.scan.running && (
                    <div className="library-banner" role="alert">
                      {libraryStatus.data.scan.error} Cached library data is retained.
                    </div>
                  )}
                  <div className="main-content" ref={content}>
                    <ErrorBoundary key={route.page}>
                      <CurrentPage />
                    </ErrorBoundary>
                  </div>
                  {expanded && <NowPlaying />}
                </div>
                {queueOpen && <Queue />}
              </div>
              <PlayerBar />
            </div>
            {fullscreen && <FullscreenPlayer />}
            <PlaylistDialog />
            <MetadataEditor />
            {audioPanel && <AudioPanel />}
          </>
        )}
        {toast && (
          <div className="toast" role="status">
            <span>{toast.message}</span>
            <IconButton
              label="Dismiss notification"
              onClick={() => useApp.setState({ toast: null })}
            >
              <X size={15} />
            </IconButton>
          </div>
        )}
      </div>
    </>
  );
}
