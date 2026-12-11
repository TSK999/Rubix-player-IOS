import { Statistics } from '../../components/connected/Statistics';
import { useEffect, useRef, useState } from 'react';
import { useApp, messageOf } from '../../stores/app';
import { startThemeSync } from '../../services/theme/themes';
import { Loading } from '../../components/ui';
import { MobileHeader, MobileNavigation, type MobileTab } from '../../mobile/MobileChrome';
import { MiniPlayer } from '../../mobile/MiniPlayer';
import { Queue } from '../../components/Queue';
import { PlaylistDialog } from '../../components/PlaylistDialog';
import { installMobileViewport } from '../../mobile/viewport';
import { StartupPresentation } from '../../startup/StartupPresentation';
import { useStartup } from '../../startup/state';
import { iosAdapter } from './adapter';
import { startIOSStartup, retryIOSStartup, useIOSShell } from './startup';
import { startIOSBridgeSync, applySessionResult } from './session';
import { IOSSettings, NativeConnection } from './Settings';
import { NativeDialog, NativeDownloadStatus, NativeNowPlaying } from './NowPlaying';
import { queryClient } from '../../services/navidrome/api';
import {
  Home,
  Albums,
  AlbumDetail,
  Artists,
  ArtistDetail,
  Tracks,
  Favorites,
  Playlists,
  PlaylistDetail,
  SearchPage,
} from '../../pages/Library';
import '../../mobile/mobile.css';
function LibraryContent() {
  const route = useApp((s) => s.route);
  switch (route.page) {
    case 'statistics':
      return <Statistics />;
    case 'home':
      return <Home />;
    case 'albums':
      return (
        <>
          <div className="mobile-library-links">
            {(
              [
                ['Artists', 'artists'],
                ['Tracks', 'tracks'],
                ['Playlists', 'playlists'],
                ['Favorites', 'favorites'],
              ] as const
            ).map(([label, page]) => (
              <button key={page} onClick={() => useApp.getState().navigate({ page })}>
                {label}
              </button>
            ))}
          </div>
          <Albums />
        </>
      );
    case 'recent':
      return <Albums recentlyAdded />;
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
      return <SearchPage dismissKeyboardOnSubmit />;
    default:
      return null;
  }
}
export default function IOSApp() {
  const startup = useStartup(),
    booting = useApp((s) => s.booting),
    route = useApp((s) => s.route),
    toast = useApp((s) => s.toast),
    expanded = useApp((s) => s.expanded),
    queue = useApp((s) => s.queueOpen);
  const session = useIOSShell((s) => s.session),
    available = !!session.namespace;
  const shell = useRef<HTMLDivElement>(null),
    scroll = useRef<HTMLElement>(null);
  const [refreshing, setRefreshing] = useState(false);
  const tab: MobileTab =
    route.page === 'settings'
      ? 'settings'
      : route.page === 'search'
        ? 'search'
        : route.page === 'home'
          ? 'home'
          : 'library';
  useEffect(() => startThemeSync(), []);
  useEffect(() => {
    void startIOSStartup();
  }, []);
  useEffect(() => startIOSBridgeSync(), []);
  useEffect(() => (shell.current ? installMobileViewport(shell.current) : undefined), []);
  useEffect(() => {
    scroll.current?.scrollTo(0, 0);
  }, [route]);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(
      () => useApp.setState((s) => ({ toast: s.toast?.id === toast.id ? null : s.toast })),
      5500,
    );
    return () => clearTimeout(timer);
  }, [toast]);
  async function refresh() {
    if (refreshing) return;
    setRefreshing(true);
    try {
      applySessionResult(await iosAdapter.restore());
      await queryClient.invalidateQueries();
    } catch (e) {
      useApp.getState().notify(messageOf(e));
    } finally {
      setRefreshing(false);
    }
  }
  return (
    <>
      <StartupPresentation {...startup} onRetry={() => void retryIOSStartup()} />
      <div className="mobile-app ios-shell" ref={shell}>
        {booting ? (
          <Loading label="Loading settings…" />
        ) : (
          <>
            <div className="ios-main-shell" inert={expanded || queue}>
              <MobileHeader
                onBack={() => useApp.getState().back()}
                canBack={useApp.getState().history.length > 0}
                onRefresh={available && !refreshing ? () => void refresh() : undefined}
              />
              {session.status === 'offline' && (
                <div className="ios-offline-note" role="status">
                  {session.message ?? 'Offline library. Reconnect in Settings.'}
                </div>
              )}
              <main className="mobile-content" ref={scroll}>
                {route.page === 'settings' ? (
                  <IOSSettings />
                ) : available || route.page === 'statistics' ? (
                  <LibraryContent />
                ) : (
                  <>
                    <div className="page-heading">
                      <h1>
                        {tab === 'search' ? 'Search' : tab === 'library' ? 'Library' : 'Home'}
                      </h1>
                    </div>
                    <NativeConnection />
                    <button
                      className="button secondary"
                      onClick={() => useApp.getState().navigate({ page: 'settings' })}
                    >
                      Open settings
                    </button>
                  </>
                )}
              </main>
              <NativeDownloadStatus />
              <MiniPlayer />
              <MobileNavigation
                tab={tab}
                onNavigate={(value) =>
                  useApp.getState().navigate({ page: value === 'library' ? 'albums' : value })
                }
              />
            </div>
            {expanded && !queue && <NativeNowPlaying />}
            {queue && (
              <NativeDialog
                label="Queue"
                className="ios-queue-dialog"
                close={() => useApp.setState({ queueOpen: false })}
              >
                <Queue />
              </NativeDialog>
            )}
            <PlaylistDialog />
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
