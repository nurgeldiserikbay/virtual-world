/**
 * Browser checks of the game as a player sees it (`pnpm --filter @vw/game e2e`):
 * the menu in several languages and screen sizes, the camera mode with a fake
 * camera, the guest flows, and the hand occluder's rendering. They start the
 * API server (PGlite, a throwaway folder) and the game's dev server.
 */
import { defineConfig, devices } from '@playwright/test';

const phone = {
  ...devices['Pixel 5'],
  // A Galaxy A51 on Chrome: the phone the game is tuned for.
  userAgent: 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
};

export default defineConfig({
  testDir: 'e2e',
  timeout: 150_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: 'http://localhost:5173',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    launchOptions: {
      // A local Chrome instead of Playwright's download (machines without it): CHROME_PATH=/usr/bin/google-chrome.
      ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}),
      // No GPU on CI machines: WebGL in software. A fake camera for the camera modes.
      args: ['--use-gl=angle', '--use-angle=swiftshader', '--ignore-gpu-blocklist', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
        // AR Map with a synthetic marker video (e2e/armap.spec.ts): ARMAP_Y4M=<file>.y4m.
        ...(process.env.ARMAP_Y4M ? [`--use-file-for-fake-video-capture=${process.env.ARMAP_Y4M}`] : [])],
    },
  },
  projects: [{ name: 'phone', use: { ...phone, permissions: ['camera', 'geolocation'], geolocation: { latitude: 43.238, longitude: 76.889, accuracy: 20 } } }],
  webServer: [
    {
      command: 'pnpm --filter @vw/server start',
      cwd: '../..',
      url: 'http://localhost:8787/api/health',
      env: { PGLITE_DIR: './data-e2e', PORT: '8787' },
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
    {
      command: 'pnpm --filter @vw/game dev',
      cwd: '../..',
      url: 'http://localhost:5173',
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
  ],
});
