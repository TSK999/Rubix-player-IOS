import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: './mobile-e2e',
  workers: 1,
  timeout: 30000,
  use: {
    baseURL: 'http://127.0.0.1:3000',
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    serviceWorkers: 'allow',
    headless: true,
    launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH },
  },
  webServer: {
    command: 'node server/mobile-fixture.mjs',
    url: 'http://127.0.0.1:3000/health',
    reuseExistingServer: false,
  },
});
