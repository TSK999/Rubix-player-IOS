// @vitest-environment jsdom
import { render, waitFor, cleanup } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import { BackgroundView } from '../src/components/fullscreen/BackgroundView';
import { defaultLayout } from '../src/types/experience';
vi.mock('@tauri-apps/api/core', () => ({
  isTauri: () => false,
  convertFileSrc: (path: string) => `http://asset.localhost${path}`,
  invoke: vi.fn(),
}));
vi.mock('../src/services/navidrome/api', async (original) => ({
  ...(await original<typeof import('../src/services/navidrome/api')>()),
  native: vi.fn(async () => ({
    id: '0123456789abcdef0123456789abcdef.png',
    path: '/managed/image.png',
    posterPath: '/managed/poster.png',
    animated: false,
    width: 16,
    height: 16,
    frames: 1,
  })),
}));
afterEach(cleanup);
it('switching a cached image to default or solid stops showing the image and applies opacity', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const preferences = {
    ...defaultLayout().background,
    asset: '0123456789abcdef0123456789abcdef.png',
    mode: 'image' as const,
  };
  const view = (mode: 'image' | 'default' | 'solid') => (
    <QueryClientProvider client={client}>
      <BackgroundView preferences={{ ...preferences, mode, opacity: 20 }} preview />
    </QueryClientProvider>
  );
  const result = render(view('image'));
  await waitFor(() =>
    expect(result.container.querySelector('img')?.src).toContain('/managed/image.png'),
  );
  result.rerender(view('default'));
  expect(result.container.querySelector('img')).toBeNull();
  result.rerender(view('solid'));
  expect(result.container.querySelector('img')).toBeNull();
  expect((result.container.querySelector('.solid-background') as HTMLElement).style.opacity).toBe(
    '0.2',
  );
  client.clear();
});
