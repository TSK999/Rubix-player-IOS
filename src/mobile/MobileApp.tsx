import { MobileHeader, MobileNavigation } from './MobileChrome';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  ChevronLeft,
  ChevronDown,
  ListMusic,
  Play,
  Pause,
  X,
  Download,
  Heart,
  Music2,
} from 'lucide-react';
import { useApp, messageOf } from '../stores/app';
import { usePlayback, currentTrack } from '../stores/playback';
import { connection, queryClient } from '../services/navidrome/api';
import { player } from '../services/playback/engine';
import { startThemeSync } from '../services/theme/themes';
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
} from '../pages/Library';
import { Artwork, Empty, ErrorState, IconButton, Loading } from '../components/ui';
import {
  Transport,
  SeekControl,
  TrackFavorite,
  VolumeControl,
} from '../components/PlaybackControls';
import { Queue } from '../components/Queue';
import { PlaylistDialog } from '../components/PlaylistDialog';
import { AudioPanel } from '../components/audio/AudioPanel';
import { Visualizer } from '../components/audio/Visualizer';
import { MobileSettings } from './MobileSettings';
import { MobileBackground } from './MobileBackground';
import { MobileTracks } from './MobileTracks';
import {
  loadDownloads,
  offlineTrackUrl,
  offlineCoverUrl,
  downloaded,
  useDownloads,
  cancelAllDownloads,
} from '../platforms/web/downloads';
import { mediaAdapter } from '../platforms/media';
import { persistWebQueue, restoreWebQueue } from '../platforms/web/playbackState';
import { offlineSession } from '../platforms/web/adapter';
import './mobile.css';
import { clearPalettes } from '../services/artwork/palette';
import { installMobileViewport } from './viewport';

mediaAdapter.track = offlineTrackUrl;
mediaAdapter.cover = offlineCoverUrl;
mediaAdapter.quality = (track) => {
  const value = offlineTrackUrl(track) ? downloaded(track)?.quality : undefined;
  return value && ['original', '320', '192', '128'].includes(value)
    ? (value as 'original' | '320' | '192' | '128')
    : undefined;
};
try {
  mediaAdapter.processing = localStorage.getItem('rubix.web.audio-mode') !== 'media';
} catch {
  mediaAdapter.processing = true;
}
let stopPersist: (() => void) | undefined;
async function applyConnection(snapshot: Awaited<ReturnType<typeof connection.bootstrap>>) {
  clearPalettes();
  stopPersist?.();
  useApp.getState().applySnapshot(snapshot);
  if (snapshot.connected) {
    await loadDownloads().catch(() =>
      useApp.getState().notify('Download storage unavailable. Streaming is still available.'),
    );
    player.initialize(snapshot.preferences.volume);
    restoreWebQueue();
    stopPersist = persistWebQueue();
  }
}
function Login() {
  const [username, setUsername] = useState(''),
    [password, setPassword] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const snapshot = await connection.connect('', username, password);
      setPassword('');
      queryClient.clear();
      await applyConnection(snapshot);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="mobile-login">
      <img src="/icons/apple-touch-icon.png" alt="Rubix Player" width="76" height="76" />
      <h1>Rubix Player</h1>
      <p>Sign in to your Navidrome library.</p>
      <form onSubmit={(e) => void submit(e)}>
        <label>
          Username
          <input
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            required
            value={username}
            onChange={(e) => setUsername(e.target.value)}
          />
        </label>
        <label>
          Password
          <input
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        <button className="button" disabled={busy}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
      {error && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
      <p className="audio-note">
        Use your private Tailscale HTTPS address on iPhone. The Windows server connects to Navidrome
        on port 4533.
      </p>
      <details>
        <summary>Install on iPhone</summary>
        <p>
          Connect Tailscale, open this HTTPS address in Safari, then Share → Add to Home Screen.
          Open Rubix from the Home Screen.
        </p>
      </details>
    </main>
  );
}
function LibraryRoot({ downloads }: { downloads: () => void }) {
  const navigate = useApp((s) => s.navigate);
  return (
    <>
      <div className="page-heading">
        <h1>Library</h1>
      </div>
      <div className="mobile-library-links">
        {(
          [
            ['Albums', 'albums'],
            ['Artists', 'artists'],
            ['Tracks', 'tracks'],
            ['Playlists', 'playlists'],
            ['Favorites', 'favorites'],
            ['Recently Added', 'recent'],
          ] as const
        ).map(([label, page]) => (
          <button key={page} onClick={() => navigate({ page })}>
            <Music2 size={19} />
            <span>{label}</span>
            <ChevronLeft className="chevron-forward" size={18} />
          </button>
        ))}
        <button onClick={downloads}>
          <Download size={19} />
          <span>Downloaded</span>
          <ChevronLeft className="chevron-forward" size={18} />
        </button>
      </div>
    </>
  );
}
function DownloadsPage() {
  const items = useDownloads((s) => s.items);
  return (
    <>
      <div className="page-heading">
        <div>
          <p className="eyebrow">On this device</p>
          <h1>Downloaded</h1>
        </div>
      </div>
      {items.length ? (
        <MobileTracks tracks={items.map((x) => x.track)} />
      ) : (
        <Empty title="No downloads">
          Choose Download track from a track’s options. Browser storage can be cleared by iOS.
        </Empty>
      )}
    </>
  );
}
function Page() {
  const route = useApp((s) => s.route);
  switch (route.page) {
    case 'home':
      return <Home />;
    case 'albums':
      return <Albums />;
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
function MiniPlayer() {
  const track = usePlayback(currentTrack),
    status = usePlayback((s) => s.status),
    time = usePlayback((s) => s.time),
    duration = usePlayback((s) => s.duration);
  if (!track) return null;
  return (
    <section className="mobile-mini" aria-label="Mini player">
      <div
        className="mini-progress"
        style={{ width: `${duration ? Math.min(100, (time / duration) * 100) : 0}%` }}
      />
      <button
        className="mini-open"
        aria-label="Open Now Playing"
        onClick={() => useApp.setState({ expanded: true })}
      >
        <Artwork id={track.coverArt} size={128} />
        <span>
          <strong>{track.title}</strong>
          <small>{track.artist || 'Unknown artist'}</small>
        </span>
      </button>
      <IconButton label={status === 'playing' ? 'Pause' : 'Play'} onClick={() => player.toggle()}>
        {status === 'playing' ? (
          <Pause fill="currentColor" size={22} />
        ) : (
          <Play fill="currentColor" size={22} />
        )}
      </IconButton>
    </section>
  );
}
function NowPlaying() {
  const track = usePlayback(currentTrack),
    error = usePlayback((s) => s.error),
    settings = useApp((s) => s.snapshot!.preferences),
    background = settings.experience.fullscreen.layout.background;
  if (!track) return null;
  const audio = (tab: ReturnType<typeof useApp.getState>['audioTab']) =>
    useApp.setState({ audioPanel: true, audioTab: tab, queueOpen: false });
  return (
    <section className="mobile-now" role="dialog" aria-modal="true" aria-label="Now Playing">
      <MobileBackground preferences={background} />
      <div className="mobile-now-content">
        <header>
          <IconButton
            label="Close Now Playing"
            onClick={() => useApp.setState({ expanded: false })}
          >
            <ChevronDown size={26} />
          </IconButton>
          <span>Now Playing</span>
          <IconButton
            label="Queue"
            onClick={() => useApp.setState({ queueOpen: true, audioPanel: false })}
          >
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
          <TrackFavorite />
        </div>
        <SeekControl />
        <Transport large />
        {error && (
          <p className="inline-error" role="alert">
            {error}
          </p>
        )}
        <div className="now-audio-links">
          <button onClick={() => audio('speed')}>
            {settings.audio.speed.toFixed(2)}×<small>Speed &amp; Pitch</small>
          </button>
          <button onClick={() => audio('equalizer')}>
            EQ<small>Equalizer</small>
          </button>
          <button onClick={() => audio('reverb')}>
            Reverb<small>{settings.audio.reverbEnabled ? 'On' : 'Off'}</small>
          </button>
          <button onClick={() => audio('visualizer')}>
            Visualizer<small>{settings.audio.visualizerMode}</small>
          </button>
        </div>
        <div className="mobile-now-visualizer">
          <Visualizer />
        </div>
        <VolumeControl />
        <p className="audio-note">
          If iOS interrupts audio, tap Play to resume. Use MP3 quality if a source format cannot
          play.
        </p>
      </div>
    </section>
  );
}
export default function MobileApp() {
  const booting = useApp((s) => s.booting),
    connected = useApp((s) => s.snapshot?.connected),
    route = useApp((s) => s.route),
    expanded = useApp((s) => s.expanded),
    audioPanel = useApp((s) => s.audioPanel),
    queue = useApp((s) => s.queueOpen),
    toast = useApp((s) => s.toast),
    startupError = useApp((s) => s.startupError);
  const [tab, setTab] = useState<'home' | 'search' | 'library' | 'settings'>('home'),
    [root, setRoot] = useState(false),
    [downloads, setDownloads] = useState(false),
    [online, setOnline] = useState(navigator.onLine),
    [update, setUpdate] = useState<ServiceWorker | null>(null);
  const started = useRef(false),
    shell = useRef<HTMLDivElement>(null),
    scroll = useRef<HTMLElement>(null);
  useEffect(() => (shell.current ? installMobileViewport(shell.current) : undefined), []);
  useEffect(() => startThemeSync(), []);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void connection
      .bootstrap()
      .then(applyConnection)
      .catch((e) => useApp.setState({ booting: false, startupError: messageOf(e) }));
  }, []);
  useEffect(() => {
    scroll.current?.scrollTo(0, 0);
  }, [route, tab, downloads, root]);
  useEffect(() => {
    const on = () => setOnline(navigator.onLine),
      interrupted = () => {
        player.pause();
        useApp.getState().notify('Audio was interrupted by iOS. Tap Play to resume.');
      },
      visibility = () => useApp.setState({ windowVisible: !document.hidden });
    window.addEventListener('online', on);
    window.addEventListener('offline', on);
    window.addEventListener('rubix:audio-interrupted', interrupted);
    document.addEventListener('visibilitychange', visibility);
    // Feature-detected WebKit Audio Session API; no silent keep-alive tracks.
    try {
      const nav = navigator as Navigator & { audioSession?: { type: string } };
      if (nav.audioSession) nav.audioSession.type = 'playback';
    } catch {
      /* Optional platform API. */
    }
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', on);
      window.removeEventListener('rubix:audio-interrupted', interrupted);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, []);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(
      () => useApp.setState((s) => ({ toast: s.toast?.id === toast.id ? null : s.toast })),
      5500,
    );
    return () => clearTimeout(t);
  }, [toast]);
  useEffect(() => {
    if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
    let disposed = false;
    void navigator.serviceWorker
      .register('/sw.js', { type: 'module', scope: '/' })
      .then((reg) => {
        if (disposed) return;
        if (reg.waiting) setUpdate(reg.waiting);
        reg.addEventListener('updatefound', () => {
          const worker = reg.installing;
          worker?.addEventListener('statechange', () => {
            if (worker.state === 'installed' && navigator.serviceWorker.controller)
              setUpdate(worker);
          });
        });
      })
      .catch(() =>
        useApp.getState().notify('Offline support could not install. Streaming still works.'),
      );
    return () => {
      disposed = true;
    };
  }, []);
  function nav(next: typeof tab) {
    setTab(next);
    setRoot(next === 'library');
    setDownloads(false);
    useApp
      .getState()
      .navigate({ page: next === 'library' ? 'home' : next === 'settings' ? 'settings' : next });
  }
  function openDownloads() {
    setDownloads(true);
    setRoot(false);
    setTab('library');
    useApp.getState().navigate({ page: 'home' });
  }
  return (
    <div className="mobile-app" ref={shell}>
      {booting ? (
        <Loading label="Opening Rubix Player…" />
      ) : !connected ? (
        <>
          <Login />
          {startupError && <ErrorState error={new Error(startupError)} />}
        </>
      ) : (
        <>
          <MobileHeader
            onBack={() => {
              if (downloads) {
                setDownloads(false);
                setRoot(true);
              } else useApp.getState().back();
            }}
            onRefresh={() => void queryClient.invalidateQueries()}
          />
          {(!online || offlineSession()) && (
            <div className="mobile-connection-note">
              Offline library <button onClick={openDownloads}>Open downloads</button>
            </div>
          )}
          <main
            className={`mobile-content${route.page === 'home' && !root && !downloads ? ' mobile-home' : ''}`}
            ref={scroll}
          >
            {route.page === 'settings' ? (
              <MobileSettings />
            ) : downloads && route.page === 'home' ? (
              <DownloadsPage />
            ) : root && route.page === 'home' ? (
              <LibraryRoot downloads={openDownloads} />
            ) : (
              <>
                <Page />
                {route.page === 'home' && (
                  <button
                    className="button secondary mobile-favorites"
                    onClick={() => useApp.getState().navigate({ page: 'favorites' })}
                  >
                    <Heart size={17} />
                    Favorites
                  </button>
                )}
              </>
            )}
          </main>
          <MiniPlayer />
          <MobileNavigation tab={tab} onNavigate={nav} />
          {expanded && <NowPlaying />}
          {queue && <Queue />}
          {audioPanel && <AudioPanel />}
          <PlaylistDialog />
        </>
      )}
      {update && (
        <div className="mobile-update" role="status">
          <span>Update available</span>
          <button
            onClick={() => {
              player.pause();
              cancelAllDownloads();
              navigator.serviceWorker.addEventListener(
                'controllerchange',
                () => location.reload(),
                { once: true },
              );
              update.postMessage({ type: 'activate-update' });
            }}
          >
            Reload
          </button>
          <IconButton label="Dismiss update" onClick={() => setUpdate(null)}>
            <X size={17} />
          </IconButton>
        </div>
      )}
      {toast && (
        <div className="toast" role="status">
          <span>{toast.message}</span>
          <IconButton label="Dismiss notification" onClick={() => useApp.setState({ toast: null })}>
            <X size={18} />
          </IconButton>
        </div>
      )}
    </div>
  );
}
