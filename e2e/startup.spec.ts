import { expect, test } from '@playwright/test';
import { installBridge } from './bridge';
import { BUILTIN_THEMES } from '../src/types/experience';
import { resolveLaunchTheme } from '../src/services/theme/resolve';
import { webDefaults } from '../src/platforms/web/preferences';

const themeCases = BUILTIN_THEMES.map((theme) => {
  const preferences = webDefaults();
  preferences.experience.appearance.activeTheme = theme.id;
  return { name: theme.name, preferences };
});
const custom = structuredClone(BUILTIN_THEMES[0]);
custom.id = 'custom';
custom.name = 'Custom';
custom.colors.background = '#101318';
const customPreferences = webDefaults();
customPreferences.experience.appearance = { activeTheme: custom.id, themes: [custom] };
themeCases.push({ name: 'Custom background', preferences: customPreferences });
const accentPreferences = webDefaults();
const accent = structuredClone(custom);
accent.colors.background = '#191919';
accent.colors.accent = '#55AAFF';
accentPreferences.experience.appearance = { activeTheme: accent.id, themes: [accent] };
themeCases.push({ name: 'Custom accent', preferences: accentPreferences });
for (const mode of ['image', 'animated'] as const) {
  const preferences = webDefaults();
  preferences.experience.fullscreen.layout.background.mode = mode;
  preferences.experience.fullscreen.layout.background.color = '#ECE7DF';
  themeCases.push({ name: `${mode} fallback`, preferences });
}
const missing = webDefaults();
missing.experience.appearance.activeTheme = 'missing';
themeCases.push({ name: 'Unavailable saved theme', preferences: missing });

for (const { name, preferences } of themeCases) {
  test(`startup uses ${name} from its first document frames`, async ({ page }) => {
    await installBridge(page, true, preferences);
    // Observe the transient splash while real startup work is pending. A fast
    // fixture can otherwise finish before page.goto's load event on Windows.
    await page.addInitScript(() => {
      const w = window as any;
      const bridge = w.__TAURI_INTERNALS__;
      const invoke = bridge.invoke;
      const pending = new Promise<void>((resolve) => {
        w.__releaseStartupFixture = resolve;
      });
      w.__startupFixtureRequested = false;
      bridge.invoke = async (command: string, args: any) => {
        if (command === 'bootstrap') {
          w.__startupFixtureRequested = true;
          await pending;
        }
        return invoke(command, args);
      };
    });
    const appearance = resolveLaunchTheme(preferences);
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'rubix player', exact: true })).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => (window as any).__startupFixtureRequested))
      .toBe(true);
    await expect(page.getByRole('heading', { name: 'Home', exact: true })).toHaveCount(0);
    // Capture every initial-frame sample before starting the exit crossfade,
    // when the document legitimately switches to the main interface color.
    await expect
      .poll(() => page.evaluate(() => (window as any).__startupPaints.length))
      .toBe(20);
    await page.evaluate(() => (window as any).__releaseStartupFixture());
    await expect(page.getByRole('heading', { name: 'Home', exact: true })).toBeVisible();
    const paints = await page.evaluate(() => (window as any).__startupPaints as string[]);
    const rgb = [1, 3, 5].map((offset) =>
      parseInt(appearance.background.slice(offset, offset + 2), 16),
    );
    expect(paints.length).toBeGreaterThan(0);
    expect(paints.every((color) => color === `rgb(${rgb.join(', ')})`)).toBe(true);
    await expect(page.locator('#startup-screen')).toHaveCount(0);
    await expect(page.locator('#root')).not.toHaveAttribute('inert', '');
    await page.getByRole('button', { name: 'Search library', exact: true }).click();
    await expect(page.getByRole('textbox', { name: 'Search music', exact: true })).toBeVisible();
    await expect(page.locator('#startup-screen')).toHaveCount(0);
  });
}
test('reduced motion skips the entrance and creates no startup AudioContext', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await installBridge(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Home', exact: true })).toBeVisible();
  expect(await page.evaluate(() => (window as any).__testContexts.length)).toBe(0);
  const calls = await page.evaluate(
    () => (window as any).__testCalls.filter((c: any) => c.command === 'bootstrap').length,
  );
  expect(calls).toBe(1);
});
