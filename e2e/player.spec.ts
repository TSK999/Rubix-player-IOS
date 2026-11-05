import { test, expect } from '@playwright/test';
import { installBridge } from './bridge';

test('first-run authentication errors are actionable and credentials are not persisted in the frontend', async ({
  page,
}) => {
  await installBridge(page, false);
  await page.goto('/');
  await page.getByLabel('Server URL', { exact: true }).fill('http://localhost:4533');
  await page.getByLabel('Username', { exact: true }).fill('tester');
  await page.getByLabel('Password', { exact: true }).fill('wrong');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Authentication failed');
  await page.getByLabel('Password', { exact: true }).fill('test-password');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Home', exact: true })).toBeVisible();
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain('test-password');
});

test('FLAC and MP3 decode and playback survives library navigation', async ({ page }) => {
  await installBridge(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Open Test Album', exact: true }).first().click();
  await page.getByRole('button', { name: 'Play Test Tone FLAC', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() =>
        Math.max(
          ...(window as any).__testAudio.map((a: HTMLAudioElement) =>
            a.paused ? 0 : a.currentTime,
          ),
        ),
      ),
    )
    .toBeGreaterThan(0.3);
  await page.getByRole('button', { name: 'Artists', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Artists', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  await page.getByLabel('Seek', { exact: true }).fill('5');
  await page.getByLabel('Seek', { exact: true }).press('ArrowRight');
  await expect
    .poll(() =>
      page.evaluate(() =>
        Math.max(
          ...(window as any).__testAudio.map((a: HTMLAudioElement) =>
            a.paused ? 0 : a.currentTime,
          ),
        ),
      ),
    )
    .toBeGreaterThan(5);
  await page.getByRole('button', { name: 'Next track', exact: true }).click();
  await expect(page.locator('.player-track-info strong')).toHaveText('Test Tone MP3');
  await expect
    .poll(() =>
      page.evaluate(() =>
        (window as any).__testAudio.some(
          (a: HTMLAudioElement) => !a.paused && a.currentTime > 0.1 && a.src.includes('mp3-2'),
        ),
      ),
    )
    .toBe(true);
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(() => (window as any).__testAudio.every((a: HTMLAudioElement) => a.paused)),
    )
    .toBe(true);
});

test('queue, shuffle, repeat, favorites, and genuine source metadata are connected', async ({
  page,
}) => {
  await installBridge(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Open Test Album', exact: true }).first().click();
  await page.getByRole('button', { name: 'Play Test Tone FLAC', exact: true }).click();
  await page.getByRole('button', { name: 'Enable shuffle', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Disable shuffle' })).toBeVisible();
  await page.getByRole('button', { name: 'Repeat: off', exact: true }).click();
  await page.getByRole('button', { name: 'Repeat: all', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Repeat: one', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Favorite track', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Remove track favorite' })).toBeVisible();
  await page.getByRole('button', { name: 'Queue', exact: true }).click();
  await expect(page.getByLabel('Playback queue')).toBeVisible();
  await page.getByRole('button', { name: 'Remove Test Tone MP3 from queue' }).click();
  await expect(page.getByRole('button', { name: 'Remove Test Tone MP3 from queue' })).toHaveCount(
    0,
  );
  await page.getByRole('button', { name: 'Close queue', exact: true }).click();
  await page.getByRole('button', { name: 'Expand player', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Test Tone FLAC' })).toBeVisible();
  await expect(page.getByText('48 kHz', { exact: true })).toBeVisible();
  await expect(page.getByText('16 bit', { exact: true })).toBeVisible();
  await expect(page.getByText('Bitrate', { exact: true })).toHaveCount(0);
});

test('search is debounced, grouped, and accessible from Ctrl+K', async ({ page }) => {
  await installBridge(page);
  await page.goto('/');
  await page.getByRole('heading', { name: 'Home', exact: true }).waitFor();
  await page.keyboard.press('Control+k');
  await page.getByRole('textbox', { name: 'Search music' }).fill('tone');
  await expect(page.getByRole('heading', { name: 'Tracks', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Albums', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Artists', exact: true })).toBeVisible();
  expect(
    await page.evaluate(
      () => (window as any).__testCalls.filter((c: any) => c.endpoint === 'search3').length,
    ),
  ).toBe(1);
});

test('playlist mutations and persisted settings call the desktop bridge', async ({ page }) => {
  await installBridge(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Playlists', exact: true }).click();
  await page.getByRole('button', { name: 'New playlist', exact: true }).click();
  await page.getByLabel('New playlist', { exact: true }).fill('Created in test');
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(page.getByRole('button', { name: /Created in test/ })).toBeVisible();
  await page.getByRole('button', { name: /Test Playlist/ }).click();
  await page.getByRole('button', { name: 'Actions for Test Tone FLAC' }).click();
  await page.getByRole('menuitem', { name: 'Remove from playlist' }).click();
  await expect(page.getByRole('button', { name: 'Play Test Tone FLAC' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('switch', { name: 'Compact layout', exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => (window as any).__savedPreferences?.compact))
    .toBe(true);
  await page.getByRole('tab', { name: 'Audio', exact: true }).click();
  await page.getByRole('combobox', { name: 'Streaming quality', exact: true }).selectOption('320');
  await expect
    .poll(() => page.evaluate(() => (window as any).__savedPreferences?.streamQuality))
    .toBe('320');
});

test('large track lists render a bounded number of rows', async ({ page }) => {
  await installBridge(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Tracks', exact: true }).click();
  await expect(page.getByText('500 tracks loaded', { exact: false })).toBeVisible();
  expect(await page.locator('.track-row').count()).toBeLessThan(40);
  await page.locator('.track-scroll').evaluate((element) => {
    element.scrollTop = element.scrollHeight;
  });
  await expect(page.getByText('Track 0500', { exact: true })).toBeVisible();
});

test('track play controls are reachable and visible from the keyboard without hovering', async ({
  page,
}) => {
  await installBridge(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Open Test Album', exact: true }).first().click();
  const row = page
    .getByRole('row')
    .filter({ has: page.getByText('Test Tone FLAC', { exact: true }) });
  const play = row.getByRole('button', { name: 'Play Test Tone FLAC', exact: true });
  await page.mouse.move(0, 0);
  await row.focus();
  await page.keyboard.press('Tab');
  await expect(play).toBeFocused();
  await expect(play).toHaveCSS('opacity', '1');
  await play.press('Enter');
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
});
