import { test, expect } from '@playwright/test';
import { installBridge } from './bridge';
test('account and Connect remain usable during cloud outage without interrupting local audio', async ({
  page,
}) => {
  await installBridge(page);
  await page.route('https://ogkuwbdziljwbgspwoqp.supabase.co/**', (r) =>
    r.abort('internetdisconnected'),
  );
  await page.goto('/');
  await page.getByRole('button', { name: 'Open Test Album', exact: true }).first().click();
  await page.getByRole('button', { name: 'Play Test Tone FLAC', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Rubix account', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'Rubix account', exact: true })).toBeVisible();
  await expect(page.getByLabel('Email', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Close account and devices', exact: true }).click();
  await page.getByRole('button', { name: 'Rubix Connect', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Sign in to Rubix', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Close account and devices', exact: true }).click();
  await page.getByRole('button', { name: 'Listening statistics', exact: true }).click();
  await expect(
    page.getByRole('heading', { name: 'Listening statistics', exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  expect(
    await page.evaluate(() =>
      (window as any).__testAudio.some((a: HTMLAudioElement) => !a.paused && a.currentTime > 0),
    ),
  ).toBe(true);
});
