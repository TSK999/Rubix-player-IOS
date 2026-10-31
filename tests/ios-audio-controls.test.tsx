// @vitest-environment jsdom
import { beforeEach, afterEach, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { iosBridge, iosBootstrap } from './ios-fixtures';
import type { RubixShellBridge } from '../src/platforms/ios/contracts';
const mocks = vi.hoisted(() => ({ bridge: {} as RubixShellBridge }));
vi.mock('@capacitor/core', () => ({
  registerPlugin: () => mocks.bridge,
  Capacitor: { isNativePlatform: () => true, getPlatform: () => 'ios' },
}));
let Controls: typeof import('../src/platforms/ios/AudioControls').NativeAudioControls;
beforeEach(async () => {
  vi.resetModules();
  vi.stubEnv('VITE_PLATFORM', 'ios');
  mocks.bridge = iosBridge();
  const app = await import('../src/stores/app');
  app.useApp
    .getState()
    .applySnapshot({
      preferences: iosBootstrap().preferences as import('../src/types/app').Preferences,
      connected: false,
      server: null,
      mediaBaseUrl: '',
      version: '0.3.0',
      restoreError: null,
    });
  Controls = (await import('../src/platforms/ios/AudioControls')).NativeAudioControls;
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});
it('persists speed and pitch changes through the native preference bridge', async () => {
  render(<Controls />);
  fireEvent.change(screen.getByRole('slider', { name: 'Playback speed' }), {
    target: { value: '0.8' },
  });
  fireEvent.click(screen.getByRole('checkbox', { name: 'Preserve pitch' }));
  await waitFor(() => expect(mocks.bridge.savePreferences).toHaveBeenCalled());
  const calls = vi.mocked(mocks.bridge.savePreferences).mock.calls;
  await waitFor(() =>
    expect(calls.at(-1)?.[0].preferences.audio).toMatchObject({ speed: 0.8, preservePitch: true }),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Reset speed' }));
  await waitFor(() =>
    expect(calls.at(-1)?.[0].preferences.audio).toMatchObject({ speed: 1, preservePitch: false }),
  );
});
it('sends ten real EQ gains, preamp, bypass and custom presets through native persistence', async () => {
  render(<Controls />);
  expect(screen.getAllByRole('slider', { name: /EQ .* Hz/ })).toHaveLength(10);
  fireEvent.click(screen.getByRole('switch', { name: 'Equalizer enabled' }));
  fireEvent.change(screen.getByRole('slider', { name: 'EQ 1000 Hz' }), { target: { value: '6' } });
  fireEvent.change(screen.getByRole('slider', { name: 'Preamp / headroom' }), {
    target: { value: '-6' },
  });
  const calls = vi.mocked(mocks.bridge.savePreferences).mock.calls;
  await waitFor(() =>
    expect(calls.at(-1)?.[0].preferences.audio).toMatchObject({
      eqEnabled: true,
      preamp: -6,
      gains: [0, 0, 0, 0, 0, 6, 0, 0, 0, 0],
    }),
  );
  fireEvent.change(screen.getByRole('textbox', { name: 'Custom preset name' }), {
    target: { value: 'My EQ' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Save preset' }));
  await waitFor(() =>
    expect(calls.at(-1)?.[0].preferences.audio.customPresets[0]).toMatchObject({
      name: 'My EQ',
      preamp: -6,
    }),
  );
  fireEvent.click(screen.getByRole('switch', { name: 'Equalizer enabled' }));
  await waitFor(() => expect(calls.at(-1)?.[0].preferences.audio.eqEnabled).toBe(false));
  fireEvent.click(screen.getByRole('button', { name: 'Reset to flat' }));
  await waitFor(() => expect(calls.at(-1)?.[0].preferences.audio.gains).toEqual(Array(10).fill(0)));
});
