import { test, expect } from '@playwright/test';
import { installBridge } from './bridge';

test('real media feeds the analyser and track changes reuse the processing graph', async ({
  page,
}) => {
  await installBridge(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Open Test Album', exact: true }).first().click();
  await page.getByRole('button', { name: 'Play Test Tone FLAC', exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const analyser: AnalyserNode | undefined = (window as any).__testAnalyser;
        if (!analyser) return -Infinity;
        const data = new Float32Array(analyser.frequencyBinCount);
        analyser.getFloatFrequencyData(data);
        return Math.max(...data);
      }),
    )
    .toBeGreaterThan(-60);
  const topology = () =>
    page.evaluate(() => {
      const filters: BiquadFilterNode[] = (window as any).__testFilters;
      return {
        contexts: (window as any).__testContexts.length,
        sources: (window as any).__testSources.length,
        filters: filters.length,
        eq: filters.filter((node) => node.type === 'peaking').map((node) => node.frequency.value),
        damping: filters
          .filter((node) => node.type === 'lowpass')
          .map((node) => node.frequency.value),
      };
    });
  const expectedTopology = {
    contexts: 1,
    sources: 2,
    filters: 14,
    eq: [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000],
    damping: [6000, 6000, 6000, 6000],
  };
  expect(await topology()).toEqual(expectedTopology);
  await page.getByRole('button', { name: 'Audio', exact: true }).click();
  await page.getByRole('tab', { name: 'Visualizer', exact: true }).click();
  await page.getByLabel('Visualizer mode', { exact: true }).selectOption('waveform');
  await expect
    .poll(() =>
      page.evaluate(() => {
        const analyser: AnalyserNode = (window as any).__testAnalyser;
        const data = new Float32Array(analyser.fftSize);
        analyser.getFloatTimeDomainData(data);
        return Math.max(...data.map(Math.abs));
      }),
    )
    .toBeGreaterThan(0.01);
  await page.getByLabel('Seek', { exact: true }).fill('4');
  await page.getByRole('button', { name: 'Next track', exact: true }).click();
  await expect(page.locator('.player-track-info strong')).toHaveText('Test Tone MP3');
  await expect
    .poll(() =>
      page.evaluate(() =>
        (window as any).__testAudio.some(
          (audio: HTMLAudioElement) =>
            !audio.paused && audio.currentTime > 0.1 && audio.src.includes('mp3-2'),
        ),
      ),
    )
    .toBe(true);
  expect(await topology()).toEqual(expectedTopology);
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => (window as any).__testContexts[0].state))
    .toBe('suspended');
  const canvas = page.getByRole('img', { name: 'waveform audio visualizer', exact: true });
  await expect
    .poll(() =>
      canvas.evaluate((element: HTMLCanvasElement) => {
        const pixels = element
          .getContext('2d')!
          .getImageData(0, 0, element.width, element.height).data;
        for (let i = 0; i < pixels.length; i += 4)
          if (pixels[i] !== 25 || pixels[i + 1] !== 25 || pixels[i + 2] !== 25) return false;
        return true;
      }),
    )
    .toBe(true);
});

test('audio settings and custom presets survive reloading and metadata exports stay explicit', async ({
  page,
}) => {
  await installBridge(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Audio', exact: true }).click();
  await page.getByRole('switch', { name: 'Equalizer enabled', exact: true }).click();
  await page.getByLabel('Equalizer preset', { exact: true }).selectOption('warm');
  await page.getByLabel('Custom preset name', { exact: true }).fill('Saved warmth');
  await page.getByRole('button', { name: 'Save preset', exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(() => (window as any).__savedPreferences?.audio.customPresets[0]?.name),
    )
    .toBe('Saved warmth');
  await page.reload();
  await page.getByRole('button', { name: 'Audio', exact: true }).click();
  await expect(
    page.getByRole('switch', { name: 'Equalizer enabled', exact: true }),
  ).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByRole('option', { name: 'Saved warmth', exact: true })).toHaveCount(1);
  await page.getByRole('button', { name: 'Close audio panel', exact: true }).click();
  await page.getByRole('button', { name: 'Open Test Album', exact: true }).first().click();
  await page.getByRole('button', { name: 'Actions for Test Tone MP3', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Edit metadata', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Edit metadata', exact: true });
  await expect(editor.getByText('Original files remain unchanged.')).toBeVisible();
  await editor.getByLabel('Title', { exact: true }).fill('Proposed title');
  await editor.getByRole('button', { name: 'Export metadata draft', exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => (window as any).__exportedMetadata?.draft?.title))
    .toBe('Proposed title');
  const exported = await page.evaluate(() => (window as any).__exportedMetadata);
  expect(exported).toMatchObject({
    trackId: 'mp3-2',
    original: { title: 'Test Tone MP3' },
    draft: { title: 'Proposed title' },
    artwork: { mimeType: 'image/png' },
  });
  expect(Buffer.from(exported.artwork.base64, 'base64').subarray(0, 8).toString('hex')).toBe(
    '89504e470d0a1a0a',
  );
  expect(
    await page.evaluate(
      () => (window as any).__testCalls.filter((c: any) => c.command === 'export_metadata').length,
    ),
  ).toBe(1);
  await expect(editor).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Play Test Tone MP3', exact: true })).toBeVisible();
});

test('actual decoded pitch follows speed and preserve-pitch changes the behavior', async ({
  page,
}) => {
  await installBridge(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Open Test Album', exact: true }).first().click();
  await page.getByRole('button', { name: 'Play Test Tone FLAC', exact: true }).click();
  const peak = () =>
    page.evaluate(() => {
      const analyser: AnalyserNode = (window as any).__testAnalyser;
      if (!analyser) return 0;
      const data = new Float32Array(analyser.frequencyBinCount);
      analyser.getFloatFrequencyData(data);
      let i = 3;
      for (let j = 4; j < data.length; j++) if (data[j] > data[i]) i = j;
      return (i * (window as any).__testContexts[0].sampleRate) / analyser.fftSize;
    });
  await expect.poll(peak).toBeGreaterThan(100);
  const normal = await peak();
  await page.getByRole('button', { name: 'Audio', exact: true }).click();
  await page.getByRole('tab', { name: 'Speed & Pitch', exact: true }).click();
  const speed = page.getByRole('slider', { name: 'Playback speed', exact: true });
  await speed.fill('0.8');
  await speed.dispatchEvent('pointerup');
  await expect(speed).toHaveValue('0.8');
  await expect
    .poll(() => page.evaluate(() => (window as any).__savedPreferences?.audio.speed))
    .toBe(0.8);
  await expect.poll(async () => Math.abs((await peak()) / normal - 0.8)).toBeLessThan(0.06);
  await page.getByLabel('Preserve Pitch', { exact: true }).check();
  await expect.poll(async () => Math.abs((await peak()) / normal - 1)).toBeLessThan(0.06);
  expect(await page.evaluate(() => (window as any).__testSources.length)).toBe(2);
});

test('GIF backgrounds animate and pause, themes persist, and fullscreen keeps playback alive', async ({
  page,
}) => {
  await installBridge(page);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/');
  await page.getByRole('button', { name: 'Open Test Album', exact: true }).first().click();
  await page.getByRole('button', { name: 'Play Test Tone MP3', exact: true }).click();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByLabel('Active theme', { exact: true }).selectOption('midnight');
  await page.getByLabel('Background mode', { exact: true }).selectOption('animated');
  await page.getByRole('button', { name: 'Import PNG / JPG / GIF', exact: true }).click();
  const preview = page.getByLabel('Background preview', { exact: true });
  await expect(preview.locator('canvas')).toBeVisible();
  const initial = await preview.screenshot();
  await expect
    .poll(async () => !(await preview.screenshot()).equals(initial), {
      intervals: [60, 100, 150, 200],
    })
    .toBe(true);
  await page.getByLabel('Pause animated background', { exact: true }).check();
  await page.waitForTimeout(200);
  const paused = await preview.screenshot();
  await page.waitForTimeout(200);
  expect((await preview.screenshot()).equals(paused)).toBe(true);
  await page.getByRole('button', { name: 'Fullscreen', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Fullscreen Now Playing' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('region', { name: 'Fullscreen Now Playing' })).toHaveCount(0);
  await page.reload();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.getByLabel('Active theme', { exact: true })).toHaveValue('midnight');
});
