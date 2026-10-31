// @vitest-environment jsdom
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { createIOSAdapter, validateIOSEndpoint } from '../src/platforms/ios/adapter';
import type { IOSBootstrap, RubixShellBridge } from '../src/platforms/ios/contracts';
import { webDefaults } from '../src/platforms/preferences';
import { resolveLaunchTheme } from '../src/services/theme/resolve';
import { BUILTIN_THEMES } from '../src/types/experience';

const info = {
  name: 'Rubix Player',
  version: '0.3.0',
  build: '42',
  bundleIdentifier: 'com.rubix.player',
};
const result = (): IOSBootstrap => ({
  schemaVersion: 1,
  preferences: webDefaults(),
  endpoint: '',
  info,
  capabilities: { milestone: 1, nativePlayback: false, networking: false },
  recoveredPreferences: false,
});
let bridge: RubixShellBridge;
beforeEach(() => {
  bridge = {
    bootstrap: vi.fn().mockResolvedValue(result()),
    savePreferences: vi.fn().mockResolvedValue(undefined),
    saveEndpoint: vi.fn().mockResolvedValue(undefined),
    importDocument: vi.fn().mockResolvedValue({ data: null }),
    exportDocument: vi.fn().mockResolvedValue({ saved: true }),
    addListener: vi.fn(),
  };
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it('requires the native iOS runtime and never falls back to browser storage or transport', async () => {
  const fetch = vi.fn(),
    storage = vi.spyOn(Storage.prototype, 'getItem');
  vi.stubGlobal('fetch', fetch);
  await expect(createIOSAdapter(bridge, () => false).read()).rejects.toThrow('iPhone app');
  expect(bridge.bootstrap).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
  expect(storage).not.toHaveBeenCalled();
  storage.mockRestore();
});
it('returns actual native build information and an honest disconnected snapshot', async () => {
  const state = await createIOSAdapter(bridge, () => true).read();
  expect(state.info).toEqual(info);
  expect(state.snapshot.connected).toBe(false);
  expect(state.snapshot.server).toBeNull();
  expect(state.snapshot.mediaBaseUrl).toBe('');
});
it('rejects incompatible native bridges and reports native errors', async () => {
  vi.mocked(bridge.bootstrap).mockResolvedValueOnce({
    ...result(),
    schemaVersion: 2,
  } as unknown as IOSBootstrap);
  const adapter = createIOSAdapter(bridge, () => true);
  await expect(adapter.read()).rejects.toThrow('incompatible');
  vi.mocked(bridge.bootstrap).mockRejectedValueOnce(Error('Native settings are unavailable.'));
  await expect(adapter.read()).rejects.toThrow('Native settings are unavailable');
});
it('does not pretend playback, login, or library commands work in the shell', async () => {
  const adapter = createIOSAdapter(bridge, () => true);
  for (const command of ['api_call', 'connect_server', 'play', 'download', 'export_metadata'])
    await expect(adapter.command(command)).rejects.toThrow('not included');
  expect(bridge.bootstrap).not.toHaveBeenCalled();
});
it('validates the existing private HTTPS origin without accepting device loopback or credentials', () => {
  expect(validateIOSEndpoint(' https://machine.tailnet.ts.net:8443/ ')).toBe(
    'https://machine.tailnet.ts.net:8443',
  );
  expect(validateIOSEndpoint('')).toBe('');
  for (const address of [
    'http://127.0.0.1:3000',
    'https://localhost:8443',
    'http://x.ts.net:8443',
    'https://x.ts.net',
    'https://x.ts.net:8443/api',
    'https://u:p@x.ts.net:8443',
    'https://x.ts.net:8443?token=x',
  ])
    expect(() => validateIOSEndpoint(address)).toThrow();
});
it('saves the endpoint through native storage only after validation', async () => {
  const adapter = createIOSAdapter(bridge, () => true);
  await expect(adapter.saveEndpoint('http://127.0.0.1:3000')).rejects.toThrow();
  expect(bridge.saveEndpoint).not.toHaveBeenCalled();
  await adapter.saveEndpoint('https://machine.tailnet.ts.net:8443/');
  expect(bridge.saveEndpoint).toHaveBeenCalledWith({
    endpoint: 'https://machine.tailnet.ts.net:8443',
  });
});
it('persists preferences and their exact first-paint theme in one native operation', async () => {
  const preferences = webDefaults();
  preferences.experience.appearance.activeTheme = 'midnight';
  preferences.experience.fullscreen.layout.background = {
    ...preferences.experience.fullscreen.layout.background,
    mode: 'image',
    color: '#123456',
  };
  await createIOSAdapter(bridge, () => true).save(preferences);
  expect(bridge.savePreferences).toHaveBeenCalledTimes(1);
  const saved = vi.mocked(bridge.savePreferences).mock.calls[0][0];
  expect(saved.appearance).toEqual(resolveLaunchTheme(preferences));
  expect(saved.appearance.background).toBe('#123456');
  expect(saved.appearance.theme.id).toBe('midnight');
});
it('exports credential-free settings through the native document flow', async () => {
  const preferences = { ...webDefaults(), password: 'excluded', server: { token: 'excluded' } };
  preferences.audio.customPresets = [
    {
      id: 'custom',
      name: 'Custom',
      gains: Array(10).fill(0),
      preamp: 0,
      token: 'excluded',
    } as never,
  ];
  await createIOSAdapter(bridge, () => true).exportSettings(preferences);
  const value = vi.mocked(bridge.exportDocument).mock.calls[0][0];
  expect(value.name).toBe('Rubix-Settings.json');
  expect(JSON.stringify(value.data)).not.toMatch(/excluded|password|token|server/);
  expect(value.data).toHaveProperty('schema', 'rubix.settings.v1');
});
it('imports ordinary preferences explicitly, handles cancellation and rejects malformed files', async () => {
  const adapter = createIOSAdapter(bridge, () => true);
  expect(await adapter.importSettings()).toBeNull();
  expect(bridge.savePreferences).not.toHaveBeenCalled();
  vi.mocked(bridge.importDocument).mockResolvedValueOnce({
    data: { schema: 'rubix.settings.v1', preferences: [] },
  });
  await expect(adapter.importSettings()).rejects.toThrow('Invalid settings');
  vi.mocked(bridge.importDocument).mockResolvedValueOnce({
    data: { schema: 'rubix.settings.v1', preferences: { volume: 0.4 } },
  });
  expect((await adapter.importSettings())?.volume).toBe(0.4);
  expect(bridge.savePreferences).toHaveBeenCalledTimes(1);
});
it('uses the existing validated theme format for native imports and exports', async () => {
  const adapter = createIOSAdapter(bridge, () => true),
    theme = BUILTIN_THEMES[2];
  vi.mocked(bridge.importDocument).mockResolvedValueOnce({
    data: { schema: 'rubix.theme.v1', theme },
  });
  const imported = await adapter.command<{ theme: typeof theme }>('import_json', { kind: 'theme' });
  expect(imported.theme.colors).toEqual(theme.colors);
  expect(imported.theme.id).not.toBe(theme.id);
  expect(await adapter.command('export_json', { kind: 'theme', data: { theme } })).toBe(true);
  expect(bridge.exportDocument).toHaveBeenCalledWith({
    name: 'Rubix-Theme.json',
    data: { schema: 'rubix.theme.v1', theme },
  });
});

it.each([
  'amber',
  'graphite',
  'midnight',
  'forest',
  'custom-background',
  'custom-accent',
  'image',
  'animated',
  'invalid',
])('applies native launch payload before rendering: %s', (kind) => {
  const preferences = webDefaults();
  if (BUILTIN_THEMES.some((t) => t.id === kind))
    preferences.experience.appearance.activeTheme = kind;
  else if (kind === 'custom-accent') {
    const theme = {
      ...BUILTIN_THEMES[0],
      id: 'custom',
      name: 'Custom',
      colors: { ...BUILTIN_THEMES[0].colors, accent: '#FFCC88' },
    };
    preferences.experience.appearance = { activeTheme: theme.id, themes: [theme] };
  } else if (kind !== 'invalid') {
    preferences.experience.fullscreen.layout.background = {
      ...preferences.experience.fullscreen.layout.background,
      mode: kind === 'custom-background' ? 'solid' : (kind as 'image' | 'animated'),
      color: '#536271',
    };
  } else preferences.experience.appearance.activeTheme = 'missing-theme';
  const appearance = resolveLaunchTheme(preferences);
  window.__RUBIX_STARTUP__ = { preferences, appearance, hasSavedServer: false };
  // Run the actual parser-blocking script, using bounded fake timers to clean its watchdog.
  vi.useFakeTimers();
  try {
    window.eval(readFileSync('public/startup-theme.js', 'utf8'));
    const expected = ['custom-background', 'image', 'animated'].includes(kind)
      ? '#536271'
      : appearance.theme.colors.background;
    expect(document.documentElement.style.getPropertyValue('--rubix-startup-bg')).toBe(expected);
    expect(document.documentElement.style.backgroundColor).toBe('var(--rubix-startup-bg, #191919)');
    window.dispatchEvent(new Event('rubix:startup-attached'));
  } finally {
    vi.clearAllTimers();
    vi.useRealTimers();
    delete window.__RUBIX_STARTUP__;
  }
});
