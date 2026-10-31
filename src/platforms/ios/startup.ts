import { create } from 'zustand';
import { useApp, messageOf } from '../../stores/app';
import { useStartup } from '../../startup/state';
import { assetsReady, deadline } from '../../startup/tasks';
import { iosAdapter } from './adapter';
import type { IOSAppInfo } from './contracts';

export const useIOSShell = create<{ endpoint: string; info: IOSAppInfo | null }>(() => ({
  endpoint: '',
  info: null,
}));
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
    useApp.getState().applySnapshot(state.snapshot);
    useIOSShell.setState({ endpoint: state.endpoint, info: state.info });
    useStartup.setState({
      phase: 'shell-ready',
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
