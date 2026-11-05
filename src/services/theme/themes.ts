import { useApp } from '../../stores/app';
import type { Theme } from '../../types/experience';
import { COLOR_KEYS, CSS_NAMES, contrast, resolveTheme } from './resolve';
import { launchSettings } from '../../startup/launch';
export { COLOR_KEYS, colorValid, contrast, validateTheme } from './resolve';
export function currentTheme(): Theme {
  return resolveTheme(useApp.getState().snapshot?.preferences ?? launchSettings()?.preferences);
}
export function applyTheme(theme: Theme, preview = false) {
  const root = document.documentElement;
  for (const key of COLOR_KEYS)
    root.style.setProperty(
      `--rubix-${CSS_NAMES[key]}`,
      import.meta.env.VITE_PLATFORM === 'web' &&
        theme.id === 'amber' &&
        (key === 'sidebar' || key === 'surface')
        ? key === 'sidebar'
          ? '#222222'
          : '#292929'
        : theme.colors[key],
    );
  root.style.setProperty(
    '--rubix-on-accent',
    contrast(theme.colors.accent, '#191919') >= contrast(theme.colors.accent, '#F2F0EC')
      ? '#191919'
      : '#F2F0EC',
  );
  useApp.setState({ themePreview: preview ? theme : null });
}
export function startThemeSync() {
  applyTheme(currentTheme());
  return useApp.subscribe((state, previous) => {
    if (
      state.snapshot?.preferences.experience?.appearance !==
      previous.snapshot?.preferences.experience?.appearance
    )
      applyTheme(currentTheme());
  });
}
