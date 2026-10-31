// @vitest-environment jsdom
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { StrictMode } from 'react';
import { webDefaults } from '../src/platforms/preferences';
const mocks = vi.hoisted(() => ({ read: vi.fn(), listen: vi.fn(), saveEndpoint: vi.fn() }));
vi.mock('../src/platforms/ios/adapter', () => ({
  iosAdapter: { read: mocks.read, saveEndpoint: mocks.saveEndpoint },
  RubixShell: { addListener: mocks.listen },
}));
let IOSApp: (typeof import('../src/platforms/ios/IOSApp'))['default'];
beforeEach(async () => {
  vi.resetModules();
  vi.clearAllMocks();
  mocks.read.mockResolvedValue({
    endpoint: '',
    info: {
      name: 'Rubix Player',
      version: '0.3.0',
      build: '42',
      bundleIdentifier: 'com.rubix.player',
    },
    snapshot: {
      connected: false,
      server: null,
      preferences: webDefaults(),
      mediaBaseUrl: '',
      version: '0.3.0',
      restoreError: null,
    },
  });
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }));
  HTMLElement.prototype.scrollTo = vi.fn();
  IOSApp = (await import('../src/platforms/ios/IOSApp')).default;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
it('opens offline, reuses mobile navigation and settings, and exposes no fake playback controls', async () => {
  mocks.listen.mockResolvedValue({ remove: vi.fn().mockResolvedValue(undefined) });
  render(
    <StrictMode>
      <IOSApp />
    </StrictMode>,
  );
  await screen.findByRole('heading', { name: 'Library unavailable' });
  fireEvent.click(screen.getByRole('button', { name: /^Search$/ }));
  expect(screen.getByRole('heading', { name: /^Search$/ })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /^Settings$/ }));
  expect(screen.getByRole('textbox', { name: 'Rubix server address' })).toBeTruthy();
  expect(screen.getByRole('heading', { name: 'Themes' })).toBeTruthy();
  expect(screen.getByText('42')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /play|pause/i })).toBeNull();
  expect(mocks.read).toHaveBeenCalledTimes(1);
});
it('removes late native listener registrations after Strict Mode cleanup and unmount', async () => {
  const pending: ((value: { remove: () => Promise<void> }) => void)[] = [];
  mocks.listen.mockImplementation(() => new Promise((resolve) => pending.push(resolve)));
  const mounted = render(
    <StrictMode>
      <IOSApp />
    </StrictMode>,
  );
  await waitFor(() => expect(pending).toHaveLength(2));
  mounted.unmount();
  const removes = pending.map(() => vi.fn().mockResolvedValue(undefined));
  await act(async () => pending.forEach((resolve, i) => resolve({ remove: removes[i] })));
  for (const remove of removes) expect(remove).toHaveBeenCalledTimes(1);
});
