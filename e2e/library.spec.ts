import { test, expect } from '@playwright/test';
import { installBridge } from './bridge';

test('desktop artist page shows attributed metadata and actual library tracks', async ({
  page,
}, testInfo) => {
  await installBridge(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Artists', exact: true }).click();
  await page.getByRole('button', { name: 'Test Artist 6 albums', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Test Artist', exact: true })).toBeVisible();
  await expect(
    page.getByText('A fictional biography authored for the Rubix automated test fixture.').first(),
  ).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Tracks in your library' })).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Play Test Tone FLAC', exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('link', { name: 'MusicBrainz', exact: true })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('artist-page.png'), fullPage: true });
  await page.getByRole('button', { name: 'Play Test Tone FLAC', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
});

test('lyrics follow real seeking and pause, preserve source nodes and change recordings', async ({
  page,
}) => {
  await installBridge(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Open Test Album', exact: true }).first().click();
  await page.getByRole('button', { name: 'Play Test Tone FLAC', exact: true }).click();
  await page.getByRole('button', { name: 'Expand player', exact: true }).click();
  await page.getByRole('button', { name: 'Lyrics', exact: true }).click();
  await expect(page.getByLabel('Synchronized lyrics')).toBeVisible();
  await page.getByRole('button', { name: 'Pause', exact: true }).last().click();
  await page
    .getByRole('button', { name: 'Seek to 8.00 seconds: Third original test line', exact: true })
    .click();
  await expect(
    page.getByRole('button', {
      name: 'Seek to 8.00 seconds: Third original test line',
      exact: true,
    }),
  ).toHaveAttribute('aria-current', 'true');
  const paused = await page.evaluate(() =>
    (window as any).__testAudio.every((a: HTMLAudioElement) => a.paused),
  );
  expect(paused).toBe(true);
  await page
    .getByRole('button', { name: 'Seek to 0.00 seconds: First original test line', exact: true })
    .click();
  await expect(
    page.getByRole('button', {
      name: 'Seek to 0.00 seconds: First original test line',
      exact: true,
    }),
  ).toHaveAttribute('aria-current', 'true');
  await page.getByRole('button', { name: 'Next track', exact: true }).last().click();
  await expect(page.locator('.player-track-info strong')).toHaveText('Test Tone MP3');
  await expect(
    page.getByRole('button', {
      name: 'Seek to 0.00 seconds: First original test line',
      exact: true,
    }),
  ).toHaveAttribute('aria-current', 'true');
  const graph = await page.evaluate(() => ({
    contexts: (window as any).__testContexts.length,
    sources: (window as any).__testSources.length,
  }));
  expect(graph).toEqual({ contexts: 1, sources: 2 });
});

test('Library & Metadata settings persist and cache clear requires confirmation', async ({
  page,
}) => {
  await installBridge(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('tab', { name: 'Library & Metadata', exact: true }).click();
  const automatic = page.getByRole('switch', { name: 'Automatic enrichment' });
  await expect(automatic).toHaveAttribute('aria-checked', 'true');
  await automatic.click();
  await expect(automatic).toHaveAttribute('aria-checked', 'false');
  await page.getByRole('button', { name: 'Clear lyrics cache', exact: true }).click();
  await expect(page.getByRole('alertdialog')).toBeVisible();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  expect(await page.evaluate(() => (window as any).__libraryManagement)).toBeUndefined();
  await page.getByRole('button', { name: 'Clear lyrics cache', exact: true }).click();
  await page.getByRole('button', { name: 'Confirm clear', exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => (window as any).__libraryManagement))
    .toEqual({ action: 'clear', kind: 'lyrics', confirmed: true });
  await page.reload();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('tab', { name: 'Library & Metadata', exact: true }).click();
  await expect(page.getByRole('switch', { name: 'Automatic enrichment' })).toHaveAttribute(
    'aria-checked',
    'false',
  );
});

test('previously cached library renders when connection restoration fails', async ({ page }) => {
  await installBridge(page);
  await page.addInitScript(() => {
    const bridge = (window as any).__TAURI_INTERNALS__,
      invoke = bridge.invoke;
    bridge.invoke = async (command: string, args: any) => {
      const result = await invoke(command, args);
      if (command === 'bootstrap') {
        return { ...result, connected: false, restoreError: 'Unable to connect to Navidrome' };
      }
      return result;
    };
  });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Home', exact: true })).toBeVisible();
  await expect(
    page.getByText('Offline · Browsing the cached library. Reconnect in Settings to stream music.'),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Open Test Album', exact: true }).first().click();
  await expect(page.getByRole('heading', { name: 'Test Album', exact: true })).toBeVisible();
});
