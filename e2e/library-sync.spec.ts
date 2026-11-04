import { test, expect } from '@playwright/test';
import { installBridge } from './bridge';

test('refresh awaits fresh data, shows both Unicode Frozy releases and retains playback across sync', async ({
  page,
}) => {
  await installBridge(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Home', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open kompa pasión', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Open Test Album', exact: true }).first().click();
  await page.getByRole('button', { name: 'Play Test Tone FLAC', exact: true }).click();
  await page.getByRole('button', { name: 'Home', exact: true }).click();
  await page.evaluate(() => {
    const w = window as any;
    w.__serverHasFrozy = true;
    w.__holdSync = true;
  });
  await page.getByRole('button', { name: 'Refresh library', exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => typeof (window as any).__releaseSync))
    .toBe('function');
  await expect(page.getByRole('button', { name: 'Open kompa pasión', exact: true })).toHaveCount(0);
  await page.evaluate(() => {
    (window as any).__releaseSync();
  });
  await expect(
    page.getByRole('button', { name: 'Open kompa pasión', exact: true }).first(),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Open Kompa (Rarin Version)', exact: true }).first(),
  ).toBeVisible();
  await expect(page.locator('.player-track-info strong')).toHaveText('Test Tone FLAC');
  const graph = await page.evaluate(() => {
    const w = window as any;
    return {
      contexts: w.__testContexts.length,
      sources: w.__testSources.length,
      playing: w.__testAudio.some((a: HTMLAudioElement) => !a.paused && a.currentTime > 0),
    };
  });
  expect(graph).toEqual({ contexts: 1, sources: 2, playing: true });
  const covers = await page
    .locator('img')
    .evaluateAll((images) => images.map((i) => i.getAttribute('src') || ''));
  expect(covers.some((s) => s.includes('/cover/frozy-pink?'))).toBe(true);
  expect(covers.some((s) => s.includes('/cover/frozy-blue?'))).toBe(true);
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await page.getByRole('searchbox', { name: 'Search music' }).fill('Frozy');
  await expect(page.getByRole('button', { name: 'Open kompa pasión', exact: true })).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Open Kompa (Rarin Version)', exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole('button', { name: 'Open kompa pasión', exact: true }).first(),
  ).toBeVisible();
});

test('cache clear reports the actual error and retries successfully without clearing saved preferences', async ({
  page,
}) => {
  await installBridge(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'Library & Metadata', exact: true }).click();
  await page.evaluate(() => {
    (window as any).__syncFailure = 'Cannot clear artwork cache: file is locked (os error 32)';
  });
  await page.getByRole('button', { name: 'Clear library cache', exact: true }).click();
  await page.getByRole('button', { name: 'Confirm clear', exact: true }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'file is locked' })).toBeVisible();
  await page.evaluate(() => {
    const w = window as any;
    w.__syncFailure = null;
    w.__serverHasFrozy = true;
  });
  await page.getByRole('button', { name: 'Confirm clear', exact: true }).click();
  await expect(
    page.getByRole('status').filter({ hasText: 'Selected cache cleared.' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Home', exact: true }).click();
  await expect(
    page.getByRole('button', { name: 'Open kompa pasión', exact: true }).first(),
  ).toBeVisible();
  const calls = await page.evaluate(() => (window as any).__testCalls);
  expect(calls.filter((c: any) => c.command === 'library_sync')).toHaveLength(2);
  expect(calls.some((c: any) => c.command === 'save_preferences')).toBe(false);
});
