import { useApp, messageOf } from '../../stores/app';
import { queryClient } from '../../services/navidrome/api';
import { mediaAdapter } from '../media';
import { iosAdapter, RubixShell } from './adapter';
import { useIOSShell } from './state';
import { applyNativePlayback, applyNativePosition, invalidatePlaybackCommands } from './player';
import type { IOSSession, IOSSessionResult } from './contracts';
const covers = new Map<string, Promise<string>>();
export function installIOSMedia() {
  mediaAdapter.loadCover = (id, size) => {
    const key = `${useIOSShell.getState().session.namespace}:${id}:${size}`;
    let result = covers.get(key);
    if (!result) {
      result = iosAdapter.artwork(id, size).catch((error) => {
        covers.delete(key);
        throw error;
      });
      covers.set(key, result);
      while (covers.size > 256) covers.delete(covers.keys().next().value!);
    }
    return result;
  };
}
export function applyNativeSession(value: IOSSession) {
  const previous = useIOSShell.getState().session;
  if (value.sequence < previous.sequence) return;
  if (
    value.namespace !== previous.namespace ||
    (value.status === 'signed-out' && previous.status !== 'signed-out')
  ) {
    invalidatePlaybackCommands();
    queryClient.clear();
    covers.clear();
    useApp.setState((s) => ({
      artworkRevision: s.artworkRevision + 1,
      expanded: false,
      queueOpen: false,
    }));
  }
  useIOSShell.setState({ session: value });
  const { snapshot, booting } = useApp.getState();
  if (snapshot)
    useApp
      .getState()
      .applySnapshot(
        {
          ...snapshot,
          connected: value.status === 'authenticated',
          server: value.username
            ? { url: useIOSShell.getState().endpoint, username: value.username }
            : null,
          restoreError: value.message ?? null,
        },
        booting,
      );
}
export function applySessionResult(value: IOSSessionResult) {
  applyNativeSession(value.session);
  applyNativePlayback(value.playback);
}
export function startIOSBridgeSync() {
  let disposed = false;
  const handles: { remove: () => Promise<void> }[] = [];
  const refresh = async () => {
    try {
      const [session, playback] = await Promise.all([
        RubixShell.sessionState(),
        RubixShell.playbackState(),
      ]);
      if (!disposed) {
        applyNativeSession(session);
        applyNativePlayback(playback);
      }
    } catch (error) {
      if (!disposed && !useApp.getState().booting) useApp.getState().notify(messageOf(error));
    }
  };
  const pending = [
    RubixShell.addListener('playbackState', (s) => {
      if (!disposed) applyNativePlayback(s);
    }),
    RubixShell.addListener('playbackPosition', (s) => {
      if (!disposed) applyNativePosition(s);
    }),
    RubixShell.addListener('sessionState', (s) => {
      if (!disposed) applyNativeSession(s);
    }),
    RubixShell.addListener('appStateChange', ({ active }) => {
      if (active && !disposed) void refresh();
    }),
  ];
  for (const promise of pending)
    void promise
      .then((handle) => {
        if (disposed) void handle.remove().catch(() => {});
        else handles.push(handle);
      })
      .catch(() => {});
  const visible = () => {
    void RubixShell.setVisible({ visible: !document.hidden }).catch(() => {});
    if (!document.hidden) void refresh();
  };
  document.addEventListener('visibilitychange', visible);
  void refresh();
  return () => {
    disposed = true;
    document.removeEventListener('visibilitychange', visible);
    for (const h of handles) void h.remove().catch(() => {});
  };
}
