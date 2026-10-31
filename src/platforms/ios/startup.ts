import { useApp, messageOf } from '../../stores/app';
import { useStartup } from '../../startup/state';
import { assetsReady, deadline } from '../../startup/tasks';
import { iosAdapter } from './adapter';
import { useIOSShell } from './state';
import { applySessionResult, applyNativeSession, installIOSMedia } from './session';
import { library, queryClient } from '../../services/navidrome/api';
export { useIOSShell } from './state';
let run: Promise<void> | undefined;
let running = false;
async function initialize() {
  running = true;
  const controller = new AbortController(),
    stop = () => controller.abort();
  window.addEventListener('pagehide', stop, { once: true });
  useApp.setState({ booting: true, startupError: null });
  useStartup.setState({ phase: 'assets', complete: false, detail: null });
  try {
    await assetsReady(controller.signal);
    useStartup.setState({ phase: 'settings' });
    const state = await deadline(
      iosAdapter.read(),
      8000,
      'Native settings could not load. Retry startup or reinstall this build.',
      controller.signal,
    );
    if (controller.signal.aborted) return;
    useApp.getState().applySnapshot(state.snapshot, true);
    useIOSShell.setState({ endpoint: state.endpoint, info: state.info });
    installIOSMedia();
    if (state.endpoint) {
      useStartup.setState({ phase: 'connecting' });
      let result;
      try {
        result = await deadline(
          iosAdapter.restore(),
          15000,
          'Cannot reach the server. Check Tailscale and try again.',
          controller.signal,
        );
      } catch (error) {
        if (controller.signal.aborted) return;
        useApp.setState({ booting: false });
        useStartup.setState({
          phase: 'connection-unavailable',
          complete: true,
          detail: messageOf(error),
        });
        return;
      }
      if (controller.signal.aborted) return;
      applySessionResult(result);
      if (result.session.status === 'authenticated') {
        useStartup.setState({ phase: 'library' });
        try {
          await deadline(
            queryClient.fetchQuery({
              queryKey: ['albums', 'home-newest'],
              queryFn: () => library.albums('newest', 0, 6),
              retry: false,
            }),
            14000,
            'Music library unavailable. Retry from the library.',
            controller.signal,
          );
        } catch (error) {
          if (controller.signal.aborted) return;
          useApp.setState({ booting: false });
          useStartup.setState({
            phase: 'library-unavailable',
            complete: true,
            detail: messageOf(error),
          });
          return;
        }
      }
      const latest = await deadline(
        iosAdapter.session(),
        2000,
        'Native connection status is unavailable. Retry startup.',
        controller.signal,
      );
      if (controller.signal.aborted) return;
      applyNativeSession(latest);
      useApp.setState({ booting: false });
      useStartup.setState({
        phase:
          latest.status === 'authenticated'
            ? 'ready'
            : latest.status === 'offline'
              ? 'connection-unavailable'
              : 'no-server',
        complete: true,
        detail: latest.message ?? null,
      });
      return;
    }
    useApp.setState({ booting: false });
    useStartup.setState({
      phase: 'no-server',
      complete: true,
      detail: state.recoveredPreferences
        ? 'Unavailable saved settings were replaced with defaults.'
        : null,
    });
  } catch (error) {
    if (controller.signal.aborted) return;
    const message = messageOf(error);
    useApp.setState({ startupError: message });
    useStartup.setState({ phase: 'error', complete: false, detail: message });
  } finally {
    running = false;
    window.removeEventListener('pagehide', stop);
  }
}
export const startIOSStartup = () => (run ??= initialize());
export function retryIOSStartup() {
  if (running || useStartup.getState().phase !== 'error') return run;
  run = undefined;
  return startIOSStartup();
}
