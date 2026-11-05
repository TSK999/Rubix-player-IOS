import type { AudioPreferences } from '../../types/audio';

export const normalizeSpeed = (value: number) =>
  Math.round(Math.max(0.5, Math.min(1.5, Number.isFinite(value) ? value : 1)) * 20) / 20;
export function applyMediaSpeed(
  media: HTMLMediaElement,
  settings: Pick<AudioPreferences, 'speed' | 'preservePitch'>,
) {
  const element = media as HTMLMediaElement & {
    webkitPreservesPitch?: boolean;
    mozPreservesPitch?: boolean;
  };
  const key =
    'preservesPitch' in element
      ? 'preservesPitch'
      : 'webkitPreservesPitch' in element
        ? 'webkitPreservesPitch'
        : 'mozPreservesPitch' in element
          ? 'mozPreservesPitch'
          : null;
  const speed = normalizeSpeed(settings.speed);
  if (!key && speed !== 1)
    throw new Error(
      'This browser cannot control pitch preservation. Use an updated Safari or WebView2 runtime before changing speed.',
    );
  if (key && element[key] !== settings.preservePitch) element[key] = settings.preservePitch;
  if (element.defaultPlaybackRate !== speed) element.defaultPlaybackRate = speed;
  if (element.playbackRate !== speed) element.playbackRate = speed;
}
