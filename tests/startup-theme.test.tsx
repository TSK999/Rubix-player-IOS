// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BUILTIN_THEMES, defaultExperience } from '../src/types/experience';
import { webDefaults } from '../src/platforms/web/preferences';
import { resolveLaunchTheme, contrast } from '../src/services/theme/resolve';
import { currentTheme, startThemeSync } from '../src/services/theme/themes';
import { connection } from '../src/services/navidrome/api';
import { useApp } from '../src/stores/app';
const script = readFileSync('public/startup-theme.js', 'utf8');
const early = new Function('window', 'document', 'location', 'Element', script);
beforeEach(() => {
  vi.useFakeTimers();
  document.documentElement.removeAttribute('style');
  document.documentElement.classList.remove('rubix-starting');
  useApp.setState({ snapshot: null });
});
afterEach(() => {
  window.dispatchEvent(new Event('pagehide'));
  delete window.__RUBIX_STARTUP__;
  delete window.__RUBIX_STARTUP_ATTACHED__;
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
});
function firstPaint(preferences = webDefaults()) {
  const appearance = resolveLaunchTheme(preferences);
  window.__RUBIX_STARTUP__ = { preferences, appearance, hasSavedServer: true };
  early(window, document, location, Element);
  return appearance;
}
for (const theme of BUILTIN_THEMES) {
  it(`uses ${theme.name}'s exact saved background before React or a connection exists`, () => {
    const preferences = webDefaults();
    preferences.experience.appearance.activeTheme = theme.id;
    const appearance = firstPaint(preferences);
    expect(document.documentElement.style.getPropertyValue('--rubix-startup-bg')).toBe(
      theme.colors.background,
    );
    expect(appearance.background).toBe(theme.colors.background);
    const stop = startThemeSync();
    expect(currentTheme().id).toBe(theme.id);
    expect(document.documentElement.style.getPropertyValue('--rubix-bg')).toBe(
      theme.colors.background,
    );
    stop();
  });
}
it('uses a custom background exactly and keeps accent-only edits separate from the background', () => {
  const p = webDefaults();
  const custom = structuredClone(BUILTIN_THEMES[0]);
  custom.id = 'my-theme';
  custom.name = 'My theme';
  custom.colors.accent = '#55AAFF';
  p.experience.appearance = { activeTheme: custom.id, themes: [custom] };
  expect(firstPaint(p).background).toBe('#191919');
  custom.colors.background = '#101318';
  expect(firstPaint(p).background).toBe('#101318');
  expect(document.documentElement.style.getPropertyValue('--rubix-startup-bg')).toBe('#101318');
});
it.each(['solid', 'image', 'animated'] as const)(
  'uses the saved %s fallback color and readable text without loading wallpaper',
  (mode) => {
    const p = webDefaults();
    p.experience.fullscreen.layout.background = {
      ...p.experience.fullscreen.layout.background,
      mode,
      color: '#F0EDE5',
      asset: '0123456789abcdef0123456789abcdef.gif',
    };
    const appearance = firstPaint(p);
    expect(appearance.background).toBe('#F0EDE5');
    expect(contrast(appearance.text, appearance.background)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(appearance.textMuted, appearance.background)).toBeGreaterThanOrEqual(4.5);
    expect(document.querySelector('img')).toBeNull();
  },
);
it('falls back safely for missing, unavailable or invalid saved theme data', () => {
  expect(resolveLaunchTheme().background).toBe('#191919');
  const p = webDefaults();
  p.experience.appearance.activeTheme = 'missing';
  expect(resolveLaunchTheme(p).background).toBe('#191919');
  const bad = structuredClone(BUILTIN_THEMES[0]);
  bad.id = 'bad';
  bad.colors.background = 'url(https://invalid.example)';
  p.experience.appearance = { activeTheme: bad.id, themes: [bad] };
  expect(firstPaint(p).background).toBe('#191919');
  delete window.__RUBIX_STARTUP__;
  document.documentElement.removeAttribute('style');
  early(window, document, location, Element);
  expect(document.documentElement.style.backgroundColor).toBe('var(--rubix-startup-bg, #191919)');
});
it('persists the ordinary appearance preferences for the next native launch, with no separate splash setting', async () => {
  const save = vi.spyOn(connection, 'savePreferences').mockResolvedValue();
  const p = webDefaults();
  useApp.getState().applySnapshot({
    preferences: p,
    server: null,
    connected: false,
    mediaBaseUrl: '',
    version: '0.3.0',
    restoreError: null,
  });
  const appearance = { ...defaultExperience().appearance, activeTheme: 'midnight' };
  await useApp.getState().updateExperience({ appearance });
  const stored = save.mock.calls[0][0];
  expect(stored.experience.appearance.activeTheme).toBe('midnight');
  expect(firstPaint(stored).background).toBe('#111820');
  expect(Object.keys(stored).some((key) => key.toLowerCase().includes('splash'))).toBe(false);
});
