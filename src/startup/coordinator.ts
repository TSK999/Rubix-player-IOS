import { useStartup, type StartupPhase } from './state';
export { useStartup, STARTUP_MESSAGES, type StartupPhase } from './state';
import { deadline, assetsReady } from './tasks';
import { listen } from '@tauri-apps/api/event';
import {
  connection,
  desktopAvailable,
  library,
  native,
  queryClient,
} from '../services/navidrome/api';
import { player } from '../services/playback/engine';
import { useApp, messageOf } from '../stores/app';
import { launchSettings } from './launch';

let run: Promise<void> | undefined;
let running = false;
let audioInitialized = false;

function phase(next: StartupPhase, detail: string | null = null, complete = false) {
  useStartup.setState({ phase: next, detail, complete });
}
async function initialize() {
  running = true;
  const abort = new AbortController();
  const close = () => abort.abort();
  window.addEventListener('pagehide', close, { once: true });
  let unlisten: (() => void) | undefined;
  let subscriptionClosed = false;
  let restoringConnection = false;
  useApp.setState({ booting: true, startupError: null });
  try {
    phase('assets');
    await assetsReady(abort.signal);
    if (abort.signal.aborted) return;
    phase('settings');
    const initial = launchSettings();
    if (initial) {
      useApp.getState().applySnapshot(
        {
          preferences: initial.preferences,
          server: null,
          connected: false,
          mediaBaseUrl: '',
          version: '0.5.0',
          restoreError: null,
        },
        true,
      );
    }
    if (desktopAvailable) {
      const subscription = listen<{ stage: string; attempt: number }>(
        'rubix:startup',
        ({ payload }) => {
          if (abort.signal.aborted || !restoringConnection) return;
          if (payload.stage === 'connecting') phase('connecting');
          if (payload.stage === 'reconnecting')
            phase('reconnecting', 'Retrying connection (2 of 2)...');
        },
      ).then((stop) => {
        if (subscriptionClosed) stop();
        return stop;
      });
      try {
        unlisten = await deadline(
          subscription,
          1500,
          'Startup status events unavailable.',
          abort.signal,
        );
      } catch {
        subscriptionClosed = true;
      }
    }
    if (abort.signal.aborted) return;
    // bootstrap reuses the native keyring, authenticated client and cache. Its ping
    // has two bounded attempts; this outer guard covers a stalled IPC/keyring too.
    if (initial?.hasSavedServer !== false) phase('connecting');
    restoringConnection = true;
    const snapshot = await deadline(
      connection.bootstrap(),
      16000,
      'Startup timed out. Retry, or restart Rubix Player.',
      abort.signal,
    );
    restoringConnection = false;
    if (abort.signal.aborted) return;
    useApp.getState().applySnapshot(snapshot, true);
    phase('audio');
    if (!audioInitialized) {
      // Existing initialize also restores recent playback history. AudioContext
      // creation/unlocking stays in the existing first-play path; no autoplay.
      player.initialize(snapshot.preferences.volume);
      audioInitialized = true;
    }
    if (!snapshot.connected) {
      if (snapshot.server) {
        const scope = `${snapshot.server.url}\n${snapshot.server.username}`;
        // Warm the saved account's index before choosing Connect vs offline browsing.
        // This never changes the real connection status or turns a failed ping into Ready.
        await deadline(
          queryClient.fetchQuery({
            queryKey: ['desktop-library', scope],
            queryFn: () => native('library_status'),
            retry: false,
            staleTime: 1000,
          }),
          1500,
          'Cached library status unavailable.',
          abort.signal,
        ).catch(() => {});
      }
      useApp.setState({ booting: false });
      phase(
        snapshot.restoreError ? 'connection-unavailable' : 'no-server',
        snapshot.restoreError,
        true,
      );
      return;
    }
    phase('library');
    const options = { startup: true };
    const warmed = await deadline(
      Promise.allSettled([
        queryClient.fetchQuery({
          queryKey: ['albums', 'home-newest'],
          retry: false,
          queryFn: () => library.albums('newest', 0, 6, options),
        }),
        queryClient.fetchQuery({
          queryKey: ['albums', 'home-frequent'],
          retry: false,
          queryFn: () => library.albums('frequent', 0, 6, options),
        }),
        queryClient.fetchQuery({
          queryKey: ['favorites'],
          retry: false,
          queryFn: () => library.favorites(options),
        }),
      ]),
      10000,
      'The music library could not load. Retry from the library view.',
      abort.signal,
    );
    if (abort.signal.aborted) return;
    useApp.setState({ booting: false });
    if (warmed.some((result) => result.status === 'rejected')) {
      phase(
        'library-unavailable',
        'Retry from the library view. Available cached data is retained.',
        true,
      );
    } else phase('ready', null, true);
  } catch (error) {
    if (abort.signal.aborted) return;
    const message = messageOf(error);
    if (useStartup.getState().phase === 'library' && useApp.getState().snapshot?.connected) {
      useApp.setState({ booting: false });
      phase('library-unavailable', message, true);
    } else {
      useApp.setState({ startupError: message });
      phase('error', message);
    }
  } finally {
    restoringConnection = false;
    subscriptionClosed = true;
    unlisten?.();
    window.removeEventListener('pagehide', close);
    running = false;
  }
}
/** One shared launch operation survives Strict Mode's effect replay. */
export function startDesktopStartup() {
  return (run ??= initialize());
}
export function retryDesktopStartup() {
  if (running) return run;
  if (useStartup.getState().phase !== 'error') return run;
  run = undefined;
  return startDesktopStartup();
}
