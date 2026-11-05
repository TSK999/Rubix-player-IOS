import { useApp, messageOf } from '../../stores/app';
import { native } from '../navidrome/api';
let changing = false;
export async function setFullscreen(enabled: boolean) {
  if (changing) return null;
  changing = true;
  try {
    const actual = await native<boolean>('window_fullscreen', { enabled });
    useApp.setState({ fullscreen: actual, queueOpen: false, audioPanel: false });
    return actual;
  } catch (error) {
    useApp.getState().notify(messageOf(error));
    return null;
  } finally {
    changing = false;
  }
}
export function matchesFullscreenShortcut(
  event: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey'>,
  shortcut: string,
) {
  if (event.metaKey) return false;
  if (shortcut === 'F11')
    return event.key === 'F11' && !event.ctrlKey && !event.altKey && !event.shiftKey;
  return (
    event.key.toLowerCase() === 'f' &&
    event.ctrlKey &&
    (shortcut === 'Ctrl+Shift+F'
      ? event.shiftKey && !event.altKey
      : event.altKey && !event.shiftKey)
  );
}
