import { expect, test } from '@playwright/test';
test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Username').fill('test-listener');
  await page.getByLabel('Password', { exact: true }).fill('test-password');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'Main navigation' })).toBeVisible();
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller)
      await new Promise<void>((r) =>
        navigator.serviceWorker.addEventListener('controllerchange', () => r(), { once: true }),
      );
  });
});
test('real production login, search, stream, shared audio controls and queue', async ({ page }) => {
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await page.getByLabel('Search music').fill('tone');
  await page.getByRole('button', { name: 'Play Test tone', exact: true }).click();
  await page.getByRole('button', { name: 'Open Now Playing' }).click();
  await expect(page.getByRole('dialog', { name: 'Now Playing' })).toBeVisible();
  await page.getByRole('button', { name: /Speed & Pitch/ }).click();
  await page.getByLabel('Playback speed').fill('0.8');
  await page.getByLabel('Playback speed').dispatchEvent('pointerup');
  await page.getByRole('button', { name: 'Close audio panel' }).click();
  await page.getByRole('button', { name: 'Queue', exact: true }).click();
  await expect(page.getByLabel('Playback queue')).toBeVisible();
  await page.getByRole('button', { name: 'Close queue' }).click();
  await page.getByRole('button', { name: 'Close Now Playing' }).click();
  await page.getByRole('button', { name: 'Library', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Albums', exact: true })).toBeVisible();
});
test('explicit download survives network disconnection and supports offline byte ranges', async ({
  page,
  context,
}) => {
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await page.getByLabel('Search music').fill('tone');
  await page.getByRole('button', { name: 'More options for Test tone' }).click();
  await page.getByRole('menuitem', { name: 'Download track' }).click();
  await expect(page.getByText('Track downloaded.', { exact: true })).toBeVisible();
  await context.setOffline(true);
  await page.reload();
  await page.getByRole('button', { name: 'Open downloads', exact: true }).click();
  await page.getByRole('button', { name: 'Play Test tone', exact: true }).click();
  const result = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open('rubix-mobile-v1', 1);
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    const items = await new Promise<{ key: string }[]>((resolve) => {
      const r = db.transaction('tracks').objectStore('tracks').getAll();
      r.onsuccess = () => resolve(r.result);
    });
    const r = await fetch('/offline/' + encodeURIComponent(items[0].key), {
      headers: { Range: 'bytes=0-99' },
    });
    return { status: r.status, bytes: (await r.arrayBuffer()).byteLength };
  });
  expect(result).toEqual({ status: 206, bytes: 100 });
});
test('theme, speed and GIF background bytes persist without desktop settings access', async ({
  page,
}) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByLabel('Active theme').selectOption('forest');
  await page.getByRole('tab', { name: 'Playback', exact: true }).click();
  await page.getByRole('button', { name: /Slowed/ }).click();
  await page.reload();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.getByLabel('Active theme')).toHaveValue('forest');
  await page.getByRole('tab', { name: 'Playback', exact: true }).click();
  await expect(page.getByLabel('Playback speed')).toHaveValue('0.8');
  await page.getByRole('tab', { name: 'Appearance', exact: true }).click();
  await page.getByLabel('Now Playing background').selectOption('animated');
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Import PNG / JPEG / GIF' }).click();
  await (await chooser).setFiles('tests/fixtures/animated.gif');
  await expect(page.getByLabel('Saved background')).not.toHaveValue('');
  const stored = await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((r) => {
      const q = indexedDB.open('rubix-mobile-v1', 1);
      q.onsuccess = () => r(q.result);
    });
    return new Promise<{ mime: string; bytes: number }>((r) => {
      const q = db.transaction('backgrounds').objectStore('backgrounds').getAll();
      q.onsuccess = () => r({ mime: q.result[0].blob.type, bytes: q.result[0].blob.size });
    });
  });
  expect(stored.mime).toBe('image/gif');
  expect(stored.bytes).toBeGreaterThan(20);
});
